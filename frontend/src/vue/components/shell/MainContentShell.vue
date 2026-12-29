<script setup>
import AircraftTabShell from '../aircraft/AircraftTabShell.vue';
import PanelStudio from '../panels/PanelStudio.vue';
import { defineAsyncComponent } from 'vue';
import FlightWorkspaceBar from '../flight/FlightWorkspaceBar.vue';
import FlightTabShell from '../flight/FlightTabShell.vue';
import LandingPanel from '../debrief/LandingPanel.vue';
import LiveMapTabShell from '../maps/LiveMapTabShell.vue';
import SettingsTabShell from '../settings/SettingsTabShell.vue';
import SecondScreenGuide from '../devices/SecondScreenGuide.vue';
import DevicePairingRequest from '../devices/DevicePairingRequest.vue';
import SimbriefTab from '../flight/SimbriefTab.vue';
import SystemTabShell from '../system/SystemTabShell.vue';
import TakeoffPanel from '../debrief/TakeoffPanel.vue';
import TimelineTabShell from '../logbook/TimelineTabShell.vue';
import { useLandingStore } from '../../stores/flight/landing.js';
import { useTabsStore } from '../../stores/shell/tabs.js';
import { getFlightFabricAppSettings, PRESET_STUDIO_ENABLED } from '../../../app/shared-globals.js';

const { TAKEOFF_SCORING_ENABLED } = getFlightFabricAppSettings();
const PresetStudio = PRESET_STUDIO_ENABLED ? defineAsyncComponent(() => import('../panels/PresetStudio.vue')) : null;
const landing = useLandingStore();
const tabs = useTabsStore();
</script>

<template>
  <div class="dashboard-shell app-shell-container py-6">
    <SecondScreenGuide />
    <DevicePairingRequest />

    <FlightWorkspaceBar v-if="tabs.activeTabId === 'flight' || tabs.activeTabId === 'livemap'" />

    <div id="tab-flight" class="tab-section" :class="tabs.tabSectionClass('flight')">
      <div id="vue-flight-tab-root">
        <FlightTabShell />
      </div>
    </div>

    <div id="tab-autopilot" class="tab-section" :class="tabs.tabSectionClass('autopilot')">
      <div id="vue-autopilot-root">
        <AircraftTabShell />
      </div>
    </div>

    <div id="tab-panel-studio" class="tab-section" :class="tabs.tabSectionClass('panel-studio')">
      <PanelStudio :active="tabs.activeTabId === 'panel-studio'" />
    </div>

    <div v-if="PRESET_STUDIO_ENABLED && (tabs.canUseStudios || tabs.activeTabId === 'preset-studio')" id="tab-preset-studio"
      class="tab-section" :class="tabs.tabSectionClass('preset-studio')">
      <PresetStudio :active="tabs.activeTabId === 'preset-studio'" />
    </div>

    <div id="tab-landing" class="tab-section" :class="tabs.tabSectionClass('landing')">
      <div id="vue-landing-root">
        <LandingPanel v-if="!landing.landingModalOpen" />
      </div>
      <div v-if="TAKEOFF_SCORING_ENABLED" id="vue-takeoff-root" class="mt-6">
        <TakeoffPanel v-if="!landing.landingModalOpen" />
      </div>
    </div>

    <div id="tab-timeline" class="tab-section" :class="tabs.tabSectionClass('timeline')">
      <div id="vue-timeline-tab-root">
        <TimelineTabShell />
      </div>
    </div>

    <div id="tab-livemap" class="tab-section" :class="tabs.tabSectionClass('livemap')">
      <div id="vue-live-map-tab-root">
        <LiveMapTabShell />
      </div>
    </div>

    <div id="tab-settings" class="tab-section" :class="tabs.tabSectionClass('settings')">
      <div id="vue-settings-root">
        <SettingsTabShell />
      </div>
    </div>

    <div id="tab-system" class="tab-section" :class="tabs.tabSectionClass('system')">
      <div id="vue-system-root">
        <SystemTabShell />
      </div>
    </div>

    <div id="tab-dispatch" class="tab-section" :class="tabs.tabSectionClass('dispatch')">
      <div id="vue-simbrief-root" class="w-full">
        <SimbriefTab />
      </div>
    </div>
  </div>
</template>
