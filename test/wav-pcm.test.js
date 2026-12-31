import test from 'node:test';
import assert from 'node:assert/strict';
import { WavPcmRecorder } from '../src/wav-pcm.js';

async function readWav(result) {
  const bytes = new Uint8Array(await result.blob.arrayBuffer());
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { bytes, view };
}

function readInt24(bytes, offset) {
  let value = bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16);
  if (value & 0x800000) value |= 0xff000000;
  return value;
}

test('writes a valid 44-byte RIFF/WAVE PCM24 header with sample metadata', async () => {
  const recorder = new WavPcmRecorder();
  recorder.start(48_000);
  recorder.append([Float32Array.from([0, 0.5, -0.5])]);

  const result = recorder.finish();
  const { bytes, view } = await readWav(result);

  assert.equal(new TextDecoder().decode(bytes.subarray(0, 4)), 'RIFF');
  assert.equal(new TextDecoder().decode(bytes.subarray(8, 12)), 'WAVE');
  assert.equal(new TextDecoder().decode(bytes.subarray(12, 16)), 'fmt ');
  assert.equal(view.getUint32(16, true), 16);
  assert.equal(view.getUint16(20, true), 1);
  assert.equal(view.getUint16(22, true), 1);
  assert.equal(view.getUint32(24, true), 48_000);
  assert.equal(view.getUint32(28, true), 48_000 * 3);
  assert.equal(view.getUint16(32, true), 3);
  assert.equal(view.getUint16(34, true), 24);
  assert.equal(new TextDecoder().decode(bytes.subarray(36, 40)), 'data');
  assert.equal(view.getUint32(40, true), 9);
  assert.equal(view.getUint32(4, true), bytes.length - 8);
  assert.equal(bytes.length, 44 + 9);
  assert.equal(result.sampleRate, 48_000);
  assert.equal(result.channels, 1);
  assert.equal(result.frames, 3);
  assert.equal(result.duration, 3 / 48_000);
  assert.equal(result.blob.type, 'audio/wav');
});

test('encodes mono samples as signed 24-bit little-endian PCM', async () => {
  const recorder = new WavPcmRecorder();
  recorder.start(44_100);
  recorder.append([Float32Array.from([-1, 0, 1])]);
  const result = recorder.finish();
  const { bytes } = await readWav(result);

  assert.equal(readInt24(bytes, 44), -8_388_608);
  assert.equal(readInt24(bytes, 47), 0);
  assert.equal(readInt24(bytes, 50), 8_388_607);
});

test('interleaves stereo frames in left-right order', async () => {
  const recorder = new WavPcmRecorder();
  recorder.start(48_000);
  recorder.append([
    Float32Array.from([0.5, -0.5]),
    Float32Array.from([-0.25, 0.25])
  ]);
  const result = recorder.finish();
  const { bytes, view } = await readWav(result);

  assert.equal(view.getUint16(22, true), 2);
  assert.equal(view.getUint32(28, true), 48_000 * 2 * 3);
  assert.equal(view.getUint16(32, true), 6);
  assert.deepEqual([
    readInt24(bytes, 44),
    readInt24(bytes, 47),
    readInt24(bytes, 50),
    readInt24(bytes, 53)
  ], [
    Math.round(0.5 * 8_388_607),
    Math.round(-0.25 * 8_388_608),
    Math.round(-0.5 * 8_388_608),
    Math.round(0.25 * 8_388_607)
  ]);
});

test('clips out-of-range samples and replaces non-finite samples with silence', async () => {
  const recorder = new WavPcmRecorder();
  recorder.start(48_000);
  recorder.append([Float32Array.from([2, -2, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])]);
  const result = recorder.finish();
  const { bytes } = await readWav(result);

  assert.deepEqual(
    [0, 1, 2, 3, 4].map((index) => readInt24(bytes, 44 + index * 3)),
    [8_388_607, -8_388_608, 0, 0, 0]
  );
});

test('rejects channel blocks with mismatched frame counts', () => {
  const recorder = new WavPcmRecorder();
  recorder.start(48_000);
  assert.throws(() => recorder.append([
    new Float32Array(4),
    new Float32Array(3)
  ]), /same number of frames/i);
});

test('rejects channel counts other than mono or stereo', () => {
  const recorder = new WavPcmRecorder();
  recorder.start(48_000);
  assert.throws(() => recorder.append([
    new Float32Array(2),
    new Float32Array(2),
    new Float32Array(2)
  ]), /one or two channels/i);
});

test('rejects invalid sample rates', () => {
  const recorder = new WavPcmRecorder();
  assert.throws(() => recorder.start(0), /sample rate/i);
  assert.throws(() => recorder.start(Number.NaN), /sample rate/i);
});

test('rejects empty recordings rather than emitting a malformed WAV', () => {
  const recorder = new WavPcmRecorder();
  recorder.start(48_000);
  assert.throws(() => recorder.finish(), /no audio frames/i);
});

test('requires start before appending and rejects appending after finish', () => {
  const recorder = new WavPcmRecorder();
  assert.throws(() => recorder.append([new Float32Array(1)]), /not recording/i);
  recorder.start(48_000);
  recorder.append([new Float32Array([0.1])]);
  recorder.finish();
  assert.throws(() => recorder.append([new Float32Array([0.2])]), /not recording/i);
});
