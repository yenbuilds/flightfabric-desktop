<script setup>
import { computed } from 'vue';
import { isRemoteView } from '../../../app/remote-view.js';
import { useProfilesStore } from '../../stores/aircraft/profiles.js';
import { useStatusStore } from '../../stores/system/status.js';

const profiles = useProfilesStore();
const status = useStatusStore();
const remote = isRemoteView(typeof window !== 'undefined' ? window.location : globalThis.location);

// The pairing form already handles connection progress and requests.
// Only explain an access problem confirmed by the current PC session.
const pairingProblem = computed(() => {
  if (!remote || status.websocket !== 'ready' || !profiles.authorizationAcknowledged
    || profiles.authorizationScope !== 'read-only') return '';
  const reason = profiles.aircraftControlPairingStatus;
  return reason === 'disabled' || reason === 'expired' ? reason : '';
});
</script>

<template>
  <aside v-if="pairingProblem" id="second-screen-guide" class="mb-3 text-sm text-warning" role="status">
    <p v-if="pairingProblem === 'expired'" id="second-screen-pairing-expired">
      Control access has expired. Request a new code below, then approve it on your PC.
    </p>
    <p v-else id="second-screen-pairing-disabled">
      To enable controls, open Settings → Devices on your PC, allow aircraft controls, save and restart FlightFabric.
    </p>
  </aside>
</template>
