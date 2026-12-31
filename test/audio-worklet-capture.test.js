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

test('batches 128-frame render quanta and captures untouched pre-DSP input', () => {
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
  for (let quantum = 0; quantum < 15; quantum += 1) {
    processor.process([[input]], [[output]]);
  }
  assert.equal(
    setupPosts.filter(({ message }) => message.type === 'capture-block').length,
    0,
    'short render quanta should be buffered instead of posted one by one'
  );

  processor.process([[input]], [[output]]);
  const captured = setupPosts.find(({ message }) => message.type === 'capture-block');
  assert.ok(captured, 'a full capture packet must be posted after 2048 frames');
  assert.equal(captured.message.channels[0].length, 2048);
  assert.equal(captured.message.channels[0][0], 1);
  assert.equal(captured.message.channels[0][128], 1);
  assert.deepEqual(captured.transfer, [captured.message.channels[0].buffer]);
  assert.notEqual(output[0], input[0], 'the DSP output must remain independently processed');

  processor.port.onmessage({ data: { type: 'capture-stop' } });
  const ackIndex = setupPosts.findIndex(({ message }) => message.type === 'capture-stopped');
  assert.ok(ackIndex > setupPosts.indexOf(captured), 'the stop acknowledgement must follow captured data');

  processor.process([[input]], [[new Float32Array(128)]]);
  assert.equal(
    setupPosts.filter(({ message }) => message.type === 'capture-block').length,
    1,
    'no capture blocks may be posted after the stop acknowledgement'
  );
});

test('flushes the final partial packet before acknowledging capture stop', () => {
  setupPosts.length = 0;
  const processor = new ProcessorClass();
  processor.port.onmessage({ data: { type: 'capture-start' } });

  const input = Float32Array.from([0.25, -0.25, 0.5, -0.5]);
  processor.process([[input]], [[new Float32Array(input.length)]]);
  assert.equal(setupPosts.filter(({ message }) => message.type === 'capture-block').length, 0);

  processor.port.onmessage({ data: { type: 'capture-stop' } });
  const captureIndex = setupPosts.findIndex(({ message }) => message.type === 'capture-block');
  const ackIndex = setupPosts.findIndex(({ message }) => message.type === 'capture-stopped');
  assert.ok(captureIndex >= 0);
  assert.ok(captureIndex < ackIndex, 'the final partial packet must precede the stop acknowledgement');
  assert.deepEqual(Array.from(setupPosts[captureIndex].message.channels[0]), Array.from(input));
});
