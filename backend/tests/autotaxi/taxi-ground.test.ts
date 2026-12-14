// The real provider in this suite starts with the MSFS aircraft registry.
process.env.SIMCONNECT_PROTOCOL = 'KittyHawk';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { TaxiGraph } from '../../autotaxi/route.js';
import { createTaxiGround, createTaxiGuidance } from '../../telemetry-provider/aircraft-taxi-ground.js';

const { createMsfsFacilitiesGeometryProvider } = require('../../landing/msfs-facilities-geometry-provider.js');
const { SdkBridge } = require('../../telemetry-provider/sdk-bridge.js');
const { getSdkAdapterById } = require('../../telemetry-provider/sdk-registry.js');
const { SimConnectTelemetryProvider } = require('../../telemetry-provider/simconnect-telemetry-provider.js');

function graph(): TaxiGraph {
  return { complete: true,
    points: [[0, 0, 0, 1], [1, 0, 100, 1], [2, 0, 200, 2], [3, 0, 260, 1], [4, 1000, 260, 1]]
      .map(([id, x, z, type]) => ({ id, x, z, type, orientation: 0 })),
    paths: [[0, 1], [1, 2], [2, 3], [3, 4]].map(([start, end], id) => ({ id, start, end, type: id === 3 ? 2 : 1, runway: id === 3 ? '09' : null, widthM: 45 })),
  };
}

function facilityAirport(icao: string) {
  const origin = { lat: icao === 'TEST' ? 0 : 1, lon: 0 };
  return { ok: true, icao, airport: { ...origin, name: icao, elevationFt: 100 }, taxiways: graph(), runways: [{
    runway: '09', reciprocalRunway: '27', headingTrueDeg: 90, lengthFt: 1000 * 3.280839895, widthFt: 45 * 3.280839895,
    threshold: { lat: origin.lat + 260 / 6371000 * 180 / Math.PI, lon: origin.lon },
  }] };
}

/** An aircraft 10 m along a straight taxiway that leads to runway 09. */
function fixture(profile = 'bundled/msfs/generic') {
  let now = 10000;
  let profileKey = profile;
  const values: Record<string, any> = { lat: 10 / 6371000 * 180 / Math.PI, lon: 0, heading: 0, gs: 0,
    wow: true, paused: false, slewActive: false, parkingBrake: false };
  const nativeTimes: Record<string, string> = {};
  const lvarValues: Record<string, any> = { fenixParking: 0 };
  const lvarTimes: Record<string, string> = {};
  const lvars: any = { status: 'running', profileId: profileKey, values: lvarValues, source: {} };
  const sdk: any = { adapterId: 'clientdata-manifest', target: { channel: 'pmdg-777x-clientdata' },
    updatedAt: new Date(now).toISOString(), normalized: { brakes: { parking: false } } };
  const config: any = { profileKey, profileRevision: 1, integrationId: 'fenix-a32x', confirmationFields: [],
    fields: [{ id: 'systems.parkingBrake', source: { type: 'lvar', key: 'fenixParking' } }] };
  // Every aircraft write path records here. Guidance and readings must leave it empty.
  const writes: unknown[] = [];
  const record = async (...args: unknown[]) => { writes.push(args); return { ok: true }; };
  const provider: any = {
    _connected: true, _systemState: { sim: 1 }, _simConnectionEpoch: 1, _lastDetectedAircraftTitle: 'C:/fixture/aircraft.cfg',
    _rustSimvarBridge: { getSnapshot: () => ({ status: 'running', values, valueUpdatedAt: {
      ...Object.fromEntries(Object.keys(values).map(key => [key, new Date(now).toISOString()])), ...nativeTimes,
    } }) },
    _sdkBridge: { isDataConnected: () => true, getSnapshot: () => sdk },
    _lvarBridge: { sendEvent: record, setNamedVar: record, getSnapshot: () => ({ ...lvars, valueUpdatedAt: {
      ...Object.fromEntries(Object.keys(lvarValues).map(key => [key, new Date(now).toISOString()])), ...lvarTimes,
    } }) },
    _msfsFacilitiesGeometryProvider: { loadTaxiAirport: async () => ({ origin: { lat: 0, lon: 0 }, graph: graph(),
      threshold: { lat: 260 / 6371000 * 180 / Math.PI, lon: 0 }, reciprocal: '27' }) },
    _executeAircraftIntegrationAction: record,
  };
  const profiles: any = { getActiveProfileId: () => profileKey, getActiveProfileRevision: () => 1, getAircraftSpecificConfig: () => config };
  return { ground: createTaxiGround(provider, profiles, () => now), session: createTaxiGuidance(provider, profiles, () => now),
    provider, profiles, values, nativeTimes, lvarValues, lvarTimes, lvars, sdk, config, writes,
    request: (operation = 'preview') => ({ operation, icao: 'TEST', runway: '09', profileKey, profileRevision: 1 }),
    advance: (ms = 250) => { now += ms; }, setProfile: (next: string) => { profileKey = next; }, now: () => now };
}

test('a planned route survives eviction by another completed facilities request', async () => {
  const f = fixture(), owner = {}, requests: string[] = [];
  // A one-entry cache exercises eviction with two normal airport responses;
  // this is an ownership regression, not a simulated memory-pressure flight.
  const geometry = createMsfsFacilitiesGeometryProvider({
    getSnapshot: () => ({ status: 'running' }),
    requestFacilityAirport: async (icao: string) => { requests.push(icao); return facilityAirport(icao); },
  }, { logger: null, cacheMaxEntries: 1 });
  f.provider._msfsFacilitiesGeometryProvider = geometry;
  // Both replies arrive before the awaiting consumer resumes. The returned
  // airport must belong to its request even if its cache key is gone.
  const [result] = await Promise.all([f.session.request(f.request(), owner), geometry.probeAirport('TST2')]);
  assert.equal(geometry._cache.has('TEST'), false, 'the requested airport really was evicted');
  assert.equal(geometry.getDiagnosticSnapshot().cacheEntryCount, 1);
  assert.ok(result.sceneKey);
  const before: any = await f.session.request({ operation: 'status', scene: true }, owner);
  f.advance();
  const after: any = await f.session.request({ operation: 'status', scene: true }, owner);
  assert.equal(after.sceneKey, before.sceneKey);
  assert.deepEqual(after.scene, before.scene, 'the displayed route remains intact after cache eviction');
  assert.deepEqual(requests, ['TEST', 'TST2'], 'status polls do not reload evicted scenery');
  assert.deepEqual(f.writes, []);
});

test('a cancelled facilities load cannot publish a route, and a fresh request recovers', async () => {
  const f = fixture(), owner = {}, requests: string[] = [];
  let finish!: () => void;
  let connected = true;
  const geometry = createMsfsFacilitiesGeometryProvider({
    getSnapshot: () => ({ status: 'running' }),
    requestFacilityAirport: (icao: string) => {
      requests.push(icao);
      if (requests.length === 1) return new Promise(resolve => { finish = () => resolve(facilityAirport(icao)); });
      return Promise.resolve(facilityAirport(icao));
    },
  }, { logger: null, cacheMaxEntries: 1 });
  f.provider._msfsFacilitiesGeometryProvider = geometry;
  const rejected = assert.rejects(f.session.request(f.request(), owner, () => connected), /Taxi request cancelled/);
  assert.deepEqual(geometry.getDiagnosticSnapshot().pendingIcaos, ['TEST']);
  connected = false;
  // The native request cannot be cancelled. Deliver its successful reply
  // after the viewer closed, then evict it before the route consumer resumes.
  finish();
  await Promise.all([rejected, geometry.probeAirport('TST2')]);
  assert.equal(geometry._cache.has('TEST'), false);
  assert.deepEqual(geometry.getDiagnosticSnapshot().pendingIcaos, []);
  const retired = f.session.state(true);
  assert.equal(retired.sceneKey, null, 'a cancelled request must not publish its scene');
  assert.equal(retired.canGuide, true, 'cancellation releases the planning slot');
  connected = true;
  const recovered = await f.session.request(f.request(), owner, () => connected);
  assert.ok(recovered.sceneKey, 'a fresh request can plan again after cancellation and eviction');
  assert.deepEqual(requests, ['TEST', 'TST2', 'TEST']);
  assert.deepEqual(geometry.getDiagnosticSnapshot().pendingIcaos, []);
  assert.deepEqual(f.writes, []);
});

test('guidance sessions accept only status, preview and parkings and keep their own routes', async () => {
  const f = fixture();
  const other = createTaxiGuidance(f.provider, f.profiles, f.now);
  for (const operation of ['start', 'stop', 'release', 'unknown']) {
    await assert.rejects(f.session.request(f.request(operation), {}), /guidance supports/);
  }
  const preview = await f.session.request(f.request(), {});
  assert.ok('preview' in preview && preview.preview.points.length > 1);
  assert.equal(other.state().sceneKey, null, 'an independent viewer has no borrowed route');
  assert.equal((await f.session.request(f.request('status'), {})).sceneKey, preview.sceneKey);
  const parkings = await f.session.request(f.request('parkings'), {});
  assert.ok('stands' in parkings && Array.isArray(parkings.stands));
  assert.deepEqual(f.writes, [], 'guidance never writes to the aircraft');
});

test('guidance works on any aircraft with the parking brake set and tracks the live position', async () => {
  for (const profile of ['bundled/msfs/generic', 'bundled/msfs/pmdg-737', 'bundled/msfs/pmdg-777',
    'bundled/msfs/fenix-a320', 'bundled/msfs/unprofiled-aircraft']) {
    const f = fixture(profile);
    f.values.parkingBrake = true; f.lvarValues.fenixParking = 1; f.sdk.normalized.brakes.parking = true;
    if (profile.endsWith('unprofiled-aircraft')) f.provider._sdkBridge = null;
    assert.equal(f.session.state().canGuide, true, profile);
    const preview = await f.session.request(f.request(), {});
    assert.ok('preview' in preview && preview.preview.points.length > 1, profile);
    f.values.lat += 30 / 6371000 * 180 / Math.PI; f.values.gs = 18; f.advance();
    assert.ok(f.session.state().aircraft!.z > preview.aircraft!.z + 29, `${profile}: guidance follows the aircraft at any taxi speed`);
    assert.deepEqual(f.writes, [], profile);
  }
});

/** aircraft.cfg dimensions as the resolver reports them; wheelbase and steering are not used for routes. */
const installed = (dimensions: { wheelTrackM: number; lengthM: number; noseOffsetM: number }) => ({ ok: true as const,
  wheelbaseM: 15.6, maxSteeringDeg: 78, identity: 'test', fingerprint: 'test', sourceFiles: [], ...dimensions });

test('route width and holding-point clearance follow the installed aircraft, with defaults when unknown', () => {
  const f = fixture();
  const planning = (engineType: unknown, resolve: () => any) => {
    f.values.engineType = engineType;
    return createTaxiGround(f.provider, f.profiles, f.now, { resolveModel: resolve }).planning();
  };
  // A 737-800 (39.5 m, 5.7 m main-gear track), a 777-300ER (about 74 m, 11 m track) and a Cessna 172 (8 m, 2.5 m).
  assert.deepEqual(planning(1, () => installed({ wheelTrackM: 5.7, lengthM: 39.5, noseOffsetM: 15.6 })),
    { minPathWidthM: 10, holdShortOffsetM: 24.75 });
  assert.deepEqual(planning(1, () => installed({ wheelTrackM: 11, lengthM: 74, noseOffsetM: 31 })),
    { minPathWidthM: 13, holdShortOffsetM: 42 }, 'a long aircraft stops with its nose clear of the hold line');
  assert.deepEqual(planning(0, () => installed({ wheelTrackM: 2.5, lengthM: 8, noseOffsetM: 1.5 })),
    { minPathWidthM: 4.5, holdShortOffsetM: 9 }, 'piston aircraft may use narrower links');
  for (const [engineType, resolve] of [
    [undefined, () => installed({ wheelTrackM: 5.7, lengthM: 39.5, noseOffsetM: 15.6 })],
    [2, () => installed({ wheelTrackM: 5.7, lengthM: 39.5, noseOffsetM: 15.6 })],
    [1, () => ({ ok: false, reason: 'Aircraft configuration unavailable.' })],
    [1, () => { throw new Error('unreadable'); }],
    [1, () => installed({ wheelTrackM: 59, lengthM: 39.5, noseOffsetM: 15.6 })],
  ] as const) assert.equal(planning(engineType, resolve), null, `${engineType}: defaults apply`);
});

test('guidance plans with the installed aircraft clearance and width', async () => {
  const f = fixture();
  f.values.engineType = 1;
  const sized = createTaxiGuidance(f.provider, f.profiles, f.now,
    { resolveModel: () => installed({ wheelTrackM: 5.7, lengthM: 39.5, noseOffsetM: 15.6 }) as any });
  const gap = (route: any) => Math.hypot(route.holdShort.x - route.points.at(-1).x, route.holdShort.z - route.points.at(-1).z);
  const fallback = await f.session.request(f.request(), {}), aircraft = await sized.request(f.request(), {});
  assert.ok('preview' in fallback && 'preview' in aircraft);
  assert.ok(Math.abs(gap(fallback.preview) - 30) < 0.01, 'unknown dimensions keep the 30 m default');
  assert.ok(Math.abs(gap(aircraft.preview) - 24.75) < 0.01, 'a 39.5 m aircraft stops 24.75 m before the hold line');
  // An 8 m taxiway can serve light aircraft but not this airliner.
  const narrow = graph();
  narrow.paths = narrow.paths.map(path => ({ ...path, widthM: path.runway ? 45 : 8 }));
  f.provider._msfsFacilitiesGeometryProvider = { loadTaxiAirport: async () => ({ origin: { lat: 0, lon: 0 }, graph: narrow,
    threshold: { lat: 260 / 6371000 * 180 / Math.PI, lon: 0 }, reciprocal: '27' }) };
  await assert.rejects(sized.request(f.request(), {}), /narrower than 10 m/);
  assert.ok('preview' in await f.session.request(f.request(), {}), 'without dimensions any authored link is accepted');
  assert.deepEqual(f.writes, []);
});

test('guidance suppresses stale or invalid live positions and rejects planning until ground data returns', async () => {
  for (const change of ['stale', 'missing', 'airborne', 'paused', 'slew', 'disconnected', 'profile']) {
    const f = fixture();
    const preview = await f.session.request(f.request(), {});
    assert.ok(preview.aircraft);
    if (change === 'stale') { f.nativeTimes.lat = new Date(f.now()).toISOString(); f.advance(1100); }
    if (change === 'missing') f.values.heading = null;
    if (change === 'airborne') f.values.wow = false;
    if (change === 'paused') f.values.paused = true;
    if (change === 'slew') f.values.slewActive = true;
    if (change === 'disconnected') f.provider._connected = false;
    if (change === 'profile') f.setProfile('bundled/msfs/unprofiled-aircraft');
    const status = f.session.state();
    assert.equal(status.aircraft, null, change);
    if (change === 'profile') assert.equal(status.sceneKey, null, 'a different aircraft drops the old route');
    else {
      assert.equal(status.canGuide, false, change);
      await assert.rejects(f.session.request(f.request(), {}));
    }
  }
});

test('route loading rechecks the position, the aircraft and the requesting viewer before publishing', async () => {
  for (const change of ['stale', 'aircraft', 'simulator', 'viewer']) {
    const f = fixture();
    let finish!: () => void;
    let connected = true;
    const loadAirport = f.provider._msfsFacilitiesGeometryProvider.loadTaxiAirport;
    f.provider._msfsFacilitiesGeometryProvider.loadTaxiAirport = () => new Promise(resolve => { finish = () => resolve(loadAirport()); });
    const rejected = assert.rejects(f.session.request(f.request(), {}, () => connected), /changed|cancelled/, change);
    if (change === 'stale') f.nativeTimes.lat = new Date(f.now() - 1100).toISOString();
    if (change === 'aircraft') f.setProfile('bundled/msfs/unprofiled-aircraft');
    if (change === 'simulator') f.provider._connected = false;
    if (change === 'viewer') connected = false;
    finish(); await rejected;
    assert.equal(f.session.state().sceneKey, null, change);
    assert.deepEqual(f.writes, [], change);
  }
});

test('guidance joins Facilities warmup and discards a closed viewer without cancelling other callers', async () => {
  const f = fixture();
  let finish!: (message: Record<string, any>) => void;
  let calls = 0;
  const facilities = createMsfsFacilitiesGeometryProvider({
    getSnapshot: () => ({ status: 'running' }),
    requestFacilityAirport: () => { calls++; return new Promise(resolve => { finish = resolve; }); },
  }, { logger: null });
  f.provider._msfsFacilitiesGeometryProvider = facilities;
  let connected = true;
  const client = {};
  f.provider._taxiGuidanceSessions = new WeakMap([[client, f.session]]);
  const request = (message: Record<string, any>) => SimConnectTelemetryProvider.prototype.requestTaxiGuidance
    .call(f.provider, message, client, () => connected);
  facilities.prefetchAirport('TEST');
  const rejected = assert.rejects(request(f.request()), /changed|cancelled/);
  const independent = facilities.loadTaxiAirport('TEST', '09');
  assert.equal(calls, 1);
  connected = false;
  finish(facilityAirport('TEST'));
  await rejected;
  assert.equal((await independent).graph.complete, true, 'retiring one viewer must not cancel another caller');
  assert.equal(f.session.state().sceneKey, null);
  connected = true;
  const retry = request(f.request());
  assert.equal(calls, 2, 'a later explicit preview still requests fresh geometry');
  finish(facilityAirport('TEST'));
  assert.ok((await retry).sceneKey);
  assert.deepEqual(f.writes, []);
});

test('pushback reads the parking brake from the source that reports the cockpit lever', () => {
  for (const profile of ['bundled/msfs/generic', 'bundled/msfs/pmdg-737']) {
    const f = fixture(profile);
    f.lvarValues.fenixParking = 1; f.sdk.normalized.brakes.parking = true;
    assert.equal(f.ground.parked(), false, `${profile}: the simulator variable, not another aircraft's source`);
    f.values.parkingBrake = true;
    assert.equal(f.ground.parked(), true, profile);
    f.nativeTimes.parkingBrake = new Date(f.now() - 1100).toISOString();
    assert.equal(f.ground.parked(), null, `${profile}: a stale reading is unknown`);
  }

  const fenix = fixture('bundled/msfs/fenix-a320');
  fenix.values.parkingBrake = true;
  assert.equal(fenix.ground.parked(), false, 'the Fenix lever comes from its own L-var');
  fenix.lvarValues.fenixParking = 1;
  assert.equal(fenix.ground.parked(), true);
  fenix.lvarTimes.fenixParking = new Date(fenix.now() - 1100).toISOString();
  assert.equal(fenix.ground.parked(), null, 'a stale L-var is unknown');
  delete fenix.lvarTimes.fenixParking;
  fenix.lvars.profileId = 'bundled/msfs/fenix-a319';
  assert.equal(fenix.ground.parked(), null, 'L-vars read for another profile are not used');
  fenix.lvars.profileId = 'bundled/msfs/fenix-a320';
  fenix.config.integrationId = 'pmdg-737';
  assert.equal(fenix.ground.parked(), null, 'another integration\'s configuration is not used');
  fenix.config.integrationId = 'fenix-a32x';
  assert.equal(fenix.ground.parked(), true);

  const pmdg = fixture('bundled/msfs/pmdg-777');
  pmdg.values.parkingBrake = true;
  assert.equal(pmdg.ground.parked(), false, 'the 777 lever comes from its SDK');
  pmdg.sdk.normalized.brakes.parking = true;
  assert.equal(pmdg.ground.parked(), true);
  pmdg.sdk.target.channel = 'pmdg-737-ng3-clientdata';
  assert.equal(pmdg.ground.parked(), null, 'another aircraft\'s SDK is not used');

  const offline = fixture();
  offline.provider._connected = false;
  assert.equal(offline.ground.parked(), null);
  for (const f of [fenix, pmdg, offline]) assert.deepEqual(f.writes, []);
});

/** The real provider and SDK bridge with a PMDG 777 profile. */
function sdkHarness() {
  let now = 1000;
  let profileRevision = 1;
  // The simulator variable reads set while the SDK payloads read released, so a wrong source is visible.
  const values: Record<string, number | boolean> = { lat: 0, lon: 0, heading: 0, gs: 0, wow: true,
    paused: false, slewActive: false, parkingBrake: true, cameraState: 2, crashFlag: 0, crashSequence: 0, userInput: true };
  const times: Record<string, string> = {};
  const bridge = (connector = 'pmdg-777x-clientdata') => {
    const sdk = new SdkBridge(getSdkAdapterById('clientdata-manifest'));
    // Exercise the real bridge snapshot/status lifecycle without spawning a sidecar.
    sdk.connect({ connector });
    return sdk;
  };
  const provider = Object.assign(new SimConnectTelemetryProvider(), {
    _connected: true, _systemState: { sim: 1 }, _simRunning: true, _data: values, _simConnectionEpoch: 1,
    _simConnectionStartedAtMs: now, _rustControlReadbackNotBeforeMs: 0,
    _rustSimvarBridge: { getSnapshot: () => ({ status: 'running', values, valueUpdatedAt: times }) },
    _sdkBridge: bridge() });
  const refreshSimvars = () => { for (const key of Object.keys(values)) times[key] = new Date(now).toISOString(); };
  refreshSimvars();
  const profiles = { getActiveProfileId: () => 'bundled/msfs/pmdg-777', getActiveProfileRevision: () => profileRevision };
  const sdkMessage = (message: Record<string, unknown>) => provider._sdkBridge._onStdout(JSON.stringify(message) + '\n');
  const sdkSnapshot = (at = now, parking = false) => sdkMessage({ type: 'snapshot', timestampIso: new Date(at).toISOString(),
    values: { parking_brake: parking }, normalized: { brakes: { parking } } });
  return { provider, profiles, ground: createTaxiGround(provider, profiles, () => now), values, bridge, sdkMessage, sdkSnapshot,
    now: () => now, advance: (ms: number) => { now += ms; refreshSimvars(); }, changeProfile: () => { profileRevision++; } };
}

test('quiet PMDG 777 ClientData keeps its parking-brake reading without an invented heartbeat', () => {
  const h = sdkHarness();
  assert.equal(h.ground.parked(), null, 'a connected target alone is not an SDK payload');
  h.sdkSnapshot();
  assert.equal(h.ground.parked(), false);
  const original = h.provider._sdkBridge.getSnapshot();
  h.advance(60_000);
  assert.equal(h.ground.parked(), false, 'on-change ClientData is not a 1.5-second heartbeat');
  assert.equal(h.provider._sdkBridge.getSnapshot().updatedAt, original.updatedAt, 'never manufacture freshness');
  assert.equal(h.provider._sdkBridge.getSnapshot().snapshotSequence, original.snapshotSequence);
  h.sdkSnapshot(h.now(), true);
  assert.equal(h.ground.parked(), true);
});

test('PMDG 777 SDK disconnect, error and a missing payload make the parking brake unknown', () => {
  const h = sdkHarness();
  h.sdkSnapshot();
  assert.equal(h.ground.parked(), false);
  h.sdkMessage({ type: 'status', state: 'error', error: 'dispatch failed' });
  assert.equal(h.ground.parked(), null);
  h.advance(250); h.sdkSnapshot();
  assert.equal(h.ground.parked(), false);
  h.sdkMessage({ type: 'status', state: 'disconnected' });
  assert.equal(h.provider._sdkBridge.getSnapshot().updatedAt, null);
  assert.equal(h.ground.parked(), null);
  h.sdkMessage({ type: 'status', state: 'running' });
  assert.equal(h.ground.parked(), null, 'transport status does not replace the initial payload');
  h.advance(250); h.sdkSnapshot();
  assert.equal(h.ground.parked(), false);
});

test('cached PMDG 777 SDK data cannot cross native reconnect, aircraft, profile or SDK bridge boundaries', () => {
  for (const scope of ['native-reconnect', 'aircraft', 'profile', 'sdk-bridge']) {
    const h = sdkHarness();
    h.sdkSnapshot();
    assert.equal(h.ground.parked(), false);
    h.advance(5000);
    if (scope === 'native-reconnect') {
      h.provider._simConnectionEpoch++;
      h.provider._simConnectionStartedAtMs = h.now();
    } else if (scope === 'aircraft') h.provider._rustControlReadbackNotBeforeMs = h.now();
    else if (scope === 'profile') h.changeProfile();
    else {
      h.provider._sdkBridge = h.bridge();
      h.sdkSnapshot(1000);
    }
    assert.equal(h.ground.parked(), null, scope);
    h.sdkSnapshot();
    assert.equal(h.ground.parked(), false, `${scope}: the new scope's payload is accepted`);
    h.advance(5000);
    assert.equal(h.ground.parked(), false, `${scope}: its unchanged payload remains usable`);
  }
});

test('post-change PMDG 777 SDK payloads received before the next reading remain valid across scopes', () => {
  for (const scope of ['native-reconnect', 'aircraft', 'profile', 'sdk-bridge']) {
    const h = sdkHarness();
    h.sdkSnapshot();
    assert.equal(h.ground.parked(), false);
    h.advance(5000);
    const changedAt = h.now();
    if (scope === 'native-reconnect') {
      h.provider._simConnectionEpoch++;
      h.provider._simConnectionStartedAtMs = changedAt;
    } else if (scope === 'aircraft') h.provider._rustControlReadbackNotBeforeMs = changedAt;
    else if (scope === 'profile') h.changeProfile();
    else h.provider._sdkBridge = h.bridge();
    h.advance(100);
    h.sdkSnapshot(); // Received after the real change, before the next reading observes it.
    const payloadAt = h.now();
    h.advance(100);
    assert.equal(h.ground.parked(), false, `${scope}: do not invent a later reading-time boundary`);
    assert.equal(h.provider._sdkBridge.getSnapshot().updatedAt, new Date(payloadAt).toISOString());
    h.advance(60_000);
    assert.equal(h.ground.parked(), false, `${scope}: no second payload is required`);
  }
});

test('a newer PMDG 777 SDK payload still cannot predate the actual aircraft boundary', () => {
  for (const scope of ['native-reconnect', 'aircraft']) {
    const h = sdkHarness();
    h.sdkSnapshot();
    assert.equal(h.ground.parked(), false);
    h.advance(5000);
    if (scope === 'native-reconnect') {
      h.provider._simConnectionEpoch++;
      h.provider._simConnectionStartedAtMs = h.now();
    } else h.provider._rustControlReadbackNotBeforeMs = h.now();
    h.sdkSnapshot(h.now() - 100);
    h.advance(100);
    assert.equal(h.ground.parked(), null, `${scope}: pre-boundary payload is rejected`);
    h.sdkSnapshot(h.now() - 50);
    assert.equal(h.ground.parked(), false, `${scope}: already-received post-boundary payload is accepted`);
  }
});

test('the first PMDG 777 SDK payload must belong to the current aircraft and carry a real source timestamp', () => {
  const h = sdkHarness();
  h.sdkSnapshot(999);
  assert.equal(h.ground.parked(), null, 'pre-connection SDK cache is rejected on the first reading');
  h.sdkSnapshot(1001);
  assert.equal(h.ground.parked(), null, 'future timestamps are not accepted');
  h.sdkMessage({ type: 'snapshot', normalized: { brakes: { parking: false } } });
  assert.equal(h.ground.parked(), null, 'a payload without its source timestamp is not accepted');
  h.sdkSnapshot();
  assert.equal(h.ground.parked(), false);
  h.advance(250); h.sdkSnapshot();
  assert.equal(h.ground.parked(), false);
  h.sdkSnapshot(1000);
  assert.equal(h.ground.parked(), null, 'a timestamp regression is not an unchanged SDK payload');
  h.sdkSnapshot();
  assert.equal(h.ground.parked(), false);
  h.provider._sdkBridge.connect({ connector: 'pmdg-737-ng3-clientdata' });
  assert.equal(h.ground.parked(), null, 'SDK target change clears the old payload');
  h.sdkSnapshot();
  assert.equal(h.ground.parked(), null, 'another aircraft SDK is rejected even with a payload');
});

const lifecycleInterruptions: { label: string; interrupt: (h: ReturnType<typeof sdkHarness>) => void; inMenu: boolean }[] = [
  { label: 'SimStop before SystemState catches up', interrupt: h => h.provider._handleRustSystemEvent({ name: 'SimStop' }), inMenu: true },
  { label: 'menu camera', interrupt: h => { h.values.cameraState = 9; }, inMenu: true },
  { label: 'crash flag', interrupt: h => { h.values.crashFlag = 1; }, inMenu: true },
  { label: 'crash sequence', interrupt: h => { h.values.crashSequence = 1; }, inMenu: true },
  { label: 'user input disabled', interrupt: h => { h.values.userInput = false; }, inMenu: false },
  { label: 'numeric user-input readback disabled', interrupt: h => { h.values.userInput = 0; }, inMenu: false },
];

test('simulator lifecycle interruptions stop taxi guidance at the capture boundary', async () => {
  for (const interruption of lifecycleInterruptions) {
    const h = sdkHarness();
    const session = createTaxiGuidance(h.provider, h.profiles, h.now);
    h.provider._msfsFacilitiesGeometryProvider = { loadTaxiAirport: () => assert.fail('readiness precedes facility lookup') };
    assert.equal(session.state().canGuide, true, interruption.label);
    interruption.interrupt(h);
    h.advance(250);
    assert.equal((await h.provider.nextFrame()).inMenu, interruption.inMenu, interruption.label);
    assert.equal(session.state().canGuide, false, interruption.label);
    await assert.rejects(session.request({ operation: 'preview', icao: 'TEST', runway: '09',
      profileKey: 'bundled/msfs/pmdg-777', profileRevision: 1 }, {}, () => true), /flight running/, interruption.label);
  }
});
