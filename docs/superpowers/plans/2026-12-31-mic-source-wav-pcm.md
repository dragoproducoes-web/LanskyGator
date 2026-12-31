# Microphone Source WAV PCM Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a separate pre-DSP microphone source recorder that exports uncompressed 24-bit PCM WAV and can be sent through the existing file-processing path.

**Architecture:** The AudioWorklet copies microphone input only while source capture is active, batches it into 2,048-frame packets, transfers packet buffers to the main thread, and flushes the final partial packet before the stop ACK. A dedicated recorder converts each block to interleaved signed PCM24 and builds a RIFF/WAVE Blob. AudioEngine coordinates capture acknowledgements and track shutdown; the existing processed-bus MediaRecorder remains unchanged.

**Tech Stack:** JavaScript ES modules, Web Audio API, AudioWorklet, Blob, Node.js 22 built-in test runner, GitHub Actions / Pages.

**Spec:** `docs/superpowers/specs/2026-12-31-mic-source-wav-pcm.md`

## Global Constraints

- Keep `main` unchanged; all work stays on `feat/mic-source-wav-pcm`.
- Preserve the existing DSP algorithm, filter controls, file playback behavior, and processed-output recorder.
- The source recording is pre-DSP PCM delivered by the browser, not a claim of bit-perfect hardware ADC capture.
- WAV output is PCM integer, 24-bit, little-endian, with the actual AudioContext sample rate and actual input channel count.
- Use real-time feature capability and observable errors; do not claim physical iPhone Safari validation without that device test.
- Finish/acknowledge source capture before stopping microphone tracks.
- Keep dependencies unchanged unless a concrete test requirement proves otherwise.

## Review Focus

- Empty/zero-frame capture: reject without emitting malformed WAV.
- Mono and stereo input, including channel layout and interleaving.
- NaN, infinities, and samples outside [-1, 1]: finite, clipped PCM values.
- Stop requested while blocks are in flight: preserve all prior blocks before track stop.
- Mode switch/file playback while source recording: auto-finalize and expose the capture rather than silently discarding it.

---

### Task 1: Make the existing source tree reviewable

**Files:**
- Create: `index.html`, `styles.css`, `package.json`
- Create: `src/dsp-core.js`, `src/audio-worklet.js`, `src/audio-engine.js`, `src/main.js`
- Create: `test/dsp-core.test.js`
- Modify: `.github/workflows/deploy.yml`
- Delete: `.build/source-parts/README.md` and `.build/source-parts/part-*.b64`

**Interfaces:**
- The extracted files must be byte-for-byte the current archive contents.
- Workflow builds `dist/` by copying the tracked root application files; `npm test` runs from repository root.

- [x] **Step 1: Extract the current archive to the named tracked paths without changing contents.**
- [x] **Step 2: Update the workflow to run `npm test` and syntax-check `src/*.js` from the tracked source, then copy `index.html`, `styles.css`, and `src/` to `dist/` for Pages.**
- [x] **Step 3: Remove the now-obsolete encoded source fragments.**
- [x] **Step 4: Run the baseline suite with Node.js 22; expected: the same 9 DSP tests pass (Actions run 52911202209: 9/9).**
- [x] **Step 5: Run JavaScript syntax checks; expected: exit 0 for every `src/*.js` (Actions run 52911202209).**
- [x] **Step 6: Commit as `chore: make LanskyGator source directly reviewable` (`eaa345b`).**

### Task 2: Add the PCM24 WAV recorder with tests first

**Files:**
- Create: `src/wav-pcm.js`
- Create: `test/wav-pcm.test.js`

**Interfaces:**
- `WavPcmRecorder.start(sampleRate): void`
- `WavPcmRecorder.append(channels: Float32Array[]): void`
- `WavPcmRecorder.finish(): { blob: Blob, sampleRate: number, channels: number, frames: number, duration: number }`
- `WavPcmRecorder.cancel(): void`

- [x] **Step 1: Write tests for 44-byte RIFF/WAVE header, PCM format tag 1, 24-bit sample width, sample rate, channel count, byte rate, block alignment, and exact data length.**
- [x] **Step 2: Run `node --test test/wav-pcm.test.js`; expected: FAIL because `src/wav-pcm.js` does not exist (Actions run 52911341105: 9 pass, import fails with `ERR_MODULE_NOT_FOUND`).**
- [x] **Step 3: Add tests for mono/stereo interleaving, signed little-endian conversion, +1/-1 endpoints, clipping, non-finite samples, mismatched blocks, unsupported channel count, invalid sample rate, and empty recording.**
- [x] **Step 4: Implement the recorder in `src/wav-pcm.js`, encoding each appended block to PCM24 and creating one WAV Blob at finish.**
- [x] **Step 5: Run `node --test test/wav-pcm.test.js`; expected: all WAV recorder tests pass (Actions run 52911428964: 18/18 suite tests pass).**
- [x] **Step 6: Commit as `feat: add 24-bit PCM WAV encoder` (`1c0b4a1`).**

### Task 3: Capture pre-DSP blocks and coordinate AudioEngine lifecycle

**Files:**
- Modify: `src/audio-worklet.js`
- Modify: `src/audio-engine.js`
- Create: `test/audio-worklet-capture.test.js`
- Create: `test/audio-engine-capture.test.js`

**Interfaces:**
- Worklet messages: `{ type: 'capture-start' }`, `{ type: 'capture-stop' }`, `{ type: 'capture-block', channels: Float32Array[] }`, and `{ type: 'capture-stopped' }`.
- AudioEngine methods: `startSourceRecording(): void`, `stopSourceRecording(): Promise<SourceCapture>`, `stopInput(): Promise<SourceCapture | null>`.
- SourceCapture: `{ blob, sampleRate, channels, frames, duration, filename }`.

- [x] **Step 1: Write a mocked AudioWorklet test proving the posted capture block equals original input samples while the DSP output is different.**
- [x] **Step 2: Run `node --test test/audio-worklet-capture.test.js`; expected: FAIL because capture messages did not exist (Actions run 52911607064).**
- [x] **Step 3: Write an AudioEngine test proving `stopInput()` does not stop microphone tracks until the capture-stopped acknowledgement and WAV finalization occur.**
- [x] **Step 4: Run `node --test test/audio-engine-capture.test.js`; expected: FAIL because source-capture lifecycle did not exist (Actions run 52911607064).**
- [x] **Step 5: Add conditional pre-DSP capture in 2,048-frame packets, transferring buffers and flushing the partial final packet before the stop ACK (`ef03e8b`, batching `5cfa2e7`).**
- [x] **Step 6: Add WavPcmRecorder integration to AudioEngine, an ACK-backed stop promise, async `stopInput()`, Blob-compatible `loadFile(file, displayName?)`, and safe cleanup after acknowledged empty/failed capture (`79c68fa`, `7f79473`, `a088bdd`).**
- [x] **Step 7: Run both focused test files; expected: all capture lifecycle tests pass (Actions run 52911825398).**
- [x] **Step 8: Run `npm test`; expected: DSP, WAV, worklet, and engine tests all pass (24/24, Actions run 52912592279).**
- [x] **Step 9: Commit as `feat: capture original microphone input before DSP` (`ef03e8b`, `79c68fa`, test adjustment `7e43c9f`, empty-capture fix `7f79473`, packet batching `5cfa2e7` / `a088bdd`).**

### Task 4: Add separate source-recording controls and documentation

**Files:**
- Modify: `index.html`
- Modify: `styles.css`
- Modify: `src/main.js`
- Modify: `README.md`
- Modify: `docs/LANSKYGATOR_MASTER_PROMPT.md`

**Interfaces:**
- Live mode controls: `source-record-btn`, `download-source`, `process-source-btn`, `source-record-label`, and `source-record-indicator`.
- AudioEngine callback: `onSourceRecordingReady(capture)`.

- [x] **Step 1: Add UI elements with separate labels for source-original WAV and processed-output recording.**
- [x] **Step 2: Add main.js handlers for start/stop source recording, WAV download, and loading the capture into file mode through the existing engine.**
- [x] **Step 3: Update mode/input transitions to await `stopInput()` and preserve any completed source capture.**
- [x] **Step 4: Add compact responsive styles for source capture status and controls.**
- [x] **Step 5: Update README and master prompt with source recording and the pre-DSP/browser-capture limitation.**
- [x] **Step 6: Run `npm test` and syntax checks; expected: 24/24 tests pass and all source files parse (Actions run 52912592279).**
- [x] **Step 7: Commit as `feat: expose original microphone WAV recording` (`fc0da66`; follow-up edge-case, capture-packet, and test commits listed in Task 3).**

## Final Verification

- Re-read the spec and verify each requirement against the UI, engine, worklet, and tests.
- Run `npm test` from the repository root under Node.js 22 and read the complete summary.
- Run `node --check` for every `src/*.js`.
- Verify GitHub Actions on `feat/mic-source-wav-pcm` reaches success and GitHub Pages publishes the preview.
- Verify the deployed page URL directly; do not claim iOS Safari tested unless physically tested on an iPhone.
- Perform a separate code review pass. If no independent reviewer tool is available, record that this was a self-review and note its limitation.
- Do not merge into `main`.
