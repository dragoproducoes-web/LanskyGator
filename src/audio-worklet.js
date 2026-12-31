import { CombResonatorBank } from './dsp-core.js';

const CAPTURE_PACKET_FRAMES = 2048;

class LanskyCombProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.banks = [];
    this.captureEnabled = false;
    this.captureBuffers = null;
    this.captureFrameCount = 0;
    this.captureChannelCount = 0;
    this.configuration = {
      frequencies: [],
      resonance: 0.72,
      mix: 0.72,
      transitionMs: 180
    };

    this.port.onmessage = ({ data }) => {
      if (!data) return;

      if (data.type === 'capture-start') {
        this.captureEnabled = true;
        this.captureBuffers = null;
        this.captureFrameCount = 0;
        this.captureChannelCount = 0;
        return;
      }

      if (data.type === 'capture-stop') {
        this.captureEnabled = false;
        this._flushCaptureBlock();
        this.port.postMessage({ type: 'capture-stopped' });
        return;
      }

      if (data.type !== 'configure') return;
      const config = data.config || {};
      const notesChanged = Array.isArray(config.frequencies);
      this.configuration = {
        ...this.configuration,
        ...config,
        frequencies: notesChanged
          ? config.frequencies.filter((value) => Number.isFinite(value))
          : this.configuration.frequencies
      };
      for (const bank of this.banks) {
        if (notesChanged) bank.setNotes(this.configuration.frequencies, this.configuration.transitionMs);
        bank.setControls({
          resonance: this.configuration.resonance,
          mix: this.configuration.mix
        });
      }
    };
  }

  _flushCaptureBlock() {
    if (!this.captureBuffers || this.captureFrameCount === 0) return;

    const channels = this.captureFrameCount === CAPTURE_PACKET_FRAMES
      ? this.captureBuffers
      : this.captureBuffers.map((buffer) => buffer.slice(0, this.captureFrameCount));

    this.captureBuffers = null;
    this.captureFrameCount = 0;
    this.captureChannelCount = 0;

    this.port.postMessage(
      { type: 'capture-block', channels },
      channels.map((channel) => channel.buffer)
    );
  }

  _captureInput(input) {
    if (!this.captureEnabled || input.length === 0 || !input[0]?.length) return;

    const frameLength = input[0].length;
    if (input.some((channel) => channel.length !== frameLength)) {
      this.captureEnabled = false;
      this._flushCaptureBlock();
      this.port.postMessage({
        type: 'capture-error',
        message: 'Os canais de entrada chegaram com tamanhos diferentes durante a gravação.'
      });
      return;
    }

    if (this.captureBuffers && input.length !== this.captureChannelCount) {
      this.captureEnabled = false;
      this._flushCaptureBlock();
      this.port.postMessage({
        type: 'capture-error',
        message: 'A quantidade de canais mudou durante a gravação da fonte original.'
      });
      return;
    }

    let sourceOffset = 0;
    while (sourceOffset < frameLength) {
      if (!this.captureBuffers) {
        this.captureChannelCount = input.length;
        this.captureBuffers = Array.from(
          { length: input.length },
          () => new Float32Array(CAPTURE_PACKET_FRAMES)
        );
        this.captureFrameCount = 0;
      }

      const availableFrames = CAPTURE_PACKET_FRAMES - this.captureFrameCount;
      const copyFrames = Math.min(availableFrames, frameLength - sourceOffset);
      for (let channel = 0; channel < input.length; channel += 1) {
        this.captureBuffers[channel].set(
          input[channel].subarray(sourceOffset, sourceOffset + copyFrames),
          this.captureFrameCount
        );
      }

      this.captureFrameCount += copyFrames;
      sourceOffset += copyFrames;

      if (this.captureFrameCount === CAPTURE_PACKET_FRAMES) {
        this._flushCaptureBlock();
      }
    }
  }

  process(inputs, outputs) {
    const input = inputs[0] || [];

    // Batch microphone samples before transferring them to the main thread.
    // The copy happens before DSP; full packets transfer their buffers without
    // structured-cloning or allocating one message for every render quantum.
    this._captureInput(input);

    const output = outputs[0] || [];
    if (output.length === 0) return true;

    for (let channel = 0; channel < output.length; channel += 1) {
      if (!this.banks[channel]) {
        const bank = new CombResonatorBank(sampleRate, {
          resonance: this.configuration.resonance,
          mix: this.configuration.mix
        });
        bank.setNotes(this.configuration.frequencies, 0);
        this.banks[channel] = bank;
      }

      const inputChannel = input[channel] || input[0];
      if (!inputChannel) {
        output[channel].fill(0);
        continue;
      }
      this.banks[channel].processBlock(inputChannel, output[channel]);
    }
    return true;
  }
}

registerProcessor('lansky-comb', LanskyCombProcessor);
