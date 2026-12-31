import { CombResonatorBank } from './dsp-core.js';

class LanskyCombProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.banks = [];
    this.captureEnabled = false;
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
        return;
      }

      if (data.type === 'capture-stop') {
        this.captureEnabled = false;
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

  process(inputs, outputs) {
    const input = inputs[0] || [];

    // Copy the browser-delivered microphone signal before any resonator modifies it.
    // Transfer ownership of these copies so the audio render thread does not retain
    // extra buffers or structured-clone the audio block.
    if (this.captureEnabled && input.length > 0) {
      const channels = input.map((channel) => channel.slice());
      this.port.postMessage(
        { type: 'capture-block', channels },
        channels.map((channel) => channel.buffer)
      );
    }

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
