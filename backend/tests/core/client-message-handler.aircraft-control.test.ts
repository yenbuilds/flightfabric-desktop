
// Source-relative fixtures and runtime paths retain their original base after relocation.
const ORIGINAL_SOURCE_DIR = require('node:path').resolve(__dirname, '../../core');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

// The real provider used by the handler fixtures is SimConnect.
process.env.SIMCONNECT_PROTOCOL = 'KittyHawk';

const ROOT = path.resolve(ORIGINAL_SOURCE_DIR, '..', '..', '..');
const BACKEND_RUNTIME_ROOT = path.join(ROOT, 'dist', 'backend');

function resolveBackendPath(...segments) {
  return path.join(BACKEND_RUNTIME_ROOT, ...segments);
}

function clearModule(modulePath) {
  try {
    delete require.cache[require.resolve(modulePath)];
  } catch {}
}

function clearHandlerModules() {
  [
    resolveBackendPath('core', 'messages', 'client-message-handler.js'),
    resolveBackendPath('core', 'settings', 'user-settings.js'),
    resolveBackendPath('core', 'flight-plan', 'destination-target-store.js'),
    resolveBackendPath('core', 'config.js'),
    resolveBackendPath('utils', 'storage-paths.js'),
    resolveBackendPath('utils', 'flight-logs-dir.js'),
    resolveBackendPath('flight-recording', 'flight-csv-store.js'),
    resolveBackendPath('flight-recording', 'csv', 'csv-read-guard.js'),
    resolveBackendPath('events', 'timeline-generator.js'),
    resolveBackendPath('history-index', 'history-index-store.js'),
    resolveBackendPath('history-index', 'source-identity.js'),
    resolveBackendPath('history-index', 'sqlite-runtime.js'),
    resolveBackendPath('history-index', 'sqlite-schema.js'),
    resolveBackendPath('history-index', 'timeline-flight-index.js'),
    resolveBackendPath('landing', 'flight-logbook.js'),
    resolveBackendPath('landing', 'landing.js'),
    resolveBackendPath('utils', 'csv.js'),
    resolveBackendPath('aircraft', 'profiles', 'aircraft-profile-loader.js'),
    resolveBackendPath('telemetry-provider', 'simconnect-telemetry-provider.js'),
    resolveBackendPath('aircraft', 'control', 'aircraft-control-service.js'),
    resolveBackendPath('aircraft', 'control', 'preset-studio.js'),
  ].forEach(clearModule);
}

async function withTempAppData(fn) {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'flight-fabric-control-handler-'));
  const previous = {
    APPDATA: process.env.APPDATA,
    HOME: process.env.HOME,
    USERPROFILE: process.env.USERPROFILE,
    XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME,
    OneDrive: process.env.OneDrive,
    ONEDRIVE: process.env.ONEDRIVE,
    OneDriveConsumer: process.env.OneDriveConsumer,
    OneDriveCommercial: process.env.OneDriveCommercial,
    FLIGHT_FABRIC_SKIP_WINDOWS_KNOWN_DOCUMENTS: process.env.FLIGHT_FABRIC_SKIP_WINDOWS_KNOWN_DOCUMENTS,
  };

  process.env.APPDATA = path.join(tmpRoot, 'AppData', 'Roaming');
  process.env.HOME = tmpRoot;
  process.env.USERPROFILE = tmpRoot;
  process.env.XDG_CONFIG_HOME = path.join(tmpRoot, '.config');
  process.env.FLIGHT_FABRIC_SKIP_WINDOWS_KNOWN_DOCUMENTS = '1';
  delete process.env.OneDrive;
  delete process.env.ONEDRIVE;
  delete process.env.OneDriveConsumer;
  delete process.env.OneDriveCommercial;
  clearHandlerModules();

  try {
    await fn();
  } finally {
    if (previous.APPDATA === undefined) delete process.env.APPDATA; else process.env.APPDATA = previous.APPDATA;
    if (previous.HOME === undefined) delete process.env.HOME; else process.env.HOME = previous.HOME;
    if (previous.USERPROFILE === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = previous.USERPROFILE;
    if (previous.XDG_CONFIG_HOME === undefined) delete process.env.XDG_CONFIG_HOME; else process.env.XDG_CONFIG_HOME = previous.XDG_CONFIG_HOME;
    if (previous.OneDrive === undefined) delete process.env.OneDrive; else process.env.OneDrive = previous.OneDrive;
    if (previous.ONEDRIVE === undefined) delete process.env.ONEDRIVE; else process.env.ONEDRIVE = previous.ONEDRIVE;
    if (previous.OneDriveConsumer === undefined) delete process.env.OneDriveConsumer; else process.env.OneDriveConsumer = previous.OneDriveConsumer;
    if (previous.OneDriveCommercial === undefined) delete process.env.OneDriveCommercial; else process.env.OneDriveCommercial = previous.OneDriveCommercial;
    if (previous.FLIGHT_FABRIC_SKIP_WINDOWS_KNOWN_DOCUMENTS === undefined) delete process.env.FLIGHT_FABRIC_SKIP_WINDOWS_KNOWN_DOCUMENTS; else process.env.FLIGHT_FABRIC_SKIP_WINDOWS_KNOWN_DOCUMENTS = previous.FLIGHT_FABRIC_SKIP_WINDOWS_KNOWN_DOCUMENTS;
    clearHandlerModules();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

function buildWs(options: { privileged?: boolean; aircraftControl?: boolean } = {}) {
  const messages = [];
  return {
    messages,
    __ffLoopbackClient: options.privileged === true,
    __ffPrivilegedClient: options.privileged === true,
    __ffAircraftControlClient: options.aircraftControl === true,
    send(payload) {
      messages.push(JSON.parse(payload));
    },
  };
}

function buildContext(provider, overrides = {}) {
  return {
    provider,
    broadcast() {},
    Debug: { log() {} },
    ...overrides,
  };
}

async function waitForHandlerHistoryIndex(handleClientMessage, context, timeoutMs = 5000) {
  const startedAt = process.hrtime.bigint();
  while (Number(process.hrtime.bigint() - startedAt) / 1_000_000 < timeoutMs) {
    const pollWs = buildWs({ privileged: true });
    await handleClientMessage(pollWs, { type: 'requestHistoryIndexStatus' }, context);
    const status = pollWs.messages[0]?.status;
    if (status && status.busy !== true) {
      assert.notEqual(status.phase, 'error', status.error || 'history index failed');
      assert.equal(status.failures, 0, JSON.stringify(status));
      return status;
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('history index did not complete');
}

function buildFlightCsvWriter(filePath, overrides = {}) {
  return {
    isRecording() {
      return true;
    },
    getStats() {
      return {
        filePath,
        flightId: 'active-flight',
        rowCount: 1,
      };
    },
    async flush() {
      return true;
    },
    ...overrides,
  };
}

function writeTimelineListCsv(filePath, options: Record<string, any> = {}) {
  const sampleCount = options.sampleCount || 6;
  const startMs = Date.parse(options.startIso || '2026-05-25T00:00:00.000Z');
  const aircraft = options.aircraft || 'Handler Timeline Test';
  const rows = [
    'record_type,timestamp_utc,ts,lat_deg,lon_deg,ias_kts,vs_fpm,ra_ft,on_ground,phase,aircraft,flight_id,fuel_total_gal',
  ];

  for (let index = 0; index < sampleCount; index += 1) {
    const ts = startMs + index * 1000;
    rows.push([
      'SAMPLE',
      new Date(ts).toISOString(),
      ts,
      (47.45 + index * 0.01).toFixed(5),
      (-122.31 + index * 0.01).toFixed(5),
      140 + index,
      -500 + index,
      1500 - index * 100,
      0,
      index < sampleCount - 1 ? 'APPROACH' : 'TAXI_IN',
      aircraft,
      options.flightId || path.basename(filePath, path.extname(filePath)),
      1000 - index * 5,
    ].join(','));
  }

  fs.writeFileSync(filePath, `${rows.join('\n')}\n`);
  const mtime = new Date(startMs + sampleCount * 1000);
  fs.utimesSync(filePath, mtime, mtime);
}

function createCanonicalCsvPath(logsDir: string, bundleName: string): string {
  const bundleDir = path.join(logsDir, bundleName);
  fs.mkdirSync(bundleDir, { recursive: true });
  return path.join(bundleDir, 'telemetry.csv');
}

function buildStableSimState() {
  return {
    type: 'simState',
    simconnectConnected: true,
    inMenu: false,
    lifecycleState: 'running',
  };
}

function buildProfileToken(profileLoader) {
  const profile = profileLoader.getActiveProfile();
  return {
    profileKey: profile?._profileKey || profile?._qualifiedId || profile?.id || 'generic',
    profileRevision: profileLoader.getActiveProfileRevision(),
  };
}

function setActiveBroadGenericControlProfile(profileLoader) {
  const profile = profileLoader.setActiveProfile('bundled/msfs/fbw-a32nx');
  assert.equal(profile?.integration?.controls?.standardSurfaceFallback, true);
  return profile;
}

function setActiveAircraftSpecificControlProfile(profileLoader) {
  const profile = profileLoader.setActiveProfile('bundled/msfs/fbw-a32nx');
  assert.equal(profile?.integration?.aircraftSpecific?.adapter, 'fbw-a32nx');
  return profile;
}

test('toolbar taxi guidance only reaches its read provider and returns a narrow correlated response', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const calls = [];
    const provider = { requestTaxiGuidance: async (message, _client, connected) => {
        assert.equal(connected(), true); calls.push(message.operation);
        return { currentProfileKey: 'test', currentProfileRevision: 1, canGuide: true,
          canStart: true, active: true, commanded: { throttle: 1 }, secret: '/private/path', sceneKey: 3,
          pushbackPreview: { id: 'shown-plan', headingDeg: 90, phase: 'preview', points: [{ x: 0, z: 0 }, { x: -15, z: -60 }] } };
      } };
    const denied = buildWs();
    await handleClientMessage(denied, { type: 'requestTaxiGuidance', operation: 'status', requestId: 'denied' }, buildContext(provider));
    assert.equal(calls.length, 0); assert.equal(denied.messages[0].ok, false);
    const client = Object.assign(buildWs(), { __ffToolbarPresetClient: true });
    for (const operation of ['start', 'stop', 'release', 'status', 'preview', 'parkings']) {
      await handleClientMessage(client, { type: 'requestTaxiGuidance', operation, requestId: operation }, buildContext(provider));
      const reply = client.messages.at(-1);
      assert.equal(reply.type, 'toolbarTaxiState'); assert.equal(reply.requestId, operation);
      assert.equal(reply.ok, ['status', 'preview', 'parkings'].includes(operation));
      if (reply.ok) assert.equal(reply.pushbackPreview.id, 'shown-plan');
      for (const key of ['canStart', 'active', 'commanded', 'secret']) assert.equal(key in reply, false);
    }
    assert.deepEqual(calls, ['status', 'preview', 'parkings']);
  });
});

test('taxi reads use per-viewer sessions and never enter pushback controls', async () => {
  await withTempAppData(async () => {
    const { SimConnectTelemetryProvider } = require(resolveBackendPath('telemetry-provider', 'simconnect-telemetry-provider.js'));
    const provider = Object.create(SimConnectTelemetryProvider.prototype);
    const first = {}, second = {};
    await provider.requestTaxiGuidance({ operation: 'status' }, first, () => true);
    await provider.requestTaxiGuidance({ operation: 'status' }, second, () => true);
    assert.notEqual(provider._taxiGuidanceSessions.get(first), provider._taxiGuidanceSessions.get(second));
    for (const operation of ['start', 'stop', 'release']) await assert.rejects(provider.requestTaxiGuidance({ operation }, first, () => true), /Unsupported/);
    let previews = 0;
    provider._pushback = { request: () => assert.fail('read must never enter pushback controls'),
      preview: async () => { previews++; return { pushbackPreview: { id: 'shown' } }; } };
    await provider.requestTaxiGuidance({ operation: 'preview', pushback: true }, first, () => true);
    assert.equal(previews, 1);
    for (const operation of ['start', 'stop', 'release']) await assert.rejects(provider.requestTaxiGuidance({ operation, pushback: true }, first, () => true), /Unsupported/);
  });
});

test('taxi guidance replies keep provider errors correlated with their request', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const calls = [];
    const provider = { async requestTaxiGuidance(message, client) {
      calls.push({ message, client });
      if (message.operation === 'preview') throw new Error('No holding point found.');
      return { canGuide: true };
    } };
    const desktop = buildWs({ aircraftControl: true });
    await handleClientMessage(desktop, { type: 'requestTaxiGuidance', operation: 'status', requestId: 'status' }, buildContext(provider));
    assert.equal(calls[0].client, desktop);
    assert.equal(desktop.messages[0].ok, true);
    await handleClientMessage(desktop, { type: 'requestTaxiGuidance', operation: 'preview', requestId: 'preview' }, buildContext(provider));
    assert.equal(desktop.messages.at(-1).requestId, 'preview');
    assert.equal(desktop.messages.at(-1).ok, false);
    assert.equal(desktop.messages.at(-1).error, 'No holding point found.');
  });
});

test('pushback accepts paired or toolbar controls, returns correlated errors and rejects unknown operations', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const calls = [];
    const provider = { async requestPushback(message, client, connected) {
      assert.equal(connected(), true); calls.push(message.operation);
      if (message.operation === 'start') throw new Error('No simple pushback found.');
      return { active: false, status: 'idle' };
    } };
    for (const client of [buildWs()]) {
      await handleClientMessage(client, { type: 'pushback', operation: 'start', requestId: 'denied' }, buildContext(provider));
      assert.equal(client.messages.at(-1).ok, false); assert.equal(client.messages.at(-1).requestId, 'denied');
    }
    assert.deepEqual(calls, []);
    for (const client of [{ ...buildWs({ aircraftControl: true }), readyState: 1 }, { ...buildWs(), __ffToolbarPresetClient: true, readyState: 1 }]) {
      for (const operation of ['status', 'start', 'stop', 'toggle']) {
        await handleClientMessage(client, { type: 'pushback', operation, requestId: operation }, buildContext(provider));
        assert.equal(client.messages.at(-1).requestId, operation);
        assert.equal(client.messages.at(-1).ok, ['status', 'stop'].includes(operation));
      }
      assert.deepEqual(calls, ['status', 'start', 'stop']);
      calls.length = 0;
    }
  });
});

test('a stop bypasses the control queue and cancels an earlier queued pushback start', async () => {
  for (const interruption of ['stop', 'closed', 'revoked', 'expired']) await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    let finish!: () => void, now = 1000;
    const calls = [];
    // Another client's pushback start holds the control queue while the simulator answers.
    const provider = { async requestPushback(message) {
      calls.push(message.requestId);
      if (message.requestId === 'blocker') await new Promise<void>(resolve => { finish = resolve; });
      return { active: false };
    } };
    const context = buildContext(provider, { timeNow: () => now });
    const blocker = handleClientMessage(buildWs({ privileged: true }), { type: 'pushback', operation: 'start', requestId: 'blocker' }, context);
    await Promise.resolve();
    const client = { ...buildWs({ aircraftControl: true }), readyState: 1 };
    const start = handleClientMessage(client, { type: 'pushback', operation: 'start', requestId: 'start' }, context);
    if (interruption === 'stop') await handleClientMessage(client, { type: 'pushback', operation: 'stop', requestId: 'stop' }, context);
    if (interruption === 'closed') client.readyState = 3;
    if (interruption === 'revoked') client.__ffAircraftControlClient = false;
    if (interruption === 'expired') now += 3001;
    finish(); await Promise.all([blocker, start]);
    assert.deepEqual(calls, interruption === 'stop' ? ['blocker', 'stop'] : ['blocker'], interruption);
    assert.equal(client.messages.find(m => m.requestId === 'start').ok, false);
  });
});

test('taxi guidance carries socket liveness through a fixture provider and asynchronous airport loading', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const { createTaxiGuidanceSession } = require(resolveBackendPath('autotaxi', 'session.js'));
    let finish!: (value: any) => void;
    const session = createTaxiGuidanceSession({ now: () => 1000,
      capture: () => ({ x: 0, z: 10, lat: 10 / 6371000 * 180 / Math.PI, lon: 0, headingDeg: 0, speedKts: 0,
        timeMs: 1000, guidanceReady: true, profileKey: 'test', profileRevision: 1, generation: 1 }),
      airport: () => new Promise(resolve => { finish = resolve; }) });
    // Exercise viewer liveness independently of simulator readiness, which is
    // exercised through the real provider below.
    const provider = { requestTaxiGuidance: (message, client, connected) => session.request(message, client, connected) };
    const client = { ...buildWs({ aircraftControl: true }), readyState: 1 };
    const preview = handleClientMessage(client, { type: 'requestTaxiGuidance', operation: 'preview', requestId: 'loading',
      icao: 'TEST', runway: '09', profileKey: 'test', profileRevision: 1 }, buildContext(provider));
    await Promise.resolve();
    assert.equal(session.state().canGuide, false, 'the route is being planned');
    client.readyState = 3;
    finish({ origin: { lat: 0, lon: 0 }, threshold: { lat: 260 / 6371000 * 180 / Math.PI, lon: 0 }, reciprocal: '27',
      graph: { complete: true,
        points: [[0, 0, 0, 1], [1, 0, 100, 1], [2, 0, 200, 2], [3, 0, 260, 1], [4, 1000, 260, 1]]
          .map(([id, x, z, type]) => ({ id, x, z, type, orientation: 0 })),
        paths: [[0, 1], [1, 2], [2, 3], [3, 4]].map(([start, end], id) => ({ id, start, end, type: id === 3 ? 2 : 1, runway: id === 3 ? '09' : null, widthM: 45 })),
      } });
    await preview;
    assert.equal(session.state().sceneKey, null, 'a closed viewer publishes no route');
    assert.equal(client.messages.at(-1).ok, false);
    assert.match(client.messages.at(-1).error, /connection lost/i);
  });
});

test('taxi guidance preserves correlated real-provider readiness denials without loading taxiways', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const { SimConnectTelemetryProvider } = require(resolveBackendPath('telemetry-provider', 'simconnect-telemetry-provider.js'));
    const provider = Object.create(SimConnectTelemetryProvider.prototype);
    Object.assign(provider, {
      _rustSimvarBridge: { getSnapshot: () => ({ status: 'disconnected', values: {}, valueUpdatedAt: {} }) },
      _msfsFacilitiesGeometryProvider: { loadTaxiAirport: () => assert.fail('readiness precedes taxi facilities') },
      _lvarBridge: { sendEvent: () => assert.fail('taxi guidance never writes to the aircraft') },
    });
    const client = buildWs({ aircraftControl: true });
    await handleClientMessage(client, { type: 'requestTaxiGuidance', operation: 'preview', requestId: 'unready-preview',
      icao: 'TEST', runway: '09', profileKey: 'bundled/msfs/generic', profileRevision: 1 }, buildContext(provider));
    assert.equal(client.messages.length, 1);
    assert.equal(client.messages[0].type, 'toolbarTaxiState');
    assert.equal(client.messages[0].requestId, 'unready-preview');
    assert.equal(client.messages[0].ok, false);
    assert.match(client.messages[0].error, /Simulator disconnected/);
    await handleClientMessage(client, { type: 'requestTaxiGuidance', operation: 'status', requestId: 'readiness-status' }, buildContext(provider));
    assert.equal(client.messages[1].requestId, 'readiness-status');
    assert.equal(client.messages[1].ok, true);
    assert.equal(client.messages[1].canGuide, false);
    assert.match(client.messages[1].guidanceUnavailableReason, /Simulator disconnected/);
  });
});

test('executeAircraftControl WebSocket message returns normalized success envelope', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const profileLoader = require(resolveBackendPath('aircraft', 'profiles', 'aircraft-profile-loader.js'));
    setActiveBroadGenericControlProfile(profileLoader);

    const calls = [];
    const provider = {
      async executeAircraftControlAction(action, context) {
        calls.push({ action, context });
        return { ok: true, backendSource: 'mock-provider' };
      },
    };
    const ws = buildWs({ privileged: true });

    await handleClientMessage(
      ws,
      {
        type: 'executeAircraftControl',
        requestId: 'req-1',
        ...buildProfileToken(profileLoader),
        control: 'gear',
        operation: 'down',
      },
      buildContext(provider, { lastSimState: buildStableSimState() })
    );

    assert.equal(calls.length, 1);
    assert.equal(ws.messages.length, 1);
    assert.equal(ws.messages[0].type, 'aircraftControlResult');
    assert.equal(ws.messages[0].requestId, 'req-1');
    assert.equal(ws.messages[0].ok, true);
    assert.equal(ws.messages[0].resolvedBy, 'generic');
    assert.equal(ws.messages[0].backendSource, 'mock-provider');
    assert.equal(ws.messages[0].request.control, 'gear');
    assert.equal(ws.messages[0].action.name, 'GEAR_DOWN');
  });
});

test('executeAircraftControl WebSocket message blocks broad generic cockpit writes for a matched profile without opt-in', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const profileLoader = require(resolveBackendPath('aircraft', 'profiles', 'aircraft-profile-loader.js'));
    const profile = profileLoader.setActiveProfile('bundled/msfs/asobo-787');
    assert.equal(profile?.integration?.controls?.genericFallback, false);

    let called = false;
    const provider = {
      async executeAircraftControlAction() {
        called = true;
        return { ok: true };
      },
    };
    const ws = buildWs({ privileged: true });

    await handleClientMessage(
      ws,
      {
        type: 'executeAircraftControl',
        requestId: 'fail-closed-1',
        ...buildProfileToken(profileLoader),
        control: 'autopilot',
        target: 'heading',
        operation: 'set',
        value: 240,
      },
      buildContext(provider, { lastSimState: buildStableSimState() })
    );

    assert.equal(called, false);
    assert.equal(ws.messages.length, 1);
    assert.equal(ws.messages[0].type, 'aircraftControlResult');
    assert.equal(ws.messages[0].requestId, 'fail-closed-1');
    assert.equal(ws.messages[0].ok, false);
    assert.equal(ws.messages[0].code, 'unmapped_control');
  });
});

test('executeAircraftControl WebSocket message reports invalid payload without provider call', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const profileLoader = require(resolveBackendPath('aircraft', 'profiles', 'aircraft-profile-loader.js'));
    setActiveBroadGenericControlProfile(profileLoader);

    let called = false;
    const provider = {
      async executeAircraftControlAction() {
        called = true;
        return { ok: true };
      },
    };
    const ws = buildWs({ privileged: true });

    await handleClientMessage(
      ws,
      {
        type: 'executeAircraftControl',
        requestId: 'bad-1',
        ...buildProfileToken(profileLoader),
        control: 'aircraft-specific',
        operation: 'execute',
        actionId: 'systems.apuStart.start',
        value: {},
      },
      buildContext(provider, { lastSimState: buildStableSimState() })
    );

    assert.equal(called, false);
    assert.equal(ws.messages.length, 1);
    assert.equal(ws.messages[0].type, 'aircraftControlResult');
    assert.equal(ws.messages[0].requestId, 'bad-1');
    assert.equal(ws.messages[0].ok, false);
    assert.equal(ws.messages[0].code, 'invalid_request');
  });
});

test('executeAircraftControl WebSocket message resolves an aircraft-specific action ID through the guarded profile path', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const profileLoader = require(resolveBackendPath('aircraft', 'profiles', 'aircraft-profile-loader.js'));
    setActiveAircraftSpecificControlProfile(profileLoader);

    const calls = [];
    const provider = {
      getAircraftControlCapabilities() {
        return {
          simulator: 'msfs',
          actionTypes: ['aircraft-integration'],
          integrationTransports: ['simconnect-sequence'],
        };
      },
      async executeAircraftControlAction(action, context) {
        calls.push({ action, context });
        return { ok: true, backendSource: 'mock-provider' };
      },
    };
    const ws = buildWs({ privileged: true });

    await handleClientMessage(
      ws,
      {
        type: 'executeAircraftControl',
        requestId: 'specific-1',
        ...buildProfileToken(profileLoader),
        control: 'aircraft-specific',
        operation: 'execute',
        actionId: 'systems.apuStart.start',
      },
      buildContext(provider, { lastSimState: buildStableSimState() }),
    );

    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].action, {
      type: 'aircraft-integration',
      name: 'fbw-a32nx',
      verification: 'untested',
    });
    assert.equal(ws.messages[0].ok, true);
    assert.equal(ws.messages[0].resolvedBy, 'profile');
    assert.equal(ws.messages[0].request.actionId, 'systems.apuStart.start');
  });
});

test('executeAircraftControl WebSocket message rejects stale profile tokens before provider call', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const profileLoader = require(resolveBackendPath('aircraft', 'profiles', 'aircraft-profile-loader.js'));
    setActiveBroadGenericControlProfile(profileLoader);

    let called = false;
    const provider = {
      async executeAircraftControlAction() {
        called = true;
        return { ok: true };
      },
    };
    const ws = buildWs({ privileged: true });
    const token = buildProfileToken(profileLoader);

    await handleClientMessage(
      ws,
      {
        type: 'executeAircraftControl',
        requestId: 'stale-profile-1',
        ...token,
        profileRevision: token.profileRevision + 1,
        control: 'gear',
        operation: 'down',
      },
      buildContext(provider, { lastSimState: buildStableSimState() })
    );

    assert.equal(called, false);
    assert.equal(ws.messages.length, 1);
    assert.equal(ws.messages[0].type, 'aircraftControlResult');
    assert.equal(ws.messages[0].requestId, 'stale-profile-1');
    assert.equal(ws.messages[0].ok, false);
    assert.equal(ws.messages[0].code, 'stale_profile');
  });
});

test('executeAircraftControl WebSocket message rejects disconnected simulator state before provider call', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const profileLoader = require(resolveBackendPath('aircraft', 'profiles', 'aircraft-profile-loader.js'));
    setActiveBroadGenericControlProfile(profileLoader);

    let called = false;
    const provider = {
      async executeAircraftControlAction() {
        called = true;
        return { ok: true };
      },
    };
    const ws = buildWs({ privileged: true });

    await handleClientMessage(
      ws,
      {
        type: 'executeAircraftControl',
        requestId: 'sim-down-1',
        ...buildProfileToken(profileLoader),
        control: 'gear',
        operation: 'down',
      },
      buildContext(provider, {
        lastSimState: {
          type: 'simState',
          simconnectConnected: false,
          inMenu: false,
        },
      })
    );

    assert.equal(called, false);
    assert.equal(ws.messages.length, 1);
    assert.equal(ws.messages[0].type, 'aircraftControlResult');
    assert.equal(ws.messages[0].requestId, 'sim-down-1');
    assert.equal(ws.messages[0].ok, false);
    assert.equal(ws.messages[0].code, 'sim_disconnected');
  });
});

test('saved route target replies echo the snapshot request ID, including on read failure', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const ws = buildWs();
    const target = { icao: 'YMMB', name: 'Moorabbin', lat: -37.9757, lon: 145.0983 };
    const context = buildContext(null, { getDestinationTarget: () => target,
      getOriginTarget: () => { throw new Error('read failed'); } });
    await handleClientMessage(ws, { type: 'requestDestinationTarget', requestId: 'saved-destination' }, context);
    await handleClientMessage(ws, { type: 'requestOriginTarget', requestId: 'saved-origin' }, context);
    await handleClientMessage(ws, { type: 'requestDestinationTarget' }, context);
    assert.deepEqual(ws.messages, [
      { type: 'destinationTarget', requestId: 'saved-destination', target },
      { type: 'originTarget', requestId: 'saved-origin', target: null, error: 'Internal error' },
      { type: 'destinationTarget', target },
    ]);
  });
});

test('requestState replays reconnect snapshot messages', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const { PHASES } = require(resolveBackendPath('lifecycle', 'phases.js'));
    const ws = buildWs();
    const flightCsvWriter = buildFlightCsvWriter('active-flight.csv');

    await handleClientMessage(
      ws,
      { type: 'requestState' },
      buildContext(null, {
        lastSimState: { type: 'simState', inMenu: false },
        getPhase() {
          return PHASES.APPROACH;
        },
        flightCsvWriter,
      })
    );

    assert.deepEqual(
      ws.messages.map((message) => message.type),
      ['simState', 'phase', 'flightRecording', 'flightPlan', 'appSettings'],
    );
    assert.equal(ws.messages[2].status, 'recording');
    assert.equal(ws.messages[2].fileName, 'active-flight.csv');
    assert.deepEqual(ws.messages[3], { type: 'flightPlan', cleared: true, username: '' });
  });
});

test('requestState replays latest live telemetry snapshot without duplicate lifecycle messages', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const { PHASES } = require(resolveBackendPath('lifecycle', 'phases.js'));
    const ws = buildWs();
    const flightCsvWriter = buildFlightCsvWriter('active-flight.csv');

    await handleClientMessage(
      ws,
      { type: 'requestState' },
      buildContext(null, {
        lastSimState: { type: 'simState', simconnectConnected: true, inMenu: false },
        replayMessages: [
          { type: 'simState', simconnectConnected: true, inMenu: false },
          { type: 'aircraftProfile', profile: { id: 'bundled/msfs/inibuilds-tristar', name: 'iniBuilds L-1011 TriStar' } },
          { type: 'phase', value: PHASES.CRUISE },
          { type: 'flightRecording', status: 'recording', fileName: 'stale.csv' },
          { type: 'flightPlan', origin: 'YSSY', destination: 'YMMB', arrivalRunway: '13R' },
          { type: 'altitude', msl: 17000, ra: 5200 },
        ],
        getPhase() {
          return PHASES.APPROACH;
        },
        flightCsvWriter,
      })
    );

    assert.deepEqual(
      ws.messages.map((message) => message.type),
      ['simState', 'aircraftProfile', 'altitude', 'phase', 'flightRecording', 'flightPlan', 'appSettings'],
    );
    assert.equal(ws.messages[1].profile.name, 'iniBuilds L-1011 TriStar');
    assert.equal(ws.messages[2].msl, 17000);
    assert.equal(ws.messages[3].value, PHASES.APPROACH);
    assert.equal(ws.messages[4].fileName, 'active-flight.csv');
    assert.equal(ws.messages[5].cleared, true);
  });
});

test('a panel reconnecting after dispatch was cleared receives the current plan state', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const desktop = buildWs({ privileged: true });
    const panel = buildWs();
    let origin = null;
    let destination = null;
    const broadcasts = [];
    const context = buildContext(null, {
      getOriginTarget: () => origin,
      getDestinationTarget: () => destination,
      setOriginTarget: target => (origin = target),
      setDestinationTarget: target => (destination = target),
      clearOriginTarget: () => { origin = null; },
      clearDestinationTarget: () => { destination = null; },
      broadcast: message => broadcasts.push(message),
      getPhase: () => null,
      flightCsvWriter: buildFlightCsvWriter('', { isRecording: () => false }),
    });
    const plan = { type: 'flightPlan', username: 'fixture-pilot', origin: 'YSSY', destination: 'YMMB', arrivalRunway: '13R' };
    await handleClientMessage(desktop, plan, context);
    const originResult = { type: 'setOriginTarget', fromFlightPlan: true, target: { icao: 'YSSY', lat: -33.9461, lon: 151.1772 } };
    const destinationResult = { type: 'setDestinationTarget', fromFlightPlan: true, target: { icao: 'YMMB', lat: -37.9757, lon: 145.0983 } };
    await handleClientMessage(desktop, originResult, context);
    await handleClientMessage(desktop, destinationResult, context);
    assert.deepEqual([origin, destination], [originResult.target, destinationResult.target]);
    await handleClientMessage(panel, { type: 'requestState' }, context);
    assert.equal(panel.messages.find(message => message.type === 'flightPlan')?.arrivalRunway, '13R');

    const cleared = { type: 'flightPlan', cleared: true, username: '' };
    await handleClientMessage(desktop, cleared, context);
    assert.deepEqual(broadcasts.slice(-3), [
      { type: 'originTarget', target: null },
      { type: 'destinationTarget', target: null },
      cleared,
    ]);
    const otherDesktop = buildWs({ privileged: true });
    const afterClear = broadcasts.length;
    await handleClientMessage(otherDesktop, originResult, context);
    await handleClientMessage(otherDesktop, destinationResult, context);
    assert.equal(broadcasts.length, afterClear, 'late plan lookups cannot republish a cleared airport');
    const reconnectedPanel = buildWs();
    await handleClientMessage(reconnectedPanel, { type: 'requestState' }, context);
    assert.deepEqual(reconnectedPanel.messages.filter(message => message.type === 'flightPlan'), [cleared]);
    await handleClientMessage(reconnectedPanel, { type: 'requestOriginTarget' }, context);
    await handleClientMessage(reconnectedPanel, { type: 'requestDestinationTarget' }, context);
    assert.deepEqual(reconnectedPanel.messages.slice(-2), [
      { type: 'originTarget', target: null },
      { type: 'destinationTarget', target: null },
    ]);
  });
});

test('dispatch replay preserves explicit map target changes for a newly opened panel', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const { sanitizeTarget } = require(resolveBackendPath('core', 'flight-plan', 'destination-target-store.js'));
    const desktop = buildWs({ privileged: true });
    const broadcasts = [];
    const context = buildContext(null, {
      getPhase: () => null,
      flightCsvWriter: buildFlightCsvWriter('', { isRecording: () => false }),
      broadcast: message => broadcasts.push(message),
      setOriginTarget: sanitizeTarget,
      clearDestinationTarget() {},
    });
    const plan = { type: 'flightPlan', username: 'fixture-pilot', origin: 'YSSY', destination: 'YMMB', generatedAt: 1795212000 };
    await handleClientMessage(desktop, { ...plan, mapTargetOverrides: ['origin'] }, context);
    assert.equal(broadcasts.at(-1).mapTargetOverrides, undefined, 'only applied map changes establish an override');
    await handleClientMessage(desktop, { type: 'setOriginTarget', target: { icao: 'YMML', lat: -37.6733, lon: 144.8433 } }, context);
    await handleClientMessage(desktop, { type: 'clearDestinationTarget' }, context);
    await handleClientMessage(desktop, plan, context);
    assert.deepEqual(broadcasts.at(-1).mapTargetOverrides, ['origin', 'destination']);
    const panel = buildWs();
    await handleClientMessage(panel, { type: 'requestState' }, context);
    assert.deepEqual(panel.messages.find(message => message.type === 'flightPlan').mapTargetOverrides, ['origin', 'destination']);
    await handleClientMessage(desktop, { ...plan, destination: 'YMAV' }, context);
    assert.deepEqual(broadcasts.at(-1).mapTargetOverrides, ['origin']);
    await handleClientMessage(desktop, { ...plan, generatedAt: plan.generatedAt + 86400 }, context);
    assert.equal(broadcasts.at(-1).mapTargetOverrides, undefined);
  });
});

test('requestState sends toolbar history after its aircraft only to explicit history subscribers', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const { createSimbridgeRuntimeState, rememberReplayMessage, getReplayMessages } = require(resolveBackendPath('core', 'runtime', 'simbridge-runtime-state.js'));
    const state = createSimbridgeRuntimeState();
    rememberReplayMessage(state, { type: 'aircraftProfile', profile: { _profileKey: 'bundled/msfs/pmdg-737', aircraftTitle: '737' } });
    rememberReplayMessage(state, { type: 'landing', final: true, grade: 'HARD' });
    const subscriptions = new Set(['toolbarFlightHistory']);
    for (const subscribed of [false, true]) {
      const ws = Object.assign(buildWs(), { __ffSubscribedTypes: subscribed ? subscriptions : null });
      await handleClientMessage(ws, { type: 'requestState' }, buildContext(null, {
        // Deliberately include history even for the ordinary client to check
        // the handler's independent opt-in guard as well as core selection.
        replayMessages: getReplayMessages(state, subscriptions),
        getPhase() { return null; },
        flightCsvWriter: buildFlightCsvWriter('', { isRecording() { return false; } }),
      }));
      const history = ws.messages.find(message => message.type === 'toolbarFlightHistory');
      assert.equal(Boolean(history), subscribed);
      assert.ok(!ws.messages.some(message => ['landing', 'flightViolation', 'ultimateStabilityScore'].includes(message.type)));
      if (subscribed) {
        assert.equal(history.landing.grade, 'HARD');
        assert.ok(ws.messages.findIndex(message => message.type === 'aircraftProfile') < ws.messages.indexOf(history));
      }
    }
  });
});

test('requestState clears stale recording indicators when no flight is recording', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const { PHASES } = require(resolveBackendPath('lifecycle', 'phases.js'));
    const ws = buildWs();
    const flightCsvWriter = buildFlightCsvWriter('', {
      isRecording() {
        return false;
      },
    });

    await handleClientMessage(
      ws,
      { type: 'requestState' },
      buildContext(null, {
        lastSimState: { type: 'simState', simconnectConnected: true, inMenu: false },
        getPhase() {
          return PHASES.PARKED;
        },
        flightCsvWriter,
      })
    );

    const recordingMessage = ws.messages.find((message) => message.type === 'flightRecording');
    assert.equal(recordingMessage?.status, 'stopped');
  });
});

test('requestState restores current recording size and terminal state through the runtime snapshot', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    for (const current of [
      { type: 'flightRecording', status: 'recording', recordingSessionId: 'current-flight', sizeBytes: 862208 },
      { type: 'flightRecording', status: 'finalizing' },
      { type: 'flightRecording', status: 'failed', error: 'Low disk space' },
      { type: 'flightRecording', status: 'stopped' },
    ]) {
      const ws = buildWs();
      await handleClientMessage(ws, { type: 'requestState' }, buildContext(null, {
        getFlightRecordingStatus: () => current,
        getPhase: () => null,
        replayMessages: [{ type: 'flightRecording', status: 'recording', sizeBytes: 100 }],
      }));
      assert.deepEqual(ws.messages.filter(message => message.type === 'flightRecording'), [current]);
    }
  });
});

test('endFlightManual waits for CSV finalization before reporting success', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const ws = buildWs({ privileged: true });
    const csvPath = path.join(os.tmpdir(), 'manual-finalized-flight.csv');
    let endCall = null;
    let resolveFinalize;
    const broadcasts = [];
    const finalizePromise = new Promise((resolve) => {
      resolveFinalize = resolve;
    });

    const pending = handleClientMessage(
      ws,
      { type: 'endFlightManual' },
      buildContext(null, {
        flightActive: true,
        timeNow: () => 123456,
        flightCsvWriter: buildFlightCsvWriter(csvPath),
        broadcast(message) {
          broadcasts.push(message);
        },
        endFlight(nowEpochMs, reason) {
          endCall = { nowEpochMs, reason };
          return finalizePromise;
        },
      })
    );

    await Promise.resolve();
    assert.deepEqual(endCall, { nowEpochMs: 123456, reason: 'user_manual' });
    assert.equal(ws.messages.length, 0, 'success should wait until CSV finalization resolves');
    assert.deepEqual(broadcasts, [
      { type: 'flightRecording', status: 'finalizing' },
    ]);

    resolveFinalize({ filePath: csvPath, rowCount: 12345 });
    await pending;

    assert.equal(ws.messages.length, 1);
    assert.deepEqual(broadcasts, [
      { type: 'flightRecording', status: 'finalizing' },
      { type: 'flightRecording', status: 'stopped' },
    ]);
    assert.equal(ws.messages[0].type, 'endFlightResult');
    assert.equal(ws.messages[0].success, true);
    assert.equal(ws.messages[0].fileName, path.basename(csvPath));
    assert.equal(ws.messages[0].rowCount, 12345);
  });
});

test('startRecording delegates to manual flight start lifecycle action', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const ws = buildWs({ privileged: true });
    const starts = [];

    await handleClientMessage(
      ws,
      { type: 'startRecording' },
      buildContext(null, {
        startFlightManual() {
          starts.push('start');
          return {
            success: true,
            reason: 'user_manual',
            flightId: 'manual-flight-id',
            fileName: 'manual-flight-id.csv',
          };
        },
      })
    );

    assert.deepEqual(starts, ['start']);
    assert.equal(ws.messages.length, 1);
    assert.equal(ws.messages[0].type, 'startFlightResult');
    assert.equal(ws.messages[0].success, true);
    assert.equal(ws.messages[0].reason, 'user_manual');
    assert.equal(ws.messages[0].flightId, 'manual-flight-id');
    assert.equal(ws.messages[0].fileName, 'manual-flight-id.csv');
  });
});

test('startRecording rejects disconnected simulator state before lifecycle action', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const ws = buildWs({ privileged: true });
    let called = false;

    await handleClientMessage(
      ws,
      { type: 'startRecording' },
      buildContext(null, {
        lastSimState: { type: 'simState', simconnectConnected: false, inMenu: false },
        startFlightManual() {
          called = true;
          return { success: true };
        },
      })
    );

    assert.equal(called, false);
    assert.equal(ws.messages.length, 1);
    assert.equal(ws.messages[0].type, 'startFlightResult');
    assert.equal(ws.messages[0].success, false);
    assert.equal(ws.messages[0].reason, 'user_manual');
    assert.equal(ws.messages[0].error, 'Simulator telemetry is not connected');
  });
});

test('startRecording requires a privileged client session', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const ws = buildWs();
    let called = false;

    await handleClientMessage(
      ws,
      { type: 'startRecording' },
      buildContext(null, {
        startFlightManual() {
          called = true;
          return { success: true };
        },
      })
    );

    assert.equal(called, false);
    assert.equal(ws.messages.length, 1);
    assert.equal(ws.messages[0].type, 'startFlightResult');
    assert.equal(ws.messages[0].success, false);
    assert.match(ws.messages[0].error, /Privileged session required/);
  });
});

test('endFlightManual skips finalizing indicator when no CSV recording is active', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const ws = buildWs({ privileged: true });
    const broadcasts = [];
    let endCall = null;

    await handleClientMessage(
      ws,
      { type: 'endFlightManual' },
      buildContext(null, {
        flightActive: true,
        timeNow: () => 654321,
        flightCsvWriter: {
          isRecording() {
            return false;
          },
        },
        broadcast(message) {
          broadcasts.push(message);
        },
        endFlight(nowEpochMs, reason) {
          endCall = { nowEpochMs, reason };
          return Promise.resolve(null);
        },
      })
    );

    assert.deepEqual(endCall, { nowEpochMs: 654321, reason: 'user_manual' });
    assert.deepEqual(broadcasts, [
      { type: 'flightRecording', status: 'stopped' },
    ]);
    assert.equal(ws.messages.length, 1);
    assert.equal(ws.messages[0].type, 'endFlightResult');
    assert.equal(ws.messages[0].success, true);
    assert.equal(ws.messages[0].fileName, undefined);
    assert.equal(ws.messages[0].rowCount, undefined);
  });
});

test('endFlightManual broadcasts recording error when CSV finalization fails', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const ws = buildWs({ privileged: true });
    const broadcasts = [];

    await handleClientMessage(
      ws,
      { type: 'endFlightManual' },
      buildContext(null, {
        flightActive: true,
        flightCsvWriter: buildFlightCsvWriter(path.join(os.tmpdir(), 'manual-failed-flight.csv')),
        broadcast(message) {
          broadcasts.push(message);
        },
        async endFlight() {
          throw new Error('writer failed');
        },
      })
    );

    assert.deepEqual(broadcasts, [
      { type: 'flightRecording', status: 'finalizing' },
      { type: 'flightRecording', status: 'error', error: 'Failed to end flight' },
    ]);
    assert.equal(ws.messages.length, 1);
    assert.equal(ws.messages[0].type, 'endFlightResult');
    assert.equal(ws.messages[0].success, false);
    assert.equal(ws.messages[0].error, 'Failed to end flight');
  });
});

test('requestAppSettings omits local paths and log statistics outside the desktop', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const remoteFull = { ...buildWs({ privileged: true }), __ffLoopbackClient: false };
    for (const ws of [buildWs(), buildWs({ aircraftControl: true }), remoteFull]) {
      await handleClientMessage(ws, { type: 'requestAppSettings' }, buildContext(null));
      assert.equal(ws.messages.length, 1);
      const [settings] = ws.messages;
      assert.equal(settings.type, 'appSettings');
      assert.equal(settings.settingsFile, "Stored on this PC in FlightFabric's settings folder");
      assert.match(settings.storage.settingsFile, /Stored on this PC/);
      assert.doesNotMatch(settings.storage.flightLogsDir, /AppData|Users|FlightLogs/);
      for (const key of ['flightLogsExists', 'flightLogsFileCount', 'flightLogsTotalBytes']) {
        assert.equal(key in settings.storage, false);
      }
    }
    const broadcasts = [];
    await handleClientMessage(remoteFull, { type: 'saveAppSettings', settings: {}, requestId: 'save' },
      buildContext(null, { broadcast: message => broadcasts.push(message) }));
    const saved = remoteFull.messages.at(-1);
    assert.equal(saved.ok, true);
    assert.equal(saved.requestId, 'save');
    assert.deepEqual(saved.storage, remoteFull.messages[0].storage);
    assert.deepEqual(broadcasts[0].storage, saved.storage);
  });
});

test('requestAppSettings exposes resolved storage paths to privileged websocket snapshots', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const storagePaths = require(resolveBackendPath('utils', 'storage-paths.js'));
    const flightLogsDir = require(resolveBackendPath('utils', 'flight-logs-dir.js'));
    const ws = buildWs({ privileged: true });

    await handleClientMessage(
      ws,
      { type: 'requestAppSettings' },
      buildContext(null)
    );

    assert.equal(ws.messages.length, 1);
    assert.equal(ws.messages[0].type, 'appSettings');
    assert.equal(ws.messages[0].settingsFile, storagePaths.getSettingsFilePath());
    assert.equal(ws.messages[0].storage.appDataDir, storagePaths.getAppDataRoot());
    assert.equal(ws.messages[0].storage.settingsFile, storagePaths.getSettingsFilePath());
    assert.equal('aircraftProfilesDir' in ws.messages[0].storage, false);
    assert.match(ws.messages[0].storage.bundledAircraftProfilesDir, /backend[\\/]aircraft[\\/]aircraft-definitions$/);
    assert.equal('cabinAnnouncementAudioDir' in ws.messages[0].storage, false);
    assert.equal('themesDir' in ws.messages[0].storage, false);
    assert.equal('logbookFile' in ws.messages[0].storage, false);
    assert.equal(ws.messages[0].storage.destinationTargetFile, storagePaths.getDestinationTargetFilePath());
    assert.equal(ws.messages[0].storage.originTargetFile, storagePaths.getOriginTargetFilePath());
    assert.equal(ws.messages[0].storage.flightLogsDir, flightLogsDir.resolveFlightLogsDir());
    assert.equal(typeof ws.messages[0].storage.flightLogsExists, 'boolean');
    assert.equal(typeof ws.messages[0].storage.flightLogsFileCount, 'number');
    assert.equal(typeof ws.messages[0].storage.flightLogsTotalBytes, 'number');
  });
});

test('a paired control browser receives the complete live dial definitions including both altitude scales', async () => {
  await withTempAppData(async () => {
    const { loadProfile } = require(resolveBackendPath('aircraft', 'profiles', 'aircraft-profile-loader.js'));
    const { buildAircraftCommandCatalogue } = require(resolveBackendPath('aircraft', 'control', 'aircraft-command-catalogue.js'));
    const { projectServerMessageForClient } = require(resolveBackendPath('core', 'messages', 'server-message-projection.js'));
    const profile = loadProfile('bundled/msfs/fenix-a320');
    const aircraftCommands = buildAircraftCommandCatalogue(profile, { profileRevision: 1, resolveControl: () => ({ ok: true }) });
    const paired = projectServerMessageForClient(buildWs({ aircraftControl: true }), {
      type: 'aircraftProfile', profile: { id: profile.id, name: profile.name }, controlCapabilities: { aircraftCommands },
    });
    const live = paired.controlCapabilities.aircraftCommands.commands;
    const altitude = live.find(command => command.id === 'flightGuidance.altitude.set');
    assert.deepEqual(altitude.dial.scaleCommands, {
      hundred: 'flightGuidance.altitudeHundred.set', thousand: 'flightGuidance.altitudeThousand.set',
    });
    for (const command of aircraftCommands.commands.filter(command => command.dial)) {
      assert.deepEqual(live.find(c => c.id === command.id)?.dial, command.dial, command.id);
    }
  });
});

test('personal standard controls use fixed MSFS events and shared input limits only for the matching aircraft', async () => {
  await withTempAppData(async () => {
    const loader = require(resolveBackendPath('aircraft', 'profiles', 'aircraft-profile-loader.js'));
    const { loadUserAircraft } = require(resolveBackendPath('aircraft', 'control', 'aircraft-command-catalogue.js'));
    const { userAircraft } = require(resolveBackendPath('aircraft', 'control', 'user-aircraft.js'));
    const service = require(resolveBackendPath('aircraft', 'control', 'aircraft-control-service.js'));
    const { SimConnectTelemetryProvider } = require(resolveBackendPath('telemetry-provider', 'simconnect-telemetry-provider.js'));
    const root = require(resolveBackendPath('utils', 'storage-paths.js')).getAppDataRoot();
    const folder = path.join(root, 'Custom', 'Aircraft');
    fs.mkdirSync(folder, { recursive: true });
    const load = (replace, add = {}) => {
      fs.writeFileSync(path.join(folder, 'test.yaml'), JSON.stringify({
        schemaVersion: 1, override: 'bundled/msfs/asobo-787', replace, add,
      }));
      loadUserAircraft(root, loader.loadUserAircraftBase);
      return loader.setActiveProfileFromTitle('787-10');
    };
    const events = [];
    const bridge = { getSnapshot: () => ({ status: 'running' }),
      sendEvent: async (...args) => { events.push(args); return { ok: true }; } };
    const provider = new SimConnectTelemetryProvider();
    provider._lvarBridge = bridge;
    provider._ensureControlWriteBridge = async () => bridge;
    provider._connected = true;
    const standard = { standard: true };
    const execute = (commandId, value?) => service.executeAircraftCommand(provider, {
      ...buildProfileToken(loader), commandId, input: value === undefined ? {} : { value },
    }, { requireProfileToken: true });
    try {
      for (const id of ['radios.nav1.swap', 'surfaces.spoilers.set', 'flightGuidance.mach.set']) {
        load({ [id]: standard });
        assert.equal(userAircraft.issues.length, 1, id);
      }
      load({ 'flightGuidance.heading.set': standard }, { 'surfaces.autobrake.stepUp': { ...standard, value: 2 } });
      assert.equal(userAircraft.issues.length, 1);
      load({ 'flightGuidance.heading.set': standard, 'flightGuidance.verticalSpeed.set': standard,
        'radios.nav1.setStandby': standard, 'surfaces.spoilersArmed.set': standard },
      { 'radios.com2.setStandby': standard, 'surfaces.autobrake.stepUp': standard });
      assert.deepEqual(userAircraft.issues, []);
      for (const [id, value] of [['flightGuidance.heading.set', 360], ['radios.com2.setStandby', 124.870],
        ['radios.nav1.setStandby', 113.92], ['surfaces.spoilersArmed.set', 1], ['surfaces.autobrake.stepUp', 1]]) {
        assert.equal((await execute(id, value)).ok, false);
      }
      assert.deepEqual(events, []);
      for (const [id, value] of [['flightGuidance.heading.set', 270], ['flightGuidance.verticalSpeed.set', -300],
        ['radios.nav1.setStandby', 113.95], ['radios.com2.setStandby', 124.875],
        ['surfaces.spoilersArmed.set', false], ['surfaces.autobrake.stepUp', undefined]]) {
        const result = await execute(id, value);
        assert.equal(result.ok, true, `${id} ${result.code}`);
      }
      assert.deepEqual(events, [
        ['HEADING_BUG_SET', 270, [0]], ['AP_VS_VAR_SET_ENGLISH', -300, [0]],
        ['NAV1_STBY_SET', 0x1395, []], ['COM2_STBY_RADIO_SET_HZ', 124875000, []],
        ['SPOILERS_ARM_OFF', 0, []], ['INCREASE_AUTOBRAKE_CONTROL', 0, []],
      ]);
      loader.setActiveProfileFromTitle('747-8i');
      assert.equal((await execute('flightGuidance.heading.set', 270)).ok, false);
      assert.equal(events.length, 6);
    } finally {
      loadUserAircraft(path.join(root, 'empty'), loader.loadUserAircraftBase);
    }
  });
});

test('bundled airliner controls preserve the base example IDs, voice phrases and simulator writes without personal files', async () => {
  await withTempAppData(async () => {
    const loader = require(resolveBackendPath('aircraft', 'profiles', 'aircraft-profile-loader.js'));
    const service = require(resolveBackendPath('aircraft', 'control', 'aircraft-control-service.js'));
    const { userAircraft } = require(resolveBackendPath('aircraft', 'control', 'user-aircraft.js'));
    const { readUserYaml } = require(resolveBackendPath('aircraft', 'integration-engine', 'yaml-reader.js'));
    const capabilities = { simulator: 'msfs', actionTypes: ['key-event', 'input-event'] };
    const catalogue = profile => service.buildAircraftControlCapabilities(profile, { capabilities }).aircraftCommands;
    for (const file of ['asobo-787/787-10.yaml', 'workingtitle-747-8/747-8i.yaml', 'microsoft-737-max-8/737-max-8.yaml',
      'inibuilds-a320neo-v2/a320neo-v2.yaml', 'inibuilds-a330/a330-200rr.yaml']) {
      const base = readUserYaml(path.join(ROOT, 'backend', 'aircraft', 'profiles', 'examples', file));
      const profile = loader.loadProfile(base.override);
      const commands = catalogue(profile);
      const studio = service.buildPanelDesignCatalogue(profile);
      assert.equal(userAircraft.get(profile), undefined);
      assert.equal(commands.panelProfileKey, undefined);
      assert.deepEqual(commands.personalAliases, base.aliases, file);
      for (const commandId of Object.keys({ ...base.replace, ...base.add })) {
        const item = base.replace?.[commandId] ?? base.add[commandId];
        const label = file + ' ' + commandId;
        assert.equal(commands.commands.filter(command => command.id === commandId).length, 1, label);
        assert.deepEqual(studio.commands.find(command => command.id === commandId)?.input,
          commands.commands.find(command => command.id === commandId).input, label);
        for (const value of item.input === 'number' ? [item.min, item.max] : [false, true]) {
          const result = service.resolveAircraftCommand({ commandId, input: { value } }, { profile, capabilities });
          assert.equal(result.ok, true, label);
          if (item.standard) {
            assert.deepEqual(result.action, { ...service.GENERIC_MSFS_ACTIONS.lights[commandId.split('.')[1]], value }, label);
          } else {
            const encoded = typeof value === 'boolean' ? item.values?.[value ? 'on' : 'off'] ?? Number(value) : value;
            assert.deepEqual(result.action, { type: 'input-event', name: item.inputEvent, value: encoded }, label);
          }
        }
      }
    }
    assert.deepEqual(userAircraft.profiles, []);
    for (const id of ['inibuilds-a321lr', 'inibuilds-a310', 'horizon-787-9', 'kuro-787-8', 'headwind-a330']) {
      const profile = loader.loadProfile('bundled/msfs/' + id);
      assert.equal(profile.id, id);
      const commands = catalogue(profile);
      assert(!commands.commands.some(command => command.id.startsWith('user.')), id);
      assert.equal(commands.personalAliases, undefined, id);
    }
    assert.equal(catalogue(loader.setActiveProfileFromTitle('A330-BelugaXL')).personalAliases, undefined);
  });
});

test('bundled controls retain provider and profile guards and allow a partial legacy override', async () => {
  await withTempAppData(async () => {
    const loader = require(resolveBackendPath('aircraft', 'profiles', 'aircraft-profile-loader.js'));
    const { loadUserAircraft } = require(resolveBackendPath('aircraft', 'control', 'aircraft-command-catalogue.js'));
    const { userAircraft } = require(resolveBackendPath('aircraft', 'control', 'user-aircraft.js'));
    const { buildAircraftControlCapabilities } = require(resolveBackendPath('aircraft', 'control', 'aircraft-control-service.js'));
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const root = require(resolveBackendPath('utils', 'storage-paths.js')).getAppDataRoot();
    const folder = path.join(root, 'Custom', 'Aircraft');
    fs.mkdirSync(folder, { recursive: true });
    const capabilities = { simulator: 'msfs', actionTypes: ['key-event', 'input-event'] };
    const sent = [];
    let beforeWrite = () => {};
    const context = buildContext({
      getAircraftControlCapabilities: () => capabilities,
      async executeAircraftControlAction(action, options) {
        beforeWrite();
        const blocked = options.validateContext();
        if (blocked) return { ok: false, ...blocked };
        sent.push(action);
        return { ok: true, diagnostics: { name: action.name } };
      },
    }, { lastSimState: buildStableSimState() });
    const phone = buildWs({ aircraftControl: true });
    const send = async (commandId, value) => {
      await handleClientMessage(phone, { type: 'executeAircraftCommand', requestId: 'lighting',
        ...buildProfileToken(loader), commandId, input: { value } }, context);
      return phone.messages.at(-1);
    };
    const key = 'bundled/msfs/asobo-787';
    const first = 'user.panel1.set', second = 'user.panel2.set';
    try {
      loadUserAircraft(root, loader.loadUserAircraftBase);
      const bundled = loader.setActiveProfileFromTitle('787-10');
      assert.equal(userAircraft.get(bundled), undefined);
      assert.equal((await send(first, 101)).ok, false);
      capabilities.actionTypes.pop();
      assert.equal((await send(first, 25)).ok, false);
      capabilities.actionTypes.push('input-event');
      beforeWrite = () => loader.setActiveProfileFromTitle('747-8i');
      assert.equal((await send(first, 25)).code, 'stale_profile');
      assert.deepEqual(sent, []);
      beforeWrite = () => {};
      loader.setActiveProfileFromTitle('787-10');
      const reply = await send(first, 25);
      assert.equal(reply.ok, true, JSON.stringify(reply));
      assert(!JSON.stringify(reply).includes('LIGHTING_PANEL_1'));
      fs.writeFileSync(path.join(folder, 'panel.yaml'), JSON.stringify({
        schemaVersion: 1, override: key,
        add: { [first]: { label: 'My panel', input: 'number', min: 0, max: 100, inputEvent: 'EXAMPLE_PANEL' } },
        aliases: { 'my panel brightness {value}': { command: first } },
      }));
      loadUserAircraft(root, loader.loadUserAircraftBase);
      assert.deepEqual(userAircraft.issues, []);
      const profile = loader.setActiveProfileFromTitle('787-10');
      const commands = buildAircraftControlCapabilities(profile, { capabilities }).aircraftCommands;
      assert.equal(commands.panelProfileKey, key);
      assert.equal(commands.personalAliases['my panel brightness {value}'].command, first);
      assert.equal(commands.personalAliases['panel one brightness {value}'], undefined);
      assert.equal(commands.personalAliases['panel two brightness {value}'].command, second);
      assert.equal((await send(first, 50)).ok, true);
      assert.equal((await send(second, 75)).ok, true);
      assert.deepEqual(sent, [
        { type: 'input-event', name: 'LIGHTING_PANEL_1', value: 25 },
        { type: 'input-event', name: 'EXAMPLE_PANEL', value: 50 },
        { type: 'input-event', name: 'LIGHTING_PANEL_2', value: 75 },
      ]);
    } finally {
      loadUserAircraft(path.join(root, 'empty'), loader.loadUserAircraftBase);
    }
  });
});

test('aircraft phrases take precedence over global, bundled and shared commands for the active profile', async () => {
  await withTempAppData(async () => {
    const { interpretAircraftVoiceCommand: interpret } = require(path.join(ROOT, 'frontend/src/voice/command-interpreter.js'));
    const loader = require(resolveBackendPath('aircraft', 'profiles', 'aircraft-profile-loader.js'));
    const { loadUserAircraft } = require(resolveBackendPath('aircraft', 'control', 'aircraft-command-catalogue.js'));
    const { userAircraft } = require(resolveBackendPath('aircraft', 'control', 'user-aircraft.js'));
    const { buildAircraftControlCapabilities } = require(resolveBackendPath('aircraft', 'control', 'aircraft-control-service.js'));
    const root = require(resolveBackendPath('utils', 'storage-paths.js')).getAppDataRoot();
    const folder = path.join(root, 'Custom', 'Aircraft');
    fs.mkdirSync(folder, { recursive: true });
    const all = { command: 'lights.landing.set', value: true };
    fs.writeFileSync(path.join(root, 'Custom', 'voice.yaml'), JSON.stringify({
      schemaVersion: 1, aliases: {
        'landing one on': all, 'all landing lamps on': all, 'lets hit it': all,
        'panel one brightness fifty': { command: 'configuration.lighting.all', value: 50 }, 'landing two on': all,
        'panel lights {value}': { command: 'configuration.lighting.all' },
        'set panel lighting fifty': { command: 'configuration.lighting.all', value: 50 },
      },
    }));
    const load = override => {
      fs.writeFileSync(path.join(folder, '787.yaml'), JSON.stringify({
        schemaVersion: 1, override: 'bundled/msfs/asobo-787', ...override,
      }));
      loadUserAircraft(root, loader.loadUserAircraftBase);
      assert.deepEqual(userAircraft.issues, []);
      const profile = loader.setActiveProfileFromTitle('787-10');
      return buildAircraftControlCapabilities(profile, {
        capabilities: { simulator: 'msfs', actionTypes: ['key-event', 'input-event'] },
      }).aircraftCommands;
    };
    try {
      const shortcuts = {
        'Landing Two On': { command: 'user.landing3.set', value: true },
        'lets hit it': { command: 'user.landing1.set', value: true },
        'landing lights on': { command: 'user.landing1.set', value: true },
        'panel lights {value}': { command: 'user.panel1.set' },
        'panel one brightness sixty': { command: 'user.panel2.set', value: 60 },
        'my panel brightness {value}': { command: 'user.panel1.set' },
        'my panel brightness fifty': { command: 'user.panel2.set', value: 50 },
      };
      const catalogue = load({ aliases: shortcuts });
      const aliases = catalogue.personalAliases;
      assert.equal(aliases['landing one on'].command, all.command);
      assert.equal(aliases['landing two on'].command, 'user.landing3.set');
      assert.equal(interpret("let's hit it", catalogue).commandId, 'user.landing1.set');
      assert.equal(interpret('landing lights on', catalogue).commandId, 'user.landing1.set');
      assert.equal(interpret('landing lights off', catalogue).commandId, all.command);
      assert.equal(interpret('panel lights fifty', catalogue).commandId, 'user.panel1.set');
      assert.equal(interpret('landing two off', catalogue).commandId, 'user.landing2.set');
      assert.equal(interpret('all landing lamps on', catalogue).commandId, all.command);
      // The global all-lighting preset is absent here. Do not silently operate
      // the bundled panel dimmer instead.
      assert.equal(interpret('panel one brightness fifty', catalogue).reason, 'unavailable');
      assert.equal(interpret('panel one brightness sixty', catalogue).commandId, 'user.panel2.set');
      assert.equal(interpret('panel one brightness seventy', catalogue).commandId, 'user.panel1.set');
      assert.equal(interpret('my panel brightness fifty', catalogue).reason, 'ambiguous');
      const other = buildAircraftControlCapabilities(loader.setActiveProfileFromTitle('FlyByWire A32NX'), {
        capabilities: { simulator: 'msfs', actionTypes: ['aircraft-integration', 'key-event', 'lvar', 'input-event'],
          integrationTransports: ['simconnect-sequence', 'lvar', 'input-event'] },
      }).aircraftCommands;
      assert(other.commands.some(item => item.id === 'configuration.lights.takeoff'));
      assert.equal(interpret("let's hit it", other).commandId, all.command);
      assert.equal(interpret('landing two on', other).commandId, all.command);
      for (const phrase of ['panel lights fifty', 'set panel lighting fifty']) {
        const match = interpret(phrase, other);
        assert.equal(match.commandId, 'configuration.lighting.all', phrase);
        assert.deepEqual(match.input, { value: 50 });
      }
      assert.equal(interpret('set panel lighting sixty', other).commandId, 'configuration.lighting.cockpit');
      assert.equal(interpret('panel lights', other).ok, false);
      assert.equal(interpret('panel lights one hundred ten', other).ok, false);
      const numeric = load({ aliases: { 'panel one brightness {value}': { command: 'user.panel2.set' } } });
      assert.equal(interpret('panel one brightness fifty', numeric).commandId, 'user.panel2.set');
      const replacement = load({
        replace: {
          'user.landing2.set': { label: 'My landing light', input: 'boolean', inputEvent: 'MY_LANDING_LIGHT' },
          'user.panel1.set': { label: 'My panel', input: 'number', min: 0, max: 100, inputEvent: 'MY_PANEL' },
        },
        aliases: shortcuts,
      });
      assert.equal(replacement.personalAliases['landing two on'].command, 'user.landing3.set');
      assert.equal(replacement.personalAliases['landing two off'], undefined);
      assert.deepEqual(replacement.personalAliases['landing one on'], aliases['landing one on']);
      assert.equal(interpret('panel one brightness sixty', replacement).commandId, 'user.panel2.set');
      assert.equal(interpret('panel one brightness seventy', replacement).reason, 'unmatched');
    } finally {
      loadUserAircraft(path.join(root, 'empty'), loader.loadUserAircraftBase);
    }
  });
});

async function withPersonalPresets(run) {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const { loadUserAircraft } = require(resolveBackendPath('aircraft', 'control', 'aircraft-command-catalogue.js'));
    const { userAircraft } = require(resolveBackendPath('aircraft', 'control', 'user-aircraft.js'));
    const service = require(resolveBackendPath('aircraft', 'control', 'aircraft-control-service.js'));
    const loader = require(resolveBackendPath('aircraft', 'profiles', 'aircraft-profile-loader.js'));
    const { interpretAircraftVoiceCommand: interpret } = require(path.join(ROOT, 'frontend/src/voice/command-interpreter.js'));
    const root = require(resolveBackendPath('utils', 'storage-paths.js')).getAppDataRoot();
    const folder = path.join(root, 'Custom', 'Aircraft');
    fs.mkdirSync(folder, { recursive: true });
    const guide = fs.readFileSync(path.join(ROOT, 'backend/aircraft/profiles/README.md'), 'utf8');
    const yaml = guide.split('### Personal presets')[1].split('```yaml')[1].split('```')[0];
    const load = (doc, title = 'FlyByWire A32NX') => {
      fs.writeFileSync(path.join(folder, 'personal.yaml'), typeof doc === 'string' ? doc : JSON.stringify(doc));
      loadUserAircraft(root, loader.loadUserAircraftBase);
      loader.setActiveProfileFromTitle(title);
    };
    const capabilities = { simulator: 'msfs', actionTypes: ['aircraft-integration', 'key-event', 'lvar', 'input-event'],
      integrationTransports: ['simconnect-sequence', 'lvar', 'input-event'] };
    const pc = buildWs({ privileged: true });
    const calls = [];
    const provider = {
      getAircraftControlCapabilities: () => capabilities,
      async executeAircraftControlAction(action, options) {
        calls.push({ action, ...options });
        return { ok: true, confirmedValue: options.request.value ?? true };
      },
    };
    const context = buildContext(provider, { lastSimState: buildStableSimState() });
    const catalogue = () => service.buildAircraftControlCapabilities(loader.getActiveProfile(), { capabilities }).aircraftCommands;
    let sequence = 0;
    const send = async (commandId, extra = {}, ws = pc, overrides = {}) => {
      const requestId = 'preset-' + ++sequence;
      await handleClientMessage(ws, { type: 'executeAircraftCommand', commandId, input: {},
        ...buildProfileToken(loader), ...extra, requestId }, { ...context, ...overrides });
      return ws.messages.find(item => item.requestId === requestId);
    };
    try {
      await run({ load, yaml, loader, catalogue, interpret, userAircraft, service, pc, send, provider, capabilities, calls });
    } finally {
      loadUserAircraft(path.join(root, 'empty'), loader.loadUserAircraftBase);
    }
  });
}

test('personal presets resolve the guide YAML and reject client-supplied actions or voice grants', async () => {
  await withPersonalPresets(async ({ load, yaml, userAircraft, catalogue, interpret, send, loader, calls }) => {
    load(yaml);
    assert.deepEqual(userAircraft.issues, []);
    const active = catalogue();
    const night = 'user.preset.nightCockpit';
    assert.deepEqual(active.localCommands.map(c => c.id), [night, 'user.preset.departureLights']);
    assert(!JSON.stringify([active.commands, active.inventory]).includes('user.preset.'));
    assert(!JSON.stringify(active.localCommands).includes('steps'));
    for (const phrase of ['night cockpit', 'going dark']) {
      assert.equal(interpret(phrase, active).commandId, night);
    }
    assert.equal(interpret('takeoff lights', active).commandId, 'configuration.lights.takeoff');
    assert.equal(calls.length, 0);
    for (const ws of [buildWs(), { ...buildWs(), __ffLoopbackClient: true, __ffToolbarPresetClient: true },
      { ...buildWs({ privileged: true }), __ffLoopbackClient: false }]) {
      assert.equal((await send(' ' + night, {}, ws)).ok, false);
    }
    assert.equal((await send(night, {}, undefined, { commandGrant: () => true })).ok, false);
    const phone = buildWs({ aircraftControl: true });
    assert.equal((await send(night, {}, phone, { commandGrant: () => true })).ok, false);
    assert.equal((await send(night, { phoneVoiceSessionId: 'session' }, phone)).ok, false);
    assert.equal((await send(night, { input: { value: 100 } })).code, 'invalid_command_input');
    assert.equal((await send(night, { profileRevision: active.profileRevision + 1 })).code, 'stale_profile');
    assert.equal(calls.length, 0);
    assert.equal((await send(night, { steps: [{ command: 'configuration.apu.start' }] })).code, 'invalid_command_request');
    assert.equal(calls.length, 0);
    const reply = await send(night);
    assert.equal(reply.confirmed, true, JSON.stringify(reply));
    assert.deepEqual(calls.map(c => [c.request.actionId, c.request.value]), [
      ['lighting.preset.panels.set', 25], ['lighting.preset.flood.set', 5], ['lighting.preset.captainDisplays.set', 45],
      ['lighting.preset.firstOfficerDisplays.set', 45], ['lighting.preset.engineDisplays.set', 45],
    ]);
    calls.length = 0;
    const lights = interpret('my departure lights', active);
    assert.equal((await send(lights.commandId)).ok, true);
    assert.deepEqual(calls.map(c => c.request.actionId), ['lights.landingLeft.on', 'lights.landingRight.on',
      'lights.runwayTurnoff.on', 'lights.nose.takeoff', 'lights.strobe.auto']);
    loader.setActiveProfileFromTitle('787-10');
    assert.equal(catalogue().localCommands, undefined);
    assert.equal(interpret('going dark', catalogue()).ok, false);
    assert.equal((await send(night)).ok, false);
    assert.equal(calls.length, 5);
  });
});

test('cockpit presets preserve set day and set night aliases without accepting incomplete commands', async () => {
  await withPersonalPresets(async ({ load, catalogue, interpret, userAircraft }) => {
    const personal = 'user.preset.redEye', panel = 'configuration.lighting.cockpit';
    load({
      schemaVersion: 1, override: 'bundled/msfs/fbw-a32nx',
      presets: { [personal]: { label: 'Red eye', steps: [{ command: panel, value: 12 }] } },
      aliases: {
        'set night': { command: personal },
        'set day': { command: panel, value: 60 },
        'start the': { command: personal },
      },
    });
    assert.deepEqual(userAircraft.issues, []);
    const live = catalogue();
    assert.equal(interpret('set night', live).commandId, personal);
    const day = interpret('set day', live);
    assert.equal(day.commandId, panel);
    assert.deepEqual(day.input, { value: 60 });
    assert.equal(interpret('start the', live).reason, 'invalid-value');
    for (const mode of ['day', 'night']) {
      for (const phrase of [mode + ' cockpit', mode + ' cockpit lighting']) {
        assert.equal(interpret(phrase, live).commandId, 'configuration.cockpit.' + mode, phrase);
      }
    }
  });
});

test('Panel Studio and paired screens only advertise built-in phrases that personal overrides leave available', async () => {
  await withPersonalPresets(async ({ load, catalogue, interpret, send, userAircraft, capabilities }) => {
    const { projectServerMessageForClient: project } = require(resolveBackendPath('core', 'messages', 'server-message-projection.js'));
    const phone = buildWs({ aircraftControl: true });
    const night = 'configuration.cockpit.night', personal = 'user.preset.redEye';
    const panel = 'configuration.lighting.cockpit', all = 'configuration.lighting.all';
    for (const both of [false, true]) {
      load({
        schemaVersion: 1, override: 'bundled/msfs/fbw-a32nx',
        presets: { [personal]: { label: 'Red eye', steps: [{ command: panel, value: 12 }] } },
        aliases: {
          'Night cockpit': { command: personal }, 'my private phrase': { command: personal },
          'lets hit it': { command: personal },
          ...(both ? { 'night cockpit lighting': { command: personal } } : {}),
          'panel lights {value}': { command: all },
          'swap com {value}': { command: all },
        },
      });
      assert.deepEqual(userAircraft.issues, []);
      const design = (await send('', { type: 'requestPanelStudio' })).catalogue;
      const live = catalogue();
      const paired = project(phone, { type: 'dataSources', controlCapabilities: { aircraftCommands: live } })
        .controlCapabilities.aircraftCommands;
      assert.equal(interpret('night cockpit', live).commandId, personal);
      assert.equal(interpret('night cockpit lighting', live).commandId, both ? personal : night);
      assert.equal(interpret("let's hit it", live).commandId, personal);
      assert.equal(interpret('panel lights fifty percent', live).commandId, all);
      assert.equal(interpret('swap com one', live).commandId, all);
      assert.equal(interpret('com one swap', live).commandId, 'radios.com1.swap');
      assert(live.commands.find(command => command.id === night).speech.patterns.includes('night cockpit'),
        'a paired projection must not change the desktop catalogue');
      for (const entries of [design.commands, paired.commands, paired.inventory]) {
        const speech = id => entries.find(command => command.id === id).speech;
        assert.deepEqual(speech(night).patterns, both ? [] : ['night cockpit lighting']);
        assert(!speech('configuration.lights.takeoff').patterns.includes("let's hit it"));
        assert.equal(speech(panel).example, undefined);
        assert(!speech(panel).patterns.includes('panel lights {value}'));
        assert(speech(panel).patterns.includes('set panel lights {value}'));
        const swap = speech('radios.com1.swap').patterns;
        assert(!swap.includes('swap com one') && !swap.includes('swap com 1'));
        assert.equal(swap[0], 'com one swap');
      }
      assert.doesNotMatch(JSON.stringify([design, paired]), /personalAliases|my private phrase|"steps"/);
    }

    capabilities.integrationTransports.push('sdk');
    const loc = 'flightGuidance.localizer.engage', approach = 'flightGuidance.approach.engage';
    load({ schemaVersion: 1, override: 'bundled/msfs/pmdg-737',
      aliases: { 'engage vor loc': { command: approach } } }, 'PMDG 737-800');
    assert.deepEqual(userAircraft.issues, []);
    const design = (await send('', { type: 'requestPanelStudio' })).catalogue;
    const live = catalogue();
    const paired = project(phone, { type: 'dataSources', controlCapabilities: { aircraftCommands: live } })
      .controlCapabilities.aircraftCommands;
    assert.equal(interpret('engage vor/loc', live).commandId, approach);
    assert.equal(interpret('engage localizer', live).commandId, loc);
    for (const entries of [design.commands, paired.commands, paired.inventory]) {
      const patterns = entries.find(command => command.id === loc).speech.patterns;
      assert(!patterns.includes('engage vor/loc') && !patterns.includes('engage vor loc'));
      assert.equal(patterns[0], 'engage localizer');
    }
  });
});

test('Panel Studio uses the exact model catalogue with the shared family revision and saved IDs', async () => {
  await withPersonalPresets(async ({ load, loader, send, calls, catalogue }) => {
    const profileKey = 'bundled/msfs/pmdg-737', modelKey = profileKey + '-900';
    const id = 'user.preset.ramp';
    load({ schemaVersion: 1, override: modelKey, presets: {
      [id]: { label: 'Ramp', steps: [{ command: 'lights.beacon.set', value: true }] },
    } }, 'PMDG 737-800');
    const token = buildProfileToken(loader);
    assert.equal(token.profileKey, profileKey);
    const request = { type: 'requestPanelStudio', profileKey, modelKey };
    const design = await send('', request);
    assert.equal(design.modelKey, modelKey);
    assert.equal(design.profileKey, profileKey);
    assert.deepEqual(design.catalogue.commands.find(item => item.id === id),
      { id, kind: 'preset', group: 'presets', label: 'Ramp', input: { kind: 'none' } });
    const publications = [];
    const panels = [{ id: 'ground', name: 'Ground', commandIds: [id] }];
    const edit = { ...request, type: 'savePanelStudio', revision: design.revision, panels };
    const saved = await send('', edit, undefined, { broadcast: message => publications.push(message) });
    assert.equal(saved.revision, 1);
    assert.deepEqual(publications, [{ type: 'aircraftPanels', version: 2, ...token, revision: 1, panels }]);
    const family = await send('', { type: 'requestPanelStudio', profileKey });
    assert.deepEqual(family.panels, panels);
    assert(!family.catalogue.commands.some(item => item.id === id));
    assert(!catalogue().localCommands?.some(item => item.id === id));
    assert.equal((await send('', edit)).error, 'conflict');
    for (const message of [request, { ...edit, revision: 1 }]) {
      assert.equal((await send('', { ...message, modelKey: 'bundled/msfs/pmdg-777' })).error, 'profile');
    }
    assert.deepEqual(buildProfileToken(loader), token);
    assert.deepEqual(calls, []);
  });
});

test('Panel Studio can place a personal preset by ID and a paired aircraft controller can apply the saved button', async () => {
  await withPersonalPresets(async ({ load, yaml, loader, service, catalogue, send, calls }) => {
    load(yaml);
    const { projectServerMessageForClient: project } = require(resolveBackendPath('core', 'messages', 'server-message-projection.js'));
    const phone = buildWs({ aircraftControl: true });
    const id = 'user.preset.nightCockpit';
    const token = buildProfileToken(loader);
    const design = await send('', { type: 'requestPanelStudio' });
    assert.deepEqual(design.catalogue.commands.find(command => command.id === id),
      { id, kind: 'preset', group: 'presets', label: 'Night cockpit', input: { kind: 'none' } });
    assert(!service.buildPresetDesignCatalogue(loader.getActiveProfile()).commands.some(command => command.id === id));
    assert.doesNotMatch(JSON.stringify(design.catalogue), /going dark|personalAliases|"steps"/);
    const panel = { id: 'night', name: 'My lighting', commandIds: [id],
      layout: { style: 'simple', items: [{ face: 'auto', phone: [0, 0, 2, 1], tablet: [0, 0, 2, 1], hold: true }] } };
    const panels = [{ ...panel, steps: [{ command: 'configuration.apu.start' }] }];
    assert.equal((await send('', { type: 'savePanelStudio', revision: 0, panels })).revision, 1);
    const shared = await send('', { type: 'requestAircraftPanels' }, phone);
    assert.deepEqual(project(phone, shared).panels, [panel]);
    assert.equal(project({}, shared), null);
    assert.equal(project({ __ffToolbarPresetClient: true }, shared), null);
    const active = catalogue();
    const remote = project(phone, { type: 'dataSources', controlCapabilities: { aircraftCommands: active } });
    const commands = remote.controlCapabilities.aircraftCommands;
    assert.equal(commands.personalAliases, undefined);
    assert.deepEqual(commands.localCommands, active.localCommands);
    const dimmers = ['cockpit', 'flood', 'displays'].flatMap(target =>
      commands.commands.find(command => command.id === 'configuration.lighting.' + target).brightnessFields);
    assert.deepEqual(commands.localCommands.find(command => command.id === id).brightnessFields, [...new Set(dimmers)]);
    assert.equal((await send(id, { steps: [] }, phone)).code, 'invalid_command_request');
    assert.equal((await send(id, { profileRevision: token.profileRevision + 1 }, phone)).code, 'stale_profile');
    assert.equal(calls.length, 0);
    const result = project(phone, await send(id, {}, phone));
    assert.equal(result.ok, true);
    assert.equal(result.completedStepCount, 5);
    assert.equal(result.steps, undefined);
    assert.deepEqual(calls.map(call => call.request.value), [25, 5, 45, 45, 45]);
  });
});

test('bad personal presets cannot execute, hide siblings, or divert disabled aliases to built-in commands', async () => {
  await withPersonalPresets(async ({ load, userAircraft, catalogue, interpret, send, calls }) => {
    const light = { command: 'lights.nav.set', value: true };
    const good = 'user.preset.navigation';
    const bad = [
      [], Array(13).fill(light), [{ command: 'user.preset.bad2' }], [{ command: good }],
      [light, { command: 'configuration.lighting.cockpit', value: 110 }],
      [{ command: 'configuration.apu.start', value: true }], [{ command: 'lights.nav.set' }],
      [{ ...light, delayMs: 500 }], [{ ...light, lvar: 'L:EXAMPLE' }], [{ command: 'lights.strobeMode.set', value: 'wrong' }],
      [{ command: 'user.missing.set' }], [{ command: 'systems.apuMaster.on' }],
    ];
    const presets = { [good]: { label: 'Test navigation', steps: [light] },
      'configuration.lights.takeoff': { label: 'Invalid preset ID', steps: [light] } };
    bad.forEach((steps, index) => { presets['user.preset.bad' + index] = { label: 'Bad', steps }; });
    load({ schemaVersion: 1, override: 'bundled/msfs/fbw-a32nx', presets, aliases: {
      'takeoff lights': { command: 'user.preset.bad4' }, 'night mode {value}': { command: good },
    } });
    assert.equal(userAircraft.issues.length, bad.length + 2, JSON.stringify(userAircraft.issues));
    const active = catalogue();
    assert.deepEqual(active.localCommands.map(c => c.id), [good]);
    assert.equal(interpret('takeoff lights', active).reason, 'unavailable');
    assert.equal(interpret('night mode fifty', active).ok, false);
    for (const index of bad.keys()) assert.equal((await send('user.preset.bad' + index)).ok, false);
    assert.equal(calls.length, 0);
    assert.equal((await send(good)).ok, true, 'a preset does not require a voice alias');
    assert.deepEqual(calls.map(c => c.request.actionId), ['lights.nav.on']);
  });
});

test('personal presets cannot give voice access to a hold-only engine control', async () => {
  await withPersonalPresets(async ({ load, catalogue, userAircraft, interpret, calls }) => {
    const id = 'user.preset.engine';
    load({ schemaVersion: 1, override: 'bundled/msfs/fbw-a32nx',
      presets: { [id]: { label: 'Engine', steps: [{ command: 'systems.engineMaster1.set', value: true }] } },
      aliases: { 'takeoff lights': { command: id } } });
    const active = catalogue();
    assert.equal(active.localCommands[0].id, id);
    assert.equal(userAircraft.issues.length, 1);
    assert.equal(active.personalAliases['takeoff lights'].command, null);
    assert.equal(interpret('takeoff lights', active).reason, 'unavailable');
    assert.equal(calls.length, 0);
  });
});

test('personal presets preflight every step, preserve APU request semantics and stop on partial failure', async () => {
  await withPersonalPresets(async ({ load, userAircraft, catalogue, interpret, send, calls, capabilities, provider }) => {
    const id = 'user.preset.ramp';
    load({ schemaVersion: 1, override: 'bundled/msfs/fbw-a32nx',
      replace: { 'lights.beacon.set': { lvar: 'L:EXAMPLE_BEACON' } },
      presets: { [id]: { label: 'Ramp', steps: [
        { command: 'lights.beacon.set', value: true }, { command: 'configuration.apu.start' },
      ] } }, aliases: { 'my ramp setup': { command: id } } });
    assert.deepEqual(userAircraft.issues, []);
    const types = capabilities.actionTypes;
    capabilities.actionTypes = ['lvar'];
    assert.equal(interpret('my ramp setup', catalogue()).reason, 'unavailable');
    const unavailable = await send(id);
    assert.equal(unavailable.ok, false);
    assert.equal(unavailable.completedStepCount, 0);
    assert.equal(calls.length, 0);
    capabilities.actionTypes = types;
    let fail = true;
    provider.executeAircraftControlAction = async (action, { request }) => {
      calls.push(request.actionId ?? action.name);
      if (request.actionId === 'systems.apuMaster.on' && fail) return { ok: false, code: 'write_failed', error: 'L:PRIVATE' };
      return request.actionId === 'systems.apuStart.start' ? { ok: true, transportAcknowledged: true }
        : { ok: true, confirmedValues: { sample: true }, diagnostics: { source: 'L:PRIVATE' } };
    };
    const stopped = await send(id);
    assert.equal(stopped.code, 'write_failed');
    assert.equal(stopped.executionStarted, true);
    assert.equal(stopped.completedStepCount, 1);
    assert.equal(stopped.failedStepLabel, 'APU master ON');
    assert.deepEqual(calls, ['L:EXAMPLE_BEACON', 'systems.apuMaster.on']);
    fail = false;
    calls.length = 0;
    const applied = await send(id);
    assert.deepEqual(calls, ['L:EXAMPLE_BEACON', 'systems.apuMaster.on', 'systems.apuStart.start']);
    assert.equal(applied.code, 'sent_unconfirmed');
    assert.equal(applied.unconfirmedStepCount, 1);
    assert.notEqual(applied.confirmed, true);
    assert.doesNotMatch(JSON.stringify([stopped, applied]), /L:|diagnostics|controlRequests/);
  });
});

test('personal presets own every affected switch across waits and retire after authority, signal or aircraft changes', async () => {
  await withPersonalPresets(async ({ load, loader, send, provider, pc, service, calls }) => {
    const id = 'user.preset.departure';
    const beacon = 'lights.beacon.set';
    load({ schemaVersion: 1, override: 'bundled/msfs/fbw-a32nx',
      replace: { [beacon]: { lvar: 'L:EXAMPLE_BEACON' } },
      presets: { [id]: { label: 'Departure', steps: [
        { command: 'configuration.lighting.cockpit', value: 25 }, { command: beacon, value: true },
        { command: 'lights.nav.set', value: true },
      ] } } });
    const concurrent = buildWs({ aircraftControl: true });
    const off = { input: { value: false } };
    const original = provider.executeAircraftControlAction;
    for (const change of ['aircraft', 'grant', 'paired grant', 'disconnect', 'live signal']) {
      const signal = new AbortController();
      provider.getLiveControlSignal = () => signal.signal;
      calls.length = 0;
      let release!: () => void;
      const gate = new Promise<void>(resolve => { release = resolve; });
      provider.executeAircraftControlAction = async (action, options) => {
        const result = await original(action, options);
        await gate;
        return result;
      };
      const requester = change === 'paired grant' ? buildWs({ aircraftControl: true }) : pc;
      const owner = send(id, {}, requester);
      const conflicts = [send(id), send(beacon, off, concurrent),
        send('', { type: 'executeAircraftControl', control: 'aircraft-specific', operation: 'execute', actionId: 'lights.nav.off' }, concurrent)];
      let direct;
      try {
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(calls.length, 1);
        direct = service.executeAircraftCommand(provider, { ...buildProfileToken(loader), commandId: beacon, ...off });
        if (change === 'aircraft') loader.setActiveProfileFromTitle('787-10');
        if (change === 'grant') Object.assign(pc, { __ffPrivilegedClient: false, __ffAircraftControlClient: true });
        if (change === 'paired grant') requester.__ffAircraftControlClient = false;
        if (change === 'disconnect') pc.readyState = 3;
        if (change === 'live signal') signal.abort();
      } finally {
        release();
      }
      assert.equal((await direct).code, 'action_in_flight');
      const interrupted = await owner;
      assert.equal(interrupted.ok, false);
      assert.equal(interrupted.executionStarted, true);
      assert.equal(interrupted.code, change === 'aircraft' ? 'stale_profile' : change === 'live signal' ? 'sim_state_blocked' : 'auth_required');
      assert.deepEqual((await Promise.all(conflicts)).map(r => r.code), Array(3).fill('action_in_progress'));
      assert.equal(calls.length, 1);
      Object.assign(pc, { readyState: 1, __ffPrivilegedClient: true, __ffAircraftControlClient: false });
      loader.setActiveProfileFromTitle('FlyByWire A32NX');
      provider.getLiveControlSignal = () => new AbortController().signal;
      provider.executeAircraftControlAction = original;
      assert.equal((await send(id)).ok, true, 'a new manual request can acquire all groups');
      assert.equal(calls.length, 4);
    }
  });
});

test('personal presets respect a shared course selector cooldown and recheck the live session before the next write', async t => {
  await withPersonalPresets(async ({ load, send, pc }) => {
    const id = 'user.preset.courses';
    const captain = 'flightGuidance.course.captain', firstOfficer = 'flightGuidance.course.firstOfficer';
    load({ schemaVersion: 1, override: 'bundled/msfs/pmdg-737', presets: {
      [id]: { label: 'Set courses', steps: [{ command: captain, value: 271 }, { command: firstOfficer, value: 273 }] },
    } }, 'PMDG 737-800');
    // Keep the real provider's SDK route, readback and shared 450 ms guard.
    const { SimConnectTelemetryProvider } = require(resolveBackendPath('telemetry-provider', 'simconnect-telemetry-provider.js'));
    const { LvarSidecarBridge } = require(resolveBackendPath('telemetry-provider', 'lvar-sidecar-bridge.js'));
    const provider = new SimConnectTelemetryProvider();
    const selected = { courseLeftDeg: 180, courseRightDeg: 180 };
    const writes = [];
    let snapshotSequence = 1;
    provider._connected = provider._simRunning = true;
    provider._sdkBridge = { isDataConnected: () => true, getSnapshot: () => ({
      status: 'running', adapterId: 'clientdata-manifest', snapshotSequence, normalized: { automation: { ap: { selected } } },
    }) };
    const bridge = new LvarSidecarBridge();
    bridge._started = true;
    const receive = message => bridge._onStdout(JSON.stringify(message) + '\n');
    receive({ type: 'status', state: 'connected' });
    let loseSecondReply = false;
    let lateReply!: () => void;
    bridge._proc = { stdin: { write(payload) {
      const { name: command, requestId, value } = JSON.parse(payload);
      writes.push([command, value]);
      setTimeout(() => {
        if (command === '#84132') selected.courseLeftDeg = value;
        if (command === '#84133') selected.courseRightDeg = value;
        snapshotSequence++;
        const ack = () => receive({ type: 'sendSdkEventAck', requestId, ok: true, sendId: requestId });
        if (loseSecondReply && command === '#84133') lateReply = ack;
        else ack();
      }, 100);
    } } };
    provider._lvarBridge = bridge;
    provider._ensureControlWriteBridge = async () => bridge;
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
    const advance = async ms => {
      await new Promise(resolve => setImmediate(resolve));
      t.mock.timers.tick(ms);
      await new Promise(resolve => setImmediate(resolve));
    };
    const run = () => send(id, {}, pc, { provider });
    const firstSession = provider.getLiveControlSignal();
    const complete = run();
    await advance(100);
    await advance(349);
    assert.deepEqual(writes, [['#84132', 271]]);
    await advance(101);
    await advance(100);
    const result = await complete;
    assert.equal(result.confirmed, true, result.code);
    assert.deepEqual(writes, [['#84132', 271], ['#84133', 273]]);
    assert.equal(provider.getLiveControlSignal(), firstSession, 'each step shares the same live session');

    await advance(500);
    selected.courseLeftDeg = selected.courseRightDeg = 180;
    snapshotSequence++;
    writes.length = 0;
    const interrupted = run();
    await advance(100);
    const other = buildWs({ aircraftControl: true });
    assert.equal((await send(firstOfficer, { input: { value: 90 } }, other, { provider })).code, 'action_in_progress');
    provider._handleRustSystemEvent({ name: 'SimStop' });
    provider._handleRustSystemEvent({ name: 'SimStart' });
    await advance(500);
    const stopped = await interrupted;
    assert.equal(stopped.code, 'sim_state_blocked');
    assert.equal(stopped.completedStepCount, 1);
    assert.deepEqual(writes, [['#84132', 271]], 'no replay or second write after the session changed');
    assert.equal(firstSession.aborted, true);
    assert.notEqual(provider.getLiveControlSignal(), firstSession);
    const retry = run();
    await advance(100);
    assert.equal((await retry).confirmed, true, 'a fresh run skips the already confirmed selector');
    assert.deepEqual(writes, [['#84132', 271], ['#84133', 273]]);

    // The second selector moves but the acknowledgement never reaches the bridge.
    await advance(500);
    selected.courseLeftDeg = selected.courseRightDeg = 180;
    snapshotSequence++;
    writes.length = 0;
    loseSecondReply = true;
    const lost = run();
    await advance(100);
    await advance(450);
    await advance(100);
    assert.equal(bridge._pendingRequests.size, 1);
    await advance(3900);
    const timeout = await lost;
    assert.equal(timeout.code, 'action_failed');
    assert.equal(timeout.executionStarted, true);
    assert.equal(timeout.completedStepCount, 1);
    assert.equal(bridge._pendingRequests.size, 0);
    assert.equal(provider._aircraftIntegrationActionsInFlight.size, 0);
    const repeated = await run();
    assert.equal(repeated.confirmed, true);
    assert.equal(repeated.noOp, true);
    lateReply();
    assert.equal(bridge._pendingRequests.size, 0);
    assert.deepEqual(writes, [['#84132', 271], ['#84133', 273]], 'neither the retry nor the late reply repeats the writes');
  });
});

test('personal presets preserve each independent readback and earlier unconfirmed results in a full local profile', async () => {
  await withPersonalPresets(async ({ load, userAircraft, send, calls, provider }) => {
    const id = 'user.preset.cabin';
    const guide = fs.readFileSync(path.join(ROOT, 'backend/aircraft/profiles/README.md'), 'utf8');
    const doc = require('yaml').parse(guide.split('### Define a plane with its own characteristics')[1].split('```yaml')[1].split('```')[0]);
    const defaults = doc.integration.controlDefaults;
    defaults.add['user.cabinLight.set'] = { label: 'Cabin light', input: 'number', min: 0, max: 100, lvar: 'L:EXAMPLE_CABIN_LIGHT' };
    defaults.presets = { [id]: { label: 'Cabin', steps: [
      { command: 'user.cabinLight.set', value: 0 }, { command: 'user.cabinFan.set', value: false },
    ] } };
    load(doc, 'Example Twin Blue');
    assert.deepEqual(userAircraft.issues, []);
    let first: Record<string, unknown> = { ok: true, code: 'sent_unconfirmed' };
    let confirmed = true;
    provider.executeAircraftControlAction = async (action, options) => {
      calls.push([action.value, options.personalReadback?.expectedValue]);
      return options.personalReadback ? { ok: true, transportAcknowledged: true, confirmed } : first;
    };
    const mixed = await send(id);
    assert.deepEqual(calls, [[0, undefined], [0, false]]);
    assert.equal(mixed.code, 'sent_unconfirmed');
    assert.equal(mixed.unconfirmedStepCount, 1);
    assert.notEqual(mixed.confirmed, true);
    first = { ok: true, code: 'executed', confirmedValue: 0 };
    const complete = await send(id);
    assert.equal(complete.confirmed, true);
    assert.equal(complete.transportAcknowledged, undefined);
    confirmed = false;
    const failed = await send(id);
    assert.equal(failed.code, 'readback_unavailable');
    assert.equal(failed.completedStepCount, 1);
    assert.doesNotMatch(JSON.stringify([mixed, complete, failed]), /EXAMPLE_/);
  });
});

test('personal airliner examples follow the recorded MSFS 2024 preset paths across variants', async () => {
  await withTempAppData(async () => {
    const loader = require(resolveBackendPath('aircraft', 'profiles', 'aircraft-profile-loader.js'));
    const { loadUserAircraft } = require(resolveBackendPath('aircraft', 'control', 'aircraft-command-catalogue.js'));
    const { resolveAircraftCommand } = require(resolveBackendPath('aircraft', 'control', 'aircraft-control-service.js'));
    const { userAircraft } = require(resolveBackendPath('aircraft', 'control', 'user-aircraft.js'));
    const root = require(resolveBackendPath('utils', 'storage-paths.js')).getAppDataRoot();
    const examples = path.join(ROOT, 'backend', 'aircraft', 'profiles', 'examples');
    // 26 December 2026 menu captures. Each A330 preset folder matched its lower-case title.
    const check = (title: string, preset: string, key: string) => {
      const hint = `SimObjects/Airplanes/${preset}/config/aircraft.CFG`;
      const active = loader.setActiveProfileFromTitle(title, { hint });
      assert.equal(userAircraft.get(active)?.key, key, title);
      const original = userAircraft.get(active).profile;
      assert.deepEqual(active.dataSource, original.dataSource, title);
      assert.deepEqual(active.throttle, original.throttle, title);
      assert.deepEqual(active.signalReliability, original.signalReliability, title);
      assert.equal(active.flaps, original.flaps, title);
    };
    try {
      for (const version of ['base', 'extended']) {
        const isolated = path.join(root, version);
        const folder = path.join(isolated, 'Custom', 'Aircraft');
        fs.mkdirSync(folder, { recursive: true });
        for (const file of fs.readdirSync(examples, { recursive: true, encoding: 'utf8' })) {
          if (!file.endsWith('.yaml')) continue;
          if (path.basename(file) !== 'belugaxl.yaml' && file.endsWith('-extended.yaml') !== (version === 'extended')) continue;
          fs.copyFileSync(path.join(examples, file), path.join(folder, path.basename(file)));
        }
        loadUserAircraft(isolated, loader.loadUserAircraftBase);
        assert.deepEqual(userAircraft.issues, []);
        for (const variant of ['Passengers', 'BBJ']) {
          check('737 Max 8 ' + variant, 'asobo_b737max/presets/asobo/b737max8_' + variant.toLowerCase(), 'bundled/msfs/microsoft-737-max-8');
        }
        check('747-8i', 'asobo_b747_8i/presets/microsoft/a_b747_8_passenger', 'bundled/msfs/workingtitle-747-8');
        check('747-8F', 'asobo_b747_8i/presets/microsoft/b_b747_8_freighter', 'bundled/msfs/workingtitle-747-8');
        check('787-10', 'asobo_b787/presets/asobo/b787_10', 'bundled/msfs/asobo-787');
        const options = { capabilities: { simulator: 'msfs', actionTypes: ['key-event', 'input-event'] } };
        const panel = resolveAircraftCommand({ commandId: 'user.panel1.set', input: { value: 10 } }, options);
        assert.deepEqual(panel.action, { type: 'input-event', name: 'LIGHTING_PANEL_1', value: 10 });
        const radio = resolveAircraftCommand({ commandId: 'radios.com1.setStandby', input: { value: 124.875 } }, options);
        assert.equal(radio.ok, version === 'extended');
        if (radio.ok) assert.equal(radio.action.name, 'COM_STBY_RADIO_SET_HZ');
        check('A310', 'a310-300/presets/inibuilds/a310 passenger', 'bundled/msfs/inibuilds-a310');
        check('A320neo V2', 'microsoft-a320neo/presets/inibuilds/a20n', 'bundled/msfs/inibuilds-a320neo-v2');
        check('A320neo V2 VIP', 'microsoft-a320neo/presets/inibuilds/a20n_vip', 'bundled/msfs/inibuilds-a320neo-v2');
        for (const model of ['200', '200 VIP', '300', '300 VIP', '300P2F']) {
          for (const engine of ['GE', 'RR']) {
            const title = `A330-${model} (${engine})`;
            check(title, 'microsoft-a330/presets/inibuilds/' + title.toLowerCase(), 'bundled/msfs/inibuilds-a330');
          }
        }
        check('A330-BelugaXL', 'microsoft-belugaxl/presets/inibuilds/belugaxl', 'local/msfs/belugaxl');
      }
    } finally {
      loadUserAircraft(path.join(root, 'empty'), loader.loadUserAircraftBase);
    }
  });
});

test('exact custom titles keep the MSFS category and stay separate from other aircraft in it', async () => {
  await withTempAppData(async () => {
    const loader = require(resolveBackendPath('aircraft', 'profiles', 'aircraft-profile-loader.js'));
    const { loadUserAircraft } = require(resolveBackendPath('aircraft', 'control', 'aircraft-command-catalogue.js'));
    const { buildAircraftControlCapabilities } = require(resolveBackendPath('aircraft', 'control', 'aircraft-control-service.js'));
    const root = require(resolveBackendPath('utils', 'storage-paths.js')).getAppDataRoot();
    const folder = path.join(root, 'Custom', 'Aircraft');
    fs.mkdirSync(folder, { recursive: true });
    const title = 'Cessna 172 Skyhawk G1000';
    const catalogue = () => buildAircraftControlCapabilities(loader.getActiveProfile(), {
      capabilities: { simulator: 'msfs', actionTypes: ['key-event', 'lvar'] },
    }).aircraftCommands;
    const before = loader.setActiveProfileFromTitle(title);
    const original = catalogue().commands.map(item => item.id);
    const fan = 'user.cabinFan.set';
    const doc = (id, titles) => JSON.stringify({ schemaVersion: 1, id, name: id, match: { msfsTitles: titles },
      add: { [fan]: { label: 'Cabin fan', input: 'boolean', lvar: 'L:EXAMPLE_FAN' } } });
    fs.writeFileSync(path.join(folder, 'skyhawk.yaml'), doc('skyhawk', [title, title + ' Blue']));
    fs.writeFileSync(path.join(folder, 'airbus.yaml'), doc('airbus', ['FlyByWire A32NX']));
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const pc = buildWs({ privileged: true });
    try {
      loadUserAircraft(root, loader.loadUserAircraftBase);
      const active = loader.setActiveProfileFromTitle('Cessna 172 Skyhawk G1000 Blue');
      assert.equal(active._profileKey, 'bundled/msfs/ga-base');
      assert.deepEqual(active.aircraft, before.aircraft);
      assert.equal(catalogue().panelProfileKey, 'local/msfs/skyhawk');
      assert.deepEqual(catalogue().commands.map(item => item.id), [...original, fan]);
      await handleClientMessage(pc, { type: 'requestPanelStudio', profileKey: 'local/msfs/skyhawk' }, buildContext(null));
      const design = pc.messages.at(-1).catalogue.commands;
      assert(design.some(item => item.id === fan));
      assert(!design.some(item => item.id === 'flightGuidance.heading.set'));
      for (const other of ['Cessna 172 Skyhawk G1000 Red', 'Piper PA-28 Arrow III', 'Diamond DA40 NG']) {
        assert.equal(loader.setActiveProfileFromTitle(other)._profileKey, 'bundled/msfs/ga-base');
        assert.deepEqual(catalogue().commands.map(item => item.id), original);
      }
      assert.equal(loader.setActiveProfileFromTitle('FlyByWire A32NX').id, 'fbw-a32nx');
      assert(!catalogue().commands.some(item => item.id === fan));
      await handleClientMessage(pc, { type: 'listProfiles' }, buildContext(null));
      assert.match(pc.messages.at(-1).customIssues.join(' '), /airbus.yaml.*override.*bundled\/msfs\/fbw-a32nx/);
    } finally {
      loadUserAircraft(path.join(root, 'empty'), loader.loadUserAircraftBase);
    }
  });
});

function personalTwinDefinition() {
  const key = 'local/msfs/example-twin';
  const profile = {
    version: 2, id: 'example-twin', name: 'Example Twin', namespace: 'local', simulator: 'msfs',
    aircraft: { category: 'B', engines: { count: 2, type: 'piston' },
      flaps: { notches: [{ value: 0, label: 'UP' }, { value: 30, label: 'FULL' }], landingNotches: [30] } },
    integration: { matching: { titleEquals: ['Example Twin Classic', 'Example Twin Blue'] } },
  };
  const controlDefaults = {
    schemaVersion: 1, override: key,
    add: { 'user.cabinFan.set': { label: 'Cabin fan', input: 'boolean', lvar: 'L:TWIN_FAN', readLvar: 'L:TWIN_FAN_POSITION' } },
    aliases: { 'twin fan on': { command: 'user.cabinFan.set', value: true } },
  };
  return { schemaVersion: 1, profiles: { [key]: profile }, integration: { controlDefaults } };
}

test('personal aircraft definitions isolate metadata, panel keys and readbacks across exact titles on one base', async () => {
  await withTempAppData(async () => {
    const loader = require(resolveBackendPath('aircraft', 'profiles', 'aircraft-profile-loader.js'));
    const { userAircraft } = require(resolveBackendPath('aircraft', 'control', 'user-aircraft.js'));
    const { loadUserAircraft } = require(resolveBackendPath('aircraft', 'control', 'aircraft-command-catalogue.js'));
    const service = require(resolveBackendPath('aircraft', 'control', 'aircraft-control-service.js'));
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const root = require(resolveBackendPath('utils', 'storage-paths.js')).getAppDataRoot();
    const folder = path.join(root, 'Custom', 'Aircraft');
    fs.mkdirSync(folder, { recursive: true });
    const write = (name, doc) => fs.writeFileSync(path.join(folder, name + '.yaml'), JSON.stringify(doc));
    const twin = personalTwinDefinition();
    const key = twin.integration.controlDefaults.override;
    const fan = 'user.cabinFan.set';
    const cargo = { ...twin.profiles[key], id: 'example-cargo', name: 'Example Cargo',
      integration: { matching: { titleEquals: ['Example Twin Cargo'] } } };
    write('twin', twin);
    write('cargo', { schemaVersion: 1, profiles: { 'local/msfs/example-cargo': cargo } });
    write('touring', { schemaVersion: 1, integration: { controlDefaults: {
      schemaVersion: 1, id: 'touring', name: 'Touring', match: { msfsTitles: ['Example Twin Touring'] },
      add: { [fan]: { label: 'Cabin fan', input: 'boolean', lvar: 'L:TOURING_FAN' } },
    } } });
    write('override', { schemaVersion: 1, integration: { controlDefaults: {
      schemaVersion: 1, override: 'bundled/msfs/asobo-787', replace: { 'lights.beacon.set': { lvar: 'L:MY_BEACON' } },
    } } });
    const capabilities = { simulator: 'msfs', actionTypes: ['key-event', 'lvar'] };
    const catalogue = () => service.buildAircraftControlCapabilities(loader.getActiveProfile(), { capabilities }).aircraftCommands;
    const resolve = (commandId = fan, token = buildProfileToken(loader)) =>
      service.resolveAircraftCommand({ ...token, commandId, input: { value: true } }, { capabilities, requireProfileToken: true });
    const original = structuredClone(loader.loadProfile('bundled/msfs/generic').aircraft);
    try {
      loadUserAircraft(root, loader.loadUserAircraftBase);
      assert.deepEqual(userAircraft.issues, []);
      const pc = buildWs({ privileged: true });
      await handleClientMessage(pc, { type: 'requestPanelStudio', profileKey: key }, buildContext(null));
      assert(pc.messages.at(-1).catalogue.commands.some(command => command.id === fan));
      for (const title of ['Example Twin Classic', '  example twin   BLUE ']) {
        const active = loader.setActiveProfileFromTitle(title);
        assert.equal(active._profileKey, 'bundled/msfs/generic');
        assert.equal(active.aircraft.category, 'B');
        assert.equal(active.aircraft.engines.type, 'piston');
        assert.equal(active.aircraftCategory, 'B');
        assert.equal(active.engines, active.aircraft.engines);
        assert.equal(active.flaps, active.aircraft.flaps);
        assert.equal(Object.hasOwn({ ...active }, 'flaps'), false);
        assert.deepEqual(active.aircraft.flaps.notches, cargo.aircraft.flaps.notches);
        assert.deepEqual(active.aircraft.flaps.landingNotches, [30]);
        const commands = catalogue();
        assert.equal(commands.panelProfileKey, key);
        assert.equal(commands.personalAliases['twin fan on'].command, fan);
        assert(!JSON.stringify(commands).includes('L:TWIN'));
        const field = commands.commands.find(command => command.id === fan).indication.fields[0];
        const config = loader.getLvarConfig();
        const sub = config.subscriptions.find(item => item.expression === '(L:TWIN_FAN_POSITION)');
        assert(config.aircraftSpecific.fields.some(item => item.id === field && item.source.key === sub.key));
        assert(!config.aircraftSpecific.confirmationFields.some(item => item.id === field));
        assert.equal(resolve().action.name, 'L:TWIN_FAN');
      }
      const previous = buildProfileToken(loader);
      const touring = loader.setActiveProfileFromTitle('Example Twin Touring', { metadataOnly: true });
      assert.equal(touring._profileKey, previous.profileKey);
      assert.deepEqual(touring.aircraft, original);
      assert.equal(catalogue().panelProfileKey, 'local/msfs/touring');
      assert.equal(catalogue().personalAliases, undefined);
      assert.equal(resolve(fan, previous).code, 'stale_profile');
      assert.equal(resolve().action.name, 'L:TOURING_FAN');
      assert(!loader.getLvarConfig().subscriptions.some(item => item.expression === '(L:TWIN_FAN_POSITION)'));
      const plain = loader.setActiveProfileFromTitle('Example Twin Cargo');
      assert.equal(plain.aircraft.engines.type, 'piston');
      assert.equal(userAircraft.get(plain)?.key, 'local/msfs/example-cargo');
      assert(!catalogue().commands.some(item => item.id === fan));
      assert.deepEqual(loader.setActiveProfileFromTitle('Example Twin Classic Red').aircraft, original);
      assert.equal(catalogue().panelProfileKey, undefined);
      loader.setActiveProfileFromTitle('787-10');
      assert.equal(catalogue().panelProfileKey, 'bundled/msfs/asobo-787');
      assert.equal(resolve('lights.beacon.set').action.name, 'L:MY_BEACON');
    } finally {
      loadUserAircraft(path.join(root, 'empty'), loader.loadUserAircraftBase);
    }
  });
});

test('the documented local profile uses the shared profile and field formats and verifies decoded values after dispatch', async () => {
  await withTempAppData(async () => {
    const loader = require(resolveBackendPath('aircraft', 'profiles', 'aircraft-profile-loader.js'));
    const registry = require(resolveBackendPath('aircraft', 'profiles', 'aircraft-profile-registry.js'));
    const { userAircraft } = require(resolveBackendPath('aircraft', 'control', 'user-aircraft.js'));
    const { loadUserAircraft } = require(resolveBackendPath('aircraft', 'control', 'aircraft-command-catalogue.js'));
    const { executeAircraftCommand } = require(resolveBackendPath('aircraft', 'control', 'aircraft-control-service.js'));
    const { makeFlapsObj } = require(resolveBackendPath('aircraft', 'state', 'flaps.js'));
    const { SimConnectTelemetryProvider } = require(resolveBackendPath('telemetry-provider', 'simconnect-telemetry-provider.js'));
    const { fieldDefinitionSchema } = require(resolveBackendPath('aircraft', 'integration-engine', 'schemas', 'field-definition-schema.js'));
    const { createDocumentValidator } = require(resolveBackendPath('aircraft', 'integration-engine', 'yaml-reader.js'));
    const root = require(resolveBackendPath('utils', 'storage-paths.js')).getAppDataRoot();
    const folder = path.join(root, 'Custom', 'Aircraft');
    fs.mkdirSync(folder, { recursive: true });
    const guide = fs.readFileSync(path.join(ROOT, 'backend/aircraft/profiles/README.md'), 'utf8');
    const yaml = guide.split('### Define a plane with its own characteristics')[1].split('```yaml')[1].split('```')[0];
    const example = require('yaml').parse(yaml);
    const profile = example.profiles['local/msfs/example-twin'];
    assert.equal(registry.validateExternal(profile).validation.valid, true);
    assert(createDocumentValidator(fieldDefinitionSchema)(example.integration.fields['cabin.fanRunning']));
    fs.writeFileSync(path.join(folder, 'example.yaml'), yaml);
    try {
      loadUserAircraft(root, loader.loadUserAircraftBase);
      assert.deepEqual(userAircraft.issues, []);
      const active = loader.setActiveProfileFromTitle('Example Twin Blue');
      assert.equal(active.name, 'Example Twin');
      assert.equal(makeFlapsObj(50, 1).label, 'TAKEOFF');
      const token = buildProfileToken(loader);
      const config = loader.getLvarConfig();
      const sub = config.subscriptions.find(item => item.expression === '(L:EXAMPLE_FAN_POSITION)');
      assert(!config.aircraftSpecific.confirmationFields.some(item => item.source.key === sub.key));
      const provider = new SimConnectTelemetryProvider();
      provider._connected = true;
      provider._lastDetectedAircraftTitle = 'SimObjects/Airplanes/ExampleTwin/aircraft.cfg';
      provider._lvarConfig = config;
      const snapshot = { profileId: token.profileKey, status: 'running', snapshotSequence: 1,
        values: { [sub.key]: 0 }, valueUpdatedAt: { [sub.key]: new Date(Date.now() - 200).toISOString() } };
      const writes = [];
      provider._lvarBridge = {
        getSnapshot: () => snapshot,
        sendInputEvent: async (name, value) => {
          writes.push([name, value]);
          snapshot.snapshotSequence++;
          snapshot.values[sub.key] = value === 1 ? 2 : 0;
          snapshot.valueUpdatedAt[sub.key] = new Date(Date.now() + snapshot.snapshotSequence).toISOString();
          return { ok: true };
        },
      };
      provider._ensureControlWriteBridge = async () => provider._lvarBridge;
      for (const value of [true, false]) {
        const result = await executeAircraftCommand(provider,
          { ...token, commandId: 'user.cabinFan.set', input: { value } },
          { profile: active, requireProfileToken: true, capabilities: { simulator: 'msfs', actionTypes: ['input-event'] } });
        assert.equal(result.ok, true, JSON.stringify(result));
        assert.equal(result.confirmed, true);
        assert(!JSON.stringify(result).includes('EXAMPLE_'));
      }
      assert.deepEqual(writes, [['EXAMPLE_CABIN_FAN', 1], ['EXAMPLE_CABIN_FAN', 0]]);
    } finally {
      loadUserAircraft(path.join(root, 'empty'), loader.loadUserAircraftBase);
    }
  });
});

test('personal definitions reject conflicting identities, unsafe declarations and invalid flap metadata as a unit', async () => {
  await withTempAppData(async () => {
    const loader = require(resolveBackendPath('aircraft', 'profiles', 'aircraft-profile-loader.js'));
    const { loadUserAircraft } = require(resolveBackendPath('aircraft', 'control', 'aircraft-command-catalogue.js'));
    const { userAircraft } = require(resolveBackendPath('aircraft', 'control', 'user-aircraft.js'));
    const root = require(resolveBackendPath('utils', 'storage-paths.js')).getAppDataRoot();
    const folder = path.join(root, 'Custom', 'Aircraft');
    fs.mkdirSync(folder, { recursive: true });
    const twin = personalTwinDefinition();
    const { controlDefaults } = twin.integration;
    const key = controlDefaults.override;
    const profile = twin.profiles[key];
    const change = patch => ({ ...twin, profiles: { [key]: { ...profile, ...patch } } });
    const fanField = (control = {}, route = {}, decode = {}) => ({ ...twin, integration: {
      fields: { 'cabin.fan': { sources: [{
        route: { type: 'lvar', name: 'L:FAN_POSITION', unit: 'Number', ...route },
        decode: { type: 'boolean', falseValues: [0], trueValues: [2], ...decode },
      }] } },
      controlDefaults: { ...controlDefaults, add: { 'user.cabinFan.set': { label: 'Fan', input: 'boolean',
        lvar: 'L:TWIN_FAN', readField: 'cabin.fan', ...control } } },
    } });
    const load = doc => {
      fs.writeFileSync(path.join(folder, 'test.yaml'), JSON.stringify(doc));
      loadUserAircraft(root, loader.loadUserAircraftBase);
      assert.deepEqual(userAircraft.profiles, [], JSON.stringify(doc));
      assert.equal(userAircraft.studio(key), undefined);
    };
    try {
      for (const invalid of [
        change({ id: 'another-twin' }), change({ namespace: 'bundled' }),
        change({ integration: { matching: { titleRegex: '.*' } } }),
        change({ integration: { ...profile.integration, aircraftSpecific: { adapter: 'fbw-a32nx' } } }),
        change({ aircraft: { ...profile.aircraft, flaps: { ...profile.aircraft.flaps, landingNotches: [15] } } }),
        change({ aircraft: { ...profile.aircraft, flaps: { ...profile.aircraft.flaps, notches: [
          { value: 0, label: 'UP' }, { value: 30, label: 'LAND' }, { value: 30, label: 'FULL' }] } } }),
        { ...twin, integration: { controlDefaults, trustedProfileKeys: ['bundled/msfs/fbw-a32nx'] } },
        { ...twin, integration: { controlDefaults: { ...controlDefaults, override: 'local/msfs/other' } } },
        fanField({ readField: 'cabin.wrong' }), fanField({ readLvar: 'L:OTHER' }),
        fanField({}, { type: 'sdk' }), fanField({}, { name: 'L:FOO (>L:BAR)' }),
        fanField({}, {}, { trueValues: [0, 2] }), fanField({ readField: undefined }),
        fanField({ readField: undefined, readback: { fieldId: 'cabin.fan', expectedInput: true,
          timeoutMs: 1000, freshness: 'field' } }, { name: 'L:twin_fan' }),
        fanField({ readField: undefined, readback: { fieldId: 'cabin.fan', expectedInput: true, timeoutMs: 60000 } }),
        { ...twin, integration: { controlDefaults, actions: { 'test.action': {} } } },
        { ...twin, unexpected: true },
      ]) {
        load(invalid);
        assert.equal(userAircraft.issues.length, 1);
      }
      fs.writeFileSync(path.join(folder, 'test.yaml'), JSON.stringify(fanField()));
      loadUserAircraft(root, loader.loadUserAircraftBase);
      assert.deepEqual(userAircraft.issues, []);
      loader.setActiveProfileFromTitle('Example Twin Classic');
      const field = loader.getLvarConfig().aircraftSpecific.fields.find(item => item.id === 'userControl.value0');
      assert.deepEqual(field.decode.trueValues, [2]);
      fs.writeFileSync(path.join(folder, 'twin.yaml'), JSON.stringify(twin));
      for (const [id, title] of [['example-twin', 'Other Twin'], ['other-twin', '  example twin  classic']]) {
        load({ schemaVersion: 1, id, name: 'Other Twin', match: { msfsTitles: [title] }, add: controlDefaults.add });
        assert.equal(userAircraft.issues.length, 2);
      }
    } finally {
      loadUserAircraft(path.join(root, 'empty'), loader.loadUserAircraftBase);
    }
  });
});

test('local controls share the guarded command path and their own saved panels across aircraft changes', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const { projectServerMessageForClient } = require(resolveBackendPath('core', 'messages', 'server-message-projection.js'));
    const loader = require(resolveBackendPath('aircraft', 'profiles', 'aircraft-profile-loader.js'));
    const { buildAircraftSpecificState } = require(resolveBackendPath('aircraft', 'state', 'aircraft-specific-state.js'));
    const { loadUserAircraft } = require(resolveBackendPath('aircraft', 'control', 'aircraft-command-catalogue.js'));
    const { buildAircraftControlCapabilities } = require(resolveBackendPath('aircraft', 'control', 'aircraft-control-service.js'));
    const { getAppDataRoot } = require(resolveBackendPath('utils', 'storage-paths.js'));
    const root = getAppDataRoot();
    const folder = path.join(root, 'Custom', 'Aircraft');
    fs.mkdirSync(folder, { recursive: true });
    const write = (name, body) => fs.writeFileSync(path.join(folder, name), body);
    const twin = `schemaVersion: 1
id: example-twin
name: Example Twin
match: { msfsTitles: ["Example Twin Classic"] }
add:
  user.cabinFan.set:
    label: Cabin fan
    input: boolean
    lvar: L:EXAMPLE_FAN
    readLvar: L:EXAMPLE_FAN_POSITION
    values: { off: 0, on: 2 }
  user.vent.set:
    label: Vent
    input: enum
    lvar: L:EXAMPLE_VENT
    values: { off: 0, auto: 3, high: 5 }
  user.flood.set:
    label: Flood
    input: number
    min: 0
    max: 100
    step: 5
    units: percent
    lvar: L:EXAMPLE_FLOOD
  user.course.set: { label: Course, input: number, min: 0, max: 359, units: degrees, lvar: L:EXAMPLE_COURSE }
  user.call.press: { label: Call, input: button, lvar: L:EXAMPLE_CALL, value: 2, release: 0 }
  user.trim.turn:
    label: Trim
    input: rotary
    decrease: { inputEvent: EXAMPLE_TRIM, value: -1 }
    increase: { inputEvent: EXAMPLE_TRIM, value: 1 }
replace:
  lights.taxi.set: { standard: true }
  flightGuidance.heading.set: { inputEvent: EXAMPLE_HEADING, readLvar: L:EXAMPLE_HEADING }
aliases:
  "set cabin flood {value}": { command: user.flood.set }
  "dial course {value}": { command: user.course.set }
  "turn heading to {value}": { command: flightGuidance.heading.set }
  "vent automatic": { command: user.vent.set, value: auto }
  "call cabin": { command: user.call.press }
  "trim down": { command: user.trim.turn, value: decrease }
  "cabin fan on": { command: user.cabinFan.set, value: true }`;
    const override = 'schemaVersion: 1\noverride: bundled/msfs/fbw-a32nx\nreplace:\n  lights.beacon.set: { lvar: L:EXAMPLE_BEACON }\n';
    write('twin.yaml', twin);
    write('override.yaml', override);
    const longitude = 'bundled/msfs/workingtitle-citation-longitude';
    write('longitude.yaml', override.replace('bundled/msfs/fbw-a32nx', longitude));
    write('../voice.yaml', `schemaVersion: 1
aliases:
  "start the beacon": { command: lights.beacon.set, value: true }
  "secure the cabin": { command: cabin.seatBelts.set, value: ON }`);
    const bad = [
      'schemaVersion: 1\nschemaVersion: 2', 'a: &one [1]\nb: *one', 'a: !!str value', 'a: [',
      override + 'adapter: other', override.replace('L:EXAMPLE_BEACON', 'L:NAME)'),
      override.replace('lvar: L:EXAMPLE_BEACON', 'sdk: other'), twin.replace('on: 2', 'on: 0'),
      twin.replace('L:EXAMPLE_FAN', 'L:NAME, Number'), twin.replace('user.cabinFan.set', 'configuration.apu.start'),
      ' '.repeat(65537), Buffer.from([0xff, 0xff]),
      twin.replace('step: 5', 'step: 0'), twin.replace('step: 5', 'step: 3'), twin.replace('max: 100', 'max: -1'),
      twin.replace('auto: 3', 'auto: 5'), twin.replace('auto: 3', 'auto: true'),
      twin.replace('release: 0', 'release: 2'),
      twin.replace('EXAMPLE_TRIM', 'EXAMPLE_TRIM;CODE'), twin.replace('inputEvent: EXAMPLE_HEADING', 'event: HEADING_BUG_SET'),
      twin.replace('inputEvent: EXAMPLE_HEADING', 'inputEvent: EXAMPLE_HEADING, lvar: L:OTHER'),
      twin.replace('input: rotary', 'input: boolean'), twin.replace('input: number', 'input: button'),
      twin.replace('values: { off: 0, auto: 3, high: 5 }', 'values: { off: 0 }'),
      override.replace('fbw-a32nx', 'pmdg-737').replace('lights.beacon.set', 'flightGuidance.heading.set'),
    ];
    bad.forEach((body, index) => write('invalid-' + index + '.yaml', body));
    const pc = buildWs({ privileged: true }), phone = buildWs({ aircraftControl: true });
    const sent = [];
    const capabilities = { simulator: 'msfs', actionTypes: ['lvar', 'key-event', 'input-event'] };
    let beforeWrite = () => {};
    const provider = {
      getAircraftControlCapabilities: () => capabilities,
      async executeAircraftControlAction(action, options) {
        await Promise.resolve();
        beforeWrite();
        const blocked = options.validateContext();
        if (blocked) return { ok: false, ...blocked };
        sent.push({ ...action, ...(options.releaseValue !== undefined ? { release: options.releaseValue } : {}) });
        return { ok: true, diagnostics: { name: action.name } };
      },
    };
    const context = buildContext(provider, { lastSimState: buildStableSimState() });
    const send = async (ws, msg) => {
      await handleClientMessage(ws, { requestId: 'local-test', ...msg }, context);
      return ws.messages.at(-1);
    };
    const load = () => loadUserAircraft(root, loader.loadUserAircraftBase);
    const catalogue = () => buildAircraftControlCapabilities(loader.getActiveProfile(), { capabilities }).aircraftCommands;
    const command = (commandId, value) => ({ type: 'executeAircraftCommand', commandId, input: { value }, ...buildProfileToken(loader) });
    try {
      load();
      const listed = await send(pc, { type: 'listProfiles' });
      assert.equal(listed.customIssues.length, bad.length, JSON.stringify(listed.customIssues));
      assert(!JSON.stringify(listed.customIssues).includes(root));
      const key = 'local/msfs/example-twin';
      assert.deepEqual(listed.customProfiles.map(item => item.qualifiedId).sort(), ['bundled/msfs/fbw-a32nx', longitude, key]);
      assert.equal(listed.customProfiles.find(item => item.qualifiedId === longitude).name, loader.loadProfile(longitude).name);
      const adapted = await send(pc, { type: 'requestPanelStudio', profileKey: longitude });
      assert.deepEqual(adapted.catalogue.commands.map(item => item.id).sort(),
        ['lights.beacon.set', 'surfaces.flaps.adjust', 'surfaces.gear.set']);
      const studio = await send(pc, { type: 'requestPanelStudio', profileKey: key });
      const fan = 'user.cabinFan.set';
      assert(studio.catalogue.commands.some(item => item.id === fan));
      const vent = 'user.vent.set', flood = 'user.flood.set', call = 'user.call.press', trim = 'user.trim.turn';
      const heading = 'flightGuidance.heading.set';
      for (const id of [vent, flood, call, trim, heading]) assert(studio.catalogue.commands.some(item => item.id === id), id);
      assert(!JSON.stringify(studio).includes('EXAMPLE_'));
      const panels = [{ id: 'fan', name: 'Cabin', commandIds: [fan] }];
      assert.equal((await send(pc, { type: 'savePanelStudio', profileKey: key, panels, revision: 0 })).revision, 1);
      loader.setActiveProfileFromTitle('Example Twin Classic');
      assert.equal(loader.getActiveProfile().id, 'generic');
      const token = buildProfileToken(loader);
      assert.equal(catalogue().panelProfileKey, key);
      const panelRead = { type: 'requestAircraftPanels', ...token, profileKey: key };
      assert.deepEqual((await send(phone, panelRead)).panels, panels);
      const message = { type: 'dataSources', controlCapabilities: { aircraftCommands: catalogue() } };
      assert.equal(message.controlCapabilities.aircraftCommands.personalAliases['cabin fan on'].command, fan);
      assert.equal(message.controlCapabilities.aircraftCommands.personalAliases['secure the cabin'].command, 'cabin.seatBelts.set');
      assert.equal(message.controlCapabilities.aircraftCommands.personalAliases['secure the cabin'].value, 'on');
      assert(!JSON.stringify(projectServerMessageForClient(phone, message)).includes('cabin fan on'));
      assert(!JSON.stringify(projectServerMessageForClient({ ...pc, __ffLoopbackClient: false }, message)).includes('cabin fan on'));
      assert(JSON.stringify(projectServerMessageForClient(pc, message)).includes('cabin fan on'));
      assert(!JSON.stringify(message).includes('L:EXAMPLE'));
      const config = loader.getLvarConfig();
      const field = catalogue().commands.find(item => item.id === fan).indication.fields[0];
      const sub = config.subscriptions.find(item => item.expression === '(L:EXAMPLE_FAN_POSITION)');
      const now = Date.now();
      const state = (raw, age) => buildAircraftSpecificState({ config: config.aircraftSpecific, nowEpochMs: now,
        simState: buildStableSimState(), frame: { simconnect: { connected: true }, lvars: { enabled: true, status: 'running', profileId: token.profileKey,
          values: { [sub.key]: raw }, updatedAt: new Date(now - age).toISOString() } } });
      assert.equal(state(0, 0).values[field], false);
      assert.equal(state(2, 0).values[field], true);
      assert.equal(state(2, 10000).values[field], undefined);
      assert.equal(sent.length, 0);
      const descriptor = id => catalogue().commands.find(item => item.id === id);
      assert.deepEqual(descriptor(trim).input.values, ['decrease', 'increase']);
      assert.equal(descriptor(call).input.kind, 'none');
      assert.equal(descriptor(flood).input.step, 5);
      assert(descriptor(heading).speech.patterns.includes('set heading {value}'));
      assert.equal(catalogue().personalAliases['set cabin flood {value}'].command, flood);
      const { interpretAircraftVoiceCommand: interpret } = require(path.join(ROOT, 'frontend/src/voice/command-interpreter.js'));
      for (const [phrase, id] of [['dial course', 'user.course.set'], ['turn heading to', heading]]) {
        assert.equal(interpret(phrase + ' two seven', catalogue()).ok, false, phrase);
        const matched = interpret(phrase + ' two seven zero', catalogue());
        assert.equal(matched.commandId, id);
        assert.deepEqual(matched.input, { value: 270 });
      }
      const sampled = buildAircraftSpecificState({ config: config.aircraftSpecific, nowEpochMs: now,
        simState: buildStableSimState(), frame: { simconnect: { connected: true },
          lvars: { enabled: true, status: 'running', profileId: token.profileKey, updatedAt: new Date(now).toISOString(),
            values: Object.fromEntries(config.subscriptions.map(item => [item.key, item.expression === '(L:EXAMPLE_VENT)' ? 3 : 55])) } } });
      assert.equal(sampled.values[descriptor(vent).indication.fields[0]], 'auto');
      assert.equal(sampled.values[descriptor(flood).dial.field], 55);
      assert.equal(sampled.values[descriptor(heading).dial.field], 55);
      for (const [id, value] of [[flood, 22], [flood, 105], [heading, 360], [vent, 'bad'], [trim, 'left'], [call, 0]]) {
        assert.equal((await send(phone, command(id, value))).ok, false);
      }
      assert.equal(sent.length, 0);
      for (const [id, value] of [[flood, 25], [vent, 'auto'], [trim, 'decrease'], [trim, 'increase'], [heading, 270]]) {
        const reply = await send(phone, command(id, value));
        assert.equal(reply.ok, true, JSON.stringify(reply));
        assert(!JSON.stringify(reply).includes('EXAMPLE_'));
      }
      assert.equal((await send(phone, { ...command(call, 0), input: {} })).ok, true);
      assert.deepEqual(sent.splice(0), [
        { type: 'lvar', name: 'L:EXAMPLE_FLOOD', unit: 'Number', value: 25 },
        { type: 'lvar', name: 'L:EXAMPLE_VENT', unit: 'Number', value: 3 },
        { type: 'input-event', name: 'EXAMPLE_TRIM', value: -1 },
        { type: 'input-event', name: 'EXAMPLE_TRIM', value: 1 },
        { type: 'input-event', name: 'EXAMPLE_HEADING', value: 270 },
        { type: 'lvar', name: 'L:EXAMPLE_CALL', unit: 'Number', value: 2, release: 0 },
      ]);
      capabilities.actionTypes.pop();
      assert(!descriptor(trim));
      assert.equal((await send(phone, command(trim, 'decrease'))).ok, false);
      // The original standard heading event is still supported, but a failed
      // replacement must not silently route a command to it.
      assert(!descriptor(heading));
      assert.equal((await send(phone, command(heading, 270))).ok, false);
      assert.equal(sent.length, 0);
      const press = command(fan, true);
      const result = await send(phone, press);
      assert.equal(result.ok, true, JSON.stringify(result));
      assert(!JSON.stringify(result).includes('L:EXAMPLE'));
      assert.deepEqual(sent, [{ type: 'lvar', name: 'L:EXAMPLE_FAN', unit: 'Number', value: 2 }]);
      assert.equal((await send(pc, command('lights.taxi.set', false))).ok, true);
      assert.equal(sent[1].name, 'TAXI_LIGHTS_SET');
      assert.equal((await send(phone, { ...press, input: { value: 2 } })).ok, false);
      assert.equal((await send(phone, { ...token, type: 'executeAircraftControl', control: 'user-control',
        target: fan, operation: 'set', value: true })).ok, false);
      beforeWrite = () => { phone.__ffAircraftControlClient = false; };
      assert.equal((await send(phone, press)).code, 'auth_required');
      phone.__ffAircraftControlClient = true;
      beforeWrite = () => loader.setActiveProfileFromTitle('Other Twin Classic');
      assert.equal((await send(phone, press)).code, 'stale_profile');
      beforeWrite = () => {};
      assert.equal((await send(phone, press)).ok, false);
      assert.equal((await send(phone, panelRead)).error, 'profile');
      assert(!catalogue().commands.some(item => item.id === fan));
      assert.equal(sent.length, 2);
      loader.setActiveProfileFromTitle('FlyByWire A32NX');
      assert.equal((await send(pc, command('lights.beacon.set', true))).ok, true);
      assert.equal(sent[2].name, 'L:EXAMPLE_BEACON');
      capabilities.actionTypes = ['key-event'];
      assert.equal((await send(pc, command('lights.beacon.set', true))).ok, false);
      assert.equal(sent.length, 3);
      assert.equal(fs.readFileSync(path.join(folder, 'override.yaml'), 'utf8'), override);
      assert.equal(fs.readFileSync(path.join(folder, 'twin.yaml'), 'utf8'), twin);
      // Malformed alias fixtures. Valid controls and sibling phrases must survive,
      // and a blocked phrase must never send a lower-priority command.
      write('../voice.yaml', `schemaVersion: 1
aliases:
  "start the beacon": { command: lights.beacon.set, value: true }
  "stop the beacon": { command: lights.beacon.set, value: false }
  "beacon lights off": { command: lights.beacon.set, value: 7 }
  "panel backlighting": { command: lights.beacon.set, value: false }
  "not valid": { action: forbidden }`);
      write('twin.yaml', twin + `
  "start the beacon": { command: user.unknown.set, value: true }
  "beacon lights on": { command: user.cabinFan.set, value: 7 }
  "vent auto {value}": { command: user.vent.set }
  "call cabin {value}": { command: user.call.press }
  "trim right": { command: user.trim.turn, value: right }
  "dial flood {value}": { command: user.flood.set, value: 25 }
  "open cabin panel": { command: user.call.press }
  "Cabin Fan On": { command: user.cabinFan.set, value: false }
  "bad-phrase": { command: user.call.press }
  "call crew": null`);
      load();
      const problems = (await send(pc, { type: 'listProfiles' })).customIssues.join(' ');
      assert.match(problems, /voice.yaml.*beacon lights off.*\+2 more/);
      assert.match(problems, /twin.yaml.*start the beacon/);
      capabilities.actionTypes = ['lvar', 'key-event', 'input-event'];
      loader.setActiveProfileFromTitle('Example Twin Classic');
      const partial = catalogue();
      assert.equal(partial.panelProfileKey, key);
      assert.equal(interpret('call cabin', partial).commandId, call);
      assert.equal(interpret('stop the beacon', partial).commandId, 'lights.beacon.set');
      for (const phrase of ['start the beacon', 'beacon lights on', 'beacon lights off', 'vent auto ten',
        'call cabin ten', 'trim right', 'dial flood fifty', 'open cabin panel', 'cabin fan on', 'bad phrase', 'call crew',
        'panel backlighting']) {
        assert.equal(interpret(phrase, partial).ok, false, phrase);
      }
      write('twin.yaml', twin);
      write('duplicate.yaml', twin.replace('example-twin', 'other-twin'));
      write('duplicate-override.yaml', override);
      load();
      assert.deepEqual((await send(pc, { type: 'listProfiles' })).customProfiles.map(item => item.qualifiedId), [longitude]);
      assert.equal((await send(pc, { type: 'requestPanelStudio', profileKey: key })).error, 'profile');
      loader.setActiveProfileFromTitle('FlyByWire A32NX');
      assert.equal(catalogue().panelProfileKey, undefined);
      // Simulate the user fixing conflicts and later removing both files.
      fs.renameSync(path.join(folder, 'duplicate.yaml'), path.join(folder, 'duplicate.disabled'));
      fs.renameSync(path.join(folder, 'duplicate-override.yaml'), path.join(folder, 'duplicate-override.disabled'));
      load();
      loader.setActiveProfileFromTitle('Example Twin Classic');
      assert.equal(catalogue().panelProfileKey, key);
      assert.deepEqual((await send(phone, { ...panelRead, profileRevision: loader.getActiveProfileRevision() })).panels, panels);
      fs.renameSync(folder, path.join(root, 'Custom', 'Disabled'));
      load();
      loader.setActiveProfileFromTitle('Example Twin Classic');
      assert.equal(catalogue().panelProfileKey, undefined);
      assert(!fs.existsSync(folder));
    } finally {
      loadUserAircraft(path.join(root, 'empty'), loader.loadUserAircraftBase);
    }
  });
});

// Use the real authorization module by default. Isolate the opposite release
// setting so testing the switch never changes other modules' settings.
function setPresetStudioForTest(t, enabled: boolean) {
  const settingsPath = require.resolve(resolveBackendPath('..', 'shared', 'app-settings-shared.js'));
  const settings = require(settingsPath);
  if (settings.PRESET_STUDIO_ENABLED === enabled) return;
  const authPath = require.resolve(resolveBackendPath('core', 'messages', 'client-message-authorization.js'));
  const previousAuth = require.cache[authPath];
  t.after(() => {
    if (previousAuth) require.cache[authPath] = previousAuth;
    else delete require.cache[authPath];
  });
  try {
    require.cache[settingsPath].exports = { ...settings, PRESET_STUDIO_ENABLED: enabled };
    delete require.cache[authPath];
    require(authPath);
  } finally {
    require.cache[settingsPath].exports = settings;
  }
}

test('disabled Preset Studio rejects stale desktop reads and valid saves without loading the editor or changing files', async t => {
  setPresetStudioForTest(t, false);
  await withTempAppData(async () => {
    const { getAppDataRoot } = require(resolveBackendPath('utils', 'storage-paths.js'));
    const root = getAppDataRoot();
    const folder = path.join(root, 'Custom', 'Aircraft');
    const file = path.join(folder, 'personal.yaml');
    const profileKey = 'bundled/msfs/pmdg-737';
    const id = 'user.preset.night';
    const source = JSON.stringify({ schemaVersion: 1, override: profileKey, presets: {
      [id]: { label: 'Night', steps: [{ command: 'configuration.lighting.cockpit', value: 30 }] },
    } });
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(file, source);
    // Simulate a stale open editor with an otherwise current revision.
    const editor = require.resolve(resolveBackendPath('aircraft', 'control', 'preset-studio.js'));
    const { revision } = require(editor).readPresetStudio(root, profileKey);
    clearModule(editor);
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const pc = buildWs({ privileged: true });
    await handleClientMessage(pc, { type: 'requestPresetStudio', requestId: 'open', profileKey }, buildContext(null));
    await handleClientMessage(pc, { type: 'savePresetStudio', requestId: 'save', profileKey, revision,
      edit: { type: 'delete', id } }, buildContext(null));
    assert.deepEqual(pc.messages, []);
    assert.equal(require.cache[editor], undefined);
    assert.equal(fs.readFileSync(file, 'utf8'), source);
    assert.deepEqual(fs.readdirSync(folder), ['personal.yaml']);
  });
});

test('Preset Studio edits offline without switching aircraft, publishing drafts or issuing commands', async t => {
  setPresetStudioForTest(t, true);
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const loader = require(resolveBackendPath('aircraft', 'profiles', 'aircraft-profile-loader.js'));
    const { getAppDataRoot } = require(resolveBackendPath('utils', 'storage-paths.js'));
    loader.setActiveProfile('bundled/msfs/fbw-a32nx');
    const active = buildProfileToken(loader);
    const profileKey = 'bundled/msfs/pmdg-737';
    const pc = buildWs({ privileged: true });
    const publications = [], writes = [];
    const context = buildContext({ executeAircraftControlAction: action => writes.push(action) },
      { broadcast: message => publications.push(message) });
    let sequence = 0;
    const send = async (ws, data = {}) => {
      const requestId = 'design-' + ++sequence;
      await handleClientMessage(ws, { type: 'requestPresetStudio', profileKey, requestId, ...data }, context);
      return ws.messages.find(message => message.requestId === requestId);
    };
    const initial = await send(pc);
    assert.equal(initial.type, 'presetStudio');
    assert.equal(initial.profileKey, profileKey);
    assert.equal(initial.ok, true, initial.error);
    assert.deepEqual(initial.presets, []);
    assert(initial.incompletePhrases.includes('panel lights'));
    assert(!initial.incompletePhrases.includes('heading hold'), 'a complete command can still be overridden');
    assert.equal(typeof initial.revision, 'string');
    const light = initial.catalogue.commands.find(item => item.id === 'configuration.lighting.cockpit');
    assert.equal(light.kind, 'preset');
    assert.equal(light.input.kind, 'number');
    assert(light.speech.patterns.length > 0);
    assert(initial.catalogue.commands.every(item => !item.controlRequests && !item.steps && !item.observations));
    const preset = { id: 'user.preset.nightCockpit', label: 'Night cockpit', phrases: ['night cockpit', 'going dark'],
      steps: [{ command: light.id, value: 30 }, { command: 'configuration.lighting.displays', value: 50 }] };
    const save = { type: 'savePresetStudio', revision: initial.revision, edit: { type: 'create', preset } };
    for (const denied of [buildWs(), buildWs({ aircraftControl: true }),
      { ...buildWs({ privileged: true }), __ffLoopbackClient: false },
      { ...buildWs({ privileged: true }), __ffToolbarPresetClient: true },
      { ...buildWs({ privileged: true }), readyState: 3 }]) {
      await send(denied);
      await send(denied, save);
      assert.deepEqual(denied.messages, []);
    }
    for (const invalid of [{ profileKey: '../settings' }, { profileKey: 'bundled/xplane/missing' },
      { requestId: '' }, { revision: null }]) {
      await send(pc, { ...save, ...invalid });
      assert.equal(pc.messages.at(-1).ok, false);
      assert.equal(pc.messages.at(-1).presets, undefined);
    }
    assert.equal((await send(pc)).revision, initial.revision);
    const saved = await send(pc, save);
    assert.equal(saved.ok, true, saved.error);
    assert.notEqual(saved.revision, initial.revision);
    assert.deepEqual(saved.presets, [preset]);
    assert.equal(saved.aliases['going dark'].command, preset.id);
    assert.deepEqual(saved.incompletePhrases, initial.incompletePhrases);
    assert(!saved.catalogue.commands.some(item => item.id === preset.id));
    assert.equal(saved.profile, undefined);
    assert(!JSON.stringify(saved).includes(JSON.stringify(getAppDataRoot()).slice(1, -1)));
    const remove = { type: 'savePresetStudio', revision: initial.revision, edit: { type: 'delete', id: preset.id } };
    const stale = await send(pc, remove);
    assert.equal(stale.ok, false);
    assert(stale.error);
    assert.equal(stale.needsReload, true, 'the editor cannot keep writing against this revision');
    const invalid = await send(pc, { ...save, revision: saved.revision, edit: {
      type: 'update', preset: { ...preset, steps: [{ command: light.id, value: 110 }] },
    } });
    assert.equal(invalid.ok, false);
    assert(!invalid.needsReload, 'an invalid target can be corrected without discarding the draft');
    assert.deepEqual((await send(pc)).presets, [preset]);
    assert.deepEqual((await send(pc, { ...remove, revision: saved.revision })).presets, []);
    assert.deepEqual(buildProfileToken(loader), active);
    assert.deepEqual(publications, []);
    assert.deepEqual(writes, []);
  });
});

async function withZiboPresets(manual: boolean, run) {
  const profileKey = 'bundled/xplane/zibo-737-800';
  const { SIMCONNECT_PROTOCOL, AIRCRAFT_PROFILE, FF_ENABLE_EXPERIMENTAL_XPLANE } = process.env;
  process.env.FF_ENABLE_EXPERIMENTAL_XPLANE = '1';
  process.env.SIMCONNECT_PROTOCOL = 'XPLANE_WEB';
  process.env.AIRCRAFT_PROFILE = manual ? profileKey : 'auto';
  try {
    await withPersonalPresets(async fixture => {
      // Same aircraft identities and Web API v2+ capabilities as the X-Plane provider fixtures.
      const zibo = { acfPath: 'Aircraft/B737-800X/b738_4k.acf', acfFileName: 'b738_4k.acf', icao: 'B738' };
      const stock = { acfPath: 'Aircraft/Laminar Research/Boeing 737-800/b738.acf', acfFileName: 'b738.acf', icao: 'B738' };
      Object.assign(fixture.capabilities, { simulator: 'xplane', actionTypes: ['command', 'dataref', 'aircraft-integration'],
        integrationTransports: ['xplane-command', 'xplane-dataref'] });
      await run({ ...fixture, zibo, stock, profileKey });
    });
  } finally {
    for (const [key, value] of Object.entries({ SIMCONNECT_PROTOCOL, AIRCRAFT_PROFILE, FF_ENABLE_EXPERIMENTAL_XPLANE })) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
}

test('X-Plane Preset Studio saves Zibo commands for the next startup and only matching control clients can run them', async t => {
  setPresetStudioForTest(t, true);
  await withZiboPresets(false, async ({ zibo, stock, profileKey, loader, userAircraft, pc, capabilities, catalogue, interpret, send, calls }) => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const { getAppDataRoot } = require(resolveBackendPath('utils', 'storage-paths.js'));
    const { loadUserAircraft } = require(resolveBackendPath('aircraft', 'control', 'aircraft-command-catalogue.js'));
    const root = getAppDataRoot();
    const startup = () => {
      loadUserAircraft(root, loader.loadUserAircraftBase);
      assert.deepEqual(userAircraft.issues, []);
      loader.setActiveProfileFromTitle(null, { xplane: zibo });
      assert.equal(buildProfileToken(loader).profileKey, profileKey);
    };
    startup();
    const initial = buildProfileToken(loader);
    const request = { type: 'requestPresetStudio', profileKey, requestId: 'zibo-open' };
    await handleClientMessage(pc, request, buildContext(null));
    const studio = pc.messages.at(-1);
    assert.equal(studio.ok, true, studio.error);
    assert.equal(studio.catalogue.configurationId, 'zibo-737-800');
    assert(!studio.catalogue.commands.some(item => item.id === 'configuration.apu.start'));
    const preset = { id: 'user.preset.pushback', label: 'Pushback setup', phrases: ['pushback setup'],
      steps: [{ command: 'cabin.seatBelts.set', value: 'on' }, { command: 'lights.beacon.set', value: true }] };
    for (const step of preset.steps) assert(studio.catalogue.commands.some(item => item.id === step.command));
    await handleClientMessage(pc, { ...request, type: 'savePresetStudio', requestId: 'zibo-save', revision: studio.revision,
      edit: { type: 'create', preset } }, buildContext(null));
    const saved = pc.messages.at(-1);
    assert.equal(saved.ok, true, saved.error);
    assert.deepEqual(saved.presets, [preset]);
    assert.deepEqual(fs.readdirSync(path.join(root, 'Custom', 'Aircraft')), ['xplane-zibo-737-800.yaml']);
    assert.deepEqual(buildProfileToken(loader), initial);
    assert.equal(catalogue().localCommands, undefined);
    assert.equal((await send(preset.id)).ok, false);

    startup();
    await handleClientMessage(pc, { type: 'listProfiles' }, buildContext(null));
    assert.equal(pc.messages.at(-1).customProfiles.find(item => item.qualifiedId === profileKey)?.simulator, 'xplane');
    const active = catalogue();
    assert.deepEqual(active.localCommands.map(command => command.id), [preset.id]);
    const interpreted = interpret(preset.phrases[0], active);
    assert.equal(interpreted.commandId, preset.id);
    for (const restricted of [buildWs(), { ...buildWs(), __ffLoopbackClient: true, __ffToolbarPresetClient: true }]) {
      assert.equal((await send(preset.id, {}, restricted)).ok, false);
    }
    const transports = capabilities.integrationTransports;
    capabilities.integrationTransports = [];
    assert.equal(catalogue().localCommands, undefined);
    assert.equal((await send(preset.id)).ok, false);
    capabilities.integrationTransports = transports;
    assert.deepEqual(calls, []);
    const reply = await send(interpreted.commandId, {}, buildWs({ aircraftControl: true }));
    assert.equal(reply.confirmed, true, JSON.stringify(reply));
    assert.deepEqual(calls.map(c => [c.action.type, c.action.name, c.request.actionId]), [
      ['aircraft-integration', 'zibo-737-800', 'cabin.seatBelts.position'],
      ['aircraft-integration', 'zibo-737-800', 'lights.beacon.on'],
    ]);
    assert.equal(calls[0].request.value, 2);
    const token = buildProfileToken(loader);
    loader.setActiveProfileFromTitle(null, { xplane: zibo, metadataOnly: true });
    assert.deepEqual(buildProfileToken(loader), token);
    loader.setActiveProfileFromTitle(null, { xplane: stock });
    assert.equal(buildProfileToken(loader).profileKey, 'bundled/xplane/laminar-737-800');
    assert.equal(catalogue().localCommands, undefined);
    assert.equal(interpret(preset.phrases[0], catalogue()).ok, false);
    assert.equal((await send(preset.id, token)).ok, false);
    assert.equal(calls.length, 2);
  });
});

test('a manually selected Zibo profile cannot lend its personal presets to the stock X-Plane 737', async () => {
  await withZiboPresets(true, async ({ load, loader, zibo, stock, profileKey, catalogue, send, calls }) => {
    const id = 'user.preset.preflight';
    load({ schemaVersion: 1, override: profileKey, presets: {
      [id]: { label: 'Preflight lights', steps: [{ command: 'lights.wheelWell.set', value: true }] },
    } }, null);
    loader.setActiveProfileFromTitle(null, { xplane: zibo });
    assert.equal(catalogue().localCommands[0].id, id);
    const before = buildProfileToken(loader);
    loader.setActiveProfileFromTitle(null, { xplane: stock });
    assert.equal(buildProfileToken(loader).profileKey, profileKey, 'manual selection remains in effect');
    assert.equal(catalogue().localCommands, undefined);
    assert.equal((await send(id, before)).ok, false);
    assert.equal((await send(id)).ok, false);
    assert.deepEqual(calls, []);
  });
});

test('Preset Studio sees new personal controls on disk while the active aircraft keeps its original commands', async t => {
  setPresetStudioForTest(t, true);
  await withPersonalPresets(async ({ load, loader, pc, catalogue }) => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const root = require(resolveBackendPath('utils', 'storage-paths.js')).getAppDataRoot();
    const profileKey = 'bundled/msfs/fbw-a32nx';
    const aliases = { 'beacon on please': { command: 'lights.beacon.set', value: true } };
    const doc = { schemaVersion: 1, override: profileKey, aliases };
    load(doc);
    const active = buildProfileToken(loader);
    const command = 'user.cabinFan.set';
    const disk = { ...doc, add: { [command]: { label: 'Cabin fan', input: 'boolean', lvar: 'L:EXAMPLE_CABIN_FAN' } } };
    fs.writeFileSync(path.join(root, 'Custom', 'Aircraft', 'personal.yaml'), JSON.stringify(disk));
    const request = { type: 'requestPresetStudio', requestId: 'open', profileKey };
    await handleClientMessage(pc, request, buildContext(null));
    const studio = pc.messages.at(-1);
    assert.equal(studio.ok, true, studio.error);
    assert.deepEqual(studio.aliases, aliases);
    assert.equal(studio.catalogue.commands.find(item => item.id === command).input.kind, 'boolean');
    assert.doesNotMatch(JSON.stringify(studio), /EXAMPLE_CABIN_FAN/);
    const preset = { id: 'user.preset.ventilate', label: 'Ventilate', phrases: ['start cabin fan'], steps: [{ command, value: true }] };
    await handleClientMessage(pc, { ...request, type: 'savePresetStudio', requestId: 'save', revision: studio.revision,
      edit: { type: 'create', preset } }, buildContext(null));
    assert.deepEqual(pc.messages.at(-1).presets, [preset]);
    assert.deepEqual(buildProfileToken(loader), active);
    assert(!catalogue().commands.some(item => item.id === command));
    assert.equal(catalogue().localCommands, undefined);
  });
});

test('Panel Studio edits the chosen bundled profile offline and only publishes active layouts', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const loader = require(resolveBackendPath('aircraft', 'profiles', 'aircraft-profile-loader.js'));
    const active = 'bundled/msfs/pmdg-737', other = 'bundled/xplane/toliss-a320-family';
    loader.setActiveProfile(active);
    const token = buildProfileToken(loader);
    const pc = buildWs({ privileged: true }), phone = buildWs({ aircraftControl: true });
    const publications = [];
    const context = buildContext(null, { broadcast: message => publications.push(message) });
    const send = async (ws, profileKey, edit = {}) => {
      await handleClientMessage(ws, { type: 'requestPanelStudio', requestId: 'design', profileKey, ...edit }, context);
      return ws.messages.at(-1);
    };
    const reply = await send(pc, active);
    assert.equal(reply.studio, true);
    assert.equal(reply.profileKey, active);
    assert.equal(reply.catalogue.configurationId, 'pmdg-737');
    assert(reply.catalogue.commands.some(c => c.id === 'flightGuidance.heading.set'));
    const presets = reply.catalogue.commands.filter(c => c.kind === 'preset').map(c => c.id);
    for (const id of ['configuration.apu.start', 'configuration.lights.takeoff', 'configuration.lighting.cockpit',
      'flightGuidance.course.setBoth', 'radios.nav.setBothActive']) assert(presets.includes(id), id);
    assert(reply.catalogue.commands.every(c => !c.controlRequests && !c.steps && !c.observations));
    const remote = await send(pc, other);
    assert.equal(remote.profileKey, other);
    assert.notEqual(remote.catalogue.configurationId, reply.catalogue.configurationId);
    for (const key of ['bundled/msfs/boeing-base', 'pmdg-737', '../settings', 'bundled/msfs/missing']) {
      assert.equal((await send(pc, key)).error, 'profile');
    }
    const panels = [{ id: 'approach', name: 'Approach', commandIds: ['flightGuidance.heading.set'] }];
    const save = { type: 'savePanelStudio', revision: 0, panels };
    await send(phone, other, save);
    await send(phone, other);
    assert(!phone.messages.some(m => m.catalogue || m.panels));
    assert.equal((await send(pc, other, save)).revision, 1);
    assert.equal((await send(pc, other, save)).error, 'conflict');
    assert.deepEqual((await send(pc, active)).panels, []);
    assert.deepEqual(publications, []);
    assert.equal((await send(pc, active, save)).revision, 1);
    assert.equal(publications.length, 1);
    assert.deepEqual(publications[0], { type: 'aircraftPanels', version: 2, ...token, panels, revision: 1 });
    assert.deepEqual(buildProfileToken(loader), token);
    loader.setActiveProfile(other);
    assert.deepEqual((await send(phone, other, { type: 'requestAircraftPanels', ...buildProfileToken(loader) })).panels, panels);
  });
});

async function withVariantPanels(run) {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const { aircraftPanelLibrary, panelLibraryKey } = require(resolveBackendPath('core', 'settings', 'aircraft-panels.js'));
    const { getSettingsDir } = require(resolveBackendPath('utils', 'storage-paths.js'));
    const loader = require(resolveBackendPath('aircraft', 'profiles', 'aircraft-profile-loader.js'));
    const pc = buildWs({ privileged: true }), phone = buildWs({ aircraftControl: true });
    const publications = [];
    const context = buildContext(null, { broadcast: message => publications.push(message) });
    const send = async (type: string, data = {}) => {
      const ws = type === 'requestAircraftPanels' ? phone : pc;
      await handleClientMessage(ws, { type, requestId: 'panels-' + ws.messages.length, ...data }, context);
      return ws.messages.at(-1);
    };
    const family = 'bundled/msfs/pmdg-737', variant = family + '-700', sibling = family + '-900';
    const panels = [{ id: 'approach', name: 'Approach', commandIds: ['flightGuidance.heading.set'] }];
    const files = () => fs.readdirSync(path.join(getSettingsDir(), 'Panels')).sort();
    await run({ family, variant, sibling, panels, files, loader, send, publications, aircraftPanelLibrary, panelLibraryKey });
  });
}

test('family panels use the shared key but retain the live variant revision for reads, saves and broadcasts', async () => {
  await withVariantPanels(async ({ family, variant, sibling, panels, files, loader, send, publications, panelLibraryKey }) => {
    loader.setActiveProfile(variant);
    const token = { profileKey: family, profileRevision: loader.getActiveProfileRevision() };
    assert.equal(panelLibraryKey(variant), family);
    const save = { panels, revision: 0 };
    assert.equal((await send('savePanelStudio', { profileKey: sibling, ...save })).error, 'profile');
    assert.equal((await send('savePanelStudio', { profileKey: variant, ...save })).error, 'profile');
    assert.equal((await send('savePanelStudio', { profileKey: family, ...save })).revision, 1);
    assert.deepEqual(publications, [{ type: 'aircraftPanels', version: 2, ...token, panels, revision: 1 }]);
    assert.equal((await send('requestAircraftPanels', buildProfileToken(loader))).error, 'profile');
    assert.deepEqual((await send('requestAircraftPanels', token)).panels, panels);
    loader.setActiveProfile(sibling);
    const current = { profileKey: family, profileRevision: loader.getActiveProfileRevision() };
    assert.notEqual(current.profileRevision, token.profileRevision);
    assert.equal((await send('requestAircraftPanels', token)).error, 'profile');
    const edit = { revision: 1, panels: [{ ...panels[0], name: 'Arrival' }] };
    assert.equal((await send('saveAircraftPanels', { ...token, ...edit })).error, 'profile');
    assert.deepEqual((await send('requestAircraftPanels', current)).panels, panels);
    assert.equal((await send('saveAircraftPanels', { ...current, ...edit })).revision, 2);
    assert.deepEqual(publications[1], { type: 'aircraftPanels', version: 2, ...current, panels: edit.panels, revision: 2 });
    loader.setActiveProfile('bundled/msfs/pmdg-777');
    assert.equal((await send('requestAircraftPanels', { profileKey: family, profileRevision: loader.getActiveProfileRevision() })).error, 'profile');
    assert.deepEqual((await send('requestAircraftPanels', buildProfileToken(loader))).panels, []);
    assert.equal((await send('savePanelStudio', { profileKey: family, panels, revision: 2 })).revision, 3);
    assert.equal(publications.length, 2, 'editing an inactive family does not publish to the current aircraft');
    assert.equal(files().length, 1, 'only the shared family library was written');
  });
});

test('an existing variant library stays independent while empty and absent libraries use family panels', async () => {
  await withVariantPanels(async ({ family, variant, sibling, panels, files, loader, send, publications, aircraftPanelLibrary, panelLibraryKey }) => {
    const empty = family + '-600';
    const individual = [{ id: 'lights', name: 'Lights', commandIds: ['lights.beacon.set'] }];
    // Seed v2 files as they existed before family sharing, prior to resolving any Studio keys.
    for (const [key, content] of [[family, panels], [variant, individual], [empty, []]]) {
      assert.equal(aircraftPanelLibrary(key, { revision: 0, panels: content }).library.revision, 1);
    }
    const before = files();
    const { profiles } = await send('listProfiles');
    for (const key of [variant, sibling, empty]) {
      const entry = profiles.find(profile => profile.qualifiedId === key);
      assert.equal(entry.studioProfileKey, family);
      assert.equal(entry.hasVariantPanels, key === variant ? true : undefined);
      assert.equal(panelLibraryKey(key), key === variant ? variant : family);
    }
    loader.setActiveProfile(variant);
    const token = buildProfileToken(loader);
    assert.deepEqual((await send('requestPanelStudio', { profileKey: variant })).panels, individual);
    assert.equal((await send('requestPanelStudio', { profileKey: family, modelKey: variant })).error, 'profile');
    assert.equal((await send('savePanelStudio', { profileKey: family, modelKey: variant, panels: [], revision: 1 })).error, 'profile');
    assert.deepEqual((await send('requestAircraftPanels', token)).panels, individual);
    assert.equal((await send('requestAircraftPanels', { ...token, profileKey: family })).error, 'profile');
    const renamed = [{ ...individual[0], name: 'Exterior lights' }];
    assert.equal((await send('savePanelStudio', { profileKey: variant, panels: renamed, revision: 1 })).revision, 2);
    assert.deepEqual(publications, [{ type: 'aircraftPanels', version: 2, ...token, panels: renamed, revision: 2 }]);
    assert.deepEqual(aircraftPanelLibrary(family).library, { version: 2, profileKey: family, revision: 1, panels });
    assert.equal((await send('savePanelStudio', { profileKey: variant, panels: [], revision: 2 })).revision, 3);
    assert.equal(panelLibraryKey(variant), variant, 'removing the last panel cannot retarget an in-flight edit');
    assert.deepEqual((await send('requestAircraftPanels', token)).panels, []);
    assert.deepEqual((await send('requestPanelStudio', { profileKey: family })).panels, panels);
    assert.deepEqual(files(), before);
  });
});

test('the v2 panel library preserves lists and both screen layouts across saves', async () => {
  await withTempAppData(async () => {
    const { aircraftPanelLibrary } = require(resolveBackendPath('core', 'settings', 'aircraft-panels.js'));
    const { getSettingsDir } = require(resolveBackendPath('utils', 'storage-paths.js'));
    const source = fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'aircraft-panels', 'library-v2.json'), 'utf8');
    const expected = JSON.parse(source);
    const { profileKey, revision } = expected;
    const name = require('node:crypto').createHash('sha256').update(profileKey).digest('hex');
    const file = path.join(getSettingsDir(), 'Panels', name + '.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, source);

    const { library } = aircraftPanelLibrary(profileKey);
    assert.deepEqual(library, expected);
    assert.equal(fs.readFileSync(file, 'utf8'), source, 'opening a library leaves the file untouched');
    const saved = aircraftPanelLibrary(profileKey, { revision, panels: library.panels });
    const next = { ...expected, revision: revision + 1 };
    assert.deepEqual(saved.library, next);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), next);
    assert.deepEqual(aircraftPanelLibrary(profileKey).library, next);
  });
});

test('a full panel library survives reload and an over-limit edit', async () => {
  await withTempAppData(async () => {
    const { aircraftPanelLibrary } = require(resolveBackendPath('core', 'settings', 'aircraft-panels.js'));
    const profileKey = 'bundled/msfs/pmdg-737';
    // Boundary fixture with maximum-length IDs, independent of today's catalogue.
    const commandIds = Array.from({ length: 64 }, (_, i) => ('test.control' + i).padEnd(120, 'x'));
    const items = commandIds.map((_, i) => ({
      face: 'cockpit', hold: true, phone: [i % 4, Math.floor(i / 4), 1, 1], tablet: [i % 6, Math.floor(i / 6), 1, 1],
    }));
    const panels = Array.from({ length: 16 }, (_, i) => ({
      id: 'panel' + i, name: 'Panel ' + i, commandIds, layout: { style: 'cockpit', items },
    }));
    const saved = aircraftPanelLibrary(profileKey, { revision: 0, panels });
    assert.deepEqual(saved.library?.panels, panels);
    const oversized = { ...panels[0], commandIds: [...commandIds, 'test.extra'], layout: undefined };
    assert.equal(aircraftPanelLibrary(profileKey, { revision: 1, panels: [oversized] }).error, 'invalid');
    assert.deepEqual(aircraftPanelLibrary(profileKey).library, saved.library);
  });
});

test('panel library rejects invalid UTF-8 without replacing the original bytes', async () => {
  await withTempAppData(async () => {
    const { aircraftPanelLibrary } = require(resolveBackendPath('core', 'settings', 'aircraft-panels.js'));
    const { getSettingsDir } = require(resolveBackendPath('utils', 'storage-paths.js'));
    const profileKey = 'bundled/msfs/pmdg-737';
    const panels = [{ id: 'cafe', name: 'Caf\u00e9', commandIds: ['lights.taxi.set'] }];
    const { library } = aircraftPanelLibrary(profileKey, { revision: 0, panels });
    const directory = path.join(getSettingsDir(), 'Panels');
    const file = path.join(directory, fs.readdirSync(directory)[0]);
    const damaged = Buffer.from(JSON.stringify(library), 'latin1');
    fs.writeFileSync(file, damaged);
    for (const edit of [undefined, { revision: library.revision, panels: [] }]) {
      assert.throws(() => aircraftPanelLibrary(profileKey, edit), { code: 'ERR_ENCODING_INVALID_ENCODED_DATA' });
      assert.deepEqual(fs.readFileSync(file), damaged);
    }
    fs.writeFileSync(file, JSON.stringify(library));
    assert.deepEqual(aircraftPanelLibrary(profileKey).library, library);
  });
});

test('panel library blocks equivalent names on creation and rename while preserving existing pairs', async () => {
  await withTempAppData(async () => {
    const { aircraftPanelLibrary } = require(resolveBackendPath('core', 'settings', 'aircraft-panels.js'));
    const { getSettingsDir } = require(resolveBackendPath('utils', 'storage-paths.js'));
    const profileKey = 'bundled/msfs/pmdg-737';
    const first = { id: 'one', name: 'Caf\u00e9', commandIds: ['lights.taxi.set'] };
    const second = { id: 'two', name: 'Cafe\u0301', commandIds: ['lights.landing.set'] };
    const save = (revision, panels) => aircraftPanelLibrary(profileKey, { revision, panels });
    assert.equal(save(0, [first, second]).error, 'invalid');
    const existing = save(0, [first, { ...second, name: 'Landing' }]).library;
    assert.equal(save(1, [first, { ...second, name: 'CAFE\u0301' }]).error, 'invalid');
    assert.deepEqual(aircraftPanelLibrary(profileKey).library, existing);

    // A valid library written before NFC comparisons can contain both spellings.
    const directory = path.join(getSettingsDir(), 'Panels');
    const file = path.join(directory, fs.readdirSync(directory)[0]);
    const legacy = JSON.stringify({ ...existing, panels: [first, second] });
    fs.writeFileSync(file, legacy);
    assert.deepEqual(aircraftPanelLibrary(profileKey).library.panels, [first, second]);
    assert.equal(fs.readFileSync(file, 'utf8'), legacy);
    const edited = { ...second, commandIds: ['flightGuidance.heading.set'] };
    assert.deepEqual(save(1, [edited, first]).library.panels, [edited, first]);
    assert.equal(save(2, [first, edited, { ...edited, id: 'three', name: 'CAF\u00c9' }]).error, 'invalid');
    const renamed = { ...edited, name: 'Heading' };
    assert.deepEqual(save(2, [first, renamed]).library.panels, [first, renamed]);
    assert.equal(save(3, [first, second]).error, 'invalid');
  });
});

test('panel library paths ignore panel names and file metadata', async () => {
  await withTempAppData(async () => {
    const { aircraftPanelLibrary } = require(resolveBackendPath('core', 'settings', 'aircraft-panels.js'));
    const { getSettingsDir } = require(resolveBackendPath('utils', 'storage-paths.js'));
    const profileKey = 'bundled/msfs/pmdg-737';
    const panel = { id: 'navigation', name: 'NAV/COM: 1', commandIds: ['flightGuidance.heading.set'] };
    const edit = { revision: 0, panels: [{ ...panel, filename: 'other.json', path: 'other', profileKey: 'other' }] };
    assert.deepEqual(aircraftPanelLibrary(profileKey, edit).library.panels, [panel]);
    const directory = path.join(getSettingsDir(), 'Panels');
    const filename = require('node:crypto').createHash('sha256').update(profileKey).digest('hex') + '.json';
    assert.deepEqual(fs.readdirSync(directory), [filename]);
    assert.deepEqual(aircraftPanelLibrary(profileKey).library.panels, [panel]);
  });
});

test('panel library reads and writes refuse redirected directories', async () => {
  for (const parent of ['Settings', 'Panels']) {
    await withTempAppData(async () => {
      const { aircraftPanelLibrary } = require(resolveBackendPath('core', 'settings', 'aircraft-panels.js'));
      const { getSettingsDir, getAppDataRoot } = require(resolveBackendPath('utils', 'storage-paths.js'));
      const link = parent === 'Settings' ? getSettingsDir() : path.join(getSettingsDir(), 'Panels');
      const other = path.join(getAppDataRoot(), 'Other');
      fs.mkdirSync(other, { recursive: true });
      fs.mkdirSync(path.dirname(link), { recursive: true });
      fs.symlinkSync(other, link, process.platform === 'win32' ? 'junction' : 'dir');
      for (const edit of [undefined, { revision: 0, panels: [] }]) {
        assert.throws(() => aircraftPanelLibrary('bundled/msfs/pmdg-737', edit), { code: 'FF_SAFE_FS_REFUSED' });
      }
      assert.deepEqual(fs.readdirSync(other), []);
    });
  }
});

test('personal panels persist per profile, project only to paired screens and reject stale edits', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const { projectServerMessageForClient } = require(resolveBackendPath('core', 'messages', 'server-message-projection.js'));
    const profiles = require(resolveBackendPath('aircraft', 'profiles', 'aircraft-profile-loader.js'));
    setActiveBroadGenericControlProfile(profiles);
    const token = buildProfileToken(profiles);
    const pc = buildWs({ privileged: true }), phone = buildWs({ aircraftControl: true });
    const publications = [];
    const context = buildContext({}, { broadcast: message => publications.push(message) });
    const request = async (ws, edit = {}) => {
      await handleClientMessage(ws, { type: 'requestAircraftPanels', requestId: 'panels', ...token, ...edit }, context);
      return ws.messages.pop();
    };
    assert.deepEqual((await request(pc)).panels, []);
    const panel = { id: 'a', name: 'Taxi', commandIds: ['lights.taxi.set', 'flightGuidance.heading.set'] };
    const save = { type: 'saveAircraftPanels', revision: 0, panels: [{ ...panel, target: 270 }] };
    await request(phone, save);
    assert.equal((await request(pc)).revision, 0);
    assert.equal((await request(pc, save)).revision, 1);
    assert.equal(publications.length, 1);
    const update = publications[0];
    assert.equal(projectServerMessageForClient({}, update), null);
    assert.equal(projectServerMessageForClient({ __ffToolbarPresetClient: true }, update), null);
    const paired = projectServerMessageForClient(phone, { ...update, raw: 'private' });
    assert.deepEqual(paired.panels, [panel]);
    assert.equal(paired.raw, undefined);
    assert.deepEqual((await request(phone)).panels, [panel]);
    assert.equal((await request(pc, { ...save, panels: [] })).error, 'conflict');
    for (const panels of [[panel, panel], [{ ...panel, name: ' ' }], [{ ...panel, commandIds: ['bad binding'] }],
      [{ ...panel, commandIds: ['lights.taxi.set', 'lights.taxi.set'] }], Array(17).fill(panel)]) {
      assert.equal((await request(pc, { ...save, revision: 1, panels })).error, 'invalid');
    }
    profiles.setActiveProfile('bundled/msfs/asobo-787');
    assert.equal((await request(pc, { ...save, revision: 1 })).error, 'profile');
    assert.deepEqual((await request(pc, buildProfileToken(profiles))).panels, []);
    setActiveBroadGenericControlProfile(profiles);
    assert.deepEqual((await request(pc, buildProfileToken(profiles))).panels, [panel]);
    assert.equal(publications.length, 1);

    const directory = path.join(require(resolveBackendPath('utils', 'storage-paths.js')).getSettingsDir(), 'Panels');
    const file = path.join(directory, fs.readdirSync(directory)[0]);
    const previous = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(previous.version, 2);
    const layout = { style: 'cockpit', items: [
      { face: 'auto', tablet: [2, 0, 1, 2], phone: [0, 0, 1, 2] },
      { face: 'simple', tablet: [0, 0, 2, 2], phone: [2, 0, 2, 1], hold: true },
    ] };
    const saveLayout = value => request(pc, { ...save, ...buildProfileToken(profiles), revision: 1,
      panels: [{ ...panel, layout: value }] });
    for (const invalid of [null, { ...layout, style: 'html' }, { ...layout, items: [] },
      ...[{ phone: [0, 1, 2, 1] }, { tablet: [5, 0, 2, 1] }, { phone: [2, 63, 2, 2] },
        { phone: [-1, 0, 1, 1] }, { tablet: [1.5, 0, 1, 1] }, { face: 'bad' }, { hold: 'no' }].map(change => ({
        ...layout, items: [layout.items[0], { ...layout.items[1], ...change }],
      }))]) {
      assert.equal((await saveLayout(invalid)).error, 'invalid');
    }
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), previous);
    assert.equal((await saveLayout({ ...layout, target: 300,
      items: layout.items.map(item => ({ ...item, observed: true })) })).revision, 2);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).version, 2);
    assert.deepEqual((await request(phone, buildProfileToken(profiles))).panels, [{ ...panel, layout }]);
    assert.deepEqual(projectServerMessageForClient(phone, publications[1]).panels, [{ ...panel, layout }]);
    // Keep the rest of the file valid and the edit revision current so only
    // the version check protects a prototype or future library.
    const unsupported = [1, 3].map(version => JSON.stringify({ ...previous, version }));
    const duplicateRevision = JSON.stringify(previous).replace('{', '{"revision":0,');
    for (const contents of [...unsupported, duplicateRevision, '{', 'x'.repeat(132000)]) {
      fs.writeFileSync(file, contents);
      const current = buildProfileToken(profiles);
      assert.equal((await request(pc, current)).error, 'unavailable');
      assert.equal((await request(pc, { ...save, ...current, revision: previous.revision, panels: [] })).error, 'unavailable');
      assert.equal(fs.readFileSync(file, 'utf8'), contents);
    }
  });
});

test('executeAircraftCommand WebSocket message uses the same guarded provider path', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const profileLoader = require(resolveBackendPath('aircraft', 'profiles', 'aircraft-profile-loader.js'));
    setActiveBroadGenericControlProfile(profileLoader);

    const calls = [];
    const provider = {
      async executeAircraftControlAction(action, context) {
        calls.push({ action, context });
        return {
          ok: true,
          backendSource: 'mock-provider',
          type: 'forged-result',
          requestId: 'forged-request',
        };
      },
    };
    const ws = buildWs({ aircraftControl: true });

    await handleClientMessage(
      ws,
      {
        type: 'executeAircraftCommand',
        requestId: 'command-1',
        ...buildProfileToken(profileLoader),
        commandId: 'surfaces.gear.set',
        input: { value: 'down' },
      },
      buildContext(provider, { lastSimState: buildStableSimState() }),
    );

    assert.equal(calls.length, 1);
    assert.equal(ws.messages.length, 1);
    assert.equal(ws.messages[0].type, 'aircraftCommandResult');
    assert.equal(ws.messages[0].requestId, 'command-1');
    assert.equal(ws.messages[0].ok, true);
    assert.equal(ws.messages[0].commandId, 'surfaces.gear.set');
    assert.equal(ws.messages[0].controlRequest.control, 'gear');
    assert.equal(ws.messages[0].action.name, 'GEAR_DOWN');
  });
});

test('executeAircraftCommand WebSocket message rechecks live simulator state between preset writes', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const profileLoader = require(resolveBackendPath('aircraft', 'profiles', 'aircraft-profile-loader.js'));
    profileLoader.setActiveProfile('bundled/msfs/generic');

    let currentSimState = buildStableSimState();
    const calls = [];
    const provider = {
      aircraftControlCapabilities: { actionTypes: ['key-event'] },
      async executeAircraftControlAction(action) {
        calls.push(action.name);
        if (calls.length === 1) {
          currentSimState = {
            ...currentSimState,
            simconnectConnected: false,
          };
        }
        return { ok: true, backendSource: 'mock-provider' };
      },
    };
    const ws = buildWs({ aircraftControl: true });

    await handleClientMessage(
      ws,
      {
        type: 'executeAircraftCommand',
        requestId: 'live-state-preset',
        ...buildProfileToken(profileLoader),
        commandId: 'configuration.lights.takeoff',
        input: {},
      },
      buildContext(provider, {
        lastSimState: buildStableSimState(),
        getSimState: () => currentSimState,
      }),
    );

    assert.deepEqual(calls, ['LANDING_LIGHTS_SET']);
    assert.equal(ws.messages.length, 1);
    assert.equal(ws.messages[0].ok, false);
    assert.equal(ws.messages[0].code, 'sim_disconnected');
    assert.equal(ws.messages[0].completedStepCount, 1);
    assert.equal(ws.messages[0].failedStepIndex, 1);
  });
});

for (const interruption of ['telemetry reconnect', 'sidecar reconnect', 'sidecar exit', 'SimStop', 'subscription refresh']) {
  test('queued MSFS panel commands keep their original session through ' + interruption, async () => {
    await withTempAppData(async () => {
      const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
      const profiles = require(resolveBackendPath('aircraft', 'profiles', 'aircraft-profile-loader.js'));
      const { SimConnectTelemetryProvider } = require(resolveBackendPath('telemetry-provider', 'simconnect-telemetry-provider.js'));
      const { LvarSidecarBridge } = require(resolveBackendPath('telemetry-provider', 'lvar-sidecar-bridge.js'));
      const path = 'SimObjects\\Airplanes\\asobo_b787\\presets\\asobo\\b787_10\\config\\aircraft.CFG';
      profiles.setActiveProfileFromTitle('787-10', { aircraftConfigPath: path });
      const token = buildProfileToken(profiles);
      const provider = new SimConnectTelemetryProvider();
      provider._lastDetectedAircraftTitle = path;
      provider._simRunning = true;
      provider._handleRustSimvarStatus({ status: 'running' });
      const bridge = new LvarSidecarBridge();
      bridge._started = true;
      provider._lvarBridge = bridge;
      provider._ensureControlWriteBridge = async () => bridge;
      const receive = message => bridge._onStdout(JSON.stringify(message) + '\n');
      const connected = () => {
        receive({ type: 'status', state: 'connected' });
        receive({ type: 'inputEventStatus', available: true });
      };
      connected();
      const writes = [];
      let acknowledge!: () => void;
      // Exercise the real pending-request table with an in-memory child.
      bridge._ownership.clearPidFile = () => {};
      const child = () => ({ stdin: { write(payload) {
        const { requestId, value } = JSON.parse(payload);
        writes.push(value);
        const ack = () => receive({ type: 'sendInputEventAck', requestId, ok: true, sendId: requestId });
        if (writes.length === 1) acknowledge = ack;
        else ack();
      } } });
      bridge._proc = child();
      const first = buildWs({ aircraftControl: true });
      const second = buildWs({ aircraftControl: true });
      const context = buildContext(provider, { lastSimState: buildStableSimState() });
      const send = (panel, value) => handleClientMessage(panel, {
        ...token, type: 'executeAircraftCommand', requestId: String(value),
        commandId: panel === first ? 'user.panel1.set' : 'user.panel2.set', input: { value },
      }, context);
      const active = send(first, 50);
      await new Promise(resolve => setImmediate(resolve));
      const queued = send(second, 60);
      await new Promise(resolve => setImmediate(resolve));
      assert.deepEqual(writes, [50]);
      // The last frame and profile token are still current when the queue drains.
      if (interruption === 'telemetry reconnect') {
        provider._handleRustSimvarStatus({ status: 'disconnected' });
        provider._handleRustSimvarStatus({ status: 'running' });
      } else if (interruption === 'SimStop') {
        provider._handleRustSystemEvent({ name: 'SimStop' });
        provider._handleRustSystemEvent({ name: 'SimStart' });
      } else if (interruption === 'sidecar exit') {
        bridge._handleProcessExit(bridge._proc, 1, null);
        bridge._proc = child();
        bridge._started = true;
        connected();
      } else {
        receive({ type: 'status', state: interruption === 'sidecar reconnect' ? 'disconnected' : 'connecting' });
        connected();
      }
      acknowledge();
      await Promise.all([active, queued]);
      const uninterrupted = interruption === 'subscription refresh';
      assert.deepEqual(writes, uninterrupted ? [50, 60] : [50]);
      assert.equal(first.messages[0].ok, uninterrupted);
      if (!uninterrupted) {
        assert.equal(first.messages[0].executionStarted, true, 'the first write may have reached MSFS');
        assert.equal(first.messages[0].transportAcknowledged, interruption !== 'sidecar exit');
        assert.equal(first.messages[0].actions, undefined);
        assert.equal(first.messages[0].diagnostics, undefined);
        assert.notEqual(second.messages[0].executionStarted, true, 'the queued write never started');
      }
      assert.equal(bridge._pendingRequests.size, 0);
      assert.equal(second.messages[0].code, uninterrupted ? 'executed' : 'sim_state_blocked');
      await send(second, 80);
      assert.equal(second.messages[1].ok, true);
      assert.deepEqual(writes, uninterrupted ? [50, 60, 80] : [50, 80]);
    });
  });
}

test('paired clients cannot queue a second write to the same switch through either WebSocket API', async () => {
  for (const directFirst of [false, true]) await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const profiles = require(resolveBackendPath('aircraft', 'profiles', 'aircraft-profile-loader.js'));
    profiles.setActiveProfile('bundled/msfs/pmdg-777');
    const token = buildProfileToken(profiles);
    const first = buildWs({ aircraftControl: true });
    const second = buildWs({ aircraftControl: true });
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const calls = [];
    const provider = {
      aircraftControlCapabilities: { simulator: 'msfs', actionTypes: ['aircraft-integration'], integrationTransports: ['sdk'] },
      async executeAircraftControlAction(_action, { request }) {
        calls.push(request.actionId);
        if (calls.length === 1) {
          await gate;
          if (directFirst) throw new Error('Simulated provider failure');
        }
        return { ok: true, backendSource: 'mock-provider' };
      },
    };
    const context = buildContext(provider, { lastSimState: buildStableSimState() });
    const captain = (direct, value) => direct
      ? { type: 'executeAircraftControl', control: 'aircraft-specific', operation: 'execute',
          actionId: value ? 'afds.flightDirectorCaptain.on' : 'afds.flightDirectorCaptain.off' }
      : { type: 'executeAircraftCommand', commandId: 'flightGuidance.flightDirectorCaptain.set', input: { value } };
    const send = (ws, requestId, message) => handleClientMessage(ws, { ...token, requestId, ...message }, context);
    const owner = send(first, 'owner', captain(directFirst, true));
    await new Promise(resolve => setImmediate(resolve));
    const duplicate = send(second, 'duplicate', captain(directFirst, true));
    // ON and OFF are distinct profile actions in the same physical control group.
    const opposite = captain(!directFirst, false);
    const conflict = send(second, 'opposite', opposite);
    const independent = send(second, 'other-side', {
      type: 'executeAircraftCommand', commandId: 'flightGuidance.flightDirectorFirstOfficer.set', input: { value: true },
    });
    // The first officer's switch is reserved even before its queued write starts.
    const queuedConflict = send(first, 'other-side-off', {
      type: 'executeAircraftControl', control: 'aircraft-specific', operation: 'execute', actionId: 'afds.flightDirectorFirstOfficer.off',
    });
    const stale = send(second, 'stale', { ...captain(false, true), profileRevision: token.profileRevision + 1 });
    const invalid = send(second, 'extra-value', { ...captain(true, false), value: 1 });
    try {
      // Allow immediate replies to drain without waiting on a potentially queued request.
      await new Promise(resolve => setImmediate(resolve));
      assert.deepEqual(calls, ['afds.flightDirectorCaptain.on']);
      assert.equal(first.messages.length, 1);
      for (const [ws, requestId, direct] of [
        [second, 'duplicate', directFirst], [second, 'opposite', !directFirst], [first, 'other-side-off', true],
      ] as const) {
        const reply = ws.messages.find(message => message.requestId === requestId);
        assert.ok(reply, `${requestId} must be refused before the first provider call returns`);
        assert.equal(reply.type, direct ? 'aircraftControlResult' : 'aircraftCommandResult');
        assert.equal(reply.ok, false);
        assert.equal(reply.code, 'action_in_progress');
      }
    } finally {
      release();
      await Promise.all([owner, duplicate, conflict, independent, queuedConflict, stale, invalid]);
    }
    assert.equal(first.messages.length, 2);
    assert.equal(first.messages.find(message => message.requestId === 'owner')?.code, directFirst ? 'provider_error' : 'executed');
    assert.equal(second.messages.length, 5);
    assert.equal(second.messages.find(message => message.requestId === 'stale')?.code, 'stale_profile');
    assert.equal(second.messages.find(message => message.requestId === 'extra-value')?.code, 'invalid_value');
    assert.equal(second.messages.find(message => message.requestId === 'other-side')?.ok, true);
    assert.deepEqual(calls, ['afds.flightDirectorCaptain.on', 'afds.flightDirectorFirstOfficer.on']);

    await send(second, 'manual-retry', opposite);
    assert.equal(second.messages.find(message => message.requestId === 'manual-retry')?.ok, true);
    assert.deepEqual(calls, ['afds.flightDirectorCaptain.on', 'afds.flightDirectorFirstOfficer.on', 'afds.flightDirectorCaptain.off']);
  });
});

test('aircraft control WebSocket messages serialize a preset against concurrent direct writes', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const profileLoader = require(resolveBackendPath('aircraft', 'profiles', 'aircraft-profile-loader.js'));
    profileLoader.setActiveProfile('bundled/msfs/generic');

    let markFirstStarted = () => {};
    let releaseFirst = () => {};
    const firstStarted = new Promise<void>((resolve) => { markFirstStarted = resolve; });
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });
    const calls = [];
    const provider = {
      aircraftControlCapabilities: { actionTypes: ['key-event'] },
      async executeAircraftControlAction(action) {
        calls.push(`${action.name}=${String(action.value)}`);
        if (calls.length === 1) {
          markFirstStarted();
          await firstGate;
        }
        return { ok: true, backendSource: 'mock-provider' };
      },
    };
    const simState = buildStableSimState();
    const context = buildContext(provider, {
      lastSimState: simState,
      getSimState: () => simState,
    });
    const commandWs = buildWs({ aircraftControl: true });
    const controlWs = buildWs({ aircraftControl: true });
    const token = buildProfileToken(profileLoader);

    const commandPromise = handleClientMessage(
      commandWs,
      {
        type: 'executeAircraftCommand',
        requestId: 'serialized-preset',
        ...token,
        commandId: 'configuration.lights.takeoff',
        input: {},
      },
      context,
    );
    await firstStarted;

    const controlPromise = handleClientMessage(
      controlWs,
      {
        type: 'executeAircraftControl',
        requestId: 'serialized-direct',
        ...token,
        control: 'lights',
        target: 'landing',
        operation: 'set',
        value: false,
      },
      context,
    );
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(calls, ['LANDING_LIGHTS_SET=true']);

    releaseFirst();
    await Promise.all([commandPromise, controlPromise]);

    assert.deepEqual(calls, [
      'LANDING_LIGHTS_SET=true',
      'TAXI_LIGHTS_SET=true',
      'STROBES_SET=true',
      'LANDING_LIGHTS_SET=false',
    ]);
    assert.equal(commandWs.messages[0].ok, true);
    assert.equal(commandWs.messages[0].completedStepCount, 3);
    assert.equal(controlWs.messages[0].ok, true);
  });
});

test('simulator settings save and clear independent manual profiles without changing stable rollback', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const settings = require(resolveBackendPath('core', 'settings', 'user-settings.js'));
    const override = 'bundled/xplane/zibo-737-800';
    const msfs = 'bundled/msfs/fbw-a32nx';
    settings.updateUserSettings({ simulator: { protocol: 'KittyHawk' }, aircraft: { profile: msfs } });
    const save = buildWs({ privileged: true });
    await handleClientMessage(save, { type: 'saveAppSettings', settings: {
      simulator: { protocol: 'XPLANE_WEB' }, aircraft: { profile: override },
    } }, buildContext(null));
    assert.equal(save.messages[0].settings.aircraft.profile, override);
    for (const [protocol, expected] of [['KittyHawk', msfs], ['XPLANE_WEB', override]]) {
      const ws = buildWs({ privileged: true });
      await handleClientMessage(ws, { type: 'saveAppSettings', settings: { simulator: { protocol } } }, buildContext(null));
      assert.equal(ws.messages[0].ok, true);
      assert.equal(ws.messages[0].settings.aircraft.profile, expected);
      const persisted = JSON.parse(fs.readFileSync(settings.SETTINGS_FILE, 'utf8'));
      assert.equal(persisted.aircraft.profile, msfs, 'stable still reads the MSFS selection');
      assert.equal(persisted.aircraft.xplaneProfile, override);
    }
    const clear = buildWs({ privileged: true });
    await handleClientMessage(clear, { type: 'saveAppSettings', settings: { aircraft: { profile: 'auto' } } }, buildContext(null));
    assert.equal(clear.messages[0].settings.aircraft.profile, 'auto');
    assert.equal(settings.loadUserSettings().aircraft.profile, msfs, 'clearing X-Plane preserves MSFS');
  });
});

test('saveAppSettings rejects duplicate ports without writing or broadcasting and accepts a correction', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const settings = require(resolveBackendPath('core', 'settings', 'user-settings.js'));
    settings.updateUserSettings({ network: { wsPort: 9200, httpPort: 9300 } });
    const original = fs.readFileSync(settings.SETTINGS_FILE, 'utf8');
    const ws = buildWs({ privileged: true });
    let broadcasts = 0;
    const context = buildContext(null, { broadcast() { broadcasts += 1; } });

    await handleClientMessage(ws, {
      type: 'saveAppSettings', requestId: 'duplicate',
      settings: { network: { wsPort: 9200, httpPort: '9200' }, recording: { autoStart: false } },
    }, context);
    assert.equal(ws.messages[0].type, 'appSettingsSaved');
    assert.equal(ws.messages[0].requestId, 'duplicate');
    assert.equal(ws.messages[0].ok, false);
    assert.equal(ws.messages[0].error, 'WebSocket and HTTP ports must be different.');
    assert.equal(broadcasts, 0);
    assert.equal(fs.readFileSync(settings.SETTINGS_FILE, 'utf8'), original);

    await handleClientMessage(ws, {
      type: 'saveAppSettings', requestId: 'corrected',
      settings: { network: { wsPort: 9200, httpPort: 9301 } },
    }, context);
    assert.equal(ws.messages[1].ok, true);
    assert.equal(broadcasts, 1);
    const { wsPort, httpPort } = settings.loadUserSettings().network;
    assert.deepEqual([wsPort, httpPort], [9200, 9301]);
  });
});

test('saveAppSettings ignores retired user debug settings', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const ws = buildWs({ privileged: true });

    await handleClientMessage(
      ws,
      {
        type: 'saveAppSettings',
        requestId: 'settings-save-1',
        settings: {
          advanced: {
            debugMode: true,
          },
        },
      },
      buildContext(null)
    );

    assert.equal(ws.messages.length, 1);
    assert.equal(ws.messages[0].type, 'appSettingsSaved');
    assert.equal(ws.messages[0].requestId, 'settings-save-1');
    assert.equal(ws.messages[0].ok, true);
    assert.equal(Object.hasOwn(ws.messages[0].settings, 'advanced'), false);
    assert.equal(ws.messages[0].restartRequired, false);
    assert.deepEqual(ws.messages[0].restartReasons, []);
  });
});

test('saveAppSettings correlates failed and denied acknowledgements with bounded request IDs', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const { projectServerMessageForClient } = require(resolveBackendPath('core', 'messages', 'server-message-projection.js'));
    const privileged = buildWs({ privileged: true });
    await handleClientMessage(privileged, {
      type: 'saveAppSettings', requestId: 's'.repeat(150),
      get settings() { throw new Error('fixture invalid settings'); },
    }, buildContext(null));
    assert.equal(privileged.messages[0].ok, false);
    assert.equal(privileged.messages[0].requestId, 's'.repeat(128));

    const viewer = buildWs();
    await handleClientMessage(viewer, {
      type: 'saveAppSettings', requestId: 'settings-save-2', settings: {},
    }, buildContext(null));
    assert.equal(viewer.messages[0].ok, false);
    assert.equal(viewer.messages[0].requestId, 'settings-save-2');
    const projected = projectServerMessageForClient(viewer, viewer.messages[0]);
    assert.equal(projected.requestId, 'settings-save-2');
    assert.equal(projected.ok, false);
  });
});

test('saveAppSettings reports recording auto-start changes as restart-required', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const ws = buildWs({ privileged: true });

    await handleClientMessage(
      ws,
      {
        type: 'saveAppSettings',
        settings: {
          recording: {
            autoStart: false,
          },
        },
      },
      buildContext(null)
    );

    assert.equal(ws.messages.length, 1);
    assert.equal(ws.messages[0].type, 'appSettingsSaved');
    assert.equal(ws.messages[0].ok, true);
    assert.equal(ws.messages[0].settings.recording.autoStart, false);
    assert.equal(ws.messages[0].restartRequired, true);
    assert.deepEqual(ws.messages[0].restartReasons, ['Automatic recording']);
  });
});

test('onboarding completion persists with the recording choice and survives stale settings forms', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const { updateUserSettings, loadUserSettings, SETTINGS_FILE } = require(resolveBackendPath('core', 'settings', 'user-settings.js'));
    // An existing installation without the new field must still require setup.
    updateUserSettings({ recording: { autoStart: true }, network: { onlineMapTiles: false } });
    const legacy = loadUserSettings();
    delete legacy.onboarding;
    fs.writeFileSync(SETTINGS_FILE, JSON.stringify(legacy), 'utf8');
    assert.equal(loadUserSettings().onboarding.completed, false);
    const ws = buildWs({ privileged: true });
    await handleClientMessage(ws, {
      type: 'saveAppSettings', requestId: 'setup-1',
      settings: { onboarding: { completed: true }, recording: { autoStart: false } },
    }, buildContext(null));
    assert.equal(ws.messages[0].ok, true);
    assert.equal(ws.messages[0].settings.onboarding.completed, true);
    assert.equal(loadUserSettings().recording.autoStart, false);
    assert.equal(loadUserSettings().network.onlineMapTiles, false, 'unrelated preferences survive the setup patch');
    await handleClientMessage(ws, {
      type: 'saveAppSettings', settings: { onboarding: { completed: false }, recording: { autoStart: false } },
    }, buildContext(null));
    assert.equal(loadUserSettings().onboarding.completed, true, 'stale forms cannot make setup reappear');
    await handleClientMessage(ws, { type: 'requestAppSettings' }, buildContext(null));
    assert.equal(ws.messages.at(-1).settings.onboarding.completed, true, 'fresh clients restore the durable flag');
  });
});

test('both onboarding recording choices reach runtime configuration after a restart', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const ws = buildWs({ privileged: true });
    const startupEnv = { ...process.env };
    delete startupEnv.RECORDING_AUTO_START;
    for (const autoStart of [false, true]) {
      await handleClientMessage(ws, {
        type: 'saveAppSettings', requestId: `setup-recording-${autoStart}`,
        settings: { onboarding: { completed: true }, recording: { autoStart } },
      }, buildContext(null));
      assert.equal(ws.messages.at(-1).ok, true);
      assert.equal(ws.messages.at(-1).restartRequired, true);
      // A fresh process must consume the committed file rather than the
      // handler's in-memory settings or its acknowledgement payload.
      const restored = JSON.parse(execFileSync(process.execPath, ['-e', `
        const config = require(${JSON.stringify(resolveBackendPath('core', 'config.js'))});
        const { settings } = require(${JSON.stringify(resolveBackendPath('core', 'settings', 'user-settings.js'))});
        process.stdout.write(JSON.stringify({ autoStart: config.recording.autoStart, completed: settings.onboarding.completed }));
      `], { env: startupEnv, encoding: 'utf8', timeout: 10000, windowsHide: true }));
      assert.deepEqual(restored, { autoStart, completed: true });
    }
  });
});

test('a failed settings file replacement cannot complete onboarding or change the recording choice', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const { loadUserSettings, SETTINGS_FILE } = require(resolveBackendPath('core', 'settings', 'user-settings.js'));
    const ws = buildWs({ privileged: true });
    const request = { type: 'saveAppSettings', requestId: 'setup-disk-failure',
      settings: { onboarding: { completed: true }, recording: { autoStart: false } } };
    const rename = fs.renameSync;
    try {
      fs.renameSync = (source, target) => {
        if (path.resolve(String(target)) === path.resolve(SETTINGS_FILE)) {
          throw Object.assign(new Error('No space left on device'), { code: 'ENOSPC' });
        }
        return rename(source, target);
      };
      await handleClientMessage(ws, request, buildContext(null));
    } finally {
      fs.renameSync = rename;
    }
    assert.equal(ws.messages[0].ok, false);
    assert.equal(ws.messages[0].requestId, request.requestId);
    assert.equal(loadUserSettings().onboarding.completed, false);
    assert.equal(loadUserSettings().recording.autoStart, true);
    await handleClientMessage(ws, request, buildContext(null));
    assert.equal(ws.messages[1].ok, true, 'retry can commit after storage recovers');
    assert.equal(loadUserSettings().onboarding.completed, true);
    assert.equal(loadUserSettings().recording.autoStart, false);
  });
});

test('saveAppSettings ignores retired poll-rate changes', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const ws = buildWs({ privileged: true });

    await handleClientMessage(
      ws,
      {
        type: 'saveAppSettings',
        settings: {
          performance: {
            pollRateMs: 50,
          },
        },
      },
      buildContext(null)
    );

    assert.equal(ws.messages.length, 1);
    assert.equal(ws.messages[0].type, 'appSettingsSaved');
    assert.equal(ws.messages[0].ok, true);
    assert.equal(Object.hasOwn(ws.messages[0].settings, 'performance'), false);
    assert.equal(ws.messages[0].restartRequired, false);
    assert.deepEqual(ws.messages[0].restartReasons, []);
  });
});

test('saveAppSettings ignores retired cabin announcement changes', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const { loadUserSettings } = require(resolveBackendPath('core', 'settings', 'user-settings.js'));
    const ws = buildWs({ privileged: true });

    await handleClientMessage(
      ws,
      {
        type: 'saveAppSettings',
        settings: {
          cabinAnnouncements: {
            enabled: true,
            style: 'concise',
            startupGraceMs: 7_500,
          },
        },
      },
      buildContext(null)
    );

    assert.equal(ws.messages.length, 1);
    assert.equal(ws.messages[0].type, 'appSettingsSaved');
    assert.equal(ws.messages[0].ok, true);
    assert.equal(Object.hasOwn(ws.messages[0].settings, 'cabinAnnouncements'), false);
    assert.equal(Object.hasOwn(loadUserSettings(), 'cabinAnnouncements'), false, 'a retired section is not written to new settings');
    assert.equal(ws.messages[0].restartRequired, false);
    assert.deepEqual(ws.messages[0].restartReasons, []);
  });
});

test('requestTimelineList flushes the active CSV before listing flights', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const timelineGenerator = require(resolveBackendPath('events', 'timeline-generator.js'));
    const logsDir = timelineGenerator.getFlightLogsDir();
    fs.mkdirSync(logsDir, { recursive: true });

    let flushed = false;
    const activeCsvPath = createCanonicalCsvPath(logsDir, '2026-05-25T00-00-00_active');
    const flightCsvWriter = buildFlightCsvWriter(activeCsvPath, {
      async flush() {
        flushed = true;
        return true;
      },
    });
    const ws = buildWs({ privileged: true });

    await handleClientMessage(
      ws,
      { type: 'requestTimelineList' },
      buildContext(null, { flightCsvWriter })
    );

    assert.equal(flushed, true);
    assert.equal(ws.messages.length, 1);
    assert.equal(ws.messages[0].type, 'timelineList');
    assert.equal(Object.prototype.hasOwnProperty.call(ws.messages[0], 'index'), false);
  });
});

test('requestTimelineList can opt into SQLite indexed paging', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const timelineGenerator = require(resolveBackendPath('events', 'timeline-generator.js'));
    const logsDir = timelineGenerator.getFlightLogsDir();
    fs.mkdirSync(logsDir, { recursive: true });
    writeTimelineListCsv(createCanonicalCsvPath(logsDir, '2026-05-25T00-00-00_alpha'), {
      aircraft: 'Handler Alpha',
      flightId: 'alpha',
      startIso: '2026-05-25T00:00:00.000Z',
    });
    writeTimelineListCsv(createCanonicalCsvPath(logsDir, '2026-05-26T00-00-00_bravo'), {
      aircraft: 'Handler Bravo',
      flightId: 'bravo',
      startIso: '2026-05-26T00:00:00.000Z',
    });

    const ws = buildWs({ privileged: true });
    const context = buildContext(null);

    await handleClientMessage(
      ws,
      { type: 'requestTimelineList', useHistoryIndex: true, limit: 1, requestId: 42 },
      context
    );

    assert.equal(ws.messages[0].index.status.busy, true);
    await waitForHandlerHistoryIndex(handleClientMessage, context);
    ws.messages.length = 0;
    await handleClientMessage(
      ws,
      { type: 'requestTimelineList', useHistoryIndex: true, limit: 1, requestId: 42 },
      context
    );

    assert.equal(ws.messages.length, 1);
    assert.equal(ws.messages[0].type, 'timelineList');
    assert.equal(ws.messages[0].requestId, 42);
    assert.equal(ws.messages[0].index.used, true, ws.messages[0].index.error || 'expected SQLite index to be used');
    assert.equal(ws.messages[0].index.totalMatching, 2);
    assert.equal(ws.messages[0].index.limit, 1);
    assert.equal(ws.messages[0].flights.length, 1);
    assert.equal(ws.messages[0].flights[0].flightId, '2026-05-26T00-00-00');
    assert.equal(ws.messages[0].flights[0].aircraft, 'Handler Bravo');
  });
});

test('requestTimelineList indexed opt-in keeps completed flights visible without flushing the active CSV', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const timelineGenerator = require(resolveBackendPath('events', 'timeline-generator.js'));
    const logsDir = timelineGenerator.getFlightLogsDir();
    fs.mkdirSync(logsDir, { recursive: true });

    let flushed = false;
    const activeCsvPath = createCanonicalCsvPath(logsDir, '2026-05-25T00-00-00_active');
    writeTimelineListCsv(createCanonicalCsvPath(logsDir, '2026-05-24T00-00-00_completed'), {
      aircraft: 'Completed Flight',
      flightId: 'completed',
      startIso: '2026-05-24T00:00:00.000Z',
    });
    const flightCsvWriter = buildFlightCsvWriter(activeCsvPath, {
      async flush() {
        flushed = true;
        return false;
      },
    });
    const ws = buildWs({ privileged: true });

    await handleClientMessage(
      ws,
      { type: 'requestTimelineList', useHistoryIndex: true, requestId: 43 },
      buildContext(null, { flightCsvWriter })
    );

    assert.equal(flushed, false, 'indexed Recent Flights must not wait on the live recording');
    assert.equal(ws.messages.length, 1);
    assert.equal(ws.messages[0].type, 'timelineList');
    assert.equal(ws.messages[0].requestId, 43);
    assert.equal(ws.messages[0].flights.length, 1);
    assert.equal(ws.messages[0].flights[0].aircraft, 'Completed Flight');
    assert.equal(ws.messages[0].index.used, false);
    assert.equal(ws.messages[0].index.fallback, 'completed_bundle_snapshot');
    assert.equal(ws.messages[0].index.stale, true);
    assert.equal(ws.messages[0].index.staleReason, 'Active flight CSV is not ready yet');
  });
});

test('requestTimelineList uses the runtime-owned flight store when one is provided', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const ws = buildWs({ privileged: true });
    let indexedCalls = 0;
    const flightCsvStore = {
      async listFlightsIndexed() {
        indexedCalls += 1;
        return {
          success: true,
          flights: [{ flightId: 'runtime-store' }],
          storage: { flightCount: 1 },
          index: { used: true, status: { phase: 'complete' } },
        };
      },
    };

    await handleClientMessage(
      ws,
      { type: 'requestTimelineList', useHistoryIndex: true },
      buildContext(null, { flightCsvStore }),
    );

    assert.equal(indexedCalls, 1);
    assert.equal(ws.messages[0].flights[0].flightId, 'runtime-store');
    assert.equal(ws.messages[0].index.used, true);
  });
});

test('requestTimelineList fails closed when active CSV flush fails', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const timelineGenerator = require(resolveBackendPath('events', 'timeline-generator.js'));
    const logsDir = timelineGenerator.getFlightLogsDir();
    fs.mkdirSync(logsDir, { recursive: true });

    let flushed = false;
    const activeCsvPath = createCanonicalCsvPath(logsDir, '2026-05-25T00-00-00_active');
    const flightCsvWriter = buildFlightCsvWriter(activeCsvPath, {
      async flush() {
        flushed = true;
        return false;
      },
    });
    const ws = buildWs({ privileged: true });

    await handleClientMessage(
      ws,
      { type: 'requestTimelineList' },
      buildContext(null, { flightCsvWriter })
    );

    assert.equal(flushed, true);
    assert.equal(ws.messages.length, 1);
    assert.equal(ws.messages[0].type, 'timelineListError');
    assert.equal(ws.messages[0].error, 'Active flight CSV is not ready yet');
  });
});

test('requestTimeline flushes the active CSV before generating a timeline', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const timelineGenerator = require(resolveBackendPath('events', 'timeline-generator.js'));
    const logsDir = timelineGenerator.getFlightLogsDir();
    fs.mkdirSync(logsDir, { recursive: true });
    const activeCsvPath = createCanonicalCsvPath(logsDir, '2026-05-25T00-00-00_active');
    fs.writeFileSync(
      activeCsvPath,
      [
        'record_type,timestamp_utc,ts,lat_deg,lon_deg,ias_kts,vs_fpm,ra_ft,on_ground,phase',
        'SAMPLE,2026-05-25T00:00:00.000Z,1779638400000,47.45,-122.31,140,-500,1000,0,APPROACH',
        'SAMPLE,2026-05-25T00:00:01.000Z,1779638401000,47.46,-122.30,135,-450,900,0,APPROACH',
      ].join('\n') + '\n'
    );

    let flushed = false;
    const flightCsvWriter = buildFlightCsvWriter(activeCsvPath, {
      async flush() {
        flushed = true;
        return true;
      },
    });
    const ws = buildWs({ privileged: true });

    await handleClientMessage(
      ws,
      { type: 'requestTimeline', filePath: activeCsvPath },
      buildContext(null, { flightCsvWriter })
    );

    assert.equal(flushed, true);
    assert.equal(ws.messages.length, 1);
    assert.match(ws.messages[0].type, /^timeline(Error)?$/);
  });
});

test('requestTimeline propagates and echoes the read-only full-analysis preview contract', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const calls: Array<Record<string, any>> = [];
    const flightCsvStore = {
      async generateTimelineFromFile(filePath, options) {
        calls.push({ filePath, options });
        return {
          success: true,
          timeline: {
            filePath: 'C:/Flight Logs/canonical/telemetry.csv',
            analysisRescore: { mode: 'current-preview', scope: 'full-landing-analysis' },
            events: [],
          },
        };
      },
    };
    const ws = buildWs({ privileged: true });

    await handleClientMessage(
      ws,
      {
        type: 'requestTimeline',
        filePath: 'historic.csv',
        scoringMode: 'current-preview',
        requestId: 'landing-preview-1',
      },
      buildContext(null, { flightCsvStore }),
    );

    assert.deepEqual(calls, [{
      filePath: 'historic.csv',
      options: { requestId: 'landing-preview-1', scoringMode: 'current-preview' },
    }]);
    assert.equal(ws.messages.length, 1);
    assert.equal(ws.messages[0].type, 'timeline');
    assert.equal(ws.messages[0].requestId, 'landing-preview-1');
    assert.equal(ws.messages[0].scoringMode, 'current-preview');
    assert.equal(ws.messages[0].timeline.filePath, 'C:/Flight Logs/canonical/telemetry.csv');
    assert.equal(ws.messages[0].timeline.analysisRescore.mode, 'current-preview');
  });
});

test('requestTimeline preview errors echo correlation fields and reject non-exact modes', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    let receivedOptions: Record<string, any> | null = null;
    const flightCsvStore = {
      async generateTimelineForFlightId(_flightId, options) {
        receivedOptions = options;
        return { success: false, error: 'Preview unavailable' };
      },
    };
    const ws = buildWs({ privileged: true });

    await handleClientMessage(
      ws,
      {
        type: 'requestTimeline',
        flightId: 'historic-flight',
        scoringMode: 'CURRENT-PREVIEW',
        requestId: 42,
      },
      buildContext(null, { flightCsvStore }),
    );

    assert.deepEqual(receivedOptions, { requestId: 42, scoringMode: 'recorded' });
    assert.equal(ws.messages.length, 1);
    assert.equal(ws.messages[0].type, 'timelineError');
    assert.equal(ws.messages[0].requestId, 42);
    assert.equal(ws.messages[0].scoringMode, 'recorded');
    assert.equal(ws.messages[0].error, 'Preview unavailable');
  });
});

test('full flight-analysis rescore apply and revert use the guarded flight store contract', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const calls: Array<Record<string, any>> = [];
    const previewFingerprint = 'a'.repeat(64);
    const sourceFingerprint = 'b'.repeat(64);
    const contractFingerprint = 'c'.repeat(64);
    const snapshotFingerprint = 'd'.repeat(64);
    const flightCsvStore = {
      async applyFlightAnalysisRescore(request) {
        calls.push({ action: 'apply', request });
        return { success: true, revision: 1, appliedAt: '2026-08-09T00:00:00.000Z', snapshotFingerprint };
      },
      revertFlightAnalysisRescore(request) {
        calls.push({ action: 'revert', request });
        return { success: true, reverted: true, revision: 1, snapshotFingerprint };
      },
    };
    const ws = buildWs({ privileged: true });

    await handleClientMessage(ws, {
      type: 'applyFlightAnalysisRescore',
      filePath: 'historic.csv',
      flightId: 'historic-flight',
      requestId: 'apply-1',
      baseRevision: 0,
      previewFingerprint,
      sourceFingerprint,
      analysisContractFingerprint: contractFingerprint,
    }, buildContext(null, { flightCsvStore }));
    await handleClientMessage(ws, {
      type: 'revertFlightAnalysisRescore',
      filePath: 'historic.csv',
      flightId: 'historic-flight',
      requestId: 'revert-1',
      expectedRevision: 1,
      expectedSnapshotFingerprint: snapshotFingerprint,
    }, buildContext(null, { flightCsvStore }));

    assert.deepEqual(calls, [
      {
        action: 'apply',
        request: {
          filePath: 'historic.csv',
          flightId: 'historic-flight',
          expectedRevision: 0,
          expectedSourceFingerprint: sourceFingerprint,
          expectedPreviewFingerprint: previewFingerprint,
          expectedAnalysisContractFingerprint: contractFingerprint,
        },
      },
      {
        action: 'revert',
        request: {
          filePath: 'historic.csv',
          flightId: 'historic-flight',
          expectedRevision: 1,
          expectedSnapshotFingerprint: snapshotFingerprint,
        },
      },
    ]);
    assert.deepEqual(ws.messages, [
      {
        type: 'flightAnalysisRescoreResult',
        requestId: 'apply-1',
        action: 'apply',
        success: true,
        revision: 1,
        appliedAt: '2026-08-09T00:00:00.000Z',
        snapshotFingerprint,
      },
      {
        type: 'flightAnalysisRescoreResult',
        requestId: 'revert-1',
        action: 'revert',
        success: true,
        revision: 1,
        snapshotFingerprint,
        reverted: true,
      },
    ]);
  });
});

test('full flight-analysis rescore requires a privileged session and always replies', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    let called = false;
    const ws = buildWs();
    await handleClientMessage(ws, {
      type: 'applyFlightAnalysisRescore',
      filePath: 'private.csv',
      requestId: 'denied-1',
    }, buildContext(null, {
      flightCsvStore: {
        async applyFlightAnalysisRescore() {
          called = true;
          return { success: true };
        },
      },
    }));

    assert.equal(called, false);
    assert.deepEqual(ws.messages, [{
      type: 'flightAnalysisRescoreResult',
      requestId: 'denied-1',
      action: 'apply',
      success: false,
      error: 'Privileged session required for this action.',
    }]);
  });
});

test('requestTimeline refuses to read active CSV if the writer flush fails', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const timelineGenerator = require(resolveBackendPath('events', 'timeline-generator.js'));
    const logsDir = timelineGenerator.getFlightLogsDir();
    fs.mkdirSync(logsDir, { recursive: true });
    const activeCsvPath = createCanonicalCsvPath(logsDir, '2026-05-25T00-00-00_active');
    fs.writeFileSync(
      activeCsvPath,
      [
        'record_type,timestamp_utc,ts,lat_deg,lon_deg,ias_kts,vs_fpm,ra_ft,on_ground,phase',
        'SAMPLE,2026-05-25T00:00:00.000Z,1779638400000,47.45,-122.31,140,-500,1000,0,APPROACH',
      ].join('\n') + '\n'
    );

    const flightCsvWriter = buildFlightCsvWriter(activeCsvPath, {
      async flush() {
        return false;
      },
    });
    const ws = buildWs({ privileged: true });

    await handleClientMessage(
      ws,
      { type: 'requestTimeline', filePath: activeCsvPath },
      buildContext(null, { flightCsvWriter })
    );

    assert.equal(ws.messages.length, 1);
    assert.equal(ws.messages[0].type, 'timelineError');
    assert.equal(ws.messages[0].error, 'Active flight CSV is not ready yet');
  });
});

test('deleteFlightCsv refuses to delete the active recording path', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const timelineGenerator = require(resolveBackendPath('events', 'timeline-generator.js'));
    const logsDir = timelineGenerator.getFlightLogsDir();
    fs.mkdirSync(logsDir, { recursive: true });
    const activeCsvPath = createCanonicalCsvPath(logsDir, '2026-05-25T00-00-00_active');
    fs.writeFileSync(activeCsvPath, 'record_type,timestamp_utc\nSAMPLE,2026-05-25T00:00:00.000Z\n');

    const flightCsvWriter = buildFlightCsvWriter(activeCsvPath);
    const ws = buildWs({ privileged: true });

    const requestedPath = process.platform === 'win32' ? activeCsvPath.toUpperCase() : activeCsvPath;

    await handleClientMessage(
      ws,
      { type: 'deleteFlightCsv', filePath: requestedPath, requestId: 'del-active' },
      buildContext(null, { flightCsvWriter })
    );

    assert.equal(fs.existsSync(activeCsvPath), true);
    assert.equal(ws.messages.length, 1);
    assert.equal(ws.messages[0].type, 'deleteFlightCsvResult');
    assert.equal(ws.messages[0].requestId, 'del-active');
    assert.equal(ws.messages[0].success, false);
    assert.equal(ws.messages[0].error, 'Cannot delete an active or finalizing recording');
  });
});

test('deleteFlightCsv confirms deletion without rebuilding the full timeline list', async () => {
  await withTempAppData(async () => {
    const flightLogsDirPath = resolveBackendPath('utils', 'flight-logs-dir.js');
    const logsDir = require(flightLogsDirPath).resolveFlightLogsDir({ createIfMissing: false });
    (require.cache as any)[flightLogsDirPath] = {
      id: flightLogsDirPath,
      filename: flightLogsDirPath,
      loaded: true,
      exports: {
        resolveFlightLogsDir(options: { createIfMissing?: boolean } = {}) {
          if (options.createIfMissing) fs.mkdirSync(logsDir, { recursive: true });
          return logsDir;
        },
        getFlightLogsStorageInfo() {
          const exists = fs.existsSync(logsDir);
          const files = exists ? fs.readdirSync(logsDir).filter((name) => name.toLowerCase().endsWith('.csv')) : [];
          return {
            dir: logsDir,
            exists,
            fileCount: files.length,
            totalBytes: files.reduce((sum, name) => sum + fs.statSync(path.join(logsDir, name)).size, 0),
          };
        },
      },
    };

    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const timelineGenerator = require(resolveBackendPath('events', 'timeline-generator.js'));
    fs.mkdirSync(logsDir, { recursive: true });
    const csvPath = createCanonicalCsvPath(logsDir, '2026-05-25T00-01-00_delete-me');
    fs.writeFileSync(
      csvPath,
      [
        'record_type,flight_id,flight_start_iso,recording_session_id,timestamp_utc,ts,lat_deg,lon_deg',
        'SAMPLE,delete-flight,2026-05-25T00:00:00.000Z,delete-session,2026-05-25T00:00:00.000Z,1779638400000,47.45,-122.31',
        'SAMPLE,delete-flight,2026-05-25T00:00:00.000Z,delete-session,2026-05-25T00:00:01.000Z,1779638401000,47.46,-122.30',
        'SAMPLE,delete-flight,2026-05-25T00:00:00.000Z,delete-session,2026-05-25T00:00:02.000Z,1779638402000,47.47,-122.29',
        'SAMPLE,delete-flight,2026-05-25T00:00:00.000Z,delete-session,2026-05-25T00:00:03.000Z,1779638403000,47.48,-122.28',
        'SAMPLE,delete-flight,2026-05-25T00:00:00.000Z,delete-session,2026-05-25T00:00:04.000Z,1779638404000,47.49,-122.27',
      ].join('\n') + '\n'
    );
    const csvStat = fs.statSync(csvPath);

    timelineGenerator.listCSVFlights = () => {
      throw new Error('listCSVFlights should not run after a successful delete');
    };

    const broadcasts = [];
    const ws = buildWs({ privileged: true });

    await handleClientMessage(
      ws,
      {
        type: 'deleteFlightCsv',
        filePath: csvPath,
        requestId: 'del-fast',
        mtimeMs: csvStat.mtimeMs,
        sizeBytes: csvStat.size,
      },
      buildContext(null, {
        broadcast(message) {
          broadcasts.push(message);
        },
      })
    );

    assert.equal(fs.existsSync(csvPath), false);
    assert.equal(ws.messages.length, 1);
    assert.equal(ws.messages[0].type, 'deleteFlightCsvResult');
    assert.equal(ws.messages[0].requestId, 'del-fast');
    assert.equal(ws.messages[0].success, true);
    assert.equal(ws.messages[0].storage.fileCount, 0);
    assert.equal(broadcasts.length, 1);
    assert.equal(broadcasts[0].type, 'deleteFlightCsvResult');
    assert.equal(broadcasts[0].success, true);
  });
});

test('deleteFlightCsv refuses when listed file metadata is stale', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const timelineGenerator = require(resolveBackendPath('events', 'timeline-generator.js'));
    const logsDir = timelineGenerator.getFlightLogsDir();
    fs.mkdirSync(logsDir, { recursive: true });
    const csvPath = createCanonicalCsvPath(logsDir, '2026-05-25T00-02-00_changed');
    fs.writeFileSync(csvPath, 'record_type,timestamp_utc\n');
    const listedStat = fs.statSync(csvPath);
    fs.writeFileSync(csvPath, 'record_type,timestamp_utc\nSAMPLE,2026-05-25T00:00:00.000Z\n');

    const ws = buildWs({ privileged: true });

    await handleClientMessage(
      ws,
      {
        type: 'deleteFlightCsv',
        filePath: csvPath,
        requestId: 'del-stale',
        mtimeMs: listedStat.mtimeMs,
        sizeBytes: listedStat.size,
      },
      buildContext(null)
    );

    assert.equal(fs.existsSync(csvPath), true);
    assert.equal(ws.messages.length, 1);
    assert.equal(ws.messages[0].type, 'deleteFlightCsvResult');
    assert.equal(ws.messages[0].requestId, 'del-stale');
    assert.equal(ws.messages[0].success, false);
    assert.equal(ws.messages[0].error, 'Flight log changed on disk. Refresh the list and try again.');
  });
});

test('invalid and denied requests need no runtime services beyond the denial logger', async () => {
  await withTempAppData(async () => {
    const storeModule = require(resolveBackendPath('flight-recording', 'flight-csv-store.js'));
    const originalCreate = storeModule.createFlightCsvStore;
    let storeCreations = 0;
    storeModule.createFlightCsvStore = () => {
      storeCreations += 1;
      throw new Error('Denied requests must not create runtime services');
    };
    try {
      const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
      const ws = buildWs();
      for (const message of [null, undefined, {}, { type: '' }]) {
        await handleClientMessage(ws, message, {});
      }
      assert.deepEqual(ws.messages, []);

      const logs = [];
      await handleClientMessage(ws, {
        type: 'executeAircraftControl', requestId: 'minimal-denied',
        control: 'gear', operation: 'down',
      }, { Debug: { log: (...args) => logs.push(args) } });
      assert.equal(ws.messages.length, 1);
      assert.equal(ws.messages[0].type, 'aircraftControlResult');
      assert.equal(ws.messages[0].requestId, 'minimal-denied');
      assert.equal(ws.messages[0].ok, false);
      assert.equal(ws.messages[0].code, 'auth_required');
      assert.equal(logs.length, 1);
      assert.equal(storeCreations, 0);
    } finally {
      storeModule.createFlightCsvStore = originalCreate;
    }
  });
});

test('privileged websocket actions are denied without the session token', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    let called = false;
    const provider = {
      async executeAircraftControlAction() {
        called = true;
        return { ok: true };
      },
    };
    const ws = buildWs();

    await handleClientMessage(
      ws,
      {
        type: 'executeAircraftControl',
        requestId: 'auth-1',
        control: 'autopilot',
        target: 'heading',
        operation: 'set',
        value: 240,
      },
      buildContext(provider)
    );

    assert.equal(called, false);
    assert.equal(ws.messages.length, 1);
    assert.equal(ws.messages[0].type, 'aircraftControlResult');
    assert.equal(ws.messages[0].requestId, 'auth-1');
    assert.equal(ws.messages[0].ok, false);
    assert.equal(ws.messages[0].code, 'auth_required');
    assert.match(ws.messages[0].error, /desktop app or a paired phone or tablet/);
  });
});

test('trusted-LAN aircraft-control scope permits controls but not other privileged actions', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const profileLoader = require(resolveBackendPath('aircraft', 'profiles', 'aircraft-profile-loader.js'));
    setActiveBroadGenericControlProfile(profileLoader);

    let called = false;
    const provider = {
      async executeAircraftControlAction() {
        called = true;
        return { ok: true };
      },
    };
    const ws = buildWs({ aircraftControl: true });

    await handleClientMessage(
      ws,
      {
        type: 'executeAircraftControl',
        requestId: 'lan-control-1',
        ...buildProfileToken(profileLoader),
        control: 'gear',
        operation: 'down',
      },
      buildContext(provider, { lastSimState: buildStableSimState() })
    );

    assert.equal(called, true);
    assert.equal(ws.messages[0].type, 'aircraftControlResult');
    assert.equal(ws.messages[0].ok, true);

    await handleClientMessage(
      ws,
      { type: 'saveAppSettings', settings: { network: { remoteAccess: true } } },
      buildContext(provider)
    );

    assert.equal(ws.messages[1].type, 'appSettingsSaved');
    assert.equal(ws.messages[1].ok, false);
    assert.match(ws.messages[1].error, /Privileged session required/);
  });
});

test('Trusted-LAN client-message authorization is deny-by-default across all three tiers', () => {
  const { PRESET_STUDIO_ENABLED } = require(resolveBackendPath('..', 'shared', 'app-settings-shared.js'));
  const {
    AIRCRAFT_CONTROL_MESSAGE_TYPES,
    PRIVILEGED_CLIENT_MESSAGE_TYPES,
    TRUSTED_LAN_SAFE_READ_MESSAGE_TYPES,
    isClientMessageAuthorized,
  } = require(resolveBackendPath('core', 'messages', 'client-message-authorization.js'));

  assert.deepEqual([...TRUSTED_LAN_SAFE_READ_MESSAGE_TYPES], [
    'requestState',
    'requestCduState',
    'requestAppSettings',
    'requestAirportLookup',
    'requestDestinationTarget',
    'requestOriginTarget',
  ]);

  const unpaired = buildWs();
  const aircraftControl = buildWs({ aircraftControl: true });
  const privileged = buildWs({ privileged: true });

  for (const messageType of TRUSTED_LAN_SAFE_READ_MESSAGE_TYPES) {
    assert.equal(isClientMessageAuthorized(unpaired, messageType), true, `${messageType}: unpaired`);
    assert.equal(isClientMessageAuthorized(aircraftControl, messageType), true, `${messageType}: paired`);
    assert.equal(isClientMessageAuthorized(privileged, messageType), true, `${messageType}: privileged`);
  }

  const protectedTypes = [
    'saveAppSettings',
    'saveAircraftPanels',
    'requestPanelStudio',
    'savePanelStudio',
    'requestPresetStudio',
    'savePresetStudio',
    'fuelUnit',
    'flightPlan',
    // Desktop voice status relay: only the privileged desktop session runs
    // voice control, so only it may publish the status in-sim views show.
    'voiceStatus',
    'startRecording',
    'endFlightManual',
    'requestTimeline',
    'applyFlightAnalysisRescore',
    'revertFlightAnalysisRescore',
    'requestTimelineList',
    'deleteFlightCsv',
    'setDestinationTarget',
    'clearDestinationTarget',
    'setOriginTarget',
    'clearOriginTarget',
    'listProfiles',
    'requestLogbook',
    'requestHistoryIndexStatus',
    'checkHistoryIndex',
    'rebuildHistoryIndex',
    'requestDevicePairingRequests',
    'approveDevicePairingRequest',
    'futureCommandNotYetClassified',
  ];
  assert.deepEqual(
    [...AIRCRAFT_CONTROL_MESSAGE_TYPES],
    ['pushback', 'sendCduKey', 'executeAircraftCommand', 'executeAircraftControl', 'requestAircraftPanels'],
  );
  assert.deepEqual(
    [...PRIVILEGED_CLIENT_MESSAGE_TYPES],
    protectedTypes.filter((messageType) => messageType !== 'futureCommandNotYetClassified'),
  );
  for (const messageType of protectedTypes) {
    assert.equal(isClientMessageAuthorized(unpaired, messageType), false, `${messageType}: unpaired`);
    assert.equal(isClientMessageAuthorized(aircraftControl, messageType), false, `${messageType}: paired`);
    const presetStudio = messageType === 'requestPresetStudio' || messageType === 'savePresetStudio';
    assert.equal(
      isClientMessageAuthorized(privileged, messageType),
      presetStudio ? PRESET_STUDIO_ENABLED : messageType !== 'futureCommandNotYetClassified',
      `${messageType}: privileged`,
    );
  }

  assert.equal(isClientMessageAuthorized(unpaired, 'requestAircraftPanels'), false);
  assert.equal(isClientMessageAuthorized({ __ffToolbarPresetClient: true }, 'requestAircraftPanels'), false);
  assert.equal(isClientMessageAuthorized(aircraftControl, 'requestAircraftPanels'), true);
  assert.equal(isClientMessageAuthorized(privileged, 'requestAircraftPanels'), true);
  assert.equal(isClientMessageAuthorized(unpaired, 'executeAircraftControl'), false);
  assert.equal(isClientMessageAuthorized(aircraftControl, 'executeAircraftControl'), true);
  assert.equal(isClientMessageAuthorized(privileged, 'executeAircraftControl'), true);
  assert.equal(isClientMessageAuthorized(unpaired, 'executeAircraftCommand'), false);
  assert.equal(isClientMessageAuthorized(aircraftControl, 'executeAircraftCommand'), true);
  assert.equal(isClientMessageAuthorized(privileged, 'executeAircraftCommand'), true);
  for (const retiredType of [
    'importProfile', 'copyProfileToLocal', 'deleteUserProfile', 'testShake',
    'exportProfile', 'stopRecording', 'getRecordingState', 'getFlightStatus',
  ]) {
    assert.equal(isClientMessageAuthorized(unpaired, retiredType), false, `${retiredType}: retired`);
    assert.equal(isClientMessageAuthorized(privileged, retiredType), false, `${retiredType}: retired`);
  }
  assert.equal(isClientMessageAuthorized(privileged, null), false);
});

test('privileged profile inspection lists real profiles without changing the active aircraft', async () => {
  await withTempAppData(async () => {
    const profileLoader = require(resolveBackendPath('aircraft', 'profiles', 'aircraft-profile-loader.js'));
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const active = profileLoader.setActiveProfile('bundled/msfs/fbw-a32nx');
    assert.ok(active);
    const revision = profileLoader.getActiveProfileRevision();
    const ws = buildWs({ privileged: true });
    const context = buildContext(null, {
      flightCsvStore: {},
      broadcast() { assert.fail('Read-only profile inspection must not broadcast a profile change'); },
    });

    await handleClientMessage(ws, { type: 'listProfiles' }, context);
    assert.equal(ws.messages.length, 1);
    assert.equal(ws.messages[0].type, 'profileList');
    assert.ok(Array.isArray(ws.messages[0].profiles));
    const listed = ws.messages[0].profiles.find(profile => profile.qualifiedId === 'bundled/msfs/pmdg-737-700');
    assert.ok(listed);
    assert.equal(listed.id, 'pmdg-737-700');
    assert.equal(listed.name, 'PMDG Boeing 737-700');
    assert.equal(listed.namespace, 'bundled');
    assert.equal(listed.simulator, 'msfs');
    assert.equal(profileLoader.getActiveProfile(), active);
    assert.equal(profileLoader.getActiveProfileRevision(), revision);
  });
});

test('unpaired and aircraft-control clients cannot read private data or mutate relayed state', async () => {
  await withTempAppData(async () => {
    const profileLoader: any = require(resolveBackendPath('aircraft', 'profiles', 'aircraft-profile-loader.js'));
    const originalListProfiles = profileLoader.listProfiles;
    let profileReadCalls = 0;
    profileLoader.listProfiles = () => {
      profileReadCalls += 1;
      return [{ id: 'should-not-be-read' }];
    };

    try {
      const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));

      for (const ws of [buildWs(), buildWs({ aircraftControl: true })]) {
        let historyReadCalls = 0;
        const broadcasts = [];
        const context = buildContext(null, {
          broadcast(message) {
            broadcasts.push(message);
          },
          flightCsvStore: {
            async getLogbook() {
              historyReadCalls += 1;
              return { success: true, entries: [{ flightId: 'private' }], stats: {} };
            },
            getHistoryIndexStatus() {
              historyReadCalls += 1;
              return { phase: 'ready' };
            },
          },
        });

        for (const message of [
          { type: 'requestLogbook' },
          { type: 'requestHistoryIndexStatus' },
          { type: 'listProfiles' },
          { type: 'fuelUnit', unit: 'kg' },
          { type: 'flightPlan', username: 'private-user', origin: 'YSSY', destination: 'YMML' },
        ]) {
          await handleClientMessage(ws, message, context);
        }

        assert.equal(historyReadCalls, 0);
        assert.deepEqual(broadcasts, []);
        assert.equal(ws.messages.some((message) => message.type === 'logbook'), false);
        assert.equal(ws.messages.some((message) => message.type === 'profileList'), false);
        assert.equal(
          ws.messages.some((message) => ['fuelUnit', 'flightPlan'].includes(message.type)),
          false,
        );
      }

      assert.equal(profileReadCalls, 0);
    } finally {
      profileLoader.listProfiles = originalListProfiles;
    }
  });
});

test('simbridge dispatches client messages only after the shared authorization gate', () => {
  const source = fs.readFileSync(path.join(ROOT, 'backend', 'core', 'simbridge-core.ts'), 'utf8');
  const dispatchStart = source.indexOf('onClientMessage: async (ws, msg) => {');
  const authorizationGate = source.indexOf(
    'if (!isClientMessageAuthorized(ws, msg?.type)) {',
    dispatchStart,
  );

  assert.ok(dispatchStart >= 0);
  assert.ok(authorizationGate > dispatchStart);
  assert.ok(source.indexOf('await handleClientMessageImpl(ws, msg, context);', dispatchStart) > authorizationGate);
});

test('requestLogbook flushes active CSV and bypasses cached active file data', async () => {
  await withTempAppData(async () => {
    const flightLogsDirPath = resolveBackendPath('utils', 'flight-logs-dir.js');
    const logsDir = require(flightLogsDirPath).resolveFlightLogsDir({ createIfMissing: false });
    (require.cache as any)[flightLogsDirPath] = {
      id: flightLogsDirPath,
      filename: flightLogsDirPath,
      loaded: true,
      exports: {
        resolveFlightLogsDir(options: { createIfMissing?: boolean } = {}) {
          if (options.createIfMissing) fs.mkdirSync(logsDir, { recursive: true });
          return logsDir;
        },
        getFlightLogsStorageInfo() {
          const exists = fs.existsSync(logsDir);
          const files = exists ? fs.readdirSync(logsDir).filter((name) => name.toLowerCase().endsWith('.csv')) : [];
          return {
            dir: logsDir,
            exists,
            fileCount: files.length,
            totalBytes: files.reduce((sum, name) => sum + fs.statSync(path.join(logsDir, name)).size, 0),
          };
        },
      },
    };

    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const { getLandingsFromCSVs } = require(resolveBackendPath('landing', 'flight-logbook.js'));
    fs.mkdirSync(logsDir, { recursive: true });
    const activeCsvPath = createCanonicalCsvPath(logsDir, '2026-05-25T00-00-00_active');
    const header = 'record_type,timestamp_utc,ts,vs_fpm,ias_kts,g_force,icao,runway,aircraft';
    fs.writeFileSync(
      activeCsvPath,
      [
        header,
        'SAMPLE,2026-05-25T00:00:00.000Z,1779638400000,-500,140,1.2,YSSY,34L,Cache Test',
      ].join('\n') + '\n'
    );
    const fixedMtime = new Date('2026-05-25T00:00:10.000Z');
    fs.utimesSync(activeCsvPath, fixedMtime, fixedMtime);

    const cachedEntries = await getLandingsFromCSVs();
    assert.equal(cachedEntries.length, 0);

    fs.writeFileSync(
      activeCsvPath,
      [
        header,
        'SAMPLE,2026-05-25T00:00:00.000Z,1779638400000,-500,140,1.2,YSSY,34L,Cache Test',
        'LANDING,2026-05-25T00:01:00.000Z,1779638460000,-420,132,1.35,YSSY,34L,Cache Test',
      ].join('\n') + '\n'
    );
    fs.utimesSync(activeCsvPath, fixedMtime, fixedMtime);

    let flushed = false;
    const flightCsvWriter = buildFlightCsvWriter(activeCsvPath, {
      async flush() {
        flushed = true;
        return true;
      },
    });
    const ws = buildWs({ privileged: true });
    const context = buildContext(null, { flightCsvWriter });

    await handleClientMessage(
      ws,
      { type: 'requestLogbook' },
      context
    );

    assert.equal(ws.messages[0].index.status.busy, true);
    await waitForHandlerHistoryIndex(handleClientMessage, context);
    ws.messages.length = 0;
    await handleClientMessage(
      ws,
      { type: 'requestLogbook' },
      context
    );

    assert.equal(flushed, true);
    assert.equal(ws.messages.length, 1);
    assert.equal(ws.messages[0].type, 'logbook');
    assert.equal(ws.messages[0].entries.length, 1);
    assert.equal(ws.messages[0].entries[0].icao, 'YSSY');
    assert.equal(ws.messages[0].stats.total, 1);
  });
});

test('CDU handler keeps screen reads separate from paired, live, serialized key writes', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    let calls = 0;
    const provider = { async requestCdu(message, canWrite) {
      if (message.type === 'sendCduKey') assert.equal(canWrite(), true);
      calls++; return { screen: null };
    } };
    const context = buildContext(provider, { getSimState: () => ({ simconnectConnected: true, inMenu: false }) });
    const readOnly = buildWs();
    await handleClientMessage(readOnly, { type: 'requestCduState', requestId: 'read' }, context);
    assert.equal(readOnly.messages[0].ok, true);
    await handleClientMessage(readOnly, { type: 'sendCduKey', requestId: 'denied' }, context);
    assert.equal(readOnly.messages[1].type, 'cduState');
    assert.equal(readOnly.messages[1].ok, false); assert.equal(calls, 1);
    const paired = buildWs({ aircraftControl: true });
    await handleClientMessage(paired, { type: 'sendCduKey', requestId: 'key' }, context);
    assert.equal(paired.messages[0].ok, true); assert.equal(calls, 2);
    await handleClientMessage(paired, { type: 'sendCduKey', requestId: 'menu' },
      { ...context, getSimState: () => ({ simconnectConnected: true, inMenu: true }) });
    assert.equal(paired.messages[1].ok, false); assert.equal(calls, 2);
  });
});

export {};


test('toolbar preset capability rejects ordinary controls and preserves guarded preset execution', async () => {
  await withTempAppData(async () => {
    const { handleClientMessage } = require(resolveBackendPath('core', 'messages', 'client-message-handler.js'));
    const profileLoader = require(resolveBackendPath('aircraft', 'profiles', 'aircraft-profile-loader.js'));
    setActiveBroadGenericControlProfile(profileLoader);
    const calls = [];
    const provider = { aircraftControlCapabilities: { actionTypes: ['key-event'] },
      async executeAircraftControlAction(action) { calls.push(action); return { ok: true }; } };
    const ws = { ...buildWs(), __ffToolbarPresetClient: true, readyState: 1 };
    const context = buildContext(provider, { lastSimState: buildStableSimState() });
    await handleClientMessage(ws, { type: 'executeAircraftCommand', ...buildProfileToken(profileLoader),
      commandId: 'surfaces.gear.set', input: { value: 'down' } }, context);
    assert.equal(ws.messages.at(-1).code, 'preset_required');
    assert.equal(calls.length, 0);
    await handleClientMessage(ws, { type: 'executeAircraftControl', ...buildProfileToken(profileLoader), control: 'gear', value: 'down' }, context);
    assert.equal(ws.messages.at(-1).code, 'auth_required');
    assert.equal(calls.length, 0);
    profileLoader.setActiveProfile('bundled/msfs/generic');
    const preset = { type: 'executeAircraftCommand', ...buildProfileToken(profileLoader), commandId: 'configuration.lights.takeoff', input: {} };
    await handleClientMessage(ws, { ...preset, profileRevision: -1 }, context);
    assert.equal(ws.messages.at(-1).ok, false);
    assert.equal(calls.length, 0);
    await handleClientMessage(ws, preset, context);
    assert.equal(ws.messages.at(-1).ok, true);
    assert.ok(calls.length > 1);
    calls.length = 0; ws.readyState = 3;
    await handleClientMessage(ws, preset, context);
    assert.equal(ws.messages.at(-1).code, 'auth_required');
    assert.equal(calls.length, 0, 'a closed toolbar cannot execute queued commands');
  });
});
