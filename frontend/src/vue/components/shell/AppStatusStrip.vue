<script setup>
import { computed } from 'vue';
import AppTooltip from '../shared/AppTooltip.vue';
import { useProfilesStore } from '../../stores/aircraft/profiles.js';
import { useSettingsFormStore } from '../../stores/settings/settings-form.js';
import { useSettingsUiStore } from '../../stores/settings/settings-ui.js';
import { useStatusStore } from '../../stores/system/status.js';

const SIMULATORS = {
  msfs: { label: 'MSFS 2024', protocol: 'KittyHawk' },
  xplane: { label: 'X-Plane 12', protocol: 'XPLANE_WEB' },
};

const status = useStatusStore();
const profiles = useProfilesStore();
const settingsForm = useSettingsFormStore();
const settingsUi = useSettingsUiStore();

// The running backend names the simulator; the saved choice applies after restart.
const running = computed(() => SIMULATORS[status.runningSimulator] || null);
const saved = computed(() => SIMULATORS[profiles.selectedSimulator] || null);
const label = computed(() => {
  if (status.websocket !== 'ready') return status.websocketLabel;
  if (status.primarySource?.connected) return running.value ? 'Connected' : status.websocketLabel;
  return 'Waiting for simulator';
});
const canSwitch = computed(() => Boolean(running.value)
  && profiles.authorizationScope === 'full-control' && settingsUi.restartActionAvailable);
const restartPending = computed(() => Boolean(saved.value && running.value && saved.value !== running.value));
const target = computed(() => {
  if (!running.value) return null;
  if (restartPending.value) return saved.value;
  return running.value === SIMULATORS.msfs ? SIMULATORS.xplane : SIMULATORS.msfs;
});
const switching = computed(() => settingsUi.restartActionBusy || settingsUi.restartActionSaving);
const blockedReason = computed(() => {
  if (switching.value) return '';
  if (!saved.value) return 'Loading settings...';
  if (settingsForm.pendingVisible) return 'Save or discard your Settings changes first.';
  if (settingsForm.saveBusy || settingsForm.reloadBusy) return 'Wait for Settings to finish saving.';
  return '';
});
const actionLabel = computed(() => {
  if (settingsUi.restartActionSaving) return 'Saving...';
  if (settingsUi.restartActionBusy) return 'Restarting...';
  return restartPending.value ? 'Restart now' : `Switch to ${target.value?.label || ''}`;
});
const recordingActive = computed(() => status.recording.status === 'recording');

function togglePanel(open, toggle) {
  // A previous attempt's error belongs to that attempt, not a fresh look.
  if (!open && !switching.value) settingsUi.clearSimulatorSwitchError();
  toggle();
}

function switchSimulator() {
  if (!canSwitch.value || !target.value || blockedReason.value || settingsUi.restartActionDisabled) return false;
  return settingsUi.requestSimulatorSwitch(target.value.protocol);
}
</script>

<template>
  <div class="flex items-center gap-3 min-w-0">
    <AppTooltip v-if="canSwitch" placement="bottom-start" tooltip-class="w-64" anchor-tag="div" interactive trigger-mode="click" label="Simulator">
      <template #default="{ open, toggle, tooltipId }">
        <button id="header-simulator-btn" type="button" class="header-status-trigger header-simulator-trigger"
          aria-haspopup="dialog" :aria-expanded="open" :aria-controls="tooltipId" @click="togglePanel(open, toggle)">
          <span class="w-2.5 h-2.5 rounded-full shrink-0" :class="status.websocketClass" :style="status.websocketStyle" aria-hidden="true" />
          <span class="flex flex-col leading-tight min-w-0">
            <span class="header-simulator-name">{{ running.label }}</span>
            <span class="truncate text-xs text-muted-fg" role="status" :data-connection="status.websocket">{{ label }}</span>
          </span>
          <svg class="header-simulator-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
        </button>
      </template>
      <template #content>
        <div class="text-xs font-semibold text-fg">Simulator</div>
        <p v-if="restartPending" class="mt-1 text-xs text-muted-fg">{{ saved.label }} starts after restart.</p>
        <!-- Progress keeps the button focusable: disabling the focused control
             mid-click drops keyboard focus to the page if the switch fails. -->
        <button id="header-simulator-switch" type="button"
          class="ff-button-secondary mt-2 w-full justify-center px-3 py-1.5 text-xs disabled:cursor-not-allowed disabled:opacity-50"
          :class="{ 'cursor-wait opacity-60': switching }"
          :disabled="Boolean(blockedReason) || (!switching && settingsUi.restartActionDisabled)"
          :aria-disabled="switching ? 'true' : undefined" aria-describedby="header-simulator-note" @click="switchSimulator">
          {{ actionLabel }}
        </button>
        <p id="header-simulator-note" class="mt-2 text-xs text-muted-fg">
          {{ blockedReason || 'FlightFabric restarts.' }}
          <span v-if="recordingActive && !blockedReason" class="block text-warning">Ends and saves the current recording.</span>
        </p>
        <p v-if="settingsUi.simulatorSwitchError" class="mt-2 text-xs text-danger" role="alert">{{ settingsUi.simulatorSwitchError }}</p>
      </template>
    </AppTooltip>

    <div v-else class="flex items-center gap-2 min-w-0">
      <div class="w-2.5 h-2.5 rounded-full shrink-0" :class="status.websocketClass" :style="status.websocketStyle" />
      <div class="flex flex-col leading-tight min-w-0">
        <span v-if="running" class="header-simulator-name">{{ running.label }}</span>
        <span class="truncate text-xs text-muted-fg" role="status" :data-connection="status.websocket">{{ label }}</span>
      </div>
    </div>
  </div>
</template>
