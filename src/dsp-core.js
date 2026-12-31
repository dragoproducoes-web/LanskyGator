const MIN_MIDI = 0;
const MAX_MIDI = 127;
const MIN_FREQUENCY_HZ = 20;

const clamp = (value, min, max, fallback = min) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
};

export function midiToFrequency(midiNumber) {
  if (!Number.isInteger(midiNumber) || midiNumber < MIN_MIDI || midiNumber > MAX_MIDI) {
    throw new RangeError('MIDI note must be an integer from 0 to 127.');
  }
  return 440 * 2 ** ((midiNumber - 69) / 12);
}

export function chordFrequencies({ rootMidi, intervals }) {
  if (!Number.isInteger(rootMidi) || rootMidi < MIN_MIDI || rootMidi > MAX_MIDI) {
    throw new RangeError('rootMidi must be an integer from 0 to 127.');
  }
  if (!Array.isArray(intervals) || intervals.length === 0) {
    throw new TypeError('intervals must be a non-empty array.');
  }
  const notes = [...new Set(intervals.map((interval) => {
    if (!Number.isInteger(interval) || interval < 0 || rootMidi + interval > MAX_MIDI) {
      throw new RangeError('Chord intervals must produce valid MIDI notes.');
    }
    return rootMidi + interval;
  }))];
  return notes.map(midiToFrequency);
}

export function getCombFrequencyResponse(frequencies, testFrequency, sampleRate, resonance = 0.8) {
  if (!Number.isFinite(testFrequency) || testFrequency < 0 ||
      !Number.isFinite(sampleRate) || sampleRate <= 0) return 0;
  if (!Array.isArray(frequencies) || frequencies.length === 0) return 1;
  const amount = clamp(resonance, 0, 0.95, 0.8);
  let real = 1;
  let imaginary = 0;
  let count = 0;
  for (const frequency of frequencies) {
    if (!Number.isFinite(frequency) || frequency < MIN_FREQUENCY_HZ || frequency >= sampleRate / 2) continue;
    const phase = (2 * Math.PI * testFrequency) / frequency;
    real += amount * Math.cos(phase);
    imaginary -= amount * Math.sin(phase);
    count += 1;
  }
  if (count === 0) return 1;
  const magnitude = Math.hypot(real, imaginary);
  // The first-order feedforward comb has a theoretical peak gain of 1 + g.
  return magnitude / (1 + amount);
}

function wrapIndex(index, length) {
  return (index % length + length) % length;
}

/** Four-point Lagrange interpolation over a circular input history buffer. */
function lagrangeRead(buffer, writeIndex, delaySamples) {
  const length = buffer.length;
  const position = writeIndex - delaySamples;
  const base = Math.floor(position);
  const t = position - base;
  const xm1 = buffer[wrapIndex(base - 1, length)];
  const x0 = buffer[wrapIndex(base, length)];
  const x1 = buffer[wrapIndex(base + 1, length)];
  const x2 = buffer[wrapIndex(base + 2, length)];

  const cM1 = -(t * (t - 1) * (t - 2)) / 6;
  const c0 = ((t + 1) * (t - 1) * (t - 2)) / 2;
  const c1 = -((t + 1) * t * (t - 2)) / 2;
  const c2 = ((t + 1) * t * (t - 1)) / 6;
  return xm1 * cM1 + x0 * c0 + x1 * c1 + x2 * c2;
}


/**
 * Applies concert-pitch tuning, fine detune and a geometric spread to a
 * selected set of resonator frequencies. Spread 1 preserves the chord;
 * values below 1 compress intervals and values above 1 expand them.
 */
export function transformResonanceFrequencies(frequencies, {
  referenceA4 = 440,
  detuneCents = 0,
  spread = 1
} = {}) {
  if (!Array.isArray(frequencies)) throw new TypeError('frequencies must be an array.');
  const a4 = clamp(referenceA4, 432, 448, 440);
  const cents = clamp(detuneCents, -100, 100, 0);
  const width = clamp(spread, 0.5, 1.5, 1);
  const valid = frequencies.map(Number).filter((frequency) =>
    Number.isFinite(frequency) && frequency > 0
  );
  if (valid.length === 0) return [];
  const center = Math.exp(valid.reduce((sum, frequency) => sum + Math.log(frequency), 0) / valid.length);
  const tuning = (a4 / 440) * (2 ** (cents / 1200));
  return valid.map((frequency) => center * ((frequency / center) ** width) * tuning);
}

export class CombResonatorBank {
  constructor(sampleRate, options = {}) {
    if (!Number.isFinite(sampleRate) || sampleRate < 8_000) {
      throw new RangeError('A valid audio sample rate of at least 8 kHz is required.');
    }
    this.sampleRate = sampleRate;
    this.buffer = new Float32Array(Math.ceil(sampleRate * 0.5) + 8);
    this.writeIndex = 0;
    this.currentNotes = [];
    this.fromNotes = [];
    this.toNotes = [];
    this.transitionFrames = 0;
    this.transitionPosition = 0;
    this.pendingNotes = null;
    this.pendingTransitionMs = 0;

    this.targetResonance = clamp(options.resonance ?? 0.72, 0, 0.95, 0.72);
    this.resonance = this.targetResonance;
    this.targetMix = clamp(options.mix ?? 0.72, 0, 1, 0.72);
    this.mix = this.targetMix;
    this.smoothingAlpha = 1 - Math.exp(-1 / (sampleRate * 0.02));
  }

  setNotes(frequencies, transitionMs = 0) {
    if (!Array.isArray(frequencies)) throw new TypeError('frequencies must be an array.');
    const next = [...new Set(frequencies.map(Number).filter((frequency) =>
      Number.isFinite(frequency) && frequency >= MIN_FREQUENCY_HZ && frequency < this.sampleRate / 2
    ))];

    if (this.transitionFrames > 0) {
      // Queue the latest target instead of abruptly replacing an in-flight crossfade.
      this.pendingNotes = next;
      this.pendingTransitionMs = transitionMs;
      return;
    }
    this.fromNotes = this.currentNotes.slice();
    this.toNotes = next;
    const duration = clamp(transitionMs, 0, 5_000, 0);
    this.transitionFrames = Math.round(this.sampleRate * duration / 1_000);
    this.transitionPosition = 0;

    if (this.transitionFrames === 0) {
      this.currentNotes = next.slice();
      this.fromNotes = next.slice();
    }
  }

  setControls({ resonance, mix } = {}) {
    if (resonance !== undefined) this.targetResonance = clamp(resonance, 0, 0.95, this.targetResonance);
    if (mix !== undefined) this.targetMix = clamp(mix, 0, 1, this.targetMix);
  }

  _averageDelayed(frequencies) {
    if (frequencies.length === 0) return 0;
    let sum = 0;
    for (const frequency of frequencies) {
      const delay = clamp(this.sampleRate / frequency, 1, this.buffer.length - 4, 1);
      sum += lagrangeRead(this.buffer, this.writeIndex, delay);
    }
    return sum / frequencies.length;
  }

  _bankOutput(input, frequencies, resonance) {
    if (frequencies.length === 0) return input;
    const delayed = this._averageDelayed(frequencies);
    return (input + resonance * delayed) / (1 + resonance);
  }

  processSample(inputSample) {
    const input = Number.isFinite(inputSample) ? inputSample : 0;
    this.buffer[this.writeIndex] = input;

    this.resonance += (this.targetResonance - this.resonance) * this.smoothingAlpha;
    this.mix += (this.targetMix - this.mix) * this.smoothingAlpha;

    const fromOutput = this._bankOutput(input, this.fromNotes, this.resonance);
    const toOutput = this._bankOutput(input, this.toNotes, this.resonance);
    const transition = this.transitionFrames > 0
      ? Math.min(1, this.transitionPosition / this.transitionFrames)
      : 1;
    const wet = fromOutput + (toOutput - fromOutput) * transition;
    const output = input + (wet - input) * this.mix;

    this.writeIndex = (this.writeIndex + 1) % this.buffer.length;
    if (this.transitionFrames > 0) {
      this.transitionPosition += 1;
      if (this.transitionPosition >= this.transitionFrames) {
        this.currentNotes = this.toNotes.slice();
        this.fromNotes = this.toNotes.slice();
        this.transitionFrames = 0;
        this.transitionPosition = 0;
        if (this.pendingNotes !== null) {
          const pending = this.pendingNotes;
          const pendingDuration = this.pendingTransitionMs;
          this.pendingNotes = null;
          this.pendingTransitionMs = 0;
          this.setNotes(pending, pendingDuration);
        }
      }
    }
    return Number.isFinite(output) ? output : 0;
  }

  processBlock(input, output = new Float32Array(input.length)) {
    if (!(input instanceof Float32Array) || !(output instanceof Float32Array) || output.length < input.length) {
      throw new TypeError('processBlock expects Float32Array input and a sufficiently large Float32Array output.');
    }
    for (let index = 0; index < input.length; index += 1) {
      output[index] = this.processSample(input[index]);
    }
    return output;
  }
}
