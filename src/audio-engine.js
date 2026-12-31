import { WavPcmRecorder } from './wav-pcm.js';

export class AudioEngine {
  constructor({ onState = () => {}, onError = () => {}, onSourceRecordingReady = () => {} } = {}) {
    this.onState = onState;
    this.onError = onError;
    this.onSourceRecordingReady = onSourceRecordingReady;
    this.context = null;
    this.processor = null;
    this.analyser = null;
    this.outputGain = null;
    this.masterGainDb = -2.2;
    this.playbackOffset = 0;
    this.playbackStartedAt = 0;
    this.playbackIsActive = false;
    this.recordDestination = null;
    this.activeSource = null;
    this.microphoneStream = null;
    this.fileBuffer = null;
    this.recorder = null;
    this.recordChunks = [];
    this.recording = false;
    this.sourceRecorder = null;
    this.sourceRecording = false;
    this.pendingSourceStop = null;
    this.sourceCaptureError = null;
    this.lastSourceCapture = null;
    this.currentMode = null;
    this.configuration = {
      frequencies: [],
      resonance: 0.72,
      mix: 0.72,
      transitionMs: 180
    };
  }

  _activateAudioOutput() {
    if (!this.context) return Promise.resolve();

    // Call both unlock APIs synchronously, before the first await in the
    // user-gesture path. iOS Safari may otherwise suspend either layer.
    const resumePromise = this.context.state !== 'running'
      ? this.context.resume()
      : Promise.resolve();

    if (this.outputElement && this.outputElement.paused) {
      try {
        const playPromise = this.outputElement.play();
        if (playPromise && typeof playPromise.catch === 'function') {
          playPromise.catch((error) => {
            this.onError(new Error(
              `O Safari não liberou a saída de áudio. Toque em reproduzir novamente. ${error?.message || ''}`.trim()
            ));
          });
        }
      } catch (error) {
        this.onError(error);
      }
    }
    return resumePromise;
  }

  _prepareAudioOutput() {
    if (this.context) return;

    if (!window.AudioContext && !window.webkitAudioContext) {
      throw new Error('Este navegador não oferece Web Audio API.');
    }
    const Context = window.AudioContext || window.webkitAudioContext;
    this.context = new Context({ latencyHint: 'interactive' });
    if (!this.context.audioWorklet || !window.AudioWorkletNode) {
      throw new Error('AudioWorklet não está disponível neste navegador.');
    }

    this.outputDestination = this.context.createMediaStreamDestination();
    this.outputElement = document.createElement('audio');
    this.outputElement.autoplay = true;
    this.outputElement.playsInline = true;
    this.outputElement.muted = false;
    this.outputElement.setAttribute('aria-hidden', 'true');
    this.outputElement.tabIndex = -1;
    Object.assign(this.outputElement.style, {
      position: 'fixed',
      width: '1px',
      height: '1px',
      opacity: '0',
      pointerEvents: 'none',
      left: '-2px',
      bottom: '-2px'
    });
    this.outputElement.srcObject = this.outputDestination.stream;
    document.body.append(this.outputElement);

  }

  _loadAudioWorkletModule() {
    if (this.modulePromise) return this.modulePromise;
    this.modulePromise = this.context.audioWorklet.addModule(
      new URL('./audio-worklet.js', import.meta.url)
    );
    this.modulePromise.catch((error) => this.onError(error));
    return this.modulePromise;
  }

  unlockAudioOutput() {
    // Public synchronous entry point for controls that perform async work
    // before starting the microphone (notably source-recording mode).
    this._prepareAudioOutput();
    const resumePromise = this._activateAudioOutput();
    this._loadAudioWorkletModule();
    return resumePromise;
  }

  async ensureReady() {
    this._prepareAudioOutput();
    const resumePromise = this._activateAudioOutput();

    if (!this.processor) {
      await this._loadAudioWorkletModule();
      this.processor = new AudioWorkletNode(this.context, 'lansky-comb', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [2],
        channelCount: 2,
        channelCountMode: 'max',
        channelInterpretation: 'speakers'
      });
      this.processor.port.onmessage = ({ data }) => this._handleWorkletMessage(data);
      this.outputGain = this.context.createGain();
      this.outputGain.gain.value = 10 ** (this.masterGainDb / 20);
      this.analyser = this.context.createAnalyser();
      this.analyser.fftSize = 2048;
      this.analyser.smoothingTimeConstant = 0.82;
      this.recordDestination = this.context.createMediaStreamDestination();
      this.processor.port.postMessage({ type: 'configure', config: this.configuration });
      this.processor.connect(this.outputGain);
      this.outputGain.connect(this.analyser);
      this.analyser.connect(this.outputDestination);
      this.analyser.connect(this.recordDestination);
    }

    await resumePromise;
    return this.context;
  }

  _handleWorkletMessage(data) {
    if (!data || typeof data.type !== 'string') return;

    if (data.type === 'capture-block') {
      if (!this.sourceRecording || !this.sourceRecorder) return;
      try {
        this.sourceRecorder.append(data.channels);
      } catch (error) {
        this.sourceCaptureError = error;
        this.onError(error);
      }
      return;
    }

    if (data.type === 'capture-error') {
      this.sourceCaptureError = new Error(data.message || 'A captura da fonte original falhou.');
      this.onError(this.sourceCaptureError);
      return;
    }

    if (data.type !== 'capture-stopped' || !this.pendingSourceStop) return;

    const pending = this.pendingSourceStop;
    this.pendingSourceStop = null;
    clearTimeout(pending.timeout);

    try {
      if (this.sourceCaptureError) throw this.sourceCaptureError;
      const result = this.sourceRecorder.finish();
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
      const capture = {
        ...result,
        filename: `lanskygator-fonte-original-${timestamp}.wav`
      };
      this.sourceRecorder = null;
      this.sourceRecording = false;
      this.sourceCaptureError = null;
      this.lastSourceCapture = capture;
      this.onSourceRecordingReady(capture);
      this.onState({
        status: this.currentMode || 'ready',
        message: 'Fonte original gravada em WAV PCM 24-bit.'
      });
      pending.resolve(capture);
    } catch (error) {
      this.sourceRecorder?.cancel();
      this.sourceRecorder = null;
      this.sourceRecording = false;
      this.sourceCaptureError = null;
      this.onError(error);
      pending.reject(error);
    }
  }

  async loadFile(file, displayName = null) {
    if (!file) throw new Error('Escolha um arquivo de áudio primeiro.');
    const context = await this.ensureReady();
    const bytes = await file.arrayBuffer();
    this.fileBuffer = await context.decodeAudioData(bytes.slice(0));
    return {
      name: file.name || displayName || 'áudio capturado',
      duration: this.fileBuffer.duration,
      sampleRate: this.fileBuffer.sampleRate,
      channels: this.fileBuffer.numberOfChannels
    };
  }

  async playFile(offset = this.playbackOffset) {
    if (!this.fileBuffer) throw new Error('Carregue um arquivo de áudio antes de reproduzir.');
    await this.ensureReady();
    const startAt = Math.min(this.fileBuffer.duration, Math.max(0, Number(offset) || 0));
    await this.stopInput();
    const source = this.context.createBufferSource();
    source.buffer = this.fileBuffer;
    source.connect(this.processor);
    source.onended = () => {
      if (this.activeSource === source) {
        this.activeSource = null;
        this.playbackIsActive = false;
        this.playbackOffset = 0;
        this.onState({ status: 'ready', message: 'Reprodução concluída.' });
      }
    };
    this.activeSource = source;
    this.currentMode = 'file';
    this.playbackOffset = startAt;
    this.playbackStartedAt = this.context.currentTime;
    this.playbackIsActive = true;
    source.start(0, startAt);
    this.onState({ status: 'playing', message: 'Reproduzindo e processando arquivo.' });
  }

  pauseFile() {
    if (!this.playbackIsActive || this.currentMode !== 'file' || !this.activeSource) return false;
    this.playbackOffset = Math.min(
      this.fileBuffer?.duration || 0,
      this.playbackOffset + Math.max(0, this.context.currentTime - this.playbackStartedAt)
    );
    const source = this.activeSource;
    this.activeSource = null;
    this.playbackIsActive = false;
    try { source.stop(); } catch { /* source may have ended */ }
    try { source.disconnect(); } catch { /* already disconnected */ }
    this.onState({ status: 'paused', message: 'Reprodução pausada.' });
    return true;
  }

  async stopFile() {
    if (this.activeSource && this.currentMode === 'file') {
      const source = this.activeSource;
      this.activeSource = null;
      try { source.stop(); } catch { /* source may have ended */ }
      try { source.disconnect(); } catch { /* already disconnected */ }
    }
    this.playbackIsActive = false;
    this.playbackOffset = 0;
    this.currentMode = null;
    this.onState({ status: 'ready', message: 'Reprodução parada.' });
  }

  async seekFile(offset) {
    if (!this.fileBuffer) return;
    const wasPlaying = this.playbackIsActive;
    const target = Math.min(this.fileBuffer.duration, Math.max(0, Number(offset) || 0));
    if (wasPlaying) this.pauseFile();
    this.playbackOffset = target;
    if (wasPlaying) await this.playFile(target);
    else this.onState({ status: 'paused', message: 'Posição de reprodução atualizada.' });
  }

  getPlaybackTime() {
    if (!this.fileBuffer) return 0;
    if (!this.playbackIsActive) return this.playbackOffset;
    return Math.min(this.fileBuffer.duration,
      this.playbackOffset + Math.max(0, this.context.currentTime - this.playbackStartedAt));
  }

  getFileDuration() {
    return this.fileBuffer?.duration || 0;
  }

  setMasterGainDb(db) {
    const value = Math.max(-24, Math.min(0, Number(db) || 0));
    this.masterGainDb = value;
    if (!this.outputGain || !this.context) return;
    this.outputGain.gain.setTargetAtTime(10 ** (value / 20), this.context.currentTime, 0.025);
  }

  async startMicrophone() {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('A captura do microfone não está disponível. Use HTTPS e um navegador compatível.');
    }
    await this.ensureReady();
    await this.stopInput();
    this.playbackOffset = 0;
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

  startSourceRecording() {
    if (
      this.currentMode !== 'live' ||
      !this.microphoneStream ||
      !this.activeSource ||
      !this.processor ||
      !this.context
    ) {
      throw new Error('Ative o microfone ao vivo antes de gravar a fonte original.');
    }
    if (this.sourceRecording) throw new Error('A fonte original já está sendo gravada.');

    const recorder = new WavPcmRecorder();
    recorder.start(this.context.sampleRate);
    this.sourceRecorder = recorder;
    this.sourceCaptureError = null;
    this.sourceRecording = true;
    this.processor.port.postMessage({ type: 'capture-start' });
    this.onState({ status: 'live', message: 'Gravando a fonte original do microfone.' });
  }

  stopSourceRecording() {
    if (!this.sourceRecording || !this.sourceRecorder || !this.processor) {
      return Promise.reject(new Error('Não há gravação da fonte original em andamento.'));
    }
    if (this.pendingSourceStop) return this.pendingSourceStop.promise;

    let resolve;
    let reject;
    const promise = new Promise((resolvePromise, rejectPromise) => {
      resolve = resolvePromise;
      reject = rejectPromise;
    });
    const timeout = setTimeout(() => {
      if (this.pendingSourceStop?.promise !== promise) return;
      this.pendingSourceStop = null;
      reject(new Error('O AudioWorklet não confirmou o fim da gravação. O microfone continua ativo para evitar perder a fonte.'));
    }, 10_000);
    this.pendingSourceStop = { promise, resolve, reject, timeout };

    try {
      this.processor.port.postMessage({ type: 'capture-stop' });
    } catch (error) {
      clearTimeout(timeout);
      this.pendingSourceStop = null;
      reject(error);
    }
    return promise;
  }

  async stopInput() {
    let capture = null;
    let captureError = null;
    // Do not stop MediaStream tracks until the worklet has flushed every
    // previously posted capture block and the WAV Blob has been finalized.
    if (this.sourceRecording) {
      try {
        capture = await this.stopSourceRecording();
      } catch (error) {
        // A timeout or failed stop post leaves capture active: keep the mic
        // alive so that in-flight source data is not silently discarded.
        if (this.sourceRecording || this.pendingSourceStop) throw error;
        // The worklet acknowledged the stop, but WAV finalization failed
        // (for example, the user stopped before the first audio block).
        // It is now safe to close the microphone while reporting the error.
        captureError = error;
      }
    }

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
    this.playbackIsActive = false;
    this.playbackOffset = 0;
    this.onState({ status: 'ready', message: 'Entrada interrompida.' });
    if (captureError) throw captureError;
    return capture;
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
