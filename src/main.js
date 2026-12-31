import { AudioEngine } from './audio-engine.js';
import { startSourceCapture } from './source-capture-flow.js';
import { chordFrequencies, getCombFrequencyResponse, transformResonanceFrequencies } from './dsp-core.js';

const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const CHORDS = {
  major: { label: 'Maior', intervals: [0, 4, 7] },
  minor: { label: 'Menor', intervals: [0, 3, 7] },
  sus2: { label: 'Suspenso 2', intervals: [0, 2, 7] },
  sus4: { label: 'Suspenso 4', intervals: [0, 5, 7] },
  dim: { label: 'Diminuto', intervals: [0, 3, 6] },
  aug: { label: 'Aumentado', intervals: [0, 4, 8] },
  seventh: { label: 'Sétima dominante', intervals: [0, 4, 7, 10] },
  major7: { label: 'Sétima maior', intervals: [0, 4, 7, 11] },
  minor7: { label: 'Sétima menor', intervals: [0, 3, 7, 10] }
};

const $ = (id) => document.getElementById(id);
const engine = new AudioEngine({
  onState: updateAudioState,
  onError: showError,
  onSourceRecordingReady: handleSourceRecordingReady
});
let activeMode = 'file';
let selectedCustomNotes = new Set([0, 4, 7]);
let loadedFileInfo = null;
let recordingUrl = null;
let recordingExtension = 'webm';
let sourceRecordingUrl = null;
let sourceCapture = null;
let currentFrequencies = [];
let monitorDry = false;
let processingBypassed = false;

function updateAudioState({ status, message }) {
  const statusText = $('audio-state');
  statusText.classList.remove('error-text');
  const light = $('status-light');
  statusText.textContent = message;
  light.className = `status-light ${status === 'live' || status === 'playing' ? 'is-active' : ''}`;
  if (status === 'live') $('mic-start').disabled = true;
  if (status !== 'live') $('mic-start').disabled = false;
  $('file-play').disabled = !loadedFileInfo || status === 'playing';
  $('file-pause').disabled = status !== 'playing';
  $('file-stop').disabled = !loadedFileInfo || (!engine.playbackIsActive && engine.getPlaybackTime() === 0);
}

function showError(error) {
  $('audio-state').textContent = error?.message || String(error);
  $('audio-state').classList.add('error-text');
}

function clearError() {
  $('audio-state').classList.remove('error-text');
}

function selectedFrequencies() {
  const octave = Number($('octave').value);
  const baseMidi = 12 * (octave + 1);
  if ($('chord-type').value === 'custom') {
    const notes = [...selectedCustomNotes].sort((a, b) => a - b);
    return notes.map((pitchClass) => chordFrequencies({
      rootMidi: baseMidi + pitchClass,
      intervals: [0]
    })[0]);
  }
  const root = Number($('root-note').value);
  return chordFrequencies({
    rootMidi: baseMidi + root,
    intervals: CHORDS[$('chord-type').value].intervals
  });
}

function drawResponse() {
  const canvas = $('response-graph');
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(rect.width * dpr);
  canvas.height = Math.round(rect.height * dpr);
  const context = canvas.getContext('2d');
  context.setTransform(dpr, 0, 0, dpr, 0, 0);
  const width = rect.width;
  const height = rect.height;
  const left = 36;
  const right = 10;
  const top = 12;
  const bottom = 24;
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;
  const resonance = Number($('resonance').value);
  const frequencies = currentFrequencies;
  const minHz = 40;
  const maxHz = 8_000;
  const xFor = (hz) => left + (Math.log(hz / minHz) / Math.log(maxHz / minHz)) * plotWidth;
  const yFor = (db) => top + ((6 - db) / 42) * plotHeight;

  context.clearRect(0, 0, width, height);
  context.font = '10px ui-monospace, SFMono-Regular, monospace';
  context.fillStyle = '#8b9692';
  context.strokeStyle = 'rgba(168,184,176,.13)';
  context.lineWidth = 1;
  for (const hz of [50, 100, 250, 500, 1_000, 2_500, 5_000]) {
    const x = xFor(hz);
    context.beginPath(); context.moveTo(x, top); context.lineTo(x, top + plotHeight); context.stroke();
    context.fillText(hz >= 1_000 ? `${hz / 1_000}k` : String(hz), x - 9, height - 7);
  }
  for (const db of [0, -12, -24, -36]) {
    const y = yFor(db);
    context.beginPath(); context.moveTo(left, y); context.lineTo(width - right, y); context.stroke();
    context.fillText(`${db}`, 3, y + 3);
  }

  context.beginPath();
  for (let i = 0; i <= plotWidth; i += 1) {
    const hz = minHz * (maxHz / minHz) ** (i / plotWidth);
    const magnitude = getCombFrequencyResponse(frequencies, hz, engine.getSampleRate() || 48_000, resonance);
    const db = Math.max(-36, Math.min(6, 20 * Math.log10(Math.max(0.0001, magnitude))));
    const x = left + i;
    const y = yFor(db);
    if (i === 0) context.moveTo(x, y); else context.lineTo(x, y);
  }
  context.strokeStyle = '#b8e45b';
  context.lineWidth = 2;
  context.stroke();
  context.lineTo(width - right, yFor(-36));
  context.lineTo(left, yFor(-36));
  context.closePath();
  context.fillStyle = 'rgba(184,228,91,.08)';
  context.fill();
}

function renderKeyboard() {
  const host = $('note-keyboard');
  host.replaceChildren();
  NOTE_NAMES.forEach((name, pitchClass) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `note-key ${selectedCustomNotes.has(pitchClass) ? 'is-selected' : ''}`;
    button.textContent = name;
    button.setAttribute('aria-pressed', String(selectedCustomNotes.has(pitchClass)));
    button.addEventListener('click', () => {
      $('chord-type').value = 'custom';
      if (selectedCustomNotes.has(pitchClass)) selectedCustomNotes.delete(pitchClass);
      else selectedCustomNotes.add(pitchClass);
      if (selectedCustomNotes.size === 0) selectedCustomNotes.add(pitchClass);
      renderKeyboard();
      refreshHarmonicSettings(true);
    });
    host.append(button);
  });
}

function updateHarmonicSummary() {
  const octave = Number($('octave').value);
  $('root-note').disabled = $('chord-type').value === 'custom';
  let names;
  if ($('chord-type').value === 'custom') {
    names = [...selectedCustomNotes].sort((a, b) => a - b).map((pitch) => NOTE_NAMES[pitch]);
  } else {
    const root = Number($('root-note').value);
    names = CHORDS[$('chord-type').value].intervals.map((interval) => NOTE_NAMES[(root + interval) % 12]);
  }
  $('harmonic-summary').textContent = `${names.join(' · ')}  /  oitava ${octave}`;
  $('frequency-count').textContent = `${names.length} ${names.length === 1 ? 'nota' : 'notas'} ressonantes`;
}

function refreshHarmonicSettings(notesChanged = false) {
  try {
    const rawFrequencies = selectedFrequencies();
    currentFrequencies = transformResonanceFrequencies(rawFrequencies, {
      referenceA4: Number($('reference-a4').value),
      detuneCents: Number($('detune').value),
      spread: Number($('spread').value)
    });
    const controls = {
      resonance: Number($('resonance').value),
      mix: processingBypassed || monitorDry ? 0 : Number($('mix').value),
      transitionMs: Number($('transition').value),
      frequencies: currentFrequencies
    };
    engine.setConfiguration(controls);
    engine.setMasterGainDb(Number($('output-gain').value));
    $('resonance-value').textContent = `${Math.round(controls.resonance * 100)}%`;
    $('mix-value').textContent = processingBypassed || monitorDry ? '0% · seco' : `${Math.round(controls.mix * 100)}%`;
    $('transition-value').textContent = `${controls.transitionMs} ms`;
    $('reference-a4-value').textContent = `${Number($('reference-a4').value).toFixed(1)} Hz`;
    $('detune-value').textContent = `${Number($('detune').value)} cents`;
    $('spread-value').textContent = `${Math.round(Number($('spread').value) * 100)}%`;
    $('output-gain-value').textContent = `${Number($('output-gain').value).toFixed(1)} dB`;
    updateHarmonicSummary();
    drawResponse();
    clearError();
  } catch (error) {
    showError(error);
  }
}

async function setMode(mode) {
  try {
    // Await any pre-DSP source capture before closing the microphone tracks.
    await engine.stopInput();
  } catch (error) {
    showError(error);
    return false;
  }

  activeMode = mode;
  document.querySelectorAll('[data-mode]').forEach((button) => {
    const selected = button.dataset.mode === mode;
    button.classList.toggle('is-active', selected);
    button.setAttribute('aria-pressed', String(selected));
  });
  $('file-panel').hidden = mode !== 'file';
  $('live-panel').hidden = mode !== 'live';
  $('source-description').textContent = mode === 'file'
    ? 'Carregue uma gravação e escute o material atravessando o banco harmônico.'
    : 'Capture o ambiente, grave a fonte original e monitore a transformação pelos fones.';
  clearError();
  return true;
}

$('mode-file').addEventListener('click', () => { void setMode('file'); });
$('mode-live').addEventListener('click', () => { void setMode('live'); });

$('audio-file').addEventListener('change', async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    $('file-name').textContent = 'Lendo arquivo…';
    const info = await engine.loadFile(file);
    updateLoadedFileInfo(info);
    updateAudioState({ status: 'ready', message: 'Arquivo carregado. Pronto para processar.' });
    clearError();
  } catch (error) { showError(error); }
});

$('file-play').addEventListener('click', async () => {
  try {
    refreshHarmonicSettings(true);
    await engine.playFile();
    clearError();
  } catch (error) { showError(error); }
});

$('file-pause').addEventListener('click', () => {
  engine.pauseFile();
});

$('file-stop').addEventListener('click', async () => {
  try {
    await engine.stopFile();
    $('file-position').value = '0';
    $('file-current-time').textContent = '0:00';
  } catch (error) { showError(error); }
});

$('file-position').addEventListener('change', async () => {
  try {
    await engine.seekFile(Number($('file-position').value));
    $('file-current-time').textContent = formatTime(engine.getPlaybackTime());
  } catch (error) { showError(error); }
});

$('mic-start').addEventListener('click', async () => {
  try {
    refreshHarmonicSettings(true);
    await engine.startMicrophone();
    clearError();
  } catch (error) { showError(error); }
});
$('mic-stop').addEventListener('click', async () => {
  try {
    await engine.stopInput();
  } catch (error) { showError(error); }
});

function updateLoadedFileInfo(info) {
  loadedFileInfo = info;
  $('file-name').textContent = info.name;
  $('file-details').textContent = `${formatTime(info.duration)} · ${info.channels} canal(is) · ${info.sampleRate.toLocaleString('pt-BR')} Hz`;
  $('file-play').disabled = false;
  $('file-pause').disabled = true;
  $('file-stop').disabled = false;
  $('file-position').max = String(info.duration);
  $('file-position').value = '0';
  $('file-position').disabled = false;
  $('file-total-time').textContent = formatTime(info.duration);
  $('file-current-time').textContent = '0:00';
}

function handleSourceRecordingReady(capture) {
  sourceCapture = capture;
  if (sourceRecordingUrl) URL.revokeObjectURL(sourceRecordingUrl);
  sourceRecordingUrl = URL.createObjectURL(capture.blob);

  const download = $('download-source');
  download.href = sourceRecordingUrl;
  download.download = capture.filename;
  download.hidden = false;
  $('process-source-btn').hidden = false;
  $('source-record-btn').textContent = 'Gravar outra fonte original';
  $('source-record-indicator').classList.remove('is-recording');
  $('source-record-label').textContent =
    `${formatTime(capture.duration)} · ${capture.channels} canal(is) · ${capture.sampleRate.toLocaleString('pt-BR')} Hz · ${(capture.blob.size / 1_048_576).toFixed(2)} MB · PCM 24-bit`;
}

$('source-record-btn').addEventListener('click', async () => {
  const button = $('source-record-btn');
  const label = $('source-record-label');
  try {
    if (engine.sourceRecording) {
      await engine.stopSourceRecording();
    } else {
      // Unlock iOS audio synchronously on this tap, before mode switching awaits.
      engine.unlockAudioOutput();
      // One tap from either mode switches to live, requests microphone access,
      // and starts the dry pre-DSP capture. No hidden prerequisite button.
      button.disabled = true;
      label.textContent = 'Ativando microfone e preparando a captura…';
      const started = await startSourceCapture(engine, () => setMode('live'));
      if (!started) return;

      if (sourceRecordingUrl) URL.revokeObjectURL(sourceRecordingUrl);
      sourceRecordingUrl = null;
      sourceCapture = null;
      $('download-source').hidden = true;
      $('process-source-btn').hidden = true;
      button.textContent = 'Parar e salvar fonte';
      $('source-record-indicator').classList.add('is-recording');
      label.textContent = 'Gravando o sinal do microfone antes dos filtros…';
    }
    clearError();
  } catch (error) {
    showError(error);
  } finally {
    button.disabled = false;
  }
});

$('process-source-btn').addEventListener('click', async () => {
  if (!sourceCapture) return;
  try {
    const switched = await setMode('file');
    if (!switched) return;

    const info = await engine.loadFile(sourceCapture.blob, sourceCapture.filename);
    updateLoadedFileInfo(info);
    refreshHarmonicSettings(true);
    await engine.playFile();
    clearError();
  } catch (error) {
    showError(error);
  }
});

$('record-btn').addEventListener('click', async () => {
  try {
    if (engine.recording) {
      const blob = await engine.stopRecording();
      if (recordingUrl) URL.revokeObjectURL(recordingUrl);
      recordingUrl = URL.createObjectURL(blob);
      const isMp4 = blob.type.includes('mp4');
      recordingExtension = isMp4 ? 'm4a' : 'webm';
      const download = $('download-record');
      download.href = recordingUrl;
      download.download = `lanskygator-${new Date().toISOString().replace(/[:.]/g, '-')}.${recordingExtension}`;
      download.hidden = false;
      $('record-btn').textContent = 'Gravar novamente';
      $('record-indicator').classList.remove('is-recording');
      $('record-label').textContent = `Arquivo pronto · ${(blob.size / 1_048_576).toFixed(2)} MB · ${blob.type || 'formato do navegador'}`;
    } else {
      engine.startRecording();
      $('record-btn').textContent = 'Parar gravação';
      $('download-record').hidden = true;
      $('record-indicator').classList.add('is-recording');
      $('record-label').textContent = 'Gravando a saída processada…';
    }
    clearError();
  } catch (error) { showError(error); }
});

$('root-note').addEventListener('change', () => {
  if ($('chord-type').value !== 'custom') {
    const root = Number($('root-note').value);
    selectedCustomNotes = new Set(CHORDS[$('chord-type').value].intervals.map((interval) => (root + interval) % 12));
    renderKeyboard();
  }
  refreshHarmonicSettings(true);
});
$('octave').addEventListener('change', () => refreshHarmonicSettings(true));
$('chord-type').addEventListener('change', () => {
  if ($('chord-type').value !== 'custom') {
    const root = Number($('root-note').value);
    const intervals = CHORDS[$('chord-type').value].intervals;
    selectedCustomNotes = new Set(intervals.map((interval) => (root + interval) % 12));
  }
  renderKeyboard();
  refreshHarmonicSettings(true);
});

['resonance', 'mix', 'transition', 'reference-a4', 'detune', 'spread'].forEach((id) => {
  $(id).addEventListener('input', () => refreshHarmonicSettings(false));
});
$('output-gain').addEventListener('input', () => refreshHarmonicSettings(false));

function setMonitorMode(dry) {
  monitorDry = dry;
  $('monitor-dry').classList.toggle('button-primary', dry);
  $('monitor-dry').classList.toggle('button-quiet', !dry);
  $('monitor-wet').classList.toggle('button-primary', !dry);
  $('monitor-wet').classList.toggle('button-quiet', dry);
  $('monitor-dry').setAttribute('aria-pressed', String(dry));
  $('monitor-wet').setAttribute('aria-pressed', String(!dry));
  refreshHarmonicSettings(false);
}
$('monitor-dry').addEventListener('click', () => setMonitorMode(true));
$('monitor-wet').addEventListener('click', () => setMonitorMode(false));
$('bypass').addEventListener('click', () => {
  processingBypassed = !processingBypassed;
  $('bypass').setAttribute('aria-pressed', String(processingBypassed));
  $('bypass').classList.toggle('button-primary', processingBypassed);
  $('bypass').classList.toggle('button-quiet', !processingBypassed);
  $('bypass').textContent = processingBypassed ? 'Bypass ativo · restaurar DSP' : 'Bypass do processamento';
  refreshHarmonicSettings(false);
});

const transportTimer = window.setInterval(() => {
  if (!engine.fileBuffer) return;
  const current = engine.getPlaybackTime();
  $('file-position').value = String(current);
  $('file-current-time').textContent = formatTime(current);
}, 150);

function formatTime(seconds) {
  const minutes = Math.floor(seconds / 60);
  const remainder = Math.floor(seconds % 60).toString().padStart(2, '0');
  return `${minutes}:${remainder}`;
}

// Initialize the selected chord and draw a useful static response before audio starts.
selectedCustomNotes = new Set(CHORDS.major.intervals);
renderKeyboard();
refreshHarmonicSettings(true);
window.addEventListener('resize', drawResponse);
window.addEventListener('beforeunload', () => {
  if (recordingUrl) URL.revokeObjectURL(recordingUrl);
  if (sourceRecordingUrl) URL.revokeObjectURL(sourceRecordingUrl);
  window.clearInterval(transportTimer);
});
