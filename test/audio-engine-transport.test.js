import test from 'node:test';
import assert from 'node:assert/strict';
import { AudioEngine } from '../src/audio-engine.js';

test('playback clock follows AudioContext time and pauses at the current offset', () => {
  const engine = new AudioEngine();
  engine.fileBuffer = { duration: 20 };
  engine.context = { currentTime: 7 };
  let stopped = false;
  let disconnected = false;
  engine.activeSource = {
    stop() { stopped = true; },
    disconnect() { disconnected = true; }
  };
  engine.currentMode = 'file';
  engine.playbackOffset = 2;
  engine.playbackStartedAt = 4;
  engine.playbackIsActive = true;

  assert.equal(engine.getPlaybackTime(), 5);
  assert.equal(engine.pauseFile(), true);
  assert.equal(engine.getPlaybackTime(), 5);
  assert.equal(engine.playbackIsActive, false);
  assert.equal(engine.currentMode, 'file');
  assert.equal(stopped, true);
  assert.equal(disconnected, true);
});

test('stopFile resets the playback position and active state', async () => {
  const engine = new AudioEngine();
  engine.fileBuffer = { duration: 12 };
  engine.context = { currentTime: 3 };
  engine.currentMode = 'file';
  engine.playbackOffset = 6;
  engine.playbackIsActive = false;

  await engine.stopFile();
  assert.equal(engine.getPlaybackTime(), 0);
  assert.equal(engine.currentMode, null);
  assert.equal(engine.playbackIsActive, false);
});

test('master gain is retained when adjusted before AudioContext creation', () => {
  const engine = new AudioEngine();
  engine.setMasterGainDb(-9);
  assert.equal(engine.masterGainDb, -9);
  engine.setMasterGainDb(5);
  assert.equal(engine.masterGainDb, 0);
});
