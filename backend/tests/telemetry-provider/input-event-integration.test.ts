const assert = require('node:assert/strict');
const test = require('node:test');
const { SimConnectTelemetryProvider } = require('../../telemetry-provider/simconnect-telemetry-provider');
const { LvarSidecarBridge } = require('../../telemetry-provider/lvar-sidecar-bridge');
const { createAircraftIntegrationRegistry, defaultAircraftIntegrationRegistry } = require('../../aircraft/integration-engine');

// Synthetic definition isolates transport confirmation from aircraft mappings.
const adapterId = 'native-input-test';
const profileKey = 'bundled/msfs/native-input-test';
const aircraft = 'SimObjects\\Airplanes\\native-input-test\\aircraft.CFG';
const definition: any = {
  id: adapterId, aircraft: { vendor: 'Fixture', family: 'Native' },
  trustedProfileKeys: [profileKey], presentation: { templateId: adapterId },
  fields: { 'lights.beacon': { id: 'lights.beacon', sources: [{
    route: { type: 'lvar', name: 'L:FIXTURE_BEACON', unit: 'Number' },
    decode: { type: 'boolean', trueValues: [0], falseValues: [1] },
  }] } },
  actions: { 'lights.beacon.on': { id: 'lights.beacon.on', verification: 'untested',
    guard: { groupId: 'nativeInput.beacon', cooldownMs: 1, retry: 'never' },
    routes: [{ id: 'beacon.native', transport: 'input-event', inputEvent: 'FIXTURE_BEACON', value: 0,
      readback: { fieldId: 'lights.beacon', expectedValue: true, timeoutMs: 15, freshness: 'field' } }],
  } },
};
definition.actions['lights.beacon.conditional'] = structuredClone(definition.actions['lights.beacon.on']);
definition.actions['lights.beacon.conditional'].id = 'lights.beacon.conditional';
definition.actions['lights.beacon.conditional'].routes[0].id = 'beacon.conditional.native';
definition.actions['lights.beacon.conditional'].routes[0].precondition = {
  fieldId: 'lights.beacon', expectedValue: false, freshness: 'field',
};
defaultAircraftIntegrationRegistry.register(definition);

function fixture(options: any = {}) {
  const provider = new SimConnectTelemetryProvider();
  provider._connected = true;
  provider._lastDetectedAircraftTitle = aircraft;
  let current = true;
  const stamp = Date.now() - 200;
  const snapshot: any = { profileId: profileKey, status: 'connected', inputEventsAvailable: true,
    snapshotSequence: 1, values: { beacon: 1 }, updatedAt: new Date(stamp).toISOString(),
    valueUpdatedAt: { beacon: new Date(stamp).toISOString() } };
  const calls = [];
  const bridge: any = {
    _started: true, getSnapshot: () => snapshot,
    sendInputEvent: async (...args) => {
      calls.push(args);
      if (options.reject) return { ok: false, error: 'input_event_not_found' };
      if (!options.noChange) {
        snapshot.values.beacon = 0;
        snapshot.snapshotSequence++;
        snapshot.updatedAt = new Date().toISOString();
        if (!options.staleField) snapshot.valueUpdatedAt.beacon = snapshot.updatedAt;
      }
      if (options.changeAircraft) current = false;
      return { ok: true, sendId: 42 };
    },
    findRecentSimConnectException: (ids, since) => {
      assert.deepEqual(ids, [42]); assert.equal(typeof since, 'number');
      return options.exception ? { sendId: 42, exception: 3 } : null;
    },
  };
  provider._getActiveAircraftIntegrationConfig = (key, id, revision) => (
    current && key === profileKey && id === adapterId && revision === 7
      ? { profileKey, integrationId: adapterId, profileRevision: 7 } : null
  );
  provider._getAircraftIntegrationFieldConfig = () => ({ id: 'lights.beacon',
    source: { type: 'lvar', key: 'beacon' }, decode: { type: 'boolean', trueValues: [0], falseValues: [1] } });
  const execute = (request = {}) => provider._executeAircraftIntegrationAction(bridge,
    { type: 'aircraft-integration', name: adapterId }, 'simconnect',
    { profileKey, profileRevision: 7, request: { actionId: 'lights.beacon.on', ...request } });
  return { provider, snapshot, bridge, calls, execute };
}

test('a personal button releases once on the original aircraft even if its panel disconnects', async () => {
  for (const type of ['lvar', 'input-event']) {
    const { provider, bridge, calls } = fixture();
    provider._lvarBridge = bridge;
    provider._ensureControlWriteBridge = async () => bridge;
    provider._getActiveAircraftControlProfileGeneration = () => ({ profileKey, profileRevision: 7 });
    bridge.setNamedVar = async action => { calls.push([action.name, action.value]); return { ok: true }; };
    const name = type === 'lvar' ? 'L:FIXTURE_CALL' : 'FIXTURE_CALL';
    const result = await provider.executeAircraftControlAction({ type, name, value: 2 }, {
      profileKey, profileRevision: 7, releaseValue: 0,
      validateContext: () => calls.length ? { code: 'auth_required' } : null,
    });
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.deepEqual(calls, [2, 0].map(value => type === 'lvar' ? [name, value] : [name, value, aircraft]));
  }
});

test('a rejected press or aircraft change cannot send a release to another aircraft', async () => {
  for (const reject of [true, false]) {
    const { provider, bridge, calls } = fixture({ reject });
    provider._lvarBridge = bridge;
    provider._ensureControlWriteBridge = async () => bridge;
    provider._getActiveAircraftControlProfileGeneration = () => ({ profileKey, profileRevision: 7 });
    const write = bridge.sendInputEvent;
    bridge.sendInputEvent = async (...args) => {
      const ack = await write(...args);
      if (!reject) provider._lastDetectedAircraftTitle = 'Other\\aircraft.cfg';
      return ack;
    };
    const result = await provider.executeAircraftControlAction({ type: 'input-event', name: 'FIXTURE_CALL', value: 1 },
      { profileKey, profileRevision: 7, releaseValue: 0 });
    assert.equal(result.code, reject ? 'action_failed' : 'stale_profile');
    assert.deepEqual(calls, [['FIXTURE_CALL', 1, aircraft]]);
  }
});

function personalFixture(type = 'input-event', expectedValue: boolean | number = true) {
  const { provider, bridge, calls, snapshot } = fixture();
  const generation = { profileKey, profileRevision: 7 };
  const readback = { fieldId: 'userControl.value0', expectedValue, timeoutMs: 15, freshness: 'field' };
  // The personal decoder deliberately disagrees with the trusted beacon field.
  const config = { ...generation, integrationId: adapterId, fields: [{
    id: readback.fieldId, source: { type: 'lvar', key: 'beacon' },
    decode: typeof expectedValue === 'number' ? { type: 'number' }
      : { type: 'boolean', trueValues: [1], falseValues: [0] },
  }] };
  provider._lvarConfig = { aircraftSpecific: config };
  provider._lvarBridge = bridge;
  provider._ensureControlWriteBridge = async () => provider._lvarBridge;
  provider._getActiveAircraftControlProfileGeneration = () => generation;
  provider._getActiveAircraftIntegrationConfig = (key, id, revision) =>
    key === profileKey && id === adapterId && revision === generation.profileRevision ? config : null;
  provider._getAircraftIntegrationFieldConfig = () => assert.fail('personal readback used a trusted field');
  snapshot.values.beacon = expectedValue ? 0 : 1;
  const name = type === 'lvar' ? 'L:FIXTURE_BEACON' : 'FIXTURE_BEACON';
  const execute = () => provider.executeAircraftControlAction({ type, name, value: Number(expectedValue) }, {
    profileKey, profileRevision: config.profileRevision, request: { control: 'user-control' }, personalReadback: readback,
  });
  function publish(value = Number(expectedValue), at = Date.now() + 2) {
    snapshot.values.beacon = value;
    snapshot.snapshotSequence++;
    snapshot.updatedAt = snapshot.valueUpdatedAt.beacon = new Date(at).toISOString();
  }
  const f = { provider, bridge, calls, snapshot, generation, config, readback, execute, publish,
    respond: async () => { publish(); } };
  bridge.sendInputEvent = async (...args) => {
    calls.push(args);
    await f.respond();
    return { ok: true };
  };
  bridge.setNamedVar = async action => {
    calls.push([action.name, action.value]);
    await f.respond();
    return { ok: true };
  };
  return f;
}

test('personal writes confirm the local decoded field, including false and numeric zero', async () => {
  for (const type of ['input-event', 'lvar']) {
    for (const expected of [true, false, 0]) {
      const f = personalFixture(type, expected);
      const result = await f.execute();
      assert.equal(result.ok, true, JSON.stringify(result));
      assert.equal(result.confirmed, true);
      assert.deepEqual(f.calls, [type === 'lvar'
        ? ['L:FIXTURE_BEACON', Number(expected)] : ['FIXTURE_BEACON', Number(expected), aircraft]]);
    }
  }
});

test('personal readback requires a fresh local baseline before any write', async () => {
  for (const change of [
    f => { f.config.fields = []; },
    f => { f.readback.fieldId = 'lights.beacon'; },
    f => { delete f.snapshot.values.beacon; },
    f => { delete f.snapshot.valueUpdatedAt.beacon; },
    f => { f.snapshot.valueUpdatedAt.beacon = new Date(Date.now() - 60_000).toISOString(); },
  ]) {
    const f = personalFixture();
    change(f);
    const result = await f.execute();
    assert.equal(result.ok, false);
    assert.equal(result.code, 'readback_unavailable');
    assert.deepEqual(f.calls, []);
  }
});

test('personal ACK needs a newer matching field and sequence after dispatch, without retry', async t => {
  for (const scenario of ['ack only', 'wrong value', 'old sequence', 'old field', 'before dispatch', 'at dispatch']) {
    const f = personalFixture();
    const previous = f.snapshot.valueUpdatedAt.beacon;
    const now = Date.now();
    const clock = scenario === 'at dispatch' ? t.mock.method(Date, 'now', () => now) : null;
    f.respond = async () => {
      clock?.mock.restore();
      if (scenario === 'ack only') return;
      f.publish(scenario === 'wrong value' ? 0 : 1);
      if (scenario === 'old sequence') f.snapshot.snapshotSequence--;
      if (scenario === 'old field') f.snapshot.valueUpdatedAt.beacon = previous;
      if (scenario === 'before dispatch') f.snapshot.valueUpdatedAt.beacon = new Date(now - 1).toISOString();
      if (scenario === 'at dispatch') f.snapshot.valueUpdatedAt.beacon = new Date(now).toISOString();
    };
    const result = await f.execute();
    assert.equal(result.ok, false, scenario);
    assert.equal(result.code, 'readback_timeout', scenario);
    assert.equal(result.confirmed, false, scenario);
    assert.equal(result.transportAcknowledged, true, scenario);
    assert.equal(f.calls.length, 1, scenario);
  }
});

test('a newer matching personal reading cannot hide rejection of the acknowledged Input Event', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const sendId of [42, 43]) {
    const f = personalFixture();
    f.readback.timeoutMs = 1500;
    f.snapshot.values.beacon = 1; // Already on, and the aircraft continues reporting it.
    const native = new LvarSidecarBridge();
    f.bridge.findRecentSimConnectException = native.findRecentSimConnectException.bind(native);
    f.bridge.sendInputEvent = async (...args) => {
      f.calls.push(args);
      return { ok: true, sendId: 42 };
    };
    const pending = f.execute();
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(f.calls.length, 1);
    native._onStdout(JSON.stringify({ type: 'exception', exception: 3, sendId, index: 1 }) + '\n');
    f.publish();
    t.mock.timers.tick(150);
    const result = await pending;
    assert.equal(result.transportAcknowledged, true);
    assert.equal(result.code, sendId === 42 ? 'simconnect_exception' : 'executed');
    assert.equal(result.ok, sendId !== 42);
    assert.equal(result.confirmed, sendId !== 42);
    assert.equal(f.calls.length, 1);
  }
});

test('a sidecar reconnect between polls retires the personal wait even on the same aircraft', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = personalFixture();
  f.readback.timeoutMs = 1500;
  const bridge = new LvarSidecarBridge();
  f.provider._lvarBridge = bridge;
  bridge.isEnabled = () => false;
  bridge.setSubscriptions([{ key: 'beacon', expression: '(L:FIXTURE_BEACON)' }], profileKey);
  bridge._started = true;
  const receive = message => bridge._onStdout(JSON.stringify(message) + '\n');
  const publish = (beacon, time) => {
    const timestampIso = new Date(time).toISOString();
    receive({ type: 'snapshot', subscriptionGeneration: 1, values: { beacon }, timestampIso,
      valueUpdatedAt: { beacon: timestampIso } });
  };
  const connect = () => {
    receive({ type: 'status', state: 'connected' });
    receive({ type: 'inputEventStatus', available: true });
    receive({ type: 'status', state: 'subscriptions_updated', subscriptionGeneration: 1 });
  };
  connect();
  publish(0, Date.now() - 200);
  bridge.sendInputEvent = async (...args) => {
    f.calls.push(args);
    if (f.calls.length === 2) publish(1, Date.now() + 5);
    return { ok: true, sendId: 42 };
  };
  const pending = f.execute();
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(f.calls.length, 1);
  receive({ type: 'status', state: 'disconnected' });
  connect();
  publish(1, Date.now() + 1);
  t.mock.timers.tick(150);
  const result = await pending;
  assert.equal(result.ok, false);
  assert.equal(result.confirmed, false);
  assert.equal(result.transportAcknowledged, true);
  assert.equal(f.calls.length, 1);
  publish(0, Date.now() - 1);
  assert.equal((await f.execute()).confirmed, true);
  assert.equal(f.calls.length, 2);
});

test('a deferred personal ACK cannot confirm across an aircraft, revision or bridge change', async () => {
  for (const change of ['aircraft', 'revision', 'bridge']) {
    const f = personalFixture(change === 'bridge' ? 'lvar' : 'input-event');
    let resume: () => void;
    const deferred = new Promise<void>(resolve => { resume = resolve; });
    const respond = f.respond;
    f.respond = async () => { await deferred; f.publish(); };
    const pending = f.execute();
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(f.calls.length, 1);
    if (change === 'aircraft') f.provider._lastDetectedAircraftTitle = 'Other\\aircraft.cfg';
    if (change === 'revision') f.generation.profileRevision++;
    if (change === 'bridge') f.provider._lvarBridge = { ...f.bridge };
    resume();
    const stale = await pending;
    assert.equal(stale.ok, false, change);
    assert.equal(stale.code, 'stale_profile', change);
    assert.equal(f.calls.length, 1, change);

    f.provider._lastDetectedAircraftTitle = aircraft;
    f.generation.profileRevision = f.config.profileRevision = 8;
    f.respond = respond;
    f.publish(0, Date.now() - 1);
    const retry = await f.execute();
    assert.equal(retry.ok, true, JSON.stringify(retry));
    assert.equal(retry.confirmed, true);
    assert.equal(f.calls.length, 2);
  }
});

// Rust updates the path or TITLE before the core can publish a new profile.
// Deliberately keep the old token current while the identity timer is pending.
function beginAircraftTransition(provider, change: string) {
  provider._lastDetectedAircraftDisplayName = 'Fixture Standard';
  if (change === 'AircraftLoaded') {
    provider._handleRustSystemState({ name: change, string: 'SimObjects\\Airplanes\\Other\\aircraft.CFG' });
    assert.ok(provider._rustAircraftChangedTimer);
  } else {
    provider._handleRustAircraftTitleReadback('Fixture Cargo', new Date().toISOString());
    assert.ok(provider._rustTitleFallbackTimer);
  }
}

function directWrite(f, type = 'input-event', options = {}) {
  const name = type === 'lvar' ? 'L:FIXTURE_BEACON' : 'FIXTURE_BEACON';
  return f.provider.executeAircraftControlAction({ type, name, value: 1 }, {
    ...f.generation, request: { control: 'user-control' }, ...options,
  });
}

test('the first TITLE for a confirmed aircraft path keeps a pending personal write current', async () => {
  const f = personalFixture();
  f.respond = async () => {
    f.provider._handleRustAircraftTitleReadback('Fixture Standard', new Date().toISOString());
    f.publish();
  };
  const result = await f.execute();
  assert.equal(result.ok, true);
  assert.equal(result.confirmed, true);
  assert.deepEqual(f.calls, [['FIXTURE_BEACON', 1, aircraft]]);
});

test('pending Rust identity changes block direct controls with or without personal confirmation', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const change of ['AircraftLoaded', 'TITLE']) {
    const f = personalFixture('lvar');
    beginAircraftTransition(f.provider, change);
    for (const send of [f.execute, () => directWrite(f)]) {
      const result = await send();
      assert.equal(result.code, 'stale_profile', change);
      assert.equal(result.ok, false);
    }
    assert.deepEqual(f.calls, []);
  }
});

test('a direct control rechecks Rust identity after waiting for its bridge', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const change of ['AircraftLoaded', 'TITLE']) {
    const f = personalFixture();
    let ready: () => void;
    f.provider._ensureControlWriteBridge = () => new Promise(resolve => { ready = () => resolve(f.bridge); });
    const pending = directWrite(f);
    await new Promise<void>(resolve => setImmediate(resolve));
    beginAircraftTransition(f.provider, change);
    ready();
    const result = await pending;
    assert.equal(result.code, 'stale_profile', change);
    assert.equal(result.ok, false);
    assert.deepEqual(f.calls, []);
  }
});

test('direct writes stop if telemetry disconnects or MSFS stops while the bridge starts', async () => {
  for (const transition of ['disconnect', 'SimStop']) {
    const f = personalFixture();
    const ensure = f.provider._ensureControlWriteBridge;
    let ready: () => void;
    f.provider._ensureControlWriteBridge = () => new Promise(resolve => { ready = () => resolve(f.bridge); });
    // The core still has the previous live frame. The provider already knows it is stale.
    const pending = directWrite(f, 'lvar', { validateContext: () => null });
    await new Promise<void>(resolve => setImmediate(resolve));
    if (transition === 'disconnect') f.provider._handleRustSimvarStatus({ status: 'disconnected' });
    else f.provider._handleRustSystemEvent({ name: 'SimStop' });
    ready();
    const result = await pending;
    assert.equal(result.code, 'stale_connection', transition);
    assert.equal(result.ok, false);
    assert.notEqual(result.executionStarted, true);
    assert.deepEqual(f.calls, []);

    f.provider._ensureControlWriteBridge = ensure;
    if (transition === 'disconnect') f.provider._handleRustSimvarStatus({ status: 'running' });
    else f.provider._handleRustSystemEvent({ name: 'SimStart' });
    assert.equal((await directWrite(f, 'lvar')).ok, true);
    assert.deepEqual(f.calls, [['L:FIXTURE_BEACON', 1]]);
  }
});

test('direct writes without readback reject an ACK from the previous aircraft', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const type of ['lvar', 'input-event']) {
    const f = personalFixture();
    let acknowledge: () => void;
    f.respond = () => new Promise<void>(resolve => { acknowledge = resolve; });
    const pending = directWrite(f, type);
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(f.calls.length, 1);
    beginAircraftTransition(f.provider, 'AircraftLoaded');
    acknowledge();
    const result = await pending;
    assert.equal(result.code, 'stale_profile', type);
    assert.equal(result.ok, false);
    assert.equal(result.executionStarted, true);
    assert.equal(f.calls.length, 1);
  }
});

test('a subscription refresh preserves direct writes, but a lost native API or bridge blocks them', async () => {
  const f = personalFixture();
  f.snapshot.status = 'connecting';
  assert.equal((await directWrite(f)).ok, true);
  f.snapshot.inputEventsAvailable = false;
  assert.equal((await directWrite(f)).code, 'input_event_transport_unavailable');
  assert.equal((await directWrite(f, 'lvar')).ok, true);
  f.snapshot.status = 'disconnected';
  assert.equal((await directWrite(f, 'lvar')).code, 'stale_connection');
  assert.equal(f.calls.length, 2);
});

test('a late button release ACK cannot report success after disconnection or repeat the pulse', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const type of ['lvar', 'input-event']) {
    const f = personalFixture();
    let acknowledgeRelease: () => void;
    f.respond = async () => {
      if (f.calls.length === 2) await new Promise<void>(resolve => { acknowledgeRelease = resolve; });
    };
    const pending = directWrite(f, type, { releaseValue: 0 });
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(f.calls.length, 1);
    t.mock.timers.tick(150);
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(f.calls.length, 2);
    f.provider._handleRustSimvarStatus({ status: 'disconnected' });
    acknowledgeRelease();
    const result = await pending;
    assert.equal(result.code, 'stale_connection', type);
    assert.equal(result.ok, false);
    assert.equal(result.executionStarted, true);
    assert.deepEqual(f.calls.map(call => call[1]), [1, 0]);
  }
});

test('a pending Rust TITLE change invalidates a deferred personal ACK before the profile changes', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = personalFixture();
  let acknowledge: () => void;
  f.respond = () => new Promise<void>(resolve => { acknowledge = resolve; });
  const pending = f.execute();
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(f.calls.length, 1);
  beginAircraftTransition(f.provider, 'TITLE');
  f.publish();
  acknowledge();
  const result = await pending;
  assert.equal(result.code, 'stale_profile');
  assert.equal(result.ok, false);
  assert.equal(result.confirmed, false);
  assert.equal(f.calls.length, 1);
});

test('a pending Rust TITLE change cannot release a button on the next aircraft', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const type of ['input-event', 'lvar']) {
    const f = personalFixture();
    const pending = directWrite(f, type, { releaseValue: 0 });
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(f.calls.length, 1);
    beginAircraftTransition(f.provider, 'TITLE');
    t.mock.timers.tick(150);
    const result = await pending;
    assert.equal(result.code, 'stale_profile', type);
    assert.equal(result.ok, false);
    assert.equal(f.calls.length, 1);
  }
});

test('a settled TITLE permits current LVars but Input Events wait for AircraftLoaded path confirmation', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = personalFixture();
  beginAircraftTransition(f.provider, 'TITLE');
  t.mock.timers.tick(1000);
  assert.equal(f.provider._rustTitleFallbackTimer, null);
  assert.equal(f.provider._rustTitleFallbackNeedsPathConfirmation, true);
  f.generation.profileRevision = f.config.profileRevision = 8;
  assert.equal((await directWrite(f)).code, 'stale_profile');
  assert.deepEqual(f.calls, []);
  assert.equal((await directWrite(f, 'lvar')).ok, true);
  f.provider._handleRustSystemState({ name: 'AircraftLoaded', string: aircraft });
  assert.equal(f.provider._rustTitleFallbackNeedsPathConfirmation, false);
  f.generation.profileRevision = f.config.profileRevision = 9;
  assert.equal((await directWrite(f)).ok, true);
  assert.deepEqual(f.calls, [['L:FIXTURE_BEACON', 1], ['FIXTURE_BEACON', 1, aircraft]]);
});

test('native integration routes require a fixed finite payload and independent dated readback', () => {
  for (const value of [0, -1, 1]) {
    const candidate = structuredClone(definition);
    candidate.actions['lights.beacon.on'].routes[0].value = value;
    assert.doesNotThrow(() => createAircraftIntegrationRegistry([candidate]));
  }
  for (const patch of [
    { value: undefined }, { value: NaN }, { value: Infinity }, { value: '0' }, { value: true },
    { inputEvent: 'A'.repeat(64) }, { inputEvent: 'INVALID\0NAME' }, { inputEvent: 'B:EVENT (>L:VAR)' },
    { readback: undefined }, { confirmation: 'transport-acknowledged' }, { parameters: [1] },
    { readback: { fieldId: 'lights.beacon', expectedValue: true, timeoutMs: 15 } },
    { precondition: { fieldId: 'lights.beacon', expectedValue: false } },
    { precondition: { fieldId: 'unknown.field', expectedValue: false, freshness: 'field' } },
    { precondition: { fieldId: 'lights.beacon', expectedValue: false, freshness: 'field', code: 'unsafe' } },
  ]) {
    const candidate = structuredClone(definition);
    Object.assign(candidate.actions['lights.beacon.on'].routes[0], patch);
    assert.throws(() => createAircraftIntegrationRegistry([candidate]));
  }
});

test('native integration preserves payload zero and exact AircraftLoaded identity, then confirms fresh state', async () => {
  const f = fixture();
  const result = await f.execute();
  assert.deepEqual(f.calls, [['FIXTURE_BEACON', 0, aircraft]]);
  assert.equal(result.ok, true);
  assert.equal(result.confirmedValue, true);
  assert.equal(result.transportMode, 'input-event');
  assert.equal(result.transportAcknowledged, undefined);
});

test('live bridge native support is advertised to the catalogue as well as the executor', () => {
  const f = fixture(); f.provider._lvarBridge = f.bridge;
  for (const [started, available] of [[true, true], [true, false], [false, true]]) {
    f.bridge._started = started; f.snapshot.inputEventsAvailable = available;
    const advertised = f.provider.getAircraftControlCapabilities();
    assert.equal(advertised.integrationTransports['input-event'], started && available);
    assert.equal(advertised.actionTypes.includes('input-event'), started && available);
    assert.equal(f.provider._getAircraftIntegrationTransportCapabilities(f.bridge)['input-event'], started && available);
  }
});

test('native integration refuses unavailable transport, title-only identity, client values and stale baseline', async () => {
  const cases = [
    { change: f => { f.snapshot.inputEventsAvailable = false; }, code: 'aircraft_integration_transport_unavailable' },
    { change: f => { f.bridge._started = false; }, code: 'aircraft_integration_transport_unavailable' },
    { change: f => { f.provider._lastDetectedAircraftTitle = 'Aircraft title'; }, code: 'aircraft_identity_required' },
    { change: f => { f.snapshot.valueUpdatedAt.beacon = '2020-01-01T00:00:00.000Z'; }, code: 'aircraft_integration_readback_unavailable' },
    { change: () => {}, request: { value: 1 }, code: 'invalid_value' },
  ];
  for (const scenario of cases) {
    const f = fixture(); scenario.change(f);
    const result = await f.execute(scenario.request);
    assert.equal(result.code, scenario.code); assert.equal(result.ok, false);
    assert.equal(f.calls.length, 0);
  }
});

test('native integration same-state intent is a no-op, protecting toggle-only aircraft buttons', async () => {
  const f = fixture(); f.snapshot.values.beacon = 0;
  const result = await f.execute();
  assert.equal(result.ok, true); assert.equal(result.noOp, true);
  assert.equal(f.calls.length, 0);
});

test('native integration requires fresh matching prerequisite state before dispatch', async () => {
  for (const [mode, expectedCode] of [['wrong', 'aircraft_integration_precondition_failed'], ['stale', 'aircraft_integration_precondition_unavailable'], ['valid', 'executed']]) {
    const f = fixture();
    if (mode === 'wrong') f.snapshot.values.beacon = 0;
    if (mode === 'stale') f.snapshot.valueUpdatedAt.beacon = '2020-01-01T00:00:00.000Z';
    const result = await f.execute({ actionId: 'lights.beacon.conditional' });
    assert.equal(result.code, expectedCode);
    assert.equal(result.ok, mode === 'valid');
    assert.equal(f.calls.length, mode === 'valid' ? 1 : 0);
  }
});

test('native ACK cannot replace newer field confirmation, and failure never retries', async () => {
  for (const options of [{ noChange: true }, { staleField: true }, { reject: true }, { exception: true }, { changeAircraft: true }]) {
    const f = fixture(options); const result = await f.execute();
    assert.equal(result.ok, false);
    assert.equal(f.calls.length, 1);
    assert.equal(result.code, options.reject ? 'input_event_execution_failed'
      : options.exception ? 'aircraft_integration_simconnect_exception'
      : options.changeAircraft ? 'stale_profile' : 'aircraft_integration_readback_timeout');
    if (!options.reject) assert.equal(result.executionStarted, true);
  }
});

test('native SimVar confirmation requires a newer field sample, not an unrelated update', () => {
  const f = fixture();
  f.provider._getAircraftIntegrationFieldConfig = () => ({ id: 'controls.flaps',
    source: { type: 'simvar', name: 'FLAPS HANDLE INDEX' },
    decode: { type: 'enum', values: { 0: 'up', 1: '1' } } });
  const stamp = Date.now() - 200;
  const snapshot = { status: 'running', updatedAt: new Date(stamp).toISOString(),
    valueUpdatedAt: { flapsIndex: new Date(stamp).toISOString() } };
  f.provider._rustSimvarBridge = { getSnapshot: () => snapshot };
  f.provider._rustSimvarSnapshotSequence = 1;
  f.provider._data.flapsIndex = 0;
  const readback = { fieldId: 'controls.flaps', freshness: 'field', expectedValue: '1' };
  const context = { profileKey, adapterId, profileRevision: 7 };
  const capture = () => f.provider._captureAircraftIntegrationReadback(f.bridge, readback, context);
  const baseline = capture();
  assert.equal(baseline.fresh, true);
  f.provider._data.flapsIndex = 1;
  f.provider._rustSimvarSnapshotSequence++;
  snapshot.updatedAt = new Date().toISOString();
  assert.equal(f.provider._evaluateAircraftIntegrationReadback(capture(), readback, baseline).confirmed, false);
  snapshot.valueUpdatedAt.flapsIndex = snapshot.updatedAt;
  assert.equal(f.provider._evaluateAircraftIntegrationReadback(capture(), readback, baseline).confirmed, true);
  delete snapshot.valueUpdatedAt.flapsIndex;
  assert.equal(capture().fresh, false);
  snapshot.valueUpdatedAt.flapsIndex = snapshot.updatedAt;
  f.provider._connected = false;
  assert.equal(capture().fresh, false);
});

// Use bundled fields and the production decoder/subscription keys. These tests
// verify request semantics; they do not establish live aircraft response.
function mappedFixture(key, initial, options: any = {}) {
  const loader = require('../../aircraft/profiles/aircraft-profile-loader');
  loader.setActiveProfile(key);
  const config = loader.getAircraftSpecificConfig();
  const provider = new SimConnectTelemetryProvider(); provider._connected = true; provider._simRunning = true;
  provider._lastDetectedAircraftTitle = `SimObjects\\Airplanes\\${config.integrationId}\\aircraft.CFG`;
  provider._getActiveAircraftIntegrationConfig = () => config;
  const stamp = new Date(Date.now() - 100).toISOString();
  const snapshot: any = { profileId: key, status: 'running', inputEventsAvailable: true, snapshotSequence: 1,
    values: {}, valueUpdatedAt: {}, updatedAt: stamp,
    mobiflight: { connected: true, available: true, state: 'connected' } };
  const native: any = { status: 'running', valueUpdatedAt: { flaps: stamp }, updatedAt: stamp };
  provider._rustSimvarBridge = { getSnapshot: () => native }; provider._rustSimvarSnapshotSequence = 1;
  let tick = Date.now() - 100;
  const publish = (id, value, fresh = true) => {
    const field = config.confirmationFields.find(f => f.id === id);
    assert.ok(field, id);
    const time = new Date(++tick).toISOString();
    if (field.source.type === 'simvar') {
      assert.equal(field.source.name, 'FLAPS HANDLE PERCENT');
      provider._data.flaps = value; provider._rustSimvarSnapshotSequence++;
      if (fresh) native.valueUpdatedAt.flaps = time;
    } else {
      snapshot.values[field.source.key] = value; snapshot.snapshotSequence++;
      if (fresh) snapshot.valueUpdatedAt[field.source.key] = time;
    }
  };
  Object.entries(initial).forEach(([id, value]) => publish(id, value));
  const calls = [];
  const bridge: any = { _started: true, getSnapshot: () => snapshot,
    sendInputEvent: async (...args) => { calls.push(args); options.onWrite?.(publish, args); return { ok: true }; },
    sendEvent: async (...args) => { calls.push(args); options.onWrite?.(publish, args); return { ok: true }; },
    executeMobiFlightCode: async code => { calls.push(code); options.onWrite?.(publish, code); return { ok: true }; },
    setNamedVar: async () => { throw Error('No raw state writes'); },
  };
  const wait = provider._waitForAircraftIntegrationReadback.bind(provider);
  provider._waitForAircraftIntegrationReadback = (b, r, ...rest) => wait(b, { ...r, timeoutMs: 15 }, ...rest);
  const execute = (actionId, value = undefined) => provider._executeAircraftIntegrationAction(bridge,
    { name: config.integrationId }, 'test', { profileKey: key, profileRevision: config.profileRevision, request: { actionId, value } });
  return { provider, bridge, snapshot, config, calls, publish, execute };
}

function maxLightingFixture() {
  const { executeAircraftCommand } = require('../../aircraft/control/aircraft-control-service');
  const f = mappedFixture('bundled/msfs/microsoft-737-max-8', {
    'lights.taxi': 0, 'lights.wing': 0, 'lights.landingLeft': 0, 'lights.landingRight': 0,
  });
  // Use the active loader and real bridge session transitions. Keep the
  // published field values and the transport itself in memory.
  delete f.provider._getActiveAircraftIntegrationConfig;
  const bridge = new LvarSidecarBridge();
  bridge._started = true;
  bridge._snapshot = Object.assign(f.snapshot, { subscriptions: [] });
  bridge.sendInputEvent = f.bridge.sendInputEvent;
  bridge.sendEvent = f.bridge.sendEvent;
  f.provider._lvarBridge = bridge;
  f.provider._ensureControlWriteBridge = async () => bridge;
  const execute = (commandId: string, canExecute = () => true) => executeAircraftCommand(f.provider, { commandId, input: { value: true } }, {
    canExecute, requireStableSimState: true, simState: { simconnectConnected: true, inMenu: false },
  });
  return { ...f, bridge, execute };
}

for (const change of ['AircraftLoaded', 'panel revocation', 'telemetry reconnect', 'uninterrupted']) {
  test('A350 flood preset rechecks ownership between coordinated writes and preset steps after ' + change, async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { executeAircraftCommand } = require('../../aircraft/control/aircraft-control-service');
    const f = mappedFixture('bundled/msfs/inibuilds-a350-900', {});
    delete f.provider._getActiveAircraftIntegrationConfig;
    const { subscriptions } = require('../../aircraft/profiles/aircraft-profile-loader').getLvarConfig();
    const lights = f.config.confirmationFields.filter(field => field.id.startsWith('lighting.'));
    for (const field of lights) f.publish(field.id, 0);
    f.provider._lvarBridge = f.bridge;
    f.provider._ensureControlWriteBridge = async () => f.bridge;
    let acknowledge: () => void;
    f.bridge.setNamedVar = async ({ name, value }) => {
      f.calls.push(name);
      if (f.calls.length === 1) await new Promise<void>(resolve => { acknowledge = resolve; });
      const key = subscriptions.find(s => s.expression === '(' + name + ')').key;
      f.publish(lights.find(field => field.source.key === key).id, value);
      return { ok: true };
    };
    let granted = true;
    const pending = executeAircraftCommand(f.provider, { commandId: 'configuration.lighting.flood', input: { value: 50 } }, {
      canExecute: () => granted, requireStableSimState: true, simState: { simconnectConnected: true, inMenu: false },
    });
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.deepEqual(f.calls, ['L:INI_CKPT_LT_FLOOD']);
    if (change === 'AircraftLoaded') beginAircraftTransition(f.provider, change);
    if (change === 'panel revocation') granted = false;
    if (change === 'telemetry reconnect') {
      f.provider._handleRustSimvarStatus({ status: 'disconnected' });
      f.provider._handleRustSimvarStatus({ status: 'running' });
    }
    acknowledge();
    const result = await pending;
    if (change === 'uninterrupted') {
      assert.equal(result.ok, true, JSON.stringify(result));
      assert.equal(f.calls.length, 8);
    } else {
      assert.deepEqual(f.calls, ['L:INI_CKPT_LT_FLOOD']);
      assert.equal(result.ok, false);
      assert.equal(result.executionStarted, true);
      assert.equal(result.code, change === 'AircraftLoaded' ? 'stale_profile'
        : change === 'panel revocation' ? 'auth_required' : 'stale_connection');
    }
    assert.equal(f.provider._aircraftIntegrationActionsInFlight.size, 0);
  });
}

test('MAX taxi light ACK timeout reports a possible write and ignores a late reply', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = maxLightingFixture();
  delete f.bridge.sendInputEvent;
  f.bridge._proc = { stdin: { write(payload) { f.calls.push(JSON.parse(payload)); } } };
  const pending = f.execute('lights.taxi.set');
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].type, 'sendInputEvent');
  t.mock.timers.tick(4000);
  const result = await pending;
  assert.equal(result.ok, false);
  assert.equal(result.executionStarted, true);
  assert.notEqual(result.transportAcknowledged, true);
  assert.equal(f.provider._aircraftIntegrationActionsInFlight.size, 0);
  assert.equal(f.bridge._pendingRequests.size, 0);
  assert.equal(f.bridge._settlePendingRequest({
    type: 'sendInputEventAck', requestId: f.calls[0].requestId, ok: true,
  }), false);
  assert.equal(f.calls.length, 1);
});

test('MAX wing light confirmation cannot use a matching field after a simulator restart', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = maxLightingFixture();
  const pending = f.execute('lights.wing.set');
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(f.calls.length, 1);
  f.provider._handleRustSystemEvent({ name: 'SimStop' });
  f.provider._handleRustSystemEvent({ name: 'SimStart' });
  f.publish('lights.wing', 1);
  t.mock.timers.tick(15);
  const result = await pending;
  assert.equal(result.ok, false);
  assert.equal(result.code, 'stale_connection');
  assert.equal(result.executionStarted, true);
  assert.equal(f.calls.length, 1);
});

test('MAX taxi lights cannot use a replacement AircraftLoaded path while the bridge starts', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = maxLightingFixture();
  let ready: () => void;
  f.provider._ensureControlWriteBridge = () => new Promise(resolve => { ready = () => resolve(f.bridge); });
  const pending = f.execute('lights.taxi.set');
  await new Promise<void>(resolve => setImmediate(resolve));
  beginAircraftTransition(f.provider, 'AircraftLoaded');
  ready();
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.deepEqual(f.calls, []);
  const result = await pending;
  assert.equal(result.ok, false);
  assert.equal(result.code, 'stale_profile');
  assert.notEqual(result.executionStarted, true);
});

test('MAX taxi light confirmation cannot use a matching field after TITLE changes', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = maxLightingFixture();
  const pending = f.execute('lights.taxi.set');
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(f.calls.length, 1);
  beginAircraftTransition(f.provider, 'TITLE');
  f.publish('lights.taxi', 1);
  t.mock.timers.tick(15);
  const result = await pending;
  assert.equal(result.ok, false);
  assert.equal(result.code, 'stale_profile');
  assert.equal(result.executionStarted, true);
  assert.equal(f.calls.length, 1);
});

for (const change of ['TITLE', 'panel revocation', 'telemetry reconnect', 'sidecar reconnect', 'subscription refresh']) {
  test(`MAX coordinated landing lights check the active session after the first ACK (${change})`, async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const f = maxLightingFixture();
    const send = f.bridge.sendInputEvent;
    let acknowledge: () => void;
    f.bridge.sendInputEvent = async (...args) => {
      const ack = await send(...args);
      if (f.calls.length === 1) await new Promise<void>(resolve => { acknowledge = resolve; });
      f.publish(args[0] === 'LIGHTING_TAXI_LIGHT_GEAR' ? 'lights.taxi'
        : f.calls.length === 1 ? 'lights.landingLeft' : 'lights.landingRight', 1);
      return ack;
    };
    let granted = true;
    const pending = f.execute('lights.landing.set', () => granted);
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.deepEqual(f.calls.map(args => args[0]), ['LIGHTING_LANDING_LIGHT_FIXED_L']);
    if (change === 'TITLE') beginAircraftTransition(f.provider, 'TITLE');
    else if (change === 'panel revocation') granted = false;
    else if (change === 'telemetry reconnect') {
      f.provider._handleRustSimvarStatus({ status: 'disconnected' });
      f.provider._handleRustSimvarStatus({ status: 'running' });
    } else {
      const receive = message => f.bridge._onStdout(JSON.stringify(message) + '\n');
      receive({ type: 'status', state: change === 'sidecar reconnect' ? 'disconnected' : 'connecting' });
      receive({ type: 'status', state: 'connected' });
      receive({ type: 'inputEventStatus', available: true });
    }
    acknowledge();
    const result = await pending;
    if (change === 'subscription refresh') {
      assert.equal(result.ok, true);
      assert.deepEqual(f.calls.map(args => args[0]), ['LIGHTING_LANDING_LIGHT_FIXED_L', 'LIGHTING_LANDING_LIGHT_FIXED_R']);
      return;
    }
    assert.equal(result.ok, false);
    assert.equal(result.code, change === 'TITLE' ? 'stale_profile'
      : change === 'panel revocation' ? 'auth_required' : 'stale_connection');
    assert.equal(result.executionStarted, true);
    assert.equal(f.calls.length, 1);
    if (change !== 'TITLE') {
      f.publish('lights.taxi', 0);
      assert.equal((await f.execute('lights.taxi.set')).ok, true);
      assert.equal(f.calls[1][0], 'LIGHTING_TAXI_LIGHT_GEAR');
    }
  });
}

test('A350 cabin sign selectors read ON at the top and OFF at the bottom', async () => {
  for (const [selector, lvar, middle] of [['seatBelts', 'SEATBELTS_SWITCH', 'auto'],
    ['noSmoking', 'NO_SMOKING_SWITCH', 'auto'], ['noMobile', 'SIGNS_NO_MOBILE', 'auto'],
    ['emergencyExit', 'EMER_EXIT_SWITCH', 'arm']]) {
    const prefix = 'cabin.' + selector, field = prefix + 'Mode';
    for (const [raw, position] of ['on', middle, 'off'].entries()) {
      const f = mappedFixture('bundled/msfs/inibuilds-a350-900', { [field]: (raw + 1) % 3 }, {
        onWrite: publish => publish(field, raw),
      });
      const result = await f.execute(prefix + '.' + position);
      assert.equal(result.ok, true);
      assert.equal(result.confirmedValue, position);
      assert.deepEqual(f.calls, [raw + ' (>L:INI_' + lvar + ', Number)']);
    }
  }
});

test('A350 AP presses require fresh channel indications, suppress repeats and never retry an unconfirmed press', async () => {
  for (const variant of ['900', '1000']) for (const channel of [1, 2]) {
    const key = 'bundled/msfs/inibuilds-a350-' + variant;
    const field = 'flightGuidance.ap' + channel;
    const other = 'flightGuidance.ap' + (3 - channel);
    for (const target of [true, false]) {
      const action = field + (target ? '.on' : '.off');
      const same = mappedFixture(key, { [field]: Number(target) });
      assert.equal((await same.execute(action)).ok, true);
      assert.equal(same.calls.length, 0);
      const missing = mappedFixture(key, { [other]: Number(!target) });
      assert.equal((await missing.execute(action)).ok, false);
      assert.equal(missing.calls.length, 0);
      for (const match of [true, false]) {
        const f = mappedFixture(key, { [field]: Number(!target) }, {
          onWrite: publish => publish(match ? field : other, Number(target)),
        });
        assert.equal((await f.execute(action)).ok, match);
        assert.equal(f.calls.length, 1);
        assert.deepEqual(f.calls[0].slice(0, 2), ['AIRLINER_FCU_AP_' + channel, 1]);
      }
    }
  }
});

test('A380 FCU presses depend on power and independently confirmed button indications', async () => {
  const key = 'bundled/msfs/inibuilds-a380-800-rr', power = 'flightGuidance.powered';
  for (const [name, event, intent] of [
    ['ap1', 'FCU_AP_1', 'on'], ['ap2', 'FCU_AP_2', 'on'],
    ['localizer', 'FCU_LOC', 'on'], ['approach', 'FCU_APPR', 'on'],
    ['altitudeHold', 'FCU_ALT', 'engage'], ['autothrust', 'FCU_ATHR', 'press'],
    ['lsCaptain', 'EFIS_LS_LEFT', 'on'], ['lsFirstOfficer', 'EFIS_LS_RIGHT', 'on'],
    ['verticalViewCaptain', 'EFIS_VV_LEFT', 'on'], ['verticalViewFirstOfficer', 'EFIS_VV_RIGHT', 'on'],
    ['metricAltitude', 'FCU_METER', 'on'], ['trackFpa', 'FCU_TRK_FPA', 'trk'],
  ]) {
    const field = 'flightGuidance.' + name, action = field + '.' + intent;
    for (const initial of [{ [power]: 0, [field]: 0 }, { [power]: 1 }]) {
      const blocked = mappedFixture(key, initial);
      assert.equal((await blocked.execute(action)).ok, false, action);
      assert.equal(blocked.calls.length, 0);
    }
    if (intent !== 'press') {
      const alreadyActive = mappedFixture(key, { [power]: 1, [field]: 1 });
      assert.equal((await alreadyActive.execute(action)).ok, true, action);
      assert.equal(alreadyActive.calls.length, 0);
    }
    for (const match of [true, false]) {
      const fixture = mappedFixture(key, { [power]: 1, [field]: 0 }, {
        onWrite: publish => publish(match ? field : 'flightGuidance.flightDirector', 1),
      });
      assert.equal((await fixture.execute(action)).ok, match, action);
      assert.equal(fixture.calls.length, 1);
      assert.deepEqual(fixture.calls[0].slice(0, 2), ['AIRLINER_' + event, 1]);
    }
  }
});

test('A380 FCU follows observed AP and LOC/APPR transfers without synthesizing the other lamp', async () => {
  const key = 'bundled/msfs/inibuilds-a380-800-rr';
  for (const [first, second, dual] of [
    ['ap1', 'ap2', false],
    ['ap1', 'ap2', true],
    ['localizer', 'approach', false],
  ] as const) {
    const a = 'flightGuidance.' + first, b = 'flightGuidance.' + second;
    const f = mappedFixture(key, {
      'flightGuidance.powered': 1, 'flightGuidance.approach': Number(dual), [a]: 1, [b]: 0,
    }, {
      onWrite: publish => { publish(a, Number(dual)); publish(b, 1); },
    });
    const lamps = () => [a, b].map(fieldId => f.provider._captureAircraftIntegrationReadback(
      f.bridge, { fieldId, freshness: 'field' },
      { profileKey: key, adapterId: f.config.integrationId, profileRevision: f.config.profileRevision }).observed);
    assert.deepEqual(lamps(), [true, false]);
    assert.equal((await f.execute(b + '.on')).ok, true);
    assert.deepEqual(lamps(), [dual, true]);
    assert.equal(f.calls.length, 1);
  }
});

test('A380 RTO press requires ground contact and a known detent', async () => {
  for (const [ground, initial, allowed] of [[1,0,true], [1,2,false], [0,0,false]] as const) {
    const fixture = mappedFixture('bundled/msfs/inibuilds-a380-800-rr',
      { 'controls.onGround': ground, 'controls.autobrake': initial },
      { onWrite: publish => publish('controls.autobrake', 4) });
    assert.equal((await fixture.execute('controls.autobrake.rto')).ok, allowed);
    assert.equal(fixture.calls.length, Number(allowed));
  }
});

test('A350 reports the pedestal arm switch even when the standard spoiler flag disagrees', async () => {
  for (const variant of ['900', '1000']) for (const target of [true, false]) {
    const key = 'bundled/msfs/inibuilds-a350-' + variant, field = 'controls.spoilersArmed';
    const f = mappedFixture(key, { [field]: Number(!target) }, {
      onWrite: publish => publish(field, Number(target)),
    });
    f.provider._data.spoilersArmed = target;
    assert.equal((await f.execute(field + (target ? '.on' : '.off'))).ok, true);
    assert.equal(f.calls.length, 1);
    assert.deepEqual(f.calls[0].slice(0, 2), ['INI.SPOILERS_ARM_' + (target ? 'ON' : 'OFF'), 0]);
  }
});

test('A350 landing autobrake confirms system state, suppresses repeated toggles and refuses stale or unpowered state', async () => {
  const key = 'bundled/msfs/inibuilds-a350-1000';
  for (const state of [0, 1]) {
    const f = mappedFixture(key, { 'controls.autobrakeArmed': state, 'systems.busVoltage': 28 }, {
      onWrite: publish => publish('controls.autobrakeArmed', 1),
    });
    const result = await f.execute('controls.autobrake.arm');
    assert.equal(result.ok, true); assert.equal(f.calls.length, state === 1 ? 0 : 1);
    if (f.calls.length) assert.equal(f.calls[0][0], 'AIRLINER_LDG_AUTO_BRK');
  }
  for (const problem of ['stale', 'unknown', 'power', 'silent']) {
    const f = mappedFixture(key, { 'controls.autobrakeArmed': problem === 'unknown' ? 7 : 0,
      'systems.busVoltage': problem === 'power' ? 0 : 28 });
    if (problem === 'stale') Object.keys(f.snapshot.valueUpdatedAt).forEach(k => { f.snapshot.valueUpdatedAt[k] = '2000-01-01'; });
    const result = await f.execute('controls.autobrake.arm');
    assert.equal(result.ok, false, problem);
    assert.equal(f.calls.length, problem === 'silent' ? 1 : 0, problem);
  }
});

for (const [aircraft, field, source, positions] of [
  ['inibuilds-a350-900', 'controls.flapsHandle', 'flaps', [0, 25, 50, 75, 100]],
  ['inibuilds-a380-800-rr', 'controls.flaps', 'flapsIndex', ['up', '1', '2', '3', 'full']],
] as const) {
  test(`${aircraft} panel receives its own flap sample time, including UP and invalidation`, async () => {
    const { buildAircraftSpecificState } = require('../../aircraft/state/aircraft-specific-state');
    const { config, provider } = mappedFixture('bundled/msfs/' + aircraft, {});
    const now = Date.now();
    const stamp = new Date(now - 250).toISOString();
    const project = async (index, sampled, nowEpochMs = now) => {
      const updatedAt = new Date(nowEpochMs).toISOString();
      const native = { status: 'running', updatedAt,
        values: { flaps: index * 25, flapsIndex: index },
        valueUpdatedAt: { flaps: updatedAt, flapsIndex: updatedAt, [source]: sampled } };
      provider._rustSimvarBridge.getSnapshot = () => native;
      provider._handleRustSimvarSnapshot(native);
      const frame = await provider.nextFrame();
      return buildAircraftSpecificState({ frame, nowEpochMs, staleAfterMs: 2000,
        config: { ...config, fields: config.fields.filter(item => item.id === field) } });
    };
    for (const index of [1, 2, 3, 4, 0]) {
      const state = await project(index, stamp);
      assert.equal(state.values[field], positions[index]);
      assert.equal(state.valueUpdatedAt[field], stamp);
    }
    assert.deepEqual((await project(1, null)).unavailable, [field]);
    assert.deepEqual((await project(1, stamp, now + 3000)).unavailable, [field]);
    provider._resetTelemetryForAircraftChange('test');
    assert.deepEqual((await project(1, stamp)).unavailable, [field]);
  });
}

test('A350 flap targets confirm the selection ahead of surface travel, including UP zero', async () => {
  for (const target of [0, 50, 100]) {
    let current = 25;
    const f = mappedFixture('bundled/msfs/inibuilds-a350-900', { 'controls.flapsHandle': current, 'systems.busVoltage': 28 }, {
      onWrite: (publish, code) => { current += code.includes('_Inc') ? 25 : -25; publish('controls.flapsHandle', current); },
    });
    f.provider._data.flapsAngle = 0;
    const result = await f.execute('controls.flaps.set', target);
    assert.equal(result.ok, true); assert.equal(result.confirmedValue, target);
    assert.equal(f.calls.length, Math.abs(target - 25) / 25);
    assert.match(f.calls[0], /FLAPS NUM HANDLE POSITIONS.*B:AIRLINER_Flaps_(Inc|Dec)/);
  }
  const silent = mappedFixture('bundled/msfs/inibuilds-a350-900', { 'controls.flapsHandle': 25, 'systems.busVoltage': 28 });
  assert.equal((await silent.execute('controls.flaps.set', 100)).ok, false);
  assert.equal(silent.calls.length, 1, 'an unconfirmed step stops the remaining movement');
});

test('iniBuilds A380 gear uses its native handle, preserves ground inhibition and confirms selection only', async () => {
  for (const onGround of [1, 9, 0]) {
    const f = mappedFixture('bundled/msfs/inibuilds-a380-800-rr', {
      'controls.onGround': onGround, 'controls.gearHandleDown': 1,
    }, { onWrite: publish => publish('controls.gearHandleDown', 0) });
    const result = await f.execute('controls.gear.up');
    assert.equal(result.ok, onGround === 0); assert.equal(f.calls.length, onGround === 0 ? 1 : 0);
    if (f.calls.length) assert.deepEqual(f.calls[0].slice(0, 2), ['AIRLINER_MIP_LG_HANDLE', 0]);
  }
  const same = mappedFixture('bundled/msfs/inibuilds-a380-800-rr', { 'controls.onGround': 1, 'controls.gearHandleDown': 1 });
  assert.equal((await same.execute('controls.gear.down')).noOp, true); assert.equal(same.calls.length, 0);
});

export {};
