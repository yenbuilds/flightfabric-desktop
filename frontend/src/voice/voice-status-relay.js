import { watch } from 'vue';

// Relay fixed states and configuration only. Desktop and phone feedback can
// quote speech in the transcript, the command description or a status message.
const RELAY_STATES = new Set([
  'initializing', 'unavailable', 'disabled', 'blocked', 'ready', 'starting', 'listening',
  'finishing', 'transcribed', 'sending', 'sent', 'failed', 'error', 'unmatched',
]);

export function voiceStatusSnapshot(voiceStore, aircraftControlsStore = null) {
  const runtime = voiceStore?.runtime || {};
  const status = voiceStore?.status;
  return {
    type: 'voiceStatus',
    status: RELAY_STATES.has(status) ? status : 'unknown',
    shortcut: String(runtime.shortcut || ''),
    enabled: runtime.enabled === true,
    available: voiceStore?.bridgeAvailable === true && runtime.available === true,
    profileKey: String(aircraftControlsStore?.aircraftCommandCatalogue?.profileKey || ''),
  };
}

/**
 * Publish the voice status whenever it changes, and again on demand after a
 * reconnect. `send` returns false when the socket is not open; the next
 * change or resync retries. Only the desktop voice bridge relays: browser
 * sessions have no voice runtime and no privilege to relay one.
 */
export function createVoiceStatusRelay({
  voiceStore,
  aircraftControlsStore = null,
  send,
  watchRef = watch,
} = {}) {
  if (!voiceStore || typeof send !== 'function') {
    throw new TypeError('createVoiceStatusRelay requires voiceStore and send');
  }
  let lastKey = '';

  function publish({ force = false } = {}) {
    if (voiceStore.bridgeAvailable !== true) return false;
    const snapshot = voiceStatusSnapshot(voiceStore, aircraftControlsStore);
    const key = JSON.stringify(snapshot);
    if (!force && key === lastKey) return false;
    let sent = false;
    try {
      sent = send(snapshot) !== false;
    } catch {
      sent = false;
    }
    if (sent) lastKey = key;
    return sent;
  }

  const stop = watchRef(
    () => JSON.stringify(voiceStatusSnapshot(voiceStore, aircraftControlsStore)),
    () => { publish(); },
  );

  return {
    publish,
    resync: () => publish({ force: true }),
    // WebSocket open precedes the server's authorization acknowledgement.
    // Retry even an unchanged status once this connection is authorized.
    handleServerMessage: (message) => (
      message?.type === 'authorizationScope' && message.scope === 'full-control'
        ? publish({ force: true })
        : false
    ),
    stop: () => { if (typeof stop === 'function') stop(); },
  };
}
