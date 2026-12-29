import assert from 'node:assert/strict';
import test from 'node:test';
import { createVoiceStatusRelay, voiceStatusSnapshot } from '../../src/voice/remote/voice-status-relay.js';
import { createConnection } from '../../src/ws/connection.js';

function makeVoiceStore(overrides = {}) {
  return {
    bridgeAvailable: true,
    status: 'ready',
    statusText: 'Hold the shortcut and speak.',
    transcript: '',
    lastCommand: '',
    runtime: {
      available: true,
      enabled: true,
      shortcut: 'Ctrl+Shift+Space',
      joystick: { vendorId: '044F', productId: 'B10A', button: 5, name: 'T.16000M', path: '' },
    },
    ...overrides,
  };
}

test('desktop and phone voice snapshots never include speech or descriptions of the command', () => {
  const profileKey = 'bundled/msfs/pmdg-737';
  const controls = { aircraftCommandCatalogue: { profileKey } };
  for (const origin of ['desktop', 'phone']) {
    for (const status of ['ready', 'listening', 'transcribed', 'sending', 'sent', 'error', 'failed', 'unmatched']) {
      const store = makeVoiceStore({
        origin, status, transcript: 'set heading two seven zero',
        statusText: 'Heading 270 set.', lastCommand: 'Selected heading 270',
      });
      assert.deepEqual(voiceStatusSnapshot(store, controls), {
        type: 'voiceStatus', status, shortcut: 'Ctrl+Shift+Space', enabled: true, available: true, profileKey,
      });
      assert.equal(store.transcript, 'set heading two seven zero', 'the local desktop keeps its own feedback');
    }
  }
  assert.equal(voiceStatusSnapshot(makeVoiceStore({ status: 'set heading two seven zero' })).status, 'unknown');
  assert.equal(voiceStatusSnapshot({ bridgeAvailable: false, runtime: {} }).available, false);
});

test('relay publishes on change, dedupes repeats, and resyncs on demand', () => {
  const voiceStore = makeVoiceStore();
  const sent = [];
  let watcher = null;
  const relay = createVoiceStatusRelay({
    voiceStore,
    send: (payload) => { sent.push(payload); return true; },
    watchRef: (source, callback) => { watcher = { source, callback }; return () => { watcher = null; }; },
  });
  assert.equal(relay.publish(), true);
  assert.equal(sent.length, 1);
  assert.equal(relay.publish(), false, 'identical status is not re-sent');
  voiceStore.status = 'listening';
  watcher.callback(watcher.source());
  assert.equal(sent.length, 2);
  assert.equal(sent[1].status, 'listening');
  const beforeSpeech = watcher.source();
  Object.assign(voiceStore, { transcript: 'set heading', lastCommand: 'Heading 270', statusText: 'Heard set heading' });
  assert.equal(watcher.source(), beforeSpeech, 'partial speech does not trigger the relay');
  assert.equal(relay.publish(), false);
  assert.equal(relay.resync(), true, 'reconnect replays the current status');
  assert.equal(sent.length, 3);
  assert.deepEqual(sent[2], sent[1]);
  relay.stop();
  assert.equal(watcher, null);
});

test('relay stays silent without the desktop voice bridge and retries a failed send', () => {
  const browserStore = makeVoiceStore({ bridgeAvailable: false });
  const browserSent = [];
  const browserRelay = createVoiceStatusRelay({ voiceStore: browserStore, send: (payload) => { browserSent.push(payload); return true; }, watchRef: () => () => {} });
  assert.equal(browserRelay.resync(), false);
  assert.equal(browserSent.length, 0);

  const voiceStore = makeVoiceStore();
  let socketOpen = false;
  const sent = [];
  const relay = createVoiceStatusRelay({
    voiceStore,
    send: (payload) => { if (!socketOpen) return false; sent.push(payload); return true; },
    watchRef: () => () => {},
  });
  assert.equal(relay.publish(), false, 'closed socket');
  socketOpen = true;
  assert.equal(relay.publish(), true, 'the unsent status is retried once the socket is open');
  assert.equal(sent.length, 1);
});

test('unchanged disabled voice status is sent after each authorized desktop recovery', async () => {
  const sockets = [], sent = [];
  class WebSocketRef {
    static OPEN = 1;
    constructor() { this.readyState = 1; sockets.push(this); }
    send(value) { sent.push(JSON.parse(value)); }
    close() {}
  }
  let relay;
  const connection = createConnection({
    windowRef: {
      location: { hostname: '127.0.0.1', protocol: 'http:', port: '8101' },
      electronAPI: { getBackendBootstrap: async () => ({ wsAuthToken: 'test-only' }) },
    },
    WebSocketRef,
    params: new URLSearchParams('wsPort=8100&httpPort=8101&token=test-only'),
    onMessage: message => relay.handleServerMessage(message),
  });
  const voiceStore = makeVoiceStore({ status: 'disabled', runtime: { enabled: false, available: true } });
  relay = createVoiceStatusRelay({
    voiceStore, watchRef: () => () => {},
    send: payload => connection.getAuthorizationScope() === 'full-control' ? connection.send(payload) : false,
  });
  for (let index = 0; index < 2; index += 1) {
    await connection.initialize();
    const viewerSocket = connection.getWs();
    viewerSocket.onopen();
    const staleAuthorization = viewerSocket.onmessage;
    assert.equal(sent.length, index, 'opening is not authorization');
    viewerSocket.onmessage({ data: JSON.stringify({ type: 'authorizationScope', scope: 'read-only' }) });
    assert.equal(connection.getWs(), null, 'a desktop viewer grant retires the rejected connection');
    assert.equal(sent.length, index);
    await connection.connect();
    const authorizedSocket = connection.getWs();
    authorizedSocket.onopen();
    staleAuthorization({ data: JSON.stringify({ type: 'authorizationScope', scope: 'full-control' }) });
    assert.equal(sent.length, index, 'a retired socket cannot authorize a voice status relay');
    authorizedSocket.onmessage({ data: JSON.stringify({ type: 'authorizationScope', scope: 'full-control' }) });
    assert.equal(sent.length, index + 1, 'authorized reconnect sends an unchanged snapshot');
    assert.equal(sent[index].status, 'disabled');
  }
  assert.equal(sockets.length, 4, 'each rejected desktop session is replaced by a fresh authorized connection');
  relay.stop();
});
