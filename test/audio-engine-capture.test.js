import test from 'node:test';
import assert from 'node:assert/strict';
import { AudioEngine } from '../src/audio-engine.js';

test('stopInput finalizes original WAV before stopping microphone source and tracks', async () => {
  const order = [];
  let deliveredCapture = null;
  const engine = new AudioEngine({
    onSourceRecordingReady: (capture) => {
      deliveredCapture = capture;
      order.push('capture-ready');
    }
  });

  const port = {
    onmessage: null,
    postMessage(message) {
      order.push(`post:${message.type}`);
      if (message.type === 'capture-stop') {
        queueMicrotask(() => {
          order.push('worklet-ack');
          this.onmessage({ data: { type: 'capture-stopped' } });
        });
      }
    }
  };

  engine.context = { sampleRate: 48_000 };
  engine.processor = { port };
  port.onmessage = ({ data }) => engine._handleWorkletMessage(data);
  engine.currentMode = 'live';
  engine.activeSource = {
    stop() { order.push('source-stop'); },
    disconnect() { order.push('source-disconnect'); }
  };
  engine.microphoneStream = {
    getTracks() {
      return [{ stop() { order.push('track-stop'); } }];
    }
  };

  engine.startSourceRecording();
  port.onmessage({ data: {
    type: 'capture-block',
    channels: [Float32Array.from([0.25, -0.25])]
  } });

  const stopping = engine.stopInput();
  assert.equal(order.includes('track-stop'), false, 'microphone tracks must remain active while worklet flushes capture');
  const capture = await stopping;

  assert.ok(deliveredCapture);
  assert.equal(capture, deliveredCapture);
  assert.equal(capture.blob.type, 'audio/wav');
  assert.equal(capture.sampleRate, 48_000);
  assert.equal(capture.channels, 1);
  assert.equal(capture.frames, 2);
  assert.equal(capture.duration, 2 / 48_000);
  assert.ok(order.indexOf('worklet-ack') < order.indexOf('capture-ready'));
  assert.ok(order.indexOf('capture-ready') < order.indexOf('source-stop'));
  assert.ok(order.indexOf('source-stop') < order.indexOf('track-stop'));
});

test('source recording requires an active live microphone', () => {
  const engine = new AudioEngine();
  assert.throws(() => engine.startSourceRecording(), /microfone ao vivo/i);
});

test('loadFile accepts a captured Blob and preserves its supplied filename', async () => {
  let decodedBytes = null;
  const engine = new AudioEngine();
  engine.ensureReady = async () => ({
    decodeAudioData: async (bytes) => {
      decodedBytes = bytes;
      return { duration: 0.5, sampleRate: 48_000, numberOfChannels: 1 };
    }
  });

  const blob = new Blob([Uint8Array.from([1, 2, 3, 4])], { type: 'audio/wav' });
  const info = await engine.loadFile(blob, 'lanskygator-fonte.wav');

  assert.equal(info.name, 'lanskygator-fonte.wav');
  assert.equal(info.duration, 0.5);
  assert.equal(info.sampleRate, 48_000);
  assert.equal(info.channels, 1);
  assert.deepEqual(Array.from(new Uint8Array(decodedBytes)), [1, 2, 3, 4]);
});
test('stopInput closes microphone tracks after an acknowledged empty capture is rejected', async () => {
  const order = [];
  const engine = new AudioEngine();
  const port = {
    onmessage: null,
    postMessage(message) {
      if (message.type === 'capture-stop') {
        queueMicrotask(() => this.onmessage({ data: { type: 'capture-stopped' } }));
      }
    }
  };

  engine.context = { sampleRate: 48_000 };
  engine.processor = { port };
  port.onmessage = ({ data }) => engine._handleWorkletMessage(data);
  engine.currentMode = 'live';
  engine.activeSource = {
    stop() { order.push('source-stop'); },
    disconnect() { order.push('source-disconnect'); }
  };
  engine.microphoneStream = {
    getTracks() {
      return [{ stop() { order.push('track-stop'); } }];
    }
  };

  engine.startSourceRecording();
  await assert.rejects(engine.stopInput(), /no audio frames/i);
  assert.deepEqual(order, ['source-stop', 'source-disconnect', 'track-stop']);
  assert.equal(engine.microphoneStream, null);
  assert.equal(engine.sourceRecording, false);
});
