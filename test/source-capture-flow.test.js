import test from 'node:test';
import assert from 'node:assert/strict';
import { startSourceCapture } from '../src/source-capture-flow.js';

test('record button switches to live mode, activates microphone, then starts capture', async () => {
  const order = [];
  const engine = {
    currentMode: null,
    sourceRecording: false,
    async startMicrophone() {
      order.push('microphone-start');
      this.currentMode = 'live';
    },
    startSourceRecording() {
      order.push('source-record');
      this.sourceRecording = true;
    }
  };

  const started = await startSourceCapture(engine, async () => {
    order.push('switch-live-mode');
    return true;
  });

  assert.equal(started, true);
  assert.deepEqual(order, ['switch-live-mode', 'microphone-start', 'source-record']);
  assert.equal(engine.sourceRecording, true);
});

test('does not request microphone when switching to live mode is cancelled', async () => {
  const order = [];
  const engine = {
    currentMode: null,
    sourceRecording: false,
    async startMicrophone() { order.push('microphone-start'); },
    startSourceRecording() { order.push('source-record'); }
  };

  const started = await startSourceCapture(engine, async () => {
    order.push('switch-live-mode');
    return false;
  });

  assert.equal(started, false);
  assert.deepEqual(order, ['switch-live-mode']);
});

test('starts source capture directly when microphone is already live', async () => {
  const order = [];
  const engine = {
    currentMode: 'live',
    sourceRecording: false,
    async startMicrophone() { order.push('microphone-start'); },
    startSourceRecording() { order.push('source-record'); }
  };

  const started = await startSourceCapture(engine, async () => {
    order.push('switch-live-mode');
    return true;
  });

  assert.equal(started, true);
  assert.deepEqual(order, ['source-record']);
});
