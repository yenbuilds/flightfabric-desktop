<script setup>
import { computed } from 'vue';
import TabIcon from './TabIcon.vue';
import SupportLink from '../support/SupportLink.vue';
import ToolbarPanelSetupTask from '../settings/ToolbarPanelSetupTask.vue';
import VoiceControlSetupTask from '../voice/VoiceControlSetupTask.vue';
import { useAircraftSpecificStore } from '../../stores/aircraft/aircraft-specific.js';
import { useShellStore } from '../../stores/shell/shell.js';
import { useTabsStore } from '../../stores/shell/tabs.js';
import { useProfilesStore } from '../../stores/aircraft/profiles.js';
import { useSystemHostStore } from '../../stores/system/system-host.js';
import { useSettingsUiStore } from '../../stores/settings/settings-ui.js';
import { openPhoneSettings, openSetup } from '../../settings-navigation.js';

const tabs = useTabsStore();
const shell = useShellStore();
const aircraftSpecific = useAircraftSpecificStore();
const profiles = useProfilesStore();
const systemHost = useSystemHostStore();
const settingsUi = useSettingsUiStore();
const canSetUpPhone = computed(() => systemHost.isElectron || profiles.authorizationScope === 'full-control');
const groups = computed(() => {
  const primary = tabs.desktopNavigationPrimaryTabs;
  const secondary = tabs.desktopNavigationSecondaryTabs;
  const aircraft = tab => ['autopilot', 'panel-studio', 'preset-studio'].includes(tab.id);
  const utility = tab => ['settings', 'system'].includes(tab.id);
  return [
    { id: 'aircraft', label: 'Aircraft', tabs: primary.filter(aircraft) },
    { id: 'primary', label: 'Flight', tabs: primary.filter(tab => !utility(tab) && !aircraft(tab)) },
    { id: 'secondary', label: 'More views', tabs: secondary.filter(tab => !utility(tab)) },
    { id: 'utilities', label: 'Manage', tabs: [...primary, ...secondary].filter(utility) },
  ].filter(group => group.tabs.length);
});
</script>

<template>
  <div class="sidebar-brand">
    <img src="/assets/app-mark.svg" alt="" width="28" height="28" aria-hidden="true">
    <span class="sidebar-label">FlightFabric</span>
    <button class="sidebar-collapse" type="button" :aria-label="shell.sidebarCollapsed ? 'Expand navigation' : 'Collapse navigation'" :aria-expanded="!shell.sidebarCollapsed" @click="shell.toggleSidebar">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/></svg>
    </button>
  </div>
  <button class="sidebar-search" type="button" aria-label="Search views and tools" title="Search views and tools (Ctrl+K)" @click="shell.openNavigator()">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/></svg>
    <span class="sidebar-label">Go to...</span><kbd class="sidebar-label">Ctrl K</kbd>
  </button>
  <nav class="desktop-tab-bar sidebar-navigation" aria-label="Primary navigation">
    <template v-for="group in groups" :key="group.id">
      <template v-if="group.id === 'utilities'">
        <ToolbarPanelSetupTask />
      </template>
      <div class="sidebar-nav-group" :class="'sidebar-nav-' + group.id">
        <p class="sidebar-group-label">{{ group.label }}</p>
        <template v-if="group.id === 'utilities' && canSetUpPhone">
          <button class="desktop-tab" data-setup-navigation type="button" aria-label="Setup" aria-haspopup="dialog"
            :disabled="Boolean(settingsUi.introBlockedReason)" :title="settingsUi.introBlockedReason || 'Go through setup again'"
            :aria-describedby="settingsUi.introBlockedReason ? 'sidebar-setup-help' : undefined" @click="openSetup(tabs, settingsUi)">
            <TabIcon kind="setup" />
            <span class="sidebar-label">Setup</span>
          </button>
          <p v-if="settingsUi.introBlockedReason" id="sidebar-setup-help" class="sidebar-label px-2 pb-1 text-xs text-muted-fg">{{ settingsUi.introBlockedReason }}</p>
        </template>
        <button v-if="group.id === 'utilities' && canSetUpPhone" class="desktop-tab" data-phone-setup-sidebar
          type="button" aria-label="Connect a phone or tablet" aria-controls="tab-settings" title="Connect a phone or tablet"
          @click="openPhoneSettings(tabs)">
          <TabIcon kind="phone" />
          <span class="sidebar-label">Connect phone</span>
        </button>
        <button v-for="tab in group.tabs" :key="tab.id" class="desktop-tab" :class="{ active: tabs.activeNavigationTabId === tab.id }" :data-tab="tab.id"
          :aria-label="tab.id === 'autopilot' && aircraftSpecific.controlsSetupRequired ? tab.label + ', setup required' : tab.label"
          :aria-current="tabs.activeNavigationTabId === tab.id ? 'page' : undefined" :aria-controls="tab.id === 'livemap' ? 'tab-livemap tab-flight' : 'tab-' + tab.id"
          :title="tab.label" type="button" @click="tabs.requestNavigationTabChange(tab.id)">
          <TabIcon :kind="tab.icon" />
          <span class="sidebar-label">{{ tab.label }}</span>
          <span v-if="tab.id === 'autopilot' && aircraftSpecific.controlsSetupRequired" class="sidebar-attention" data-aircraft-setup-indicator title="Aircraft controls require setup" aria-hidden="true"></span>
        </button>
        <VoiceControlSetupTask v-if="group.id === 'aircraft'" />
      </div>
    </template>
  </nav>
  <div class="sidebar-bottom">
    <SupportLink />
  </div>
</template>
