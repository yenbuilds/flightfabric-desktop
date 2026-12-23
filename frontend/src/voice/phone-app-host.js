import { watch } from 'vue';

// Desktop window side of the FlightFabric phone app. The backend relays a
// paired phone's push-to-talk audio here, and this adapter substitutes only
// the PCM source. The voice controller keeps recognition, interpretation and
// command results; its status goes back only to the phone that spoke.
const BUSY = new Set(['starting', 'listening', 'finishing', 'sending']);
const NOT_READY = new Set(['initializing', 'unavailable', 'disabled', 'blocked']);
const HOST_FRAME_HEADER = 44;

export function phoneVoiceAvailability(voiceStore) {
  if (voiceStore?.bridgeAvailable !== true) return { available: false, message: 'Voice control runs in the FlightFabric desktop app.' };
  if (voiceStore.runtime?.enabled !== true) return { available: false, message: 'Turn on voice control in FlightFabric on your PC.' };
  if (NOT_READY.has(voiceStore.status)) {
    return { available: false, message: String(voiceStore.statusText || 'Voice control is not ready on the PC.').slice(0, 400) };
  }
  return { available: true, message: '' };
}

export function createPhoneAppHost({ controller, voiceStore, getHttpBase, globalRef = globalThis, watchRef = watch }) {
  let socket = null, active = null, disposed = false, connecting = false, retry = null, generation = 0;
  let pendingConnection = null, socketDeadline = null;
  function send(message) {
    if (!socket || socket.readyState !== 1 || socket.bufferedAmount > 131072) return false;
    socket.send(JSON.stringify(message));
    return true;
  }
  function cancel() {
    const old = active;
    active = null;
    if (!old) return;
    old.rejectStart?.(new Error('Phone recording cancelled.'));
    void controller.cancelRemote(old.id);
  }
  function publishAvailability() {
    return send({ kind: 'availability', ...phoneVoiceAvailability(voiceStore) });
  }
  const unwatchStatus = watchRef(() => [voiceStore.status, voiceStore.statusText, voiceStore.transcript], () => {
    const session = active;
    if (!session || !session.started) return;
    const done = !BUSY.has(voiceStore.status);
    send({ kind: 'status', id: session.id, status: voiceStore.status, message: voiceStore.statusText,
      transcript: voiceStore.transcript, done });
    if (done && active === session) active = null;
  // Store actions update status and its text separately. Publish the completed
  // action, so a terminal status cannot reach the phone before its text.
  }, { flush: 'post' });
  const unwatchAvailability = watchRef(() => JSON.stringify(phoneVoiceAvailability(voiceStore)), () => { publishAvailability(); });

  async function handleMessage(event) {
    if (event.data instanceof ArrayBuffer) {
      const session = active;
      if (!session || event.data.byteLength < HOST_FRAME_HEADER + 4) return;
      const id = new TextDecoder().decode(new Uint8Array(event.data, 0, 32));
      if (session.id !== id) return;
      const view = new DataView(event.data);
      const count = view.getUint32(40, true);
      if (count * 4 !== event.data.byteLength - HOST_FRAME_HEADER) return cancel();
      const samples = new Float32Array(count);
      for (let index = 0; index < count; index++) samples[index] = view.getFloat32(HOST_FRAME_HEADER + index * 4, true);
      session.callbacks?.onChunk({ sequence: view.getUint32(32, true), sampleRate: view.getUint32(36, true), samples });
      return;
    }
    let msg;
    try { msg = JSON.parse(event.data); } catch { return; }
    if (!msg || typeof msg !== 'object') return;
    if (msg.kind === 'start') {
      if (active) { send({ kind: 'error', id: msg.id, message: 'Voice control is busy. Try again after the current command.' }); return; }
      const session = { id: String(msg.id || ''), started: false, finished: false, callbacks: null };
      active = session;
      const accepted = await controller.beginRemote(session.id, (callbacks) => {
        session.callbacks = callbacks;
        return {
          start: () => new Promise((resolve, reject) => {
            session.rejectStart = reject;
            session.resolveStart = () => resolve({ deviceLabel: 'Phone microphone' });
            session.started = true;
            if (!send({ kind: 'ready', id: session.id })) reject(new Error('Phone connection was lost.'));
          }),
          stop: async () => { if (!session.finished) throw new Error('Phone audio did not finish. Please try again.'); },
          cancel: async () => { session.rejectStart?.(new Error('Phone recording cancelled.')); },
        };
      });
      if (!accepted && active === session) {
        // Only a not-ready status explains itself; other refusals mean the PC
        // is recording, setting up or still showing a result.
        send({ kind: 'error', id: session.id, message: NOT_READY.has(voiceStore.status) && voiceStore.statusText
          ? String(voiceStore.statusText).slice(0, 400)
          : 'Voice control is busy on the PC. Try again in a moment.' });
        active = null;
      }
      return;
    }
    const session = active;
    if (!session || msg.id !== session.id) return;
    if (msg.kind === 'capturing') session.resolveStart?.();
    else if (msg.kind === 'finish') { session.finished = true; void controller.finishRemote(session.id); }
    else if (msg.kind === 'cancel') cancel();
  }

  async function connect() {
    clearTimeout(retry); retry = null;
    if (disposed || connecting || socket) return;
    connecting = true;
    const owner = ++generation;
    const request = new AbortController(); pendingConnection = request;
    const cancelled = new Promise((_, reject) => request.signal.addEventListener('abort',
      () => reject(new Error('PC voice connection timed out.')), { once: true }));
    const timeout = setTimeout(() => request.abort(), 10000);
    try {
      const base = new URL(getHttpBase());
      if (base.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(base.hostname) || base.username || base.password) return;
      const result = await Promise.race([globalRef.electronAPI.getBackendBootstrap(), cancelled]);
      const bootstrap = result?.body || result;
      if (disposed || owner !== generation) return;
      // Electron resolves transport failures as { ok: false, body: ... }.
      if (result?.ok === false || typeof bootstrap?.wsAuthToken !== 'string' || !bootstrap.wsAuthToken) {
        throw new Error('PC voice connection is not ready.');
      }
      if (bootstrap.phoneAppSupported !== true) return;
      const url = new URL('/phone-app/host', base);
      if (result?.port !== undefined) {
        if (!Number.isInteger(result.port) || result.port < 1 || result.port > 65535) return;
        url.port = String(result.port);
      }
      url.protocol = 'ws:';
      url.searchParams.set('token', bootstrap.wsAuthToken);
      const current = new globalRef.WebSocket(url.href);
      socket = current; current.binaryType = 'arraybuffer';
      socketDeadline = setTimeout(() => { if (socket === current && current.readyState !== 1) current.close(); }, 8000);
      current.onopen = () => {
        if (socket !== current) return;
        clearTimeout(socketDeadline); socketDeadline = null;
        publishAvailability();
      };
      current.onmessage = (event) => { if (socket === current) void handleMessage(event); };
      current.onerror = () => {};
      current.onclose = () => {
        if (socket !== current) return;
        clearTimeout(socketDeadline); socketDeadline = null;
        socket = null; cancel();
        if (!disposed) retry = setTimeout(() => void connect(), 3000);
      };
    } catch {
      if (!disposed && owner === generation) retry = setTimeout(() => void connect(), 3000);
    } finally {
      clearTimeout(timeout);
      if (pendingConnection === request) { pendingConnection = null; connecting = false; }
    }
  }

  return {
    connect,
    dispose() {
      disposed = true; generation++;
      pendingConnection?.abort();
      clearTimeout(retry); clearTimeout(socketDeadline);
      cancel(); unwatchStatus(); unwatchAvailability();
      const old = socket; socket = null; old?.close();
    },
  };
}
