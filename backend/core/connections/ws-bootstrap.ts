// ws-bootstrap.js
// Minimal WebSocket bootstrap helper for the core runtime.

const WebSocket = require('ws');
const { randomUUID } = require('node:crypto') as typeof import('node:crypto');
const net = require('net') as typeof import('net');
const { MSG } = require('../messages/message-types');
import { now } from '../time-source';
import {
  projectSerializedServerMessageForClient,
  serializedMessageType,
  TOOLBAR_SUBSCRIBABLE_MESSAGE_TYPES,
} from '../messages/server-message-projection';
const { toolbarPresetToken, createToolbarPresetStream } = require('../toolbar/toolbar-presets') as typeof import('../toolbar/toolbar-presets');
const { parseCookieHeader } = require('./device-pairing');
const { MAX_WS_BUFFERED_BYTES } = require('./ws-broadcaster') as typeof import('./ws-broadcaster');

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);

// Message types a client may subscribe to with `?subscribe=a,b,c`. A
// subscription is a narrowing filter: the socket receives only these types
// (plus its authorization scope) and never the per-tick telemetry stream.
// Embedded views such as the MSFS toolbar panel use it so a stalled or
// hidden simulator browser cannot accumulate high-frequency traffic. Only
// event-driven or once-per-second types are eligible.
export const SUBSCRIBABLE_MESSAGE_TYPES: ReadonlyArray<string> = Object.freeze([
  ...TOOLBAR_SUBSCRIBABLE_MESSAGE_TYPES,
  MSG.FLIGHT_SUMMARY,
  MSG.DESTINATION_TARGET,
  MSG.ORIGIN_TARGET,
  MSG.OVERSPEED,
  MSG.STALL,
  MSG.FUEL_EXHAUSTED,
  MSG.DISK_WARNING,
  MSG.APP_SETTINGS,
]);
// Retired message types that are never sent again. A subscription that still
// names one is accepted, so existing custom clients keep connecting.
const RETIRED_SUBSCRIBABLE_MESSAGE_TYPES: readonly string[] = Object.freeze([
  'cabinAltitudeWarning', // cabin pressurization retired 2026-12-13
  'showBranding', // OBS widget branding relay retired 2026-12-13
  // Unused WebSocket messages retired 2026-12-16. Toolbar pages before then
  // subscribed to flightStatus.
  'flightStatus',
  'recordingState',
  'recordingStarted',
  'recordingStopped',
  'flightStarted',
  'flightEnded',
  'signalReliability',
  'envelopeStatus',
  'callout',
  'connected',
  'supportGoal',
]);
const SUBSCRIBABLE_MESSAGE_TYPE_SET: ReadonlySet<string> = new Set([
  ...SUBSCRIBABLE_MESSAGE_TYPES,
  ...RETIRED_SUBSCRIBABLE_MESSAGE_TYPES,
]);
const MAX_SUBSCRIPTION_TYPES = 64;

type DebugLike = {
  log: (scope: string, message: string, extra?: Record<string, unknown>) => void;
};

type WsSocketLike = {
  on: (eventName: string, handler: (...args: any[]) => void | Promise<void>) => void;
  send?: (payload: string, ...args: any[]) => void;
  bufferedAmount?: number;
  readyState?: number;
  terminate?: () => void;
  close: (code: number, reason: string) => void;
  __ffLoopbackClient?: boolean;
  __ffPrivilegedClient?: boolean;
  __ffAircraftControlClient?: boolean;
  __ffToolbarPresetClient?: boolean;
  __ffAircraftControlPairingStatus?: AircraftControlPairingStatus;
  __ffSubscribedTypes?: ReadonlySet<string> | null;
};
type AircraftControlPairingStatus = 'not-requested' | 'accepted' | 'expired' | 'disabled';
type ClientConnectedHandler = (ws: WsSocketLike) => void;
type ClientMessageHandler = (ws: WsSocketLike, msg: Record<string, unknown>) => Promise<void> | void;
type RequestLike = import('http').IncomingMessage & {
  __ffWsMeta?: {
    isLoopbackClient: boolean;
    isPrivilegedClient: boolean;
    isAircraftControlClient: boolean;
    remainingPairingMs?: () => number;
    isToolbarPresetClient: boolean;
    aircraftControlPairingStatus: AircraftControlPairingStatus;
    origin: string | null;
    remoteAddress: string | null;
    subscribedTypes: ReadonlySet<string> | null;
  };
};

// Maximum incoming WebSocket frame size. Keeps a malicious or buggy client from
// sending a gigabyte-sized message that would exhaust memory before the message
// handler is ever reached. 512 KB is generous for any legitimate command payload.
const WS_MAX_PAYLOAD_BYTES = 512 * 1024;

function normalizeHostname(hostname: string | null | undefined): string {
  return String(hostname || '').trim().replace(/^\[|\]$/g, '').toLowerCase();
}

function extractHostnameFromHostHeader(value: string | string[] | null | undefined): string {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw) return '';
  const trimmed = String(raw).trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('[')) {
    const end = trimmed.indexOf(']');
    return end >= 0 ? normalizeHostname(trimmed.slice(1, end)) : normalizeHostname(trimmed);
  }
  const lastColon = trimmed.lastIndexOf(':');
  if (lastColon > 0 && trimmed.indexOf(':') === lastColon) {
    return normalizeHostname(trimmed.slice(0, lastColon));
  }
  return normalizeHostname(trimmed);
}

function isLoopbackHost(hostname: string | null | undefined): boolean {
  return LOOPBACK_HOSTS.has(normalizeHostname(hostname));
}

function extractTokenFromRequestUrl(urlValue: string | null | undefined, parameterName: string): string {
  try {
    return new URL(urlValue || '/', 'ws://localhost').searchParams.get(parameterName) || '';
  } catch {
    return '';
  }
}

/**
 * Parse the optional `subscribe` handshake parameter. Returns null when the
 * client did not subscribe, a Set of message types when it did, or 'invalid'
 * when the request names an empty list or a type that is not subscribable.
 */
export function parseSubscriptionParameter(urlValue: string | null | undefined): ReadonlySet<string> | null | 'invalid' {
  let raw: string | null = null;
  try {
    raw = new URL(urlValue || '/', 'ws://localhost').searchParams.get('subscribe');
  } catch {
    return null;
  }
  if (raw === null) return null;
  const types = raw.split(',').map((value) => value.trim()).filter(Boolean);
  if (types.length === 0 || types.length > MAX_SUBSCRIPTION_TYPES) return 'invalid';
  if (types.some((type) => !SUBSCRIBABLE_MESSAGE_TYPE_SET.has(type))) return 'invalid';
  return new Set(types);
}

/** Whether a subscribed socket should receive this serialized message. */
export function isSubscribedMessage(subscribedTypes: ReadonlySet<string> | null | undefined, payload: string): boolean {
  if (!subscribedTypes) return true;
  const type = serializedMessageType(payload);
  if (type === null) return false;
  return type === MSG.AUTHORIZATION_SCOPE || subscribedTypes.has(type);
}

function isPrivateOrLoopbackIpv4(address: string): boolean {
  const octets = address.split('.').map((part) => Number(part));
  if (octets.length !== 4 || octets.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return false;
  }

  return octets[0] === 127
    || octets[0] === 10
    || (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31)
    || (octets[0] === 192 && octets[1] === 168);
}

export function isPrivateOrLoopbackRemoteAddress(remoteAddress: string | null | undefined): boolean {
  let value = String(remoteAddress || '').trim().toLowerCase();
  if (!value) return false;

  const zoneIndex = value.indexOf('%');
  if (zoneIndex >= 0) value = value.slice(0, zoneIndex);
  if (value.startsWith('::ffff:')) value = value.slice('::ffff:'.length);

  const ipVersion = net.isIP(value);
  if (ipVersion === 4) return isPrivateOrLoopbackIpv4(value);
  if (ipVersion !== 6) return false;
  if (value === '::1') return true;

  const firstIpv6Hextet = value.split(':', 1)[0];
  const parsedHextet = Number.parseInt(firstIpv6Hextet, 16);
  return Number.isFinite(parsedHextet) && (parsedHextet & 0xfe00) === 0xfc00;
}

function isDashboardOrigin(origin: string, host: string, port: number | undefined): boolean {
  if (!port || !host || (!isLoopbackHost(host) && !isPrivateOrLoopbackRemoteAddress(host))) return false;
  const hostname = host.includes(':') ? `[${host}]` : host;
  return origin === `http://${hostname}${port === 80 ? '' : `:${port}`}`;
}

export function createWsServer({
  wsPort,
  getHttpPort = () => 8100,
  desktopOrigin = '',
  remoteAccessEnable = false,
  remoteAircraftControlEnable = false,
  wsAuthToken = '',
  devicePairing = null,
  Debug,
  onClientConnected,
  onClientMessage,
  onFatalError,
}: {
  wsPort: number;
  getHttpPort?: () => number | undefined;
  desktopOrigin?: string;
  remoteAccessEnable?: boolean;
  remoteAircraftControlEnable?: boolean;
  wsAuthToken?: string;
  devicePairing?: ReturnType<typeof import('./device-pairing').createDevicePairingManager> | null;
  Debug: DebugLike;
  onClientConnected: ClientConnectedHandler;
  onClientMessage: ClientMessageHandler;
  onFatalError?: (error: Error) => void;
}): unknown {
  const wsBindAddress = remoteAccessEnable ? '0.0.0.0' : '127.0.0.1';
  const backendInstanceId = randomUUID();
  const wss = new WebSocket.Server({
    host: wsBindAddress,
    port: wsPort,
    maxPayload: WS_MAX_PAYLOAD_BYTES,
    verifyClient: (info: { origin?: string; req: RequestLike }, done: (result: boolean, code?: number, name?: string) => void) => {
      // Never reinterpret a retired phone audio/host URL as a telemetry socket,
      // including when an old desktop client supplies a valid session token.
      let pathname: string;
      try { pathname = new URL(info.req?.url || '/', 'http://localhost').pathname; }
      catch { done(false, 400, 'Bad Request'); return; }
      if (pathname.startsWith('/mobile-voice/')) {
        done(false, 410, 'Phone voice unavailable');
        return;
      }
      if (pathname !== '/') { done(false, 404, 'Not Found'); return; }
      const requestHost = extractHostnameFromHostHeader(info.req?.headers?.host);
      const origin = typeof info.origin === 'string' ? info.origin : '';
      const token = extractTokenFromRequestUrl(info.req?.url, 'token');
      const cookies = parseCookieHeader(info.req?.headers?.cookie);
      const devicePairingSessionId = cookies.ff_aircraft_pair || '';
      const subscribedTypes = parseSubscriptionParameter(info.req?.url);
      const remoteAddress = info.req?.socket?.remoteAddress || null;
      const trustedOrigin = isPrivateOrLoopbackRemoteAddress(remoteAddress)
        && isDashboardOrigin(origin, requestHost, getHttpPort());
      const requestedPresetToken = extractTokenFromRequestUrl(info.req?.url, 'toolbarPresetToken');
      const isLoopbackClient = isLoopbackHost(requestHost)
        && isLoopbackHost(String(remoteAddress || '').replace(/^::ffff:/, ''));
      // Electron uses the actual frontend listener, which can move on startup.
      // A native client still needs the private credential when Origin is absent.
      const desktopSource = info.req.headers.origin === undefined
        || (desktopOrigin ? origin === desktopOrigin : trustedOrigin);
      const hasValidToken = isLoopbackClient && desktopSource && Boolean(wsAuthToken) && token === wsAuthToken;
      const hasToolbarPresetScope = trustedOrigin && isLoopbackClient
        && Boolean(wsAuthToken) && requestedPresetToken === toolbarPresetToken(wsAuthToken);
      // Admission precedes the WebSocket upgrade, initial state and broadcast
      // registration. A LAN URL or a copied desktop token grants no access.
      const scope = trustedOrigin && (isLoopbackClient || (remoteAccessEnable && !isLoopbackHost(requestHost)))
        && devicePairing && devicePairingSessionId
        ? devicePairing.sessionScope(devicePairingSessionId, remoteAddress) : null;
      const admitted = hasValidToken || hasToolbarPresetScope || (scope && (scope !== 'full-control' || isLoopbackClient));
      if (!admitted) {
        Debug.log('ws', 'Rejected websocket handshake', {
          origin: origin || null,
          requestHost: requestHost || null,
          remoteAddress,
        });
        done(false, 401, 'Unauthorized');
        return;
      }

      if (subscribedTypes === 'invalid') {
        Debug.log('ws', 'Rejected websocket subscription', {
          origin: origin || null,
          remoteAddress,
        });
        done(false, 400, 'Bad Request');
        return;
      }

      if (info.req) {
        const hasAircraftControlScope = remoteAccessEnable && remoteAircraftControlEnable && scope === 'aircraft-control';
        info.req.__ffWsMeta = {
          isLoopbackClient,
          isPrivilegedClient: (hasValidToken || scope === 'full-control') && !hasToolbarPresetScope,
          isAircraftControlClient: hasAircraftControlScope && !hasToolbarPresetScope && !hasValidToken,
          remainingPairingMs: scope && devicePairing && !hasValidToken && !hasToolbarPresetScope
            ? () => devicePairing.remainingSessionMs(devicePairingSessionId, remoteAddress) : undefined,
          isToolbarPresetClient: hasToolbarPresetScope,
          aircraftControlPairingStatus: hasAircraftControlScope ? 'accepted'
            : (scope && !remoteAircraftControlEnable ? 'disabled' : 'not-requested'),
          origin: origin || null,
          remoteAddress,
          subscribedTypes,
        };
      }

      done(true);
    },
  });

  // IMPORTANT: Ensure server-level errors don't crash the process via an unhandled 'error' event.
  // Treat listen/bind failures as fatal (matches prior unhandled-error behavior), but log clearly.
  wss.on('error', (error: Error) => {
    try {
      Debug.log('ws', 'WebSocket server error', { error: error?.message || String(error) });
    } catch {}
    console.error('[ws] WebSocket server error:', error?.message || error);
    if (typeof onFatalError === 'function') {
      onFatalError(error);
      return;
    }
    process.exit(1);
  });

  wss.on('listening', () => {
    console.log(`[ws] Bound to ${wsBindAddress}:${wsPort}`);
    console.log(`[simbridge:init] WS server: ws://localhost:${wsPort}`);
  });

  // Handle incoming WebSocket messages (for client requests)
  wss.on('connection', (ws: WsSocketLike, req: RequestLike) => {
    // Receiver errors (oversized frames, invalid UTF-8, protocol violations)
    // are emitted by the individual socket, not the server. Install this
    // before sending any state so a rejected frame cannot crash the backend.
    // ws closes the offending connection with the appropriate protocol code.
    ws.on('error', (error: { code?: unknown }) => {
      try {
        Debug.log('ws', 'WebSocket client error', {
          code: typeof error?.code === 'string' ? error.code.slice(0, 128) : null,
        });
      } catch {}
    });

    ws.__ffLoopbackClient = req?.__ffWsMeta?.isLoopbackClient === true;
    ws.__ffPrivilegedClient = req?.__ffWsMeta?.isPrivilegedClient === true;
    ws.__ffToolbarPresetClient = req?.__ffWsMeta?.isToolbarPresetClient === true;
    ws.__ffAircraftControlClient = req?.__ffWsMeta?.isAircraftControlClient === true;
    ws.__ffAircraftControlPairingStatus = req?.__ffWsMeta?.aircraftControlPairingStatus || 'not-requested';
    ws.__ffSubscribedTypes = req?.__ffWsMeta?.subscribedTypes || null;

    // A late timer must not allow even one more snapshot, broadcast or command.
    const remainingPairingMs = req?.__ffWsMeta?.remainingPairingMs;
    function pairingExpired(): boolean {
      if (!remainingPairingMs || remainingPairingMs() > 0) return false;
      if (ws.readyState === WebSocket.OPEN) ws.close(4003, 'Pairing expired');
      return true;
    }
    if (remainingPairingMs) {
      if (ws.__ffPrivilegedClient) {
        Object.defineProperty(ws, '__ffPrivilegedClient', { get: () => remainingPairingMs() > 0 });
      }
      if (ws.__ffAircraftControlClient) {
        Object.defineProperty(ws, '__ffAircraftControlClient', { get: () => remainingPairingMs() > 0 });
      }
      let timer: ReturnType<typeof setTimeout>;
      const checkExpiry = () => {
        const remaining = remainingPairingMs();
        if (remaining > 0) {
          timer = setTimeout(checkExpiry, remaining);
          timer.unref();
        } else {
          pairingExpired();
        }
      };
      if (pairingExpired()) return;
      checkExpiry();
      ws.on('close', () => clearTimeout(timer));
    }

    // Install the outbound boundary before connection-time state is sent.
    // This covers direct replies, reconnect snapshots, cached replay, and the
    // shared broadcaster without relying on every producer to remember the
    // client's authorization scope.
    if (typeof ws.send === 'function') {
      const rawSend = ws.send.bind(ws);
      const presetStream = ws.__ffSubscribedTypes?.has(MSG.TOOLBAR_PRESET_STATE) ? createToolbarPresetStream() : null;
      let outboundClosed = false;
      ws.send = (payload: string, ...args: any[]) => {
        if (outboundClosed || (ws.readyState !== undefined && ws.readyState !== WebSocket.OPEN)) return;
        if (pairingExpired()) return;
        // Direct replies and reconnect snapshots must not build an unbounded
        // queue when a client stops reading. Permit one large history reply on
        // an empty transport, but never add more replies behind a full queue.
        // Broadcasts retain their stricter per-message one-MiB limit.
        if (Number(ws.bufferedAmount || 0) >= MAX_WS_BUFFERED_BYTES) {
          outboundClosed = true;
          try {
            Debug.log('ws', 'Slow websocket client exceeded direct reply buffer limit - terminating', {
              bufferedBytes: ws.bufferedAmount,
              limitBytes: MAX_WS_BUFFERED_BYTES,
            });
          } catch {}
          try { ws.terminate?.(); } catch {}
          return;
        }
        if (presetStream) payload = presetStream(payload);
        // Avoid parsing and projecting the per-tick stream for subscribed
        // panels that will discard it. Retain the check after projection too.
        if (!isSubscribedMessage(ws.__ffSubscribedTypes, payload)) return;
        const projected = projectSerializedServerMessageForClient(ws, payload);
        if (projected === null) return;
        if (!isSubscribedMessage(ws.__ffSubscribedTypes, projected)) return;
        rawSend(projected, ...args);
      };
    }

    ws.send?.(JSON.stringify({
      type: MSG.AUTHORIZATION_SCOPE,
      backendInstanceId,
      // Paired LAN browsers compare PC sample times against a different clock.
      ...(!ws.__ffLoopbackClient ? { serverTimeMs: now() } : {}),
      scope: ws.__ffPrivilegedClient === true
        ? 'full-control'
        : (ws.__ffAircraftControlClient === true ? 'aircraft-control' : (ws.__ffToolbarPresetClient === true ? 'toolbar-presets' : 'read-only')),
      aircraftControlPairingStatus: ws.__ffAircraftControlPairingStatus,
    }));

    try {
      onClientConnected(ws);
    } catch (error) {
      const err = error as { message?: string };
      console.error('[ws] Error in onClientConnected:', err && err.message);
      Debug.log('ws', 'Error in onClientConnected', { error: err && err.message });
    }

    ws.on('message', async (data: { toString: () => string }) => {
      if (pairingExpired()) return;
      const rawPayload = data.toString();
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(rawPayload) as Record<string, unknown>;
      } catch {
        const metadata = {
          payloadBytes: Buffer.byteLength(rawPayload, 'utf8'),
          privileged: ws.__ffPrivilegedClient === true,
          aircraftControl: ws.__ffAircraftControlClient === true,
        };
        console.error('[ws] Rejected invalid JSON message', metadata);
        Debug.log('ws', 'Rejected invalid JSON message', metadata);
        return;
      }

      try {
        // Debug only: the app, toolbar and phones send several messages a
        // second, which buried every other line in the recovery launcher.
        Debug.log('ws', 'Message received', {
          type: typeof msg.type === 'string' ? msg.type.slice(0, 128) : null,
          payloadBytes: Buffer.byteLength(rawPayload, 'utf8'),
          privileged: ws.__ffPrivilegedClient === true,
          aircraftControl: ws.__ffAircraftControlClient === true,
        });
        await onClientMessage(ws, msg);
      } catch (error) {
        const err = error as { message?: string };
        console.error('[ws] Error handling message:', err.message);
        Debug.log('ws', 'Error handling client message', { error: err.message });
      }
    });
  });

  return wss;
}
