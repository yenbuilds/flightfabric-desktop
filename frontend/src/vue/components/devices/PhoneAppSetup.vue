<script setup>
import { computed, onUnmounted, ref, watch } from 'vue';
import { useSystemHostStore } from '../../stores/system/system-host.js';
import RemoteBrowserQr from './RemoteBrowserQr.vue';

// Desktop-only setup for the FlightFabric phone app: the pinned-TLS listener,
// one-time pairing codes and the paired phones. Changes are local-only HTTP
// calls with the desktop session token; the backend enforces that boundary.
const props = defineProps({ active: { type: Boolean, default: false } });
const host = useSystemHostStore();
const info = ref(null);
const busy = ref(false);
const error = ref('');
let disposed = false, request = null, poll = null, revision = 0;

const enabled = computed(() => info.value?.enabled === true);
const pairing = computed(() => (enabled.value ? info.value?.pairing || null : null));
const devices = computed(() => (Array.isArray(info.value?.devices) ? info.value.devices : []));
const full = computed(() => devices.value.length >= (Number(info.value?.maxDevices) || 8));
const voiceHint = computed(() => (enabled.value && info.value?.hostConnected && info.value.voice?.available === false
  ? String(info.value.voice.message || '') : ''));

function lastSeen(device) {
  if (device.connected) return 'Connected';
  const date = new Date(Number(device.lastSeenAt));
  return Number.isFinite(date.getTime()) ? `Last connected ${date.toLocaleDateString()}` : 'Not connected';
}
function schedule() {
  clearTimeout(poll); poll = null;
  if (disposed || !props.active) return;
  // A shown pairing code waits for the phone; otherwise refresh connections slowly.
  poll = setTimeout(() => void call(), pairing.value || info.value?.preparing ? 1500 : 8000);
}
async function call(action = null) {
  if (disposed || busy.value) return false;
  const owner = ++revision;
  request?.abort();
  const abort = new AbortController();
  request = abort;
  clearTimeout(poll); poll = null;
  if (action) { busy.value = true; error.value = ''; }
  const timer = setTimeout(() => abort.abort(), 15000);
  try {
    const result = await window.electronAPI?.getBackendBootstrap?.();
    if (disposed || owner !== revision) return false;
    const token = (result?.body || result)?.wsAuthToken;
    const port = result?.port ?? host.backendHttpPort ?? host.networkInfo?.httpPort;
    if (!token || !Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Reconnect FlightFabric, then try again.');
    const response = await fetch(`http://127.0.0.1:${port}/api/phone-app`, {
      method: action ? 'POST' : 'GET', cache: 'no-store', signal: abort.signal,
      headers: { 'X-FlightFabric-Token': token, ...(action ? { 'Content-Type': 'application/json' } : {}) },
      ...(action ? { body: JSON.stringify(action) } : {}),
    });
    const next = await response.json();
    if (disposed || owner !== revision) return false;
    if (next && typeof next.enabled === 'boolean') info.value = next;
    if (!response.ok) throw new Error(next?.error || 'The phone app setting could not be changed.');
    if (!action) error.value = typeof next.error === 'string' ? next.error : '';
    return true;
  } catch (failure) {
    if (!disposed && owner === revision) {
      error.value = failure?.name === 'AbortError' ? 'FlightFabric did not respond. Try again.' : String(failure?.message || failure);
    }
    return false;
  } finally {
    clearTimeout(timer);
    if (owner === revision) { request = null; busy.value = false; schedule(); }
  }
}
// A refused or failed change leaves the checkbox showing the actual state.
async function toggle(event) {
  const target = event.target;
  await call({ action: target.checked ? 'enable' : 'disable' });
  if (!disposed) target.checked = enabled.value;
}
watch(() => props.active, (value) => {
  if (value) void call();
  else { revision++; request?.abort(); request = null; busy.value = false; clearTimeout(poll); poll = null; }
}, { immediate: true });
onUnmounted(() => {
  disposed = true; revision++;
  request?.abort(); clearTimeout(poll);
});
</script>

<template>
  <div class="phone-app" data-phone-app>
    <h4>FlightFabric phone app</h4>
    <p class="phone-app-copy">Push to talk from your phone. Speech is recognized on this PC.</p>
    <label class="phone-app-choice">
      <input type="checkbox" data-phone-app-enable :checked="enabled" :disabled="busy || !info || info.preparing"
        @change="toggle" />
      <span>{{ info?.preparing ? 'Starting the phone app connection…' : 'Use the phone app' }}</span>
    </label>
    <template v-if="enabled">
      <div v-if="pairing" class="phone-app-scan">
        <RemoteBrowserQr id="phone-app-qr" :value="pairing.link" label="Scan in the FlightFabric app to pair this PC" />
        <div>
          <h4>Scan in the FlightFabric app</h4>
          <p class="phone-app-copy">The code works once, for 5 minutes.</p>
          <button type="button" class="ff-button-secondary" data-phone-app-cancel :disabled="busy" @click="call({ action: 'cancel-pair' })">Cancel</button>
        </div>
      </div>
      <button v-else type="button" class="ff-button-primary" data-phone-app-pair :disabled="busy || full" @click="call({ action: 'pair' })">Pair a phone</button>
      <p v-if="!pairing && full" class="phone-app-copy">Remove a phone to pair another.</p>
      <ul v-if="devices.length" class="phone-app-devices" aria-label="Paired phones">
        <li v-for="device in devices" :key="device.id" data-phone-app-device>
          <span class="phone-app-device-name">{{ device.name }}</span>
          <span class="phone-app-copy">{{ lastSeen(device) }}</span>
          <button type="button" class="ff-button-secondary" :disabled="busy" @click="call({ action: 'remove', deviceId: device.id })">Remove</button>
        </li>
      </ul>
      <p v-if="voiceHint" class="phone-app-copy text-warning" role="status">{{ voiceHint }}</p>
    </template>
    <p v-if="error" class="phone-app-copy text-danger" role="alert">{{ error }}</p>
    <button v-if="error && !enabled && !busy" type="button" class="ff-button-secondary" data-phone-app-reset
      @click="call({ action: 'reset' })">Reset phone pairing</button>
  </div>
</template>

<style scoped>
.phone-app { margin-top: 1.5rem; padding-top: 1.25rem; border-top: 1px solid rgb(var(--border)); }
.phone-app h4 { font-size: 1rem; font-weight: 600; color: rgb(var(--foreground)); }
.phone-app-copy { margin: .5rem 0; color: rgb(var(--muted-foreground)); font-size: .8125rem; line-height: 1.6; max-width: 42rem; }
.phone-app-copy.text-danger { color: rgb(var(--danger)); }
.phone-app-copy.text-warning { color: rgb(var(--warning)); }
.phone-app-choice { display: flex; align-items: center; gap: .75rem; min-height: 2.75rem; font-size: .875rem; cursor: pointer; }
.phone-app-choice input { flex: none; width: 1.15rem; height: 1.15rem; accent-color: rgb(var(--primary)); }
.phone-app-scan { display: flex; align-items: flex-start; gap: 1.5rem; padding-block: 1rem; }
.phone-app-scan :deep(#phone-app-qr) { width: 12rem; height: 12rem; box-shadow: none; }
.phone-app-devices { margin-top: 1rem; display: grid; gap: .75rem; max-width: 28rem; }
/* Name above its connection state, with Remove beside both at every width. */
.phone-app-devices li { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; column-gap: 1rem; min-height: 2.75rem; }
.phone-app-devices li .phone-app-copy { margin: 0; }
.phone-app-devices li button { grid-row: 1 / span 2; grid-column: 2; }
.phone-app-device-name { font-size: .875rem; color: rgb(var(--foreground)); overflow-wrap: anywhere; }
.phone-app :is(button, input):focus-visible { outline: 2px solid rgb(var(--primary)); outline-offset: 3px; }
@media (max-width: 600px) {
  .phone-app-scan { flex-direction: column; gap: .75rem; }
}
</style>
