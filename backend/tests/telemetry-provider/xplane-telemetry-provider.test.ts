
// Source-relative fixtures and runtime paths retain their original base after relocation.
const ORIGINAL_SOURCE_DIR = require('node:path').resolve(__dirname, '../../telemetry-provider');
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const eventBus = require('../../core/event-bus');
const { XPlaneTelemetryProvider } = require('../../telemetry-provider/xplane-telemetry-provider');
const { createProvider, getDataSourceInfo } = require('../../telemetry-provider/index');
const { assessAutopilotReliability } = require('../../events/broadcasters');
const { loadProfile } = require('../../aircraft/profiles/aircraft-profile-loader');

test('XPlaneTelemetryProvider uses the official magnetic variation dataref name', () => {
  const source = fs.readFileSync(path.join(ORIGINAL_SOURCE_DIR, 'xplane-telemetry-provider.js'), 'utf8');

  assert.match(source, /sim\/flightmodel\/position\/magnetic_variation['"]/);
  assert.doesNotMatch(source, /sim\/flightmodel\/position\/magnetic_variation_deg['"]/);
});

test('XPlaneTelemetryProvider emits disconnected fallback frame without fake wind/position data', async () => {
  const provider = new XPlaneTelemetryProvider();
  const frame = await provider.nextFrame();

  assert.equal(provider.isConnected(), false);
  assert.equal(frame.simconnect.connected, false);
  assert.equal(frame.simconnect.inFlightContext, false);
  assert.equal(frame.lat, null);
  assert.equal(frame.lon, null);
  assert.equal(frame.alt_msl, null);
  assert.equal(frame.fdm.altPlaneFt, null);
  assert.equal(frame.windSpeed, null);
  assert.equal(frame.windDir, null);
  assert.equal(frame.gforce, null);
  assert.equal(frame.fdm?.gForce, null);
  assert.deepEqual(frame.runwayCondition, { surface: null, source: 'unavailable', confident: false });
  assert.deepEqual([frame.attitudeValid, frame.pitch, frame.bank], [false, null, null]);
  assert.equal(frame.surface?.onGround, false);
  assert.equal(frame.spoilers?.state, 'STOWED');
});

test('X-Plane reports unavailable AP and autothrottle engagement without MSFS bridge warnings', (t) => {
  const provider = new XPlaneTelemetryProvider();
  const profile = loadProfile('bundled/xplane/laminar-737-800');
  assert.equal(profile?.dataSource?.preferred, 'xplane-web');
  const warn = t.mock.method(console, 'warn', () => {});
  const reliability = assessAutopilotReliability({
    ...provider.capabilities,
    profile,
  });
  assert.deepEqual(reliability, {
    apReliable: false, athrReliable: false, reason: 'provider-engagement-readback-unavailable',
  });
  assert.equal(warn.mock.callCount(), 0);
});

test('XPlaneTelemetryProvider maps core telemetry into existing frame contract', async () => {
  const provider = new XPlaneTelemetryProvider();
  provider._available = true;
  provider._connected = true;
  provider._capabilitiesInfo = { xplaneVersion: '12.4.0' };
  provider._data = {
    iasKts: 140,
    verticalVelocityMs: -3.6576,
    indicatedVsFpm: -300,
    raFt: 850,
    wow: 1,
    gsMs: 72,
    latDeg: 37.6188056,
    lonDeg: -122.3754167,
    flapsHandleRatio: 0.5,
    flapsAngleDeg: [0, 15, 15, 0],
    gearHandleDown: 1,
    gearDeploy: [1, 1, 1],
    gearTypes: [3, 3, 3, 0, 0, 0, 0, 0, 0, 0],
    spoilersRatio: 0.2,
    lightNav: 1,
    lightBeacon: 1,
    lightLanding: 0,
    lightTaxi: 1,
    lightStrobe: 0,
    parkingBrakeRatio: 1,
    pitchDeg: 3.5,
    bankDeg: -4.25,
    headingTrueDeg: 281,
    headingMagDeg: 267,
    magvarDeg: -14,
    windSpeedMs: 10,
    windDirTrueDeg: 250,
    engineN1: [81, 80, null, null],
    oatC: 12,
    runwayFriction: 5,
    fuelTotalKg: 5000,
    altMslM: 300,
    altIndicatedFt: 1020,
    gForce: 1.22,
    paused: 0,
  };

  const frame = await provider.nextFrame();

  assert.equal(frame.display.iasKts, 140);
  assert.ok(Math.abs(frame.display.vsFpm - (-720)) < 0.001);
  assert.equal(frame.display.raFt, 850);
  assert.ok(Math.abs(frame.display.gsKts - 72 * 1.94384) < 0.001);
  assert.equal(frame.lat, 37.6188056);
  assert.equal(frame.lon, -122.3754167);
  assert.equal(frame.simconnect.lat, 37.6188056);
  assert.equal(frame.simconnect.lon, -122.3754167);
  assert.equal(frame.windDir, 250);
  assert.ok(Math.abs(frame.windSpeed - (10 * 1.94384)) < 0.001);
  assert.equal(frame.surface?.onGround, true);
  assert.equal(frame.gearHandle, 1);
  assert.equal(frame.flaps, 50);
  assert.equal(frame.flapsAngleDeg, 15);
  assert.equal(frame.spoilers?.percent, 20);
  assert.equal(frame.spoilers?.state, 'EXTENDED');
  assert.equal(frame.lights?.available, true);
  assert.equal(frame.lights?.nav, true);
  assert.equal(frame.lights?.beacon, true);
  assert.equal(frame.lights?.landing, false);
  assert.equal(frame.lights?.taxi, true);
  assert.equal(frame.lights?.strobe, false);
  assert.equal(frame.lights?.logo, null);
  assert.equal(frame.lights?.wing, null);
  assert.equal(frame.brake, 1);
  assert.equal(frame.gforce, 1.22);
  assert.equal(frame.fdm.gForce, 1.22);
  assert.equal(frame.fdm.fuelTotalGal, null);
  assert.ok(Math.abs(frame.fdm.fuelTotalWeightLbs - (5000 * 2.2046226218)) < 0.001);
  assert.equal(frame.fdm.xplaneRunwayFriction, 5);
  assert.deepEqual(frame.runwayCondition, { surface: 'wet', source: 'xplane', confident: true });
  assert.equal(frame.simconnect.hdgTrueDeg, 281);
  assert.equal(frame.simconnect.hdgMagDeg, 267);
  assert.equal(frame.magvar, -14);
  assert.equal(frame.simconnect.magvarDeg, -14);
  assert.equal(frame.simconnect.simVersion, '12.4.0');
});

test('XPlaneTelemetryProvider uses physical vertical velocity instead of lagging VVI', async () => {
  const provider = new XPlaneTelemetryProvider();
  provider._data = {
    verticalVelocityMs: -2.54,
    indicatedVsFpm: -120,
  };

  const frame = await provider.nextFrame();

  assert.ok(Math.abs(frame.display.vsFpm - (-500)) < 0.001);
  assert.ok(Math.abs(frame.vs - (-2.54)) < 0.000001);
});

test('XPlaneTelemetryProvider reports the simulator clock and takes the year X-Plane lacks from the computer date', async (t) => {
  const { buildVreEnrichedFrame } = require('../../core/runtime/simbridge-core-utils');
  const { buildRow } = require('../../flight-recording/csv/schema-field-map');
  const { sendSimTime } = require('../../events/broadcasters');
  const provider = new XPlaneTelemetryProvider();
  let computerDate = '2026-12-13T08:00:00Z';
  t.mock.method(Date, 'now', () => Date.parse(computerDate));
  const recorded = (frame: any) => {
    const row = buildRow(buildVreEnrichedFrame({ frame, fdm: frame.fdm, headingData: {} }));
    return [row.sim_datetime_utc, row.sim_datetime_local, row.sim_datetime_valid];
  };
  const readAt = async (date: string, data: Record<string, unknown>) => {
    computerDate = date;
    provider._data = data;
    return (await provider.nextFrame()).simTime;
  };
  const clockAt = async (date: string, data: Record<string, unknown>) => {
    const simTime = await readAt(date, data);
    return simTime && { zuluIso: simTime.zuluIso, localIso: simTime.localIso, valid: simTime.valid };
  };
  const zulu = (month: number, day: number, seconds: number) => ({ simZuluMonth: month, simZuluDay: day, simZuluTimeSec: seconds });
  const local = (month: number, day: number, seconds: number) => ({ simLocalMonth: month, simLocalDay: day, simLocalTimeSec: seconds });

  // Without a clock reading nothing is recorded or sent.
  const empty = await provider.nextFrame();
  assert.equal(empty.simTime, null);
  assert.deepEqual(recorded(empty), ['', '', '']);
  assert.equal(sendSimTime(() => {}, empty.simTime), null);

  // A Melbourne evening (UTC+11) with the simulator following real time.
  provider._data = { ...zulu(12, 13, 28799.6), ...local(12, 13, 68399.6) };
  const frame = await provider.nextFrame();
  assert.deepEqual(frame.simTime, {
    zuluIso: '2026-12-13T07:59:59Z', localIso: '2026-12-13T18:59:59',
    absoluteSec: (Date.UTC(2026, 11, 13) + 28799.6 * 1000) / 1000, valid: true,
  });
  assert.deepEqual(recorded(frame), ['2026-12-13T07:59:59Z', '2026-12-13T18:59:59', '1']);
  assert.deepEqual(sendSimTime(() => {}, frame.simTime), {
    type: 'simTime', zuluIso: '2026-12-13T07:59:59Z', localIso: '2026-12-13T18:59:59', timeOfDay: null, valid: true,
  });

  // Either side of a new year, in New York (UTC-5) and Melbourne.
  assert.deepEqual(await clockAt('2026-12-31T23:50:00Z', { ...zulu(1, 1, 300), ...local(12, 31, 68700) }), {
    zuluIso: '2027-01-01T00:05:00Z', localIso: '2026-12-31T19:05:00', valid: true,
  });
  assert.deepEqual(await clockAt('2027-01-01T00:10:00Z', { ...zulu(12, 31, 86100), ...local(1, 1, 39300) }), {
    zuluIso: '2026-12-31T23:55:00Z', localIso: '2027-01-01T10:55:00', valid: true,
  });

  // Measurements that follow simulator time read the same clock as continuous
  // seconds: fractions kept, and no step at Zulu midnight or a new year.
  const beforeMidnight = (await readAt('2026-12-31T23:59:59Z', zulu(12, 31, 86399.9))).absoluteSec;
  const afterMidnight = (await readAt('2027-01-01T00:00:00Z', zulu(1, 1, 0.1))).absoluteSec;
  assert.ok(Math.abs(afterMidnight - beforeMidnight - 0.2) < 1e-6, `${afterMidnight - beforeMidnight}`);

  // A date the pilot chose takes the nearest year, behind or ahead.
  assert.equal((await clockAt('2026-12-13T08:00:00Z', zulu(7, 1, 43200)))?.zuluIso, '2026-07-01T12:00:00Z');
  assert.equal((await clockAt('2026-12-13T08:00:00Z', zulu(2, 20, 43200)))?.zuluIso, '2027-02-20T12:00:00Z');
  assert.equal((await clockAt('2028-03-01T00:00:00Z', zulu(2, 29, 0)))?.zuluIso, '2028-02-29T00:00:00Z');

  // Zulu alone is still a clock; local time alone is not.
  assert.deepEqual(await clockAt('2026-12-13T08:00:00Z', zulu(12, 13, 0)), {
    zuluIso: '2026-12-13T00:00:00Z', localIso: null, valid: true,
  });
  assert.equal(await clockAt('2026-12-13T08:00:00Z', local(12, 13, 0)), null);

  // Deliberately invalid readings: no such date near this year, or outside a day.
  for (const reading of [zulu(2, 29, 0), zulu(13, 1, 0), zulu(0, 1, 0), zulu(6, 0, 0), zulu(6, 31, 0), zulu(6, 1.5, 0),
    zulu(6, 1, 86400), zulu(6, 1, -1), { simZuluMonth: 6, simZuluTimeSec: 0 }]) {
    assert.equal(await clockAt('2026-12-13T08:00:00Z', reading), null, JSON.stringify(reading));
  }
});

test('XPlaneTelemetryProvider declares documented legacy wind aliases as optional fallbacks', () => {
  const source = fs.readFileSync(path.join(ORIGINAL_SOURCE_DIR, 'xplane-telemetry-provider.js'), 'utf8');

  assert.match(source, /sim\/weather\/wind_speed_kt/);
  assert.match(source, /sim\/weather\/wind_direction_degt/);
  assert.match(source, /fallbackPaths/);
  assert.match(source, /HTTP 404/);
});

test('XPlaneTelemetryProvider falls back to Web API v1 when capabilities are unavailable', async (t) => {
  const server = http.createServer((_req, res) => {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error_code: 'not_found' }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const address = server.address();
  const provider = new XPlaneTelemetryProvider({ host: '127.0.0.1', port: address.port });
  await provider._fetchCapabilities();

  assert.equal(provider._apiVersion, 'v1');
  assert.match(provider._restBaseUrl, /\/api\/v1$/);
  assert.match(provider._wsUrl, /\/api\/v1$/);
});

test('XPlaneTelemetryProvider selects the highest supported API version advertised by X-Plane', async (t) => {
  let versions = ['v1', 'v2'];
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ api: { versions }, 'x-plane': { version: '12.1.4' } }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const address = server.address();
  const provider = new XPlaneTelemetryProvider({ host: '127.0.0.1', port: address.port });
  await provider._fetchCapabilities();

  assert.equal(provider._apiVersion, 'v2');
  assert.match(provider._restBaseUrl, /\/api\/v2$/);
  assert.match(provider._wsUrl, /\/api\/v2$/);
  assert.equal(provider._capabilitiesInfo?.xplaneVersion, '12.1.4');

  // Hypothetical later releases: stay on v3 while it is offered, otherwise try the nearest version.
  for (const [advertised, selected] of [[['v1', 'v2', 'v3', 'v4', 'v10'], 'v3'], [['v4', 'v5'], 'v4']] as [string[], string][]) {
    versions = advertised;
    await provider._fetchCapabilities();
    assert.equal(provider._apiVersion, selected);
  }
});

test('XPlaneTelemetryProvider converts the misleading legacy _kt wind dataref from documented metres per second', async () => {
  const provider = new XPlaneTelemetryProvider();
  provider._resolvedSpecs = [{
    key: 'windSpeedMs',
    path: 'sim/weather/wind_speed_kt',
    fallbackPaths: [],
    required: false,
    id: 1,
  }];
  provider._data = { windSpeedMs: 10 };

  const frame = await provider.nextFrame();

  assert.ok(Math.abs(frame.windSpeed - 19.4384) < 0.0001);
});

test('an empty X-Plane registry waits for the first flight without requesting each dataref', async (t) => {
  const requests = [];
  let loaded = false;
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    requests.push(url);
    const names = url.searchParams.getAll('filter[name]');
    if (url.pathname.endsWith('/count')) {
      res.end(JSON.stringify({ data: loaded ? 9500 : 0 }));
    } else if (loaded) {
      res.end(JSON.stringify({ data: names.map((name, index) => ({ id: index + 1, name })) }));
    } else {
      res.writeHead(404);
      res.end(JSON.stringify({ error_code: 'invalid_dataref_name' }));
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const provider = new XPlaneTelemetryProvider({ host: '127.0.0.1', port: server.address().port });
  await assert.rejects(() => provider._resolveDatarefs(), /first flight/i);
  assert.equal(requests.length, 2);
  assert.equal(requests.filter(url => url.searchParams.getAll('filter[name]').length === 1).length, 0);
  loaded = true;
  const specs = await provider._resolveDatarefs();
  assert.ok(specs.some(spec => spec.path === 'sim/flightmodel/position/latitude'));
  assert.equal(requests.length, 3, 'the populated registry resolves in one batch');
});

test('XPlaneTelemetryProvider resolves legacy wind aliases when optional current datarefs return 404', async (t) => {
  let nextId = 1;
  const ids = new Map();
  const unavailable = new Set([
    'sim/flightmodel/forces/g_nrml',
    'sim/weather/aircraft/wind_now_speed_msc',
    'sim/weather/aircraft/wind_now_direction_degt',
  ]);
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const names = url.searchParams.getAll('filter[name]');

    // Exercise the provider's documented fallback path for a batch containing
    // an unavailable name, then resolve each candidate exactly as X-Plane does.
    if (names.length !== 1 || unavailable.has(names[0])) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error_code: 'invalid_dataref_name' }));
      return;
    }

    const name = names[0];
    if (!ids.has(name)) ids.set(name, nextId++);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ data: [{ id: ids.get(name), name }] }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const address = server.address();
  const provider = new XPlaneTelemetryProvider({ host: '127.0.0.1', port: address.port });
  const resolved = await provider._resolveDatarefs();

  assert.equal(resolved.some((spec) => spec.key === 'gForce'), false);
  assert.equal(
    resolved.find((spec) => spec.key === 'windSpeedMs')?.path,
    'sim/weather/wind_speed_kt',
  );
  assert.equal(
    resolved.find((spec) => spec.key === 'windDirTrueDeg')?.path,
    'sim/weather/wind_direction_degt',
  );
});

test('XPlaneTelemetryProvider maps light datarefs and keeps arrays truthy when any light is on', async () => {
  const provider = new XPlaneTelemetryProvider();
  provider._data = {
    lightNav: 0,
    lightBeacon: 1,
    lightLanding: [0, 1, 0],
    lightTaxi: 0,
    lightStrobe: 1,
  };

  const frame = await provider.nextFrame();

  assert.equal(frame.lights?.available, true);
  assert.equal(frame.lights?.nav, false);
  assert.equal(frame.lights?.beacon, true);
  assert.equal(frame.lights?.landing, true);
  assert.equal(frame.lights?.taxi, false);
  assert.equal(frame.lights?.strobe, true);
  assert.equal(frame.lights?._source, 'xplane');
  // A partial array confirms ON if any switch is on. OFF needs all switches.
  provider._data = { lightNav: null, lightLanding: [0, null], lightTaxi: [null, 1], lightStrobe: [0, 0] };
  const partial = (await provider.nextFrame()).lights;
  assert.deepEqual([partial.nav, partial.landing, partial.taxi, partial.strobe], [null, null, true, false]);
});

test('XPlaneTelemetryProvider preserves missing flap readings and reports physical deflection separately', async () => {
  const provider = new XPlaneTelemetryProvider();
  const { makeFlapsObj } = require('../../aircraft/state/flaps');
  const empty = await provider.nextFrame();
  assert.equal(empty.flaps, null);
  assert.equal(makeFlapsObj(empty.flaps, empty.flapsIndex, empty.flapsAngleDeg).label, null);
  provider._data = { flapsAngleDeg: [14, 14, 0, 0] };
  const surfacesOnly = await provider.nextFrame();
  assert.equal(surfacesOnly.flaps, null);
  assert.equal(makeFlapsObj(surfacesOnly.flaps, surfacesOnly.flapsIndex, surfacesOnly.flapsAngleDeg).label, '14 deg');
  provider._data = { flapsHandleRatio: 0 };
  const up = await provider.nextFrame();
  assert.equal(up.flaps, 0);
  assert.equal(makeFlapsObj(up.flaps, up.flapsIndex, up.flapsAngleDeg).label, 'UP');
});

test('XPlaneTelemetryProvider emits X-Plane aircraft identity changes for profile detection', async () => {
  const provider = new XPlaneTelemetryProvider();
  const events = [];
  const off = eventBus.on('simconnect:aircraftChanged', (payload) => {
    events.push(payload);
  });

  try {
    provider._data = {
      aircraftAcfRelativePath: 'Aircraft/Laminar Research/Boeing 737-800/b738.acf',
      aircraftDescription: 'Boeing 737-800',
      aircraftIcao: 'B738',
    };

    const firstFrame = await provider.nextFrame();

    assert.equal(firstFrame.simconnect.aircraftLoadedName, 'Boeing 737-800');
    assert.deepEqual(firstFrame.simconnect.xplane, {
      acfPath: 'Aircraft/Laminar Research/Boeing 737-800/b738.acf',
      acfFileName: 'b738.acf',
      id: 'b738',
    });
    assert.equal(events.length, 1);
    assert.equal(events[0].displayName, 'Boeing 737-800');
    assert.equal(events[0].aircraftConfigPath, 'Aircraft/Laminar Research/Boeing 737-800/b738.acf');
    assert.deepEqual(events[0].xplane, {
      acfPath: 'Aircraft/Laminar Research/Boeing 737-800/b738.acf',
      acfFileName: 'b738.acf',
      id: 'b738',
    });

    await provider.nextFrame();
    assert.equal(events.length, 1);

    provider._data = {
      aircraftAcfRelativePath: 'Aircraft/B737-800X/b738.acf',
      aircraftDescription: 'Zibo Boeing 737-800X',
    };

    await provider.nextFrame();

    assert.equal(events.length, 2);
    assert.equal(events[1].previousAircraftConfigPath, 'Aircraft/Laminar Research/Boeing 737-800/b738.acf');
    assert.equal(events[1].aircraftConfigPath, 'Aircraft/B737-800X/b738.acf');
    assert.deepEqual(events[1].previousXplane, {
      acfPath: 'Aircraft/Laminar Research/Boeing 737-800/b738.acf',
      acfFileName: 'b738.acf',
      id: 'b738',
    });
    // Fault injection: both identity strings disappear on the open socket.
    const loaded = provider._data;
    provider._data = {};
    await provider.nextFrame();
    await provider.nextFrame();
    assert.equal(events.length, 3, 'retire the advertised aircraft exactly once');
    assert.equal(events[2].xplane, null);
    assert.equal(events[2].previousAircraftConfigPath, loaded.aircraftAcfRelativePath);
    provider._data = loaded;
    await provider.nextFrame();
    assert.equal(events[3].aircraftConfigPath, loaded.aircraftAcfRelativePath);
  } finally {
    off();
  }
});

test('XPlaneTelemetryProvider decodes base64 string datarefs for X-Plane aircraft identity', async () => {
  const provider = new XPlaneTelemetryProvider();
  provider._resolvedSpecs = [
    {
      key: 'aircraftAcfRelativePath',
      path: 'sim/aircraft/view/acf_relative_path',
      id: 101,
      stringData: true,
    },
    {
      key: 'aircraftDescription',
      path: 'sim/aircraft/view/acf_descrip',
      id: 102,
      stringData: true,
    },
    {
      key: 'aircraftIcao',
      path: 'sim/aircraft/view/acf_ICAO',
      id: 103,
      stringData: true,
    },
  ];

  provider._applyUpdate({
    101: Buffer.from('Aircraft/Laminar Research/Boeing 737-800/b738.acf\0', 'utf8').toString('base64'),
    102: Buffer.from('Boeing 737-800', 'utf8').toString('base64'),
    103: Buffer.from('B738', 'utf8').toString('base64'),
  });

  const frame = await provider.nextFrame();

  assert.equal(frame.simconnect.aircraftLoadedName, 'Boeing 737-800');
  assert.deepEqual(frame.simconnect.xplane, {
    acfPath: 'Aircraft/Laminar Research/Boeing 737-800/b738.acf',
    acfFileName: 'b738.acf',
    id: 'b738',
  });

  // An empty C string in a byte dataref can still have a nonempty wire value.
  const pathValue = Buffer.from('Aircraft/Laminar Research/Boeing 737-800/b738.acf\0').toString('base64');
  provider._applyUpdate({ 101: Buffer.from([0]).toString('base64'), 102: Buffer.alloc(260).toString('base64') });
  const absent = await provider.nextFrame();
  assert.equal(absent.simconnect.aircraftLoadedName, null);
  assert.equal(absent.simconnect.xplane, null);
  provider._applyUpdate({ 101: pathValue });
  const restored = await provider.nextFrame();
  assert.equal(restored.simconnect.aircraftLoadedName, frame.simconnect.xplane.acfPath);
  assert.deepEqual(restored.simconnect.xplane, frame.simconnect.xplane);
});

test('XPlaneTelemetryProvider titles the aircraft with its UI name before its free-text description', async () => {
  // Values from the installed ToLiss A320neo V1.3.3 a320_StdDef.acf (acf/_name and acf/_descrip).
  const provider = new XPlaneTelemetryProvider();
  provider._data = {
    aircraftAcfRelativePath: 'Aircraft/ToLissA320_V1p3p3/a320_StdDef.acf',
    aircraftUiName: 'ToLiSs A320 Std Def',
    aircraftDescription: 'A320 with high fidelity system modelling',
    aircraftIcao: 'A20N',
  };

  const frame = await provider.nextFrame();
  assert.equal(frame.simconnect.aircraftLoadedName, 'ToLiSs A320 Std Def');

  // Aircraft without a UI name keep the description.
  provider._data = { ...provider._data, aircraftUiName: '' };
  const fallback = await provider.nextFrame();
  assert.equal(fallback.simconnect.aircraftLoadedName, 'A320 with high fidelity system modelling');
});

test('XPlaneTelemetryProvider does not derive stable X-Plane identity ids from friendly names', async () => {
  const provider = new XPlaneTelemetryProvider();
  provider._data = {
    aircraftDescription: 'Boeing 737-800',
    aircraftIcao: 'B738',
  };

  const frame = await provider.nextFrame();

  assert.equal(frame.simconnect.aircraftLoadedName, 'Boeing 737-800');
  assert.deepEqual(frame.simconnect.xplane, {
    acfPath: null,
    acfFileName: null,
    id: null,
  });
});

test('XPlaneTelemetryProvider preserves ARMED spoilers from negative speedbrake ratio', async () => {
  const provider = new XPlaneTelemetryProvider();
  provider._data = { spoilersRatio: -0.5 };

  const frame = await provider.nextFrame();

  assert.equal(frame.spoilers?.state, 'ARMED');
  assert.equal(frame.spoilers?.percent, 0);
  assert.equal(frame.spoilers?.fraction, 0);
});

test('XPlaneTelemetryProvider keeps gear handle independent from gear locked state', async () => {
  const provider = new XPlaneTelemetryProvider();
  provider._data = {
    gearHandleDown: 1,
    gearDeploy: [0.5, 0.5, 0.5],
    gearTypes: [3, 3, 3, 0, 0, 0, 0, 0, 0, 0],
  };

  const frame = await provider.nextFrame();

  assert.equal(frame.gearHandle, 1);
  assert.equal(frame.gearDownLocked, 0);
});

test('XPlaneTelemetryProvider parses numeric string booleans without treating "0" as true', async () => {
  const provider = new XPlaneTelemetryProvider();
  provider._connected = true;
  provider._data = {
    paused: '0',
    inReplay: '0',
    wow: '0',
    gearHandleDown: '0',
  };

  const frame = await provider.nextFrame();

  assert.equal(frame.paused, false);
  assert.equal(frame.inMenu, false);
  assert.equal(frame.wow, false);
  assert.equal(frame.surface?.onGround, false);
  assert.equal(frame.gearHandle, 0);
  assert.equal(frame.simconnect.inFlightContext, true);
});

test('XPlaneTelemetryProvider falls back to gear deploy state when gear handle dataref is unavailable', async () => {
  const provider = new XPlaneTelemetryProvider();
  provider._data = {
    gearDeploy: [1, 1, 1],
    gearTypes: [3, 3, 3, 0, 0, 0, 0, 0, 0, 0],
  };

  const frame = await provider.nextFrame();

  assert.equal(frame.gearDownLocked, 1);
  assert.equal(frame.gearHandle, 1);
});

test('XPlaneTelemetryProvider treats tiny spoiler ratios as stowed', async () => {
  const provider = new XPlaneTelemetryProvider();
  provider._data = { spoilersRatio: 0.03 };

  const frame = await provider.nextFrame();

  assert.equal(frame.spoilers?.state, 'STOWED');
  assert.equal(frame.spoilers?.percent, 0);
  assert.equal(frame.spoilers?.fraction, 0);
});

test('provider factory selects xplane mode and updates data source info', () => {
  const provider = createProvider({ isXPlane: true });

  assert.equal(provider.constructor.name, 'XPlaneTelemetryProvider');
  assert.equal(getDataSourceInfo().simulator, 'xplane');
  assert.deepEqual(getDataSourceInfo().primary, {
    type: 'xplane',
    name: 'X-Plane Web API',
    connected: false,
  });

  provider.stop();
});

test('provider factory selects xplane mode from simulator protocol setting', () => {
  const provider = createProvider({ simulatorProtocol: 'XPLANE_WEB' });

  assert.equal(provider.constructor.name, 'XPlaneTelemetryProvider');
  assert.deepEqual(getDataSourceInfo().primary, {
    type: 'xplane',
    name: 'X-Plane Web API',
    connected: false,
  });

  provider.stop();
});

export {};
