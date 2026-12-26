const assert = require('node:assert/strict');
const test = require('node:test');

const profileLoader = require('../../aircraft/profiles/aircraft-profile-loader');
const { executeAircraftCommand } = require('../../aircraft/control/aircraft-control-service');
const userSettings = require('../../core/settings/user-settings');
const { SimConnectTelemetryProvider } = require('../../telemetry-provider/simconnect-telemetry-provider');

const PMDG_737_PROFILE_KEY = 'bundled/msfs/pmdg-737';
const PMDG_737_PROFILE_REVISION = 11;
const PMDG_737_ADAPTER_ID = 'pmdg-737';

// Recorded 737-800 cockpit lever values, independently observed through all
// nine detents on 2026-10-06; see docs/PMDG-737-FLAPS-VALIDATION.md.
const FLAP_DETENTS = [
  ['up', 0], ['1', 10], ['2', 20], ['5', 30], ['10', 40],
  ['15', 50], ['25', 60], ['30', 70], ['40', 80],
] as const;
const PMDG_737_FAMILY = [
  'bundled/msfs/pmdg-737-600', 'bundled/msfs/pmdg-737-700',
  PMDG_737_PROFILE_KEY, 'bundled/msfs/pmdg-737-900',
];

async function withFlapFixture(profileKey, run) {
  const originalProfileKey = profileLoader.getActiveProfileId();
  try {
    profileLoader.setActiveProfile(profileKey);
    const profileRevision = profileLoader.getActiveProfileRevision();
    const config = profileLoader.getAircraftSpecificConfig();
    const field = config.confirmationFields.find((entry) => entry.id === 'flightControls.flapHandleIndex');
    assert.equal(field.source.type, 'lvar');
    const key = field.source.key;
    let timestamp = Date.now() - 100;
    const initialAt = new Date(timestamp).toISOString();
    const snapshot: any = { status: 'running', profileId: profileKey, snapshotSequence: 1,
      updatedAt: initialAt, valueUpdatedAt: { [key]: initialAt }, values: { [key]: 30 } };
    const provider = new SimConnectTelemetryProvider();
    provider._connected = true;
    provider._systemState = { sim: 1 };
    // The live reproduction started at flaps 5; standard index and needles
    // remained there after the lever had already reached the requested detent.
    provider._data = { userInput: true, flapsIndex: 3 };
    provider._rustSimvarSnapshotSequence = 1;
    provider._rustSimvarBridge = { getSnapshot: () => ({ status: 'running', updatedAt: initialAt }) };
    const sdkSnapshot = { adapterId: 'clientdata-manifest', status: 'running',
      snapshotSequence: 1, updatedAt: initialAt, normalized: { flaps: { needleLeft: 5, needleRight: 5 } } };
    provider._sdkBridge = { getSnapshot: () => sdkSnapshot, isDataConnected: () => true };
    const events: Array<{ name: string; value: number }> = [];
    const publish = (raw, freshField = true) => {
      snapshot.values[key] = raw;
      snapshot.snapshotSequence += 1;
      snapshot.updatedAt = new Date(++timestamp).toISOString();
      if (freshField) snapshot.valueUpdatedAt[key] = snapshot.updatedAt;
    };
    const fixture = { provider, snapshot, key, events, publish,
      onRelease: (name) => publish(FLAP_DETENTS[Number(name.slice(1)) - 76773][1]),
      async execute(value) {
        // Exercise independent requests without spending real time on cooldowns.
        provider._aircraftIntegrationActionLastAttemptAt.clear();
        return executeAircraftCommand(provider, {
          commandId: 'surfaces.flaps.set', input: { value }, profileKey, profileRevision,
        }, { profile: profileLoader.loadProfile(profileKey), profileRevision,
          requireProfileToken: true, capabilities: provider.getAircraftControlCapabilities() });
      },
    };
    const bridge = { getSnapshot: () => snapshot, async sendSdkEvent(name, value) {
      events.push({ name, value });
      if (value === 0x00020000) fixture.onRelease(name);
      return { ok: true };
    } };
    provider._lvarBridge = bridge;
    provider._ensureControlWriteBridge = async () => bridge;
    await run(fixture);
  } finally {
    profileLoader.setActiveProfile(originalProfileKey);
  }
}

test('all PMDG 737 profiles confirm exact flap selections while the surfaces and standard index lag', async () => {
  for (const profileKey of PMDG_737_FAMILY) {
    await withFlapFixture(profileKey, async ({ execute, events, provider }) => {
      for (const [index, [value]] of FLAP_DETENTS.entries()) {
        const before = events.length;
        const result = await execute(value);
        assert.equal(result.ok, true, `${profileKey} flaps ${value}: ${result.error}`);
        assert.equal(result.confirmedValue, index);
        assert.deepEqual(events.slice(before), [
          { name: `#${76773 + index}`, value: 0x20000000 },
          { name: `#${76773 + index}`, value: 0x00020000 },
        ]);
      }
      assert.equal(provider._data.flapsIndex, 3, 'confirmation must not wait for standard index');
      assert.equal((await execute('40')).noOp, true, 'fresh lever selection avoids duplicate writes');
      assert.equal(events.length, 18);
      assert.equal((await execute('5')).ok, true);
      assert.equal(events.length, 20, 'return to 5 must dispatch even when lagging standard index is already 3');
    });
  }
});

test('PMDG 737 flap selection requires a fresh usable lever before writing or returning already-selected', async () => {
  for (const condition of ['missing', 'stale-field', 'invalid-detent', 'disconnected', 'paused', 'wrong-profile']) {
    await withFlapFixture(PMDG_737_PROFILE_KEY, async ({ execute, events, snapshot, key, provider }) => {
      if (condition === 'missing') delete snapshot.values[key];
      if (condition === 'stale-field') snapshot.valueUpdatedAt[key] = new Date(Date.now() - 60000).toISOString();
      // Deliberately invalid telemetry: do not round it into a valid detent.
      if (condition === 'invalid-detent') snapshot.values[key] = 31;
      if (condition === 'disconnected') provider._connected = false;
      if (condition === 'paused') provider._data.userInput = false;
      if (condition === 'wrong-profile') snapshot.profileId = 'bundled/msfs/generic';
      const result = await execute('5');
      assert.equal(result.ok, false, condition);
      assert.equal(result.code, condition === 'disconnected' || condition === 'paused'
        ? 'sim_state_blocked' : 'aircraft_integration_readback_unavailable', condition);
      assert.equal(events.length, 0, condition);
    });
  }
});

test('PMDG 737 flap selection never substitutes lagging standard state or unrelated fresh samples for lever confirmation', async () => {
  for (const condition of ['unchanged-lever', 'unchanged-field-timestamp']) {
    await withFlapFixture(PMDG_737_PROFILE_KEY, async (fixture) => {
      fixture.onRelease = () => {
        fixture.provider._data.flapsIndex = 1;
        fixture.provider._rustSimvarSnapshotSequence += 1;
        fixture.publish(condition === 'unchanged-lever' ? 30 : 10, condition === 'unchanged-lever');
      };
      const result = await fixture.execute('1');
      assert.equal(result.ok, false, condition);
      assert.equal(result.code, 'aircraft_integration_readback_timeout', condition);
      assert.equal(result.executionStarted, true);
      assert.equal(fixture.events.length, 2, 'one press/release, no retry after an accepted command');
    });
  }
});

async function withGearFixture(profileKey, run) {
  const originalProfileKey = profileLoader.getActiveProfileId();
  try {
    profileLoader.setActiveProfile(profileKey);
    const profileRevision = profileLoader.getActiveProfileRevision();
    const provider = new SimConnectTelemetryProvider();
    provider._connected = true;
    provider._systemState = { sim: 1 };
    provider._data = { userInput: true, gearLeft: 0, gearRight: 0, gearNose: 0 };
    const snapshot: any = { adapterId: 'clientdata-manifest', status: 'running',
      snapshotSequence: 1, updatedAt: new Date().toISOString(), normalized: { gear: { handle: 'up' } } };
    const events: Array<{ name: string; value: number }> = [];
    const fixture = { provider, snapshot, events, connected: true, exception: null as any,
      publish(value) {
        snapshot.normalized.gear.handle = value;
        snapshot.snapshotSequence += 1;
        snapshot.updatedAt = new Date().toISOString();
      },
      onEvent(name) {
        fixture.publish(name === 'GEAR_DOWN' ? 'down' : 'up');
        return { ok: true, sendId: 42 };
      },
      async execute(value) {
        provider._aircraftIntegrationActionLastAttemptAt.clear();
        return executeAircraftCommand(provider, {
          commandId: 'surfaces.gear.set', input: { value }, profileKey, profileRevision,
        }, { profile: profileLoader.loadProfile(profileKey), profileRevision,
          requireProfileToken: true, capabilities: provider.getAircraftControlCapabilities() });
      },
    };
    provider._sdkBridge = { getSnapshot: () => snapshot, isDataConnected: () => fixture.connected };
    const bridge = {
      _started: true,
      getSnapshot: () => ({ status: 'running' }),
      async sendEvent(name, value) {
        events.push({ name, value });
        return fixture.onEvent(name);
      },
      async setNamedVar() { throw new Error('Gear must not write an LVar'); },
      async sendSdkEvent() { throw new Error('Gear must not fall back to a numeric SDK event'); },
      findRecentSimConnectException(sendIds) { return sendIds.includes(42) ? fixture.exception : null; },
    };
    provider._lvarBridge = bridge;
    provider._ensureControlWriteBridge = async () => bridge;
    await run(fixture);
  } finally {
    profileLoader.setActiveProfile(originalProfileKey);
  }
}

test('all PMDG 737 profiles select gear DOWN and UP through standard events and confirm the SDK handle before travel completes', async () => {
  for (const profileKey of PMDG_737_FAMILY) {
    await withGearFixture(profileKey, async ({ execute, events, provider }) => {
      for (const target of ['down', 'up']) {
        const before = events.length;
        const result = await execute(target);
        assert.equal(result.ok, true, `${profileKey} ${target}: ${result.error}`);
        assert.equal(result.confirmedValue, target);
        assert.equal(result.transportAcknowledged, undefined);
        assert.deepEqual(events.slice(before), [{ name: target === 'down' ? 'GEAR_DOWN' : 'GEAR_UP', value: 0 }]);
        assert.equal(provider._data.gearLeft, target === 'down' ? 0 : 100,
          'handle confirmation must not wait for physical travel');
        assert.equal((await execute(target)).noOp, true);
        assert.equal(events.length, before + 1, 'already selected must not write again');
        // Realistic starting point for the next request: allow gear to finish travel.
        for (const key of ['gearLeft', 'gearRight', 'gearNose']) provider._data[key] = target === 'down' ? 100 : 0;
      }
    });
  }
});

test('PMDG 737 gear requires usable SDK handle telemetry before dispatch', async () => {
  for (const condition of ['missing', 'invalid', 'stopped', 'sdk-disconnected']) {
    await withGearFixture(PMDG_737_PROFILE_KEY, async (fixture) => {
      if (condition === 'missing') delete fixture.snapshot.normalized.gear.handle;
      // Deliberately invalid telemetry must never be interpreted as a selection.
      if (condition === 'invalid') fixture.snapshot.normalized.gear.handle = 'unknown';
      if (condition === 'stopped') fixture.snapshot.status = 'stopped';
      if (condition === 'sdk-disconnected') fixture.connected = false;
      const result = await fixture.execute('down');
      assert.equal(result.ok, false, condition);
      assert.equal(fixture.events.length, 0, condition);
    });
  }
});

test('PMDG 737 gear does not retry or accept unchanged or cached handle state after dispatch', async () => {
  for (const condition of ['unchanged-handle', 'unchanged-sequence', 'rejected']) {
    await withGearFixture(PMDG_737_PROFILE_KEY, async (fixture) => {
      fixture.onEvent = () => {
        if (condition === 'unchanged-handle') fixture.publish('up');
        if (condition === 'unchanged-sequence') fixture.snapshot.normalized.gear.handle = 'down';
        return { ok: condition !== 'rejected', sendId: 42 };
      };
      const result = await fixture.execute('down');
      assert.equal(result.ok, false, condition);
      assert.equal(result.code, condition === 'rejected'
        ? 'simconnect_sequence_execution_failed' : 'aircraft_integration_readback_timeout', condition);
      assert.equal(result.executionStarted, true, condition);
      assert.deepEqual(fixture.events, [{ name: 'GEAR_DOWN', value: 0 }]);
    });
  }
});

test('PMDG 737 gear never confirms a matching handle after SDK loss, profile change or a correlated SimConnect exception', async () => {
  for (const [condition, code] of [
    ['sdk-disconnected', 'sdk_transport_unavailable'],
    ['profile-changed', 'stale_profile'],
    ['simconnect-exception', 'aircraft_integration_simconnect_exception'],
  ]) {
    await withGearFixture(PMDG_737_PROFILE_KEY, async (fixture) => {
      fixture.onEvent = () => {
        fixture.publish('down');
        if (condition === 'sdk-disconnected') fixture.connected = false;
        if (condition === 'profile-changed') profileLoader.setActiveProfile('bundled/msfs/generic');
        if (condition === 'simconnect-exception') fixture.exception = { sendId: 42, exception: 1 };
        return { ok: true, sendId: 42 };
      };
      const result = await fixture.execute('down');
      assert.equal(result.ok, false, condition);
      assert.equal(result.code, code, condition);
      assert.equal(result.executionStarted, true, condition);
      assert.equal(fixture.events.length, 1, condition);
    });
  }
});

function stubPmdg737SdkIntegration(provider) {
  provider._connected = true;
  const fields = {
    'lights.beacon': {
      id: 'lights.beacon',
      source: {
        type: 'sdk',
        adapterId: 'clientdata-manifest',
        path: 'lights.beacon',
      },
      decode: { type: 'boolean', trueValues: [true], falseValues: [false] },
    },
    'afds.flightDirectorCaptain': {
      id: 'afds.flightDirectorCaptain',
      source: {
        type: 'sdk',
        adapterId: 'clientdata-manifest',
        path: 'automation.ap.flightDirector.left',
      },
      decode: { type: 'boolean', trueValues: [true], falseValues: [false] },
    },
    'afds.autothrottleArm': {
      id: 'afds.autothrottleArm',
      source: {
        type: 'sdk',
        adapterId: 'clientdata-manifest',
        path: 'automation.athr.armed',
      },
      decode: { type: 'boolean', trueValues: [true], falseValues: [false] },
    },
    'mcp.speed': {
      id: 'mcp.speed',
      source: {
        type: 'sdk',
        adapterId: 'clientdata-manifest',
        path: 'automation.ap.selected.iasMach',
      },
      decode: { type: 'number', precision: 2 },
    },
    'mcp.courseCaptainDeg': {
      id: 'mcp.courseCaptainDeg',
      source: {
        type: 'sdk',
        adapterId: 'clientdata-manifest',
        path: 'automation.ap.selected.courseLeftDeg',
      },
      decode: { type: 'number', precision: 0 },
    },
    'mcp.courseFirstOfficerDeg': {
      id: 'mcp.courseFirstOfficerDeg',
      source: {
        type: 'sdk',
        adapterId: 'clientdata-manifest',
        path: 'automation.ap.selected.courseRightDeg',
      },
      decode: { type: 'number', precision: 0 },
    },
    'flightControls.speedbrakeArmed': {
      id: 'flightControls.speedbrakeArmed',
      source: {
        type: 'sdk',
        adapterId: 'clientdata-manifest',
        path: 'spoilers.armed',
      },
      decode: { type: 'boolean', trueValues: [true], falseValues: [false] },
    },
    'gear.parkingBrake': {
      id: 'gear.parkingBrake',
      source: {
        type: 'sdk',
        adapterId: 'clientdata-manifest',
        path: 'brakes.parking',
      },
      decode: { type: 'boolean', trueValues: [true], falseValues: [false] },
    },
    'radios.nav1ActiveMhz': {
      id: 'radios.nav1ActiveMhz',
      source: {
        type: 'simvar',
        name: 'NAV ACTIVE FREQUENCY:1',
        path: 'nav1ActiveMhz',
      },
      decode: { type: 'number', precision: 2 },
    },
    'radios.nav2ActiveMhz': {
      id: 'radios.nav2ActiveMhz',
      source: {
        type: 'simvar',
        name: 'NAV ACTIVE FREQUENCY:2',
        path: 'nav2ActiveMhz',
      },
      decode: { type: 'number', precision: 2 },
    },
  };
  provider._getActiveAircraftIntegrationConfig = (profileKey, adapterId, profileRevision) => (
    profileKey === PMDG_737_PROFILE_KEY
    && adapterId === PMDG_737_ADAPTER_ID
    && profileRevision === PMDG_737_PROFILE_REVISION
      ? { profileKey, integrationId: adapterId, profileRevision }
      : null
  );
  provider._getAircraftIntegrationFieldConfig = (profileKey, adapterId, fieldId, profileRevision) => (
    profileKey === PMDG_737_PROFILE_KEY
    && adapterId === PMDG_737_ADAPTER_ID
    && profileRevision === PMDG_737_PROFILE_REVISION
      ? fields[fieldId] || null
      : null
  );
}

test('PMDG 737 SDK profile resolves without an app agreement or acceptance record', () => {
  const provider = new SimConnectTelemetryProvider();
  const originalProfileKey = profileLoader.getActiveProfile()?._qualifiedId || 'bundled/msfs/generic';
  const originalIntegrations = userSettings.settings.integrations;

  try {
    profileLoader.setActiveProfile(PMDG_737_PROFILE_KEY);
    for (const integrations of [undefined, {}, { pmdg737Sdk: { eulaAcceptedVersion: 'obsolete' } }]) {
      userSettings.settings.integrations = integrations;
      const resolved = provider._resolveActiveSdkProfile();
      assert.equal(resolved?.adapter?.id, 'clientdata-manifest');
      assert.equal(resolved?.profileSdk?.target?.channel, 'pmdg-737-ng3-clientdata');
      assert.equal(resolved?.profileSdk?.target?.connector, 'pmdg-737-ng3-clientdata');
      assert.equal(userSettings.settings.integrations, integrations, 'resolving the SDK never records acceptance');
    }
  } finally {
    userSettings.settings.integrations = originalIntegrations;
    profileLoader.setActiveProfile(originalProfileKey);
  }
});

test('PMDG SDK startup follows aircraft changes without agreement settings', async () => {
  const provider = new SimConnectTelemetryProvider();
  const originalProfileKey = profileLoader.getActiveProfile()?._qualifiedId || 'bundled/msfs/generic';
  const originalIntegrations = userSettings.settings.integrations;
  const targets: any[] = [];
  let starts = 0;
  const bridge = {
    _adapter: { id: 'clientdata-manifest' },
    _started: false,
    async start() { starts += 1; this._started = true; },
    connect(target) { targets.push(target); },
    async stop() { this._started = false; },
  };
  try {
    userSettings.settings.integrations = {};
    profileLoader.setActiveProfile('bundled/msfs/generic');
    await provider._initSdkBridge();
    assert.equal(provider._sdkBridge, null, 'generic aircraft does not start the SDK');

    provider._sdkBridge = bridge;
    const variants = profileLoader.listProfiles().filter((profile) => /^pmdg-(737|777)/.test(profile.id));
    assert.ok(variants.some((profile) => profile.id.startsWith('pmdg-737')));
    assert.ok(variants.some((profile) => profile.id.startsWith('pmdg-777')));
    for (const variant of variants) {
      profileLoader.setActiveProfile(`bundled/msfs/${variant.id}`);
      await provider._initSdkBridge();
      const connector = variant.id.startsWith('pmdg-737') ? 'pmdg-737-ng3-clientdata' : 'pmdg-777x-clientdata';
      assert.equal(targets.at(-1)?.connector, connector, variant.id);
      assert.equal(starts, 1, 'aircraft changes reuse the SDK bridge');
    }

    profileLoader.setActiveProfile('bundled/msfs/generic');
    await provider._initSdkBridge();
    assert.equal(targets.at(-1), null, 'leaving PMDG clears the SDK target');
    assert.equal(provider._sdkBridge, null);
    assert.equal(bridge._started, false);
    assert.deepEqual(userSettings.settings.integrations, {}, 'startup never creates acceptance records');
  } finally {
    await provider.stop();
    userSettings.settings.integrations = originalIntegrations;
    profileLoader.setActiveProfile(originalProfileKey);
  }
});

test('737 to Fenix to 737 waits for SDK shutdown and accepts only the new session', async t => {
  const { SdkBridge } = require('../../telemetry-provider/sdk-bridge');
  const provider = new SimConnectTelemetryProvider();
  provider._connected = true;
  const original = profileLoader.getActiveProfileId();
  const change = (id) => {
    assert.ok(profileLoader.setActiveProfile(id));
    return provider._initSdkBridge();
  };
  const publish = (bridge, courseLeftDeg) => bridge._onStdout(JSON.stringify({
    type: 'snapshot', normalized: { automation: { ap: { selected: { courseLeftDeg } } } }, timestampIso: new Date().toISOString(),
  }) + '\n');
  let starts = 0;
  t.mock.method(SdkBridge.prototype, 'start', async function () { this._started = true; starts++; });
  let finishStop;
  const stopped = new Promise<void>(resolve => { finishStop = resolve; });
  try {
    await change(PMDG_737_PROFILE_KEY);
    const first = provider._sdkBridge;
    publish(first, 124);
    assert.equal(first.isDataConnected(), true);
    first.stop = async () => { await stopped; first._started = false; };
    const leaving = change('bundled/msfs/fenix-a320');
    assert.equal(first.isDataConnected(), false, 'old data clears before shutdown finishes');
    assert.equal(provider._buildSdkSecondarySource(), null);
    const returning = change(PMDG_737_PROFILE_KEY);
    assert.equal(starts, 1);
    finishStop();
    await Promise.all([leaving, returning]);
    const current = provider._sdkBridge;
    assert.notEqual(current, first);
    assert.equal(starts, 2);
    assert.equal(current.getSnapshot().target.connector, 'pmdg-737-ng3-clientdata');
    publish(first, 125);
    assert.equal(provider._buildSdkSecondarySource().connected, false, 'a retired snapshot cannot restore readiness');
    publish(current, 126);
    assert.equal(provider._buildSdkSecondarySource().connected, true);
    assert.equal(current.getSnapshot().normalized.automation.ap.selected.courseLeftDeg, 126);
  } finally {
    finishStop();
    await provider.stop();
    profileLoader.setActiveProfile(original);
  }
});

test('PMDG 737 exterior light uses direct SDK positions in both directions with newer readback', async () => {
  const provider = new SimConnectTelemetryProvider();
  const sdkSnapshot: any = {
    adapterId: 'clientdata-manifest',
    status: 'running',
    normalized: { lights: { beacon: false } },
    snapshotSequence: 1,
    updatedAt: new Date().toISOString(),
  };
  const events: Array<{ name: string; value: number }> = [];
  const bridge = {
    getSnapshot() {
      return { source: 'mock-sidecar' };
    },
    async sendEvent(name, value) {
      events.push({ name, value });
      sdkSnapshot.normalized.lights.beacon = value === 1;
      sdkSnapshot.snapshotSequence += 1;
      sdkSnapshot.updatedAt = new Date().toISOString();
      return { ok: true };
    },
  };
  provider._lvarBridge = bridge;
  provider._ensureControlWriteBridge = async () => bridge;
  provider._sdkBridge = {
    getSnapshot: () => sdkSnapshot,
    isDataConnected: () => true,
  };
  stubPmdg737SdkIntegration(provider);

  const capabilities = provider.getAircraftControlCapabilities();
  assert.equal(capabilities.integrationTransports.sdk, true, 'connected PMDG ClientData exposes SDK writes');
  assert.equal(capabilities.integrationTransports['mobiflight-calculator'], false, 'PMDG SDK route does not require MobiFlight');

  const integration = {
    type: 'aircraft-integration',
    name: PMDG_737_ADAPTER_ID,
    verification: 'untested',
  };
  const context = {
    profileKey: PMDG_737_PROFILE_KEY,
    profileRevision: PMDG_737_PROFILE_REVISION,
  };

  const on = await provider.executeAircraftControlAction(integration, {
    ...context,
    request: { actionId: 'lights.beacon.on' },
  });

  assert.equal(on.ok, true, 'trusted SDK ON action should execute and confirm');
  assert.equal(on.confirmedValue, true, 'SDK readback should confirm the requested ON state');
  assert.equal(events.length, 1, 'SDK ON action must dispatch once without retry');
  assert.equal(events[0].name, '#69756', 'registry should supply the reviewed PMDG beacon event');
  assert.equal(events[0].value, 1, 'registry should supply the direct ON position');

  provider._aircraftIntegrationActionLastAttemptAt.clear();
  const off = await provider.executeAircraftControlAction(integration, {
    ...context,
    request: { actionId: 'lights.beacon.off' },
  });

  assert.equal(off.ok, true, 'trusted SDK OFF action should execute and confirm');
  assert.equal(off.confirmedValue, false, 'SDK readback should confirm the requested OFF state');
  assert.equal(events.length, 2, 'SDK OFF action must dispatch once without retry');
  assert.equal(events[1].name, '#69756', 'ON and OFF should use the same position event');
  assert.equal(events[1].value, 0, 'registry should supply the direct OFF position');
});

test('PMDG 737 flight director uses one complete SDK mouse click and confirms the requested position', async () => {
  const provider = new SimConnectTelemetryProvider();
  const sdkSnapshot: any = {
    adapterId: 'clientdata-manifest',
    status: 'running',
    normalized: { automation: { ap: { flightDirector: { left: false } } } },
    snapshotSequence: 1,
    updatedAt: new Date().toISOString(),
  };
  const events: Array<{ name: string; value: number }> = [];
  const bridge = {
    getSnapshot() {
      return { source: 'mock-sidecar' };
    },
    async sendEvent(name, value) {
      events.push({ name, value });
      if (value === 0x20000000) {
        sdkSnapshot.normalized.automation.ap.flightDirector.left =
          !sdkSnapshot.normalized.automation.ap.flightDirector.left;
        sdkSnapshot.snapshotSequence += 1;
        sdkSnapshot.updatedAt = new Date().toISOString();
      }
      return { ok: true };
    },
  };
  provider._lvarBridge = bridge;
  provider._ensureControlWriteBridge = async () => bridge;
  provider._sdkBridge = {
    getSnapshot: () => sdkSnapshot,
    isDataConnected: () => true,
  };
  stubPmdg737SdkIntegration(provider);

  const on = await provider.executeAircraftControlAction({
    type: 'aircraft-integration',
    name: PMDG_737_ADAPTER_ID,
    verification: 'untested',
  }, {
    profileKey: PMDG_737_PROFILE_KEY,
    profileRevision: PMDG_737_PROFILE_REVISION,
    request: { actionId: 'afds.flightDirectorCaptain.on' },
  });

  assert.equal(on.ok, true, 'FD ON should confirm from the decoded SDK switch state');
  assert.equal(on.confirmedValue, true);
  assert.deepEqual(events, [
    { name: '#70010', value: 0x20000000 },
    { name: '#70010', value: 0x00020000 },
  ], 'FD should use the mouse press/release sequence from the installed PMDG sample');

  provider._aircraftIntegrationActionLastAttemptAt.clear();
  const alreadyOn = await provider.executeAircraftControlAction({
    type: 'aircraft-integration',
    name: PMDG_737_ADAPTER_ID,
    verification: 'untested',
  }, {
    profileKey: PMDG_737_PROFILE_KEY,
    profileRevision: PMDG_737_PROFILE_REVISION,
    request: { actionId: 'afds.flightDirectorCaptain.on' },
  });

  assert.equal(alreadyOn.ok, true, 'an already-satisfied FD target should succeed');
  assert.equal(alreadyOn.idempotent, true, 'an already-satisfied FD target should be a no-op');
  assert.equal(events.length, 2, 'the idempotent FD target must not send another toggle');
});

function navFixture(t, sdk = false) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.UTC(2026, 11, 22) });
  const provider = new SimConnectTelemetryProvider();
  provider._connected = true;
  const values = {
    nav1Available: true, nav1ActiveMhz: 109.5, nav1StandbyMhz: 113.2,
    nav2Available: true, nav2ActiveMhz: 112.3, nav2StandbyMhz: 115.6,
  };
  const rustSnapshot: any = { status: 'running', values };
  const publish = (stamps = {}) => {
    rustSnapshot.updatedAt = new Date().toISOString();
    rustSnapshot.valueUpdatedAt = {
      ...Object.fromEntries(Object.keys(values).map(key => [key, rustSnapshot.updatedAt])), ...stamps,
    };
    provider._handleRustSimvarSnapshot(rustSnapshot);
  };
  const events: Array<{ name: string; value: number }> = [];
  provider._rustSimvarBridge = { getSnapshot: () => rustSnapshot };
  publish();
  t.mock.timers.tick(100);
  const bridge: any = {
    _started: true,
    getSnapshot: () => ({ source: 'mock-sidecar' }),
    async setNamedVar() {
      throw new Error('NAV tuning must not use an LVAR write');
    },
    async sendEvent(name, value) {
      events.push({ name, value });
      t.mock.timers.tick(50);
      if (name === 'NAV1_RADIO_SET') values.nav1ActiveMhz = 110.3;
      if (name === 'NAV2_RADIO_SET') values.nav2ActiveMhz = 110.3;
      publish();
      return { ok: true };
    },
  };
  if (sdk) {
    delete bridge.setNamedVar;
    bridge.sendSdkEvent = bridge.sendEvent;
    provider._sdkBridge = { isDataConnected: () => true, getSnapshot: () => ({ adapterId: 'clientdata-manifest' }) };
  }
  provider._lvarBridge = bridge;
  provider._ensureControlWriteBridge = async () => bridge;
  stubPmdg737SdkIntegration(provider);

  const profile = profileLoader.loadProfile(PMDG_737_PROFILE_KEY);
  const execute = (commandId = 'radios.nav.setBothActive') => executeAircraftCommand(provider, {
    commandId,
    input: commandId === 'radios.nav.setBothActive' ? { value: 110.3 } : {},
    profileKey: PMDG_737_PROFILE_KEY,
    profileRevision: PMDG_737_PROFILE_REVISION,
  }, {
    profile,
    profileRevision: PMDG_737_PROFILE_REVISION,
    requireProfileToken: true,
    capabilities: {
      actionTypes: ['aircraft-integration'],
      integrationTransports: [sdk ? 'sdk' : 'simconnect-sequence'],
    },
  });
  return { provider, execute, events, values, publish, bridge };
}

test('PMDG 737 NAV rejects stale or missing banks before any write, including the paired preset', async t => {
  const { execute, publish, events } = navFixture(t);
  publish({ nav2StandbyMhz: new Date(Date.now() - 4000).toISOString() });
  assert.equal((await execute()).ok, false);
  assert.equal((await execute('radios.nav2.swap')).ok, false);
  publish({ nav1ActiveMhz: null });
  assert.equal((await execute('radios.nav1.mhzUp')).ok, false);
  assert.deepEqual(events, []);
});

for (const sdk of [false, true]) {
  test(`PMDG 737 NAV ${sdk ? 'SDK' : 'sequence'} requires the requested detent and a complete transfer`, async t => {
    const { execute, events, publish, values } = navFixture(t, sdk);
    const step = execute('radios.nav1.khzUp');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(events[0]?.name, sdk ? '#70364' : 'ROTOR_BRAKE');
    // Deliberately inconsistent readbacks must not confirm the pending command.
    let settled = false;
    step.then(() => { settled = true; });
    const waitForPoll = async () => {
      t.mock.timers.tick(100);
      await new Promise(resolve => setImmediate(resolve));
    };
    values.nav1StandbyMhz = 113.15;
    publish();
    await waitForPoll();
    assert.equal(settled, false, 'opposite detent');
    values.nav1StandbyMhz = 113.25;
    publish({ nav1ActiveMhz: new Date(Date.now() - 175).toISOString() });
    await waitForPoll();
    assert.equal(settled, false, 'active bank sampled before dispatch');
    publish();
    await waitForPoll();
    assert.equal((await step).confirmedValue, 113.25);

    const swap = execute('radios.nav2.swap');
    await new Promise(resolve => setImmediate(resolve));
    settled = false;
    swap.then(() => { settled = true; });
    values.nav2ActiveMhz = 115.6;
    publish();
    await waitForPoll();
    assert.equal(settled, false, 'only the active bank changed');
    values.nav2StandbyMhz = 112.3;
    publish();
    await waitForPoll();
    assert.equal((await swap).confirmedValue, 115.6);
  });
}

test('PMDG 737 NAV locks both receivers before the bridge is ready and releases them after a no-op', async t => {
  const { provider, execute, events, values, publish, bridge } = navFixture(t);
  values.nav1ActiveMhz = values.nav2ActiveMhz = 110.3;
  publish();
  let release;
  provider._ensureControlWriteBridge = () => new Promise(resolve => { release = resolve; });
  const preset = execute();
  await new Promise(resolve => setImmediate(resolve));
  for (const action of ['radios.nav1.swap', 'radios.nav2.mhzDown']) {
    assert.equal((await execute(action)).code, 'action_in_progress');
  }
  release(bridge);
  assert.equal((await preset).noOp, true);
  provider._ensureControlWriteBridge = async () => bridge;
  values.nav2StandbyMhz = 110.3;
  publish();
  assert.equal((await execute('radios.nav2.swap')).noOp, true);
  assert.deepEqual(events, []);
});

test('PMDG 737 NAV cannot confirm a detent first observed after a delayed poll overruns the deadline', async t => {
  const { execute, values, publish } = navFixture(t);
  const step = execute('radios.nav2.mhzDown');
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(1600);
  values.nav2StandbyMhz = 114.6;
  publish();
  assert.equal((await step).code, 'aircraft_integration_readback_timeout');
});

test('PMDG 737 paired NAV requires the second receiver to update after its own event', async t => {
  const { execute, values, publish, bridge } = navFixture(t);
  bridge.sendEvent = async name => {
    t.mock.timers.tick(50);
    if (name === 'NAV1_RADIO_SET') {
      values.nav1ActiveMhz = values.nav2ActiveMhz = 110.3;
      publish();
    }
    return { ok: true };
  };
  const preset = execute();
  await new Promise(resolve => setImmediate(resolve));
  let settled = false;
  preset.then(() => { settled = true; });
  t.mock.timers.tick(100);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(settled, false, 'NAV 2 matching before dispatch cannot confirm it');
  publish();
  t.mock.timers.tick(100);
  assert.equal((await preset).ok, true);
});

test('PMDG 737 paired NAV command writes both active radios with BCD16 and confirms both readbacks', async t => {
  const { provider, execute, events } = navFixture(t);

  const result = await execute();
  assert.equal(result.ok, true);
  assert.equal(result.commandId, 'radios.nav.setBothActive');
  assert.equal(result.controlRequest.actionId, 'radios.navBoth.setActive');
  assert.deepEqual(events, [
    { name: 'NAV1_RADIO_SET', value: 0x1030 },
    { name: 'NAV2_RADIO_SET', value: 0x1030 },
  ]);
  assert.deepEqual(result.confirmedValues, {
    'radios.nav1ActiveMhz': 110.3,
    'radios.nav2ActiveMhz': 110.3,
  });

  provider._aircraftIntegrationActionLastAttemptAt.clear();
  const repeated = await execute();
  assert.equal(repeated.ok, true);
  assert.equal(repeated.noOp, true, 'already-satisfied paired tuning should not dispatch again');
  assert.equal(events.length, 2);
});

test('PMDG 737 paired course command writes both MCP windows and confirms both SDK readbacks', async () => {
  const provider = new SimConnectTelemetryProvider();
  const sdkSnapshot: any = {
    adapterId: 'clientdata-manifest',
    status: 'running',
    normalized: {
      automation: { ap: { selected: { courseLeftDeg: 180, courseRightDeg: 90 } } },
    },
    snapshotSequence: 1,
    updatedAt: new Date().toISOString(),
  };
  const events: Array<{ name: string; value: number }> = [];
  const bridge = {
    _started: true,
    getSnapshot: () => ({ source: 'mock-sidecar' }),
    async setNamedVar() {
      throw new Error('paired MCP course setting must not use an LVAR write');
    },
    async sendEvent(name, value) {
      events.push({ name, value });
      if (name === '#84132') sdkSnapshot.normalized.automation.ap.selected.courseLeftDeg = value;
      if (name === '#84133') sdkSnapshot.normalized.automation.ap.selected.courseRightDeg = value;
      sdkSnapshot.snapshotSequence += 1;
      sdkSnapshot.updatedAt = new Date().toISOString();
      return { ok: true };
    },
  };
  provider._lvarBridge = bridge;
  provider._ensureControlWriteBridge = async () => bridge;
  provider._sdkBridge = {
    getSnapshot: () => sdkSnapshot,
    isDataConnected: () => true,
  };
  stubPmdg737SdkIntegration(provider);

  const profile = profileLoader.loadProfile(PMDG_737_PROFILE_KEY);
  const execute = () => executeAircraftCommand(provider, {
    commandId: 'flightGuidance.course.setBoth',
    input: { value: 273 },
    profileKey: PMDG_737_PROFILE_KEY,
    profileRevision: PMDG_737_PROFILE_REVISION,
  }, {
    profile,
    profileRevision: PMDG_737_PROFILE_REVISION,
    requireProfileToken: true,
    capabilities: {
      actionTypes: ['aircraft-integration'],
      integrationTransports: ['simconnect-sequence'],
    },
  });

  const result = await execute();
  assert.equal(result.ok, true);
  assert.equal(result.commandId, 'flightGuidance.course.setBoth');
  assert.equal(result.controlRequest.actionId, 'mcp.courseBoth.set');
  assert.deepEqual(events, [
    { name: '#84132', value: 273 },
    { name: '#84133', value: 273 },
  ]);
  assert.deepEqual(result.confirmedValues, {
    'mcp.courseCaptainDeg': 273,
    'mcp.courseFirstOfficerDeg': 273,
  });

  provider._aircraftIntegrationActionLastAttemptAt.clear();
  const repeated = await execute();
  assert.equal(repeated.ok, true);
  assert.equal(repeated.noOp, true, 'already-satisfied paired course setting should not dispatch again');
  assert.equal(events.length, 2);
});

test('PMDG 737 spoiler and parking-brake commands execute explicit states without unsafe repeat toggles', async () => {
  const provider = new SimConnectTelemetryProvider();
  const sdkSnapshot: any = {
    adapterId: 'clientdata-manifest',
    status: 'running',
    normalized: {
      brakes: { parking: false },
      spoilers: { armed: false },
    },
    snapshotSequence: 1,
    updatedAt: new Date().toISOString(),
  };
  const events: Array<{ name: string; value: number }> = [];
  const bridge = {
    getSnapshot() {
      return { source: 'mock-sidecar' };
    },
    async sendEvent(name, value) {
      events.push({ name, value });
      if (value === 0x20000000) {
        if (name === '#76424') sdkSnapshot.normalized.spoilers.armed = true;
        if (name === '#76423') sdkSnapshot.normalized.spoilers.armed = false;
        if (name === '#70325') {
          sdkSnapshot.normalized.brakes.parking = !sdkSnapshot.normalized.brakes.parking;
        }
        sdkSnapshot.snapshotSequence += 1;
        sdkSnapshot.updatedAt = new Date().toISOString();
      }
      return { ok: true };
    },
  };
  provider._lvarBridge = bridge;
  provider._ensureControlWriteBridge = async () => bridge;
  provider._sdkBridge = {
    getSnapshot: () => sdkSnapshot,
    isDataConnected: () => true,
  };
  stubPmdg737SdkIntegration(provider);

  const integration = {
    type: 'aircraft-integration',
    name: PMDG_737_ADAPTER_ID,
    verification: 'untested',
  };
  const execute = async (actionId) => {
    provider._aircraftIntegrationActionLastAttemptAt.clear();
    return provider.executeAircraftControlAction(integration, {
      profileKey: PMDG_737_PROFILE_KEY,
      profileRevision: PMDG_737_PROFILE_REVISION,
      request: { actionId },
    });
  };

  const arm = await execute('flightControls.speedbrake.arm');
  assert.equal(arm.ok, true);
  assert.equal(arm.confirmedValue, true);
  assert.deepEqual(events, [
    { name: '#76424', value: 0x20000000 },
    { name: '#76424', value: 0x00020000 },
  ]);

  const armAgain = await execute('flightControls.speedbrake.arm');
  assert.equal(armAgain.noOp, true, 'repeating ARM should not touch the lever again');
  assert.equal(events.length, 2);

  const disarm = await execute('flightControls.speedbrake.disarm');
  assert.equal(disarm.ok, true);
  assert.equal(disarm.confirmedValue, false);
  assert.deepEqual(events.slice(2), [
    { name: '#76423', value: 0x20000000 },
    { name: '#76423', value: 0x00020000 },
  ]);

  const setParkingBrake = await execute('gear.parkingBrake.set');
  assert.equal(setParkingBrake.ok, true);
  assert.equal(setParkingBrake.confirmedValue, true);
  assert.deepEqual(events.slice(4), [
    { name: '#70325', value: 0x20000000 },
    { name: '#70325', value: 0x00020000 },
  ]);

  const setParkingBrakeAgain = await execute('gear.parkingBrake.set');
  assert.equal(setParkingBrakeAgain.noOp, true, 'repeating SET must not fire the toggle event');
  assert.equal(events.length, 6);

  const releaseParkingBrake = await execute('gear.parkingBrake.released');
  assert.equal(releaseParkingBrake.ok, true);
  assert.equal(releaseParkingBrake.confirmedValue, false);
  assert.deepEqual(events.slice(6), [
    { name: '#70325', value: 0x20000000 },
    { name: '#70325', value: 0x00020000 },
  ]);

  const profile = profileLoader.loadProfile(PMDG_737_PROFILE_KEY);
  const executeCanonical = async (commandId, value) => {
    provider._aircraftIntegrationActionLastAttemptAt.clear();
    return executeAircraftCommand(provider, {
      commandId,
      input: { value },
      profileKey: PMDG_737_PROFILE_KEY,
      profileRevision: PMDG_737_PROFILE_REVISION,
    }, {
      profile,
      profileRevision: PMDG_737_PROFILE_REVISION,
      requireProfileToken: true,
      capabilities: {
        actionTypes: ['aircraft-integration'],
        integrationTransports: ['sdk'],
      },
    });
  };

  const canonicalArm = await executeCanonical('surfaces.spoilersArmed.set', true);
  assert.equal(canonicalArm.ok, true);
  assert.equal(canonicalArm.commandId, 'surfaces.spoilersArmed.set');
  assert.equal(canonicalArm.controlRequest.actionId, 'flightControls.speedbrake.arm');
  assert.deepEqual(events.slice(8, 10), [
    { name: '#76424', value: 0x20000000 },
    { name: '#76424', value: 0x00020000 },
  ]);

  const canonicalSetParkingBrake = await executeCanonical('surfaces.parkingBrake.set', true);
  assert.equal(canonicalSetParkingBrake.ok, true);
  assert.equal(canonicalSetParkingBrake.commandId, 'surfaces.parkingBrake.set');
  assert.equal(canonicalSetParkingBrake.controlRequest.actionId, 'gear.parkingBrake.set');
  assert.deepEqual(events.slice(10), [
    { name: '#70325', value: 0x20000000 },
    { name: '#70325', value: 0x00020000 },
  ]);
});

test('PMDG 737 A/T ARM preserves its reversed SDK wire polarity in both directions', async () => {
  const provider = new SimConnectTelemetryProvider();
  const sdkSnapshot: any = {
    adapterId: 'clientdata-manifest',
    status: 'running',
    normalized: { automation: { athr: { armed: false } } },
    snapshotSequence: 1,
    updatedAt: new Date().toISOString(),
  };
  const events: Array<{ name: string; value: number }> = [];
  const bridge = {
    getSnapshot() {
      return { source: 'mock-sidecar' };
    },
    async sendEvent(name, value) {
      events.push({ name, value });
      if (name === '#70012') {
        sdkSnapshot.normalized.automation.athr.armed = value === 0;
        sdkSnapshot.snapshotSequence += 1;
        sdkSnapshot.updatedAt = new Date().toISOString();
      }
      return { ok: true };
    },
  };
  provider._lvarBridge = bridge;
  provider._ensureControlWriteBridge = async () => bridge;
  provider._sdkBridge = {
    getSnapshot: () => sdkSnapshot,
    isDataConnected: () => true,
  };
  stubPmdg737SdkIntegration(provider);

  const action = {
    type: 'aircraft-integration',
    name: PMDG_737_ADAPTER_ID,
    verification: 'untested',
  };
  const options = (actionId) => ({
    profileKey: PMDG_737_PROFILE_KEY,
    profileRevision: PMDG_737_PROFILE_REVISION,
    request: { actionId },
  });

  const on = await provider.executeAircraftControlAction(
    action,
    options('afds.autothrottleArm.on'),
  );
  assert.equal(on.ok, true);
  assert.equal(on.confirmedValue, true);
  assert.deepEqual(events[0], { name: '#70012', value: 0 }, 'wire value 0 is ARM/ON');

  provider._aircraftIntegrationActionLastAttemptAt.clear();
  const off = await provider.executeAircraftControlAction(
    action,
    options('afds.autothrottleArm.off'),
  );
  assert.equal(off.ok, true);
  assert.equal(off.confirmedValue, false);
  assert.deepEqual(events[1], { name: '#70012', value: 1 }, 'wire value 1 is OFF');
});

test('PMDG 737 IAS and Mach requests share in-flight and cooldown guards', async () => {
  const provider = new SimConnectTelemetryProvider();
  const sdkSnapshot: any = {
    adapterId: 'clientdata-manifest',
    status: 'running',
    normalized: { automation: { ap: { selected: { iasMach: 0.76 } } } },
    snapshotSequence: 1,
    updatedAt: new Date().toISOString(),
  };
  const events: Array<{ name: string; value: number }> = [];
  let signalMachDispatched: () => void = () => {};
  const machDispatched = new Promise<void>((resolve) => { signalMachDispatched = resolve; });
  const bridge = {
    getSnapshot() {
      return { source: 'mock-sidecar' };
    },
    async sendEvent(name, value) {
      events.push({ name, value });
      if (name === '#84135') signalMachDispatched();
      return { ok: true };
    },
  };
  provider._lvarBridge = bridge;
  provider._ensureControlWriteBridge = async () => bridge;
  provider._sdkBridge = {
    getSnapshot: () => sdkSnapshot,
    isDataConnected: () => true,
  };
  stubPmdg737SdkIntegration(provider);

  const action = {
    type: 'aircraft-integration',
    name: PMDG_737_ADAPTER_ID,
    verification: 'untested',
  };
  const options = (actionId, value) => ({
    profileKey: PMDG_737_PROFILE_KEY,
    profileRevision: PMDG_737_PROFILE_REVISION,
    request: { actionId, value },
  });

  const machRequest = provider.executeAircraftControlAction(
    action,
    options('mcp.mach.set', 0.78),
  );
  await machDispatched;

  const overlappingIas = await provider.executeAircraftControlAction(
    action,
    options('mcp.ias.set', 260),
  );
  assert.equal(overlappingIas.ok, false);
  assert.equal(overlappingIas.code, 'action_in_progress');
  assert.deepEqual(events, [{ name: '#84135', value: 78 }],
    'overlapping IAS request must not reach the shared selector');

  sdkSnapshot.normalized.automation.ap.selected.iasMach = 0.78;
  sdkSnapshot.snapshotSequence += 1;
  sdkSnapshot.updatedAt = new Date().toISOString();
  const machResult = await machRequest;
  assert.equal(machResult.ok, true);
  assert.equal(machResult.confirmedValue, 0.78);

  const coolingDownIas = await provider.executeAircraftControlAction(
    action,
    options('mcp.ias.set', 260),
  );
  assert.equal(coolingDownIas.ok, false);
  assert.equal(coolingDownIas.code, 'action_cooldown');
  assert.equal(events.length, 1, 'cross-mode cooldown must not dispatch a second selector write');
});

export {};
