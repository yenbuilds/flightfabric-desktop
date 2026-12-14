/** Read-only MSFS ground observation shared by taxi guidance and pushback. Nothing here writes to the aircraft. */
import { createTaxiGuidanceSession, type TaxiObservation } from '../autotaxi/session.js';
import { resolveTaxiAircraftConfig, type TaxiAircraftConfigResult } from '../autotaxi/aircraft-config.js';
import { validateTaxiRoutePlanning, type TaxiRoutePlanning } from '../autotaxi/route.js';
import { computeMenuState } from './simconnect-menu-state.js';

type RecordValue = Record<string, any>;
const isOn = (value: unknown) => value === true || value === 1;
const isOff = (value: unknown) => value === false || value === 0;
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

type ParkingBrakeSource = Readonly<{ kind: 'field'; integrationId: string; fieldId: string } | { kind: 'sdk'; channel: string }>;
// Pushback needs the cockpit parking-brake lever. On these aircraft the
// simulator's BRAKE PARKING POSITION does not report it, so read the aircraft's
// own source; every other aircraft uses the simulator variable.
const PARKING_BRAKE_SOURCES: ReadonlyMap<string, ParkingBrakeSource> = new Map<string, ParkingBrakeSource>([
  ...['fenix-a319', 'fenix-a320', 'fenix-a321'].map(id => [`bundled/msfs/${id}`,
    { kind: 'field', integrationId: 'fenix-a32x', fieldId: 'systems.parkingBrake' }] as [string, ParkingBrakeSource]),
  ...['pmdg-777', 'pmdg-777-200er', 'pmdg-777-200lr', 'pmdg-777f'].map(id => [`bundled/msfs/${id}`,
    { kind: 'sdk', channel: 'pmdg-777x-clientdata' }] as [string, ParkingBrakeSource]),
]);

export type TaxiGroundOptions = { resolveModel?: (aircraftCfgPath: string) => TaxiAircraftConfigResult };

export function createTaxiGround(provider: RecordValue, profiles: RecordValue, now: () => number, options: TaxiGroundOptions = {}) {
  const resolveModel = options.resolveModel || resolveTaxiAircraftConfig;
  let identity: unknown[] = [];
  let sdkScope: unknown[] | null = null;
  let sdkAfterScopeMs: number | null = null;
  let sdkLastAcceptedAtMs: number | null = null;
  const notBefore = () => Math.max(provider._simConnectionStartedAtMs || 0, provider._rustControlReadbackNotBeforeMs || 0);
  const freshAt = (value: unknown) => {
    const time = typeof value === 'string' ? Date.parse(value) : NaN;
    return Number.isFinite(time) && time >= notBefore() && time <= now() && now() - time <= 1000;
  };
  function selection() {
    const profileKey = profiles.getActiveProfileId?.() || '';
    const profileRevision = profiles.getActiveProfileRevision?.() ?? -1;
    const native = provider._rustSimvarBridge?.getSnapshot?.() || {};
    return { profileKey, profileRevision, parkingSource: PARKING_BRAKE_SOURCES.get(profileKey) || null, native, d: native.values || {} };
  }
  type Selection = ReturnType<typeof selection>;
  function capture(): TaxiObservation {
    const s = selection(), { native, d, profileKey, profileRevision } = s;
    const currentIdentity = [provider._rustSimvarBridge, s.parkingSource?.kind === 'sdk' ? provider._sdkBridge : null, provider._simConnectionEpoch,
      provider._rustControlReadbackNotBeforeMs, provider._lastDetectedAircraftTitle, provider._lastDetectedAircraftDisplayName,
      profileKey, profileRevision, s.parkingSource?.kind === 'field' ? provider._lvarBridge : null];
    if (identity.length !== currentIdentity.length || currentIdentity.some((value, i) => value !== identity[i])) identity = currentIdentity;
    const flightState = computeMenuState({ systemSim: provider._systemState?.sim, simRunningRaw: provider._simRunning,
      cameraState: d.cameraState, crashFlag: d.crashFlag, crashSequence: d.crashSequence,
      userInput: isOff(d.userInput) ? false : d.userInput, paused: isOn(d.paused) });
    // Guidance works with engines off, the parking brake set and any aircraft.
    let guidanceReason = '';
    if (!provider._connected || provider._stopping || !['running', 'connected'].includes(native.status)) guidanceReason = 'Simulator disconnected.';
    else if (!['lat', 'lon', 'heading', 'gs', 'wow', 'paused', 'slewActive'].every(key => freshAt(native.valueUpdatedAt?.[key]))
      || ![d.lat, d.lon, d.heading, d.gs].every(finite)) guidanceReason = 'Waiting for fresh aircraft position.';
    else if (!isOn(d.wow) || !isOff(d.paused) || !isOff(d.slewActive) || provider._systemState?.sim !== 1
      || !flightState.inFlightContext) guidanceReason = 'Taxi guidance needs an aircraft on the ground with the flight running.';
    return { x: 0, z: 0, lat: d.lat, lon: d.lon, headingDeg: d.heading, speedKts: d.gs,
      timeMs: Math.min(...['lat', 'lon', 'heading', 'gs'].map(key => Date.parse(native.valueUpdatedAt?.[key] || ''))),
      guidanceReady: !guidanceReason, guidanceReason, profileKey, profileRevision, generation: identity };
  }
  function fieldValue(source: Extract<ParkingBrakeSource, { kind: 'field' }>, s: Selection) {
    const config = profiles.getAircraftSpecificConfig?.();
    const snapshot = provider._lvarBridge?.getSnapshot?.();
    if (config?.profileKey !== s.profileKey || config?.profileRevision !== s.profileRevision
      || config?.integrationId !== source.integrationId || snapshot?.profileId !== s.profileKey
      || snapshot?.status !== 'running') return undefined;
    const field = [...(config.fields || []), ...(config.confirmationFields || [])].find(item => item.id === source.fieldId);
    const key = field?.source?.type === 'lvar' ? field.source.key : null;
    return key && freshAt(snapshot.valueUpdatedAt?.[key]) ? snapshot.values?.[key] : undefined;
  }
  function sdkValue(source: Extract<ParkingBrakeSource, { kind: 'sdk' }>, s: Selection) {
    capture();
    const scope = [identity, s.profileKey, s.profileRevision];
    if (!sdkScope || scope.some((value, i) => value !== sdkScope![i])) {
      sdkAfterScopeMs = sdkScope ? sdkLastAcceptedAtMs : null;
      sdkScope = scope;
    }
    // ClientData is onSet + CHANGED. Preserve real timestamps and scope
    // boundaries without imposing an invented heartbeat on an unchanged payload.
    const sdk = provider._sdkBridge?.getSnapshot?.();
    const time = Date.parse(sdk?.updatedAt || '');
    if (!provider._sdkBridge?.isDataConnected?.() || sdk?.adapterId !== 'clientdata-manifest'
      || (sdk?.target?.connector || sdk?.target?.channel) !== source.channel
      || !Number.isFinite(time) || time < notBefore() || time > now()
      || (sdkLastAcceptedAtMs !== null && time < sdkLastAcceptedAtMs)
      || (sdkAfterScopeMs !== null && time <= sdkAfterScopeMs)) return undefined;
    sdkLastAcceptedAtMs = time;
    return sdk?.normalized?.brakes?.parking;
  }
  /** Current parking-brake lever state, or null when unknown. */
  function parked(): boolean | null {
    const s = selection();
    if (!provider._connected || !['running', 'connected'].includes(s.native.status)) return null;
    const source = s.parkingSource;
    const value = source?.kind === 'field' ? fieldValue(source, s)
      : source?.kind === 'sdk' ? sdkValue(source, s)
        : freshAt(s.native.valueUpdatedAt?.parkingBrake) ? s.d.parkingBrake : undefined;
    return isOn(value) ? true : isOff(value) ? false : null;
  }
  function tug() {
    const s = selection();
    if (!provider._connected || !['running', 'connected'].includes(s.native.status)
      || !['pushbackState', 'bodyVelocityZ'].every(key => freshAt(s.native.valueUpdatedAt?.[key]))) return null;
    const state = s.d.pushbackState, forwardSpeedFps = s.d.bodyVelocityZ;
    return [0, 1, 2, 3].includes(state) && Number.isFinite(forwardSpeedFps) ? { state, forwardSpeedFps } : null;
  }
  async function airport(icao: string, runway: string | null) {
    const geometry = provider._msfsFacilitiesGeometryProvider;
    if (typeof geometry?.loadTaxiAirport !== 'function') throw new Error('Could not load live simulator taxiways. Facilities unavailable.');
    const data = await geometry.loadTaxiAirport(icao, runway);
    if (!data) throw new Error(`Simulator taxiway data for ${icao}${runway ? ` runway ${runway}` : ''} are unavailable.`);
    return data;
  }
  function dimensions() {
    // Tug geometry comes from the installed aircraft.cfg, not the profile.
    try {
      const model = resolveModel(provider._lastDetectedAircraftTitle || '');
      return model.ok === true ? { wheelbaseM: model.wheelbaseM, lengthM: model.lengthM } : null;
    } catch { return null; }
  }
  /**
   * Route width and holding-point offset from the installed aircraft.cfg: links at least
   * the main-gear track plus 2 m (10 m for turbine aircraft, 3 m for piston), and a stop
   * with the nose clear of the hold line. Null leaves the guidance defaults.
   */
  function planning(): TaxiRoutePlanning | null {
    const engineType = selection().d.engineType;
    if (![0, 1, 5].includes(engineType)) return null;
    try {
      const model = resolveModel(provider._lastDetectedAircraftTitle || '');
      if (model.ok !== true) return null;
      return validateTaxiRoutePlanning({ minPathWidthM: Math.max(engineType === 0 ? 3 : 10, model.wheelTrackM + 2),
        holdShortOffsetM: Math.max(model.lengthM / 2, model.noseOffsetM || 0) + 5 });
    } catch { return null; }
  }
  return { capture, parked, tug, airport, dimensions, planning };
}

/** One independent route-guidance session per viewer. It has no control dependencies. */
export function createTaxiGuidance(provider: RecordValue, profiles: RecordValue, now: () => number, options: TaxiGroundOptions = {}) {
  const ground = createTaxiGround(provider, profiles, now, options);
  return createTaxiGuidanceSession({ now, capture: ground.capture, airport: ground.airport, planning: ground.planning });
}
