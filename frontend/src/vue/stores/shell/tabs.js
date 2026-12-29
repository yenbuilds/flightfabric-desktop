import { computed, onScopeDispose, ref, watch } from 'vue';
import { defineStore } from 'pinia';
import { useSystemHostStore } from '../system/system-host.js';
import { useProfilesStore } from '../aircraft/profiles.js';
import { PRESET_STUDIO_ENABLED } from '../../../app/shared-globals.js';
import {
  DEFAULT_TAB_ID,
  normalizeTabId,
  resolveTabs,
  resolveNavigation,
  navigationTabId,
} from '../../tab-config.js';

export const useTabsStore = defineStore('tabs', () => {
  const activeTabId = ref(DEFAULT_TAB_ID);
  const lastFlightTabId = ref(DEFAULT_TAB_ID);
  const moreSheetOpen = ref(false);
  const lastTransitionDirection = ref(null);
  const transitionTabId = ref(null);
  const transitionDirection = ref(null);
  const pullRefreshVisible = ref(false);
  const pullRefreshRefreshing = ref(false);
  const pullRefreshLabel = ref('Pull to reconnect');
  const beforeChangeGuards = new Set();

  const systemHost = useSystemHostStore(), profiles = useProfilesStore();
  const canUseStudios = computed(() => systemHost.isElectron || profiles.profileSelectionAvailable);
  const phoneQuery = typeof window !== 'undefined' ? window.matchMedia?.('(max-width: 599px), (max-height: 599px)') : null;
  const phoneViewport = ref(phoneQuery?.matches === true);
  const updatePhoneViewport = event => { phoneViewport.value = event.matches; };
  phoneQuery?.addEventListener?.('change', updatePhoneViewport);
  onScopeDispose(() => phoneQuery?.removeEventListener?.('change', updatePhoneViewport));
  const phonePanels = computed(() => phoneViewport.value && !systemHost.isElectron && profiles.authorizationScope === 'aircraft-control');
  const panelShortcutOpen = ref(false);
  watch(phonePanels, available => { if (!available) panelShortcutOpen.value = false; }, { flush: 'sync' });
  const routeTabs = computed(() => resolveTabs(canUseStudios.value));
  const desktopPrimaryTabs = computed(() => routeTabs.value.desktopPrimary);
  const desktopSecondaryTabs = computed(() => routeTabs.value.desktopSecondary);
  const navigation = computed(() => resolveNavigation(canUseStudios.value, phonePanels.value));
  const desktopNavigationPrimaryTabs = computed(() => navigation.value.desktopPrimary);
  const desktopNavigationSecondaryTabs = computed(() => navigation.value.desktopSecondary);
  const mobileNavigationPrimaryTabs = computed(() => navigation.value.mobilePrimary);
  const mobileNavigationMoreTabs = computed(() => navigation.value.mobileMore);
  const activeNavigationTabId = computed(() => navigationTabId(activeTabId.value));
  const isMoreTabActive = computed(() => (
    mobileNavigationMoreTabs.value.some((tab) => tab.id === activeNavigationTabId.value)
  ));
  const pullRefreshClass = computed(() => ({
    visible: pullRefreshVisible.value,
    refreshing: pullRefreshRefreshing.value,
  }));

  // A local browser can restore its last tab before the desktop acknowledges
  // access. Stay on Map until then, and never override a later navigation.
  let restorePresetStudio = false;
  watch([() => profiles.authorizationAcknowledged, canUseStudios], ([acknowledged, allowed]) => {
    if (!acknowledged) return;
    if (restorePresetStudio && allowed) requestTabChange('preset-studio');
    restorePresetStudio = false;
    if (!allowed && activeTabId.value === 'preset-studio') setActiveTab(DEFAULT_TAB_ID);
  });

  function setActiveTab(tabId) {
    panelShortcutOpen.value = false;
    const requested = normalizeTabId(tabId);
    const unavailable = requested === 'preset-studio' && !canUseStudios.value;
    restorePresetStudio = unavailable && !profiles.authorizationAcknowledged;
    activeTabId.value = unavailable ? DEFAULT_TAB_ID : requested;
    if (navigationTabId(activeTabId.value) === 'livemap') lastFlightTabId.value = activeTabId.value;
    moreSheetOpen.value = false;
  }

  function requestTabChange(tabId, options = {}) {
    const normalizedTabId = normalizeTabId(tabId);
    if (String(tabId).trim() === 'preset-studio' && (!PRESET_STUDIO_ENABLED || !canUseStudios.value)) return false;
    const direction = typeof options.direction === 'string' ? options.direction : null;

    for (const guard of beforeChangeGuards) {
      if (guard(activeTabId.value, normalizedTabId) === false) {
        return false;
      }
    }

    lastTransitionDirection.value = direction;
    setActiveTab(normalizedTabId);
    return true;
  }

  function requestNavigationTabChange(tabId, options = {}) {
    if (tabId === 'panels') {
      if (!phonePanels.value) return false;
      panelShortcutOpen.value = true;
      return true;
    }
    return requestTabChange(tabId === 'livemap' ? lastFlightTabId.value : tabId, options);
  }

  function takeLastTransitionDirection() {
    const direction = lastTransitionDirection.value;
    lastTransitionDirection.value = null;
    return direction;
  }

  function beginSectionTransition(tabId, direction = null) {
    transitionTabId.value = normalizeTabId(tabId);
    transitionDirection.value = direction === 'left' || direction === 'right' ? direction : null;
  }

  function clearSectionTransition(tabId) {
    if (tabId && transitionTabId.value !== normalizeTabId(tabId)) return;
    transitionDirection.value = null;
  }

  function tabSectionClass(tabId) {
    const normalizedTabId = normalizeTabId(tabId);
    const isTransitionTarget = transitionTabId.value === normalizedTabId;

    return {
      active: activeTabId.value === normalizedTabId,
      'swipe-enter-left': isTransitionTarget && transitionDirection.value === 'left',
      'swipe-enter-right': isTransitionTarget && transitionDirection.value === 'right',
    };
  }

  function registerBeforeChangeGuard(guard) {
    if (typeof guard !== 'function') return () => {};
    beforeChangeGuards.add(guard);
    return () => {
      beforeChangeGuards.delete(guard);
    };
  }

  function closeMoreSheet() {
    moreSheetOpen.value = false;
  }

  function toggleMoreSheet() {
    moreSheetOpen.value = !moreSheetOpen.value;
  }

  function showPullRefreshPrompt(readyToRefresh = false) {
    pullRefreshVisible.value = true;
    pullRefreshRefreshing.value = false;
    pullRefreshLabel.value = readyToRefresh ? 'Release to reconnect' : 'Pull to reconnect';
  }

  function startPullRefresh() {
    pullRefreshVisible.value = true;
    pullRefreshRefreshing.value = true;
    pullRefreshLabel.value = 'Reconnecting...';
  }

  function clearPullRefresh() {
    pullRefreshVisible.value = false;
    pullRefreshRefreshing.value = false;
    pullRefreshLabel.value = 'Pull to reconnect';
  }

  return {
    activeTabId,
    activeNavigationTabId,
    phoneViewport,
    panelShortcutOpen,
    canUseStudios,
    desktopNavigationPrimaryTabs,
    desktopNavigationSecondaryTabs,
    mobileNavigationPrimaryTabs,
    mobileNavigationMoreTabs,
    requestNavigationTabChange,
    beginSectionTransition,
    desktopPrimaryTabs,
    desktopSecondaryTabs,
    clearPullRefresh,
    clearSectionTransition,
    closeMoreSheet,
    isMoreTabActive,
    registerBeforeChangeGuard,
    moreSheetOpen,
    pullRefreshClass,
    pullRefreshLabel,
    pullRefreshRefreshing,
    pullRefreshVisible,
    requestTabChange,
    setActiveTab,
    showPullRefreshPrompt,
    startPullRefresh,
    tabSectionClass,
    takeLastTransitionDirection,
    toggleMoreSheet,
    transitionDirection,
    transitionTabId,
  };
});
