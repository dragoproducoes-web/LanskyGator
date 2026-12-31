export class AudioEngine {
  constructor({ onState = () => {}, onError = () => {} } = {}) {
    this.onState = onState;
    this.onError = onError;
    this.context = null;
    this.processor = null;
    this.analyser = null;
    this.recordDestination = null;
    this.activeSource = null;
    this.microphoneStream = null;
    this.fileBuffer = null;
    this.recorder = null;
    this.recordChunks = [];
    this.recording = false;
    this.currentMode = null;
    this.configuration = {
      frequencies: [],
      resonance: 0.72,
      mix: 0.72,
      transitionMs: 180
    };
  }

  async ensureReady() {
    if (!window.AudioContext && !window.webkitAudioContext) {
      throw new Error('Este navegador não oferece Web Audio API.');
    }
    if (!this.context) {
      const Context = window.AudioContext || window.webkitAudioContext;
      this.context = new Context({ latencyHint: 'interactive' });
      if (!this.context.audioWorklet || !window.AudioWorkletNode) {
        throw new Error('AudioWorklet não está disponível neste navegador.');
      }
      await this.context.audioWorklet.addModule(new URL('./audio-worklet.js', import.meta.url));
      this.processor = new AudioWorkletNode(this.context, 'lansky-comb', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [2],
        channelCount: 2,
        channelCountMode: 'max',
        channelInterpretation: 'speakers'
      });
      const outputGain = this.context.createGain();
      outputGain.gain.value = 0.78;
      this.analyser = this.context.createAnalyser();
      this.analyser.fftSize = 2048;
      this.analyser.smoothingTimeConstant = 0.82;
      this.recordDestination = this.context.createMediaStreamDestination();
      this.processor.port.postMessage({ type: 'configure', config: this.configuration });
      this.processor.connect(outputGain);
      outputGain.connect(this.analyser);
      this.analyser.connect(this.context.destination);
      this.analyser.connect(this.recordDestination);
    }
    if (this.context.state !== 'running') await this.context.resume();
    return this.context;
  }

  async loadFile(file) {
    if (!file) throw new Error('Escolha um arquivo de áudio primeiro.');
    const context = await this.ensureReady();
    const bytes = await file.arrayBuffer();
    this.fileBuffer = await context.decodeAudioData(bytes.slice(0));
    return {
      name: file.name,
      duration: this.fileBuffer.duration,
      sampleRate: this.fileBuffer.sampleRate,
      channels: this.fileBuffer.numberOfChannels
    };
  }

  async playFile() {
    if (!this.fileBuffer) throw new Error('Carregue um arquivo de áudio antes de reproduzir.');
    await this.ensureReady();
    this.stopInput();
    const source = this.context.createBufferSource();
    source.buffer = this.fileBuffer;
    source.connect(this.processor);
    source.onended = () => {
      if (this.activeSource === source) {
        this.activeSource = null;
        this.onState({ status: 'ready', message: 'Reprodução concluída.' });
      }
    };
    this.activeSource = source;
    this.currentMode = 'file';
    source.start();
    this.onState({ status: 'playing', message: 'Processando arquivo.' });
  }

  async startMicrophone() {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('A captura do microfone não está disponível. Use HTTPS e um navegador compatível.');
    }
    await this.ensureReady();
    this.stopInput();
    this.microphoneStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        channelCount: { ideal: 2 }
      }
    });
    const source = this.context.createMediaStreamSource(this.microphoneStream);
    source.connect(this.processor);
    this.activeSource = source;
    this.currentMode = 'live';
    this.onState({ status: 'live', message: 'Microfone ativo. Ouça pelos fones.' });
  }

  stopInput() {
    if (this.activeSource) {
      try {
        if (typeof this.activeSource.stop === 'function') this.activeSource.stop();
      } catch { /* source já encerrada */ }
      try { this.activeSource.disconnect(); } catch { /* já desconectada */ }
      this.activeSource = null;
    }
    if (this.microphoneStream) {
      for (const track of this.microphoneStream.getTracks()) track.stop();
      this.microphoneStream = null;
    }
    this.currentMode = null;
    this.onState({ status: 'ready', message: 'Entrada interrompida.' });
  }

  setConfiguration(config) {
    this.configuration = { ...this.configuration, ...config };
    if (!this.processor) return;
    this.processor.port.postMessage({ type: 'configure', config });
  }

  startRecording() {
    if (!this.recordDestination || !this.activeSource) throw new Error('Ative um arquivo ou o microfone antes de gravar.');
    if (!window.MediaRecorder) throw new Error('MediaRecorder não é compatível com este navegador.');
    if (this.recorder?.state === 'recording') return;

    const preferredTypes = [
      'audio/webm;codecs=opus',
      'audio/mp4',
      'audio/webm'
    ];
    const mimeType = preferredTypes.find((type) => MediaRecorder.isTypeSupported?.(type));
    this.recorder = new MediaRecorder(
      this.recordDestination.stream,
      mimeType ? { mimeType } : undefined
    );
    this.recordChunks = [];
    this.recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) this.recordChunks.push(event.data);
    };
    this.recorder.start(250);
    this.recording = true;
    this.onState({ status: this.currentMode || 'ready', message: 'Gravando o áudio processado.' });
  }

  stopRecording() {
    if (!this.recorder || this.recorder.state !== 'recording') {
      return Promise.reject(new Error('Não há gravação em andamento.'));
    }
    return new Promise((resolve, reject) => {
      const recorder = this.recorder;
      recorder.onerror = () => reject(new Error('A gravação não pôde ser concluída.'));
      recorder.onstop = () => {
        const type = recorder.mimeType || this.recordChunks[0]?.type || 'audio/webm';
        const blob = new Blob(this.recordChunks, { type });
        this.recording = false;
        this.recorder = null;
        this.onState({ status: this.currentMode || 'ready', message: 'Gravação pronta para baixar.' });
        resolve(blob);
      };
      recorder.stop();
    });
  }

  getSampleRate() {
    return this.context?.sampleRate || null;
  }
}
