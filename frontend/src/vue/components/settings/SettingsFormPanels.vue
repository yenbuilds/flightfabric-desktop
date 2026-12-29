<script setup>
import HelpTooltip from '../shared/HelpTooltip.vue';
import ToolbarPanelSettingsPanel from './ToolbarPanelSettingsPanel.vue';
import SettingsSectionWatermark from './SettingsSectionWatermark.vue';
import PhoneTabletSetup from '../devices/PhoneTabletSetup.vue';
import { useSettingsEditorStore } from '../../stores/settings/settings-editor.js';
import { useSettingsUiStore } from '../../stores/settings/settings-ui.js';
const settings = useSettingsEditorStore();
const settingsUi = useSettingsUiStore();
defineProps({ section: { type: String, default: 'all' } });
</script>

<template>
  <div class="settings-panel-grid">
    <PhoneTabletSetup v-if="section === 'all' || section === 'devices'" />

    <ToolbarPanelSettingsPanel v-if="section === 'all' || section === 'devices'" />

    <section v-if="section === 'all' || section === 'general'" id="settings-general" data-settings-section tabindex="-1" class="settings-panel settings-panel--illustrated">
      <SettingsSectionWatermark kind="recording" />
      <div class="settings-panel-header">
        <div class="settings-panel-title-row">
          <h3 class="settings-panel-title">General</h3>
        </div>
      </div>

      <div class="settings-preferences-stack">
        <div class="settings-runtime-connection">
          <div class="settings-label-row">
            <label for="setting-simconnect-protocol" class="block text-xs text-gray-400 uppercase tracking-wider">Simulator Connection</label>
            <HelpTooltip label="Simulator connection help">MSFS requires the 2024 version. Save and restart FlightFabric after changing simulators.</HelpTooltip>
          </div>
          <select form="settings-form"
            id="setting-simconnect-protocol"
            v-model="settings.simconnectProtocol"
            class="w-full bg-surface-200 border border-surface-300 text-sm text-gray-100 px-3 py-2.5 focus:outline-none focus:border-cyan-500/50 focus:ring-1 focus:ring-cyan-500/20"
            style="font-family: 'B612 Mono', monospace;"
          >
            <option value="KittyHawk">Microsoft Flight Simulator 2024</option>
            <option value="XPLANE_WEB">X-Plane 12 Web API (experimental)</option>
          </select>
        </div>

        <div class="settings-option-row flex items-center gap-3">
          <input form="settings-form" id="setting-recording-auto-start" v-model="settings.recordingAutoStart" type="checkbox" class="h-4 w-4 rounded border-surface-300 bg-surface-100 text-cyan-400 focus:ring-cyan-500/30" aria-describedby="setting-recording-auto-start-help" />
          <div class="min-w-0 flex-1">
            <span class="settings-toggle-head">
              <label for="setting-recording-auto-start" class="block text-sm font-medium text-gray-200 cursor-pointer">Automatically start recording flights</label>
              <HelpTooltip label="Automatic flight recording help">Live monitoring continues when automatic recording is off. Restart to apply.</HelpTooltip>
            </span>
            <p id="setting-recording-auto-start-help" class="mt-1 text-xs leading-relaxed text-gray-500">Saved on this PC. Manage recordings in Logbook.</p>
          </div>
        </div>
      </div>

      <div class="mt-4 grid gap-3">
        <div class="settings-option-row flex items-center gap-3">
          <input form="settings-form" id="setting-update-checks" v-model="settings.updateChecks" type="checkbox" class="h-4 w-4 rounded border-surface-300 bg-surface-100 text-cyan-400 focus:ring-cyan-500/30" />
          <div class="min-w-0 flex-1">
            <span class="settings-toggle-head">
              <label for="setting-update-checks" class="block text-sm font-medium text-gray-200 cursor-pointer">Check for app updates</label>
              <HelpTooltip label="Update checks help">Checks for updates at startup and daily.</HelpTooltip>
            </span>
          </div>
        </div>

        <div class="settings-option-row flex items-center gap-3">
          <input form="settings-form" id="setting-online-map-tiles" v-model="settings.onlineMapTiles" type="checkbox" class="h-4 w-4 rounded border-surface-300 bg-surface-100 text-cyan-400 focus:ring-cyan-500/30" />
          <div class="min-w-0 flex-1">
            <span class="settings-toggle-head">
              <label for="setting-online-map-tiles" class="block text-sm font-medium text-gray-200 cursor-pointer">Use online map tiles</label>
              <HelpTooltip label="Online map tiles help">Map views use OpenStreetMap's standard labeled basemap. Turn this off to stop map requests to OpenStreetMap.</HelpTooltip>
            </span>
          </div>
        </div>
      </div>
      <div class="settings-option-row mt-4 flex flex-col items-start gap-3">
        <p v-if="settingsUi.introBlockedReason" id="settings-intro-help" class="text-xs leading-relaxed text-muted-fg">{{ settingsUi.introBlockedReason }}</p>
        <button id="settings-show-intro" type="button" class="ff-button-secondary sm:self-start"
          :disabled="Boolean(settingsUi.introBlockedReason)" :aria-describedby="settingsUi.introBlockedReason ? 'settings-intro-help' : undefined"
          @click="settingsUi.requestIntro()">Show intro again</button>
      </div>
    </section>

    <section v-if="section === 'all' || section === 'advanced'" id="settings-advanced" data-settings-section tabindex="-1" class="settings-panel settings-advanced settings-panel--wide" aria-labelledby="settings-advanced-title">
      <div class="settings-advanced-heading">
        <h3 id="settings-advanced-title" class="settings-panel-title">Advanced network ports</h3>
        <p class="settings-advanced-copy">Change these only if another application is already using a FlightFabric port.</p>
      </div>
      <div class="settings-grid-2">
        <div>
          <label for="setting-ws-port" class="block text-xs text-gray-400 uppercase tracking-wider mb-1.5">WebSocket Port</label>
          <input form="settings-form"
            id="setting-ws-port"
            v-model="settings.wsPort"
            type="number"
            min="1024"
            max="65535"
            step="1"
            class="w-full bg-surface-200 border border-surface-300 text-sm text-gray-100 px-3 py-2.5 focus:outline-none focus:border-cyan-500/50 focus:ring-1 focus:ring-cyan-500/20"
            style="font-family: 'B612 Mono', monospace;"
          />
        </div>

        <div>
          <label for="setting-http-port" class="block text-xs text-gray-400 uppercase tracking-wider mb-1.5">HTTP Port</label>
          <input form="settings-form"
            id="setting-http-port"
            v-model="settings.httpPort"
            type="number"
            min="1024"
            max="65535"
            step="1"
            class="w-full bg-surface-200 border border-surface-300 text-sm text-gray-100 px-3 py-2.5 focus:outline-none focus:border-cyan-500/50 focus:ring-1 focus:ring-cyan-500/20"
            style="font-family: 'B612 Mono', monospace;"
          />
        </div>
      </div>

    </section>

  </div>
</template>
