<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { isRemoteView } from '../../../app/remote-view.js';
import { useProfilesStore } from '../../stores/aircraft/profiles.js';
import { useStatusStore } from '../../stores/system/status.js';
import SetupIllustration from '../shared/SetupIllustration.vue';

const props = defineProps({ standalone: Boolean });
const STORAGE_KEY = 'ff_device_pairing_request_v1';
const requestId = ref('');
const confirmationCode = ref('');
const terminal = ref(false);
const expiresAt = ref(0);
const status = ref('idle');
const error = ref('');
const pollInterrupted = ref(false);
const nowMs = ref(Date.now());
let pollTimer = null;
let clockTimer = null;
let reloadTimer = null;
let inFlight = null;
const profiles = useProfilesStore();
const appStatus = useStatusStore();

const isPending = computed(() => status.value === 'pending');
const remainingSeconds = computed(() => Math.max(0, Math.ceil((expiresAt.value - nowMs.value) / 1000)));
const remainingLabel = computed(() => {
  const seconds = remainingSeconds.value;
  const minutes = Math.floor(seconds / 60);
  const remainder = String(seconds % 60).padStart(2, '0');
  return `${minutes}:${remainder}`;
});
const controlsPaired = computed(() => (
  profiles.authorizationScope === 'aircraft-control' || profiles.authorizationScope === 'full-control'
));
const backendReady = computed(() => props.standalone || appStatus.websocket === 'ready');
const isRemoteSecondScreen = computed(() => isRemoteView(typeof window !== 'undefined' ? window.location : globalThis.location));

function storage() {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function clearRequest() {
  requestId.value = '';
  confirmationCode.value = '';
  expiresAt.value = 0;
  try {
    storage()?.removeItem(STORAGE_KEY);
  } catch {}
}

function saveRequest() {
  try {
    storage()?.setItem(STORAGE_KEY, JSON.stringify({
      requestId: requestId.value,
      confirmationCode: confirmationCode.value,
      terminal: terminal.value,
      expiresAt: expiresAt.value,
    }));
  } catch {
    // Pairing still works when private browsing or storage policy blocks sessionStorage.
  }
}

// One HTTP operation owns the form, including polls resumed after a reload.
function beginRequest() {
  const controller = new AbortController();
  const deadline = window.setTimeout(() => controller.abort(), 10000);
  const cancelled = new Promise((_, reject) => {
    controller.signal.addEventListener('abort', () => reject(new Error('Pairing interrupted')), { once: true });
  });
  inFlight = controller;
  return {
    load(path, options) {
      const reply = fetch(path, {
        ...options, cache: 'no-store', credentials: 'same-origin', signal: controller.signal,
      }).then(async response => ({ ok: response.ok, payload: await response.json() }));
      return Promise.race([reply, cancelled]);
    },
    current: () => inFlight === controller,
    finish() {
      window.clearTimeout(deadline);
      if (inFlight === controller) inFlight = null;
    },
  };
}

async function checkRequest() {
  if (!requestId.value || inFlight) return;
  const owner = beginRequest();
  try {
    const { ok, payload } = await owner.load(`/api/device-pairing/status?requestId=${encodeURIComponent(requestId.value)}`);
    if (!owner.current()) return;
    if (ok && payload?.status === 'approved') {
      clearRequest();
      status.value = 'approved';
      error.value = '';
      pollInterrupted.value = false;
      reloadTimer = window.setTimeout(() => {
        const controls = payload.scope === 'aircraft-control';
        if (props.standalone) {
          window.location.replace(payload.scope === 'full-control' ? '/' : (controls ? '/phone?tab=autopilot' : '/phone'));
        } else {
          const destination = new URL(window.location.href);
          if (controls) destination.searchParams.set('tab', 'autopilot');
          window.location.replace(destination.href);
        }
      }, 700);
      return;
    }
    if (payload?.status === 'expired' || payload?.status === 'disabled') {
      clearRequest();
      status.value = payload.status;
      error.value = '';
      pollInterrupted.value = false;
      return;
    }
    if (ok && payload?.status === 'pending') {
      if (Number(payload.expiresAt) > 0) expiresAt.value = Number(payload.expiresAt);
      pollInterrupted.value = false;
      return;
    }
    pollInterrupted.value = true;
  } catch {
    // A short network interruption should not discard a valid approval request.
    if (owner.current()) pollInterrupted.value = true;
  } finally {
    owner.finish();
  }
}

async function requestAccess() {
  if (!backendReady.value || inFlight || isPending.value || status.value === 'approved') return;
  const owner = beginRequest();
  status.value = 'requesting';
  error.value = '';
  try {
    const { ok, payload } = await owner.load('/api/device-pairing/request', {
      method: 'POST',
      headers: { 'X-Flight-Fabric-Pairing': '1' },
    });
    if (!owner.current()) return;
    if (!ok || !payload?.requestId || !/^\d{6}$/.test(payload.confirmationCode)) {
      error.value = payload?.error === 'pairing_disabled'
        ? 'Phone and tablet access is disabled on the PC.'
        : (payload?.error === 'too_many_requests'
          ? 'Too many pending requests. Wait up to two minutes and try again.'
          : 'FlightFabric could not start pairing. Reload this page and try again.');
      status.value = 'idle';
      return;
    }
    requestId.value = payload.requestId;
    confirmationCode.value = payload.confirmationCode;
    terminal.value = payload.terminal === true;
    expiresAt.value = Number(payload.expiresAt) || 0;
    nowMs.value = Date.now();
    saveRequest();
    status.value = 'pending';
    pollInterrupted.value = false;
  } catch {
    if (!owner.current()) return;
    error.value = 'Could not request access. Check the address shown on your PC and try again.';
    status.value = 'idle';
  } finally {
    owner.finish();
  }
  if (isPending.value) void checkRequest();
}

onMounted(() => {
  try {
    const saved = JSON.parse(storage()?.getItem(STORAGE_KEY) || '{}');
    if (typeof saved.requestId === 'string' && /^\d{6}$/.test(saved.confirmationCode) && Number(saved.expiresAt) > 0) {
      requestId.value = saved.requestId;
      confirmationCode.value = saved.confirmationCode;
      terminal.value = saved.terminal === true;
      expiresAt.value = Number(saved.expiresAt);
      status.value = 'pending';
    }
  } catch {}
  if (isPending.value) void checkRequest();
  pollTimer = window.setInterval(() => {
    if (isPending.value) void checkRequest();
  }, 2500);
  clockTimer = window.setInterval(() => {
    nowMs.value = Date.now();
  }, 1000);
});

onUnmounted(() => {
  inFlight?.abort();
  inFlight = null;
  if (pollTimer) window.clearInterval(pollTimer);
  if (clockTimer) window.clearInterval(clockTimer);
  if (reloadTimer) window.clearTimeout(reloadTimer);
  pollTimer = null;
  clockTimer = null;
  reloadTimer = null;
});
</script>

<template>
  <section v-if="standalone || (isRemoteSecondScreen && !controlsPaired && profiles.aircraftControlPairingStatus !== 'disabled')"
    id="device-pairing-request" class="rounded border border-primary/30 bg-primary/10 p-4 shadow-lg shadow-black/10"
    :class="standalone ? 'mx-auto my-auto w-[calc(100%-2rem)] max-w-md' : 'mb-4'" aria-labelledby="device-pairing-title">
    <div class="flex items-start gap-3">
      <SetupIllustration kind="phone" class="max-[400px]:!hidden !w-16 !h-14" />
      <div class="min-w-0 flex-1" aria-live="polite">
        <h2 id="device-pairing-title" class="font-semibold text-fg" :class="standalone ? 'text-lg' : 'text-sm'">{{ standalone ? 'Connect to FlightFabric' : 'Enable controls on this device' }}</h2>
        <p v-if="(status === 'idle' || status === 'requesting') && backendReady" id="device-pairing-intro" class="mt-1 text-sm leading-5 text-muted-fg">Request a code, then approve the matching code on your FlightFabric PC.</p>
        <p v-else-if="(status === 'idle' || status === 'requesting') && !backendReady" id="device-pairing-connecting" class="mt-1 text-xs leading-5 text-muted-fg">Waiting for the FlightFabric PC. Pairing will be available when this dashboard connects.</p>
        <template v-if="isPending">
          <div class="mt-3 rounded border border-primary/30 bg-panel/70 p-3">
            <div class="text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-fg">Match this code on the PC</div>
            <div id="device-pairing-code" class="mt-1 font-mono text-3xl font-semibold tracking-[0.2em] text-primary" :aria-label="`Pairing code ${confirmationCode.split('').join(' ')}`">{{ confirmationCode }}</div>
          </div>
          <p v-if="terminal" class="mt-2 text-sm leading-5 text-fg">For full desktop access, enter <code>approve {{ confirmationCode }}</code> in the FlightFabric terminal on this PC.</p>
          <p v-else class="mt-2 text-sm leading-5 text-fg">Approve this code on your PC. If you closed the prompt, open <strong class="font-medium">Connect phone → Review requests</strong>.</p>
          <p class="mt-1 text-xs leading-5 text-muted-fg">Waiting for approval · expires in {{ remainingLabel }}</p>
          <p v-if="pollInterrupted" id="device-pairing-poll-warning" class="mt-2 text-xs leading-5 text-warning">Connection interrupted. FlightFabric will keep checking.</p>
        </template>
        <p v-else-if="status === 'approved'" id="device-pairing-approved" class="mt-2 text-sm leading-5 text-success">Access approved. Connecting this device...</p>
        <p v-else-if="status === 'expired'" class="mt-2 text-xs leading-5 text-warning">That request expired. Request a new code when you are ready.</p>
        <p v-else-if="status === 'disabled'" class="mt-2 text-xs leading-5 text-warning">Enable phone and tablet access on your PC and restart FlightFabric.</p>
        <p v-if="error" id="device-pairing-error" class="mt-2 text-xs leading-5 text-danger" role="alert">{{ error }}</p>
        <template v-if="!isPending && status !== 'approved'">
          <p id="device-pairing-privacy" class="mt-2 text-sm leading-5 text-warning">Browser connections are unencrypted. Use only on a trusted private network. Never use work, school or public networks.</p>
          <button
            id="device-pairing-request-btn"
            aria-describedby="device-pairing-privacy"
            type="button"
            class="ff-button-primary mt-3 px-4 py-2 text-sm"
            :disabled="status === 'requesting' || !backendReady"
            @click="requestAccess"
          >
            {{ status === 'requesting' ? 'Requesting...' : !backendReady ? 'Waiting for connection...' : standalone ? 'Request access' : 'Request aircraft controls' }}
          </button>
        </template>
      </div>
    </div>
  </section>
</template>
