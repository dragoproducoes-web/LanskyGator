import test from 'node:test';
import assert from 'node:assert/strict';

let ProcessorClass;
const setupPosts = [];
globalThis.sampleRate = 48_000;
globalThis.AudioWorkletProcessor = class {
  constructor() {
    this.port = {
      onmessage: null,
      postMessage(message, transfer = []) {
        setupPosts.push({ message, transfer });
      }
    };
  }
};
globalThis.registerProcessor = (name, processorClass) => {
  assert.equal(name, 'lansky-comb');
  ProcessorClass = processorClass;
};

await import('../src/audio-worklet.js');

test('captures an untouched copy of microphone input before DSP and acknowledges capture stop', () => {
  setupPosts.length = 0;
  const processor = new ProcessorClass();
  processor.port.onmessage({ data: {
    type: 'configure',
    config: { frequencies: [480], resonance: 0.8, mix: 1, transitionMs: 0 }
  } });
  processor.port.onmessage({ data: { type: 'capture-start' } });

  const input = new Float32Array(128);
  input[0] = 1;
  const output = new Float32Array(128);
  processor.process([[input]], [[output]]);

  const captured = setupPosts.find(({ message }) => message.type === 'capture-block');
  assert.ok(captured, 'a pre-DSP capture block must be posted while capture is active');
  assert.deepEqual(Array.from(captured.message.channels[0]), Array.from(input));
  assert.notEqual(captured.message.channels[0].buffer, input.buffer);
  assert.deepEqual(captured.transfer, [captured.message.channels[0].buffer]);
  assert.notEqual(output[0], input[0], 'the DSP output must remain independently processed');

  processor.port.onmessage({ data: { type: 'capture-stop' } });
  assert.ok(setupPosts.some(({ message }) => message.type === 'capture-stopped'));

  processor.process([[input]], [[new Float32Array(128)]]);
  assert.equal(
    setupPosts.filter(({ message }) => message.type === 'capture-block').length,
    1,
    'no capture blocks may be posted after the stop acknowledgement'
  );
});
