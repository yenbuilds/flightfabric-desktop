import assert from 'node:assert/strict';
import test from 'node:test';
import { createPhoneAppHost, phoneVoiceAvailability } from '../../src/voice/remote/phone-app-host.js';

const ID = 'a'.repeat(32);
const OTHER = 'b'.repeat(32);

// The backend's relay frame: 32 ASCII ID, sequence, rate, count, float32 PCM.
function frame(id, sequence, samples, count = samples.length) {
  const buffer = new ArrayBuffer(44 + samples.length * 4);
  new Uint8Array(buffer).set(new TextEncoder().encode(id));
  const view = new DataView(buffer);
  view.setUint32(32, sequence, true); view.setUint32(36, 16000, true); view.setUint32(40, count, true);
  samples.forEach((value, index) => view.setFloat32(44 + index * 4, value, true));
  return buffer;
}

const settle = () => new Promise(resolve => setImmediate(resolve));

function harness({ supported = true, accept = true, base = 'http://127.0.0.1:8101' } = {}) {
  const sockets = [], watchers = [], calls = [], phone = { chunks: [] };
  class FakeSocket {
    constructor(url) { this.url = url; this.readyState = 0; this.bufferedAmount = 0; this.sent = []; sockets.push(this); }
    send(value) { this.sent.push(JSON.parse(value)); }
    close() { if (this.readyState === 3) return; this.readyState = 3; this.onclose?.(); }
    open() { this.readyState = 1; this.onopen?.(); }
    receive(data) { this.onmessage?.({ data: typeof data === 'string' || data instanceof ArrayBuffer ? data : JSON.stringify(data) }); }
  }
  const voiceStore = { bridgeAvailable: true, runtime: { enabled: true }, status: 'ready',
    statusText: 'Hold the shortcut and speak.', transcript: '', lastCommand: '' };
  // Stand-in for Vue: each watcher fires when its source value changes.
  const notify = () => {
    for (const watcher of watchers) {
      const next = JSON.stringify(watcher.source());
      if (next !== watcher.last) { watcher.last = next; watcher.callback(); }
    }
  };
  const controller = {
    async beginRemote(id, create) {
      calls.push(['begin', id]);
      if (!accept) return false;
      phone.capture = create({ onChunk: chunk => phone.chunks.push(chunk), onError() {} });
      try { phone.device = (await phone.capture.start()).deviceLabel; }
      catch (error) { calls.push(['start-failed', error.message]); return false; }
      Object.assign(voiceStore, { status: 'listening', statusText: 'Listening…' }); notify();
      return true;
    },
    async finishRemote(id) { calls.push(['finish', id]); return true; },
    async cancelRemote(id) { calls.push(['cancel', id]); await phone.capture?.cancel(); return true; },
  };
  const host = createPhoneAppHost({ controller, voiceStore, getHttpBase: () => base,
    watchRef: (source, callback) => { watchers.push({ source, callback, last: JSON.stringify(source()) }); return () => {}; },
    globalRef: { WebSocket: FakeSocket, electronAPI: {
      getBackendBootstrap: async () => ({ ok: true, body: { wsAuthToken: 'desktop-token', ...(supported ? { phoneAppSupported: true } : {}) } }),
    } } });
  return { host, sockets, calls, phone, voiceStore, notify };
}

test('phone voice is available only when desktop recognition can take a recording', () => {
  assert.deepEqual(phoneVoiceAvailability({ bridgeAvailable: true, runtime: { enabled: true }, status: 'ready' }), { available: true, message: '' });
  assert.equal(phoneVoiceAvailability({ bridgeAvailable: false }).available, false);
  assert.match(phoneVoiceAvailability({ bridgeAvailable: true, runtime: { enabled: false } }).message, /Turn on voice control/);
  assert.deepEqual(phoneVoiceAvailability({ bridgeAvailable: true, runtime: { enabled: true }, status: 'blocked', statusText: 'Connect to the simulator.' }),
    { available: false, message: 'Connect to the simulator.' });
});

test('the desktop connects to the local relay only when this backend offers the phone app', async t => {
  const unsupported = harness({ supported: false });
  t.after(() => unsupported.host.dispose());
  await unsupported.host.connect();
  assert.equal(unsupported.sockets.length, 0);

  const remote = harness({ base: 'http://192.168.1.20:8101' });
  t.after(() => remote.host.dispose());
  await remote.host.connect();
  assert.equal(remote.sockets.length, 0, 'never over the LAN');

  const h = harness();
  t.after(() => h.host.dispose());
  await h.host.connect();
  assert.equal(h.sockets[0].url, 'ws://127.0.0.1:8101/phone-app/host?token=desktop-token');
  h.sockets[0].open();
  assert.deepEqual(h.sockets[0].sent, [{ kind: 'availability', available: true, message: '' }]);
  Object.assign(h.voiceStore, { status: 'disabled', statusText: 'Voice control is off.' }); h.notify();
  assert.deepEqual(h.sockets[0].sent.at(-1), { kind: 'availability', available: false, message: 'Voice control is off.' });
});

test('a relayed recording reaches recognition and its status returns until done', async t => {
  const h = harness();
  t.after(() => h.host.dispose());
  await h.host.connect();
  const socket = h.sockets[0];
  socket.open(); socket.sent.length = 0;

  socket.receive({ kind: 'start', id: ID });
  await settle();
  assert.deepEqual(socket.sent, [{ kind: 'ready', id: ID }], 'ready only once the controller opened recognition');
  socket.receive({ kind: 'start', id: OTHER });
  await settle();
  assert.equal(socket.sent.at(-1).kind, 'error', 'one recording at a time');
  assert.equal(socket.sent.at(-1).id, OTHER);

  socket.receive({ kind: 'capturing', id: ID });
  await settle();
  assert.equal(h.phone.device, 'Phone microphone');
  assert.deepEqual(socket.sent.at(-1), { kind: 'status', id: ID, status: 'listening', message: 'Listening…', transcript: '', done: false });

  socket.receive(frame(OTHER, 0, [0.25]));
  socket.receive(frame(ID, 0, [0.5, -1]));
  assert.equal(h.phone.chunks.length, 1, 'frames for another recording are ignored');
  assert.deepEqual({ ...h.phone.chunks[0], samples: [...h.phone.chunks[0].samples] }, { sequence: 0, sampleRate: 16000, samples: [0.5, -1] });

  socket.receive({ kind: 'finish', id: ID });
  assert.deepEqual(h.calls.at(-1), ['finish', ID]);
  Object.assign(h.voiceStore, { status: 'sent', statusText: 'Heading 270 set.', transcript: 'set heading two seven zero' });
  h.notify();
  assert.deepEqual(socket.sent.at(-1), { kind: 'status', id: ID, status: 'sent', message: 'Heading 270 set.',
    transcript: 'set heading two seven zero', done: true });

  Object.assign(h.voiceStore, { status: 'ready', statusText: 'Hold the shortcut and speak.' }); h.notify();
  assert.equal(socket.sent.at(-1).status, 'sent', 'later desktop states are not sent after done');
  socket.receive({ kind: 'start', id: OTHER });
  await settle();
  assert.deepEqual(socket.sent.at(-1), { kind: 'ready', id: OTHER }, 'the next recording can start');
});

test('a refused, malformed or interrupted recording ends on both sides', async t => {
  const refused = harness({ accept: false });
  t.after(() => refused.host.dispose());
  await refused.host.connect();
  refused.sockets[0].open();
  refused.sockets[0].receive({ kind: 'start', id: ID });
  await settle();
  assert.deepEqual(refused.sockets[0].sent.at(-1), { kind: 'error', id: ID, message: 'Voice control is busy on the PC. Try again in a moment.' });

  const h = harness();
  t.after(() => h.host.dispose());
  await h.host.connect();
  const socket = h.sockets[0];
  socket.open();
  socket.receive({ kind: 'start', id: ID });
  await settle();
  socket.receive({ kind: 'capturing', id: ID });
  await settle();
  socket.receive(frame(ID, 0, [0.5, 0.5], 3));
  assert.deepEqual(h.calls.at(-1), ['cancel', ID], 'a frame whose count disagrees with its size cancels');

  socket.receive({ kind: 'start', id: OTHER });
  await settle();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  socket.close();
  await settle();
  assert.deepEqual(h.calls.slice(-2), [['cancel', OTHER], ['start-failed', 'Phone recording cancelled.']],
    'losing the relay cancels the recording that was waiting for audio');
  t.mock.timers.tick(3000);
  await settle();
  assert.equal(h.sockets.length, 2, 'the desktop reconnects');
  t.mock.timers.reset();
});
