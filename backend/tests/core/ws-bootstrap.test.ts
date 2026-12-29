const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const WebSocket = require('ws');

const {
  createWsServer,
  isSubscribedMessage,
  isPrivateOrLoopbackRemoteAddress,
} = require('../../core/connections/ws-bootstrap') as typeof import('../../core/connections/ws-bootstrap');
const { createDevicePairingManager } = require('../../core/connections/device-pairing') as typeof import('../../core/connections/device-pairing');
const { createBroadcast, MAX_WS_BUFFERED_BYTES } = require('../../core/connections/ws-broadcaster') as typeof import('../../core/connections/ws-broadcaster');
const {
  UNPAIRED_PASSTHROUGH_SERVER_MESSAGE_TYPES,
  UNPAIRED_PROJECTED_SERVER_MESSAGE_TYPES,
  UNPAIRED_SUPPRESSED_SERVER_MESSAGE_TYPES,
  projectSerializedServerMessageForClient,
  projectServerMessageForClient,
} = require('../../core/messages/server-message-projection') as typeof import('../../core/messages/server-message-projection');
const { MSG } = require('../../core/messages/message-types');

async function closeServer(wss: {
  close: (cb?: (error?: Error) => void) => void;
}) {
  await new Promise<void>((resolve, reject) => {
    wss.close((error?: Error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}

test('direct replies close a stalled client without affecting healthy clients', { timeout: 5000 }, async (t) => {
  const connected: any[] = [];
  const wss = createWsServer({
    wsPort: 0,
    wsAuthToken: 'buffer-test-token',
    Debug: { log() {} },
    onClientConnected(socket) { connected.push(socket); },
    onClientMessage(socket) { socket.send?.(JSON.stringify({ type: MSG.SIM_STATE, connected: true })); },
  }) as any;
  t.after(async () => {
    for (const socket of wss.clients) socket.terminate();
    await closeServer(wss);
  });
  await once(wss, 'listening');
  const url = `ws://127.0.0.1:${wss.address().port}/?token=buffer-test-token`;
  const healthy = new WebSocket(url);
  await once(healthy, 'open');
  const slow = new WebSocket(url);
  await once(slow, 'open');
  const slowServer = connected[1];
  // Deterministically model a paused receiver's transport queue without
  // filling the operating system's TCP buffers or allocating a huge payload.
  Object.defineProperty(slowServer, 'bufferedAmount', { get: () => MAX_WS_BUFFERED_BYTES });
  const closed = once(slow, 'close');
  slowServer.send(JSON.stringify({ type: MSG.SIM_STATE, connected: true }));
  assert.notEqual(slowServer.readyState, WebSocket.OPEN, 'direct replies must enforce backpressure too');
  await closed;
  slowServer.send(JSON.stringify({ type: MSG.SIM_STATE, connected: false }));
  const reply = once(healthy, 'message');
  healthy.send(JSON.stringify({ type: 'requestState' }));
  assert.equal(JSON.parse((await reply)[0].toString()).connected, true);
  assert.equal(healthy.readyState, WebSocket.OPEN);
});

test('a healthy client can still receive a single large history reply', { timeout: 5000 }, async (t) => {
  let serverSocket: any;
  const wss = createWsServer({
    wsPort: 0, wsAuthToken: 'history-test-token',
    Debug: { log() {} },
    onClientConnected(socket) { serverSocket = socket; },
    onClientMessage() {},
  }) as any;
  t.after(async () => {
    for (const socket of wss.clients) socket.terminate();
    await closeServer(wss);
  });
  await once(wss, 'listening');
  const client = new WebSocket(`ws://127.0.0.1:${wss.address().port}/?token=history-test-token`);
  await once(client, 'open');
  const history = JSON.stringify({ type: MSG.LOGBOOK, entries: [{ note: 'x'.repeat(MAX_WS_BUFFERED_BYTES + 1) }] });
  const received = once(client, 'message');
  serverSocket.send(history);
  assert.equal((await received)[0].toString(), history);
  assert.equal(client.readyState, WebSocket.OPEN);
});

for (const invalidFrame of [
  { name: 'oversized payload', payload: Buffer.alloc(512 * 1024 + 1, 120), closeCode: 1009, errorCode: 'WS_ERR_UNSUPPORTED_MESSAGE_LENGTH' },
  { name: 'invalid UTF-8', payload: Buffer.from([0xff]), closeCode: 1007, errorCode: 'WS_ERR_INVALID_UTF8' },
]) {
  test(`read-only client ${invalidFrame.name} closes only that connection`, { timeout: 5000 }, async (t) => {
    const pairing = createDevicePairingManager();
    const errors: unknown[] = [];
    let resolveHandled: (() => void) | undefined;
    const handled = new Promise<void>((resolve) => { resolveHandled = resolve; });
    const wss = createWsServer({
      wsPort: 0, devicePairing: pairing,
      Debug: { log(_scope, message, metadata) {
        if (message === 'WebSocket client error') errors.push(metadata);
      } },
      onClientConnected(socket) { assert.equal(socket.__ffPrivilegedClient, false); },
      onClientMessage(_socket, message) {
        assert.equal(message.type, 'requestState');
        resolveHandled?.();
      },
    }) as {
      on: (eventName: string, handler: (...args: unknown[]) => void) => void;
      address: () => { port: number };
      clients: Set<{ terminate: () => void }>;
      close: (cb?: (error?: Error) => void) => void;
    };
    t.after(async () => {
      for (const socket of wss.clients) socket.terminate();
      await closeServer(wss);
    });
    await once(wss, 'listening');
    const url = `ws://127.0.0.1:${wss.address().port}`;
    const options = { origin: 'http://127.0.0.1:8100', headers: { Cookie: approveBrowser(pairing, false) } };
    const healthy = new WebSocket(url, options);
    await once(healthy, 'open');
    const offender = new WebSocket(url, options);
    await once(offender, 'open');
    const closed = once(offender, 'close');
    offender.send(invalidFrame.payload, { binary: false });
    assert.equal((await closed)[0], invalidFrame.closeCode);
    assert.deepEqual(errors, [{ code: invalidFrame.errorCode }]);
    healthy.send(JSON.stringify({ type: 'requestState' }));
    await handled;
    assert.equal(healthy.readyState, WebSocket.OPEN);
    const next = new WebSocket(url, options);
    await once(next, 'open');
    assert.equal(next.readyState, WebSocket.OPEN, 'the server still accepts new clients');
  });
}

test('aircraft-control pairing accepts only private or loopback peer addresses', () => {
  for (const address of ['127.0.0.1', '::1', '::ffff:127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.50.4', 'fd12::4']) {
    assert.equal(isPrivateOrLoopbackRemoteAddress(address), true, `${address} should be accepted`);
  }
  for (const address of ['', '8.8.8.8', '172.15.1.1', '172.32.1.1', '192.0.2.4', '2001:4860:4860::8888', 'fc00.attacker.example']) {
    assert.equal(isPrivateOrLoopbackRemoteAddress(address), false, `${address || '(empty)'} should be rejected`);
  }
});

test('toolbar history projection bounds nested data and removes paths and arbitrary fields', () => {
  const message = { type: 'toolbarFlightHistory', aircraft: { profileKey: 'bundled/msfs/pmdg-737', title: '737', configPath: 'C:\\private\\aircraft.cfg' },
    flightId: '2026-09-21T01:00:00Z', sessionToken: 'secret',
    landing: { final: true, grade: 'HARD', vs: -650, icao: 'YSSY', runwayExcursion: true,
      approachType: 'C:\\private\\source', approachProfile: Array(10000).fill({ secret: 'private' }),
      ultimateStability: { score: 45, verdict: 'unstable', secret: 'private' }, touchdownDistance: { bounceCount: 2, shortLanding: true } },
    cautions: Array.from({ length: 50 }, (_, i) => ({ label: i === 0 ? 'C:\\private\\file' : 'x'.repeat(5000), severity: 'critical', at: 1234, secret: 'private' })) };
  const projected = projectServerMessageForClient({}, message)!;
  assert.deepEqual(projected.aircraft, { profileKey: 'bundled/msfs/pmdg-737', title: '737' });
  assert.equal(projected.flightId, message.flightId);
  assert.equal(projected.landing.ultimateStability.score, 45);
  assert.equal(projected.landing.touchdownDistance.shortLanding, true);
  assert.equal(projected.cautions.length, 6);
  assert.ok(projected.cautions.every(caution => !caution.label || caution.label.length <= 160));
  const serialized = JSON.stringify(projected);
  for (const field of ['private', 'approachProfile', 'sessionToken', 'secret', 'configPath']) assert.ok(!serialized.includes(field), field);
  assert.ok(serialized.length < 3000);
  assert.deepEqual(projectServerMessageForClient({}, { type: 'toolbarFlightHistory', landing: [], takeoff: 'invalid', cautions: 'invalid' }), {
    type: 'toolbarFlightHistory', aircraft: null, flightId: '', landing: null, takeoff: null, cautions: [],
  });
  const takeoffProjected = projectServerMessageForClient({}, {
    type: 'toolbarFlightHistory',
    takeoff: { final: true, grade: 'Late Liftoff', score: 55, zone: 'C:\\private\\zone', icao: 'YSSY', runway: '34L',
      runwayUse: { remainingFt: 300, runwayLengthFt: 6000, beyondRunwayEnd: false, secret: 'private' },
      roll: { durationS: 30, durationBasis: 'capture' }, screenHeight: { timeBasis: 'simulator' },
      rotation: { timeBasis: 'C:\\private\\clock' },
      analysis: Array(10000).fill({ secret: 'private' }), flags: [{ label: 'C:\\private\\flag' },
        { code: 'runway_excursion', label: 'Runway excursion', severity: 'critical', secret: 'private' }] },
  })!;
  assert.equal(takeoffProjected.takeoff.grade, 'Late Liftoff');
  assert.equal(takeoffProjected.takeoff.runwayUse.remainingFt, 300);
  assert.equal(takeoffProjected.takeoff.roll.durationBasis, 'capture');
  assert.equal(takeoffProjected.takeoff.screenHeight.timeBasis, 'simulator');
  assert.equal(takeoffProjected.takeoff.rotation.timeBasis, null);
  const takeoffSerialized = JSON.stringify(takeoffProjected);
  for (const field of ['private', 'analysis', 'secret']) assert.ok(!takeoffSerialized.includes(field), field);
  assert.deepEqual(takeoffProjected.takeoff.flags[1], { code: 'runway_excursion', label: 'Runway excursion', severity: 'critical' });
  assert.ok(takeoffSerialized.length < 1500);
  const uncertain = projectServerMessageForClient({}, { type: 'toolbarFlightHistory', takeoff: {
    final: true, grade: 'Unknown', score: null, zone: 'Liftoff position uncertain at runway end',
    runwayUse: { remainingFt: null, beyondRunwayEnd: false, verified: true },
    flags: [{ code: 'liftoff_position_uncertain', label: 'Liftoff position uncertain at the runway end', severity: 'caution' }],
  } })!;
  assert.equal(uncertain.takeoff.score, null);
  assert.equal(uncertain.takeoff.runwayUse.remainingFt, null);
  assert.equal(uncertain.takeoff.runwayUse.beyondRunwayEnd, false);
  assert.equal(uncertain.takeoff.flags[0].code, 'liftoff_position_uncertain');
  const bounded = projectServerMessageForClient({}, { type: 'toolbarFlightHistory', takeoff: {
    final: true, flags: Array.from({ length: 100 }, () => ({ label: 'x'.repeat(5000), severity: 'warning' })),
  } })!;
  assert.equal(bounded.takeoff.flags.length, 16);
  assert.ok(bounded.takeoff.flags.every((flag: any) => flag.label.length <= 160));
});

test('toolbar history preserves only explicit supported takeoff height sources', () => {
  for (const heightSource of ['radio', 'plane', 'baro', undefined, null, 'estimated', { source: 'radio' }]) {
    const projected = projectServerMessageForClient({}, { type: 'toolbarFlightHistory', takeoff: {
      final: true, screenHeight: { heightFt: 35, reached: true, heightSource },
    } })!;
    assert.equal(projected.takeoff.screenHeight.heightSource,
      heightSource === 'radio' || heightSource === 'plane' || heightSource === 'baro' ? heightSource : null);
    assert.equal(projected.takeoff.screenHeight.heightFt, 35);
    assert.equal(projected.takeoff.screenHeight.reached, true);
  }
});

test('every server message type has one explicit unpaired-client policy', () => {
  const groups = [
    UNPAIRED_PASSTHROUGH_SERVER_MESSAGE_TYPES,
    UNPAIRED_PROJECTED_SERVER_MESSAGE_TYPES,
    UNPAIRED_SUPPRESSED_SERVER_MESSAGE_TYPES,
  ];
  const classified = groups.flat();
  assert.equal(
    new Set(classified).size,
    classified.length,
    'server message classifications must not overlap',
  );
  assert.deepEqual(
    [...new Set(classified)].sort(),
    [...new Set(Object.values(MSG) as string[])].sort(),
    'new MSG values must fail this test until their unpaired-client policy is reviewed',
  );
});

test('manual toolbar taxi replies retain bounded geometry without granting automatic control', () => {
  const message = { type: 'toolbarTaxiState', requestId: 'taxi-read-1', ok: true, canGuide: true,
    canStart: true, active: true, commanded: { throttle: 1 }, sceneKey: 2,
    currentProfileKey: 'bundled/msfs/generic', currentProfileRevision: 4,
    preview: { points: Array.from({ length: 150 }, (_, x) => ({ x, z: 1 })) },
    pushbackPreview: { id: 'preview-1', icao: 'TEST', runway: '09', phase: 'preview', valid: true,
      headingDeg: 90, lengthM: 60, points: [{ x: 0, z: 0 }, { x: -15, z: -60 }] },
    scene: { key: 2, links: Array.from({ length: 400 }, (_, x) => ({ a: { x, z: 1 }, b: { x: x + 1, z: 1 }, widthM: 20 })) },
    filePath: 'C:\\private\\taxi.log' };
  assert.equal(projectServerMessageForClient({}, message), null);
  const projected = projectServerMessageForClient({ __ffToolbarPresetClient: true }, message);
  assert.deepEqual(projected?.preview, message.preview); assert.deepEqual(projected?.scene, message.scene);
  assert.deepEqual(projected?.pushbackPreview, message.pushbackPreview);
  assert.equal(projected?.canGuide, true); assert.equal(projected?.currentProfileRevision, 4);
  for (const key of ['canStart', 'active', 'commanded', 'filePath']) assert.equal(key in projected!, false);
  const { isClientMessageAuthorized } = require('../../core/messages/client-message-authorization');
  assert.equal(isClientMessageAuthorized({ __ffToolbarPresetClient: true }, 'requestTaxiGuidance'), true);
  assert.equal(isClientMessageAuthorized({ __ffToolbarPresetClient: true }, 'autotaxi'), false);
});

test('pushback allows scoped toolbar controls and projects only public state', () => {
  const message = { type: 'pushbackState', ok: true, requestId: 'push-1', active: true, status: 'pushing',
    currentProfileKey: 'test', currentProfileRevision: 4, runway: '09', remainingM: 42, filePath: 'private', internal: {} };
  for (const client of [{}]) {
    assert.equal(projectServerMessageForClient(client, message), null);
    assert.match(projectServerMessageForClient(client, { ...message, ok: false, error: 'private' })?.error, /desktop app or a paired phone/);
  }
  for (const client of [{ __ffAircraftControlClient: true }, { __ffToolbarPresetClient: true }]) {
    const projected = projectServerMessageForClient(client, message);
    assert.equal(projected?.remainingM, 42); assert.equal(projected?.currentProfileRevision, 4);
    assert.equal(projected?.filePath, undefined); assert.equal(projected?.internal, undefined);
  }
  const { isClientMessageAuthorized } = require('../../core/messages/client-message-authorization');
  const toolbar = { __ffToolbarPresetClient: true };
  assert.equal(isClientMessageAuthorized(toolbar, 'pushback'), true);
  for (const type of ['autotaxi', 'executeAircraftControl', 'sendCduKey', 'saveAppSettings']) assert.equal(isClientMessageAuthorized(toolbar, type), false);
  assert.equal(isSubscribedMessage(new Set(['pushbackState']), JSON.stringify(message)), true);
});

test('taxi guidance replies reach the desktop and paired phones with full routes, scenes and stand choices', () => {
  const message = { type: 'toolbarTaxiState', requestId: 'taxi-current-1', ok: true,
    canGuide: true, guidanceUnavailableReason: null, currentProfileKey: 'bundled/msfs/fenix-a321', currentProfileRevision: 7,
    preview: { runway: '16', points: Array.from({ length: 150 }, (_, x) => ({ x, z: 10 })), lengthM: 149, holdShort: { x: 180, z: 10 } },
    aircraft: { x: 12.5, z: 10, headingDeg: 271, speedKts: 8 },
    sceneKey: 7,
    scene: { key: 7, origin: { lat: -33.9, lon: 151.2 }, marginM: 300, bounds: { minX: -300, maxX: 480, minZ: -290, maxZ: 310 },
      runways: [{ id: '16', reciprocal: '34', corners: [{ x: 0, z: 0 }, { x: 45, z: 0 }, { x: 45, z: 2500 }, { x: 0, z: 2500 }], ends: [{ x: 22, z: 0 }, { x: 22, z: 2500 }] }],
      links: Array.from({ length: 400 }, (_, i) => ({ a: { x: i, z: 10 }, b: { x: i + 1, z: 10 }, widthM: 23, runway: false })) },
    standOptions: Array.from({ length: 150 }, (_, i) => ({ label: `Gate ${i + 1}`, typeLabel: 'Heavy gate' })),
    filePath: 'C:\\private\\taxi.log' };
  assert.equal(projectServerMessageForClient({}, message), null);
  const projected = projectServerMessageForClient({ __ffAircraftControlClient: true }, message);
  assert.equal(projected?.requestId, 'taxi-current-1');
  assert.equal(projected?.canGuide, true);
  assert.equal(projected?.guidanceUnavailableReason, null);
  assert.equal(projected?.currentProfileKey, message.currentProfileKey);
  assert.equal(projected?.currentProfileRevision, 7);
  // The taxi map needs the whole route, the aircraft marker and the whole scene,
  // beyond the ordinary 100-entry metadata limit.
  assert.deepEqual(projected?.preview, message.preview);
  assert.deepEqual(projected?.aircraft, message.aircraft);
  assert.equal(projected?.sceneKey, 7);
  assert.deepEqual(projected?.scene, message.scene);
  assert.deepEqual(projected?.standOptions, message.standOptions, 'large airports retain stand type descriptions');
  assert.equal(projected?.filePath, undefined);
  const denied = projectServerMessageForClient({}, { ...message, ok: false, error: 'C:\\private\\failure.txt' });
  assert.equal(denied?.ok, false); assert.equal(denied?.preview, undefined);
  assert.match(denied?.error, /desktop app or a paired phone/);
  const failure = projectServerMessageForClient({ __ffAircraftControlClient: true }, { ...message, ok: false, error: 'Failed at C:\\private\\failure.txt' });
  assert.equal(failure?.error, 'Taxi guidance request failed.');
});

test('CDU replies allow read-only viewing without leaking diagnostics or removing display slashes', () => {
  const message = { type: 'cduState', requestId: 'cdu-1', ok: true, side: 'left', sessionId: 'display-session',
    screen: { powered: true, rows: [[{ text: '/', color: 'cyan', filePath: 'C:\\private\\sdk.dll' }]] },
    externalPort: 9999, filePath: 'C:\\private\\sdk.dll' };
  const projected = projectServerMessageForClient({}, message);
  assert.equal(projected?.sessionId, 'display-session');
  assert.equal(projected?.screen.rows[0][0].text, '/');
  assert.equal(projected?.screen.rows[0][0].color, 'cyan');
  assert.equal(projected?.screen.rows[0][0].filePath, undefined);
  assert.equal(projected?.filePath, undefined); assert.equal(projected?.externalPort, undefined);
  assert.equal(projectServerMessageForClient({}, { ...message, externalPort: 8083 })?.externalPort, 8083);
  assert.equal(projectServerMessageForClient({}, { ...message, ok: false, error: 'Failed at C:\\private\\sdk.dll' })?.error, 'CDU request failed.');
});

test('Preset Studio replies remain private across direct and serialized projection, including access loss', () => {
  const reply = { type: 'presetStudio', requestId: 'edit', ok: true, presets: [{ phrases: ['going dark'] }] };
  const encoded = JSON.stringify(reply);
  const desktop = { __ffLoopbackClient: true, __ffPrivilegedClient: true };
  assert.deepEqual(projectServerMessageForClient(desktop, reply), reply);
  assert.equal(projectSerializedServerMessageForClient(desktop, encoded), encoded);
  for (const client of [{}, { __ffAircraftControlClient: true }, { __ffPrivilegedClient: true },
    { ...desktop, __ffPrivilegedClient: false }, { ...desktop, __ffToolbarPresetClient: true }]) {
    assert.equal(projectServerMessageForClient(client, reply), null);
    assert.equal(projectSerializedServerMessageForClient(client, encoded), null);
  }
});

test('paired control sessions get bounded personal preset buttons without voice phrases or recipes until access expires', () => {
  const descriptor = { id: 'user.preset.night', group: 'presets', kind: 'preset',
    label: 'Night cockpit', input: { kind: 'none' }, brightnessFields: ['lighting.captain'] };
  const commands = [{ id: 'configuration.lighting.displays', brightnessFields: ['lighting.captain'] }];
  const controlCapabilities = { aircraftCommands: { commands,
    personalAliases: { 'going dark': { command: descriptor.id } },
    localCommands: [
      { ...descriptor, input: { kind: 'none', value: 55 }, steps: [{ command: 'lights.beacon.set' }],
        speech: { patterns: ['going dark'] }, brightnessFields: ['lighting.captain', 'private.dimmer'] },
      { ...descriptor, label: 'C:\\private\\aircraft.cfg' },
      { ...descriptor, id: 'user.controls.fan' },
      { ...descriptor, input: { kind: 'number' } },
    ],
  } };
  const phone = { __ffAircraftControlClient: true };
  for (const message of [
    { type: 'aircraftProfile', profile: { controlCapabilities }, controlCapabilities },
    { type: 'dataSources', controlCapabilities },
  ]) {
    const encoded = JSON.stringify(message);
    const projected = projectServerMessageForClient(phone, message);
    const shared = { aircraftCommands: { commands, localCommands: [descriptor] } };
    assert.deepEqual(projected?.controlCapabilities, shared);
    if (message.profile) assert.deepEqual(projected?.profile.controlCapabilities, shared);
    assert.deepEqual(JSON.parse(projectSerializedServerMessageForClient(phone, encoded)!), projected);
    phone.__ffAircraftControlClient = false;
    for (const blocked of [phone, {}, { __ffLoopbackClient: true, __ffToolbarPresetClient: true }]) {
      assert.doesNotMatch(projectSerializedServerMessageForClient(blocked, encoded) ?? '', /user\.preset|Night cockpit|going dark/);
    }
    phone.__ffAircraftControlClient = true;
    assert.equal(JSON.stringify(message), encoded, 'the desktop catalogue remains unchanged');
  }
});

test('only the local desktop receives private aircraft paths and voice aliases', () => {
  const profileMessage = {
    type: 'aircraftProfile',
    profile: {
      id: 'fixture',
      name: 'Fixture Aircraft',
      controlCapabilities: {
        aircraftCommands: {
          commands: [{ id: 'lights.beacon.set', label: 'Beacon' }],
          personalAliases: { 'start the beacon': { command: 'lights.beacon.set', value: true } },
          localCommands: [{ id: 'user.preset.night', label: 'Private night lighting', input: { kind: 'none' } }],
        },
      },
      aircraftTitle: 'C:\\Users\\pilot\\AppData\\Local\\Packages\\aircraft.cfg',
      aircraftConfigPath: 'C:\\Users\\pilot\\AppData\\Local\\Packages\\aircraft.cfg',
    },
    previousTitle: '/home/pilot/aircraft.cfg',
    previousDisplayName: 'Previous Aircraft',
    previousAircraftConfigPath: '/home/pilot/aircraft.cfg',
  };

  assert.equal(
    projectServerMessageForClient({ __ffPrivilegedClient: true, __ffLoopbackClient: true }, profileMessage),
    profileMessage,
  );

  const projectedProfile = projectServerMessageForClient({}, profileMessage);
  const remote = projectServerMessageForClient({ __ffPrivilegedClient: true, __ffLoopbackClient: false }, profileMessage);
  assert.deepEqual(remote, projectedProfile);
  const catalogue = projectedProfile?.profile.controlCapabilities.aircraftCommands;
  assert.equal(catalogue.personalAliases, undefined);
  assert.equal(catalogue.localCommands, undefined);
  for (const client of [{ __ffAircraftControlClient: true }, { __ffLoopbackClient: true, __ffToolbarPresetClient: true }]) {
    assert.doesNotMatch(JSON.stringify(projectServerMessageForClient(client, profileMessage) ?? {}), /user\.preset|Private night/);
  }
  assert.deepEqual(catalogue.commands, profileMessage.profile.controlCapabilities.aircraftCommands.commands);
  assert.equal(projectedProfile?.profile.aircraftConfigPath, undefined);
  assert.equal(projectedProfile?.profile.aircraftTitle, 'Fixture Aircraft');
  assert.equal(projectedProfile?.previousAircraftConfigPath, undefined);
  assert.equal(projectedProfile?.previousTitle, 'Previous Aircraft');

  const projectedSources = projectServerMessageForClient({}, {
    type: 'dataSources',
    simulator: 'msfs',
    primary: {
      type: 'rust-simvars',
      name: 'SimVars',
      connected: false,
      status: 'error',
      error: 'Could not load C:\\private\\SimConnect.dll',
      librarySpec: 'C:\\private\\SimConnect.dll',
      description: 'Error - DLL: C:\\private\\SimConnect.dll',
      liveValueCount: 0,
      preview: [{
        key: 'fixture',
        value: 1,
        live: true,
        sourcePath: 'C:\\private\\profile.json',
      }],
    },
    secondary: [],
  });
  assert.deepEqual(projectedSources, {
    type: 'dataSources',
    simulator: 'msfs',
    primary: {
      type: 'rust-simvars',
      name: 'SimVars',
      connected: false,
      status: 'error',
      liveValueCount: 0,
      preview: [{
        key: 'fixture',
        value: 1,
        live: true,
      }],
    },
    secondary: [],
    sources: [{
      type: 'rust-simvars',
      name: 'SimVars',
      connected: false,
      status: 'error',
      liveValueCount: 0,
      preview: [{
        key: 'fixture',
        value: 1,
        live: true,
      }],
    }],
  });

  // Remote clients receive only a known simulator identity.
  assert.equal(Object.hasOwn(projectServerMessageForClient({}, {
    type: 'dataSources', simulator: 'C:\private', primary: null, secondary: [],
  }) || {}, 'simulator'), false);

  const projectedCapabilityRefresh = projectServerMessageForClient({}, {
    type: 'dataSources',
    primary: null,
    secondary: [],
    profileKey: 'bundled/msfs/pmdg-737',
    profileRevision: 8,
    controlCapabilities: {
      aircraftCommands: {
        configurationId: 'pmdg-737',
        profileKey: 'bundled/msfs/pmdg-737',
        profileRevision: 8,
        inventory: [{
          id: 'flightGuidance.heading.set',
          label: 'Selected heading',
          supported: true,
          actionIds: ['mcp.heading.set'],
          speech: { patterns: ['set heading {value}'] },
        }],
        commands: [{
          id: 'flightGuidance.heading.set',
          label: 'Selected heading',
          speech: { patterns: ['set heading {value}'] },
        }],
      },
      aircraftIntegration: {
        id: 'pmdg-737',
        family: '737',
        vendor: 'PMDG',
        fields: Array.from({ length: 140 }, (_, index) => ({ id: `systems.field${index}` })),
        actions: [],
      },
    },
  });
  assert.equal(projectedCapabilityRefresh?.profileKey, 'bundled/msfs/pmdg-737');
  assert.equal(projectedCapabilityRefresh?.profileRevision, 8);
  assert.deepEqual(
    projectedCapabilityRefresh?.controlCapabilities.aircraftCommands.commands[0].speech.patterns,
    ['set heading {value}'],
  );
  assert.deepEqual(
    projectedCapabilityRefresh?.controlCapabilities.aircraftCommands.inventory[0].actionIds,
    ['mcp.heading.set'],
  );
  assert.equal(
    projectedCapabilityRefresh?.controlCapabilities.aircraftIntegration.fields.length,
    140,
    'the complete reviewed integration inventory should survive client projection beyond the generic metadata limit',
  );

  assert.deepEqual(
    projectServerMessageForClient({}, {
      type: 'flightPlan',
      username: 'private-dispatch-user',
      origin: 'YSSY',
      destination: 'YMML',
    }),
    {
      type: 'flightPlan',
      origin: 'YSSY',
      destination: 'YMML',
    },
  );
  assert.equal(projectServerMessageForClient({}, { type: 'debug', entry: { data: 'private' } }), null);
  assert.equal(projectServerMessageForClient({}, {
    type: MSG.DEVICE_PAIRING_REQUESTS,
    requests: [{ confirmationCode: '123456', remoteAddress: '192.168.1.44' }],
  }), null, 'read-only clients must not receive the desktop pairing queue');
  assert.equal(projectServerMessageForClient({ __ffAircraftControlClient: true }, {
    type: MSG.DEVICE_PAIRING_APPROVAL_RESULT,
    ok: true,
  }), null, 'paired phones must not receive desktop pairing-management results');
  assert.deepEqual(projectServerMessageForClient({}, {
    type: 'deleteFlightCsvResult',
    success: true,
    filePath: 'C:\\private\\flight.csv',
    storage: { dir: 'C:\\private' },
  }), {
    type: 'deleteFlightCsvResult',
    requestId: null,
    success: true,
    error: null,
  });
  assert.deepEqual(projectServerMessageForClient({}, {
    type: 'flightAnalysisRescoreResult',
    requestId: 41,
    action: 'apply',
    success: false,
    landingKey: '42',
    error: 'Privileged session required for this action.',
    leaked: 'C:\\private',
  }), {
    type: 'flightAnalysisRescoreResult',
    requestId: 41,
    action: 'apply',
    success: false,
    error: 'Privileged session required for this action.',
  });
  assert.deepEqual(projectServerMessageForClient({}, {
    type: 'timelineError',
    requestId: 42,
    scoringMode: 'current-preview',
    filePath: 'C:\\private\\flight.csv',
    leaked: 'C:\\private',
    error: 'Privileged session required for this action.',
  }), {
    type: 'timelineError',
    requestId: 42,
    scoringMode: 'current-preview',
    error: 'Privileged session required for this action.',
  });
  assert.deepEqual(projectServerMessageForClient({}, {
    type: 'timelineError',
    requestId: 'C:\\private\\request.csv',
    scoringMode: 'CURRENT-PREVIEW',
    error: 'Privileged session required for this action.',
  }), {
    type: 'timelineError',
    requestId: null,
    scoringMode: 'recorded',
    error: 'Privileged session required for this action.',
  });
  assert.equal(projectSerializedServerMessageForClient({}, 'not-json'), null);
  assert.equal(
    projectServerMessageForClient({}, { type: 'futureUnreviewedMessage', path: 'C:\\private' }),
    null,
  );
  assert.equal(projectServerMessageForClient({}, {
    type: 'logbook',
    entries: [{ aircraft: 'private' }],
  }), null);
});

test('aircraft-profile projection preserves bounded command catalogue leaf arrays', () => {
  const commandCatalogue = {
    configurationId: 'pmdg-737-v1',
    profileKey: 'bundled/msfs/pmdg-737',
    profileRevision: 4,
    commands: [{
      id: 'surfaces.flaps.set',
      label: 'Flap detent',
      group: 'surfaces',
      input: {
        kind: 'enum',
        values: ['up', '1', '5', '30'],
      },
      speech: {
        patterns: ['set flaps {value}', 'flaps {value}'],
        hints: ['FLAPS'],
      },
      sourcePath: 'C:\\private\\aircraft-profile.json',
    }],
  };

  const projected = projectServerMessageForClient({}, {
    type: 'aircraftProfile',
    profile: {
      id: 'pmdg-737',
      name: 'PMDG 737',
      controlCapabilities: { aircraftCommands: commandCatalogue },
    },
    controlCapabilities: { aircraftCommands: commandCatalogue },
  });

  for (const capabilities of [
    projected?.controlCapabilities,
    projected?.profile.controlCapabilities,
  ]) {
    const command = capabilities.aircraftCommands.commands[0];
    assert.deepEqual(command.input.values, ['up', '1', '5', '30']);
    assert.deepEqual(command.speech.patterns, ['set flaps {value}', 'flaps {value}']);
    assert.deepEqual(command.speech.hints, ['FLAPS']);
    assert.equal(command.sourcePath, undefined);
  }
});

test('outbound projection scrubs relative simulator identities and lifecycle reasons', () => {
  const msfsPath = 'SimObjects\\Airplanes\\FNX_32X\\aircraft.cfg';
  const xplanePath = 'Aircraft/Laminar Research/B737-800X/B738.acf';

  const projectedProfile = projectServerMessageForClient({}, {
    type: 'aircraftProfile',
    profile: {
      id: 'fnx-a320',
      name: 'Fenix A320',
      aircraftTitle: msfsPath,
      aircraftConfigPath: msfsPath,
    },
    provenance: {
      verificationStatus: 'verified',
      knownIssues: [`Loaded from ${msfsPath}`],
    },
  });
  assert.equal(projectedProfile?.profile.aircraftTitle, 'Fenix A320');
  assert.equal(projectedProfile?.profile.aircraftConfigPath, undefined);
  assert.equal(projectedProfile?.provenance.knownIssues, undefined);

  assert.deepEqual(projectServerMessageForClient({}, {
    type: 'aircraftChanged',
    newTitle: xplanePath,
    displayName: 'Boeing 737-800',
    previousTitle: msfsPath,
    previousDisplayName: 'Fenix A320',
  }), {
    type: 'aircraftChanged',
    newTitle: 'Boeing 737-800',
    previousTitle: 'Fenix A320',
    displayName: 'Boeing 737-800',
    previousDisplayName: 'Fenix A320',
  });

  const projectedSummary = projectServerMessageForClient({}, {
    type: 'flightSummary',
    aircraft: xplanePath,
    max_alt_ft: 35000,
    sourcePath: 'C:\\private\\flight.csv',
  });
  assert.equal(projectedSummary?.aircraft, null);
  assert.equal(projectedSummary?.max_alt_ft, 35000);
  assert.equal(projectedSummary?.sourcePath, undefined);

  assert.equal(projectServerMessageForClient({}, {
    type: 'flightRecording',
    status: 'stopped',
    endReason: `aircraft_change:${msfsPath}->${xplanePath}`,
  })?.endReason, 'aircraft_change');
  assert.equal(projectServerMessageForClient({}, {
    type: 'flightTime',
    elapsedHms: '00:00:00',
    endReason: `aircraft_change:${msfsPath}->${xplanePath}`,
  })?.endReason, 'aircraft_change');

  assert.equal(projectServerMessageForClient({}, {
    type: 'flightSummary',
    aircraft: 'Embraer E170/175',
  })?.aircraft, 'Embraer E170/175');
});

test('remote recording size remains available without exposing local paths', () => {
  const projected = projectServerMessageForClient({}, {
    type: 'flightRecording', status: 'recording', recordingSessionId: 'current', sizeBytes: 862208,
    fileName: 'telemetry.csv', filePath: 'C:\\Users\\pilot\\Flights\\telemetry.csv', outputDir: 'C:\\Users\\pilot\\Flights',
  });
  assert.equal(projected?.sizeBytes, 862208);
  assert.equal(projected?.filePath, undefined);
  assert.equal(projected?.outputDir, undefined);
  assert.equal(projectServerMessageForClient({}, { type: 'flightRecording', sizeBytes: -1 })?.sizeBytes, null);
});

test('outbound projection scrubs path values in generic, route, and flight-plan payloads', () => {
  const projectedGeneric = projectServerMessageForClient({}, {
    type: 'simState',
    connected: true,
    fileUri: 'file:///C:/Users/pilot/private.json',
    editorUri: 'vscode://file/C:/Users/pilot/private.json',
    diagnostic: 'failed while reading /var/lib/flight-fabric/private.json',
    safeUrl: 'https://example.test/status',
    safeLabel: 'Microsoft / Asobo Boeing 787-10',
    token: 'private-session-token',
    nested: {
      futureField: '/home/pilot/private.json',
      values: ['safe', 'Aircraft/Laminar Research/B738.acf'],
    },
  });
  assert.deepEqual(projectedGeneric, {
    type: 'simState',
    connected: true,
    safeUrl: 'https://example.test/status',
    safeLabel: 'Microsoft / Asobo Boeing 787-10',
    nested: {
      values: ['safe'],
    },
  });

  assert.deepEqual(projectServerMessageForClient({ __ffLoopbackClient: true, __ffToolbarPresetClient: true }, {
    type: 'flightPlan',
    fetchedAt: 1234,
    origin: 'YSSY',
    originName: 'file:///C:/Users/pilot/origin.txt',
    mapTargetOverrides: ['origin', 'future-field', 'origin'],
    destination: 'YMML',
    destinationName: 'Melbourne',
    aircraftName: 'failed /var/lib/private/aircraft.json',
    route: 'DCT RIVET Q29 LIZZI',
    username: 'private-user',
  }), {
    type: 'flightPlan',
    origin: 'YSSY',
    destination: 'YMML',
  });

  assert.deepEqual(projectServerMessageForClient({}, {
    type: 'destinationTarget',
    requestId: 'saved-destination',
    target: {
      icao: 'YSSY',
      name: 'vscode://file/C:/Users/pilot/private.json',
      lat: -33.9461,
      lon: 151.1772,
      initialDistanceNm: 42,
      sourcePath: 'C:\\private\\target.json',
    },
  }), {
    type: 'destinationTarget',
    requestId: 'saved-destination',
    target: {
      icao: 'YSSY',
      name: 'YSSY',
      lat: -33.9461,
      lon: 151.1772,
      initialDistanceNm: 42,
    },
  });
});

test('settings save acknowledgements retain storage details only for the local desktop', () => {
  const desktop = { __ffLoopbackClient: true, __ffPrivilegedClient: true };
  const remote = { __ffLoopbackClient: false, __ffPrivilegedClient: true };
  const saved = {
    type: MSG.APP_SETTINGS_SAVED, ok: true, requestId: 'settings-1', restartRequired: true,
    restartReasons: ['Automatic recording'], settingsFile: 'C:/Fixture/settings.json',
    storage: { flightLogsDir: 'C:/Fixture/Logs', flightLogsExists: true, flightLogsFileCount: 4, flightLogsTotalBytes: 1024 },
  };
  const payload = JSON.stringify(saved);
  assert.equal(projectSerializedServerMessageForClient(desktop, payload), payload);
  assert.equal(projectSerializedServerMessageForClient({ __ffAircraftControlClient: true }, payload), null);
  const result = JSON.parse(projectSerializedServerMessageForClient(remote, payload) || 'null');
  assert.equal(result.ok, true);
  assert.equal(result.requestId, saved.requestId);
  assert.equal(result.restartRequired, true);
  assert.deepEqual(result.restartReasons, saved.restartReasons);
  assert.match(result.settingsFile, /Stored on this PC/);
  assert.match(result.storage.flightLogsDir, /Stored on this PC/);
  assert.equal('flightLogsFileCount' in result.storage, false);
  const failed = { type: saved.type, ok: false, requestId: saved.requestId, error: 'Cannot write ' + saved.settingsFile };
  assert.deepEqual(projectServerMessageForClient(desktop, failed), failed);
  const failure = projectServerMessageForClient(remote, failed);
  assert.equal(failure?.ok, false);
  assert.equal(failure?.requestId, saved.requestId);
  assert.equal(JSON.stringify(failure).includes(saved.settingsFile), false);
});

test('outbound projection narrows app settings and aircraft-control responses by capability', () => {
  const projectedSettings = projectServerMessageForClient({}, {
    type: 'appSettings',
    settings: {
      aircraft: { profile: 'C:\\Users\\pilot\\private-profile.json' },
      network: { remoteAccess: true, wsPort: 8099 },
    },
    settingsFile: 'C:\\Users\\pilot\\settings.json',
    storage: {
      appDataDir: 'C:\\Users\\pilot\\AppData\\Flight Fabric',
      flightLogsExists: true,
      flightLogsFileCount: 4,
      flightLogsTotalBytes: 1024,
    },
    backendVersion: '0.2.0',
  });
  assert.equal(projectedSettings?.settings.aircraft.profile, 'auto');
  assert.equal(
    projectedSettings?.settingsFile,
    "Stored on this PC in FlightFabric's settings folder",
  );
  assert.equal(
    projectedSettings?.storage.appDataDir,
    "Stored on this PC in FlightFabric's app data folder",
  );
  for (const key of ['flightLogsExists', 'flightLogsFileCount', 'flightLogsTotalBytes']) {
    assert.equal(key in projectedSettings?.storage, false);
  }
  assert.equal(JSON.stringify(projectedSettings).includes('C:\\Users\\pilot'), false);

  const controlResult = {
    type: 'aircraftControlResult',
    requestId: 'request-1',
    ok: false,
    code: 'provider_error',
    error: 'Failed while loading C:\\Users\\pilot\\private.dll',
    request: {
      control: 'autopilot',
      operation: 'set',
      target: 'heading',
      value: 180,
      privateField: 'C:\\private',
    },
    profileKey: 'local/msfs/fnx-a320',
    profileRevision: 4,
    resolvedBy: 'profile',
    action: {
      type: 'lvar',
      name: 'L:FNX_AP_HEADING',
      unit: 'number',
      value: 180,
      privateField: 'C:\\private',
    },
    backendSource: 'rust-sidecar',
    providerDiagnostic: 'C:\\private',
  };
  assert.equal(projectServerMessageForClient({}, controlResult), null);

  const projectedControl = projectServerMessageForClient(
    { __ffAircraftControlClient: true },
    controlResult,
  );
  assert.equal(projectedControl?.error, 'Aircraft control request failed.');
  assert.equal(projectedControl?.request.privateField, undefined);
  assert.equal(projectedControl?.action.privateField, undefined);
  assert.equal(projectedControl?.providerDiagnostic, undefined);
  assert.equal(projectedControl?.profileKey, 'local/msfs/fnx-a320');
  assert.equal(projectedControl?.executionStarted, undefined);
  assert.equal(JSON.stringify(projectedControl).includes('C:\\private'), false);

  const projectedUnconfirmedControl = projectServerMessageForClient(
    { __ffAircraftControlClient: true },
    {
      ...controlResult,
      code: 'aircraft_integration_readback_timeout',
      error: 'The transport accepted the command, but private readback details did not confirm it.',
      executionStarted: true,
    },
  );
  assert.equal(projectedUnconfirmedControl?.error, 'Aircraft control request failed.');
  assert.equal(projectedUnconfirmedControl?.executionStarted, true);
  assert.equal(JSON.stringify(projectedUnconfirmedControl).includes('private readback'), false);

  assert.deepEqual(projectServerMessageForClient({}, {
    type: 'aircraftControlResult',
    requestId: 'request-2',
    ok: false,
    code: 'auth_required',
    error: 'Aircraft controls need the desktop app or a paired phone or tablet.',
    leaked: 'C:\\private',
  }), {
    type: 'aircraftControlResult',
    requestId: 'request-2',
    ok: false,
    code: 'auth_required',
    error: 'Aircraft controls need the desktop app or a paired phone or tablet.',
  });

  const commandResult = {
    ...controlResult,
    type: 'aircraftCommandResult',
    requestId: 'command-1',
    commandId: 'surfaces.gear.set',
    commandLabel: 'Set landing gear',
    configurationId: 'pmdg-737-v1',
    request: {
      commandId: 'surfaces.gear.set',
      input: { value: 'down' },
      profileKey: 'local/msfs/fnx-a320',
      profileRevision: 4,
      requestId: 'command-1',
      privateField: 'C:\\private',
    },
    command: {
      commandId: 'surfaces.gear.set',
      input: { value: 'down' },
      profileKey: 'local/msfs/fnx-a320',
      profileRevision: 4,
      requestId: 'command-1',
      privateField: 'C:\\private',
    },
    controlRequest: controlResult.request,
    completedStepCount: 0,
    stepCount: 3,
    steps: [{
      index: 0,
      ok: false,
      privateField: 'C:\\private',
    }],
  };
  assert.equal(projectServerMessageForClient({}, commandResult), null);

  const projectedCommand = projectServerMessageForClient(
    { __ffAircraftControlClient: true },
    commandResult,
  );
  assert.equal(projectedCommand?.commandId, 'surfaces.gear.set');
  assert.equal(projectedCommand?.commandLabel, 'Set landing gear');
  assert.equal(projectedCommand?.configurationId, 'pmdg-737-v1');
  assert.equal(projectedCommand?.completedStepCount, 0);
  assert.equal(projectedCommand?.stepCount, 3);
  const acknowledgedApu = projectServerMessageForClient({ __ffAircraftControlClient: true }, {
    ...commandResult, ok: true, code: 'executed', commandId: 'configuration.apu.start',
    transportAcknowledged: true,
  });
  assert.equal(acknowledgedApu?.transportAcknowledged, true, 'paired clients must retain request-only completion');
  const observedRadio = projectServerMessageForClient({ __ffAircraftControlClient: true }, {
    ...commandResult, ok: true, code: 'executed', commandId: 'radios.com2.swap',
    radio: { index: 2, bank: 'active', frequencyMhz: 123.005, privateField: 'private' },
  });
  assert.deepEqual(observedRadio?.radio, { index: 2, bank: 'active', frequencyMhz: 123.005 },
    'paired clients retain bounded actual radio readback for swap feedback');
  for (const invalid of [{ index: 3, bank: 'active', frequencyMhz: 123.005 }, { index: 1, bank: 'active', frequencyMhz: Infinity }]) {
    assert.equal(projectServerMessageForClient({ __ffAircraftControlClient: true }, {
      ...commandResult, ok: true, code: 'executed', radio: invalid,
    })?.radio, undefined);
  }
  const partialApu = projectServerMessageForClient({ __ffAircraftControlClient: true }, {
    ...commandResult, ok: false, completedStepCount: 1,
    acceptedStepLabels: ['APU master ON'], failedStepLabel: 'APU START',
  });
  assert.deepEqual(partialApu?.acceptedStepLabels, ['APU master ON']);
  assert.equal(partialApu?.failedStepLabel, 'APU START');
  assert.equal(projectedCommand?.executionStarted, undefined, 'a recorded failed step is not itself proof of dispatch');
  assert.equal(projectedCommand?.steps, undefined);
  assert.deepEqual(projectedCommand?.request.input, { value: 'down' });
  assert.equal(projectedCommand?.request.privateField, undefined);
  assert.equal(projectedCommand?.controlRequest.privateField, undefined);
  assert.equal(JSON.stringify(projectedCommand).includes('C:\\private'), false);

  const projectedStartedCommand = projectServerMessageForClient(
    { __ffAircraftControlClient: true },
    { ...commandResult, executionStarted: true },
  );
  assert.equal(projectedStartedCommand?.executionStarted, true);
  assert.equal(projectedStartedCommand?.steps, undefined);

  assert.deepEqual(projectServerMessageForClient({}, {
    type: 'aircraftCommandResult',
    requestId: 'command-2',
    ok: false,
    code: 'auth_required',
    error: 'Aircraft controls need the desktop app or a paired phone or tablet.',
    leaked: 'C:\\private',
  }), {
    type: 'aircraftCommandResult',
    requestId: 'command-2',
    ok: false,
    code: 'auth_required',
    error: 'Aircraft controls need the desktop app or a paired phone or tablet.',
  });
});

test('a paired preset failure retains the unconfirmed count without exposing the recipe or raw error', () => {
  const result = {
    type: 'aircraftCommandResult', commandId: 'user.preset.ramp', ok: false, code: 'write_failed',
    completedStepCount: 1, stepCount: 3, unconfirmedStepCount: 1, executionStarted: true,
    failedStepLabel: 'APU master ON', error: 'Preset stopped at APU master ON. Earlier changes are unconfirmed.',
    steps: [{ index: 0, label: 'Beacon', ok: true, code: 'sent_unconfirmed' }],
  };
  const paired = { __ffAircraftControlClient: true };
  const projected = projectServerMessageForClient(paired, result);
  assert.equal(projected?.unconfirmedStepCount, 1);
  assert.equal(projected?.steps, undefined);
  assert.equal(projected?.error, 'Aircraft control request failed.');
  assert.equal(projectServerMessageForClient({}, result), null);
  for (const invalid of [
    { unconfirmedStepCount: -1 }, { unconfirmedStepCount: 0 }, { unconfirmedStepCount: 1.5 },
    { unconfirmedStepCount: '1' }, { unconfirmedStepCount: 2 }, { completedStepCount: 4 },
    { completedStepCount: undefined }, { stepCount: undefined }, { stepCount: 65 },
  ]) {
    assert.equal(projectServerMessageForClient(paired, { ...result, ...invalid })?.unconfirmedStepCount, undefined);
  }
});

test('createWsServer installs outbound projection before connection-time state is sent', async (t) => {
  let client: any = null;
  const pairing = createDevicePairingManager();
  let serverClient: any = null;
  const wss = createWsServer({
    wsPort: 0, devicePairing: pairing,
    remoteAccessEnable: true,
    wsAuthToken: 'fixture-token',
    Debug: { log() {} },
    onClientConnected(ws) {
      serverClient = ws;
      ws.send?.(JSON.stringify({
        type: 'aircraftProfile',
        profile: {
          id: 'fixture',
          name: 'Fixture Aircraft',
          aircraftTitle: 'C:\\private\\aircraft.cfg',
          aircraftConfigPath: 'C:\\private\\aircraft.cfg',
        },
      }));
    },
    onClientMessage() {},
  }) as {
    on: (eventName: string, handler: (...args: unknown[]) => void) => void;
    address: () => { port: number };
    close: (cb?: (error?: Error) => void) => void;
  };

  t.after(async () => {
    try { client?.terminate(); } catch {}
    await closeServer(wss);
  });

  await once(wss, 'listening');
  const { port } = wss.address();
  client = new WebSocket(`ws://127.0.0.1:${port}`, {
    headers: {
      Host: `127.0.0.1:${port}`,
      Origin: 'http://127.0.0.1:8100', Cookie: approveBrowser(pairing, false),
    },
  });
  const initialMessages = await new Promise<any[]>((resolve, reject) => {
    const messages: any[] = [];
    const timeout = setTimeout(
      () => reject(new Error('Timed out waiting for authorization and reconnect payloads')),
      3000,
    );
    client.on('message', (payload: { toString: () => string }) => {
      messages.push(JSON.parse(payload.toString()));
      if (messages.length === 2) {
        clearTimeout(timeout);
        resolve(messages);
      }
    });
  });
  const { backendInstanceId, ...authorization } = initialMessages[0];
  assert.match(backendInstanceId, /^[a-f0-9-]{36}$/);
  assert.deepEqual(authorization, {
    type: 'authorizationScope',
    scope: 'read-only',
    aircraftControlPairingStatus: 'disabled',
  });
  const message = initialMessages[1];
  assert.equal(message.profile.aircraftConfigPath, undefined);
  assert.equal(message.profile.aircraftTitle, 'Fixture Aircraft');

  const directPayloadPromise = once(client, 'message');
  serverClient.send(JSON.stringify({
    type: 'flightPlan',
    origin: 'YSSY',
    destination: 'YMML',
    originName: 'file:///C:/Users/pilot/private.txt',
    destinationName: 'Melbourne',
  }));
  const [directPayload] = await directPayloadPromise;
  assert.deepEqual(JSON.parse(directPayload.toString()), {
    type: 'flightPlan',
    origin: 'YSSY',
    destination: 'YMML',
  });

  const broadcastPayloadPromise = once(client, 'message');
  const broadcast = createBroadcast({
    wss: wss as any,
    eventBus: { emit() {} },
    Debug: { log() {} },
  });
  broadcast({
    type: 'simState',
    connected: true,
    futurePathField: 'failed while reading /var/lib/private.json',
    safeUrl: 'https://example.test/status',
  });
  const [broadcastPayload] = await broadcastPayloadPromise;
  assert.deepEqual(JSON.parse(broadcastPayload.toString()), {
    type: 'simState',
    connected: true,
    safeUrl: 'https://example.test/status',
  });
  client.terminate();
});

test('createWsServer reports its bound listener without claiming whole-backend readiness', async (t) => {
  const logs: string[] = [];
  const originalLog = console.log;
  console.log = (...args: unknown[]) => {
    logs.push(args.map(String).join(' '));
  };

  const wss = createWsServer({
    wsPort: 0,
    remoteAccessEnable: false,
    Debug: { log() {} },
    onClientConnected() {},
    onClientMessage() {},
  }) as {
    on: (eventName: string, handler: (...args: unknown[]) => void) => void;
    close: (cb?: (error?: Error) => void) => void;
  };

  t.after(async () => {
    console.log = originalLog;
    await closeServer(wss);
  });

  assert.equal(logs.includes('[SIMBRIDGE_READY]'), false);

  await once(wss, 'listening');
  assert.ok(logs.some((line) => line.includes('[ws] Bound to 127.0.0.1:')));
  assert.equal(
    logs.includes('[SIMBRIDGE_READY]'),
    false,
    'only simbridge-core may emit canonical readiness after all required startup work',
  );
});

test('createWsServer delegates fatal listener errors instead of exiting when supervised', async (t) => {
  const occupied = new WebSocket.Server({ host: '127.0.0.1', port: 0 });
  await once(occupied, 'listening');
  const address = occupied.address();
  assert.ok(address && typeof address === 'object');
  const fatalErrors: Error[] = [];

  const conflicted = createWsServer({
    wsPort: address.port,
    remoteAccessEnable: false,
    Debug: { log() {} },
    onClientConnected() {},
    onClientMessage() {},
    onFatalError(error) {
      fatalErrors.push(error);
    },
  }) as {
    on: (eventName: string, handler: (...args: unknown[]) => void) => void;
    close: (cb?: (error?: Error) => void) => void;
  };

  t.after(async () => {
    try { await closeServer(conflicted); } catch {}
    await closeServer(occupied);
  });
  await once(conflicted, 'error');
  assert.equal(fatalErrors.length, 1);
  assert.match(fatalErrors[0].message, /EADDRINUSE|address already in use/i);
});

test('createWsServer rejects untrusted browser origins without a session token', async (t) => {
  const wss = createWsServer({
    wsPort: 0,
    remoteAccessEnable: true,
    remoteAircraftControlEnable: true,
    wsAuthToken: 'fixture-token',
    Debug: { log() {} },
    onClientConnected() {},
    onClientMessage() {},
  }) as {
    on: (eventName: string, handler: (...args: unknown[]) => void) => void;
    address: () => { port: number };
    close: (cb?: (error?: Error) => void) => void;
  };

  t.after(async () => {
    await closeServer(wss);
  });

  await once(wss, 'listening');
  const { port } = wss.address();

  await new Promise<void>((resolve, reject) => {
    const client = new WebSocket(`ws://127.0.0.1:${port}?aircraftControlToken=fixture-aircraft-token`, {
      headers: { Origin: 'https://evil.example' },
    });
    client.on('open', () => reject(new Error('connection unexpectedly opened')));
    client.on('unexpected-response', (_req, res) => {
      try {
        assert.equal(res.statusCode, 401);
        resolve();
      } catch (error) {
        reject(error);
      } finally {
        try { client.close(); } catch {}
      }
    });
    client.on('error', () => {});
  });
});

test('createWsServer rejects a DNS-rebound public hostname even when Origin and Host match', async (t) => {
  const wss = createWsServer({
    wsPort: 0,
    remoteAccessEnable: true,
    remoteAircraftControlEnable: true,
    wsAuthToken: 'fixture-token',
    Debug: { log() {} },
    onClientConnected() {},
    onClientMessage() {},
  }) as {
    on: (eventName: string, handler: (...args: unknown[]) => void) => void;
    address: () => { port: number };
    close: (cb?: (error?: Error) => void) => void;
  };

  t.after(async () => {
    await closeServer(wss);
  });

  await once(wss, 'listening');
  const { port } = wss.address();

  await new Promise<void>((resolve, reject) => {
    const client = new WebSocket(`ws://127.0.0.1:${port}`, {
      headers: {
        Host: `fc00.attacker.example:${port}`,
        Origin: 'http://fc00.attacker.example:8100',
      },
    });
    client.on('open', () => reject(new Error('connection unexpectedly opened')));
    client.on('unexpected-response', (_req, res) => {
      try {
        assert.equal(res.statusCode, 401);
        resolve();
      } catch (error) {
        reject(error);
      } finally {
        try { client.close(); } catch {}
      }
    });
    client.on('error', () => {});
  });
});

test('an approved device cookie grants control until expiry on the same open socket', { timeout: 5000 }, async (t) => {
  const { isClientMessageAuthorized } = require('../../core/messages/client-message-authorization');
  let now = 0;
  const ttl = 10000;
  const pairing = createDevicePairingManager({ now: () => now, sessionTtlMs: ttl });
  const request = pairing.createRequest('127.0.0.1');
  assert.equal(request.ok, true);
  if (!request.ok) return;
  assert.equal(pairing.approveRequest(request.request.id, request.request.confirmationCode, true), true);
  const sessionId = pairing.claimApprovedRequest(request.request.id, '127.0.0.1');
  assert.ok(sessionId);

  const wss = createWsServer({
    wsPort: 0,
    remoteAccessEnable: true,
    remoteAircraftControlEnable: true,
    devicePairing: pairing,
    Debug: { log() {} },
    onClientConnected() {},
    onClientMessage() {},
  }) as {
    address: () => import('net').AddressInfo;
    clients: Set<unknown>;
    close: (callback: (error?: Error) => void) => void;
  };
  await once(wss, 'listening');
  const { port } = wss.address();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const client = new WebSocket(`ws://127.0.0.1:${port}`, {
    origin: 'http://127.0.0.1:8100', headers: { Cookie: `ff_aircraft_pair=${sessionId}` },
  });
  t.after(async () => {
    t.mock.timers.reset();
    client.terminate();
    await closeServer(wss);
  });
  const [initial] = await once(client, 'message');
  assert.equal(JSON.parse(initial.toString()).scope, 'aircraft-control');
  const peer = wss.clients.values().next().value;
  assert.equal(isClientMessageAuthorized(peer, 'executeAircraftCommand'), true);
  now = ttl;
  assert.equal(isClientMessageAuthorized(peer, 'executeAircraftCommand'), false);
  const closed = once(client, 'close');
  t.mock.timers.tick(ttl);
  assert.equal((await closed)[0], 4003);
});

test('createWsServer rejects a loopback origin aimed at a LAN host without a session token', async (t) => {
  const wss = createWsServer({
    wsPort: 0,
    remoteAccessEnable: true,
    remoteAircraftControlEnable: true,
    wsAuthToken: 'fixture-token',
    Debug: { log() {} },
    onClientConnected() {},
    onClientMessage() {},
  }) as {
    on: (eventName: string, handler: (...args: unknown[]) => void) => void;
    address: () => { port: number };
    close: (cb?: (error?: Error) => void) => void;
  };

  t.after(async () => {
    await closeServer(wss);
  });

  await once(wss, 'listening');
  const { port } = wss.address();

  await new Promise<void>((resolve, reject) => {
    const client = new WebSocket(`ws://127.0.0.1:${port}?aircraftControlToken=fixture-aircraft-token`, {
      headers: {
        Host: `192.168.1.20:${port}`,
        Origin: 'http://localhost:8100',
      },
    });
    client.on('open', () => reject(new Error('connection unexpectedly opened')));
    client.on('unexpected-response', (_req, res) => {
      try {
        assert.equal(res.statusCode, 401);
        resolve();
      } catch (error) {
        reject(error);
      } finally {
        try { client.close(); } catch {}
      }
    });
    client.on('error', () => {});
  });
});

test('local connections require approval or the private desktop credential and the correct browser origin', async t => {
  const pairing = createDevicePairingManager();
  const desktopOrigin = 'http://127.0.0.1:8021';
  const browserOrigin = 'http://127.0.0.1:9100';
  const cookie = approveBrowser(pairing, false);
  const scopes: boolean[] = [];
  const wss = createWsServer({
    wsPort: 0, remoteAccessEnable: false, desktopOrigin, getHttpPort: () => 9100,
    wsAuthToken: 'fixture-token', devicePairing: pairing, Debug: { log() {} },
    onClientConnected(ws) { scopes.push(ws.__ffPrivilegedClient === true); },
    onClientMessage() {},
  }) as any;
  t.after(async () => {
    for (const socket of wss.clients) socket.terminate();
    await closeServer(wss);
  });
  await once(wss, 'listening');
  const connect = (origin?: string, query = '', session = '') =>
    new WebSocket(`ws://127.0.0.1:${wss.address().port}/?${query}`, { origin, headers: { Cookie: session } });
  const token = 'token=fixture-token';
  await Promise.all([
    connect(), connect(browserOrigin), connect(desktopOrigin), connect(browserOrigin, 'aircraftControlToken=old'),
    connect('http://127.0.0.1:8000', token), connect('https://other.example', token), connect('null', token),
    connect('http://127.0.0.1:8000', '', cookie), connect('http://localhost:9100', '', cookie),
    connect('https://other.example', '', cookie), connect(undefined, '', cookie),
  ].map(socket => assert.rejects(once(socket, 'open'), /401/)));
  assert.deepEqual(scopes, [], 'no initial state reaches unapproved connections');
  await once(connect(desktopOrigin, token), 'open');
  await once(connect(browserOrigin, '', cookie), 'open');
  assert.deepEqual(scopes, [true, false]);
});

function approveBrowser(pairing: ReturnType<typeof createDevicePairingManager>, controls: boolean, address = '127.0.0.1') {
  const created = pairing.createRequest(address);
  if (!created.ok) throw new Error('Pairing request was rejected');
  const { id, confirmationCode } = created.request;
  assert.equal(pairing.approveRequest(id, confirmationCode, controls), true);
  const session = pairing.claimApprovedRequest(id, address);
  assert.ok(session);
  return `ff_aircraft_pair=${session}`;
}

for (const controlsEnabled of [true, false]) {
  test(`remote viewing needs PC approval with aircraft controls ${controlsEnabled ? 'on' : 'off'}`, { timeout: 5000 }, async t => {
    let now = 0;
    const pairing = createDevicePairingManager({ now: () => now, sessionTtlMs: 30000 });
    const old = approveBrowser(pairing, true);
    now += 30000;
    const wrongDevice = approveBrowser(pairing, true, '192.168.1.30');
    let connections = 0;
    const wss = createWsServer({
      wsPort: 0, remoteAccessEnable: true, remoteAircraftControlEnable: controlsEnabled,
      wsAuthToken: 'desktop', devicePairing: pairing, Debug: { log() {} },
      onClientConnected(ws) {
        connections++;
        ws.send?.(JSON.stringify({ type: 'simState', connected: true }));
      },
      onClientMessage() { assert.fail('Expired session dispatched a request'); },
    }) as any;
    await once(wss, 'listening');
    t.after(async () => {
      for (const socket of wss.clients) socket.terminate();
      await closeServer(wss);
    });
    const port = wss.address().port;
    const connect = (cookie = '', query = '', origin = 'http://192.168.1.20:8100') =>
      new WebSocket(`ws://127.0.0.1:${port}/?${query}`, {
        headers: { Host: `192.168.1.20:${port}`, Origin: origin, Cookie: cookie },
      });
    const viewer = approveBrowser(pairing, false);
    const controller = approveBrowser(pairing, true);
    await Promise.all([
      connect(), connect(old), connect(wrongDevice), connect('', 'subscribe=flightPlan'),
      connect('', 'aircraftControlToken=old-link'), connect('', 'token=desktop'), connect(viewer, '', 'https://other.example'),
    ].map(client => assert.rejects(once(client, 'open'), /401/)));
    assert.equal(connections, 0, 'unapproved sockets get neither initial state nor broadcasts');

    for (const [cookie, scope] of [[viewer, 'read-only'], [controller, controlsEnabled ? 'aircraft-control' : 'read-only']] as const) {
      const startedAt = Date.now();
      const client = connect(cookie, 'token=desktop&aircraftControlToken=old-link');
      const received = [];
      client.on('message', data => received.push(JSON.parse(data.toString())));
      await new Promise<void>(resolve => client.on('message', () => { if (received.length === 2) resolve(); }));
      assert.equal(received[0].scope, scope);
      assert.ok(Number.isSafeInteger(received[0].serverTimeMs)
        && received[0].serverTimeMs >= startedAt && received[0].serverTimeMs <= Date.now(),
        'the approved LAN handshake includes the PC clock before any cached telemetry');
      assert.equal(received[1].type, 'simState');
      const closed = once(client, 'close');
      client.close();
      await closed;
    }
    const client = connect(viewer);
    const received = [];
    client.on('message', data => received.push(JSON.parse(data.toString())));
    await new Promise<void>(resolve => client.on('message', () => { if (received.length === 2) resolve(); }));
    now += 30000;
    const closed = once(client, 'close');
    const broadcast = createBroadcast({ wss, eventBus: { emit() {} }, Debug: { log() {} } });
    broadcast({ type: 'simState', connected: false });
    assert.equal((await closed)[0], 4003);
    assert.equal(received.length, 2, 'late expiry timer cannot leak a final update');
    await assert.rejects(once(connect(viewer), 'open'), /401/);
  });
}

test('createWsServer marks token-authenticated clients as privileged even without an origin header', async (t) => {
  let privilegedFlag = null;
  let aircraftControlFlag = null;
  const wss = createWsServer({
    wsPort: 0,
    remoteAccessEnable: false,
    wsAuthToken: 'fixture-token',
    Debug: { log() {} },
    onClientConnected(ws) {
      privilegedFlag = ws.__ffPrivilegedClient === true;
      aircraftControlFlag = ws.__ffAircraftControlClient === true;
    },
    onClientMessage() {},
  }) as {
    on: (eventName: string, handler: (...args: unknown[]) => void) => void;
    address: () => { port: number };
    close: (cb?: (error?: Error) => void) => void;
  };

  t.after(async () => {
    await closeServer(wss);
  });

  await once(wss, 'listening');
  const { port } = wss.address();

  const client = new WebSocket(`ws://127.0.0.1:${port}?token=fixture-token`);
  await once(client, 'open');
  assert.equal(privilegedFlag, true);
  assert.equal(aircraftControlFlag, false);
  client.close();
});

test('createWsServer logs inbound message metadata without logging the payload', async (t) => {
  const debugCalls: unknown[][] = [];
  let resolveReceived: ((message: Record<string, unknown>) => void) | null = null;
  const received = new Promise<Record<string, unknown>>((resolve) => {
    resolveReceived = resolve;
  });
  const wss = createWsServer({
    wsPort: 0,
    remoteAccessEnable: false,
    wsAuthToken: 'fixture-token',
    Debug: {
      log(...args: unknown[]) {
        debugCalls.push(args);
      },
    },
    onClientConnected() {},
    onClientMessage(_ws, message) {
      resolveReceived?.(message);
    },
  }) as {
    on: (eventName: string, handler: (...args: unknown[]) => void) => void;
    address: () => { port: number };
    close: (cb?: (error?: Error) => void) => void;
  };

  t.after(async () => {
    await closeServer(wss);
  });

  await once(wss, 'listening');
  const { port } = wss.address();
  const client = new WebSocket(`ws://127.0.0.1:${port}?token=fixture-token`);
  await once(client, 'open');

  const payload = {
    type: 'saveAppSettings',
    settings: {
      marker: 'must-not-appear-in-trace-output',
    },
  };
  const rawPayload = JSON.stringify(payload);
  client.send(rawPayload);
  assert.deepEqual(await received, payload);

  const serializedDebug = JSON.stringify(debugCalls);
  assert.match(serializedDebug, /saveAppSettings/);
  assert.doesNotMatch(serializedDebug, /must-not-appear-in-trace-output/);
  const metadata = debugCalls
    .filter((args) => args[0] === 'ws' && args[1] === 'Message received')
    .map((args) => args[2])
    .find((value: any) => value?.type === 'saveAppSettings') as any;
  assert.equal(metadata.payloadBytes, Buffer.byteLength(rawPayload, 'utf8'));
  assert.equal(metadata.privileged, true);
  assert.equal(metadata.aircraftControl, false);

  const closed = once(client, 'close');
  client.close();
  await closed;
});

test('createWsServer rejects malformed JSON without logging payload content', async (t) => {
  const debugCalls: unknown[][] = [];
  const consoleErrorCalls: unknown[][] = [];
  const originalConsoleError = console.error;
  let handled = false;
  let resolveRejected: ((metadata: Record<string, unknown>) => void) | null = null;
  const rejected = new Promise<Record<string, unknown>>((resolve) => {
    resolveRejected = resolve;
  });

  console.error = (...args: unknown[]) => {
    consoleErrorCalls.push(args);
  };

  const wss = createWsServer({
    wsPort: 0,
    remoteAccessEnable: false,
    wsAuthToken: 'fixture-token',
    Debug: {
      log(...args: unknown[]) {
        debugCalls.push(args);
        if (args[1] === 'Rejected invalid JSON message') {
          resolveRejected?.(args[2] as Record<string, unknown>);
        }
      },
    },
    onClientConnected() {},
    onClientMessage() {
      handled = true;
    },
  }) as {
    on: (eventName: string, handler: (...args: unknown[]) => void) => void;
    address: () => { port: number };
    close: (cb?: (error?: Error) => void) => void;
  };

  t.after(async () => {
    console.error = originalConsoleError;
    await closeServer(wss);
  });

  await once(wss, 'listening');
  const { port } = wss.address();
  const client = new WebSocket(`ws://127.0.0.1:${port}?token=fixture-token`);
  await once(client, 'open');

  const rawPayload = 'must-not-appear-in-invalid-json-log';
  client.send(rawPayload);
  const metadata = await rejected;

  assert.equal(handled, false);
  assert.equal(metadata.payloadBytes, Buffer.byteLength(rawPayload, 'utf8'));
  assert.equal(metadata.privileged, true);
  assert.equal(metadata.aircraftControl, false);
  assert.equal(Object.hasOwn(metadata, 'error'), false);
  assert.equal(debugCalls.some((args) => args[1] === 'Message received'), false, 'malformed payloads must not be logged as received');
  assert.doesNotMatch(
    JSON.stringify({ debugCalls, consoleErrorCalls }),
    /must-not-appear-in-invalid-json-log/,
  );

  const closed = once(client, 'close');
  client.close();
  await closed;
});

test('subscribed read-only client receives only the requested low-rate types', { timeout: 5000 }, async (t) => {
  const { SUBSCRIBABLE_MESSAGE_TYPES, parseSubscriptionParameter, isSubscribedMessage } = require('../../core/connections/ws-bootstrap') as typeof import('../../core/connections/ws-bootstrap');
  assert.equal(parseSubscriptionParameter('/?subscribe=flightPlan,landing') instanceof Set, true);
  assert.equal(parseSubscriptionParameter('/?token=abc'), null);
  assert.equal(parseSubscriptionParameter('/?subscribe='), 'invalid');
  assert.equal(parseSubscriptionParameter('/?subscribe=ias'), 'invalid', 'per-tick telemetry is never subscribable');
  assert.equal(parseSubscriptionParameter('/?subscribe=flightPlan,timeline'), 'invalid');
  assert.equal(
    parseSubscriptionParameter('/?subscribe=flightPlan,cabinAltitudeWarning') instanceof Set,
    true,
    'a retired type is still accepted so existing clients keep connecting',
  );
  assert.equal(SUBSCRIBABLE_MESSAGE_TYPES.includes('cabinAltitudeWarning'), false, 'retired types are not advertised');
  assert.equal(parseSubscriptionParameter('/?subscribe=flightPlan,showBranding') instanceof Set, true, 'the retired OBS branding type is still accepted');
  assert.equal(SUBSCRIBABLE_MESSAGE_TYPES.includes('showBranding'), false, 'the retired OBS branding type is not advertised');
  const retiredUnused = ['flightStatus', 'recordingState', 'recordingStarted', 'recordingStopped', 'flightStarted', 'flightEnded', 'signalReliability', 'envelopeStatus', 'callout', 'connected'];
  assert.equal(
    parseSubscriptionParameter(`/?subscribe=flightPlan,${retiredUnused.join(',')}`) instanceof Set,
    true,
    'types retired on 2026-12-16 are still accepted, so toolbar pages from before then keep connecting',
  );
  for (const retired of retiredUnused) {
    assert.equal(SUBSCRIBABLE_MESSAGE_TYPES.includes(retired), false, `${retired} is not advertised`);
  }
  for (const streamed of [MSG.IAS, MSG.ATTITUDE, MSG.POSITION, MSG.AIRCRAFT_SPECIFIC_STATE, MSG.TIMELINE]) {
    assert.equal(SUBSCRIBABLE_MESSAGE_TYPES.includes(streamed), false, `${streamed} not subscribable`);
  }
  const subscription = parseSubscriptionParameter('/?subscribe=flightPlan,landing') as ReadonlySet<string>;
  assert.equal(isSubscribedMessage(subscription, JSON.stringify({ type: MSG.LANDING, vs_fpm: -120 })), true);
  assert.equal(isSubscribedMessage(subscription, JSON.stringify({ type: MSG.AUTHORIZATION_SCOPE, scope: 'read-only' })), true);
  assert.equal(isSubscribedMessage(subscription, JSON.stringify({ type: MSG.IAS, value: 130 })), false);
  assert.equal(isSubscribedMessage(subscription, JSON.stringify({ value: 130, type: MSG.LANDING })), true, 'type position in the payload does not matter');
  assert.equal(isSubscribedMessage(subscription, 'not json'), false);
  assert.equal(isSubscribedMessage(null, JSON.stringify({ type: MSG.IAS })), true, 'unsubscribed sockets keep the full stream');

  const pairing = createDevicePairingManager();
  const headers = { Origin: 'http://127.0.0.1:8100', Cookie: approveBrowser(pairing, false) };
  const wss = createWsServer({
    wsPort: 0, devicePairing: pairing,
    Debug: { log() {} },
    onClientConnected(socket) {
      // Connection-time state goes through the same filter as broadcasts.
      socket.send?.(JSON.stringify({ type: MSG.IAS, value: 250 }));
      socket.send?.(JSON.stringify({ type: MSG.FLIGHT_PLAN, origin: 'YSSY', destination: 'YMML' }));
    },
    onClientMessage() {},
  }) as {
    address: () => { port: number };
    clients: Set<{ terminate: () => void }>;
    close: (cb?: (error?: Error) => void) => void;
  };
  t.after(async () => {
    for (const socket of wss.clients) socket.terminate();
    await closeServer(wss);
  });
  await once(wss as unknown as import('node:events').EventEmitter, 'listening');
  const port = wss.address().port;

  const rejected = new WebSocket(`ws://127.0.0.1:${port}/?subscribe=ias`, { headers });
  const rejectionStatus = await new Promise<number>((resolve) => {
    rejected.on('unexpected-response', (_req, res) => { resolve(res.statusCode || 0); res.resume(); });
    rejected.on('error', () => {});
  });
  assert.equal(rejectionStatus, 400);

  const client = new WebSocket(`ws://127.0.0.1:${port}/?subscribe=flightPlan,landing`, { headers });
  const received: Record<string, unknown>[] = [];
  client.on('message', (data) => { received.push(JSON.parse(data.toString())); });
  await once(client, 'open');
  const broadcast = createBroadcast({ wss: wss as any, eventBus: { emit() {} }, Debug: { log() {} } });
  broadcast({ type: MSG.VS, value: -700 });
  broadcast({ type: MSG.LANDING, vs_fpm: -150, grade: 'GOOD' });
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.deepEqual(received.map((message) => message.type), [MSG.AUTHORIZATION_SCOPE, MSG.FLIGHT_PLAN, MSG.LANDING]);
  assert.equal(received[0].scope, 'read-only');
  client.close();
});


test('toolbar briefing uses a closed field list even when the incoming structure changes', () => {
  const toolbar = { __ffLoopbackClient: true, __ffToolbarPresetClient: true };
  const core = { type: MSG.FLIGHT_PLAN, origin: 'YSSY', destination: 'YMML' };
  const summary = {
    ...core, alternate: 'YMAV', departureRunway: '16R', arrivalRunway: '27', aircraft: 'B738',
    procedures: { sid: 'DEENA7', star: 'LIZZI2' }, cruiseAltFl: 'FL350', cruiseMach: '0.78',
    weightUnit: 'kg', fuelLbs: 7100, fuel: { trip: 4200, reserve: 1250 }, weights: { takeoff: 66000 },
    eteSeconds: 4500, performance: { routeDistance: 392 }, costIndex: 0,
  };
  const extra = { note: 'private', future: { email: 'private' } };
  assert.deepEqual(projectServerMessageForClient(toolbar, {
    ...summary, ...extra, username: 'private', registration: 'VH-ABC', callsign: 'QFA421', flightNumber: '421',
    route: 'SY H65 RAZZI Q29 ML', icaoFlightPlan: 'RMK/PRIVATE', navlog: [{ ident: 'ML' }],
    weather: { originMetar: 'private' }, aircraftName: 'private', fetchedAt: 1795212030000,
    procedures: { ...summary.procedures, ...extra }, fuel: { ...summary.fuel, ...extra },
    weights: { ...summary.weights, ...extra, passengers: 100 }, performance: { ...summary.performance, ...extra },
  }), summary);
  assert.deepEqual(projectServerMessageForClient(toolbar, {
    ...core, procedures: ['private'], aircraft: { name: 'private' }, alternate: 1234, departureRunway: 'private',
    cruiseAltFl: 'contact me', cruiseMach: ['0.80'], costIndex: true, eteSeconds: 'private',
    weightUnit: 'kg', fuel: { reserve: ['500'], taxi: { toString: 'private' } }, performance: { routeDistance: Infinity },
    weights: null, navlog: { fixes: [] },
  }), { ...core, weightUnit: 'kg' });
  assert.deepEqual(projectServerMessageForClient(toolbar, { ...core, origin: { code: 'YSSY' } }),
    { type: MSG.FLIGHT_PLAN, cleared: true });
});

test('live messages and replay restrict voice, SimBrief and storage details by client', { timeout: 5000 }, async (t) => {
  const { toolbarPresetToken } = require('../../core/toolbar/toolbar-presets');
  const configuration = { shortcut: 'Ctrl+Space', enabled: true, available: true, profileKey: '' };
  const partial = {
    type: MSG.VOICE_STATUS, updatedAt: 100, status: 'listening', statusText: 'Listening',
    transcript: 'set heading two', lastCommand: '', ...configuration,
  };
  const final = {
    ...partial, updatedAt: 200, status: 'unmatched', transcript: 'set heading two seven',
    statusText: 'Interpreted as heading 27', lastCommand: 'Heading 27',
  };
  const mapPlan = {
    type: MSG.FLIGHT_PLAN, origin: 'YSSY', destination: 'YMML', departureRunway: '16R', arrivalRunway: '27',
    generatedAt: 1795212000, mapTargetOverrides: ['origin'],
  };
  const briefing = {
    ...mapPlan, callsign: 'QFA421', registration: 'VH-ABC', icaoFlightPlan: '(FPL-QFA421-IS ... RMK/TRAINING)',
    navlog: [{ ident: 'RAZZI' }], route: 'SY H65 RAZZI Q29 ML', fetchedAt: 1795212030000,
  };
  const desktopPlan = { ...briefing, username: 'example-pilot' };
  const settings = {
    type: MSG.APP_SETTINGS, settings: { aircraft: { profile: 'auto' } },
    storage: { flightLogsDir: 'C:/Fixture/Logs', flightLogsExists: true, flightLogsFileCount: 4, flightLogsTotalBytes: 1024 },
  };
  const pairing = createDevicePairingManager();
  let snapshot: Record<string, unknown>[];
  const wss = createWsServer({
    wsPort: 0, wsAuthToken: 'desktop', remoteAccessEnable: true,
    remoteAircraftControlEnable: true, devicePairing: pairing,
    Debug: { log() {} }, onClientConnected() {},
    onClientMessage(socket, msg) {
      if (msg.type === 'requestState') {
        for (const message of snapshot) socket.send?.(JSON.stringify(message));
      }
    },
  }) as any;
  t.after(async () => {
    for (const socket of wss.clients) socket.terminate();
    await closeServer(wss);
  });
  await once(wss, 'listening');
  const broadcast = createBroadcast({ wss, eventBus: { emit() {} }, Debug: { log() {} } });
  const local = '127.0.0.1';
  const lan = '192.168.1.25';
  const subscribe = 'subscribe=voiceStatus,flightPlan,appSettings,diskWarning,flightRecording,aircraftProfile';
  for (const [host, query, scope, localApp] of [
    [lan, '', 'read-only', false],
    [lan, subscribe, 'aircraft-control', false],
    [lan, 'token=desktop', 'read-only', false],
    [local, subscribe, 'read-only', false],
    [local, 'token=desktop', 'full-control', true],
    [local, `toolbarPresetToken=${toolbarPresetToken('desktop')}`, 'toolbar-presets', true],
    [local, `${subscribe},toolbarPresetState&toolbarPresetToken=${toolbarPresetToken('desktop')}`, 'toolbar-presets', true],
  ] as const) {
    const client = new WebSocket(`ws://127.0.0.1:${wss.address().port}/?${query}`, {
      headers: { Host: `${host}:${wss.address().port}`, Origin: `http://${host}:8100`,
        Cookie: localApp ? '' : approveBrowser(pairing, scope === 'aircraft-control') },
    });
    const receive = async () => JSON.parse((await once(client, 'message'))[0].toString());
    assert.equal((await receive()).scope, scope);
    const live = (...messages: Record<string, unknown>[]) => {
      const result = receive();
      for (const message of messages) broadcast(message);
      return result;
    };
    const replay = (...messages: Record<string, unknown>[]) => {
      snapshot = messages;
      const result = receive();
      client.send(JSON.stringify({ type: 'requestState' }));
      return result;
    };
    const shared = { type: MSG.VOICE_STATUS, ...(localApp ? configuration : {}) };
    assert.deepEqual(await live(partial), { ...shared, updatedAt: 100, status: 'listening' });
    assert.deepEqual(await replay(final), { ...shared, updatedAt: 200, status: 'unmatched' });
    const desktop = localApp && scope === 'full-control';
    const button = { id: 'user.preset.night', label: 'Night cockpit', group: 'presets', kind: 'preset', input: { kind: 'none' } };
    const personalAliases = { 'going dark': { command: button.id } };
    const aircraftCommands = { commands: [], localCommands: [button], personalAliases };
    const profile = { type: MSG.AIRCRAFT_PROFILE, profile: { id: 'fixture' }, controlCapabilities: { aircraftCommands } };
    for (const reply of [await live(profile), await replay(profile)]) {
      const catalogue = reply.controlCapabilities.aircraftCommands;
      assert.deepEqual(catalogue.localCommands, desktop || scope === 'aircraft-control' ? [button] : undefined);
      assert.deepEqual(catalogue.personalAliases, desktop ? personalAliases : undefined);
    }
    const warning = {
      type: MSG.DISK_WARNING, level: 'critical', freeDiskGb: 1.25, minFreeGb: 2, resumeFreeGb: 3,
      message: 'Low disk space: 1.25 GB free', fileName: 'private.csv', rowsWritten: 481,
    };
    const failed = {
      type: MSG.FLIGHT_RECORDING, status: 'failed', error: warning.message, recordingSessionId: 'current',
      sizeBytes: 24105, fileName: warning.fileName, rowsWritten: warning.rowsWritten,
    };
    const publicFailure = {
      type: MSG.FLIGHT_RECORDING, status: 'failed', recordingSessionId: 'current',
      error: 'Recording failed. Check FlightFabric on your PC.',
    };
    if (scope === 'toolbar-presets') {
      // A toolbar never receives diskWarning, even when requesting it.
      assert.deepEqual(await live(warning, failed), publicFailure);
      assert.deepEqual(await replay(warning, failed), publicFailure);
    } else {
      const expectedWarning = desktop ? warning : {
        type: MSG.DISK_WARNING, level: 'critical', message: 'Check free disk space on the FlightFabric PC.',
      };
      assert.deepEqual(await live(warning), expectedWarning);
      assert.deepEqual(await replay(warning), expectedWarning);
      assert.deepEqual(await live(failed), desktop ? failed : publicFailure);
      assert.deepEqual(await replay(failed), desktop ? failed : publicFailure);
    }
    const toolbarPlan = { type: MSG.FLIGHT_PLAN, origin: 'YSSY', destination: 'YMML', departureRunway: '16R', arrivalRunway: '27' };
    const expectedPlan = desktop ? desktopPlan : localApp ? toolbarPlan : mapPlan;
    assert.deepEqual(await live(desktopPlan), expectedPlan);
    assert.deepEqual(await replay({ username: desktopPlan.username, ...briefing }), expectedPlan);
    const cleared = { type: MSG.FLIGHT_PLAN, cleared: true };
    assert.deepEqual(await replay({ ...cleared, username: '' }), desktop ? { ...cleared, username: '' } : cleared);
    if (scope === 'toolbar-presets') {
      // The allowed message must arrive first, with or without an explicit subscription.
      const position = { type: MSG.POSITION, lat: -33.94, lon: 151.18 };
      assert.deepEqual(await live(settings, position, cleared), cleared);
      assert.deepEqual(await replay(settings, position, cleared), cleared);
      client.close();
      continue;
    }
    const projected = await replay(settings);
    assert.deepEqual(await live(settings), projected);
    if (desktop) assert.deepEqual(projected.storage, settings.storage);
    else {
      assert.match(projected.storage.flightLogsDir, /Stored on this PC/);
      for (const key of ['flightLogsExists', 'flightLogsFileCount', 'flightLogsTotalBytes']) {
        assert.equal(key in projected.storage, false);
      }
    }
    client.close();
  }
});

test('toolbar handshake grants preset-only access and projects command results without desktop secrets', async (t) => {
  const { toolbarPresetToken } = require('../../core/toolbar/toolbar-presets');
  const flags = [];
  const wss = createWsServer({ wsPort: 0, wsAuthToken: 'desktop-secret', remoteAccessEnable: true,
    remoteAircraftControlEnable: true,
    Debug: { log() {} }, onClientMessage() {},
    onClientConnected(socket) {
      flags.push([socket.__ffToolbarPresetClient, socket.__ffPrivilegedClient, socket.__ffAircraftControlClient]);
      socket.send?.(JSON.stringify({ type: MSG.APP_SETTINGS, settings: {} }));
      socket.send?.(JSON.stringify({ type: MSG.PHASE, value: 'cruise' }));
      socket.send?.(JSON.stringify({ type: MSG.AIRCRAFT_COMMAND_RESULT, requestId: 'preset-1',
        ok: true, commandId: 'configuration.apu.start', code: 'sent_unconfirmed', diagnosticPath: 'C:\\private\\secret.txt' }));
    },
  }) as any;
  t.after(async () => { for (const socket of wss.clients) socket.terminate(); await closeServer(wss); });
  await once(wss, 'listening');
  for (const token of [toolbarPresetToken('desktop-secret'), 'wrong-token', '']) {
    const valid = token === toolbarPresetToken('desktop-secret');
    const extra = valid ? '&aircraftControlToken=paired-secret&token=desktop-secret' : '';
    const client = new WebSocket(`ws://127.0.0.1:${wss.address().port}/?subscribe=aircraftCommandResult,appSettings&toolbarPresetToken=${token}${extra}`, {
      headers: { Origin: 'http://127.0.0.1:8100' },
    });
    if (!valid) {
      await assert.rejects(once(client, 'open'), /401/);
      continue;
    }
    const messages = [];
    client.on('message', payload => messages.push(JSON.parse(payload.toString())));
    await once(client, 'open'); await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(messages[0].scope, 'toolbar-presets');
    assert.deepEqual(messages.map(message => message.type), [MSG.AUTHORIZATION_SCOPE, MSG.AIRCRAFT_COMMAND_RESULT],
      'the initial snapshot excludes both forbidden settings and unrequested phase');
    assert.deepEqual(flags.at(-1), [true, false, false]);
    assert.equal(messages[1].requestId, 'preset-1');
    assert.equal(messages[1].code, 'sent_unconfirmed');
    assert.equal(JSON.stringify(messages).includes('private'), false);
    client.close();
  }
});
