import test from 'node:test';
import assert from 'node:assert/strict';
import {
  midiToFrequency,
  chordFrequencies,
  getCombFrequencyResponse,
  transformResonanceFrequencies,
  CombResonatorBank
} from '../src/dsp-core.js';

test('MIDI note 69 converts to concert A 440 Hz', () => {
  assert.equal(midiToFrequency(69), 440);
});

test('major triad returns the expected equal-tempered frequencies', () => {
  const frequencies = chordFrequencies({ rootMidi: 60, intervals: [0, 4, 7] });
  assert.equal(frequencies.length, 3);
  assert.ok(Math.abs(frequencies[0] - 261.625565) < 0.001);
  assert.ok(Math.abs(frequencies[1] - 329.627557) < 0.001);
  assert.ok(Math.abs(frequencies[2] - 391.995436) < 0.001);
});

test('MIDI conversion rejects values outside the MIDI range', () => {
  assert.throws(() => midiToFrequency(128), RangeError);
  assert.throws(() => midiToFrequency(Number.NaN), RangeError);
});

test('a comb bank produces the expected delayed impulse tap', () => {
  const resonance = 0.8;
  const bank = new CombResonatorBank(48_000, { resonance, mix: 1 });
  bank.setNotes([480]); // 48 kHz / 480 Hz = exactly 100 samples
  const input = new Float32Array(140);
  const output = new Float32Array(140);
  input[0] = 1;
  bank.processBlock(input, output);
  assert.ok(Math.abs(output[0] - (1 / (1 + resonance))) < 1e-5);
  assert.ok(Math.abs(output[100] - (resonance / (1 + resonance))) < 1e-5);
});

test('an empty note bank is transparent', () => {
  const bank = new CombResonatorBank(48_000, { mix: 1 });
  const input = Float32Array.from([0, 0.25, -0.5, 0.75, 0]);
  const output = bank.processBlock(input);
  assert.deepEqual(Array.from(output), Array.from(input));
});

test('comb response is strongest at the selected note frequency', () => {
  const atFundamental = getCombFrequencyResponse([440], 440, 48_000, 0.8);
  const atAntiresonance = getCombFrequencyResponse([440], 220, 48_000, 0.8);
  assert.ok(atFundamental > atAntiresonance);
  assert.ok(atFundamental <= 1.000001);
});

test('note changes crossfade without producing non-finite samples', () => {
  const bank = new CombResonatorBank(48_000, { mix: 0.8 });
  bank.setNotes([440], 10);
  const first = bank.processBlock(new Float32Array(512).fill(0.1));
  bank.setNotes([523.251, 659.255], 25);
  const second = bank.processBlock(new Float32Array(2048).fill(0.1));
  assert.ok([...first, ...second].every(Number.isFinite));
});

test('rapid note changes queue behind the active transition without a discontinuous reset', () => {
  const bank = new CombResonatorBank(48_000, { mix: 0.8 });
  bank.setNotes([440], 50);
  bank.processBlock(new Float32Array(64).fill(0.1));
  bank.setNotes([523.251], 20);
  bank.processBlock(new Float32Array(4_000).fill(0.1));
  assert.deepEqual(bank.currentNotes, [523.251]);
  assert.equal(bank.transitionFrames, 0);
});

test('control values are clamped to safe numeric ranges', () => {
  const bank = new CombResonatorBank(48_000);
  bank.setControls({ resonance: 5, mix: -2 });
  assert.equal(bank.targetResonance, 0.95);
  assert.equal(bank.targetMix, 0);
});

test('reference tuning shifts every resonator proportionally', () => {
  const base = [440, 550, 660];
  const tuned = transformResonanceFrequencies(base, { referenceA4: 432 });
  assert.ok(Math.abs(tuned[0] - 432) < 1e-9);
  assert.ok(Math.abs(tuned[1] - 540) < 1e-9);
  assert.ok(Math.abs(tuned[2] - 648) < 1e-9);
});

test('fine detune and spectral spread change intervals predictably', () => {
  const base = [220, 440, 880];
  const detuned = transformResonanceFrequencies(base, { detuneCents: 100 });
  assert.ok(Math.abs(detuned[1] / 440 - 2 ** (1 / 12)) < 1e-9);
  const narrow = transformResonanceFrequencies(base, { spread: 0.5 });
  const wide = transformResonanceFrequencies(base, { spread: 1.5 });
  assert.ok(narrow[2] / narrow[0] < 4);
  assert.ok(wide[2] / wide[0] > 4);
});

test('frequency transformation handles empty and invalid inputs safely', () => {
  assert.deepEqual(transformResonanceFrequencies([]), []);
  assert.deepEqual(transformResonanceFrequencies([NaN, -1, Infinity]), []);
  assert.throws(() => transformResonanceFrequencies(null), TypeError);
});
