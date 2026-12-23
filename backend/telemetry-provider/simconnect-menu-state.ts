/** Shared lifecycle interpretation for MSFS frames and active control guards. */
export function computeMenuState({ systemSim, simRunningRaw, cameraState, crashFlag, crashSequence, userInput, paused }) {
  const hasSystemSimState = systemSim === 0 || systemSim === 1;
  const simRunning = (typeof simRunningRaw === 'boolean') ? simRunningRaw : (hasSystemSimState ? systemSim === 1 : null);
  const camState = Number.isFinite(cameraState) ? cameraState : null;
  const cameraUserControl = camState == null ? true : camState <= 6;
  const crashFlagCode = typeof crashFlag === 'number' && Number.isFinite(crashFlag) ? crashFlag : null;
  const crashFlagActive = crashFlag === true || (crashFlagCode !== null && crashFlagCode > 0);
  const crashSequenceValue = Number.isFinite(crashSequence) ? crashSequence : 0;
  const crashActive = crashFlagActive || crashSequenceValue > 0;
  const inMenuBySystemState = systemSim === 0;
  const inFlightBySystemState = systemSim === 1;
  const fallbackInMenu = userInput === false;
  const baseInMenu = hasSystemSimState ? inMenuBySystemState : fallbackInMenu;
  const effectiveInMenu = baseInMenu || cameraUserControl === false || crashActive || simRunning === false;
  // MSFS 2024 1.9.37.0, 2026-12-23: after End Flight the map held
  // CAMERA STATE 12 with Sim=1 and no SimStop. Other cameras can also
  // raise effectiveInMenu during a flight. Keep the two signals distinct.
  const atWorldMap = camState === 12 && !paused && !crashActive;
  const inFlightContext = !paused && userInput !== false && cameraUserControl === true && crashActive === false && simRunning !== false && (hasSystemSimState ? inFlightBySystemState : true);
  return { effectiveInMenu, atWorldMap, inFlightContext, simRunning, systemSim, hasSystemSimState, cameraState: camState, cameraUserControl, crashFlagActive, crashSequenceValue, crashActive };
}
