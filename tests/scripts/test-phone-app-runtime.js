'use strict';

// Exercise the isolated prototype with a test-only config substitute.
// test-phone-voice-disabled.js covers the actual shipped configuration.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const https = require('node:https');
const { createHash } = require('node:crypto');
const { EventEmitter, once } = require('node:events');
const WebSocket = require('ws');
const { getRepoScratchPath } = require('./repo-scratch');
const { resolveBackendRuntimeFile: runtime } = require('./backend-runtime-paths');

test('the isolated phone prototype authorizes one command per finished recording', { timeout: 60000 }, async t => {
  const scratch = getRepoScratchPath('phone-app-runtime');
  fs.mkdirSync(scratch, { recursive: true });
  const home = fs.mkdtempSync(path.join(scratch, 'run-'));
  for (const [key, value] of Object.entries({
    HOME: home, USERPROFILE: home, APPDATA: path.join(home, 'AppData', 'Roaming'),
    LOCALAPPDATA: path.join(home, 'AppData', 'Local'), XDG_CONFIG_HOME: path.join(home, '.config'),
    FLIGHT_FABRIC_SKIP_WINDOWS_KNOWN_DOCUMENTS: '1', REMOTE_ACCESS_ENABLE: '1',
    REMOTE_AIRCRAFT_CONTROL_ENABLE: '1', RECORDING_AUTO_START: '0', UPDATE_CHECKS_ENABLED: '0',
  })) process.env[key] = value;
  for (const key of ['HOMEDRIVE', 'HOMEPATH', 'OneDrive', 'ONEDRIVE', 'OneDriveConsumer', 'OneDriveCommercial']) delete process.env[key];
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));

  const storage = require(runtime('utils', 'storage-paths.js'));
  const settingsFile = storage.getSettingsFilePath();
  assert(!path.relative(home, settingsFile).startsWith('..'), 'never touch real user settings');
  fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
  fs.writeFileSync(settingsFile, JSON.stringify({ phoneApp: { enabled: true },
    network: { remoteAccess: true, remoteAircraftControl: true, updateChecks: false }, recording: { autoStart: false } }));

  // Exercise Bonjour's real probes and address records, without multicasting.
  const os = require('node:os');
  t.mock.method(os, 'hostname', () => 'Personal-PC');
  t.mock.method(os, 'networkInterfaces', () => ({
    'Wi-Fi': [{ family: 'IPv4', address: '192.168.1.50', internal: false, mac: '02:00:00:00:00:01' }],
    VPN: [{ family: 'IPv4', address: '10.55.21.204', internal: false, mac: '02:00:00:00:00:02' }],
  }));
  const probes = [];
  const packets = [];
  const bonjourPath = require.resolve('bonjour-service', { paths: [path.dirname(runtime('core', 'phone', 'phone-app.js'))] });
  const mdns = require.resolve('multicast-dns', { paths: [path.dirname(bonjourPath)] });
  require.cache[mdns] = { id: mdns, filename: mdns, loaded: true, exports: () => Object.assign(new EventEmitter(), {
    query(name, type, callback) { probes.push(name); callback(); },
    respond(packet, callback) { packets.push(packet); callback?.(); },
    destroy(callback) { callback?.(); },
  }) };
  // Exercise production LAN authorization while binding fixtures to loopback.
  const servers = [];
  const listen = http.Server.prototype.listen;
  t.mock.method(http.Server.prototype, 'listen', function(port, _host, callback) {
    servers.push(this);
    return listen.call(this, port, '127.0.0.1', callback);
  });
  const secureListen = https.Server.prototype.listen;
  t.mock.method(https.Server.prototype, 'listen', function(options, callback) {
    return secureListen.call(this, { ...options, host: '127.0.0.1' }, callback);
  });

  const shutdown = new AbortController();
  const sockets = [];
  let markReady;
  const ready = new Promise(resolve => { markReady = resolve; });
  const configPath = require.resolve(runtime('core', 'config.js'));
  const config = require(configPath);
  assert.equal(config.http.phoneAppEnable, false, 'a saved opt-in cannot activate the native prototype');
  require.cache[configPath].exports = { ...config, http: { ...config.http, phoneAppEnable: true } };
  t.after(() => { require.cache[configPath].exports = config; });
  const { runSimbridgeCore } = require(runtime('core', 'simbridge-core.js'));
  let bootstrap;
  const work = runSimbridgeCore({ wsPort: 0, httpPort: 0, shutdownSignal: shutdown.signal,
    desktopOrigin: 'http://127.0.0.1:8000', onDesktopBootstrap: payload => { bootstrap = payload; },
    provider: { capabilities: { isMock: true, enableLandingRunner: false },
      start: async () => markReady(), stop: async () => {},
      nextFrame: () => new Promise(() => {}) } });
  const stopped = work.then(() => ({ ok: true }), error => ({ ok: false, error }));
  t.after(async () => {
    for (const socket of sockets) socket.terminate();
    shutdown.abort('phone_app_runtime_check');
    const result = await stopped;
    if (!result.ok) throw result.error;
  });
  await Promise.race([ready, stopped.then(result => { throw result.error || new Error('Stopped before ready'); })]);

  assert.equal(servers.length, 2, 'the phone listener is TLS; HTTP and telemetry stay as before');
  const [wsPort, httpPort] = servers.map(server => server.address().port);
  const base = `http://127.0.0.1:${httpPort}`;
  const publicBootstrap = await (await fetch(`${base}/api/bootstrap`)).json();
  assert.equal(publicBootstrap.wsAuthToken, '', 'even native loopback requests cannot acquire the desktop credential');
  assert.equal(publicBootstrap.phoneAppSupported, undefined);
  assert.equal(publicBootstrap.pairingRequired, true);
  assert.equal(bootstrap.phoneAppSupported, true, 'the desktop window learns it can relay phone speech');
  const browserBootstrap = await (await fetch(`${base}/api/bootstrap`, { headers: { Origin: base } })).json();
  assert.equal(browserBootstrap.phoneAppSupported, undefined, 'browsers never relay phone speech');
  const token = bootstrap.wsAuthToken;
  async function setup(body) {
    const response = await fetch(`${base}/api/phone-app`, { method: body ? 'POST' : 'GET',
      headers: { 'X-FlightFabric-Token': token }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { code: response.status, body: await response.json() };
  }
  assert.equal((await fetch(`${base}/api/phone-app`, { headers: { Origin: base } })).status, 403, 'browsers cannot read setup');
  let status;
  for (let attempt = 0; attempt < 200 && !(status = (await setup()).body).enabled; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.equal(status.enabled, true, 'the isolated test listener started');
  for (let i = 0; i < 200 && !packets.length; i++) await new Promise(resolve => setTimeout(resolve, 25));
  assert.ok(probes.length && packets.length, 'the phone can discover the service before pairing');
  assert.doesNotMatch(JSON.stringify([probes, packets]), /Personal-PC|10\.55\.21\.204/);
  const service = packets[0].find(record => record.type === 'SRV');
  assert.match(service.name, /^FlightFabric [a-f0-9]{8}\._flightfabric\._tcp\.local$/);
  assert.equal(service.data.port, status.port);
  assert.deepEqual(packets[0].filter(record => record.type === 'A').map(record => record.data), ['192.168.1.50']);
  const txt = packets[0].find(record => record.type === 'TXT').data.toString();
  assert.match(txt, /a=192\.168\.1\.50/);
  assert.doesNotMatch(txt, /Personal-PC|10\.55\.21\.204/);

  function collect(socket) {
    socket.messages = []; socket.frames = [];
    socket.on('error', () => {});
    socket.on('message', (data, binary) => (binary ? socket.frames : socket.messages).push(binary ? data : JSON.parse(data.toString())));
    sockets.push(socket);
    return socket;
  }
  async function reply(socket, predicate) {
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      const message = socket.messages.find(predicate);
      if (message) return message;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    throw new Error('Expected reply did not arrive');
  }

  const offer = await setup({ action: 'pair' });
  const prefix = 'FlightFabric pair?';
  assert.ok(offer.body.pairing.link.startsWith(prefix));
  const fields = new URLSearchParams(offer.body.pairing.link.slice(prefix.length));
  const phone = collect(new WebSocket(`wss://127.0.0.1:${fields.get('p')}/app/v1`, { rejectUnauthorized: false }));
  await once(phone, 'open');
  const certificate = phone._socket.getPeerCertificate(true).raw;
  assert.equal(createHash('sha256').update(certificate).digest('base64url'), fields.get('fp'), 'the code pins this listener');
  phone.send(JSON.stringify({ type: 'pair', v: 1, offer: fields.get('t'), name: 'Pixel', platform: 'android' }));
  const welcome = await reply(phone, message => message.type === 'welcome');
  assert.equal(welcome.pc.name, 'Personal-PC');

  const desktopHost = collect(new WebSocket(`ws://127.0.0.1:${httpPort}/phone-app/host?token=${token}`,
    { origin: 'http://127.0.0.1:8000' }));
  await once(desktopHost, 'open');
  desktopHost.send(JSON.stringify({ kind: 'availability', available: true, message: '' }));
  await reply(phone, message => message.type === 'voice.availability' && message.available);

  const desktop = collect(new WebSocket(`ws://127.0.0.1:${wsPort}/?token=${token}`));
  await once(desktop, 'open');
  assert.equal((await reply(desktop, message => message.type === 'authorizationScope')).scope, 'full-control');
  const command = (requestId, phoneVoiceSessionId) => JSON.stringify({ type: 'executeAircraftCommand', requestId,
    phoneVoiceSessionId, commandId: 'autopilot.heading.set', input: { value: 270 } });
  desktop.send(command('unknown-recording', 'a'.repeat(32)));
  assert.match((await reply(desktop, message => message.requestId === 'unknown-recording')).error, /session expired/);

  phone.send(JSON.stringify({ type: 'voice.start', ref: 1 }));
  const start = await reply(desktopHost, message => message.kind === 'start');
  desktopHost.send(JSON.stringify({ kind: 'ready', id: start.id }));
  await reply(phone, message => message.type === 'voice.ready');
  const frame = Buffer.alloc(20 + 3200);
  Buffer.from(start.id, 'hex').copy(frame);
  phone.send(frame, { binary: true });
  phone.send(JSON.stringify({ type: 'voice.finish', session: start.id, chunks: 1 }));
  await reply(desktopHost, message => message.kind === 'finish');

  // Pairing for browser controls does not make a LAN client privileged.
  const request = await (await fetch(`${base}/api/device-pairing/request`, {
    method: 'POST', headers: { 'X-Flight-Fabric-Pairing': '1' } })).json();
  desktop.send(JSON.stringify({ type: 'approveDevicePairingRequest', requestId: request.requestId,
    confirmationCode: request.confirmationCode, approvalId: 'browser', allowControls: true }));
  await reply(desktop, message => message.type === 'devicePairingApprovalResult');
  const cookie = (await fetch(`${base}/api/device-pairing/status?requestId=${request.requestId}`)).headers.get('set-cookie').split(';')[0];
  const browser = collect(new WebSocket(`ws://127.0.0.1:${wsPort}/`, { origin: base, headers: { Cookie: cookie } }));
  await once(browser, 'open');
  assert.equal((await reply(browser, message => message.type === 'authorizationScope')).scope, 'aircraft-control');
  browser.send(command('browser-claim', start.id));
  const claimed = await reply(browser, message => message.requestId === 'browser-claim');
  assert.equal(claimed.ok, false);
  assert.equal(claimed.error, 'Aircraft control request failed.', 'paired clients keep the sanitized error envelope');

  desktop.send(command('phone-command', start.id));
  const accepted = await reply(desktop, message => message.requestId === 'phone-command');
  assert.doesNotMatch(String(accepted.error || ''), /session expired/, 'the finished recording authorizes its command');
  desktop.send(command('phone-command-again', start.id));
  assert.match((await reply(desktop, message => message.requestId === 'phone-command-again')).error, /session expired/,
    'each recording authorizes one command');
});
