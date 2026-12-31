'use strict';

// X-Plane Web API control write path: commands through POST /command/{id}/activate,
// datarefs through PATCH /datarefs/{id}/value with a read-back confirmation.

const assert = require('node:assert/strict');
const test = require('node:test');
const http = require('node:http');
const { getEventListeners, on, once } = require('node:events');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const { WebSocketServer } = require('ws');

process.env.FF_ENABLE_EXPERIMENTAL_XPLANE = '1';
process.env.SIMCONNECT_PROTOCOL = 'XPLANE_WEB';
process.env.AIRCRAFT_PROFILE = 'auto';
const { XPlaneTelemetryProvider } = require('../../telemetry-provider/xplane-telemetry-provider');
const profiles = require('../../aircraft/profiles/aircraft-profile-loader');
const eventBus = require('../../core/event-bus');
const stockProfile = 'bundled/xplane/laminar-737-800';
const stockIdentity = { acfPath: 'Aircraft/Laminar Research/Boeing 737-800/b738.acf', acfFileName: 'b738.acf', id: null, displayName: 'Boeing 737-800' };
// The generic profile's stock routes: all that an aircraft without its own X-Plane profile is offered.
const genericXPlaneCommands = [
  'configuration.lights.afterLanding', 'configuration.lights.afterTakeoff', 'configuration.lights.landing',
  'configuration.lights.takeoff', 'lights.beacon.set', 'lights.landing.set', 'lights.nav.set',
  'lights.strobe.set', 'lights.taxi.set', 'surfaces.flaps.adjust', 'surfaces.gear.set',
];
// Parked stock 737 at KSEA. Names and array shapes follow the installed 12.4.3 DataRefs.txt.
const parked737: Record<string, string | number | number[]> = {
  'sim/aircraft/view/acf_relative_path': Buffer.from(stockIdentity.acfPath).toString('base64'),
  'sim/aircraft/view/acf_descrip': Buffer.from(stockIdentity.displayName).toString('base64'),
  'sim/aircraft/view/acf_ICAO': Buffer.from('B738').toString('base64'),
  'sim/time/paused': 0, 'sim/time/is_in_replay': 0,
  // 14 March, 18:30:15 Zulu; Seattle's longitude puts it eight hours behind.
  'sim/time/zulu_time_sec': 66615, 'sim/cockpit2/clock_timer/zulu_day': 14, 'sim/cockpit2/clock_timer/zulu_month': 3,
  'sim/time/local_time_sec': 37815, 'sim/cockpit2/clock_timer/current_day': 14, 'sim/cockpit2/clock_timer/current_month': 3,
  'sim/cockpit2/gauges/indicators/airspeed_kts_pilot': 0,
  'sim/cockpit2/gauges/indicators/radio_altimeter_height_ft_pilot': 0,
  'sim/flightmodel/position/local_vy': 0, 'sim/flightmodel/position/vh_ind_fpm': 0,
  'sim/flightmodel/failures/onground_any': 1, 'sim/flightmodel/position/groundspeed': 0,
  'sim/flightmodel/position/latitude': 47.45, 'sim/flightmodel/position/longitude': -122.31,
  'sim/cockpit2/controls/flap_handle_request_ratio': 0, 'sim/cockpit2/controls/flap_handle_deploy_ratio': 0,
  'sim/flightmodel2/wing/flap1_deg': Array(48).fill(0), 'sim/cockpit2/controls/gear_handle_down': 1,
  'sim/aircraft/parts/acf_gear_type': [3, 3, 3, 0, 0, 0, 0, 0, 0, 0],
  'sim/aircraft/parts/acf_gear_xnodef': [0, -2.85, 2.85, 0, 0, 0, 0, 0, 0, 0],
  'sim/aircraft/parts/acf_gear_znodef': [-13.99, 1.40, 1.40, 0, 0, 0, 0, 0, 0, 0],
  'sim/flightmodel2/gear/deploy_ratio': [1, 1, 1, 0, 0, 0, 0, 0, 0, 0],
  'sim/flightmodel/controls/parkbrake': 1, 'sim/cockpit2/controls/park_brake_valve': 1,
  'sim/cockpit2/controls/speedbrake_ratio': 0,
  'sim/cockpit/electrical/nav_lights_on': 1, 'sim/cockpit/electrical/beacon_lights_on': 1,
  'sim/cockpit/electrical/landing_lights_on': 0, 'sim/cockpit/electrical/taxi_light_on': 0,
  'sim/cockpit/electrical/strobe_lights_on': 0,
  'sim/flightmodel/position/true_theta': 0, 'sim/flightmodel/position/true_phi': 0,
  'sim/flightmodel/position/true_psi': 180, 'sim/flightmodel/position/mag_psi': 165,
  'sim/flightmodel/position/magnetic_variation': -15, 'sim/aircraft/engine/acf_num_engines': 2,
  'sim/flightmodel2/engines/N1_percent': [21.3, 22, ...Array(14).fill(0)],
  'sim/flightmodel/engine/ENGN_running': [1, 1, ...Array(14).fill(0)],
  'sim/cockpit2/temperature/outside_air_temp_degc': 14, 'sim/weather/region/runway_friction': 0,
  'sim/flightmodel/weight/m_fuel_total': 6100, 'sim/flightmodel/position/elevation': 132,
  'sim/cockpit2/gauges/indicators/altitude_ft_pilot': 433,
  'sim/flightmodel2/position/pressure_altitude': 433, 'sim/flightmodel/forces/g_nrml': 1,
  'sim/weather/aircraft/wind_now_speed_msc': 0, 'sim/weather/aircraft/wind_now_direction_degt': 0,
};
type Intercept = (method: string, url: URL, respond: (status: number, payload?: unknown) => void, dropReply: () => void) => boolean;

type FakeServer = {
  provider: any;
  execute: (action: Record<string, unknown>) => Promise<any>;
  intercept: (handler: Intercept) => void;
  setOnActivate: (handler: (name: string) => void) => void;
  updateTelemetry: (values: Record<string, number | string | number[]>) => Promise<void>;
  openSockets: () => number;
  telemetryValues: typeof parked737;
  requests: Array<{ method: string; url: string; body: any }>;
  close: () => Promise<void>;
  datarefValues: Record<number, unknown>;
  commands: Record<string, number>;
  datarefs: Record<string, number>;
};

async function startFakeWebApi(options: {
  host?: string;
  versions?: string[];
  commands?: Record<string, number>;
  datarefs?: Record<string, number>;
  partialFirstUpdate?: boolean;
  rejectRenewal?: boolean;
  /** Whether X-Plane refuses the aircraft page's own subscription. */
  refuseWatch?: () => boolean;
  deferFlightState?: boolean;
  deferDescription?: boolean;
  startProvider?: boolean;
  onBroadcast?: (message: Record<string, any>) => void;
  /** The simulated aircraft's response to an accepted command. */
  onActivate?: (name: string) => void;
  datarefValues?: Record<number, unknown>;
} = {}): Promise<FakeServer> {
  const versions = options.versions || ['v1', 'v2', 'v3'];
  const commands = options.commands || { 'sim/autopilot/approach': 101, 'laminar/B738/autopilot/cmd_a_press': 102 };
  const datarefs = options.datarefs || {
    'sim/cockpit2/autopilot/heading_dial_deg_mag_pilot': 201,
    'sim/flightmodel/controls/parkbrake': 202,
    'sim/aircraft/view/acf_tailnum': 203,
    'sim/cockpit2/switches/generic_lights_switch': 204,
    'sim/cockpit2/autopilot/airspeed_dial_kts': 205,
    'sim/cockpit2/controls/park_brake_valve': 206,
    'sim/cockpit2/autopilot/altitude_dial_ft': 207,
    'sim/cockpit2/autopilot/vvi_dial_fpm': 208,
    'sim/cockpit2/controls/flap_handle_request_ratio': 209,
    'sim/cockpit2/autopilot/vnav_speed_window_open': 210,
    'sim/cockpit2/autopilot/airspeed_is_mach': 211,
  };
  // A parked stock 737 reads its MCP dials before the integration writes them.
  const datarefValues: Record<number, unknown> = options.datarefValues
    || { 201: 0, 204: [0, 0, 0, 0], 205: 100, 207: 37000, 208: 0, 209: 0, 210: 1, 211: 0 };
  const requests: Array<{ method: string; url: string; body: any }> = [];
  const latest = versions[versions.length - 1];
  const telemetryValues = { ...parked737 };
  const telemetry = Object.fromEntries(Object.keys(telemetryValues).map((name, i) => [name, datarefs[name] ?? 1000 + i]));
  let intercept: Intercept | undefined;
  let onActivate = options.onActivate;

  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : null;
      requests.push({ method: req.method || '', url: req.url || '', body });
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      const send = (status: number, payload?: unknown): void => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(payload));
      };
      if (intercept?.(req.method || '', url, send, () => req.socket.destroy())) return;
      if (url.pathname === '/api/capabilities') {
        send(200, { api: { versions }, 'x-plane': { version: '12.4.3' } });
        return;
      }
      const base = `/api/${latest}`;
      if (url.pathname === `${base}/commands` || url.pathname === `${base}/datarefs`) {
        const names = url.searchParams.getAll('filter[name]');
        const subscribing = url.pathname.endsWith('datarefs') && names.includes('sim/aircraft/view/acf_relative_path');
        const table = subscribing ? telemetry : url.pathname.endsWith('commands') ? commands : datarefs;
        const data = names.filter((name) => name in table).map((name) => ({ id: table[name], name }));
        if (data.length === 0) { send(404, { error_code: 'not_found', error_message: 'No such name' }); return; }
        send(200, { data });
        return;
      }
      const activate = url.pathname.match(new RegExp(`^${base}/command/(\\d+)/activate$`));
      if (activate && req.method === 'POST') {
        // Ids are per X-Plane session; one that is no longer registered is a 404.
        const name = Object.keys(commands).find(entry => commands[entry] === Number(activate[1]));
        if (name === undefined) { send(404, { error_code: 'not_found' }); return; }
        onActivate?.(name);
        send(200);
        return;
      }
      const value = url.pathname.match(new RegExp(`^${base}/datarefs/(\\d+)/value$`));
      if (value) {
        const id = Number(value[1]);
        if (!Object.values(datarefs).includes(id)) { send(404, { error_code: 'not_found' }); return; }
        const index = url.searchParams.get('index');
        if (req.method === 'PATCH') {
          if (index !== null && Array.isArray(datarefValues[id])) {
            (datarefValues[id] as unknown[])[Number(index)] = body.data;
          } else {
            datarefValues[id] = body.data;
          }
          send(200);
          return;
        }
        if (req.method === 'GET') {
          const stored = datarefValues[id];
          send(200, { data: index !== null && Array.isArray(stored) ? [stored[Number(index)]] : stored });
          return;
        }
      }
      send(404, { error_code: 'not_found' });
    });
  });
  const sockets = new WebSocketServer({ server });
  const subscriptions = new WeakMap<object, Array<{ id: number; index?: number[] }>>();
  let firstSubscription = true;
  function wireValues(specs: Array<{ id: number; index?: number[] }>, values: typeof parked737) {
    const data: Record<number, unknown> = {};
    for (const [name, value] of Object.entries(values)) {
      const spec = specs.find(entry => entry.id === telemetry[name]);
      if (spec) data[spec.id] = spec.index && Array.isArray(value) ? spec.index.map(i => value[i]) : value;
    }
    return data;
  }
  sockets.on('connection', ws => ws.on('message', raw => {
    const subscription = JSON.parse(raw.toString());
    if (subscription.type === 'dataref_unsubscribe_values') {
      assert.equal(subscription.params.datarefs, 'all');
      ws.send(JSON.stringify({ type: 'result', req_id: subscription.req_id, success: !options.rejectRenewal }));
      if (!options.rejectRenewal) subscriptions.delete(ws);
      return;
    }
    assert.equal(subscription.type, 'dataref_subscribe_values');
    const isWatch = !subscription.params.datarefs.some((spec: { id: number }) => spec.id === telemetry['sim/aircraft/view/acf_relative_path']);
    if (isWatch && options.refuseWatch?.()) {
      ws.send(JSON.stringify({ type: 'result', req_id: subscription.req_id, success: false, error_code: 'index_out_of_range' }));
      return;
    }
    ws.send(JSON.stringify({ type: 'result', req_id: subscription.req_id, success: true }));
    const specs = subscription.params.datarefs;
    subscriptions.set(ws, [...(subscriptions.get(ws) || []), ...specs]);
    if (isWatch) {
      const data: Record<number, unknown> = {};
      for (const { id, index } of specs) {
        const value = datarefValues[id];
        if (value !== undefined) data[id] = index && Array.isArray(value) ? index.map((i: number) => value[i]) : value;
      }
      ws.send(JSON.stringify({ type: 'dataref_update_values', data }));
      return;
    }
    const values = firstSubscription && options.partialFirstUpdate
      ? Object.fromEntries(['sim/aircraft/view/acf_relative_path', 'sim/aircraft/view/acf_descrip', 'sim/time/paused', 'sim/time/is_in_replay'].map(name => [name, telemetryValues[name]]))
      : { ...telemetryValues };
    if (firstSubscription && options.deferDescription) delete values['sim/aircraft/view/acf_descrip'];
    if (firstSubscription && options.deferFlightState) {
      delete values['sim/time/paused'];
      delete values['sim/time/is_in_replay'];
    }
    firstSubscription = false;
    ws.send(JSON.stringify({ type: 'dataref_update_values', data: wireValues(specs, values) }));
  }));
  const host = options.host || '127.0.0.1';
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, host.replace(/^\[|\]$/g, ''), resolve);
  });
  const address = server.address() as { port: number };
  const provider = new XPlaneTelemetryProvider({ host, port: address.port });
  if (options.onBroadcast) provider.setBroadcast(options.onBroadcast);
  let off: () => void;
  const loaded = new Promise<string>(resolve => {
    off = eventBus.on('simconnect:aircraftChanged', event => {
      const profile = profiles.setActiveProfileFromTitle(null, {
        xplane: event.xplane, metadataOnly: event.metadataOnly,
      });
      if (event.xplane?.acfPath === stockIdentity.acfPath) resolve(profile._qualifiedId);
    });
  });
  const close = async (): Promise<void> => {
    off();
    provider.stop();
    for (const ws of sockets.clients) ws.terminate();
    sockets.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
  };
  try {
    if (options.startProvider) await provider.start();
    else await provider._connectOnce();
    assert.equal(await loaded, stockProfile);
  } catch (error) {
    await close();
    throw error;
  }
  return {
    provider,
    execute: (action) => provider.executeAircraftControlAction(action, {
      profileKey: profiles.getActiveProfileId(), profileRevision: profiles.getActiveProfileRevision(),
    }),
    intercept: (handler) => { intercept = handler; },
    setOnActivate: (handler) => { onActivate = handler; },
    async updateTelemetry(values) {
      Object.assign(telemetryValues, values);
      const socket = provider._ws;
      const expected = wireValues(provider._resolvedSpecs, values);
      assert.ok(Object.keys(expected).length, 'the provider subscribed to the supplied datarefs');
      const received = on(socket, 'message', { signal: AbortSignal.timeout(3000) });
      for (const ws of sockets.clients) {
        const specs = subscriptions.get(ws);
        if (specs) ws.send(JSON.stringify({ type: 'dataref_update_values', data: wireValues(specs, values) }));
      }
      for await (const [raw] of received) {
        const message = JSON.parse(raw.toString());
        if (message.type === 'dataref_update_values' && Object.entries(expected).every(
          ([id, value]) => isDeepStrictEqual(message.data[id], value),
        )) break;
      }
    },
    openSockets: () => [...sockets.clients].filter(ws => ws.readyState === ws.OPEN).length,
    telemetryValues,
    requests,
    datarefValues,
    commands,
    datarefs,
    close,
  };
}

test('stock 737 altimeter adjustments change the indicated altitude while geometry and pressure stay independent', async (t) => {
  const fake = await startFakeWebApi({ partialFirstUpdate: true });
  t.after(fake.close);
  const { buildAltitudeBroadcastPayload, buildEnvironmentBroadcastPayload } = require('../../events/broadcasters');
  const { buildVreEnrichedFrame, mergeFdmData } = require('../../core/runtime/simbridge-core-utils');
  const { buildRow } = require('../../flight-recording/csv/schema-field-map');

  // Withhold one instrument to check how incomplete telemetry is displayed.
  await fake.updateTelemetry({ 'sim/flightmodel/position/elevation': 3048, 'sim/cockpit2/temperature/outside_air_temp_degc': -5 });
  const initial = await fake.provider.nextFrame();
  assert.equal(initial.alt_msl, null);
  assert.equal(Math.round(initial.fdm.altPlaneFt), 10000);
  assert.equal(buildAltitudeBroadcastPayload({ alt_msl_ft: initial.alt_msl, ...initial.fdm }).msl, null);
  // The environment broadcast carries only outside air temperature since cabin pressurization was retired.
  assert.deepEqual(buildEnvironmentBroadcastPayload(initial.fdm), { type: 'environment', oatC: -5 });
  const initialRow = buildRow(buildVreEnrichedFrame({
    frame: initial, fdm: mergeFdmData(initial.fdm, initial.simconnect), altMslFt: initial.alt_msl, headingData: {},
  }));
  assert.deepEqual([initialRow.alt_msl_ft, initialRow.alt_indicated_ft, initialRow.alt_plane_ft],
    ['', '', '10000.0']);

  await fake.updateTelemetry({ 'sim/flightmodel2/position/pressure_altitude': 10120 });
  for (const indicated of [10250, 10000]) {
    await fake.updateTelemetry({ 'sim/cockpit2/gauges/indicators/altitude_ft_pilot': indicated });
    const frame = await fake.provider.nextFrame();
    const altitude = buildAltitudeBroadcastPayload({ alt_msl_ft: frame.alt_msl, ...frame.fdm });
    assert.deepEqual([altitude.msl, altitude.indicated, altitude.plane, altitude.pressureAlt], [indicated, indicated, 10000, 10120]);
    const row = buildRow(buildVreEnrichedFrame({
      frame, fdm: mergeFdmData(frame.fdm, frame.simconnect), altMslFt: frame.alt_msl, headingData: {},
    }));
    assert.deepEqual([row.alt_msl_ft, row.alt_indicated_ft, row.alt_plane_ft, row.pressure_alt_ft],
      [indicated.toFixed(1), indicated.toFixed(1), '10000.0', '10120.0']);
    assert.equal('cabin_alt_ft' in row, false);
  }
});

test('gear transitions follow all fitted legs and named indicators follow each aircraft layout', async (t) => {
  const fake = await startFakeWebApi({ partialFirstUpdate: true });
  t.after(fake.close);
  const { decodeGearState } = require('../../telemetry-provider/simulator-state');
  const { computeGearBroadcastState } = require('../../core/runtime/simbridge-core-utils');
  let previousGearState;
  const transitions = [];
  async function observe() {
    const frame = await fake.provider.nextFrame();
    const { payload, nextGearState } = computeGearBroadcastState({ gear: decodeGearState(frame), gearHandleDown: frame.gearHandle, previousGearState });
    if (payload.changed) transitions.push(payload.gearState);
    previousGearState = nextGearState;
    return { frame, payload };
  }
  await fake.updateTelemetry({
    'sim/aircraft/parts/acf_gear_type': [3, 3, 3, 0, 0, 0, 0, 0, 0, 0],
    'sim/cockpit2/controls/gear_handle_down': 0,
  });
  const initial = await observe();
  assert.equal(initial.payload.gearState, 'UNKNOWN', 'waiting for the first leg positions');
  assert.equal(initial.payload.locked, null);
  assert.equal(initial.frame.gearConfigurationAvailable, false);
  const deploy = async (positions: number[]) => {
    await fake.updateTelemetry({ 'sim/flightmodel2/gear/deploy_ratio': positions });
    return observe();
  };
  const retracted = (await deploy([0, 0, 0])).payload;
  assert.equal(retracted.gearState, 'UP');
  assert.deepEqual([retracted.nose, retracted.left, retracted.right], [null, null, null], 'leg labels need the aircraft layout');
  // Attach points are metres from CG, converted from the installed b738.acf.
  await fake.updateTelemetry({
    'sim/aircraft/parts/acf_gear_xnodef': [0, -2.85, 2.85],
    'sim/aircraft/parts/acf_gear_znodef': [-13.99, 1.40, 1.40],
  });
  await fake.updateTelemetry({ 'sim/cockpit2/controls/gear_handle_down': 1 });
  assert.equal((await observe()).payload.gearState, 'UP', 'the selector can move first');
  for (const positions of [[0.01, 0.03, 0.03], [0.4, 0.6, 0.6], [0.995, 1, 1]]) {
    const { payload, frame } = await deploy(positions);
    assert.equal(payload.gearState, 'TRANSIT');
    assert.equal(frame.gearDownLocked, 0);
    assert.deepEqual([payload.nose, payload.left, payload.right], positions);
  }
  assert.equal((await deploy([1, 1, 1])).payload.locked, true);
  assert.deepEqual(transitions, ['UP', 'TRANSIT', 'DOWN']);

  // Laminar's amphibious C172 has a forward and aft wheel on each float.
  await fake.updateTelemetry({
    'sim/aircraft/view/acf_relative_path': Buffer.from('Aircraft/Laminar Research/Cessna 172 SP/Cessna_172SP_seaplane.acf').toString('base64'),
    'sim/aircraft/parts/acf_gear_type': [2, 2, 2, 2, 0, 0, 0, 0, 0, 0],
    'sim/aircraft/parts/acf_gear_xnodef': [-1.28, 1.28, -1.28, 1.28],
    'sim/aircraft/parts/acf_gear_znodef': [-2.38, -2.38, 0.70, 0.70],
    'sim/flightmodel2/gear/deploy_ratio': [1, 1, 1, 0.8, 0, 0, 0, 0, 0, 0],
  });
  const moving = (await observe()).payload;
  assert.deepEqual([moving.gearState, moving.nose, moving.left, moving.right], ['TRANSIT', null, 1, 0.9]);
  const partial = (await deploy([1, 1, 1])).payload;
  assert.deepEqual([partial.gearState, partial.nose, partial.left, partial.right], ['UNKNOWN', null, 1, null]);
  const extended = (await deploy([1, 1, 1, 1, 0, 0, 0, 0, 0, 0])).payload;
  assert.deepEqual([extended.gearState, extended.nose, extended.left, extended.right], ['DOWN', null, 1, 1]);

  // On the PA-18 the two mains are slots 0 and 1. Slot 2 is its tailwheel.
  await fake.updateTelemetry({
    'sim/aircraft/view/acf_relative_path': Buffer.from('Aircraft/Laminar Research/Piper PA-18 Super Cub/PA-18-150.acf').toString('base64'),
    'sim/aircraft/parts/acf_gear_type': [2, 2, 2, 0, 0, 0, 0, 0, 0, 0],
    'sim/aircraft/parts/acf_gear_xnodef': [-0.29, 0.29, 0],
    'sim/aircraft/parts/acf_gear_znodef': [-0.23, -0.23, 4.44],
    'sim/flightmodel2/gear/deploy_ratio': [1, 1, 1],
  });
  const tailwheel = (await observe()).payload;
  assert.deepEqual([tailwheel.gearState, tailwheel.nose, tailwheel.left, tailwheel.right], ['DOWN', null, 1, 1]);

  // The ASK 21's three fitted wheels are all on its centerline.
  await fake.updateTelemetry({
    'sim/aircraft/view/acf_relative_path': Buffer.from('Aircraft/Laminar Research/Schleicher ASK 21/ASK21.acf').toString('base64'),
    'sim/aircraft/parts/acf_gear_type': [2, 2, 2, 0, 0, 0, 0, 0, 0, 0],
    'sim/aircraft/parts/acf_gear_xnodef': [0, 0, 0],
    'sim/aircraft/parts/acf_gear_znodef': [-0.16, -2.39, 4.31],
    'sim/flightmodel2/gear/deploy_ratio': [1, 1, 1],
  });
  const glider = (await observe()).payload;
  assert.deepEqual([glider.gearState, glider.nose, glider.left, glider.right], ['DOWN', null, null, null]);
});

test('the simulator clock reaches the frame and the recording through its published datarefs', async (t) => {
  const fake = await startFakeWebApi();
  t.after(fake.close);
  const { buildVreEnrichedFrame } = require('../../core/runtime/simbridge-core-utils');
  const { buildRow } = require('../../flight-recording/csv/schema-field-map');
  // X-Plane has no year; the provider's own test pins how one is chosen.
  const parked = (await fake.provider.nextFrame()).simTime;
  assert.match(parked.zuluIso, /^\d{4}-03-14T18:30:15Z$/);
  assert.match(parked.localIso, /^\d{4}-03-14T10:30:15$/);
  // Five and a half hours on, Zulu has passed midnight and Seattle has not.
  await fake.updateTelemetry({
    'sim/time/zulu_time_sec': 12.4, 'sim/cockpit2/clock_timer/zulu_day': 15, 'sim/time/local_time_sec': 57612.4,
  });
  const frame = await fake.provider.nextFrame();
  const row = buildRow(buildVreEnrichedFrame({ frame, fdm: frame.fdm, headingData: {} }));
  assert.match(row.sim_datetime_utc, /^\d{4}-03-15T00:00:12Z$/);
  assert.match(row.sim_datetime_local, /^\d{4}-03-14T16:00:12$/);
  assert.equal(row.sim_datetime_valid, '1');
  assert.equal(row.sim_datetime_utc.slice(0, 4), row.sim_datetime_local.slice(0, 4));
});

test('the heading stream and flight recording preserve north and separately arriving compass references', async (t) => {
  const { computeHeadingAndMagvar, buildVreEnrichedFrame } = require('../../core/runtime/simbridge-core-utils');
  const { sendBasicStreams } = require('../../events/broadcasters');
  const { buildRow } = require('../../flight-recording/csv/schema-field-map');
  const trueRef = 'sim/flightmodel/position/true_psi';
  const magneticRef = 'sim/flightmodel/position/mag_psi';
  for (const first of [trueRef, magneticRef]) {
    const fake = await startFakeWebApi({ partialFirstUpdate: true });
    t.after(fake.close);
    async function check(trueDeg: number | null, mag: number | null, variation: number | null) {
      const frame = await fake.provider.nextFrame();
      const headingData = computeHeadingAndMagvar({
        sc: frame.simconnect, fallbackTrueHeadingDeg: frame.heading, fallbackMagvarDeg: frame.magvar,
      });
      assert.equal(frame.heading, trueDeg);
      assert.equal(headingData.magvarDeg, variation);
      const messages: any[] = [];
      sendBasicStreams(message => messages.push(message), { hdgMag: headingData.hdgMagDeg, hdgTrue: headingData.hdgTrueDeg });
      assert.deepEqual(messages.find(message => message.type === 'heading'), { type: 'heading', mag, true: trueDeg });
      const row = buildRow(buildVreEnrichedFrame({ frame, fdm: frame.fdm, headingData }));
      assert.deepEqual([row.hdg_true_deg, row.hdg_mag_deg], [trueDeg?.toFixed(1) ?? '', mag?.toFixed(1) ?? '']);
    }
    await check(null, null, null);
    await fake.updateTelemetry({ [first]: first === trueRef ? 12 : 0 });
    await check(first === trueRef ? 12 : null, first === magneticRef ? 0 : null, null);
    await fake.updateTelemetry({ 'sim/flightmodel/position/magnetic_variation': -12 });
    await check(12, 0, -12);
    if (first === trueRef) {
      // First positioned sample of the archived Moorabbin flight.
      await fake.updateTelemetry({ [trueRef]: 176, 'sim/flightmodel/position/magnetic_variation': -12.12 });
      assert.equal((await fake.provider.nextFrame()).simconnect.hdgMagDeg.toFixed(1), '163.9');
    }
    await fake.updateTelemetry({ [trueRef]: 13, [magneticRef]: 1 });
    await check(13, 1, -12);
    const socket = fake.provider._ws;
    const closed = require('node:events').once(socket, 'close');
    socket.close();
    await closed;
    await check(null, null, null);
  }
});

test('the exterior light stream preserves each switch as its first reading arrives', async (t) => {
  const fake = await startFakeWebApi({ partialFirstUpdate: true });
  t.after(fake.close);
  const { resolveLightsForBroadcast } = require('../../telemetry-provider/source-overlays');
  const { sendBasicStreams } = require('../../events/broadcasters');
  async function switches() {
    const frame = await fake.provider.nextFrame();
    const lights = resolveLightsForBroadcast({
      baseLights: frame.lights, profile: profiles.getActiveProfile(), sourceContext: { lvarValues: {} },
    });
    const messages: any[] = [];
    sendBasicStreams(message => messages.push(message), { lights });
    const data = messages.find(message => message.type === 'lights').data;
    return [data.available, data.nav, data.beacon, data.landing, data.taxi, data.strobe];
  }
  assert.deepEqual(await switches(), [false, null, null, null, null, null]);
  await fake.updateTelemetry({ 'sim/cockpit/electrical/beacon_lights_on': 0 });
  assert.deepEqual(await switches(), [true, null, false, null, null, null]);
  await fake.updateTelemetry({ 'sim/cockpit/electrical/nav_lights_on': 1 });
  assert.deepEqual(await switches(), [true, true, false, null, null, null]);
  await fake.updateTelemetry({ 'sim/cockpit/electrical/nav_lights_on': 0 });
  assert.deepEqual(await switches(), [true, false, false, null, null, null]);
});

test('the live engine panel and CSV follow the engine count when the X-Plane aircraft changes', async (t) => {
  const fake = await startFakeWebApi();
  t.after(fake.close);
  const { buildEnginesBroadcastData, buildVreEnrichedFrame, mergeFdmData } = require('../../core/runtime/simbridge-core-utils');
  const { buildRow } = require('../../flight-recording/csv/schema-field-map');
  const cases = [
    { file: stockIdentity.acfPath, name: stockIdentity.displayName, count: 2, fan: [21.3, 0, 0, 0], csv: ['21.3', '0.0', '', ''] },
    { file: 'Aircraft/Laminar Research/Cirrus Vision SF50/CirrusSF50.acf', name: 'Cirrus personal jet', count: 1, fan: [67, 0, 0, 0], csv: ['67.0', '', '', ''] },
    { file: 'Aircraft/Laminar Research/Schleicher ASK 21/ASK21.acf', name: 'Schleicher ASK 21 - may 2015', count: 0, fan: [0, 0, 0, 0], csv: ['', '', '', ''] },
  ];
  for (const aircraft of cases) {
    await fake.updateTelemetry({
      'sim/aircraft/view/acf_relative_path': Buffer.from(aircraft.file).toString('base64'),
      'sim/aircraft/view/acf_descrip': Buffer.from(aircraft.name).toString('base64'),
      'sim/aircraft/engine/acf_num_engines': aircraft.count,
      'sim/flightmodel2/engines/N1_percent': aircraft.fan,
    });
    const frame = await fake.provider.nextFrame();
    const panel = buildEnginesBroadcastData(frame, { profile: profiles.getActiveProfile() });
    const row = buildRow(buildVreEnrichedFrame({ frame, fdm: mergeFdmData(frame.fdm, frame.simconnect), headingData: {} }));
    assert.equal(panel?.count, aircraft.count, aircraft.name);
    assert.deepEqual([row.eng1_n1_pct, row.eng2_n1_pct, row.eng3_n1_pct, row.eng4_n1_pct], aircraft.csv, aircraft.name);
  }
});

test('a changed aircraft file retires the previous readings and obtains unchanged values again', { timeout: 5000 }, async (t) => {
  const fake = await startFakeWebApi();
  t.after(fake.close);
  const { buildEnginesBroadcastData, buildVreEnrichedFrame } = require('../../core/runtime/simbridge-core-utils');
  const { buildRow } = require('../../flight-recording/csv/schema-field-map');
  const initial = await fake.provider.nextFrame();
  assert.deepEqual([initial.engines.eng1, initial.engines.eng2], [21.3, 22]);

  const glider = 'Aircraft/Laminar Research/Schleicher ASK 21/ASK21.acf';
  Object.assign(fake.telemetryValues, {
    'sim/aircraft/view/acf_descrip': Buffer.from('Schleicher ASK 21 - may 2015').toString('base64'),
    'sim/aircraft/view/acf_ICAO': Buffer.from('ASK2').toString('base64'),
    'sim/aircraft/engine/acf_num_engines': 0,
    'sim/flightmodel2/engines/N1_percent': Array(16).fill(0),
    'sim/flightmodel/engine/ENGN_running': Array(16).fill(0),
    'sim/aircraft/parts/acf_gear_type': [2, 2, 2, 0, 0, 0, 0, 0, 0, 0],
    'sim/aircraft/parts/acf_gear_xnodef': Array(10).fill(0),
    'sim/aircraft/parts/acf_gear_znodef': [-0.16, -2.39, 4.31, 0, 0, 0, 0, 0, 0, 0],
    'sim/flightmodel/weight/m_fuel_total': 0,
  });
  // Deliver just the changed file before X-Plane has sent the new instruments.
  await fake.updateTelemetry({ 'sim/aircraft/view/acf_relative_path': Buffer.from(glider).toString('base64') });
  const first = await fake.provider.nextFrame();
  assert.equal(first.simconnect.aircraftLoadedName, glider);
  assert.deepEqual([first.flaps, first.flapsIndex, first.flapsAngleDeg], [null, null, null]);
  assert.equal(buildEnginesBroadcastData(first, { profile: profiles.getActiveProfile() }), null);
  const row = buildRow(buildVreEnrichedFrame({ frame: first, fdm: first.fdm, headingData: {} }));
  assert.deepEqual([row.eng1_n1_pct, row.eng2_n1_pct], ['', '']);
  assert.equal(first.simconnect.inFlightContext, false);

  // No more simulator changes. The new subscription must recover even the same parked position.
  let fresh = first;
  while (fresh.paused === null) {
    await once(fake.provider._ws, 'message', { signal: AbortSignal.timeout(2000) });
    fresh = await fake.provider.nextFrame();
  }
  assert.equal(fresh.simconnect.aircraftLoadedName, 'Schleicher ASK 21 - may 2015');
  assert.equal(fresh.engines.count, 0);
  assert.equal(fresh.lat, initial.lat);
  assert.equal(fresh.simconnect.inFlightContext, true);

  const bank = 'sim/flightmodel/position/true_phi';
  const { normalizePitchBankDegrees } = require('../../core/runtime/simbridge-core-utils');
  await fake.updateTelemetry({
    'sim/flightmodel/failures/onground_any': 0, 'sim/flightmodel/position/elevation': 1100,
    'sim/cockpit2/gauges/indicators/altitude_ft_pilot': 3610,
    'sim/cockpit2/gauges/indicators/radio_altimeter_height_ft_pilot': 3150,
    'sim/cockpit2/gauges/indicators/airspeed_kts_pilot': 85, 'sim/flightmodel/position/groundspeed': 44,
    'sim/flightmodel/position/true_theta': 2, [bank]: 89,
  });
  const rows = [];
  for (const [index, angle] of [89, 91].entries()) {
    await fake.updateTelemetry({ [bank]: angle, 'sim/flightmodel/position/latitude': 47.45 - index * 0.00004 });
    const frame = await fake.provider.nextFrame();
    const recorded = buildRow(buildVreEnrichedFrame({
      frame, fdm: frame.fdm, headingData: {}, ...normalizePitchBankDegrees(frame),
      nowEpochMs: Date.UTC(2026, 10, 22, 12) + index * 100, elapsedMs: index * 100,
    }));
    assert.equal(frame.attitudeDebug.bankDegPrimary, angle);
    assert.equal(recorded.bank_deg, angle.toFixed(1));
    rows.push(recorded);
  }
  const replay = require('../../events/timeline-generator')._generateTimelineFromRows('glider-roll.csv', rows);
  assert.equal(replay.success, true, replay.error);
  assert.deepEqual(replay.timeline.track.map(point => point.rollDeg), [89, 91]);
});

test('a rejected subscription renewal reconnects and restores the new aircraft', { timeout: 8000 }, async (t) => {
  const sourceUpdates: Record<string, any>[] = [];
  const fake = await startFakeWebApi({ rejectRenewal: true, onBroadcast: message => sourceUpdates.push(message) });
  t.after(fake.close);
  const closed = once(fake.provider._ws, 'close');
  const file = 'Aircraft/Laminar Research/Cirrus Vision SF50/CirrusSF50.acf';
  await fake.updateTelemetry({
    'sim/aircraft/view/acf_relative_path': Buffer.from(file).toString('base64'),
    'sim/aircraft/view/acf_descrip': Buffer.from('Cirrus personal jet').toString('base64'),
    'sim/aircraft/engine/acf_num_engines': 1, 'sim/flightmodel2/engines/N1_percent': [52, 0, 0, 0],
  });
  await closed;
  assert.equal(fake.provider.isConnected(), false);
  await new Promise<void>(resolve => {
    const off = eventBus.on('simconnect:aircraftChanged', event => { if (event.xplane?.acfPath === file) resolve(); });
    t.after(off);
  });
  const frame = await fake.provider.nextFrame();
  assert.equal(frame.simconnect.inFlightContext, true);
  assert.deepEqual([frame.engines.count, frame.engines.eng1, frame.engines.eng2], [1, 52, null]);
  assert.deepEqual(sourceUpdates.map(message => message.primary.connected), [true, false, true],
    'a dashboard opened before the simulator sees each connection transition');
  for (const message of sourceUpdates) {
    assert.equal(message.type, 'dataSources');
    assert.equal(message.primary.name, 'X-Plane Web API');
    assert.deepEqual(message.sources, [message.primary, ...message.secondary]);
  }
});

test('X-Plane reports engine operation independently of fan speed and the four display slots', async (t) => {
  const fake = await startFakeWebApi({ partialFirstUpdate: true });
  t.after(fake.close);
  const running = async () => (await fake.provider.nextFrame()).fdm.anyEngineRunning;
  assert.equal(await running(), null, 'no engine state has arrived');
  await fake.updateTelemetry({
    'sim/aircraft/engine/acf_num_engines': 2,
    'sim/flightmodel2/engines/N1_percent': [12, 0, 0, 0],
    'sim/flightmodel/engine/ENGN_running': [0, 0, 0, 0],
  });
  assert.equal(await running(), false, 'a coasting 737 fan after fuel cutoff is still a valid N1 reading');
  await fake.updateTelemetry({ 'sim/flightmodel/engine/ENGN_running': [0] });
  assert.equal(await running(), null, 'one stopped engine cannot confirm a twin-engine shutdown');
  await fake.updateTelemetry({ 'sim/flightmodel/engine/ENGN_running': [0, 1, 0, 0] });
  assert.equal(await running(), true, 'one operating engine is enough');
  // The installed ALIA has five motors. A display limit must not hide an operating motor.
  await fake.updateTelemetry({
    'sim/aircraft/view/acf_relative_path': Buffer.from('Aircraft/Laminar Research/BETA Technologies Alia-250/ALIA-250.acf').toString('base64'),
    'sim/aircraft/view/acf_descrip': Buffer.from('State of the art eVTOL aircraft!').toString('base64'),
    'sim/aircraft/engine/acf_num_engines': 5,
    'sim/flightmodel2/engines/N1_percent': [0, 0, 0, 0],
    'sim/flightmodel/engine/ENGN_running': [0, 0, 0, 0, 1],
  });
  assert.equal(await running(), true);
});

test('IPv6 loopback resolves datarefs, subscribes and confirms a control write', async () => {
  for (const host of ['::1', '[::1]']) {
    const fake = await startFakeWebApi({ host });
    try {
      const voice = desktopVoiceConnection(fake);
      assert.equal((await voice.send('set heading two seven zero')).confirmedValue, 270);
    } finally {
      await fake.close();
    }
  }
});

test('commands are activated through POST /command/{id}/activate with a zero duration press', async () => {
  const fake = await startFakeWebApi();
  try {
    const result = await fake.execute({ type: 'command', name: 'sim/autopilot/approach' });
    assert.equal(result.ok, true, result.error);
    assert.equal(result.code, 'sent_unconfirmed');
    assert.equal(result.transportAcknowledged, true);
    assert.equal(result.confirmed, null);
    assert.equal(result.commandId, 101);
    const activate = fake.requests.find((entry) => entry.method === 'POST');
    assert.ok(activate);
    assert.equal(activate!.url, '/api/v3/command/101/activate');
    assert.deepEqual(activate!.body, { duration: 0 });

    // The id is cached for the session, so a second press skips the lookup.
    const lookups = fake.requests.filter((entry) => entry.url.startsWith('/api/v3/commands?')).length;
    await fake.execute({ type: 'command', name: 'sim/autopilot/approach' });
    assert.equal(fake.requests.filter((entry) => entry.url.startsWith('/api/v3/commands?')).length, lookups);

    // A held command passes its bounded duration.
    const held = await fake.execute({ type: 'command', name: 'laminar/B738/autopilot/cmd_a_press', parameters: [25] });
    assert.equal(held.duration, 10, 'durations are capped at the Web API maximum');
  } finally {
    await fake.close();
  }
});

test('dataref writes PATCH the typed value and confirm it with a read-back', async () => {
  const fake = await startFakeWebApi();
  try {
    const heading = await fake.execute({
      type: 'dataref', name: 'sim/cockpit2/autopilot/heading_dial_deg_mag_pilot', valueType: 'float', value: 250,
    });
    assert.equal(heading.ok, true, heading.error);
    assert.equal(heading.confirmed, true);
    assert.equal(heading.observedValue, 250);
    const patch = fake.requests.find((entry) => entry.method === 'PATCH');
    assert.equal(patch!.url, '/api/v3/datarefs/201/value');
    assert.deepEqual(patch!.body, { data: 250 });

    const brake = await fake.execute({
      type: 'dataref', name: 'sim/flightmodel/controls/parkbrake', valueType: 'float', value: true,
    });
    assert.equal(brake.value, 1, 'booleans become 1/0 for numeric datarefs');
    assert.equal(brake.confirmed, true);

    const rounded = await fake.execute({
      type: 'dataref', name: 'sim/flightmodel/controls/parkbrake', valueType: 'int', value: 0.6,
    });
    assert.equal(rounded.value, 1, 'int datarefs are rounded');

    const text = await fake.execute({
      type: 'dataref', name: 'sim/aircraft/view/acf_tailnum', valueType: 'data', value: 'N738FF',
    });
    assert.equal(text.value, Buffer.from('N738FF', 'utf8').toString('base64'), 'string datarefs are base64 encoded');
    assert.equal(text.confirmed, true);

    const whole = await fake.execute({
      type: 'dataref', name: 'sim/cockpit2/switches/generic_lights_switch', valueType: 'int_array', value: [1],
    });
    assert.equal(whole.ok, true, whole.error);
    assert.deepEqual(whole.value, [1], 'a whole-array write keeps its array shape even with one element');
    assert.deepEqual(fake.datarefValues[204], [1]);
    fake.datarefValues[204] = [0, 0, 0, 0];

    const element = await fake.execute({
      type: 'dataref', name: 'sim/cockpit2/switches/generic_lights_switch', valueType: 'int_array', value: 1, parameters: [2],
    });
    assert.equal(element.ok, true, element.error);
    assert.equal(element.index, 2);
    assert.deepEqual(fake.datarefValues[204], [0, 0, 1, 0]);
    assert.equal(element.confirmed, true);
    const indexed = fake.requests.find((entry) => entry.method === 'PATCH' && entry.url.includes('204/value?index=2'));
    assert.equal(indexed!.url, '/api/v3/datarefs/204/value?index=2');

    const invalid = await fake.execute({
      type: 'dataref', name: 'sim/flightmodel/controls/parkbrake', valueType: 'float', value: 'full',
    });
    assert.equal(invalid.ok, false);
    assert.equal(invalid.code, 'invalid_value');
  } finally {
    await fake.close();
  }
});

test('a cached id that X-Plane no longer knows is dropped and resolved again once', async () => {
  const fake = await startFakeWebApi();
  try {
    const first = await fake.execute({ type: 'command', name: 'sim/autopilot/approach' });
    assert.equal(first.commandId, 101);
    // The aircraft's plugin reloads and registers the command under a new id.
    fake.commands['sim/autopilot/approach'] = 111;
    const second = await fake.execute({ type: 'command', name: 'sim/autopilot/approach' });
    assert.equal(second.ok, true, second.error);
    assert.equal(second.commandId, 111, 'the stale id is replaced after the 404');
    const posts = fake.requests.filter((entry) => entry.method === 'POST').map((entry) => entry.url);
    assert.deepEqual(posts.slice(-2), ['/api/v3/command/101/activate', '/api/v3/command/111/activate']);

    const firstBrake = await fake.execute({
      type: 'dataref', name: 'sim/flightmodel/controls/parkbrake', valueType: 'float', value: 1,
    });
    assert.equal(firstBrake.datarefId, 202);
    fake.datarefs['sim/flightmodel/controls/parkbrake'] = 212;
    const brake = await fake.execute({
      type: 'dataref', name: 'sim/flightmodel/controls/parkbrake', valueType: 'float', value: 0,
    });
    assert.equal(brake.ok, true, brake.error);
    assert.equal(brake.datarefId, 212);
    assert.equal(brake.confirmed, true);

    // A name that vanished for good stays unmapped after the one retry.
    delete fake.commands['sim/autopilot/approach'];
    const gone = await fake.execute({ type: 'command', name: 'sim/autopilot/approach' });
    assert.equal(gone.ok, false);
    assert.equal(gone.code, 'unmapped_control');

    // An aircraft change drops every cached id.
    assert.ok(fake.provider.datarefIds.size > 0);
    fake.provider._maybeEmitAircraftChanged({ acfPath: 'Aircraft/Test/b738.acf', acfFileName: 'b738.acf', id: null, displayName: 'Test' });
    assert.equal(fake.provider.commandIds.size, 0);
    assert.equal(fake.provider.datarefIds.size, 0);
  } finally {
    await fake.close();
  }
});

test('unknown names, unsupported types and a disconnected simulator fail closed', async () => {
  const fake = await startFakeWebApi();
  try {
    const missing = await fake.execute({ type: 'command', name: 'vendor/not/registered' });
    assert.equal(missing.ok, false);
    assert.equal(missing.code, 'unmapped_control');
    const missingRef = await fake.execute({ type: 'dataref', name: 'vendor/not/registered', valueType: 'float', value: 1 });
    assert.equal(missingRef.code, 'unmapped_control');
    assert.equal(fake.requests.filter((entry) => entry.method === 'PATCH' || entry.method === 'POST').length, 0);

    const unsupported = await fake.execute({ type: 'key-event', name: 'GEAR_DOWN' });
    assert.equal(unsupported.code, 'unsupported_action_type');
    fake.commands['sim/none/none'] = 0;
    assert.equal((await fake.execute({ type: 'command', name: 'sim/none/none' })).code, 'unmapped_control');
    assert.equal((await fake.provider.executeAircraftControlAction({ type: 'command', name: 'sim/autopilot/approach' })).code, 'profile_token_required');
    assert.equal((await fake.execute({ type: 'dataref', name: 'sim/flightmodel/controls/parkbrake', valueType: 'float', value: null })).code, 'invalid_value');

    fake.provider._resetConnectionState();
    const disconnected = await fake.execute({ type: 'command', name: 'sim/autopilot/approach' });
    assert.equal(disconnected.ok, false);
    assert.equal(disconnected.code, 'provider_disconnected');
    assert.equal(fake.provider.commandIds.size, 0, 'session-scoped ids are dropped with the connection');
  } finally {
    await fake.close();
  }
});

test('command activation is refused on a v1-only Web API while dataref writes still work', async () => {
  const fake = await startFakeWebApi({ versions: ['v1'] });
  try {
    assert.deepEqual(fake.provider.getAircraftControlCapabilities().actionTypes, ['dataref']);
    const voice = desktopVoiceConnection(fake);
    assert.equal(voice.interpret('gear up').ok, false);
    assert.equal(voice.interpret('engage heading select').ok, false);
    const command = await fake.execute({ type: 'command', name: 'sim/autopilot/approach' });
    assert.equal(command.ok, false);
    assert.equal(command.code, 'provider_unsupported');
    const dataref = await fake.execute({
      type: 'dataref', name: 'sim/cockpit2/autopilot/heading_dial_deg_mag_pilot', valueType: 'float', value: 180,
    });
    assert.equal(dataref.ok, true, dataref.error);
    assert.ok(fake.requests.some((entry) => entry.url === '/api/v1/datarefs/201/value' && entry.method === 'PATCH'));
  } finally {
    await fake.close();
  }
});

function desktopVoiceConnection(fake: FakeServer) {
  const { interpretAircraftVoiceCommand } = require(path.resolve('frontend/src/voice/command-interpreter.js'));
  const { buildAircraftControlCapabilities } = require('../../aircraft/control/aircraft-control-service');
  const { handleClientMessage } = require('../../core/messages/client-message-handler');
  const capabilities = buildAircraftControlCapabilities(profiles.getActiveProfile(), {
    capabilities: fake.provider.getAircraftControlCapabilities(),
  });
  const catalogue = capabilities.aircraftCommands;
  const messages: any[] = [];
  const ws = { __ffPrivilegedClient: true, readyState: 1, send: (raw: string) => messages.push(JSON.parse(raw)) };
  const state = { simconnectConnected: true, inMenu: false, lifecycleState: 'running' };
  async function dispatch(message) {
    await handleClientMessage(ws, message, { provider: fake.provider, getSimState: () => state, Debug: { log() {} } });
    return messages.shift();
  }
  return {
    ws, state, catalogue, capabilities, dispatch,
    interpret: (text: string) => interpretAircraftVoiceCommand(text, catalogue),
    async send(text: string) {
      const match = interpretAircraftVoiceCommand(text, catalogue);
      assert.equal(match.ok, true, text);
      return dispatch({
        type: 'executeAircraftCommand', requestId: 'voice-1', commandId: match.commandId, input: match.input,
        profileKey: catalogue.profileKey, profileRevision: catalogue.profileRevision,
      });
    },
  };
}

async function loadTestAircraft(fake: FakeServer, acfPath: string, icao: string) {
  await fake.updateTelemetry({
    ...fake.telemetryValues,
    'sim/aircraft/view/acf_relative_path': Buffer.from(acfPath).toString('base64'),
    'sim/aircraft/view/acf_descrip': Buffer.from(acfPath.split(/[\\/]/).at(-2)!).toString('base64'),
    'sim/aircraft/view/acf_ICAO': Buffer.from(icao).toString('base64'),
  });
  return desktopVoiceConnection(fake);
}

function checkSpokenExamples(voice: ReturnType<typeof desktopVoiceConnection>) {
  const { firstVoiceCommandExample } = require(path.resolve('frontend/src/voice/setup/command-examples.js'));
  for (const command of voice.catalogue.commands) {
    const phrase = firstVoiceCommandExample([command])?.phrase;
    if (/^baro\.(captain|firstOfficer)\.exitStd$/.test(command.id)) {
      assert.equal(phrase, undefined, 'the return from STD is a manual panel action');
      continue;
    }
    assert.equal(voice.interpret(phrase).commandId, command.id, phrase);
  }
}

// A parked ToLiss neo with both engines running. Names, values and command
// effects follow the V1.3.3 Web API observations in docs/TOLISS-PROFILE-VALIDATION.md.
function tolissNeo() {
  const datarefs: Record<string, number> = {
    'AirbusFBW/AP1Engage': 301, 'AirbusFBW/AP2Engage': 302, 'AirbusFBW/FD1Engage': 303, 'AirbusFBW/FD2Engage': 304,
    'AirbusFBW/ParkBrake': 305, 'AirbusFBW/HDGdashed': 306, 'sim/cockpit2/autopilot/heading_dial_deg_mag_pilot': 307,
    'AirbusFBW/NDrangeCapt': 308, 'AirbusFBW/NDmodeCapt': 309, 'AirbusFBW/HDGTRKmode': 310,
    'AirbusFBW/AutoBrkLo': 311, 'AirbusFBW/AutoBrkMed': 312, 'AirbusFBW/AutoBrkMax': 313,
  };
  const commands: Record<string, number> = Object.fromEntries([
    'toliss_airbus/ap1_push', 'toliss_airbus/ap2_push', 'toliss_airbus/fd1_push', 'toliss_airbus/fd2_push',
    'toliss_airbus/park_brake_toggle', 'toliss_airbus/ap_disc_left_stick', 'toliss_airbus/spd_push',
    'sim/autopilot/heading_up', 'sim/autopilot/heading_down', 'sim/annunciator/clear_master_accept',
    'sim/annunciator/clear_master_warning', 'AirbusFBW/AbrkLo', 'AirbusFBW/AbrkMed', 'AirbusFBW/AbrkMax',
    'AirbusFBW/ATHRbutton',
  ].map((name, i) => [name, 401 + i]));
  const values: Record<number, unknown> = {};
  const get = (name: string) => Number(values[datarefs[name]]);
  const set = (name: string, value: number) => { values[datarefs[name]] = value; };
  const toggle = (name: string) => set(name, get(name) ? 0 : 1);
  for (const [name, value] of Object.entries({
    'AirbusFBW/AP1Engage': 0, 'AirbusFBW/AP2Engage': 0, 'AirbusFBW/FD1Engage': 1, 'AirbusFBW/FD2Engage': 1,
    'AirbusFBW/ParkBrake': 1, 'AirbusFBW/HDGdashed': 1, 'sim/cockpit2/autopilot/heading_dial_deg_mag_pilot': 360,
    'AirbusFBW/NDrangeCapt': 1, 'AirbusFBW/NDmodeCapt': 2, 'AirbusFBW/HDGTRKmode': 0,
    'AirbusFBW/AutoBrkLo': 0, 'AirbusFBW/AutoBrkMed': 0, 'AirbusFBW/AutoBrkMax': 0,
  })) set(name, value);
  const ignored = new Set<string>();
  const onActivate = (name: string) => {
    if (ignored.has(name)) return;
    const pushes: Record<string, string> = {
      'toliss_airbus/ap1_push': 'AirbusFBW/AP1Engage', 'toliss_airbus/ap2_push': 'AirbusFBW/AP2Engage',
      'toliss_airbus/fd1_push': 'AirbusFBW/FD1Engage', 'toliss_airbus/fd2_push': 'AirbusFBW/FD2Engage',
      'toliss_airbus/park_brake_toggle': 'AirbusFBW/ParkBrake',
      'AirbusFBW/AbrkLo': 'AirbusFBW/AutoBrkLo', 'AirbusFBW/AbrkMed': 'AirbusFBW/AutoBrkMed', 'AirbusFBW/AbrkMax': 'AirbusFBW/AutoBrkMax',
    };
    if (pushes[name]) toggle(pushes[name]);
    if (name === 'toliss_airbus/ap_disc_left_stick') { set('AirbusFBW/AP1Engage', 0); set('AirbusFBW/AP2Engage', 0); }
    if (name === 'sim/autopilot/heading_up' || name === 'sim/autopilot/heading_down') {
      // The first turn of a dashed window only shows the selected heading.
      if (get('AirbusFBW/HDGdashed')) { set('AirbusFBW/HDGdashed', 0); return; }
      const heading = get('sim/cockpit2/autopilot/heading_dial_deg_mag_pilot');
      const next = name.endsWith('_up') ? heading % 360 + 1 : (heading + 358) % 360 + 1;
      set('sim/cockpit2/autopilot/heading_dial_deg_mag_pilot', next);
    }
  };
  return { datarefs, commands, datarefValues: values, onActivate, ignored, get };
}

const posts = (fake: FakeServer) => fake.requests.filter(entry => entry.method === 'POST' || entry.method === 'PATCH');
const activated = (fake: FakeServer, name: string) => posts(fake)
  .filter(entry => entry.url === `/api/v3/command/${fake.commands[name]}/activate`).length;

test('ToLiss neo voice confirms each cockpit control through the aircraft readback and never presses twice', async (t) => {
  const aircraft = tolissNeo();
  const fake = await startFakeWebApi(aircraft);
  t.after(fake.close);
  const voice = await loadTestAircraft(fake, 'Aircraft/Heavy Metal/ToLissA320_V1p3/a320.acf', 'A20N');
  assert.equal(voice.catalogue.profileKey, 'bundled/xplane/toliss-a320-family');
  assert.equal(voice.catalogue.configurationId, 'toliss-a320-family');
  assert.equal(voice.capabilities.aircraftIntegration.family, 'A320 family');
  assert.deepEqual(fake.provider.getAircraftControlCapabilities().integrationTransports, ['xplane-command', 'xplane-dataref']);
  checkSpokenExamples(voice);
  assert.equal(voice.interpret('press E C AM clear').commandId, 'warnings.ecamClear.press');

  // A/THR is a single FCU press. The parked aircraft need not change mode.
  assert.equal(voice.interpret('press autothrust').commandId, 'flightGuidance.autothrust.toggle');
  assert.equal(voice.interpret('autothrust on').ok, false);
  assert.equal(voice.interpret('autothrust off').ok, false);
  const thrustPress = await voice.send('press autothrust');
  assert.equal(thrustPress.ok, true, thrustPress.error);
  assert.equal(thrustPress.transportAcknowledged, true);
  assert.equal(thrustPress.confirmed, undefined, 'a press does not confirm a thrust mode');
  assert.equal(activated(fake, 'AirbusFBW/ATHRbutton'), 1);

  const engaged = await voice.send('autopilot one on');
  assert.equal(engaged.ok, true, engaged.error);
  assert.equal(aircraft.get('AirbusFBW/AP1Engage'), 1);
  assert.equal(activated(fake, 'toliss_airbus/ap1_push'), 1);
  // Each pushbutton toggles, so a mode that is already on must not be pushed.
  const already = await voice.send('captain flight director on');
  assert.equal(already.ok, true, already.error);
  assert.equal(activated(fake, 'toliss_airbus/fd1_push'), 0, 'an engaged flight director is not pushed');
  assert.equal(aircraft.get('AirbusFBW/FD1Engage'), 1);

  assert.equal((await voice.send('first officer flight director off')).ok, true);
  assert.equal(aircraft.get('AirbusFBW/FD2Engage'), 0);
  assert.equal((await voice.send('parking brake off')).ok, true);
  assert.equal(aircraft.get('AirbusFBW/ParkBrake'), 0);

  // From a dashed window at north: one push to show it, then 90 steps down in paced batches.
  const heading = await voice.send('set heading two seven zero');
  assert.equal(heading.ok, true, heading.error);
  assert.equal(aircraft.get('sim/cockpit2/autopilot/heading_dial_deg_mag_pilot'), 270);
  assert.equal(activated(fake, 'sim/autopilot/heading_up'), 1);
  assert.equal(activated(fake, 'sim/autopilot/heading_down'), 90);
  // Crossing north picks the short way and confirms either wrap value, after the knob's 300 ms cooldown.
  await new Promise(resolve => setTimeout(resolve, 350));
  assert.equal((await voice.send('set heading zero one zero')).ok, true);
  assert.equal(aircraft.get('sim/cockpit2/autopilot/heading_dial_deg_mag_pilot'), 10);
  assert.equal(activated(fake, 'sim/autopilot/heading_up'), 1 + 100);

  assert.equal((await voice.send('captain range forty')).ok, true);
  assert.equal(aircraft.get('AirbusFBW/NDrangeCapt'), 2);
  assert.deepEqual(fake.requests.find(entry => entry.method === 'PATCH'), {
    method: 'PATCH', url: `/api/v3/datarefs/${aircraft.datarefs['AirbusFBW/NDrangeCapt']}/value`, body: { data: 2 },
  });
  assert.equal((await voice.send('captain nd mode arc')).ok, true);
  assert.equal(aircraft.get('AirbusFBW/NDmodeCapt'), 3);

  // OFF presses only the armed mode; each released step settles past the shared 300 ms autobrake cooldown.
  for (const armed of ['Lo', 'Med']) {
    aircraft.datarefValues[aircraft.datarefs[`AirbusFBW/AutoBrk${armed}`]] = 1;
    await new Promise(resolve => setTimeout(resolve, 350));
    const released = await voice.send('autobrake off');
    assert.equal(released.ok, true, `${armed}: ${released.error}`);
    assert.equal(aircraft.get(`AirbusFBW/AutoBrk${armed}`), 0, armed);
  }
  assert.deepEqual(['Lo', 'Med', 'Max'].map(mode => activated(fake, `AirbusFBW/Abrk${mode}`)), [1, 1, 0]);

  // In TRK-FPA the heading knob is refused before anything is pressed.
  aircraft.datarefValues[aircraft.datarefs['AirbusFBW/HDGTRKmode']] = 1;
  const pressed = posts(fake).length;
  const tracking = await voice.send('set heading one eight zero');
  assert.equal(tracking.ok, false);
  assert.equal(tracking.code, 'aircraft_integration_precondition_failed');
  assert.equal(posts(fake).length, pressed);
  aircraft.datarefValues[aircraft.datarefs['AirbusFBW/HDGTRKmode']] = 0;

  for (const [phrase, name] of [['press ECAM clear', 'sim/annunciator/clear_master_accept'],
    ['press the master warning', 'sim/annunciator/clear_master_warning'], ['set speed mode managed', 'toliss_airbus/spd_push'],
    ['autopilot off', 'toliss_airbus/ap_disc_left_stick']]) {
    const result = await voice.send(phrase);
    assert.equal(result.ok, true, `${phrase}: ${result.error}`);
    assert.equal(activated(fake, name), 1, phrase);
  }
  assert.equal(aircraft.get('AirbusFBW/AP1Engage'), 0);

  // The aircraft ignores a press: one attempt, then a readback failure, never a second press.
  aircraft.ignored.add('toliss_airbus/fd1_push');
  const ignored = await voice.send('captain flight director off');
  assert.equal(ignored.ok, false);
  assert.equal(ignored.code, 'aircraft_integration_readback_timeout');
  assert.equal(activated(fake, 'toliss_airbus/fd1_push'), 1);
  assert.equal(aircraft.get('AirbusFBW/FD1Engage'), 1);

  // The plugin stopped registering a button: nothing is sent and nothing is claimed.
  delete fake.commands['toliss_airbus/ap2_push'];
  const before = posts(fake).length;
  const missing = await voice.send('autopilot two on');
  assert.equal(missing.ok, false);
  assert.notEqual(missing.executionStarted, true);
  assert.equal(posts(fake).length, before);
  for (const phrase of ['flight director on', 'set heading three six one', 'do not press autopilot one',
    'press the master warning button to climb']) {
    assert.equal(voice.interpret(phrase).ok, false, phrase);
  }
});

test('ToLiss family requires the model path and ICAO to agree before offering shared commands', async (t) => {
  // Reuse the recorded neo interface to exercise identity and dispatch only.
  // The other variants still need independent cockpit checks.
  const fake = await startFakeWebApi(tolissNeo());
  t.after(fake.close);
  for (const [acf, code] of [
    ['Aircraft/ToLissA319/a319.acf', 'A319'],
    ['Aircraft/Heavy Metal/ToLiss A319_V1p9/a319_StdDef.acf', 'A319'],
    ['Aircraft/ToLissA320_V1p3p3/a320.acf', 'A320'],
    ['Aircraft/ToLiss A320neo/a320_StdDef.acf', 'A20N'],
    ['Aircraft/ToLissA321_V1p7/a321.acf', 'A321'],
    ['Aircraft/ToLissA321_V1p7/a321.acf', 'A21N'],
    ['Aircraft\\ToLiss A321 NEO\\a321_StdDef.acf', 'A21N'],
  ]) {
    const voice = await loadTestAircraft(fake, acf, code);
    assert.equal(voice.catalogue.profileKey, 'bundled/xplane/toliss-a320-family', acf);
    assert.equal(voice.interpret('captain flight director on').ok, true, code);
    assert.equal((await voice.send('captain flight director on')).ok, true, code);
  }
  assert.equal(activated(fake, 'toliss_airbus/fd1_push'), 0, 'an already engaged FD is never toggled');
});

test('ToLiss voice retires pending work when a shared aircraft file changes between neo and CEO', async (t) => {
  const aircraft = tolissNeo();
  const name = 'toliss_airbus/fd1_push';
  const fake = await startFakeWebApi(aircraft);
  t.after(fake.close);
  const file = 'Aircraft/ToLissA320_V1p3/a320_StdDef.acf';
  // A ToLiss file or identity the profile cannot confirm gets no commands; an unprofiled file gets the generic ones.
  for (const [acf, code, expected] of [[file, '', []], [file, 'A21N', []], ['Aircraft/Other/a320.acf', 'A20N', []],
    ['Aircraft/ToLissA319/a319.acf', 'A320', []], ['Aircraft/ToLissA321/a321.acf', 'A20N', []],
    ['Aircraft/ToLissA320/a321.acf', 'A321', genericXPlaneCommands], ['Aircraft/Other/a321.acf', 'A321', genericXPlaneCommands],
    ['Aircraft/ToLissA320_V1p3/a320_XP11.acf', 'A20N', genericXPlaneCommands]] as const) {
    const voice = await loadTestAircraft(fake, acf, code);
    assert.deepEqual(voice.catalogue.commands.map((command: { id: string }) => command.id).sort(), expected, `${acf} ${code}`);
  }
  const neo = await loadTestAircraft(fake, file, 'A20N');
  let finishLookup: () => void;
  const started = new Promise<void>(resolve => fake.intercept((_method, url, respond) => {
    if (url.searchParams.get('filter[name]') !== name) return false;
    finishLookup = () => respond(200, { data: [{ id: aircraft.commands[name], name }] });
    resolve();
    return true;
  }));
  const sending = neo.send('captain flight director off');
  await started;
  await fake.updateTelemetry({ 'sim/aircraft/view/acf_ICAO': Buffer.from('A320').toString('base64') });
  const ceo = desktopVoiceConnection(fake);
  assert.equal(ceo.interpret('captain flight director off').ok, true);
  assert.notEqual(neo.catalogue.profileRevision, ceo.catalogue.profileRevision);
  await fake.updateTelemetry({ 'sim/aircraft/engine/acf_num_engines': null });
  assert.equal((await fake.provider.nextFrame()).engines.count, 2, 'the CEO retains its family telemetry fallback');
  const retired = await sending;
  assert.equal(retired.code, 'stale_profile');
  assert.notEqual(retired.executionStarted, true);
  finishLookup!();
  fake.intercept(() => false);
  assert.equal(activated(fake, name), 0, 'the obsolete lookup never pressed the button');
  assert.equal((await ceo.send('captain flight director off')).ok, true);
  assert.equal(aircraft.get('AirbusFBW/FD1Engage'), 0);
  const restored = await loadTestAircraft(fake, file, 'A20N');
  assert.notEqual(neo.catalogue.profileRevision, restored.catalogue.profileRevision);
  assert.equal((await neo.send('captain flight director off')).ok, false);
  assert.equal((await ceo.send('captain flight director on')).ok, false);
  assert.equal(activated(fake, name), 1, 'neither retired catalogue sent a command');
  await cooldown();
  assert.equal((await restored.send('captain flight director on')).ok, true);
  assert.equal(aircraft.get('AirbusFBW/FD1Engage'), 1);
  assert.equal(activated(fake, name), 2);
});

// A parked Zibo 737-800X. Names, values and command effects follow the Web API
// observations in docs/ZIBO-PROFILE-VALIDATION.md.
function ziboParked() {
  const datarefNames = [
    'laminar/B738/autopilot/cmd_a_status', 'laminar/B738/autopilot/cmd_b_status', 'laminar/B738/autopilot/mcp_hdg_dial',
    'laminar/B738/autopilot/show_ias', 'laminar/B738/autopilot/mcp_speed_dial_kts_mach',
    'laminar/B738/toggle_switch/seatbelt_sign_pos', 'laminar/B738/autobrake/autobrake_pos', 'laminar/B738/EFIS/capt/map_range',
    'laminar/B738/toggle_switch/wheel_light', 'laminar/B738/switch/land_lights_ret_left_pos',
    'laminar/B738/switch/land_lights_ret_right_pos', 'laminar/B738/switch/land_lights_left_pos',
    'laminar/B738/switch/land_lights_right_pos', 'laminar/B738/toggle_switch/rwy_light_left',
    'laminar/B738/toggle_switch/rwy_light_right', 'laminar/B738/flt_ctrls/flap_lever',
  ];
  const datarefs: Record<string, number> = Object.fromEntries(datarefNames.map((name, i) => [name, 801 + i]));
  const commands: Record<string, number> = Object.fromEntries([
    'laminar/B738/autopilot/cmd_a_press', 'laminar/B738/autopilot/capt_disco_press', 'laminar/B738/autopilot/heading_up',
    'laminar/B738/autopilot/heading_dn', 'sim/autopilot/airspeed_up', 'sim/autopilot/airspeed_down',
    'laminar/B738/toggle_switch/seatbelt_sign_dn', 'laminar/B738/toggle_switch/seatbelt_sign_up',
    'laminar/B738/knob/autobrake_off', 'laminar/B738/knob/autobrake_rto', 'laminar/B738/switch/wheel_light_toggle',
    ...['left', 'right'].flatMap(side => [`laminar/B738/switch/land_lights_ret_${side}_on`,
      `laminar/B738/switch/land_lights_ret_${side}_off`, `laminar/B738/switch/land_lights_${side}_on`,
      `laminar/B738/switch/land_lights_${side}_off`, `laminar/B738/switch/rwy_light_${side}_on`]),
    'laminar/B738/push_button/gear_up', 'laminar/B738/push_button/gear_down',
  ].map((name, i) => [name, 901 + i]));
  const values: Record<number, unknown> = {};
  const get = (name: string) => Number(values[datarefs[name]]);
  const set = (name: string, value: number) => { values[datarefs[name]] = value; };
  for (const [name, value] of Object.entries({
    'laminar/B738/autopilot/cmd_a_status': 0, 'laminar/B738/autopilot/cmd_b_status': 0, 'laminar/B738/autopilot/mcp_hdg_dial': 0,
    'laminar/B738/autopilot/show_ias': 0, 'laminar/B738/autopilot/mcp_speed_dial_kts_mach': 210,
    'laminar/B738/toggle_switch/seatbelt_sign_pos': 0, 'laminar/B738/autobrake/autobrake_pos': 1,
    'laminar/B738/EFIS/capt/map_range': 2, 'laminar/B738/toggle_switch/wheel_light': 0,
    'laminar/B738/switch/land_lights_ret_left_pos': 0, 'laminar/B738/switch/land_lights_ret_right_pos': 0,
    'laminar/B738/switch/land_lights_left_pos': 0, 'laminar/B738/switch/land_lights_right_pos': 0,
    'laminar/B738/toggle_switch/rwy_light_left': 0, 'laminar/B738/toggle_switch/rwy_light_right': 0,
    'laminar/B738/flt_ctrls/flap_lever': 0,
  })) set(name, value);
  const ignored = new Set<string>();
  const onActivate = (name: string) => {
    if (ignored.has(name)) return;
    const heading = get('laminar/B738/autopilot/mcp_hdg_dial');
    const belts = get('laminar/B738/toggle_switch/seatbelt_sign_pos');
    const effects: Record<string, () => void> = {
      'laminar/B738/autopilot/cmd_a_press': () => set('laminar/B738/autopilot/cmd_a_status', get('laminar/B738/autopilot/cmd_a_status') ? 0 : 1),
      'laminar/B738/autopilot/capt_disco_press': () => {
        set('laminar/B738/autopilot/cmd_a_status', 0); set('laminar/B738/autopilot/cmd_b_status', 0);
      },
      'laminar/B738/autopilot/heading_up': () => set('laminar/B738/autopilot/mcp_hdg_dial', (heading + 1) % 360),
      'laminar/B738/autopilot/heading_dn': () => set('laminar/B738/autopilot/mcp_hdg_dial', (heading + 359) % 360),
      // The sign switch moves one position per press; down goes towards ON.
      'laminar/B738/toggle_switch/seatbelt_sign_dn': () => set('laminar/B738/toggle_switch/seatbelt_sign_pos', Math.min(2, belts + 1)),
      'laminar/B738/toggle_switch/seatbelt_sign_up': () => set('laminar/B738/toggle_switch/seatbelt_sign_pos', Math.max(0, belts - 1)),
      'laminar/B738/knob/autobrake_off': () => set('laminar/B738/autobrake/autobrake_pos', 1),
      'laminar/B738/knob/autobrake_rto': () => set('laminar/B738/autobrake/autobrake_pos', 0),
      'laminar/B738/switch/wheel_light_toggle': () => set('laminar/B738/toggle_switch/wheel_light', get('laminar/B738/toggle_switch/wheel_light') ? 0 : 1),
    };
    for (const side of ['left', 'right']) {
      effects[`laminar/B738/switch/land_lights_ret_${side}_on`] = () => set(`laminar/B738/switch/land_lights_ret_${side}_pos`, 2);
      effects[`laminar/B738/switch/land_lights_ret_${side}_off`] = () => set(`laminar/B738/switch/land_lights_ret_${side}_pos`, 0);
      effects[`laminar/B738/switch/land_lights_${side}_on`] = () => set(`laminar/B738/switch/land_lights_${side}_pos`, 1);
      effects[`laminar/B738/switch/land_lights_${side}_off`] = () => set(`laminar/B738/switch/land_lights_${side}_pos`, 0);
      effects[`laminar/B738/switch/rwy_light_${side}_on`] = () => set(`laminar/B738/toggle_switch/rwy_light_${side}`, 1);
    }
    effects[name]?.();
  };
  return { datarefs, commands, datarefValues: values, onActivate, ignored, get, set };
}

const cooldown = () => new Promise(resolve => setTimeout(resolve, 350));

test('Zibo voice confirms each cockpit control through the aircraft readback and never presses twice', async (t) => {
  const aircraft = ziboParked();
  const fake = await startFakeWebApi(aircraft);
  t.after(fake.close);
  const stock = desktopVoiceConnection(fake);
  const voice = await loadTestAircraft(fake, 'Aircraft/B737-800X/b738_4k.acf', 'B738');
  assert.equal(voice.catalogue.profileKey, 'bundled/xplane/zibo-737-800');
  assert.equal(voice.catalogue.configurationId, 'zibo-737-800');
  assert.deepEqual(fake.provider.getAircraftControlCapabilities().integrationTransports, ['xplane-command', 'xplane-dataref']);
  assert.equal((await stock.send('set heading two seven zero')).ok, false, 'a pending stock heading cannot write into Zibo');
  checkSpokenExamples(voice);

  // CMD A toggles, so an engaged autopilot is not pressed again.
  const engaged = await voice.send('autopilot one on');
  assert.equal(engaged.ok, true, engaged.error);
  assert.equal(aircraft.get('laminar/B738/autopilot/cmd_a_status'), 1);
  await cooldown();
  assert.equal((await voice.send('autopilot one on')).ok, true);
  assert.equal(activated(fake, 'laminar/B738/autopilot/cmd_a_press'), 1);

  // The MCP heading knob counts one degree per press and takes the short way round.
  const heading = await voice.send('set heading two seven zero');
  assert.equal(heading.ok, true, heading.error);
  assert.equal(aircraft.get('laminar/B738/autopilot/mcp_hdg_dial'), 270);
  assert.equal(activated(fake, 'laminar/B738/autopilot/heading_dn'), 90);
  assert.equal(activated(fake, 'laminar/B738/autopilot/heading_up'), 0);

  // A blank speed window, then a Mach window, is refused before anything is pressed.
  const pressed = posts(fake).length;
  for (const [show, speed, hint] of [[0, 210, /blank/], [1, 0.78, /Mach/]] as const) {
    aircraft.set('laminar/B738/autopilot/show_ias', show);
    aircraft.set('laminar/B738/autopilot/mcp_speed_dial_kts_mach', speed);
    const refused = await voice.send('set speed two hundred');
    assert.equal(refused.code, 'aircraft_integration_precondition_failed', String(hint));
    assert.match(String(refused.error), hint);
  }
  assert.equal(posts(fake).length, pressed);

  // The sign switch steps one position per press: OFF to ON is two presses.
  const belts = await voice.send('seat belts on');
  assert.equal(belts.ok, true, belts.error);
  assert.equal(aircraft.get('laminar/B738/toggle_switch/seatbelt_sign_pos'), 2);
  assert.equal(activated(fake, 'laminar/B738/toggle_switch/seatbelt_sign_dn'), 2);

  const rto = await voice.send('autobrake r t o');
  assert.equal(rto.ok, true, rto.error);
  assert.equal(aircraft.get('laminar/B738/autobrake/autobrake_pos'), 0);

  // EFIS range writes the selector position the aircraft reads back.
  assert.equal((await voice.send('captain range forty')).ok, true);
  assert.equal(aircraft.get('laminar/B738/EFIS/capt/map_range'), 3);
  assert.deepEqual(fake.requests.find(entry => entry.method === 'PATCH'), {
    method: 'PATCH', url: `/api/v3/datarefs/${aircraft.datarefs['laminar/B738/EFIS/capt/map_range']}/value`, body: { data: 3 },
  });

  // The wheel-well light uses its toggle; the readback makes a repeated ON a no-op.
  assert.equal((await voice.send('wheel well lights on')).ok, true);
  assert.equal(aircraft.get('laminar/B738/toggle_switch/wheel_light'), 1);
  await cooldown();
  assert.equal((await voice.send('wheel well lights on')).ok, true);
  assert.equal(activated(fake, 'laminar/B738/switch/wheel_light_toggle'), 1);

  // All four landing lights: extend and light the retractables, then the fixed lights.
  const landing = await voice.send('landing lights on');
  assert.equal(landing.ok, true, landing.error);
  assert.deepEqual(['ret_left', 'left', 'ret_right', 'right'].map(light => aircraft.get(`laminar/B738/switch/land_lights_${light}_pos`)),
    [2, 1, 2, 1]);
  const turnoffs = await voice.send('runway turnoff lights on');
  assert.equal(turnoffs.ok, true, turnoffs.error);
  assert.deepEqual(['left', 'right'].map(side => aircraft.get(`laminar/B738/toggle_switch/rwy_light_${side}`)), [1, 1]);

  const disconnect = await voice.send('autopilot off');
  assert.equal(disconnect.ok, true, disconnect.error);
  assert.equal(aircraft.get('laminar/B738/autopilot/cmd_a_status'), 0);

  // The aircraft ignores a press: one attempt, then a readback failure, never a second press.
  await cooldown();
  aircraft.ignored.add('laminar/B738/autopilot/cmd_a_press');
  const ignored = await voice.send('autopilot one on');
  assert.equal(ignored.ok, false);
  assert.equal(ignored.code, 'aircraft_integration_readback_timeout');
  assert.equal(activated(fake, 'laminar/B738/autopilot/cmd_a_press'), 2);

  // Gear stays a profile button and the flap lever a profile write with its own readback.
  assert.equal((await voice.send('gear up')).code, 'sent_unconfirmed');
  assert.equal(activated(fake, 'laminar/B738/push_button/gear_up'), 1);
  // Parked 4.05.33. The labels are lever detents, not degrees of wing deflection.
  const flapWords = ['up', 'one', 'two', 'five', 'ten', 'fifteen', 'twenty five', 'three zero', 'forty'];
  for (const index of [3, 2, 1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 7, 6, 5, 4, 3]) {
    const flaps = await voice.send('set flaps ' + flapWords[index]);
    assert.equal(flaps.confirmedValue, index / 8, flaps.error);
    assert.equal(aircraft.get('laminar/B738/flt_ctrls/flap_lever'), index / 8);
  }
  for (const phrase of ['set heading three six one', 'set captain course four hundred', 'do not press autopilot one',
    'flight director on', 'arm speedbrake']) {
    assert.equal(voice.interpret(phrase).ok, false, phrase);
  }
});

test('v1 hides the Zibo cockpit integration and keeps only its profile flap lever', async (t) => {
  const fake = await startFakeWebApi({ versions: ['v1'], datarefs: { 'laminar/B738/flt_ctrls/flap_lever': 701 } });
  t.after(fake.close);
  const neo = await loadTestAircraft(fake, 'Aircraft/ToLissA320/a320.acf', 'A20N');
  assert.equal(neo.catalogue.commands.length, 0);
  const zibo = await loadTestAircraft(fake, 'Aircraft/B737-800X/b738.acf', 'B738');
  assert.deepEqual(zibo.catalogue.commands.map((command: { id: string }) => command.id), ['surfaces.flaps.set']);
  for (const phrase of ['set heading two seven zero', 'engage heading select', 'autobrake off', 'wing lights on',
    'captain range forty', 'runway turnoff lights off']) assert.equal(zibo.interpret(phrase).ok, false, phrase);
  assert.equal((await zibo.send('set flaps five')).confirmedValue, 3 / 8);
  const stock = await loadTestAircraft(fake, stockIdentity.acfPath, 'B738');
  assert.notEqual(stock.catalogue.profileKey, zibo.catalogue.profileKey);
  const switched = fake.requests.length;
  assert.equal((await zibo.send('set flaps five')).ok, false);
  assert.equal(fake.requests.length, switched, 'a retired Zibo request cannot reach the stock 737');
});

test('a fresh subscription waits for both simulator mode values before enabling a voice write', async (t) => {
  const fake = await startFakeWebApi({ deferFlightState: true });
  t.after(fake.close);
  const voice = desktopVoiceConnection(fake);
  await fake.updateTelemetry({ 'sim/time/is_in_replay': 0 });
  const pending = await fake.provider.nextFrame();
  const whilePending = await voice.send('set heading two seven zero');
  assert.equal(fake.requests.filter(r => r.method === 'PATCH').length, 0, 'the pause value has not arrived');
  assert.equal(whilePending.code, 'sim_state_blocked');
  assert.equal(pending.simconnect.inFlightContext, false);
  assert.equal(pending.paused, null);
  await fake.updateTelemetry({ 'sim/time/paused': 1 });
  assert.equal((await voice.send('set heading two seven zero')).code, 'sim_state_blocked');
  await fake.updateTelemetry({ 'sim/time/paused': 0 });
  assert.equal((await voice.send('set heading two seven zero')).confirmedValue, 270);
  assert.equal(fake.requests.filter(r => r.method === 'PATCH').length, 1);
});

test('native replay with moving telemetry blocks automatic flight start and cockpit writes until live flight resumes', async (t) => {
  const fake = await startFakeWebApi();
  t.after(fake.close);
  const voice = desktopVoiceConnection(fake);
  await fake.updateTelemetry({ 'sim/time/is_in_replay': 1, 'sim/flightmodel/position/groundspeed': 104 });
  const playback = await fake.provider.nextFrame();
  assert.equal(playback.paused, false);
  assert.equal(playback.simconnect.inFlightContext, false);
  assert.equal((await voice.send('set heading two seven zero')).code, 'sim_state_blocked');
  assert.equal(fake.requests.filter(r => r.method === 'PATCH').length, 0);
  await fake.updateTelemetry({ 'sim/time/is_in_replay': 0 });
  assert.equal((await fake.provider.nextFrame()).simconnect.inFlightContext, true);
  assert.equal((await voice.send('set heading two seven zero')).confirmedValue, 270);
});

// A parked stock 737 with the engines off. Names, values and command effects
// follow the 12.4.4 observations and stock B738 scripts in docs/LAMINAR-737-PROFILE-VALIDATION.md.
function laminar737Parked() {
  const datarefNames = [
    'sim/cockpit2/autopilot/heading_dial_deg_mag_pilot', 'sim/cockpit2/autopilot/airspeed_dial_kts',
    'sim/cockpit2/autopilot/vnav_speed_window_open', 'sim/cockpit2/autopilot/airspeed_is_mach',
    'sim/cockpit2/autopilot/altitude_dial_ft', 'sim/cockpit2/autopilot/vvi_dial_fpm',
    'laminar/B738/autopilot/cmd_a_status', 'laminar/B738/autopilot/cmd_b_status', 'laminar/B738/autopilot/disconnect_pos',
    'laminar/B738/autopilot/hdg_sel_status', 'sim/cockpit2/switches/landing_lights_switch', 'sim/cockpit2/switches/generic_lights_switch',
    'laminar/B738/toggle_switch/position_light_pos', 'laminar/B738/toggle_switch/taxi_light_brightness_pos',
    'laminar/B738/toggle_switch/seatbelt_sign_pos', 'sim/cockpit2/switches/auto_brake_level', 'sim/cockpit2/EFIS/map_range',
    'sim/cockpit2/controls/park_brake_valve', 'sim/flightmodel/controls/parkbrake',
  ];
  const datarefs: Record<string, number> = Object.fromEntries(datarefNames.map((name, i) => [name, 1201 + i]));
  const commands: Record<string, number> = Object.fromEntries([
    'laminar/B738/autopilot/cmd_a_press', 'laminar/B738/autopilot/disconnect_toggle', 'laminar/B738/autopilot/hdg_sel_press',
    'laminar/B738/toggle_switch/position_light_up', 'laminar/B738/toggle_switch/position_light_down',
    'laminar/B738/toggle_switch/taxi_light_brightness_pos_dn', 'laminar/B738/toggle_switch/taxi_light_brightness_pos_up',
    'laminar/B738/toggle_switch/seatbelt_sign_dn', 'laminar/B738/toggle_switch/seatbelt_sign_up',
    'sim/flight_controls/park_brake_valve_toggle', 'sim/flight_controls/landing_gear_up',
  ].map((name, i) => [name, 1301 + i]));
  const values: Record<number, unknown> = {};
  const get = (name: string) => values[datarefs[name]];
  const set = (name: string, value: unknown) => { values[datarefs[name]] = value; };
  for (const [name, value] of Object.entries({
    'sim/cockpit2/autopilot/heading_dial_deg_mag_pilot': 0, 'sim/cockpit2/autopilot/airspeed_dial_kts': 100,
    'sim/cockpit2/autopilot/vnav_speed_window_open': 1, 'sim/cockpit2/autopilot/airspeed_is_mach': 0,
    'sim/cockpit2/autopilot/altitude_dial_ft': 37000, 'sim/cockpit2/autopilot/vvi_dial_fpm': 0,
    'laminar/B738/autopilot/cmd_a_status': 0, 'laminar/B738/autopilot/cmd_b_status': 0, 'laminar/B738/autopilot/disconnect_pos': 0,
    'laminar/B738/autopilot/hdg_sel_status': 0, 'sim/cockpit2/switches/landing_lights_switch': [0, 0, 0, 0, 1, 1, 1, 1],
    'sim/cockpit2/switches/generic_lights_switch': [0, 0, 0, 0, 0, 0, 0, 0], 'laminar/B738/toggle_switch/position_light_pos': -1,
    'laminar/B738/toggle_switch/taxi_light_brightness_pos': 0, 'laminar/B738/toggle_switch/seatbelt_sign_pos': 0,
    'sim/cockpit2/switches/auto_brake_level': 1, 'sim/cockpit2/EFIS/map_range': 2,
    'sim/cockpit2/controls/park_brake_valve': 1, 'sim/flightmodel/controls/parkbrake': 1,
  })) set(name, value);
  const ignored = new Set<string>();
  const step = (name: string, delta: number, min: number, max: number) => set(name, Math.min(max, Math.max(min, Number(get(name)) + delta)));
  const onActivate = (name: string) => {
    if (ignored.has(name)) return;
    const effects: Record<string, () => void> = {
      // A lit CMD button ignores another press; the lowered disengage bar blocks engagement.
      'laminar/B738/autopilot/cmd_a_press': () => {
        if (!get('laminar/B738/autopilot/disconnect_pos')) set('laminar/B738/autopilot/cmd_a_status', 1);
      },
      'laminar/B738/autopilot/disconnect_toggle': () => {
        const lowering = !get('laminar/B738/autopilot/disconnect_pos');
        set('laminar/B738/autopilot/disconnect_pos', lowering ? 1 : 0);
        if (lowering) { set('laminar/B738/autopilot/cmd_a_status', 0); set('laminar/B738/autopilot/cmd_b_status', 0); }
      },
      'laminar/B738/autopilot/hdg_sel_press': () => set('laminar/B738/autopilot/hdg_sel_status', get('laminar/B738/autopilot/hdg_sel_status') ? 0 : 1),
      // POSITION: UP moves from STEADY (-1) through OFF towards STROBE & STEADY (1).
      'laminar/B738/toggle_switch/position_light_up': () => step('laminar/B738/toggle_switch/position_light_pos', 1, -1, 1),
      'laminar/B738/toggle_switch/position_light_down': () => step('laminar/B738/toggle_switch/position_light_pos', -1, -1, 1),
      // Taxi light: DOWN brightens it from OFF through DIM to BRIGHT.
      'laminar/B738/toggle_switch/taxi_light_brightness_pos_dn': () => step('laminar/B738/toggle_switch/taxi_light_brightness_pos', 1, 0, 2),
      'laminar/B738/toggle_switch/taxi_light_brightness_pos_up': () => step('laminar/B738/toggle_switch/taxi_light_brightness_pos', -1, 0, 2),
      'laminar/B738/toggle_switch/seatbelt_sign_dn': () => step('laminar/B738/toggle_switch/seatbelt_sign_pos', 1, 0, 2),
      'laminar/B738/toggle_switch/seatbelt_sign_up': () => step('laminar/B738/toggle_switch/seatbelt_sign_pos', -1, 0, 2),
      'sim/flight_controls/park_brake_valve_toggle': () => set('sim/cockpit2/controls/park_brake_valve', get('sim/cockpit2/controls/park_brake_valve') ? 0 : 1),
    };
    effects[name]?.();
  };
  return { datarefs, commands, datarefValues: values, onActivate, ignored, get, set };
}

test('stock 737 voice confirms each cockpit control through the aircraft readback and never presses twice', async (t) => {
  const aircraft = laminar737Parked();
  const fake = await startFakeWebApi(aircraft);
  t.after(fake.close);
  const voice = desktopVoiceConnection(fake);
  assert.equal(voice.catalogue.configurationId, 'laminar-737-800');
  assert.deepEqual(fake.provider.getAircraftControlCapabilities().integrationTransports, ['xplane-command', 'xplane-dataref']);
  checkSpokenExamples(voice);

  // MCP targets are written to X-Plane's autopilot dials and read back.
  for (const [phrase, name, target] of [
    ['set heading two seven zero', 'sim/cockpit2/autopilot/heading_dial_deg_mag_pilot', 270],
    ['set speed two four zero', 'sim/cockpit2/autopilot/airspeed_dial_kts', 240],
    ['set altitude five thousand', 'sim/cockpit2/autopilot/altitude_dial_ft', 5000],
    ['set vertical speed minus eight hundred', 'sim/cockpit2/autopilot/vvi_dial_fpm', -800],
  ] as const) {
    assert.equal((await voice.send(phrase)).confirmedValue, target, phrase);
    assert.equal(aircraft.get(name), target);
    assert.deepEqual(fake.requests.filter(entry => entry.method === 'PATCH').at(-1),
      { method: 'PATCH', url: `/api/v3/datarefs/${aircraft.datarefs[name]}/value`, body: { data: target } });
  }
  // VNAV blanks the speed window and a Mach window takes no knots: both are refused before any write.
  const written = posts(fake).length;
  for (const [open, mach, hint] of [[0, 0, /blank/], [1, 1, /Mach/]] as const) {
    aircraft.set('sim/cockpit2/autopilot/vnav_speed_window_open', open);
    aircraft.set('sim/cockpit2/autopilot/airspeed_is_mach', mach);
    const refused = await voice.send('set speed two hundred');
    assert.equal(refused.code, 'aircraft_integration_precondition_failed', String(hint));
    assert.match(String(refused.error), hint);
  }
  assert.equal(posts(fake).length, written);

  // A lit CMD A is not pressed again.
  assert.equal((await voice.send('autopilot one on')).ok, true);
  assert.equal(aircraft.get('laminar/B738/autopilot/cmd_a_status'), 1);
  await cooldown();
  assert.equal((await voice.send('autopilot one on')).ok, true);
  assert.equal(activated(fake, 'laminar/B738/autopilot/cmd_a_press'), 1);
  // OFF lowers the disengage bar, which releases both channels, then raises it again.
  const off = await voice.send('autopilot off');
  assert.equal(off.ok, true, off.error);
  assert.equal(aircraft.get('laminar/B738/autopilot/cmd_a_status'), 0);
  assert.equal(aircraft.get('laminar/B738/autopilot/disconnect_pos'), 0);
  assert.equal(activated(fake, 'laminar/B738/autopilot/disconnect_toggle'), 2);
  // While the bar is down, CMD A is refused before anything is pressed.
  aircraft.set('laminar/B738/autopilot/disconnect_pos', 1);
  const blocked = await voice.send('autopilot one on');
  assert.equal(blocked.code, 'aircraft_integration_precondition_failed');
  assert.match(String(blocked.error), /disengage bar/);
  assert.equal(activated(fake, 'laminar/B738/autopilot/cmd_a_press'), 1);
  aircraft.set('laminar/B738/autopilot/disconnect_pos', 0);

  // Mode buttons toggle, so a lit HDG SEL is left alone.
  assert.equal((await voice.send('engage heading select')).ok, true);
  await cooldown();
  assert.equal((await voice.send('engage heading select')).ok, true);
  assert.equal(aircraft.get('laminar/B738/autopilot/hdg_sel_status'), 1);
  assert.equal(activated(fake, 'laminar/B738/autopilot/hdg_sel_press'), 1);

  // The POSITION switch steps one position per press; lit navigation lights are left alone.
  assert.equal((await voice.send('strobe lights on')).ok, true);
  assert.equal(aircraft.get('laminar/B738/toggle_switch/position_light_pos'), 1);
  assert.equal(activated(fake, 'laminar/B738/toggle_switch/position_light_up'), 2);
  await cooldown();
  assert.equal((await voice.send('nav lights on')).ok, true);
  assert.equal(activated(fake, 'laminar/B738/toggle_switch/position_light_down'), 0);
  await cooldown();
  assert.equal((await voice.send('strobe lights off')).ok, true);
  assert.equal(aircraft.get('laminar/B738/toggle_switch/position_light_pos'), -1);
  assert.equal(activated(fake, 'laminar/B738/toggle_switch/position_light_down'), 2);

  // The taxi light's DOWN command brightens it: OFF to BRIGHT is two presses.
  assert.equal((await voice.send('taxi lights on')).ok, true);
  assert.equal(aircraft.get('laminar/B738/toggle_switch/taxi_light_brightness_pos'), 2);
  assert.equal(activated(fake, 'laminar/B738/toggle_switch/taxi_light_brightness_pos_dn'), 2);

  // Landing and runway turnoff lights are cockpit switch writes, each read back.
  const landing = await voice.send('landing lights on');
  assert.equal(landing.ok, true, landing.error);
  assert.deepEqual(aircraft.get('sim/cockpit2/switches/landing_lights_switch'), [1, 1, 1, 1, 1, 1, 1, 1]);
  const turnoffs = await voice.send('runway turnoff lights on');
  assert.equal(turnoffs.ok, true, turnoffs.error);
  assert.deepEqual(aircraft.get('sim/cockpit2/switches/generic_lights_switch'), [0, 0, 1, 1, 0, 0, 0, 0]);

  assert.equal((await voice.send('seat belts on')).ok, true);
  assert.equal(aircraft.get('laminar/B738/toggle_switch/seatbelt_sign_pos'), 2);
  assert.equal((await voice.send('autobrake r t o')).ok, true);
  assert.equal(aircraft.get('sim/cockpit2/switches/auto_brake_level'), 0);
  assert.equal((await voice.send('captain range forty')).ok, true);
  assert.equal(aircraft.get('sim/cockpit2/EFIS/map_range'), 3);

  // The aircraft ignores a press: one attempt, then a readback failure, never a second press.
  await cooldown();
  aircraft.ignored.add('laminar/B738/autopilot/cmd_a_press');
  const ignored = await voice.send('autopilot one on');
  assert.equal(ignored.code, 'aircraft_integration_readback_timeout');
  assert.equal(activated(fake, 'laminar/B738/autopilot/cmd_a_press'), 2);

  // Gear stays a profile button.
  assert.equal((await voice.send('gear up')).code, 'sent_unconfirmed');
  assert.equal(activated(fake, 'sim/flight_controls/landing_gear_up'), 1);
  for (const phrase of ['engage N1', 'set heading four five zero', 'press speed intervention']) {
    assert.equal(voice.interpret(phrase).ok, false, phrase);
  }
  voice.ws.__ffPrivilegedClient = false;
  assert.equal((await voice.send('gear up')).code, 'auth_required');
  assert.equal(activated(fake, 'sim/flight_controls/landing_gear_up'), 1);
});

test('stock aircraft select each named flap detent with one absolute write and separate lever readback on v1', async (t) => {
  const handle = 'sim/cockpit2/controls/flap_handle_request_ratio';
  const altitude = 'sim/cockpit2/autopilot/altitude_dial_ft';
  const fake = await startFakeWebApi({ versions: ['v1'], datarefs: { [handle]: 310, [altitude]: 311 } });
  t.after(fake.close);
  const { makeFlapsObj } = require('../../aircraft/state/flaps');
  const { flapResultText } = require(path.resolve('frontend/src/aircraft/controls/command-result-presentation.js'));
  const aircraft = [
    { file: stockIdentity.acfPath, icao: 'B738', words: ['up', 'one', 'two', 'five', 'ten', 'fifteen', 'twenty five', 'three zero', 'forty'],
      labels: ['UP', '1', '2', '5', '10', '15', '25', '30', '40'], retractedPhrase: 'zero', retractedValue: '0', unsupported: 'full' },
    { file: 'Aircraft/Laminar Research/Airbus A330-300/A330.acf', icao: 'A333', words: ['zero', 'one', 'two', 'three', 'full'],
      labels: ['0', '1', '2', '3', 'FULL'], retractedPhrase: 'up', retractedValue: 'up', unsupported: '30' },
  ];
  for (const { file, icao, words, labels, retractedPhrase, retractedValue, unsupported } of aircraft) {
    const voice = await loadTestAircraft(fake, file, icao);
    const command = voice.catalogue.commands.find(entry => entry.id === 'surfaces.flaps.set');
    assert.deepEqual(command.input.values, labels.map(label => label.toLowerCase()));
    assert.equal(voice.interpret('gear down').ok, false, 'v1 cannot activate button commands');
    assert.equal(voice.interpret(`set flaps ${unsupported}`).ok, false);
    assert.equal(voice.interpret(`flaps ${retractedPhrase}`).input.value, labels[0].toLowerCase());
    for (const [index, word] of words.entries()) {
      const ratio = index / (words.length - 1);
      const before = fake.requests.length;
      const result = await voice.send(`set flaps ${word}`);
      assert.equal(result.confirmedValue, ratio);
      assert.equal(flapResultText(result).outcome, 'confirmed');
      assert.deepEqual(fake.requests.slice(before).filter(request => request.method !== 'GET'), [
        { method: 'PATCH', url: '/api/v1/datarefs/310/value', body: { data: ratio } },
      ]);
      assert.deepEqual(fake.requests.at(-1), { method: 'GET', url: '/api/v1/datarefs/310/value', body: null });
      await fake.updateTelemetry({ [handle]: ratio });
      const frame = await fake.provider.nextFrame();
      assert.equal(makeFlapsObj(frame.flaps, frame.flapsIndex, frame.flapsAngleDeg).label, labels[index]);
    }
    const selectDetent = (value: string) => voice.dispatch({ type: 'executeAircraftCommand', requestId: 'select-detent',
      commandId: command.id, input: { value }, profileKey: voice.catalogue.profileKey, profileRevision: voice.catalogue.profileRevision });
    assert.equal((await selectDetent(retractedValue)).confirmedValue, 0);
    const before = fake.requests.length;
    const refused = await selectDetent(unsupported);
    assert.equal(refused.ok, false);
    assert.equal(fake.requests.length, before);
  }
});

// A parked stock A330 with the engines off. Names, values and command effects
// follow the 12.4.4 observations in docs/LAMINAR-A330-PROFILE-VALIDATION.md.
function laminarA330Parked() {
  const initial: Record<string, unknown> = {
    'sim/cockpit2/autopilot/heading_dial_deg_mag_pilot': 0, 'laminar/A333/autopilot/hdg_window_open': 1,
    'sim/cockpit2/autopilot/airspeed_dial_kts': 125, 'sim/cockpit2/autopilot/vnav_speed_window_open': 1,
    'sim/cockpit2/autopilot/airspeed_is_mach': 0, 'sim/cockpit2/autopilot/altitude_dial_ft': 10000,
    'sim/cockpit2/autopilot/vvi_dial_fpm': 0, 'laminar/A333/autopilot/vvi_fpa_window_open': 0, 'sim/cockpit2/autopilot/trk_fpa': 0,
    'sim/cockpit2/autopilot/servos_on': 0, 'sim/cockpit2/autopilot/servos2_on': 0,
    'sim/cockpit2/autopilot/flight_director_command_bars_pilot': 1, 'sim/cockpit2/autopilot/flight_director_command_bars_copilot': 1,
    'sim/cockpit2/autopilot/heading_status': 0, 'sim/cockpit2/autopilot/vvi_status': 0,
    'laminar/a333/switches/strobe_pos': 0, 'laminar/a333/switches/nav_pos': 0, 'sim/cockpit2/switches/landing_lights_switch': [0, 0, 0, 0],
    'laminar/A333/switches/fasten_seatbelts': 0, 'sim/cockpit2/switches/auto_brake_level': 1,
    'sim/cockpit2/gauges/actuators/barometer_setting_in_hg_pilot': 29.92, 'sim/cockpit2/gauges/actuators/barometer_setting_is_std_pilot': 1,
    'sim/cockpit2/EFIS/map_range': 2, 'laminar/A333/knobs/EFIS_mode_pos_capt': 2,
  };
  const datarefs: Record<string, number> = Object.fromEntries(Object.keys(initial).map((name, i) => [name, 1401 + i]));
  const commands: Record<string, number> = Object.fromEntries([
    'sim/autopilot/servos_toggle', 'sim/autopilot/servos2_toggle', 'sim/autopilot/fdir_command_bars_toggle',
    'laminar/A333/autopilot/heading_knob_pull', 'laminar/A333/autopilot/heading_knob_push',
    'sim/autopilot/vertical_speed_up', 'sim/autopilot/vertical_speed_down', 'sim/annunciator/clear_master_warning',
    'laminar/A333/toggle_switch/strobe_pos_off', 'laminar/A333/toggle_switch/strobe_pos_auto', 'laminar/A333/toggle_switch/strobe_pos_on',
    'laminar/A333/switch/lighting/taxi_light_up', 'laminar/A333/switch/lighting/taxi_light_dn',
    'laminar/A333/toggle_switch/nav_light_pos_up', 'laminar/A333/toggle_switch/nav_light_pos_dn',
    'laminar/A333/switches/seatbelt_signs_up', 'laminar/A333/switches/seatbelt_signs_dn',
    'sim/flight_controls/brakes_1_auto', 'sim/flight_controls/brakes_2_auto', 'sim/flight_controls/brakes_rto_auto',
    'laminar/A333/push/baro/capt_std', 'laminar/A333/pull/baro/capt_std',
    'laminar/A333/knobs/capt_EFIS_knob_right', 'laminar/A333/knobs/capt_EFIS_knob_left', 'sim/flight_controls/landing_gear_up',
  ].map((name, i) => [name, 1501 + i]));
  const values: Record<number, unknown> = {};
  const get = (name: string) => values[datarefs[name]];
  const set = (name: string, value: unknown) => { values[datarefs[name]] = value; };
  for (const [name, value] of Object.entries(initial)) set(name, Array.isArray(value) ? [...value] : value);
  const ignored = new Set<string>();
  const step = (name: string, delta: number, min: number, max: number) => set(name, Math.min(max, Math.max(min, Number(get(name)) + delta)));
  const toggle = (name: string) => set(name, get(name) ? 0 : 1);
  const autobrake = (level: number) => set('sim/cockpit2/switches/auto_brake_level', get('sim/cockpit2/switches/auto_brake_level') === level ? 1 : level);
  const nose = (delta: number) => {
    const lights = get('sim/cockpit2/switches/landing_lights_switch') as number[];
    lights[1] = Math.min(1, Math.max(0, lights[1] + delta));
  };
  const onActivate = (name: string) => {
    if (ignored.has(name)) return;
    const effects: Record<string, () => void> = {
      // The FCU AP buttons and FD toggles flip their lamps.
      'sim/autopilot/servos_toggle': () => toggle('sim/cockpit2/autopilot/servos_on'),
      'sim/autopilot/servos2_toggle': () => toggle('sim/cockpit2/autopilot/servos2_on'),
      'sim/autopilot/fdir_command_bars_toggle': () => toggle('sim/cockpit2/autopilot/flight_director_command_bars_pilot'),
      'laminar/A333/autopilot/heading_knob_pull': () => set('sim/cockpit2/autopilot/heading_status', 2),
      // The first V/S turn opens the window; each press moves 100 fpm.
      'sim/autopilot/vertical_speed_up': () => {
        set('laminar/A333/autopilot/vvi_fpa_window_open', 1);
        step('sim/cockpit2/autopilot/vvi_dial_fpm', 100, -6000, 6000);
      },
      'sim/autopilot/vertical_speed_down': () => {
        set('laminar/A333/autopilot/vvi_fpa_window_open', 1);
        step('sim/cockpit2/autopilot/vvi_dial_fpm', -100, -6000, 6000);
      },
      'laminar/A333/toggle_switch/strobe_pos_off': () => set('laminar/a333/switches/strobe_pos', 0),
      'laminar/A333/toggle_switch/strobe_pos_auto': () => set('laminar/a333/switches/strobe_pos', 1),
      'laminar/A333/toggle_switch/strobe_pos_on': () => set('laminar/a333/switches/strobe_pos', 2),
      // NAV & LOGO: OFF, then two ON positions, one per press.
      'laminar/A333/toggle_switch/nav_light_pos_up': () => step('laminar/a333/switches/nav_pos', 1, 0, 2),
      'laminar/A333/toggle_switch/nav_light_pos_dn': () => step('laminar/a333/switches/nav_pos', -1, 0, 2),
      // The nose switch moves OFF, TAXI, T.O. in half steps.
      'laminar/A333/switch/lighting/taxi_light_up': () => nose(0.5),
      'laminar/A333/switch/lighting/taxi_light_dn': () => nose(-0.5),
      'laminar/A333/switches/seatbelt_signs_up': () => step('laminar/A333/switches/fasten_seatbelts', 1, 0, 2),
      'laminar/A333/switches/seatbelt_signs_dn': () => step('laminar/A333/switches/fasten_seatbelts', -1, 0, 2),
      // Each autobrake button toggles its own level; MAX reads 0 on the ground.
      'sim/flight_controls/brakes_1_auto': () => autobrake(3),
      'sim/flight_controls/brakes_2_auto': () => autobrake(4),
      'sim/flight_controls/brakes_rto_auto': () => autobrake(0),
      'laminar/A333/push/baro/capt_std': () => set('sim/cockpit2/gauges/actuators/barometer_setting_is_std_pilot', 0),
      'laminar/A333/pull/baro/capt_std': () => set('sim/cockpit2/gauges/actuators/barometer_setting_is_std_pilot', 1),
      'laminar/A333/knobs/capt_EFIS_knob_right': () => step('laminar/A333/knobs/EFIS_mode_pos_capt', 1, 0, 5),
      'laminar/A333/knobs/capt_EFIS_knob_left': () => step('laminar/A333/knobs/EFIS_mode_pos_capt', -1, 0, 5),
    };
    effects[name]?.();
  };
  return { datarefs, commands, datarefValues: values, onActivate, ignored, get, set };
}

test('stock A330 voice confirms each cockpit control through the aircraft readback and never presses twice', async (t) => {
  const aircraft = laminarA330Parked();
  const fake = await startFakeWebApi(aircraft);
  t.after(fake.close);
  const file = 'Aircraft/Laminar Research/Airbus A330-300/A330.acf';
  const voice = await loadTestAircraft(fake, file, 'A333');
  assert.equal(voice.catalogue.profileKey, 'bundled/xplane/laminar-a330-300');
  assert.equal(voice.catalogue.configurationId, 'laminar-a330-300');
  assert.deepEqual(fake.provider.getAircraftControlCapabilities().integrationTransports, ['xplane-command', 'xplane-dataref']);
  checkSpokenExamples(voice);

  // FCU targets are written to X-Plane's autopilot dials and read back.
  for (const [phrase, name, target] of [
    ['set heading two seven zero', 'sim/cockpit2/autopilot/heading_dial_deg_mag_pilot', 270],
    ['set speed two four zero', 'sim/cockpit2/autopilot/airspeed_dial_kts', 240],
    ['set altitude five thousand', 'sim/cockpit2/autopilot/altitude_dial_ft', 5000],
  ] as const) {
    assert.equal((await voice.send(phrase)).confirmedValue, target, phrase);
    assert.deepEqual(posts(fake).at(-1), { method: 'PATCH', url: `/api/v3/datarefs/${aircraft.datarefs[name]}/value`, body: { data: target } });
  }
  // V/S turns the knob: the first turn opens the window, then each press is 100 fpm.
  assert.equal((await voice.send('set vertical speed minus eight hundred')).confirmedValue, -800);
  assert.equal(activated(fake, 'sim/autopilot/vertical_speed_down'), 8);
  assert.equal(activated(fake, 'sim/autopilot/vertical_speed_up'), 0);
  // Dashed heading and Mach speed windows are refused before any write.
  const written = posts(fake).length;
  await cooldown();
  aircraft.set('laminar/A333/autopilot/hdg_window_open', 0);
  aircraft.set('sim/cockpit2/autopilot/airspeed_is_mach', 1);
  for (const [phrase, hint] of [['set heading one eight zero', /dashes/], ['set speed two hundred', /Mach/]] as const) {
    const refused = await voice.send(phrase);
    assert.equal(refused.code, 'aircraft_integration_precondition_failed', phrase);
    assert.match(String(refused.error), hint);
  }
  assert.equal(posts(fake).length, written);
  aircraft.set('laminar/A333/autopilot/hdg_window_open', 1);
  aircraft.set('sim/cockpit2/autopilot/airspeed_is_mach', 0);

  // The FCU buttons toggle, so an engaged AP1 or a lit FD is not pressed again.
  assert.equal((await voice.send('autopilot one on')).ok, true);
  assert.equal(aircraft.get('sim/cockpit2/autopilot/servos_on'), 1);
  await cooldown();
  assert.equal((await voice.send('autopilot one on')).ok, true);
  assert.equal(activated(fake, 'sim/autopilot/servos_toggle'), 1);
  assert.equal((await voice.send('captain flight director on')).ok, true);
  assert.equal(activated(fake, 'sim/autopilot/fdir_command_bars_toggle'), 0);
  // Disconnect releases the engaged AP1 and leaves the AP2 button alone.
  await cooldown();
  const disconnect = await voice.send('disconnect autopilot');
  assert.equal(disconnect.ok, true, disconnect.error);
  assert.equal(aircraft.get('sim/cockpit2/autopilot/servos_on'), 0);
  assert.equal(activated(fake, 'sim/autopilot/servos_toggle'), 2);
  assert.equal(activated(fake, 'sim/autopilot/servos2_toggle'), 0);

  // Pulling the heading knob is confirmed by selected heading mode.
  assert.equal((await voice.send('set heading mode selected')).ok, true);
  assert.equal(aircraft.get('sim/cockpit2/autopilot/heading_status'), 2);
  // MASTER WARNING is held for half a second so the warning computer sees the press.
  const warning = await voice.send('press the master warning');
  assert.equal(warning.code, 'executed', warning.error);
  assert.equal(warning.transportAcknowledged, true);
  assert.equal(warning.confirmed, undefined, 'a button with no lamp readback is only acknowledged');
  assert.deepEqual(posts(fake).at(-1), {
    method: 'POST', url: `/api/v3/command/${aircraft.commands['sim/annunciator/clear_master_warning']}/activate`, body: { duration: 0.5 },
  });

  // The strobe switch has a command per position; the nose switch steps OFF, TAXI, T.O.
  assert.equal((await voice.send('strobe lights auto')).ok, true);
  assert.equal(aircraft.get('laminar/a333/switches/strobe_pos'), 1);
  assert.equal((await voice.send('nose light takeoff')).ok, true);
  assert.deepEqual(aircraft.get('sim/cockpit2/switches/landing_lights_switch'), [0, 1, 0, 0]);
  assert.equal(activated(fake, 'laminar/A333/switch/lighting/taxi_light_up'), 2);
  await cooldown();
  assert.equal((await voice.send('nose light taxi')).ok, true);
  assert.deepEqual(aircraft.get('sim/cockpit2/switches/landing_lights_switch'), [0, 0.5, 0, 0]);
  assert.equal(activated(fake, 'laminar/A333/switch/lighting/taxi_light_dn'), 1);
  assert.equal((await voice.send('seat belts on')).ok, true);
  assert.equal(aircraft.get('laminar/A333/switches/fasten_seatbelts'), 2);
  // NAV & LOGO steps to its first ON position, and a lit switch is left alone.
  assert.equal((await voice.send('nav lights on')).ok, true);
  assert.equal(aircraft.get('laminar/a333/switches/nav_pos'), 1);
  aircraft.set('laminar/a333/switches/nav_pos', 2);
  await cooldown();
  assert.equal((await voice.send('nav lights on')).ok, true);
  assert.equal(activated(fake, 'laminar/A333/toggle_switch/nav_light_pos_up'), 1);
  await cooldown();
  assert.equal((await voice.send('nav lights off')).ok, true);
  assert.equal(aircraft.get('laminar/a333/switches/nav_pos'), 0);
  assert.equal(activated(fake, 'laminar/A333/toggle_switch/nav_light_pos_dn'), 2);

  // OFF presses only the armed autobrake level.
  assert.equal((await voice.send('set autobrake medium')).ok, true);
  assert.equal(aircraft.get('sim/cockpit2/switches/auto_brake_level'), 4);
  await new Promise(resolve => setTimeout(resolve, 450));
  const released = await voice.send('set autobrake off');
  assert.equal(released.ok, true, released.error);
  assert.equal(aircraft.get('sim/cockpit2/switches/auto_brake_level'), 1);
  assert.deepEqual(['brakes_1_auto', 'brakes_2_auto', 'brakes_rto_auto'].map(name => activated(fake, `sim/flight_controls/${name}`)), [0, 2, 0]);

  // An hPa QNH leaves STD first and is written in inches, then read back in hPa.
  const qnh = await voice.send('captain qnh one zero one three');
  assert.equal(qnh.ok, true, qnh.error);
  assert.equal(aircraft.get('sim/cockpit2/gauges/actuators/barometer_setting_is_std_pilot'), 0);
  assert.equal(activated(fake, 'laminar/A333/push/baro/capt_std'), 1);
  assert.ok(Math.abs(Number(aircraft.get('sim/cockpit2/gauges/actuators/barometer_setting_in_hg_pilot')) - 29.91) < 0.005);
  // The ND mode knob steps from NAV to ARC.
  assert.equal((await voice.send('captain nd mode arc')).ok, true);
  assert.equal(aircraft.get('laminar/A333/knobs/EFIS_mode_pos_capt'), 3);
  assert.equal(activated(fake, 'laminar/A333/knobs/capt_EFIS_knob_right'), 1);

  // The aircraft ignores a press: one attempt, then a readback failure, never a second press.
  await cooldown();
  aircraft.ignored.add('sim/autopilot/servos_toggle');
  const ignored = await voice.send('autopilot one on');
  assert.equal(ignored.code, 'aircraft_integration_readback_timeout');
  assert.equal(activated(fake, 'sim/autopilot/servos_toggle'), 3);

  // Gear stays a profile button; thrust and A/THR are not mapped.
  assert.equal((await voice.send('gear up')).code, 'sent_unconfirmed');
  assert.equal(activated(fake, 'sim/flight_controls/landing_gear_up'), 1);
  for (const phrase of ['autothrust on', 'press autothrust', 'set heading four five zero']) {
    assert.equal(voice.interpret(phrase).ok, false, phrase);
  }
  // Only the flyable stock A330 file with the A333 identity gets these controls. An identity the
  // profile cannot confirm gets none; the AI file and a copy elsewhere are unprofiled, so they get
  // only the generic stock commands.
  for (const [otherFile, code, expected] of [[file, 'A339', []], [file.replace('A330.acf', 'A330_AI.acf'), 'A333', genericXPlaneCommands],
    ['Aircraft/Other/A330.acf', 'A333', genericXPlaneCommands]] as const) {
    const other = await loadTestAircraft(fake, otherFile, code);
    assert.deepEqual(other.catalogue.commands.map((command: { id: string }) => command.id).sort(), expected, `${otherFile} ${code}`);
  }
  const afterSwitch = fake.requests.length;
  const stale = await voice.dispatch({ type: 'executeAircraftCommand', requestId: 'retired-a330',
    commandId: 'flightGuidance.autopilot1.set', input: { value: true }, profileKey: voice.catalogue.profileKey, profileRevision: voice.catalogue.profileRevision });
  assert.equal(stale.ok, false);
  assert.equal(fake.requests.length, afterSwitch);
});

test('an unprofiled aircraft gets only the stock gear, one-notch flap and exterior light commands', async (t) => {
  const stockCommands = [
    'sim/flight_controls/landing_gear_up', 'sim/flight_controls/landing_gear_down',
    'sim/flight_controls/flaps_down', 'sim/flight_controls/flaps_up',
    ...['nav', 'beacon', 'strobe', 'landing', 'taxi'].flatMap(light => [`sim/lights/${light}_lights_on`, `sim/lights/${light}_lights_off`]),
  ];
  const fake = await startFakeWebApi({ commands: Object.fromEntries(stockCommands.map((name, i) => [name, 501 + i])) });
  t.after(fake.close);
  // The stock MD-82 has no FlightFabric profile.
  const voice = await loadTestAircraft(fake, 'Aircraft/Laminar Research/McDonnell Douglas MD-82/MD80.acf', 'MD82');
  assert.equal(voice.catalogue.profileKey, 'bundled/xplane/generic');
  assert.deepEqual(voice.catalogue.commands.map((command: { id: string }) => command.id).sort(), genericXPlaneCommands);
  checkSpokenExamples(voice);
  // A stock command has no readback, so each request presses once and reports delivery only.
  for (const [phrase, name] of [
    ['gear up', 'sim/flight_controls/landing_gear_up'], ['gear down', 'sim/flight_controls/landing_gear_down'],
    ['flaps increase one', 'sim/flight_controls/flaps_down'], ['flaps decrease one', 'sim/flight_controls/flaps_up'],
    ['strobe lights on', 'sim/lights/strobe_lights_on'], ['taxi lights off', 'sim/lights/taxi_lights_off'],
  ]) {
    await cooldown();
    assert.equal((await voice.send(phrase)).code, 'sent_unconfirmed', phrase);
    assert.equal(activated(fake, name), 1, phrase);
  }
  // Named flap detents differ between aircraft, so they stay with specific profiles.
  assert.equal(voice.interpret('set flaps five').ok, false);
  assert.equal(fake.requests.some(entry => entry.method === 'PATCH'), false);
});

test('parking brake on and off move the stock 737 valve lever independently of braking force', async (t) => {
  const aircraft = laminar737Parked();
  aircraft.set('sim/cockpit2/controls/park_brake_valve', 0);
  aircraft.set('sim/flightmodel/controls/parkbrake', 0.4);
  const fake = await startFakeWebApi({ ...aircraft, partialFirstUpdate: true });
  t.after(fake.close);
  const voice = desktopVoiceConnection(fake);
  const { decodeGearState } = require('../../telemetry-provider/simulator-state');
  const observedHandle = async () => decodeGearState(await fake.provider.nextFrame()).parkingBrake;
  assert.equal(await observedHandle(), null, 'the first valve sample has not arrived');
  for (const [phrase, valve] of [['on', 1], ['off', 0]] as const) {
    await cooldown();
    const result = await voice.send(`parking brake ${phrase}`);
    assert.equal(result.ok, true, result.error);
    assert.equal(aircraft.get('sim/cockpit2/controls/park_brake_valve'), valve);
    assert.equal(aircraft.get('sim/flightmodel/controls/parkbrake'), 0.4);
    await fake.updateTelemetry({ 'sim/flightmodel/controls/parkbrake': 0.4, 'sim/cockpit2/controls/park_brake_valve': valve });
    assert.equal(await observedHandle(), valve === 1);
  }
  await cooldown();
  assert.equal((await voice.send('parking brake off')).ok, true);
  assert.equal(activated(fake, 'sim/flight_controls/park_brake_valve_toggle'), 2, 'a released lever is not toggled again');
});

test('stock 737 heading select never answers a heading-hold request', async (t) => {
  const aircraft = laminar737Parked();
  const fake = await startFakeWebApi(aircraft);
  t.after(fake.close);
  const voice = desktopVoiceConnection(fake);
  assert.equal(voice.interpret('engage heading selected').commandId, 'flightGuidance.headingSelect.engage');
  assert.equal(voice.interpret('heading select').commandId, 'flightGuidance.headingSelect.engage');
  assert.equal(voice.interpret('toggle heading hold').ok, false);
  const oldHoldRequest = await voice.dispatch({
    type: 'executeAircraftCommand', requestId: 'old-heading-hold', commandId: 'flightGuidance.headingHold.toggle',
    input: {}, profileKey: voice.catalogue.profileKey, profileRevision: voice.catalogue.profileRevision,
  });
  assert.equal(oldHoldRequest.ok, false);
  assert.equal(posts(fake).length, 0, 'a heading-hold request must never press HDG SEL');
  assert.equal(voice.interpret('toggle autopilot master').ok, false);
  assert.equal(voice.interpret('speed hold off').ok, false);
  assert.equal(voice.interpret('set speed two hundred').ok, true);
});

test('desktop push to talk routes recorded heading targets and guidance modes to the active X-Plane aircraft', { timeout: 30_000 }, async (t) => {
  const { EventEmitter, once } = require('node:events');
  const fromElectron = require('node:module').createRequire(path.resolve('electron/package.json'));
  const { createVoiceSpeechEngine, resolveVoiceModelDir } = fromElectron('./voice/voice-speech-engine');
  const { ZIPFORMER_MODEL } = fromElectron('./voice/voice-model-manifest');
  const modelDir = resolveVoiceModelDir({ appDir: path.resolve('electron'), isPackaged: false });
  if (process.platform !== 'win32' || process.arch !== 'x64'
    || !ZIPFORMER_MODEL.files.every((file: { name: string }) => require('node:fs').existsSync(path.join(modelDir, file.name)))) {
    return t.skip('Requires the Windows x64 offline voice model.');
  }
  try { fromElectron.resolve('sherpa-onnx-node'); fromElectron.resolve('sherpa-onnx-win-x64'); }
  catch { return t.skip('Requires the desktop native voice dependencies.'); }

  const fake = await startFakeWebApi({ deferDescription: true });
  t.after(fake.close);
  const transport = desktopVoiceConnection(fake);
  const engine = createVoiceSpeechEngine();
  t.after(() => engine.shutdown());
  await engine.initialize();
  const fromFrontend = require('node:module').createRequire(path.resolve('frontend/package.json'));
  const pinia = fromFrontend('pinia').createPinia();
  const controlsStore = fromFrontend('./src/vue/stores/aircraft/aircraft-controls.js').useAircraftControlsStore(pinia);
  const voiceStore = fromFrontend('./src/vue/stores/voice/voice-control.js').useVoiceControlStore(pinia);
  const results = new EventEmitter();
  const aircraft = fromFrontend('./src/aircraft/control-controller.js').createAircraftControlController({
    aircraftControlsStore: controlsStore, WebSocketRef: { OPEN: 1 }, getWs: () => transport.ws,
    getAuthorizationScope: () => 'full-control', getSimconnectConnected: () => true,
    getWsSend: () => message => transport.dispatch(message).then(result => {
      aircraft.handleResult(result);
      results.emit('result', result);
    }, error => results.emit('error', error)),
  });
  t.after(() => aircraft.clearPendingRequests());
  aircraft.setActiveProfileToken({ _profileKey: stockProfile, profileRevision: transport.catalogue.profileRevision });
  aircraft.applyControlCapabilities(transport.capabilities);
  aircraft.updateAvailability();
  // The fixture supplies microphone samples at the capture boundary. The store, recognizer,
  // final event, request ID, profile token and command result all follow the desktop path.
  let pushChunk: (chunk: { sampleRate: number; samples: Float32Array; sequence: number }) => void;
  let stopped = false;
  const controller = fromFrontend('./src/voice/voice-controller.js').createVoiceControlController({
    voiceStore, aircraftControl: aircraft, aircraftControlsStore: controlsStore, globalRef: {},
    api: {
      getRuntimeInfo: async () => ({ available: true, enabled: true, mode: 'offline', engine: { state: 'ready' } }),
      onRecognitionEvent: callback => engine.onEvent(callback), onPushToTalk: () => () => {}, onRuntimeState: () => () => {},
      startRecognition: async () => engine.start(), cancelRecognition: async id => engine.cancel(id),
      sendAudio: packet => engine.pushAudio({ ...packet, samples: new Float32Array(packet.samples) }),
      finishRecognition: async id => ({ finishing: engine.finish(id) }),
    },
    createCapture: ({ onChunk }) => {
      pushChunk = onChunk;
      return { start: async () => ({ deviceLabel: 'Recorded input' }), stop: async () => { stopped = true; }, cancel() {} };
    },
    readback: { cancel() {}, speak() {} }, pushToTalkTone: { async play() {} },
  });
  t.after(() => controller.dispose());
  assert.equal(await controller.initialize(), true);
  assert.equal(await voiceStore.pressToTalk(), true, voiceStore.statusText);
  assert.equal(voiceStore.status, 'listening');
  function feedAudio(file = 'heading-270-david.wav') {
    const { samples, sampleRate } = fromElectron('sherpa-onnx-node').readWave(path.resolve('tests/fixtures/voice', file));
    for (let offset = 0, sequence = 0; offset < samples.length; offset += 2048, sequence++) {
      pushChunk!({ sequence, sampleRate, samples: samples.slice(offset, offset + 2048) });
    }
  }
  async function pressRecordedButton(file: string, commandId: string, simulatorId: number) {
    assert.equal(await voiceStore.pressToTalk(), true);
    feedAudio(file);
    const reply = once(results, 'result');
    assert.equal(await voiceStore.releaseToTalk(), true);
    const [result] = await reply;
    assert.equal(result.commandId, commandId);
    assert.equal(fake.requests.filter(r => r.method === 'POST').at(-1)?.url, `/api/v3/command/${simulatorId}/activate`);
    return result;
  }
  feedAudio();
  await fake.updateTelemetry({ 'sim/aircraft/view/acf_descrip': Buffer.from(stockIdentity.displayName).toString('base64') });
  const reply = once(results, 'result');
  assert.equal(await voiceStore.releaseToTalk(), true);
  const [result] = await reply;
  assert.equal(stopped, true);
  assert.equal(voiceStore.status, 'sent', voiceStore.statusText);
  assert.equal(result.commandId, 'flightGuidance.heading.set');
  assert.equal(result.confirmedValue, 270);
  assert.equal(fake.datarefValues[201], 270);
  assert.equal(fake.requests.filter(r => r.method === 'PATCH').length, 1);

  fake.intercept((_method, _url, respond) => { respond(403); return true; });
  assert.equal(await voiceStore.pressToTalk(), true);
  feedAudio();
  const refusal = once(results, 'result');
  assert.equal(await voiceStore.releaseToTalk(), true);
  await refusal;
  assert.equal(voiceStore.status, 'failed');
  assert.match(voiceStore.statusText, /X-Plane denied access/i);
  assert.doesNotMatch(voiceStore.statusText, /verify aircraft state/i);
  // The refused heading read stops the request before its write.
  assert.equal(fake.requests.filter(r => r.method === 'PATCH').length, 1);

  fake.intercept(() => false);
  // LNAV is confirmed by its annunciator.
  fake.commands['laminar/B738/autopilot/lnav_press'] = 604;
  fake.datarefs['laminar/B738/autopilot/lnav_status'] = 612;
  fake.datarefValues[612] = 0;
  fake.setOnActivate(name => { if (name === 'laminar/B738/autopilot/lnav_press') fake.datarefValues[612] = 1; });
  const lnav = await pressRecordedButton('short-commands/lnav-engage-david.wav', 'flightGuidance.lnav.engage', 604);
  assert.equal(lnav.ok, true, lnav.error);
  assert.equal(fake.datarefValues[612], 1);
  // The Zibo panel and voice turn its MCP heading knob, each confirmed by the aircraft.
  fake.datarefs['laminar/B738/autopilot/mcp_hdg_dial'] = 601;
  fake.datarefValues[601] = 0;
  Object.assign(fake.commands, { 'laminar/B738/autopilot/heading_up': 610, 'laminar/B738/autopilot/heading_dn': 611 });
  fake.setOnActivate(name => {
    const step = { 'laminar/B738/autopilot/heading_up': 1, 'laminar/B738/autopilot/heading_dn': 359 }[name];
    if (step) fake.datarefValues[601] = (Number(fake.datarefValues[601]) + step) % 360;
  });
  const zibo = await loadTestAircraft(fake, 'Aircraft/B737-800X/b738.acf', 'B738');
  aircraft.setActiveProfileToken({ _profileKey: zibo.catalogue.profileKey, profileRevision: zibo.catalogue.profileRevision });
  aircraft.applyControlCapabilities(zibo.capabilities);
  const { createAutopilotPanel } = fromFrontend('./src/aircraft/avionics/autopilot-panel.js');
  createAutopilotPanel({ aircraftControl: aircraft, aircraftControlsStore: controlsStore }).bindControls();
  const panelReply = once(results, 'result');
  assert.equal(await controlsStore.requestControlCommand({ type: 'selector-set', mode: 'hdg', value: 180 }), true);
  const [panelHeading] = await panelReply;
  assert.equal(panelHeading.commandId, 'flightGuidance.heading.set', 'the panel and voice must use the same catalogue command');
  assert.equal(panelHeading.ok, true, panelHeading.error);
  assert.equal(fake.datarefValues[601], 180);
  const pressesBeforeVoice = fake.requests.filter(r => r.url === '/api/v3/command/610/activate').length;
  // Past the knob's 300 ms cooldown.
  await new Promise(resolve => setTimeout(resolve, 350));
  assert.equal(await voiceStore.pressToTalk(), true);
  feedAudio();
  const ziboReply = once(results, 'result');
  assert.equal(await voiceStore.releaseToTalk(), true);
  const [ziboVoice] = await ziboReply;
  assert.equal(ziboVoice.ok, true, ziboVoice.error);
  assert.equal(fake.datarefValues[601], 270);
  assert.equal(fake.requests.filter(r => r.url === '/api/v3/command/610/activate').length - pressesBeforeVoice, 90,
    '180 to 270 is 90 presses up');
  assert.equal(fake.requests.filter(r => r.method === 'PATCH').length, 1);

  // The ToLiss panel and voice run its trusted FCU knob and push, each confirmed by the aircraft.
  Object.assign(fake.commands, { 'AirbusFBW/PushHDGSel': 602, 'sim/autopilot/heading_up': 605, 'sim/autopilot/heading_down': 606 });
  Object.assign(fake.datarefs, { 'AirbusFBW/HDGmanaged': 607, 'AirbusFBW/HDGdashed': 608, 'AirbusFBW/HDGTRKmode': 609 });
  Object.assign(fake.datarefValues, { 607: 0, 608: 0, 609: 0 });
  fake.setOnActivate(name => {
    if (name === 'AirbusFBW/PushHDGSel') fake.datarefValues[607] = 1;
    if (name === 'sim/autopilot/heading_down') fake.datarefValues[201] = Number(fake.datarefValues[201]) - 1;
  });
  const toliss = await loadTestAircraft(fake, 'Aircraft/ToLissA320/a320.acf', 'A20N');
  aircraft.setActiveProfileToken({ _profileKey: toliss.catalogue.profileKey, profileRevision: toliss.catalogue.profileRevision });
  aircraft.applyControlCapabilities(toliss.capabilities);
  const tolissPanel = once(results, 'result');
  assert.equal(await controlsStore.requestControlCommand({ type: 'selector-set', mode: 'hdg', value: 180 }), true);
  const [tolissHeading] = await tolissPanel;
  assert.equal(tolissHeading.commandId, 'flightGuidance.heading.set');
  assert.equal(tolissHeading.ok, true, tolissHeading.error);
  assert.equal(fake.datarefValues[201], 180);
  assert.equal(fake.requests.filter(r => r.url === '/api/v3/command/606/activate').length, 90);
  const managed = await pressRecordedButton('heading-mode-managed-david.wav', 'flightGuidance.headingMode.set', 602);
  assert.equal(managed.ok, true, managed.error);
  assert.equal(fake.datarefValues[607], 1);
  assert.equal(fake.requests.filter(r => r.method === 'PATCH').length, 1);

  // The stock A330 panel writes its FCU heading dial and reads it back; its knob push is acknowledged.
  fake.commands['laminar/A333/autopilot/heading_knob_push'] = 603;
  Object.assign(fake.datarefs, { 'laminar/A333/autopilot/hdg_window_open': 613, 'sim/cockpit2/autopilot/trk_fpa': 614 });
  Object.assign(fake.datarefValues, { 613: 1, 614: 0 });
  const a330 = await loadTestAircraft(fake, 'Aircraft/Laminar Research/Airbus A330-300/A330.acf', 'A333');
  aircraft.setActiveProfileToken({ _profileKey: a330.catalogue.profileKey, profileRevision: a330.catalogue.profileRevision });
  aircraft.applyControlCapabilities(a330.capabilities);
  const a330Panel = once(results, 'result');
  assert.equal(await controlsStore.requestControlCommand({ type: 'selector-set', mode: 'hdg', value: 90 }), true);
  const [a330Heading] = await a330Panel;
  assert.equal(a330Heading.commandId, 'flightGuidance.heading.set');
  assert.equal(a330Heading.confirmedValue, 90);
  assert.equal(fake.datarefValues[201], 90);
  assert.equal(fake.requests.filter(r => r.method === 'PATCH').length, 2);
  const a330Managed = await pressRecordedButton('heading-mode-managed-david.wav', 'flightGuidance.headingMode.set', 603);
  assert.equal(a330Managed.code, 'executed', a330Managed.error);
  assert.equal(a330Managed.transportAcknowledged, true);
});

test('a late description for the same aircraft preserves an in-flight spoken heading request', async (t) => {
  const fake = await startFakeWebApi({ deferDescription: true });
  t.after(fake.close);
  const voice = desktopVoiceConnection(fake);
  const heading = 'sim/cockpit2/autopilot/heading_dial_deg_mag_pilot';
  let finishLookup: () => void;
  const lookupStarted = new Promise<void>(resolve => {
    fake.intercept((method, url, respond) => {
      if (method !== 'GET' || url.searchParams.get('filter[name]') !== heading) return false;
      finishLookup = () => respond(200, { data: [{ id: 201, name: heading }] });
      resolve();
      return true;
    });
  });
  const sending = voice.send('set heading two seven zero');
  await lookupStarted;
  await fake.updateTelemetry({ 'sim/aircraft/view/acf_descrip': Buffer.from(stockIdentity.displayName).toString('base64') });
  finishLookup!();
  const result = await sending;
  assert.equal(result.confirmedValue, 270, JSON.stringify(result));
  assert.equal(profiles.getActiveProfileRevision(), voice.catalogue.profileRevision);
  assert.equal((await fake.provider.nextFrame()).simconnect.aircraftLoadedName, stockIdentity.displayName);
  assert.equal(fake.requests.filter(request => request.method === 'PATCH').length, 1);
});

test('loading another aircraft retires lookups immediately and cannot populate the new ID cache', async (t) => {
  const fake = await startFakeWebApi();
  t.after(fake.close);
  const voice = desktopVoiceConnection(fake);
  let lookupStarted: () => void;
  const started = new Promise<void>(resolve => { lookupStarted = resolve; });
  let finishLookup: () => void;
  fake.intercept((_method, url, respond) => {
    if (!url.pathname.endsWith('/datarefs')) return false;
    finishLookup = () => respond(200, { data: [{ id: 201, name: 'sim/cockpit2/autopilot/heading_dial_deg_mag_pilot' }] });
    lookupStarted();
    return true;
  });
  const sending = voice.send('set heading two seven zero');
  await started;
  // A different 737 can report the same aircraft description.
  await fake.updateTelemetry({
    'sim/aircraft/view/acf_relative_path': Buffer.from('Aircraft/Other/b738.acf').toString('base64'),
    'sim/aircraft/view/acf_descrip': Buffer.from(stockIdentity.displayName).toString('base64'),
  });
  const result = await sending;
  assert.equal(result.code, 'stale_profile');
  assert.notEqual(result.executionStarted, true);
  finishLookup!();
  // The other 737 is unprofiled: it keeps only the generic stock commands, with no heading write.
  assert.equal(profiles.getActiveProfileId(), 'bundled/xplane/generic');
  assert.equal(desktopVoiceConnection(fake).interpret('set heading two seven zero').ok, false);
  assert.equal(fake.provider.datarefIds.size, 0);
  assert.equal(fake.requests.some(r => r.method === 'PATCH'), false);
});

test('a spoken heading lookup cannot write after a pause or replay ends', async (t) => {
  const fake = await startFakeWebApi();
  t.after(fake.close);
  const voice = desktopVoiceConnection(fake);
  const heading = 'sim/cockpit2/autopilot/heading_dial_deg_mag_pilot';
  for (const mode of ['sim/time/paused', 'sim/time/is_in_replay']) {
    let finishLookup: () => void;
    const lookupStarted = new Promise<void>(resolve => {
      fake.intercept((method, url, respond) => {
        if (method !== 'GET' || url.searchParams.get('filter[name]') !== heading) return false;
        finishLookup = () => respond(200, { data: [{ id: 201, name: heading }] });
        resolve();
        return true;
      });
    });
    const sending = voice.send('set heading two seven zero');
    await lookupStarted;
    await fake.updateTelemetry({ [mode]: 1 });
    await fake.updateTelemetry({ [mode]: 0 });
    finishLookup!();
    const result = await sending;
    assert.equal(result.code, 'sim_state_blocked', mode);
    assert.notEqual(result.executionStarted, true);
    assert.equal(fake.requests.filter(request => request.method === 'PATCH').length, 0);
  }
  fake.intercept(() => false);
  assert.equal((await voice.send('set heading two seven zero')).confirmedValue, 270);
});

// The stock 737 flap lever stays a profile write, so it carries the profile write path.
test('replay preserves delivery of a pending write and cancels commands queued behind it', async (t) => {
  const fake = await startFakeWebApi({ commands: { 'sim/flight_controls/landing_gear_down': 101 } });
  t.after(fake.close);
  const voice = desktopVoiceConnection(fake);
  let acknowledge: () => void;
  const written = new Promise<void>(resolve => {
    fake.intercept((method, url, respond) => {
      if (method !== 'PATCH' || !url.pathname.endsWith('/209/value')) return false;
      fake.datarefValues[209] = 0.375;
      acknowledge = () => respond(200);
      resolve();
      return true;
    });
  });
  const flaps = voice.send('set flaps five');
  await written;
  const speed = voice.send('set speed two hundred');
  const gear = voice.dispatch({ type: 'executeAircraftControl', requestId: 'panel-gear', control: 'gear', operation: 'down',
    profileKey: voice.catalogue.profileKey, profileRevision: voice.catalogue.profileRevision });
  await fake.updateTelemetry({ 'sim/time/is_in_replay': 1 });
  await fake.updateTelemetry({ 'sim/time/is_in_replay': 0 });
  acknowledge!();
  const result = await flaps;
  assert.equal(result.transportAcknowledged, true);
  assert.equal(result.confirmed, null);
  for (const queued of await Promise.all([speed, gear])) {
    assert.equal(queued.code, 'sim_state_blocked');
    assert.notEqual(queued.executionStarted, true);
  }
  assert.deepEqual(fake.requests.filter(r => r.method !== 'GET').map(r => r.url), ['/api/v3/datarefs/209/value']);
  assert.equal((await voice.send('set speed two hundred')).confirmedValue, 200);
});

function controlListenerCounts({ provider }: FakeServer) {
  return [provider.controlSession.signal, provider.getLiveControlSignal()]
    .map(signal => getEventListeners(signal, 'abort').length);
}

test('writes recheck the panel, flight state and profile revision after the name lookup', async (t) => {
  const fake = await startFakeWebApi();
  t.after(fake.close);
  const voice = desktopVoiceConnection(fake);
  const baseline = controlListenerCounts(fake);
  for (const block of ['auth_required', 'sim_state_blocked', 'stale_profile']) {
    fake.intercept((_method, url) => {
      if (url.pathname.endsWith('/datarefs')) {
        if (block === 'auth_required') voice.ws.readyState = 3;
        if (block === 'sim_state_blocked') voice.state.inMenu = true;
        if (block === 'stale_profile') profiles.setActiveProfile(stockProfile);
      }
      return false;
    });
    const result = await voice.send('set flaps five');
    assert.equal(result.code, block);
    assert.deepEqual(controlListenerCounts(fake), baseline);
    voice.ws.readyState = 1;
    voice.state.inMenu = false;
  }
  assert.equal(fake.requests.some(r => r.method === 'PATCH'), false);
});

test('a panel disconnect during stock 737 command lookup prevents the press and allows immediate retry', async (t) => {
  const aircraft = laminar737Parked();
  const fake = await startFakeWebApi(aircraft);
  t.after(fake.close);
  const voice = desktopVoiceConnection(fake);
  const baseline = controlListenerCounts(fake);
  fake.intercept((method, url) => {
    if (method === 'GET' && url.pathname.endsWith('/commands')) voice.ws.readyState = 3;
    return false;
  });
  const stopped = await voice.send('taxi lights on');
  assert.equal(stopped.code, 'auth_required');
  assert.notEqual(stopped.executionStarted, true);
  assert.equal(fake.requests.some(r => r.method !== 'GET'), false);
  assert.equal(aircraft.get('laminar/B738/toggle_switch/taxi_light_brightness_pos'), 0);
  assert.deepEqual(controlListenerCounts(fake), baseline);

  // An unsent command must not consume the switch cooldown. OFF to BRIGHT takes two presses.
  fake.intercept(() => false);
  const retry = await desktopVoiceConnection(fake).send('taxi lights on');
  assert.equal(retry.ok, true, retry.error);
  assert.equal(activated(fake, 'laminar/B738/toggle_switch/taxi_light_brightness_pos_dn'), 2);
  assert.equal(aircraft.get('laminar/B738/toggle_switch/taxi_light_brightness_pos'), 2);
  assert.deepEqual(controlListenerCounts(fake), baseline);
});

test('readback mismatch, missing data and disconnect never confirm or repeat an accepted write', async (t) => {
  const fake = await startFakeWebApi();
  t.after(fake.close);
  const voice = desktopVoiceConnection(fake);
  for (const [status, value, confirmed] of [[200, 0.5, false], [200, null, null], [403, null, null], [404, null, null]] as const) {
    fake.intercept((method, url, respond) => {
      if (method !== 'GET' || !url.pathname.endsWith('/value')) return false;
      respond(status, { data: value });
      return true;
    });
    const result = await voice.send('set flaps five');
    assert.equal(result.code, 'sent_unconfirmed');
    assert.equal(result.confirmed, confirmed);
    assert.equal(result.confirmedValue, undefined);
  }
  fake.intercept((method, url) => {
    if (method !== 'GET' || !url.pathname.endsWith('/value')) return false;
    fake.provider.stop();
    return true;
  });
  const result = await voice.send('set flaps five');
  assert.equal(result.code, 'provider_disconnected');
  assert.equal(result.executionStarted, true);
  assert.equal(result.transportAcknowledged, true);
  assert.equal(result.confirmed, null);
  assert.equal(fake.requests.filter(r => r.method === 'PATCH').length, 5);
});

test('stock 737 flap telemetry shows the selected lever detent while the surfaces travel after a voice press', async (t) => {
  const fake = await startFakeWebApi({ commands: { 'sim/flight_controls/flaps_down': 101 }, partialFirstUpdate: true });
  t.after(fake.close);
  const { makeFlapsObj } = require('../../aircraft/state/flaps');
  const fromFrontend = require('node:module').createRequire(path.resolve('frontend/package.json'));
  const flight = fromFrontend('./src/vue/stores/flight/flight.js').useFlightStore(fromFrontend('pinia').createPinia());
  async function readFlaps() {
    const frame = await fake.provider.nextFrame();
    const value = makeFlapsObj(frame.flaps, frame.flapsIndex, frame.flapsAngleDeg);
    flight.ingestMessage({ type: 'flaps', value });
    return value;
  }
  const handle = 'sim/cockpit2/controls/flap_handle_request_ratio';
  const wing = 'sim/flightmodel2/wing/flap1_deg';
  const voice = desktopVoiceConnection(fake);
  await readFlaps();
  assert.equal(flight.telemetry.flaps, '--');
  const result = await voice.send('flaps increase one');
  assert.equal(result.code, 'sent_unconfirmed');
  assert.equal(fake.requests.filter(request => request.method === 'POST').length, 1);

  // The lever has reached 1 while the trailing-edge surfaces are still at zero.
  await fake.updateTelemetry({ [handle]: 0.125, [wing]: Array(48).fill(0) });
  assert.equal((await readFlaps()).label, '1');

  // Independent lever stops and flap-set-1 angles from the stock 737 files.
  const detents = [[0, 0, 'UP'], [0.125, 3, '1'], [0.25, 5, '2'], [0.375, 8, '5'],
    [0.5, 10, '10'], [0.625, 12, '15'], [0.75, 14, '25'], [0.875, 18, '30'], [1, 40, '40']] as const;
  for (const [ratio, angle, label] of detents) {
    const wings = Array(48).fill(0);
    wings[0] = wings[1] = angle;
    await fake.updateTelemetry({ [handle]: ratio, [wing]: wings });
    const observed = await readFlaps();
    assert.deepEqual([observed.label, observed.source, observed.fraction], [label, 'profile', ratio]);
    assert.equal(flight.telemetry.flaps, label);
  }
  // Dragging between stops has no selected detent. The angle is still available.
  await fake.updateTelemetry({ [handle]: 0.94 });
  assert.equal((await readFlaps()).source, 'angle-generic');
});

test('a denied X-Plane voice write reports a refusal and a later permitted write can succeed', async (t) => {
  const fake = await startFakeWebApi();
  t.after(fake.close);
  const voice = desktopVoiceConnection(fake);
  assert.equal((await voice.send('set heading one eight zero')).confirmedValue, 180);
  assert.equal((await voice.send('set flaps five')).confirmedValue, 0.375);
  // The IDs are cached when X-Plane's incoming traffic policy changes.
  fake.intercept((_method, _url, respond) => {
    respond(403);
    return true;
  });
  for (const phrase of ['set heading two seven zero', 'set flaps fifteen']) {
    const denied = await voice.send(phrase);
    assert.equal(denied.ok, false, phrase);
    assert.notEqual(denied.executionStarted, true);
    assert.notEqual(denied.transportAcknowledged, true);
    assert.match(denied.error, /denied/i);
  }
  assert.equal(fake.datarefValues[201], 180);
  assert.equal(fake.datarefValues[209], 0.375);
  // The integration's heading read is refused before its write; the profile flap write is refused itself.
  assert.equal(fake.requests.filter(request => request.method === 'PATCH').length, 3);
  fake.intercept(() => false);
  await cooldown();
  assert.equal((await voice.send('set heading two seven zero')).confirmedValue, 270);
});

test('a lost acknowledgement after a relative flap press reports an unconfirmed selection and sends one press', async (t) => {
  const fake = await startFakeWebApi({ commands: { 'sim/flight_controls/flaps_down': 101 } });
  t.after(fake.close);
  const { flapResultText } = require(path.resolve('frontend/src/aircraft/controls/command-result-presentation.js'));
  const voice = desktopVoiceConnection(fake);
  let detent = 0;
  fake.intercept((method, url, respond, dropReply) => {
    if (method !== 'POST') return false;
    detent++;
    dropReply();
    return true;
  });
  assert.equal(flapResultText(await voice.send('flaps increase one')).outcome, 'unconfirmed');
  assert.equal(detent, 1);
  fake.intercept((method, url, respond) => {
    if (method !== 'POST') return false;
    respond(400);
    return true;
  });
  const rejected = await voice.send('flaps increase one');
  assert.equal(flapResultText(rejected).outcome, 'failed');
  assert.notEqual(rejected.executionStarted, true);
  assert.equal(detent, 1);
  fake.intercept((method) => {
    if (method !== 'POST') return false;
    detent++;
    fake.provider._ws.close();
    return true;
  });
  const disconnected = await voice.send('flaps increase one');
  assert.equal(flapResultText(disconnected).outcome, 'unconfirmed');
  assert.match(disconnected.error, /disconnected/i);
  assert.equal(detent, 2, 'disconnecting after a press does not repeat it');
});

test('pausing after the simulator applies a flap press preserves the acknowledged delivery in voice feedback', async (t) => {
  const fake = await startFakeWebApi({ commands: { 'sim/flight_controls/flaps_down': 101 } });
  t.after(fake.close);
  const { flapResultText } = require(path.resolve('frontend/src/aircraft/controls/command-result-presentation.js'));
  const voice = desktopVoiceConnection(fake);
  let acknowledgePress: () => void;
  const pressed = new Promise<void>(resolve => {
    fake.intercept((method, url, respond) => {
      if (method !== 'POST' || !url.pathname.endsWith('/activate')) return false;
      acknowledgePress = () => respond(200);
      resolve();
      return true;
    });
  });
  const dispatch = voice.send('flaps increase one');
  await pressed;
  await fake.updateTelemetry({ 'sim/time/paused': 1 });
  acknowledgePress!();
  const result = await dispatch;
  assert.equal(flapResultText(result).outcome, 'unconfirmed');
  assert.equal(result.executionStarted, true);
  assert.equal(result.transportAcknowledged, true);
  assert.equal(flapResultText(await voice.send('flaps increase one')).outcome, 'failed');
  assert.equal(fake.requests.filter(r => r.method === 'POST').length, 1);
  fake.intercept(() => false);
  await fake.updateTelemetry({ 'sim/time/paused': 0 });
  assert.equal((await voice.send('flaps increase one')).code, 'sent_unconfirmed');
});

test('an unanswered write settles and releases the command queue without replaying the press', { timeout: 12_000 }, async (t) => {
  const fake = await startFakeWebApi({ commands: { 'sim/flight_controls/landing_gear_up': 101 } });
  t.after(fake.close);
  const voice = desktopVoiceConnection(fake);
  fake.intercept(method => method === 'POST');
  const result = await voice.send('gear up');
  assert.equal(result.ok, false);
  assert.equal(result.executionStarted, true);
  assert.match(result.error, /timed out/i);
  assert.equal(fake.requests.filter(r => r.method === 'POST').length, 1);
  fake.intercept(() => false);
  assert.equal((await voice.send('gear up')).code, 'sent_unconfirmed');
});

test('stopping during subscription retires the socket before it can enable controls', async (t) => {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  const { once } = require('node:events');
  await once(server, 'listening');
  const provider = new XPlaneTelemetryProvider({ host: '127.0.0.1', port: server.address().port });
  t.after(async () => {
    provider.stop();
    for (const ws of server.clients) ws.terminate();
    await new Promise<void>(resolve => server.close(() => resolve()));
  });
  const received = new Promise<void>(resolve => server.once('connection', ws => ws.once('message', () => resolve())));
  const subscribing = provider._openSocketAndSubscribe();
  await received;
  provider.stop();
  await assert.rejects(subscribing, /interrupted/i);
  assert.deepEqual(provider.getAircraftControlCapabilities().actionTypes, []);
  assert.equal(provider.isConnected(), false);
});

test('reconnecting after a scenery change uses the active Barra runway threshold', { timeout: 10_000 }, async (t) => {
  const fs = require('node:fs');
  const geometry = require('../../landing/airport-geometry-service');
  const { createXplaneAptDatGeometryProvider } = require('../../landing/xplane-apt-dat-geometry-provider');
  const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'ff-xp-barra-'));
  t.after(() => { geometry.resetAirportGeometryProviders(); fs.rmSync(root, { recursive: true, force: true }); });
  // The installed custom and Global Airports definitions of Barra runway 15/33.
  for (const [pack, elevation, row] of [
    ['Custom Scenery/Barra', 6, '100 46.00 15 0 0.00 0 0 0 15 57.02564272 -7.44753848 42 0 0 0 0 0 33 57.01980814 -7.43856785 57 0 0 0 0 0'],
    ['Global Scenery/Global Airports', 1, '100 46.00 12 0 0.00 0 0 0 15 57.0256726 -7.4475786 49 0 0 0 0 0 33 57.0199000 -7.4385620 67 0 0 0 0 0'],
  ]) {
    const dir = path.join(root, pack, 'Earth nav data');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'apt.dat'), ['I', '1200 Version', `1 ${elevation} 0 0 EGPR Barra Beach`, row, '99'].join('\n'));
  }
  const packs = path.join(root, 'Custom Scenery', 'scenery_packs.ini');
  fs.writeFileSync(packs, 'SCENERY_PACK Custom Scenery/Barra/\nSCENERY_PACK *GLOBAL_AIRPORTS*\n');
  const scenery = createXplaneAptDatGeometryProvider({ root });
  geometry.registerAirportGeometryProvider(scenery);
  await scenery.ensureLoaded();
  const fake = await startFakeWebApi({ startProvider: true });
  t.after(fake.close);
  assert.equal(scenery.getRunway('EGPR', '15').displacedThresholdFt, 138);
  const socket = fake.provider._ws;
  const disconnected = require('node:events').once(socket, 'close');
  socket.close();
  await disconnected;
  fs.writeFileSync(packs, 'SCENERY_PACK_DISABLED Custom Scenery/Barra/\nSCENERY_PACK *GLOBAL_AIRPORTS*\n');
  await new Promise<void>(resolve => {
    const off = eventBus.on('simconnect:aircraftChanged', () => { off(); resolve(); });
    t.after(off);
  });
  await scenery.ensureLoaded();
  assert.equal(scenery.getRunway('EGPR', '15').displacedThresholdFt, 161);
});

function registerWatchDatarefs(fake: FakeServer) {
  const config = profiles.getAircraftSpecificConfig();
  let id = 300;
  for (const { source } of [...config.fields, ...config.confirmationFields]) fake.datarefs[source.name] ??= id++;
}

async function nextWatchValues(fake: FakeServer) {
  const socket = fake.provider.integrationWatch.socket;
  for await (const [raw] of on(socket, 'message', { signal: AbortSignal.timeout(3000) })) {
    if (JSON.parse(raw.toString()).type === 'dataref_update_values') return;
  }
}

test('a late Zibo heading registers on the existing watch with one read and no interruption to altitude', async (t) => {
  const fake = await startFakeWebApi();
  t.after(fake.close);
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const heading = 'laminar/B738/autopilot/mcp_hdg_dial';
  const altitude = 'laminar/B738/autopilot/mcp_alt_dial';
  const read = async () => (await fake.provider.nextFrame()).xplaneDatarefs;
  await loadTestAircraft(fake, 'Aircraft/B737-800X/b738.acf', 'B738');
  // Simulate a plugin that registers two fields after the aircraft file arrives.
  registerWatchDatarefs(fake);
  fake.datarefValues[fake.datarefs[altitude]] = 4000;
  const other = 'laminar/B738/autopilot/cmd_a_status';
  delete fake.datarefs[heading];
  delete fake.datarefs[other];
  await read();
  await fake.provider.integrationWatchSync;
  const watch = fake.provider.integrationWatch.socket;
  await nextWatchValues(fake);
  const initial = await read();
  assert.equal(initial.values[heading], undefined);
  assert.equal(initial.values[altitude], 4000);
  const before = fake.requests.length;
  fake.datarefs[heading] = 410;
  fake.datarefValues[410] = 126;
  fake.datarefs[other] = 411;
  fake.datarefValues[411] = 0;
  now += 1999;
  await read();
  assert.equal(fake.requests.length, before);
  now++;
  const response = nextWatchValues(fake);
  assert.equal((await read()).values[altitude], 4000);
  await response;
  const restored = await read();
  assert.equal(restored.values[altitude], 4000);
  assert.equal(restored.values[heading], 126);
  assert.equal(restored.values[other], 0);
  assert.equal(fake.provider.integrationWatch.socket, watch);
  assert.equal(fake.openSockets(), 2);
  now += 60_000;
  await read();
  await fake.provider.integrationWatchSync;
  assert.equal(fake.requests.length, before + 1);
  const request = fake.requests[before];
  assert.equal(request.method, 'GET');
  assert.equal(request.body, null);
  const url = new URL(request.url, 'http://127.0.0.1');
  assert.deepEqual(url.searchParams.getAll('filter[name]').sort(), [heading, other].sort());
});

for (const complete of [true, false]) {
  test(complete ? 'a complete aircraft watch makes no follow-up requests' : 'a second 404 leaves working readings alone and stops retrying', async (t) => {
    const fake = await startFakeWebApi();
    t.after(fake.close);
    let now = Date.now();
    t.mock.method(Date, 'now', () => now);
    if (complete) registerWatchDatarefs(fake);
    await fake.provider.nextFrame();
    await fake.provider.integrationWatchSync;
    await nextWatchValues(fake);
    const before = fake.requests.length;
    for (const elapsed of [2000, 60_000, 60_000]) {
      now += elapsed;
      const { xplaneDatarefs } = await fake.provider.nextFrame();
      await fake.provider.integrationWatchSync;
      assert.equal(xplaneDatarefs.status, 'running');
      assert.equal(xplaneDatarefs.values['sim/cockpit2/autopilot/altitude_dial_ft'], 37000);
      assert.equal(fake.requests.length, before + (complete ? 0 : 1));
      assert.equal(fake.openSockets(), 2);
    }
  });
}

test('switching aircraft cancels an outstanding lookup for late datarefs', { timeout: 8000 }, async (t) => {
  const fake = await startFakeWebApi();
  t.after(fake.close);
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  await fake.provider.nextFrame();
  await fake.provider.integrationWatchSync;
  await nextWatchValues(fake);
  let finishLookup: () => void;
  const started = new Promise<void>(resolve => fake.intercept((_method, url, respond) => {
    const names = url.searchParams.getAll('filter[name]');
    if (names.length < 2) return false;
    finishLookup = () => respond(200, { data: [{ name: names[0], id: 410 }] });
    resolve();
    return true;
  }));
  now += 2000;
  await fake.provider.nextFrame();
  await started;
  const pending = fake.provider.integrationWatchSync;
  await fake.provider.nextFrame();
  assert.equal(fake.provider.integrationWatchSync, pending);
  await loadTestAircraft(fake, 'Aircraft/B737-800X/b738.acf', 'B738');
  await pending;
  assert.equal(fake.provider.integrationWatch.socket, null);
  finishLookup!();
  fake.intercept(() => false);
  const heading = 'laminar/B738/autopilot/mcp_hdg_dial';
  fake.datarefs[heading] = 411;
  fake.datarefValues[411] = 126;
  await fake.provider.nextFrame();
  await fake.provider.integrationWatchSync;
  await nextWatchValues(fake);
  const { xplaneDatarefs } = await fake.provider.nextFrame();
  assert.equal(xplaneDatarefs.values[heading], 126);
  assert.equal(xplaneDatarefs.values['sim/cockpit2/autopilot/altitude_dial_ft'], undefined);
});

test('a refused page subscription backs off, releases its sockets and recovers', { timeout: 20_000 }, async (t) => {
  let refusing = true;
  let refusals = 0;
  const fake = await startFakeWebApi({ refuseWatch: () => { if (refusing) refusals += 1; return refusing; } });
  t.after(fake.close);
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  // Frames arrive while the simulated clock advances; sockets run in real time.
  const advance = async (seconds: number) => {
    for (let second = 0; second < seconds; second += 1) {
      now += 1000;
      await fake.provider.nextFrame();
      await new Promise(resolve => setTimeout(resolve, 10));
    }
  };
  await fake.provider.nextFrame();
  await advance(300);
  assert.ok(refusals >= 5 && refusals <= 12, `${refusals} attempts in five minutes`);
  assert.equal(fake.provider.isConnected(), true, 'telemetry is unaffected');
  assert.equal(fake.openSockets(), 1, 'only the telemetry socket stays open');

  refusing = false;
  await advance(62);
  assert.equal((await fake.provider.nextFrame()).xplaneDatarefs.status, 'running');
  assert.equal(fake.openSockets(), 2);
});

test('reconnecting the same 737 refreshes its voice catalogue token and simulator IDs', { timeout: 10_000 }, async (t) => {
  const fake = await startFakeWebApi({ commands: { 'sim/flight_controls/landing_gear_up': 101 } });
  t.after(fake.close);
  const original = desktopVoiceConnection(fake);
  assert.equal((await original.send('gear up')).code, 'sent_unconfirmed');
  const socket = fake.provider._ws;
  const disconnected = require('node:events').once(socket, 'close');
  const reloaded = new Promise<void>(resolve => {
    const off = eventBus.on('simconnect:aircraftChanged', () => { off(); resolve(); });
    t.after(off);
  });
  socket.close();
  await disconnected;
  assert.deepEqual(fake.provider.getAircraftControlCapabilities().actionTypes, []);
  fake.commands['sim/flight_controls/landing_gear_up'] = 111;
  await reloaded;
  assert.equal((await original.send('gear up')).code, 'stale_profile');
  assert.equal((await desktopVoiceConnection(fake).send('gear up')).code, 'sent_unconfirmed');
  assert.deepEqual(fake.requests.filter(r => r.method === 'POST').map(r => r.url), [
    '/api/v3/command/101/activate', '/api/v3/command/111/activate',
  ]);
});

export {};
