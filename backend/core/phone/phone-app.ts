import https from 'node:https';
import os from 'node:os';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse, Server } from 'node:http';
import type { AddressInfo, Socket as NetSocket } from 'node:net';
import type { Duplex } from 'node:stream';
import {
  createPhoneAppDeviceStore, loadPhoneAppIdentity, resetPhoneAppTrust, PHONE_APP_MAX_DEVICES,
  type PhoneAppIdentity, type PhoneAppPlatform,
} from './phone-app-trust';
import { now } from '../time-source';
import { isPrivateOrLoopbackRemoteAddress } from '../connections/ws-bootstrap';
const WS = require('ws');

// The FlightFabric phone app connects to a separate TLS listener whose
// self-signed certificate the app pins from the pairing code. This service
// owns that listener, paired-phone authentication, the Wi-Fi advertisement,
// and push-to-talk audio sessions. It relays audio to the desktop window,
// which keeps recognition, interpretation and simulator commands. It never
// interprets speech or invokes a simulator recipe itself.

const PHONE_APP_PROTOCOL = 1;
const APP_PATH = '/app/v1';
const HOST_PATH = '/phone-app/host';
const OFFER_TTL_MS = 5 * 60 * 1000;
const AUTH_TIMEOUT_MS = 10_000;
const HEARTBEAT_MS = 15_000;
const NETWORK_CHECK_MS = 60_000;
const MAX_APP_SOCKETS = 16;
// Protocol v1 audio: 16 kHz mono signed 16-bit little-endian PCM.
const SAMPLE_RATE = 16000;
const MAX_FRAME_SAMPLES = 8192;
const MAX_RECORDING_SECONDS = 10;
const SESSION_DEADLINE_MS = 45_000;
const SETUP_TIMEOUT_MS = 10_000;
const AUDIO_IDLE_MS = 3_000;
const BUFFER_LIMIT = 128 * 1024;
// The local desktop relay may receive a burst of audio the phone buffered
// before recognition was ready; a whole recording is at most 640 KB.
const HOST_BUFFER_LIMIT = 1024 * 1024;
const APP_FRAME_HEADER = 20;
const HOST_FRAME_HEADER = 44;
const DEVICE_ID = /^[a-f0-9]{32}$/;
const SESSION_ID = /^[a-f0-9]{32}$/;

type Timer = ReturnType<typeof setTimeout>;
type Socket = {
  readyState: number; bufferedAmount: number;
  send: (data: string | Buffer) => void;
  close: (code?: number, reason?: string) => void;
  terminate: () => void;
  ping: () => void;
  on: (event: string, fn: (...args: any[]) => void) => void;
};
type Client = { socket: Socket; deviceId: string; alive: boolean; authTimer: Timer | null };
type Session = {
  id: string; ref: number; client: Client; sequence: number; frames: number;
  ready: boolean; capturing: boolean; finished: boolean; dispatched: boolean;
  expiresAt: number; deadline: Timer; idle: Timer | null;
};
type Availability = { available: boolean; message: string };
export type PhoneAppAdvertisement = { name: string; host: string; port: number; txt: Record<string, string> };
export type PhoneAppAdvertiser = (advertisement: PhoneAppAdvertisement) => { stop: () => Promise<void> | void };

const text = (value: unknown, max = 400) => typeof value === 'string'
  ? value.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, max) : '';

function send(socket: Socket | null, message: unknown, limit = BUFFER_LIMIT): boolean {
  if (!socket || socket.readyState !== 1 || socket.bufferedAmount > limit) return false;
  try { socket.send(Buffer.isBuffer(message) ? message : JSON.stringify(message)); return true; } catch { return false; }
}

function sameSecret(expected: string, value: unknown): boolean {
  if (typeof value !== 'string' || !expected) return false;
  const a = Buffer.from(expected), b = Buffer.from(value);
  return a.length === b.length && timingSafeEqual(a, b);
}

function localRequest(req: IncomingMessage, desktopOrigin: string): boolean {
  let host = '';
  try { host = new URL(`http://${req.headers.host || 'invalid'}`).hostname; } catch { return false; }
  const remote = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(host) || !['127.0.0.1', '::1'].includes(remote)) return false;
  return req.headers.origin === undefined || (Boolean(desktopOrigin) && req.headers.origin === desktopOrigin);
}

function readSmallBody(req: IncomingMessage, limit: number): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = '';
    const timer = setTimeout(() => { req.destroy(); reject(new Error('timeout')); }, 5000);
    req.on('data', (chunk: Buffer) => {
      body += chunk.toString('utf8');
      if (body.length > limit) { clearTimeout(timer); req.destroy(); reject(new Error('too large')); }
    });
    req.on('end', () => { clearTimeout(timer); resolve(body); });
    req.on('error', error => { clearTimeout(timer); reject(error); });
  });
}

// bonjour-service answers mDNS for this process only. A unique host name keeps
// its records apart from the Windows responder; IPv6 link-local addresses are
// never accepted by the listener, so they are not advertised.
const advertiseWithBonjour: PhoneAppAdvertiser = ({ name, host, port, txt }) => {
  const { Bonjour } = require('bonjour-service') as typeof import('bonjour-service');
  const bonjour = new Bonjour(undefined, (error: Error) => {
    console.warn('[phone-app] Wi-Fi advertisement error:', error?.message || String(error));
  });
  const service = bonjour.publish({ name, type: 'flightfabric', protocol: 'tcp', port, host, txt, disableIPv6: true, probe: true });
  // Bonjour builds address records from every adapter, independently of TXT.
  // With probing enabled, its first announcement follows the asynchronous
  // probe. Limit this service's announcements and withdrawals to the same IP.
  const records = service.records.bind(service);
  service.records = () => records().filter(record =>
    record.type === 'PTR' || record.type === 'SRV' || record.type === 'TXT'
    || (record.type === 'A' && record.data === txt.a));
  service.on('error', (error: Error) => console.warn('[phone-app] Wi-Fi advertisement error:', error?.message || String(error)));
  return {
    stop: () => new Promise<void>((resolve) => {
      const done = setTimeout(resolve, 1500);
      done.unref?.();
      try {
        bonjour.unpublishAll(() => { try { bonjour.destroy(); } catch {} clearTimeout(done); resolve(); });
      } catch { clearTimeout(done); resolve(); }
    }),
  };
};

export function createPhoneAppService({
  httpServer, port, getIps, directory, token, desktopOrigin = '',
  identityLoader = loadPhoneAppIdentity, advertise = advertiseWithBonjour,
  initiallyEnabled = false, saveEnabled = () => {}, pcName = os.hostname(), bindHost = '0.0.0.0',
}: {
  httpServer: Server; port: number; getIps: () => string[]; directory: string; token: string;
  desktopOrigin?: string;
  identityLoader?: (directory: string, options: { signal?: AbortSignal }) => Promise<PhoneAppIdentity>;
  advertise?: PhoneAppAdvertiser;
  initiallyEnabled?: boolean;
  saveEnabled?: (enabled: boolean) => void;
  pcName?: string;
  bindHost?: string;
}) {
  const displayName = text(pcName, 40) || 'Windows PC';
  let enabled = false, preparing: Promise<void> | null = null, revision = 0, disposed = false;
  let startupError = '';
  let identity: PhoneAppIdentity | null = null;
  let devices: ReturnType<typeof createPhoneAppDeviceStore> | null = null;
  let server: https.Server | null = null;
  let boundPort = 0;
  let advert: { stop: () => Promise<void> | void } | null = null;
  let advertisedAddress = '';
  let ownerAbort: AbortController | null = null;
  let offer: { token: string; expiresAt: number } | null = null;
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  let networkWatch: ReturnType<typeof setInterval> | null = null;
  let host: Socket | null = null;
  let hostAvailability: Availability = { available: false, message: '' };
  let active: Session | null = null;
  const clients = new Set<Client>();
  const connections = new Map<https.Server, Set<NetSocket>>();
  const appWss = new WS.Server({ noServer: true, maxPayload: APP_FRAME_HEADER + MAX_FRAME_SAMPLES * 2, perMessageDeflate: false });
  const hostWss = new WS.Server({ noServer: true, maxPayload: 4096, perMessageDeflate: false });

  const lanAddresses = () => getIps().slice(0, 3);
  const discoveryName = () => `FlightFabric ${identity?.id.slice(0, 8) || 'PC'}`;
  function voiceAvailability(): Availability {
    if (!host) return { available: false, message: 'Open FlightFabric on your PC to use voice.' };
    return hostAvailability.available ? { available: true, message: '' }
      : { available: false, message: hostAvailability.message || 'Voice control is not ready on the PC.' };
  }
  function broadcastAvailability() {
    const voice = voiceAvailability();
    for (const client of clients) if (client.deviceId) send(client.socket, { type: 'voice.availability', ...voice });
  }
  function authorized(session: Session) {
    return enabled && !disposed && active === session && now() < session.expiresAt
      && host?.readyState === WS.OPEN && session.client.socket.readyState === WS.OPEN
      && clients.has(session.client) && devices?.has(session.client.deviceId) === true;
  }
  function clearSession(session: Session) {
    clearTimeout(session.deadline);
    if (session.idle) clearTimeout(session.idle);
    session.idle = null;
  }
  function retire(message = 'Recording cancelled. Please try again.') {
    const old = active;
    active = null;
    if (!old) return;
    clearSession(old);
    send(host, { kind: 'cancel', id: old.id });
    send(old.client.socket, { type: 'voice.error', ref: old.ref, session: old.id, message });
  }
  function armIdle(session: Session, ms: number, message: string) {
    if (session.idle) clearTimeout(session.idle);
    session.idle = setTimeout(() => { if (active === session) retire(message); }, ms);
  }

  function hostMessage(socket: Socket, bytes: Buffer, binary: boolean) {
    if (socket !== host || binary || bytes.length > 4096) return socket.close(1008);
    let msg: any;
    try { msg = JSON.parse(bytes.toString('utf8')); } catch { return socket.close(1008); }
    if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return socket.close(1008);
    if (msg.kind === 'availability') {
      hostAvailability = { available: msg.available === true, message: text(msg.message) };
      broadcastAvailability();
      return;
    }
    const session = active;
    if (!session || msg.id !== session.id) return;
    if (!authorized(session)) return retire('This phone is no longer allowed to use voice on the PC.');
    if (msg.kind === 'ready') {
      if (session.ready) return;
      session.ready = true;
      armIdle(session, SETUP_TIMEOUT_MS, 'The phone did not send audio. Please try again.');
      if (!send(session.client.socket, { type: 'voice.ready', ref: session.ref, session: session.id })) retire();
    } else if (msg.kind === 'status') {
      const done = msg.done === true;
      send(session.client.socket, { type: 'voice.status', session: session.id, status: text(msg.status, 32),
        message: text(msg.message), transcript: text(msg.transcript), done });
      if (done) { active = null; clearSession(session); }
    } else if (msg.kind === 'error') {
      retire(text(msg.message) || 'Voice control is unavailable on the PC.');
    } else socket.close(1008);
  }

  function startSession(client: Client, ref: unknown) {
    const reference = Number.isSafeInteger(ref) && Number(ref) >= 0 ? Number(ref) : 0;
    const refuse = (message: string) => send(client.socket, { type: 'voice.error', ref: reference, message });
    if (!enabled) return refuse('Phone app access is off on the PC.');
    const voice = voiceAvailability();
    if (!voice.available) return refuse(voice.message);
    if (active) return refuse(active.client === client ? 'Finish the current command first.' : 'Voice control is busy. Try again in a moment.');
    const session: Session = {
      id: randomBytes(16).toString('hex'), ref: reference, client, sequence: 0, frames: 0,
      ready: false, capturing: false, finished: false, dispatched: false,
      expiresAt: now() + SESSION_DEADLINE_MS,
      deadline: setTimeout(() => { if (active === session) retire('The voice command took too long. Please try again.'); }, SESSION_DEADLINE_MS),
      idle: null,
    };
    active = session;
    armIdle(session, SETUP_TIMEOUT_MS, 'Voice control on the PC did not start. Please try again.');
    if (!send(host, { kind: 'start', id: session.id })) retire('FlightFabric on your PC is not responding.');
  }

  function audio(client: Client, bytes: Buffer) {
    const session = active;
    // Frames still in flight from a retired session are ignored, not failures.
    if (!session || session.client !== client || bytes.length < APP_FRAME_HEADER
        || bytes.subarray(0, 16).toString('hex') !== session.id) return;
    try {
      const count = (bytes.length - APP_FRAME_HEADER) / 2;
      if (!session.ready || session.finished || !Number.isInteger(count) || count < 1 || count > MAX_FRAME_SAMPLES
          || bytes.readUInt32LE(16) !== session.sequence) throw new Error('Invalid audio frame');
      if (session.frames + count > SAMPLE_RATE * MAX_RECORDING_SECONDS) throw new RangeError('Recording too long');
      const frame = Buffer.alloc(HOST_FRAME_HEADER + count * 4);
      frame.write(session.id, 0, 'ascii');
      frame.writeUInt32LE(session.sequence, 32);
      frame.writeUInt32LE(SAMPLE_RATE, 36);
      frame.writeUInt32LE(count, 40);
      for (let index = 0; index < count; index++) {
        frame.writeFloatLE(bytes.readInt16LE(APP_FRAME_HEADER + index * 2) / 32768, HOST_FRAME_HEADER + index * 4);
      }
      if (!session.capturing) {
        session.capturing = true;
        if (!send(host, { kind: 'capturing', id: session.id })) throw new Error('Host unavailable');
      }
      if (!send(host, frame, HOST_BUFFER_LIMIT)) throw new Error('Host unavailable');
      session.sequence++;
      session.frames += count;
      armIdle(session, AUDIO_IDLE_MS, 'The phone stopped sending audio. Please try again.');
    } catch (error) {
      retire(error instanceof RangeError
        ? `Voice commands are limited to ${MAX_RECORDING_SECONDS} seconds. Please try again.`
        : 'The recording was incomplete. Please try again.');
    }
  }

  function finishSession(client: Client, id: unknown, chunks: unknown) {
    const session = active;
    if (!session || session.client !== client || session.id !== id) return;
    if (!session.ready || session.finished || session.frames === 0 || chunks !== session.sequence) {
      return retire('The recording was incomplete. Please try again.');
    }
    session.finished = true;
    if (session.idle) clearTimeout(session.idle);
    session.idle = null;
    if (!send(host, { kind: 'finish', id: session.id })) retire('FlightFabric on your PC is not responding.');
  }

  function deny(client: Client, code: string, message: string) {
    send(client.socket, { type: 'denied', code, message });
    client.socket.close(4001, code);
  }
  function admit(client: Client, deviceId: string) {
    if (client.authTimer) clearTimeout(client.authTimer);
    client.authTimer = null;
    // One live connection per phone: a reconnect replaces the older socket.
    for (const other of clients) {
      if (other === client || other.deviceId !== deviceId) continue;
      other.socket.close(4000, 'replaced');
      if (active?.client === other) retire('The phone reconnected.');
    }
    client.deviceId = deviceId;
    try { devices?.touch(deviceId); } catch {}
    send(client.socket, { type: 'welcome', v: PHONE_APP_PROTOCOL,
      pc: { id: identity?.id || '', name: displayName }, voice: voiceAvailability() });
  }
  function authenticate(client: Client, msg: any) {
    if (msg.v !== PHONE_APP_PROTOCOL) {
      return deny(client, 'version', 'Update FlightFabric on your PC and this app so both use the same version.');
    }
    if (msg.type === 'hello') {
      const deviceId = typeof msg.deviceId === 'string' && DEVICE_ID.test(msg.deviceId) ? msg.deviceId : '';
      if (!deviceId || devices?.authenticate(deviceId, msg.secret) !== true) {
        return deny(client, 'unknown_device', 'This phone is no longer paired. Scan the pairing code on your PC again.');
      }
      return admit(client, deviceId);
    }
    if (msg.type === 'pair') {
      const current = offer;
      if (!current || current.expiresAt <= now() || !sameSecret(current.token, msg.offer)) {
        return deny(client, 'offer_expired', 'This pairing code has expired. Show a new code on your PC.');
      }
      offer = null;
      const name = text(msg.name, 40) || 'Phone';
      const platform: PhoneAppPlatform = msg.platform === 'android' || msg.platform === 'ios' ? msg.platform : 'other';
      const previous = msg.replaces;
      const replaceId = devices?.authenticate(previous?.deviceId, previous?.secret) ? previous.deviceId : undefined;
      let added: { id: string; secret: string } | null = null;
      try { added = devices?.add(name, platform, replaceId) || null; } catch {
        return deny(client, 'storage', 'The PC could not save this phone. Try again.');
      }
      if (!added) {
        return deny(client, 'too_many_devices', `Remove a phone on the PC first. Up to ${PHONE_APP_MAX_DEVICES} phones can be paired.`);
      }
      send(client.socket, { type: 'paired', deviceId: added.id, secret: added.secret });
      admit(client, added.id);
      if (replaceId) disconnectRemovedPhone(replaceId);
      return;
    }
    client.socket.close(1008);
  }
  function appMessage(client: Client, bytes: Buffer, binary: boolean) {
    if (client.socket.readyState !== WS.OPEN || !clients.has(client)) return;
    if (!enabled) return client.socket.close(1001);
    if (client.deviceId && binary) return audio(client, bytes);
    if (binary || bytes.length > 1024) return client.socket.close(1008);
    let msg: any;
    try { msg = JSON.parse(bytes.toString('utf8')); } catch { return client.socket.close(1008); }
    if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return client.socket.close(1008);
    if (!client.deviceId) return authenticate(client, msg);
    switch (msg.type) {
      case 'ping': send(client.socket, { type: 'pong' }); return;
      case 'voice.start': startSession(client, msg.ref); return;
      case 'voice.finish': finishSession(client, msg.session, msg.chunks); return;
      // Named by ref: a phone can give up before it knows the session.
      case 'voice.cancel':
        if (active?.client === client && (msg.ref === undefined ? active.id === msg.session : active.ref === msg.ref)) retire('Cancelled.');
        return;
      case 'unpair':
        // The phone has forgotten this PC already. If the save fails, the
        // entry stays in Settings and can be removed there.
        try { removeDevice(client.deviceId); } catch {}
        return;
      default: client.socket.close(1008);
    }
  }

  function upgradeApp(req: IncomingMessage, socket: Duplex, head: Buffer) {
    let pathname = '';
    try { pathname = new URL(req.url || '/', 'https://localhost').pathname; } catch {}
    // Browsers always send Origin on WebSocket upgrades; the app never does.
    if (!enabled || disposed || pathname !== APP_PATH || req.headers.origin !== undefined
        || !isPrivateOrLoopbackRemoteAddress(req.socket.remoteAddress) || clients.size >= MAX_APP_SOCKETS) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    appWss.handleUpgrade(req, socket, head, (ws: Socket) => {
      if (!enabled || disposed) { ws.terminate(); return; }
      const client: Client = { socket: ws, deviceId: '', alive: true, authTimer: null };
      clients.add(client);
      client.authTimer = setTimeout(() => { if (!client.deviceId) ws.close(4001, 'auth_timeout'); }, AUTH_TIMEOUT_MS);
      ws.on('error', () => {});
      ws.on('pong', () => { client.alive = true; });
      ws.on('message', (bytes: Buffer, binary: boolean) => appMessage(client, bytes, binary));
      ws.on('close', () => {
        clients.delete(client);
        if (client.authTimer) clearTimeout(client.authTimer);
        if (active?.client === client) retire('The phone disconnected.');
      });
    });
  }

  function upgradeLocal(req: IncomingMessage, socket: Duplex, head: Buffer) {
    let url: URL;
    try { url = new URL(req.url || '/', 'http://localhost'); } catch { socket.destroy(); return; }
    if (url.pathname !== HOST_PATH) {
      if (httpServer.listenerCount('upgrade') === 1) socket.destroy();
      return;
    }
    if (disposed || host || !localRequest(req, desktopOrigin) || !sameSecret(token, url.searchParams.get('token'))) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    hostWss.handleUpgrade(req, socket, head, (ws: Socket) => {
      if (host || disposed) { ws.close(1013); return; }
      host = ws;
      hostAvailability = { available: false, message: 'Voice control is starting on the PC.' };
      ws.on('error', () => {});
      ws.on('message', (bytes: Buffer, binary: boolean) => hostMessage(ws, bytes, binary));
      ws.on('close', () => {
        if (host !== ws) return;
        host = null;
        hostAvailability = { available: false, message: '' };
        retire('FlightFabric voice control closed on the PC.');
        broadcastAvailability();
      });
    });
  }
  httpServer.on('upgrade', upgradeLocal);

  function listen(listener: https.Server, listenPort: number, signal: AbortSignal): Promise<number> {
    return new Promise((resolve, reject) => {
      const cleanup = () => { listener.removeListener('error', failed); signal.removeEventListener('abort', cancelled); };
      const failed = (error: Error) => { cleanup(); reject(error); };
      const cancelled = () => { cleanup(); reject(new Error('Phone app listener cancelled.')); };
      listener.once('error', failed);
      signal.addEventListener('abort', cancelled, { once: true });
      listener.listen({ port: listenPort, host: bindHost }, () => {
        cleanup();
        resolve((listener.address() as AddressInfo).port);
      });
    });
  }
  async function closeListener(listener: https.Server) {
    for (const socket of connections.get(listener) || []) socket.destroy();
    connections.delete(listener);
    listener.closeAllConnections();
    await new Promise<void>(resolve => listener.close(() => resolve()));
  }
  function startAdvertising() {
    if (!identity || !enabled) return;
    advertisedAddress = lanAddresses()[0] || '';
    if (!advertisedAddress) return;
    try {
      advert = advertise({
        name: discoveryName(),
        host: `ff-${identity.id}.local`,
        port: boundPort,
        txt: { v: String(PHONE_APP_PROTOCOL), id: identity.id, a: advertisedAddress },
      });
    } catch (error) {
      // Discovery only finds a paired PC again; the pairing code still works.
      console.warn('[phone-app] Wi-Fi advertisement unavailable:', (error as Error)?.message || String(error));
      advert = null;
    }
  }
  function watchNetwork() {
    networkWatch = setInterval(() => {
      if (!enabled || (lanAddresses()[0] || '') === advertisedAddress) return;
      const old = advert;
      advert = null;
      void Promise.resolve(old?.stop()).catch(() => {}).then(() => { if (enabled && !advert) startAdvertising(); });
    }, NETWORK_CHECK_MS);
    networkWatch.unref?.();
  }

  async function disable() {
    revision++;
    enabled = false;
    retire('Phone app access was switched off on the PC.');
    ownerAbort?.abort();
    ownerAbort = null;
    // Retire preparation immediately; a fresh enable owns its own promise.
    preparing = null;
    offer = null;
    if (heartbeat) clearInterval(heartbeat);
    if (networkWatch) clearInterval(networkWatch);
    heartbeat = null; networkWatch = null;
    for (const client of clients) client.socket.terminate();
    clients.clear();
    identity = null; devices = null;
    const oldAdvert = advert; advert = null;
    const old = server; server = null;
    await Promise.allSettled([Promise.resolve(oldAdvert?.stop()), old ? closeListener(old) : Promise.resolve()]);
  }

  async function enable(remember = true) {
    if (disposed) throw new Error('FlightFabric is shutting down.');
    if (enabled) return;
    if (preparing) return preparing;
    const owner = ++revision;
    const abort = new AbortController();
    ownerAbort = abort;
    startupError = '';
    const work = (async () => {
      const nextIdentity = await identityLoader(directory, { signal: abort.signal });
      if (disposed || owner !== revision) return;
      const nextDevices = createPhoneAppDeviceStore(directory, nextIdentity.id);
      const listener = https.createServer({ key: nextIdentity.key, cert: nextIdentity.cert, minVersion: 'TLSv1.2', handshakeTimeout: 10000 },
        (_req, res) => { res.writeHead(404, { 'Cache-Control': 'no-store' }); res.end(); });
      listener.maxConnections = 32;
      listener.headersTimeout = 10000;
      listener.requestTimeout = 15000;
      const sockets = new Set<NetSocket>();
      connections.set(listener, sockets);
      listener.on('connection', (socket: NetSocket) => {
        if (!isPrivateOrLoopbackRemoteAddress(socket.remoteAddress)) { socket.destroy(); return; }
        sockets.add(socket);
        socket.once('close', () => sockets.delete(socket));
      });
      listener.on('upgrade', upgradeApp);
      listener.on('tlsClientError', () => {});
      let bound = 0;
      try {
        try { bound = await listen(listener, port, abort.signal); }
        catch (error) {
          // Discovery and the pairing code carry the port, so any free port works.
          if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE' || port === 0) throw error;
          bound = await listen(listener, 0, abort.signal);
        }
        if (disposed || owner !== revision) throw new Error('Phone app listener cancelled.');
        // Commit only after the listener is ready and this attempt still owns it.
        // A failed write rolls back access rather than claiming it was remembered.
        if (remember) saveEnabled(true);
      } catch (error) {
        await closeListener(listener);
        throw error;
      }
      listener.on('error', () => { if (server === listener) void disable(); });
      server = listener; identity = nextIdentity; devices = nextDevices; boundPort = bound; enabled = true;
      heartbeat = setInterval(() => {
        for (const client of clients) {
          if (!client.alive) { client.socket.terminate(); continue; }
          client.alive = false;
          try { client.socket.ping(); } catch {}
        }
      }, HEARTBEAT_MS);
      heartbeat.unref?.();
      startAdvertising();
      watchNetwork();
    })();
    const retired = new Promise<void>(resolve => abort.signal.addEventListener('abort', () => resolve(), { once: true }));
    const operation = Promise.race([work, retired]);
    preparing = operation;
    try {
      await operation;
    } catch (error) {
      if (owner === revision) startupError = (error as Error)?.message || 'The phone app connection could not start.';
      throw error;
    } finally { if (preparing === operation) preparing = null; }
  }

  function pairingLink(current: { token: string }) {
    const params = new URLSearchParams({
      v: String(PHONE_APP_PROTOCOL), pc: identity?.id || '', n: discoveryName(), a: lanAddresses().join(','),
      p: String(boundPort), fp: identity?.fingerprint || '', t: current.token,
    });
    // An OS-routed custom URL could deliver the one-use offer to another app.
    return `FlightFabric pair?${params.toString()}`;
  }
  function status() {
    const current = enabled && offer && offer.expiresAt > now() ? offer : null;
    const connected = new Set([...clients].map(client => client.deviceId).filter(Boolean));
    return {
      enabled, preparing: Boolean(preparing), error: startupError,
      port: enabled ? boundPort : null, pcName: displayName,
      addresses: enabled ? lanAddresses() : [],
      hostConnected: Boolean(host),
      voice: voiceAvailability(),
      devices: devices ? devices.list().map(device => ({ ...device, connected: connected.has(device.id) })) : [],
      maxDevices: PHONE_APP_MAX_DEVICES,
      pairing: current ? { link: pairingLink(current), expiresAt: current.expiresAt } : null,
    };
  }
  function disconnectRemovedPhone(id: string) {
    for (const client of clients) {
      if (client.deviceId === id) deny(client, 'removed', 'This phone was removed on the PC. Scan the pairing code to pair it again.');
    }
    if (active?.client.deviceId === id) retire('This phone was removed on the PC.');
  }
  function removeDevice(id: unknown) {
    if (typeof id !== 'string' || !DEVICE_ID.test(id) || !devices?.remove(id)) return false;
    disconnectRemovedPhone(id);
    return true;
  }
  async function act(body: string) {
    let request: any;
    try { request = JSON.parse(body); } catch { request = null; }
    const action = request && typeof request.action === 'string' ? request.action : '';
    if (action === 'enable') return enable();
    if (action === 'disable') {
      if (disposed) throw new Error('FlightFabric is shutting down.');
      // Save first so a failed write cannot silently re-enable access next launch.
      saveEnabled(false);
      startupError = '';
      return disable();
    }
    if (action === 'pair') {
      if (!enabled || !identity) throw new Error('Turn on the phone app connection first.');
      if (!lanAddresses().length) throw new Error('Connect this PC to your home network first.');
      if ((devices?.list().length || 0) >= PHONE_APP_MAX_DEVICES) throw new Error('Remove a phone before pairing another.');
      offer = { token: randomBytes(16).toString('base64url'), expiresAt: now() + OFFER_TTL_MS };
      return;
    }
    if (action === 'cancel-pair') { offer = null; return; }
    if (action === 'remove') {
      if (!removeDevice(request.deviceId)) throw new Error('That phone is not paired.');
      return;
    }
    if (action === 'reset') {
      if (disposed) throw new Error('FlightFabric is shutting down.');
      saveEnabled(false);
      startupError = '';
      await disable();
      resetPhoneAppTrust(directory);
      return;
    }
    throw new TypeError('Unknown action');
  }
  function handleHttp(req: IncomingMessage, res: ServerResponse): boolean {
    const route = String(req.url || '').split('?')[0];
    if (route !== '/api/phone-app') return false;
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json');
    if (!localRequest(req, desktopOrigin) || !sameSecret(token, req.headers['x-flightfabric-token'])) {
      res.statusCode = 403;
      res.end(JSON.stringify({ error: 'Phone app setup can only be changed on the PC.' }));
      return true;
    }
    if (req.method === 'GET') { res.end(JSON.stringify(status())); return true; }
    if (req.method !== 'POST') { res.statusCode = 405; res.end('{}'); return true; }
    void readSmallBody(req, 256).then(act).then(() => res.end(JSON.stringify(status())), (error: unknown) => {
      if (res.writableEnded) return;
      res.statusCode = error instanceof TypeError ? 400 : 409;
      res.end(JSON.stringify({ ...status(), error: (error as Error)?.message || 'The phone app setting could not be changed.' }));
    });
    return true;
  }

  // Restore independently of renderer/Settings navigation. Failure leaves the
  // remembered choice intact and the setup controls available for recovery.
  const restoration = initiallyEnabled ? enable(false) : Promise.resolve();
  const restorationRevision = revision;
  const ready = restoration.catch(() => {
    if (!disposed && revision === restorationRevision && !startupError) startupError = 'The phone app connection could not start.';
  });

  return {
    handleHttp, status, ready,
    // A desktop command carrying a phone session ID consumes that session's
    // single authorization. The returned grant is rechecked before every
    // simulator write. A queued command must not outlive its recording,
    // even if the same phone stays paired or starts another recording.
    authorizeDispatch(id: unknown): (() => boolean) | null {
      const session = active;
      if (!session || typeof id !== 'string' || !SESSION_ID.test(id) || session.id !== id || !session.finished
          || session.dispatched || !authorized(session)) return null;
      session.dispatched = true;
      return () => authorized(session);
    },
    async dispose() {
      disposed = true;
      httpServer.removeListener('upgrade', upgradeLocal);
      await disable();
      void preparing?.catch(() => {});
      const oldHost = host; host = null; oldHost?.terminate();
      appWss.close(); hostWss.close();
    },
  };
}
