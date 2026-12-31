export async function startSourceCapture(engine, switchToLiveMode) {
  if (engine.sourceRecording) {
    throw new Error('A fonte original já está sendo gravada.');
  }

  if (engine.currentMode !== 'live') {
    const switched = await switchToLiveMode();
    if (!switched) return false;
  }

  if (engine.currentMode !== 'live') {
    await engine.startMicrophone();
  }

  engine.startSourceRecording();
  return true;
}
