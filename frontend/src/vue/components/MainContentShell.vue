<script setup>
import AircraftTabShell from './AircraftTabShell.vue';
import PanelStudio from './PanelStudio.vue';
import { defineAsyncComponent } from 'vue';
import FlightWorkspaceBar from './FlightWorkspaceBar.vue';
import FlightTabShell from './FlightTabShell.vue';
import LandingPanel from './LandingPanel.vue';
import LiveMapTabShell from './LiveMapTabShell.vue';
import SettingsTabShell from './SettingsTabShell.vue';
import SecondScreenGuide from './SecondScreenGuide.vue';
import DevicePairingRequest from './DevicePairingRequest.vue';
import SimbriefTab from './SimbriefTab.vue';
import SystemTabShell from './SystemTabShell.vue';
import TakeoffPanel from './TakeoffPanel.vue';
import TimelineTabShell from './TimelineTabShell.vue';
import { useLandingStore } from '../stores/landing.js';
import { useTabsStore } from '../stores/tabs.js';
import { getFlightFabricAppSettings, PRESET_STUDIO_ENABLED } from '../../app/shared-globals.js';

const { TAKEOFF_SCORING_ENABLED } = getFlightFabricAppSettings();
const PresetStudio = PRESET_STUDIO_ENABLED ? defineAsyncComponent(() => import('./PresetStudio.vue')) : null;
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
