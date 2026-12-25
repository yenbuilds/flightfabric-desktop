import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { once } from 'node:events';
import { X509Certificate, createHash } from 'node:crypto';
import { createPhoneAppService, type PhoneAppAdvertisement } from '../../core/phone/phone-app';
import { createPhoneAppDeviceStore, loadPhoneAppIdentity, resetPhoneAppTrust, type PhoneAppIdentity } from '../../core/phone/phone-app-trust';
import { createFixedSource, resetTimeSource } from '../../core/time-source';
const WebSocket = require('ws');
const TOKEN = 'fixture-desktop-session';

function pairingFields(code: string) {
  const prefix = 'FlightFabric pair?';
  assert.ok(code.startsWith(prefix), 'the pairing offer is plain scanner text');
  assert.equal(URL.canParse(code), false, 'the OS must not route a pairing offer to a URL handler');
  return new URLSearchParams(code.slice(prefix.length));
}

function scratch(prefix: string) {
  fs.mkdirSync('.tmp', { recursive: true });
  return fs.mkdtempSync(path.resolve('.tmp', prefix));
}
// One real identity (Windows DPAPI on Windows) shared by the service fixtures.
let sharedIdentity: Promise<PhoneAppIdentity> | null = null;
let sharedDirectory = '';
function fixtureIdentity() {
  if (!sharedIdentity) {
    sharedDirectory = scratch('phone-app-identity-');
    sharedIdentity = loadPhoneAppIdentity(sharedDirectory);
  }
  return sharedIdentity;
}
after(() => { if (sharedDirectory) fs.rmSync(sharedDirectory, { recursive: true, force: true }); });

type Collected = { socket: any; messages: any[]; frames: Buffer[] };
function collect(socket: any): Collected {
  const collected: Collected = { socket, messages: [], frames: [] };
  socket.on('error', () => {});
  socket.on('message', (data: Buffer, binary: boolean) => {
    if (binary) collected.frames.push(Buffer.from(data));
    else collected.messages.push(JSON.parse(data.toString('utf8')));
  });
  return collected;
}
async function waitFor<T>(read: () => T | undefined | null | false, label: string, ms = 4000): Promise<T> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const value = read();
    if (value) return value as T;
    // setImmediate yields to socket I/O and is not replaced by mocked timers.
    await new Promise(resolve => setImmediate(resolve));
  }
  throw new Error(`Timed out waiting for ${label}`);
}
const message = (client: Collected, type: string, from = 0) => waitFor(
  () => client.messages.slice(from).find(entry => entry.type === type || entry.kind === type), type);

function appFrame(session: string, sequence: number, samples: number[]) {
  const bytes = Buffer.alloc(20 + samples.length * 2);
  Buffer.from(session, 'hex').copy(bytes, 0);
  bytes.writeUInt32LE(sequence, 16);
  samples.forEach((sample, index) => bytes.writeInt16LE(sample, 20 + index * 2));
  return bytes;
}

async function fixture(t: import('node:test').TestContext, options: Partial<Parameters<typeof createPhoneAppService>[0]> = {}) {
  const directory = scratch('phone-app-test-');
  const identity = await fixtureIdentity();
  const adverts: Array<PhoneAppAdvertisement & { stopped?: boolean }> = [];
  const saved: boolean[] = [];
  // Requests arrive only after the service below exists.
  const server = http.createServer((req, res) => {
    if (!service.handleHttp(req, res)) { res.writeHead(404); res.end(); }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const httpPort = (server.address() as import('node:net').AddressInfo).port;
  const service = createPhoneAppService({
    httpServer: server, port: 0, bindHost: '127.0.0.1', getIps: () => ['192.168.1.50'], directory, token: TOKEN,
    desktopOrigin: 'http://127.0.0.1:8000',
    identityLoader: async () => identity, pcName: 'Test PC',
    advertise: (advertisement) => {
      const entry: PhoneAppAdvertisement & { stopped?: boolean } = { ...advertisement };
      adverts.push(entry);
      return { stop: () => { entry.stopped = true; } };
    },
    saveEnabled: (enabled) => { saved.push(enabled); },
    ...options,
  });
  const sockets: any[] = [];
  t.after(async () => {
    for (const socket of sockets) socket.terminate();
    await service.dispose();
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    fs.rmSync(directory, { recursive: true, force: true });
  });
  async function api(body?: unknown, token = TOKEN, headers: Record<string, string> = {}) {
    const response = await fetch(`http://127.0.0.1:${httpPort}/api/phone-app`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { ...(token ? { 'X-FlightFabric-Token': token } : {}), ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { code: response.status, body: await response.json() as any };
  }
  async function host() {
    const socket = new WebSocket(`ws://127.0.0.1:${httpPort}/phone-app/host?token=${TOKEN}`, { origin: 'http://127.0.0.1:8000' });
    sockets.push(socket);
    const collected = collect(socket);
    await once(socket, 'open');
    return collected;
  }
  // Mirrors the app: accept the certificate only if it matches the pin.
  async function app(headers: Record<string, string> = {}) {
    const socket = new WebSocket(`wss://127.0.0.1:${service.status().port}/app/v1`, { rejectUnauthorized: false, headers });
    sockets.push(socket);
    const collected = collect(socket);
    await once(socket, 'open');
    const raw = socket._socket.getPeerCertificate(true).raw as Buffer;
    assert.equal(createHash('sha256').update(raw).digest('base64url'), identity.fingerprint, 'the phone pins this PC');
    return collected;
  }
  async function pairedApp(name = 'Pixel', replaces?: { deviceId: string; secret: string }) {
    const offer = await api({ action: 'pair' });
    const token = pairingFields(offer.body.pairing.link).get('t');
    const phone = await app();
    phone.socket.send(JSON.stringify({ type: 'pair', v: 1, offer: token, name, platform: 'android', replaces }));
    const paired = await message(phone, 'paired');
    await message(phone, 'welcome');
    return { phone, deviceId: paired.deviceId as string, secret: paired.secret as string };
  }
  return { service, api, host, app, pairedApp, adverts, saved, identity, directory, httpPort };
}

async function readyVoice(f: Awaited<ReturnType<typeof fixture>>) {
  assert.equal((await f.api({ action: 'enable' })).code, 200);
  const desktop = await f.host();
  desktop.socket.send(JSON.stringify({ kind: 'availability', available: true, message: '' }));
  const { phone, deviceId, secret } = await f.pairedApp();
  await waitFor(() => phone.messages.find(entry => entry.type === 'voice.availability' && entry.available === true)
    || (phone.messages.find(entry => entry.type === 'welcome')?.voice?.available === true), 'voice availability');
  return { desktop, phone, deviceId, secret };
}
async function startRecording(desktop: Collected, phone: Collected, ref = 1) {
  const from = desktop.messages.length;
  phone.socket.send(JSON.stringify({ type: 'voice.start', ref }));
  const start = await message(desktop, 'start', from);
  desktop.socket.send(JSON.stringify({ kind: 'ready', id: start.id }));
  const ready = await waitFor(() => phone.messages.find(entry => entry.type === 'voice.ready' && entry.ref === ref), 'voice.ready');
  assert.equal(ready.session, start.id);
  return start.id as string;
}

async function queuedCommand(service: ReturnType<typeof createPhoneAppService>, desktop: Collected, phone: Collected, ref: number) {
  const session = await startRecording(desktop, phone, ref);
  const from = desktop.messages.length;
  phone.socket.send(appFrame(session, 0, [1, 2]));
  phone.socket.send(JSON.stringify({ type: 'voice.finish', session, chunks: 1 }));
  assert.equal((await message(desktop, 'finish', from)).id, session);
  // The command queue keeps this callback while it waits to write.
  const grant = service.authorizeDispatch(session);
  assert(grant && grant());
  return { session, grant };
}

test('the PC identity is a pinned self-signed certificate and phone secrets are stored as digests', async () => {
  const directory = scratch('phone-app-trust-');
  try {
    const identity = await loadPhoneAppIdentity(directory);
    const certificate = new X509Certificate(identity.cert);
    assert.equal(certificate.ca, false, 'never a certificate authority');
    assert.equal(certificate.verify(certificate.publicKey), true);
    assert.equal(certificate.publicKey.asymmetricKeyDetails?.namedCurve, 'prime256v1');
    assert.equal(identity.fingerprint, createHash('sha256').update(certificate.raw).digest('base64url'));
    const stored = JSON.parse(fs.readFileSync(path.join(directory, 'identity.json'), 'utf8'));
    if (process.platform === 'win32') {
      assert.equal(stored.key, undefined, 'Windows keeps the private key under DPAPI');
      assert.equal(typeof stored.protectedKey, 'string');
    }
    const again = await loadPhoneAppIdentity(directory);
    assert.deepEqual([again.id, again.fingerprint], [identity.id, identity.fingerprint], 'restarts keep the pinned identity');

    const devices = createPhoneAppDeviceStore(directory, identity.id);
    const added = devices.add('Pixel', 'android');
    assert(added);
    assert.equal(devices.authenticate(added.id, added.secret), true);
    assert.equal(devices.authenticate(added.id, added.secret + 'x'), false);
    assert.equal(devices.authenticate('f'.repeat(32), added.secret), false);
    const file = fs.readFileSync(path.join(directory, 'devices.json'), 'utf8');
    assert.equal(file.includes(added.secret), false, 'the bearer secret is never written');
    assert.equal(createPhoneAppDeviceStore(directory, identity.id).authenticate(added.id, added.secret), true, 'pairing survives restart');
    assert.deepEqual(createPhoneAppDeviceStore(directory, 'a'.repeat(16)).list(), [], 'another identity voids old pairings');
    assert.equal(devices.remove(added.id), true);
    assert.equal(devices.authenticate(added.id, added.secret), false);

    resetPhoneAppTrust(directory);
    const replaced = await loadPhoneAppIdentity(directory);
    assert.notEqual(replaced.fingerprint, identity.fingerprint, 'reset creates a new identity');
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('setup is local, token-protected and remembered only after the listener starts', async (t) => {
  const f = await fixture(t);
  assert.equal((await f.api(undefined, '')).code, 403);
  assert.equal((await f.api(undefined, 'wrong-token')).code, 403);
  assert.equal((await f.api(undefined, TOKEN, { Origin: 'http://192.168.1.20:8100' })).code, 403, 'LAN origins cannot manage pairing');
  assert.equal((await f.api(undefined, TOKEN, { Origin: 'http://127.0.0.1:9000' })).code, 403, 'another local website cannot manage pairing');
  const initial = await f.api();
  assert.equal(initial.code, 200);
  assert.equal(initial.body.enabled, false);
  assert.equal((await f.api({ action: 'pair' })).code, 409, 'no pairing code while off');

  const enabled = await f.api({ action: 'enable' });
  assert.equal(enabled.body.enabled, true);
  assert(enabled.body.port > 0);
  assert.deepEqual(f.saved, [true]);
  assert.equal(f.adverts.length, 1);
  assert.equal(f.adverts[0].port, enabled.body.port);
  assert.equal(f.adverts[0].host, `ff-${f.identity.id}.local`);
  assert.equal(f.adverts[0].name, `FlightFabric ${f.identity.id.slice(0, 8)}`);
  assert.deepEqual(f.adverts[0].txt, { v: '1', id: f.identity.id, a: '192.168.1.50' });
  assert.equal(enabled.body.pcName, 'Test PC', 'the PC keeps its own name');

  const offer = await f.api({ action: 'pair' });
  const fields = pairingFields(offer.body.pairing.link);
  assert.equal(fields.get('n'), f.adverts[0].name);
  assert.equal(fields.get('fp'), f.identity.fingerprint);
  assert.equal(fields.get('pc'), f.identity.id);
  assert.equal(fields.get('p'), String(enabled.body.port));
  assert.equal(fields.get('a'), '192.168.1.50');
  assert.equal((await f.api({ action: 'cancel-pair' })).body.pairing, null);

  const disabled = await f.api({ action: 'disable' });
  assert.equal(disabled.body.enabled, false);
  assert.deepEqual(f.saved, [true, false]);
  assert.equal(f.adverts[0].stopped, true, 'the Wi-Fi advertisement stops with the listener');
});

test('a one-time pairing code admits one phone, which later reconnects with its own secret', async (t) => {
  const f = await fixture(t);
  await f.api({ action: 'enable' });
  const offer = await f.api({ action: 'pair' });
  const token = pairingFields(offer.body.pairing.link).get('t');

  const phone = await f.app();
  phone.socket.send(JSON.stringify({ type: 'pair', v: 1, offer: token, name: 'Pixel\u0007 8', platform: 'android' }));
  const paired = await message(phone, 'paired');
  const welcome = await message(phone, 'welcome');
  assert.equal(welcome.pc.id, f.identity.id);
  assert.equal(welcome.pc.name, 'Test PC', 'the paired phone learns the PC name after authentication');
  const status = (await f.api()).body;
  assert.equal(status.pairing, null, 'the code is used up');
  assert.deepEqual(status.devices.map((device: any) => [device.name, device.platform, device.connected]), [['Pixel  8', 'android', true]]);

  const replay = await f.app();
  replay.socket.send(JSON.stringify({ type: 'pair', v: 1, offer: token, name: 'Other' }));
  assert.equal((await message(replay, 'denied')).code, 'offer_expired');

  const wrong = await f.app();
  wrong.socket.send(JSON.stringify({ type: 'hello', v: 1, deviceId: paired.deviceId, secret: 'x'.repeat(43) }));
  assert.equal((await message(wrong, 'denied')).code, 'unknown_device');

  const version = await f.app();
  version.socket.send(JSON.stringify({ type: 'hello', v: 2, deviceId: paired.deviceId, secret: paired.secret }));
  assert.equal((await message(version, 'denied')).code, 'version');

  const again = await f.app();
  again.socket.send(JSON.stringify({ type: 'hello', v: 1, deviceId: paired.deviceId, secret: paired.secret }));
  await message(again, 'welcome');
  await once(phone.socket, 'close');

  await assert.rejects(f.app({ Origin: 'https://example.test' }), /403/, 'browser upgrades are refused');

  const silent = await f.app();
  silent.socket.send(Buffer.from([1, 2, 3]), { binary: true });
  const [code] = await once(silent.socket, 'close');
  assert.equal(code, 1008, 'audio before authentication closes the socket');

  const removed = await f.api({ action: 'remove', deviceId: paired.deviceId });
  assert.equal(removed.body.devices.length, 0);
  assert.equal((await message(again, 'denied')).code, 'removed');
});

test('a phone recording is relayed as PCM, authorizes one dispatch and loses its grant when the phone is removed', async (t) => {
  const f = await fixture(t);
  const { desktop, phone, deviceId } = await readyVoice(f);
  const session = await startRecording(desktop, phone, 7);

  phone.socket.send(appFrame(session, 0, [0, 16384, -32768, 32767]));
  await message(desktop, 'capturing');
  const frame = await waitFor(() => desktop.frames[0], 'relayed frame');
  assert.equal(frame.toString('ascii', 0, 32), session);
  assert.deepEqual([frame.readUInt32LE(32), frame.readUInt32LE(36), frame.readUInt32LE(40)], [0, 16000, 4]);
  assert.deepEqual([0, 1, 2, 3].map(index => frame.readFloatLE(44 + index * 4)), [0, 0.5, -1, 32767 / 32768]);

  assert.equal(f.service.authorizeDispatch(session), null, 'an unfinished recording cannot send a command');
  phone.socket.send(JSON.stringify({ type: 'voice.finish', session, chunks: 1 }));
  await message(desktop, 'finish');
  assert.equal(f.service.authorizeDispatch('b'.repeat(32)), null);
  const grant = f.service.authorizeDispatch(session);
  assert(grant, 'the finished recording authorizes its command');
  assert.equal(f.service.authorizeDispatch(session), null, 'the authorization is single-use');
  assert.equal(grant(), true);

  desktop.socket.send(JSON.stringify({ kind: 'status', id: session, status: 'sending', message: 'Sending heading 270…', transcript: 'heading two seven zero', done: false }));
  desktop.socket.send(JSON.stringify({ kind: 'status', id: session, status: 'sent', message: 'Sent heading 270.', transcript: 'heading two seven zero', done: true }));
  const done = await waitFor(() => phone.messages.find(entry => entry.type === 'voice.status' && entry.done), 'final status');
  assert.deepEqual([done.session, done.status, done.transcript], [session, 'sent', 'heading two seven zero']);
  assert.equal(grant(), false, 'a completed command cannot write again');

  const pending = await queuedCommand(f.service, desktop, phone, 8);
  await f.api({ action: 'remove', deviceId });
  assert.equal(pending.grant(), false, 'removing the phone stops any remaining simulator writes');
  assert.equal((await message(desktop, 'cancel')).id, pending.session);
});

test('cancellation revokes a queued command and late replies cannot affect the next press', async (t) => {
  const f = await fixture(t);
  const { desktop, phone } = await readyVoice(f);
  const first = await queuedCommand(f.service, desktop, phone, 1);
  phone.socket.send(JSON.stringify({ type: 'voice.cancel', ref: 1 }));
  assert.equal((await message(desktop, 'cancel')).id, first.session);
  assert.equal(first.grant(), false);

  const next = await queuedCommand(f.service, desktop, phone, 2);
  desktop.socket.send(JSON.stringify({ kind: 'status', id: first.session, status: 'sent', done: true }));
  desktop.socket.send(JSON.stringify({ kind: 'error', id: first.session, message: 'Late error' }));
  desktop.socket.send(JSON.stringify({ kind: 'status', id: next.session, status: 'sending' }));
  assert.equal((await message(phone, 'voice.status')).session, next.session);
  assert.equal(first.grant(), false, 'a new session on the same phone cannot revive an old grant');
  assert.equal(next.grant(), true);
});

test('a queued command expires at the recording deadline even before the timer runs', async (t) => {
  const f = await fixture(t);
  const { desktop, phone } = await readyVoice(f);
  const clock = createFixedSource();
  t.after(resetTimeSource);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { grant, session } = await queuedCommand(f.service, desktop, phone, 1);
  clock.advance(44_999);
  assert.equal(grant(), true);
  clock.advance(1);
  assert.equal(grant(), false);
  t.mock.timers.tick(45_000);
  assert.equal((await message(desktop, 'cancel')).id, session);
  assert.match((await message(phone, 'voice.error')).message, /too long/);
  t.mock.timers.reset();
  const next = await queuedCommand(f.service, desktop, phone, 2);
  assert.equal(next.grant(), true);
  assert.equal(grant(), false);
});

test('disconnecting either end revokes an already queued phone command', async (t) => {
  const f = await fixture(t);
  const { desktop, phone } = await readyVoice(f);
  const first = await queuedCommand(f.service, desktop, phone, 1);
  phone.socket.close();
  assert.equal((await message(desktop, 'cancel')).id, first.session);
  assert.equal(first.grant(), false);
  const { phone: other } = await f.pairedApp('iPhone');
  const next = await queuedCommand(f.service, desktop, other, 2);
  desktop.socket.close();
  assert.equal((await message(other, 'voice.error')).session, next.session);
  assert.equal(next.grant(), false);
});

test('reconnecting revokes the old grant before the previous socket finishes closing', async (t) => {
  const f = await fixture(t);
  const { desktop, phone, deviceId, secret } = await readyVoice(f);
  const first = await queuedCommand(f.service, desktop, phone, 1);
  phone.socket.pause();
  const replacement = await f.app();
  replacement.socket.send(JSON.stringify({ type: 'hello', v: 1, deviceId, secret }));
  await message(replacement, 'welcome');
  assert.equal(first.grant(), false);
  assert.equal((await message(desktop, 'cancel')).id, first.session);
  const next = await queuedCommand(f.service, desktop, replacement, 2);
  const closed = once(phone.socket, 'close');
  phone.socket.resume();
  await closed;
  assert.equal(next.grant(), true, 'the old socket closing cannot cancel its replacement');
});

test('busy, refused and late desktop replies leave the next recording usable', async (t) => {
  const f = await fixture(t);
  const { desktop, phone } = await readyVoice(f);
  const first = await startRecording(desktop, phone, 1);
  phone.socket.send(JSON.stringify({ type: 'voice.start', ref: 2 }));
  assert.match((await waitFor(() => phone.messages.find(entry => entry.type === 'voice.error' && entry.ref === 2), 'busy')).message, /current command/);

  // The desktop controller refuses, for example while its own PTT is held.
  desktop.socket.send(JSON.stringify({ kind: 'error', id: first, message: 'Voice control is busy.' }));
  const refused = await waitFor(() => phone.messages.find(entry => entry.type === 'voice.error' && entry.session === first), 'refusal');
  assert.equal(refused.message, 'Voice control is busy.');
  const before = phone.messages.length;
  // Late replies for the retired recording are ignored.
  desktop.socket.send(JSON.stringify({ kind: 'ready', id: first }));
  desktop.socket.send(JSON.stringify({ kind: 'status', id: first, status: 'sent', done: true }));
  // Markers prove both sockets' earlier messages were processed.
  desktop.socket.send(JSON.stringify({ kind: 'availability', available: true, message: '' }));
  phone.socket.send(appFrame(first, 0, [1, 2, 3]));
  const seen = once(phone.socket, 'pong');
  phone.socket.ping();
  await message(phone, 'voice.availability', before);
  await seen;
  assert.deepEqual(phone.messages.slice(before).map(entry => entry.type), ['voice.availability']);
  assert.equal(desktop.frames.length, 0);

  const second = await startRecording(desktop, phone, 3);
  assert.notEqual(second, first);
  phone.socket.send(appFrame(second, 1, [1]));
  await waitFor(() => phone.messages.find(entry => entry.type === 'voice.error' && entry.session === second), 'out-of-order frame');
  assert.equal((await message(desktop, 'cancel', 0)).id, first);
  await waitFor(() => desktop.messages.find(entry => entry.kind === 'cancel' && entry.id === second), 'cancel for malformed recording');
  assert.equal(f.service.authorizeDispatch(second), null);
});

test('a phone can give up before the PC is ready and talk again at once', async (t) => {
  const f = await fixture(t);
  const { desktop, phone } = await readyVoice(f);
  phone.socket.send(JSON.stringify({ type: 'voice.start', ref: 1 }));
  const first = await message(desktop, 'start');
  // The desktop has not answered yet, so the phone knows only its own ref.
  phone.socket.send(JSON.stringify({ type: 'voice.cancel', ref: 1 }));
  const second = await startRecording(desktop, phone, 2);
  assert.notEqual(second, first.id);
  assert.deepEqual(desktop.messages.filter(entry => entry.kind !== 'availability').map(entry => [entry.kind, entry.id]),
    [['start', first.id], ['cancel', first.id], ['start', second]]);

  // A cancel for the earlier recording leaves the current one alone.
  phone.socket.send(JSON.stringify({ type: 'voice.cancel', ref: 1 }));
  phone.socket.send(appFrame(second, 0, [1, 2]));
  phone.socket.send(JSON.stringify({ type: 'voice.finish', session: second, chunks: 1 }));
  assert.equal((await message(desktop, 'finish')).id, second);
});

test('the earlier v1 phone can ping and cancel a ready recording by session', async (t) => {
  const f = await fixture(t);
  const { desktop, phone } = await readyVoice(f);
  phone.socket.send(JSON.stringify({ type: 'ping' }));
  await message(phone, 'pong');
  const session = await startRecording(desktop, phone, 1);
  phone.socket.send(JSON.stringify({ type: 'voice.cancel', session }));
  assert.equal((await message(desktop, 'cancel')).id, session);
});

test('pairing again replaces the phone and forgetting the PC removes only that phone', async (t) => {
  const f = await fixture(t);
  await f.api({ action: 'enable' });
  const { phone: first, deviceId, secret } = await f.pairedApp('Pixel');
  const { phone: other } = await f.pairedApp('iPhone', { deviceId, secret: 'not-the-saved-credential' });
  const listed = async () => (await f.api()).body.devices.map((device: any) => [device.name, device.connected]);
  const replaced = once(first.socket, 'close');
  assert.deepEqual(await listed(), [['Pixel', true], ['iPhone', true]]);
  const { phone, deviceId: next } = await f.pairedApp('Pixel', { deviceId, secret });
  await replaced;
  assert.notEqual(next, deviceId);
  assert.deepEqual(await listed(), [['iPhone', true], ['Pixel', true]], 'one entry per phone');

  phone.socket.send(JSON.stringify({ type: 'unpair' }));
  await once(phone.socket, 'close');
  assert.deepEqual(await listed(), [['iPhone', true]]);
  assert.equal(other.socket.readyState, WebSocket.OPEN);
});

test('recordings are bounded to ten seconds and end when either side disconnects', async (t) => {
  const f = await fixture(t);
  const { desktop, phone } = await readyVoice(f);
  const session = await startRecording(desktop, phone, 1);
  const samples = new Array(8000).fill(0);
  for (let sequence = 0; sequence < 20; sequence++) phone.socket.send(appFrame(session, sequence, samples));
  await waitFor(() => desktop.frames.length === 20, 'ten seconds of audio');
  phone.socket.send(appFrame(session, 20, [0]));
  assert.match((await waitFor(() => phone.messages.find(entry => entry.type === 'voice.error' && entry.session === session), 'limit')).message, /10 seconds/);

  const next = await startRecording(desktop, phone, 2);
  phone.socket.close();
  await waitFor(() => desktop.messages.find(entry => entry.kind === 'cancel' && entry.id === next), 'cancel after phone disconnect');

  const { phone: other } = await f.pairedApp('iPhone');
  const third = await startRecording(desktop, other, 3);
  desktop.socket.close();
  const ended = await waitFor(() => other.messages.find(entry => entry.type === 'voice.error' && entry.session === third), 'desktop closed');
  assert.match(ended.message, /closed on the PC/);
  const availability = await waitFor(() => other.messages.find(entry => entry.type === 'voice.availability' && !entry.available), 'availability');
  assert.match(availability.message, /Open FlightFabric/);
  other.socket.send(JSON.stringify({ type: 'voice.start', ref: 4 }));
  assert.match((await waitFor(() => other.messages.find(entry => entry.type === 'voice.error' && entry.ref === 4), 'refused')).message, /Open FlightFabric/);
});

test('a desktop that never answers times out and the next press recovers', async (t) => {
  const f = await fixture(t);
  const { desktop, phone } = await readyVoice(f);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  phone.socket.send(JSON.stringify({ type: 'voice.start', ref: 1 }));
  const start = await message(desktop, 'start');
  t.mock.timers.tick(10_001);
  const timedOut = await waitFor(() => phone.messages.find(entry => entry.type === 'voice.error' && entry.ref === 1), 'timeout');
  assert.match(timedOut.message, /did not start/);
  assert(desktop.messages.find(entry => entry.kind === 'cancel' && entry.id === start.id));
  t.mock.timers.reset();
  const recovered = await startRecording(desktop, phone, 2);
  assert.notEqual(recovered, start.id);
});

test('switching the connection off closes phones and refuses pending dispatch', async (t) => {
  const f = await fixture(t);
  const { desktop, phone } = await readyVoice(f);
  const session = await startRecording(desktop, phone, 1);
  phone.socket.send(appFrame(session, 0, [1, 2]));
  phone.socket.send(JSON.stringify({ type: 'voice.finish', session, chunks: 1 }));
  await message(desktop, 'finish');
  const closed = once(phone.socket, 'close');
  await f.api({ action: 'disable' });
  await closed;
  assert.equal(f.service.authorizeDispatch(session), null);
  assert(desktop.messages.find(entry => entry.kind === 'cancel' && entry.id === session));
  assert.equal((await f.api()).body.devices.length, 0, 'phones are listed only while the connection is on');
  await f.api({ action: 'enable' });
  assert.equal((await f.api()).body.devices.length, 1, 'pairing survives switching off and on');
});
