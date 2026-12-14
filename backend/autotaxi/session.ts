import { listParkingOptions, localPosition, normalizeRunway, planTaxiRoute, planTaxiToStand, type Point, type TaxiGraph, type TaxiRoutePlanning } from './route.js';
import { buildTaxiScene, type TaxiRunwayRecord, type TaxiScene } from './scene.js';

type Position = { lat: number; lon: number };
export type TaxiAirport = { origin: Position; graph: TaxiGraph; threshold: Position | null; reciprocal: string | null; runways?: TaxiRunwayRecord[] };
/** Read-only ground observation shared by route guidance and pushback. */
export type TaxiObservation = Point & Position & { timeMs: number; headingDeg: number; speedKts: number;
  /** Route guidance needs a fresh position on the ground, not engine or control readiness. */
  guidanceReady: boolean; guidanceReason?: string;
  profileKey: string; profileRevision: number; generation: unknown };
export type TaxiGuidanceDependencies = {
  now: () => number;
  capture: () => TaxiObservation;
  /** Airport geometry; runway is null for a stand destination. */
  airport: (icao: string, runway: string | null) => Promise<TaxiAirport>;
  /** Route width and holding-point offset for the current aircraft, or null for the defaults. */
  planning?: () => TaxiRoutePlanning | null;
};
// Defaults when the aircraft's dimensions are unknown: accept any authored link.
const GUIDANCE_PLANNING: TaxiRoutePlanning = Object.freeze({ minPathWidthM: 2, holdShortOffsetM: 30 });
const HEARTBEAT_MS = 3000;

/** Manual taxi guidance: plans and displays a route; it never controls the aircraft. */
export function createTaxiGuidanceSession(deps: TaxiGuidanceDependencies) {
  let owner: unknown = null;
  let ownerConnected: () => boolean = () => false;
  let planning = false;
  let heartbeat = 0;
  type AircraftIdentity = Pick<TaxiObservation, 'profileKey' | 'profileRevision' | 'generation'>;
  // Diagram context outlives a preview so the panel can keep showing the aircraft on it.
  let scene: TaxiScene | null = null;
  let sceneIdentity: AircraftIdentity | null = null;
  const identity = (sample: TaxiObservation): AircraftIdentity => ({
    profileKey: sample.profileKey, profileRevision: sample.profileRevision, generation: sample.generation,
  });
  const matches = (saved: AircraftIdentity | null, sample: TaxiObservation): boolean => !!saved
    && saved.profileKey === sample.profileKey && saved.profileRevision === sample.profileRevision
    && saved.generation === sample.generation;
  function forgetChangedAircraft(sample: TaxiObservation) {
    if (sceneIdentity && !matches(sceneIdentity, sample)) { scene = null; sceneIdentity = null; }
  }
  const guidanceReady = (sample: TaxiObservation) => sample.guidanceReady
    && [sample.lat, sample.lon, sample.headingDeg, sample.speedKts, sample.timeMs].every(Number.isFinite)
    && sample.timeMs <= deps.now() && deps.now() - sample.timeMs <= 1000;
  function aircraft(observed: TaxiObservation) {
    if (!scene || !guidanceReady(observed)) return null;
    return { ...localPosition(observed.lat, observed.lon, scene.origin), headingDeg: observed.headingDeg,
      speedKts: Number.isFinite(observed.speedKts) ? observed.speedKts : 0 };
  }
  function state(includeScene = false) {
    const observed = deps.capture();
    forgetChangedAircraft(observed);
    const ready = guidanceReady(observed);
    return { canGuide: ready && !planning,
      guidanceUnavailableReason: ready ? null : observed.guidanceReason || 'Waiting for fresh aircraft position on the ground.',
      currentProfileKey: observed.profileKey, currentProfileRevision: observed.profileRevision,
      aircraft: aircraft(observed), sceneKey: scene?.key ?? null, ...(includeScene && scene ? { scene } : {}) };
  }
  async function request(message: Record<string, any>, client: unknown, connected: () => boolean = () => true) {
    if (message.operation === 'status') {
      if (client === owner && ownerConnected() && deps.now() - heartbeat <= HEARTBEAT_MS) heartbeat = deps.now();
      return state(message.scene === true);
    }
    if (message.operation !== 'preview' && message.operation !== 'parkings') {
      throw new Error('Taxi guidance supports status, preview and parkings only.');
    }
    if (message.operation === 'preview' && planning) throw new Error('A taxi route is already being prepared. Try again shortly.');
    const icao = typeof message.icao === 'string' ? message.icao.trim().toUpperCase() : '';
    if (!/^[A-Z0-9]{3,8}$/.test(icao)) throw new Error('Enter an airport ICAO code.');
    if (message.operation === 'parkings') {
      // Stand names and types for the picker. Read-only; no session state changes.
      const data = await deps.airport(icao, null);
      const standOptions = listParkingOptions(data.graph);
      return { ...state(), stands: standOptions.map(option => option.label), standOptions };
    }
    if (!connected()) throw new Error('Connection lost. Taxi request cancelled.');
    const parking = typeof message.parking === 'string' ? message.parking.trim() : '';
    const runway = parking ? null : normalizeRunway(message.runway);
    const initial = deps.capture();
    forgetChangedAircraft(initial);
    if (!guidanceReady(initial)) throw new Error(initial.guidanceReason || 'Waiting for fresh aircraft position on the ground.');
    if (message.profileKey !== initial.profileKey || message.profileRevision !== initial.profileRevision) throw new Error('Aircraft changed. Wait for current aircraft data.');
    // One load at a time: the preview check above rejects a second one.
    planning = true;
    // Status polls from the requesting client keep a slow geometry load alive;
    // a closed or silent client cancels it.
    owner = client; ownerConnected = connected; heartbeat = deps.now();
    try {
      const data = await deps.airport(icao, runway);
      if (!ownerConnected() || deps.now() - heartbeat > HEARTBEAT_MS) throw new Error('Connection lost or status updates stopped. Taxi request cancelled.');
      const current = deps.capture();
      if (!guidanceReady(current) || !matches(identity(initial), current)) {
        throw new Error('Aircraft changed while loading taxiways.');
      }
      const position = localPosition(current.lat, current.lon, data.origin);
      const routePlanning = deps.planning?.() || GUIDANCE_PLANNING;
      const planned = runway
        ? planTaxiRoute(data.graph, position, current.headingDeg, runway, data.reciprocal || '',
          data.threshold ? localPosition(data.threshold.lat, data.threshold.lon, data.origin) : { x: NaN, z: NaN }, routePlanning)
        : planTaxiToStand(data.graph, position, current.headingDeg, parking, routePlanning);
      scene = buildTaxiScene(data.graph, planned, data.origin, data.runways || []);
      sceneIdentity = identity(current);
      planning = false;
      const join = planned.joinM >= 1 ? ` The first ${Math.round(planned.joinM)} m cross open ground to the centreline.` : '';
      return { ...state(true), preview: planned, reason: `Route available: ${Math.round(planned.lengthM)} m to ${planned.label}.${join} No controls sent.` };
    } finally {
      planning = false;
      owner = null; ownerConnected = () => false;
    }
  }
  // A closed client or lapsed status polls cancel a load; there is no other cancel path.
  return { request, state };
}
