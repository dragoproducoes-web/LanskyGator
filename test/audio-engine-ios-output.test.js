import test from 'node:test';
import assert from 'node:assert/strict';
import { AudioEngine } from '../src/audio-engine.js';

test('unlocks iPhone audio output before awaiting AudioWorklet initialization', async () => {
  const calls = [];
  let finishModule;
  const moduleReady = new Promise((resolve) => { finishModule = resolve; });
  const outputStream = { id: 'processed-output-stream' };
  const connections = [];

  class FakeNode {
    constructor(name) { this.name = name; this.gain = { value: 1, setTargetAtTime() {} }; }
    connect(destination) { connections.push([this.name, destination.name || destination.id]); }
    disconnect() {}
  }
  class FakeAudioContext {
    constructor() {
      this.state = 'suspended';
      this.currentTime = 0;
      this.sampleRate = 48_000;
      this.audioWorklet = {
        addModule() {
          calls.push('addModule');
          return moduleReady;
        }
      };
      this.destination = { name: 'device-destination' };
    }
    resume() {
      calls.push('resume');
      this.state = 'running';
      return Promise.resolve();
    }
    createGain() { return new FakeNode('gain'); }
    createAnalyser() { return new FakeNode('analyser'); }
    createMediaStreamDestination() { return { name: 'monitor-stream', stream: outputStream }; }
  }
  class FakeAudioWorkletNode extends FakeNode {
    constructor() {
      super('processor');
      this.port = { postMessage() {} };
    }
  }

  const audioElement = {
    playsInline: false,
    autoplay: false,
    paused: true,
    srcObject: null,
    style: {},
    setAttribute() {},
    play() {
      calls.push('audio-play');
      this.paused = false;
      return Promise.resolve();
    }
  };
  const previousWindow = globalThis.window;
  const previousDocument = globalThis.document;
  globalThis.window = { AudioContext: FakeAudioContext, AudioWorkletNode: FakeAudioWorkletNode };
  globalThis.document = {
    createElement(tag) {
      assert.equal(tag, 'audio');
      return audioElement;
    },
    body: { appendChild() {} }
  };

  try {
    const engine = new AudioEngine();
    const ready = engine.ensureReady();

    assert.ok(calls.indexOf('resume') !== -1, 'AudioContext.resume() must be called synchronously');
    assert.ok(calls.indexOf('audio-play') !== -1, 'HTMLAudioElement.play() must be called synchronously');
    assert.ok(calls.indexOf('resume') < calls.indexOf('addModule'));
    assert.ok(calls.indexOf('audio-play') < calls.indexOf('addModule'));
    assert.equal(audioElement.srcObject, outputStream);
    assert.equal(audioElement.playsInline, true);
    assert.equal(audioElement.autoplay, true);

    finishModule();
    await ready;
    assert.ok(connections.some(([from, to]) => from === 'analyser' && to === 'monitor-stream'));
    assert.ok(!connections.some(([from, to]) => from === 'analyser' && to === 'device-destination'));
  } finally {
    globalThis.window = previousWindow;
    globalThis.document = previousDocument;
  }
});
