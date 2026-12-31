const PCM24_MIN = -0x800000;
const PCM24_MAX = 0x7fffff;
const PCM24_SCALE_NEGATIVE = 0x800000;
const PCM24_SCALE_POSITIVE = 0x7fffff;

function writeFourCC(view, offset, value) {
  for (let index = 0; index < value.length; index += 1) {
    view.setUint8(offset + index, value.charCodeAt(index));
  }
}

function sampleToPcm24(sample) {
  if (!Number.isFinite(sample)) return 0;
  const clipped = Math.min(1, Math.max(-1, sample));
  const scaled = clipped < 0
    ? Math.round(clipped * PCM24_SCALE_NEGATIVE)
    : Math.round(clipped * PCM24_SCALE_POSITIVE);
  return Math.min(PCM24_MAX, Math.max(PCM24_MIN, scaled));
}

function writePcm24(bytes, offset, value) {
  bytes[offset] = value & 0xff;
  bytes[offset + 1] = (value >> 8) & 0xff;
  bytes[offset + 2] = (value >> 16) & 0xff;
}

/**
 * Collects mono/stereo Float32 audio blocks and exports uncompressed PCM24 WAV.
 * Samples are the browser-delivered Web Audio signal, not a bit-perfect ADC dump.
 */
export class WavPcmRecorder {
  constructor() {
    this.cancel();
  }

  start(sampleRate) {
    if (!Number.isInteger(sampleRate) || sampleRate < 8_000 || sampleRate > 384_000) {
      throw new RangeError('A valid WAV sample rate from 8 kHz to 384 kHz is required.');
    }
    this.sampleRate = sampleRate;
    this.channelCount = null;
    this.frameCount = 0;
    this.chunks = [];
    this.recording = true;
  }

  append(channels) {
    if (!this.recording) throw new Error('The WAV recorder is not recording.');
    if (!Array.isArray(channels) || (channels.length !== 1 && channels.length !== 2)) {
      throw new TypeError('WAV capture requires one or two channels.');
    }
    if (!channels.every((channel) => channel instanceof Float32Array)) {
      throw new TypeError('Each WAV channel must be a Float32Array.');
    }

    const frames = channels[0].length;
    if (!channels.every((channel) => channel.length === frames)) {
      throw new RangeError('All WAV channels must have the same number of frames.');
    }
    if (this.channelCount !== null && this.channelCount !== channels.length) {
      throw new RangeError('The channel count cannot change during a WAV recording.');
    }
    if (frames === 0) return;

    const nextFrames = this.frameCount + frames;
    const nextDataBytes = nextFrames * channels.length * 3;
    if (!Number.isSafeInteger(nextDataBytes) || nextDataBytes > 0xffffffff - 36) {
      throw new RangeError('The WAV recording exceeds the RIFF file size limit.');
    }

    if (this.channelCount === null) this.channelCount = channels.length;
    const block = new Uint8Array(frames * this.channelCount * 3);
    let offset = 0;
    for (let frame = 0; frame < frames; frame += 1) {
      for (let channel = 0; channel < this.channelCount; channel += 1) {
        writePcm24(block, offset, sampleToPcm24(channels[channel][frame]));
        offset += 3;
      }
    }
    this.chunks.push(block);
    this.frameCount = nextFrames;
  }

  finish() {
    if (!this.recording) throw new Error('The WAV recorder is not recording.');
    if (this.frameCount === 0 || this.channelCount === null) {
      throw new Error('The WAV recording contains no audio frames.');
    }

    const channels = this.channelCount;
    const dataBytes = this.frameCount * channels * 3;
    const blockAlign = channels * 3;
    const header = new ArrayBuffer(44);
    const view = new DataView(header);

    writeFourCC(view, 0, 'RIFF');
    view.setUint32(4, 36 + dataBytes, true);
    writeFourCC(view, 8, 'WAVE');
    writeFourCC(view, 12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, channels, true);
    view.setUint32(24, this.sampleRate, true);
    view.setUint32(28, this.sampleRate * blockAlign, true);
    view.setUint16(32, blockAlign, true);
    view.setUint16(34, 24, true);
    writeFourCC(view, 36, 'data');
    view.setUint32(40, dataBytes, true);

    const blob = new Blob([header, ...this.chunks], { type: 'audio/wav' });
    const result = {
      blob,
      sampleRate: this.sampleRate,
      channels,
      frames: this.frameCount,
      duration: this.frameCount / this.sampleRate
    };

    this.cancel();
    return result;
  }

  cancel() {
    this.sampleRate = null;
    this.channelCount = null;
    this.frameCount = 0;
    this.chunks = [];
    this.recording = false;
  }
}
