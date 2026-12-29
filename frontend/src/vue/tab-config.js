import { PRESET_STUDIO_ENABLED } from '../app/shared-globals.js';

export const DEFAULT_TAB_ID = 'livemap';

const DESKTOP_TABS = Object.freeze([
  { id: 'livemap', label: 'Live', icon: 'livemap' },
  { id: 'flight', label: 'Overview', icon: 'flight' },
  { id: 'autopilot', label: 'Aircraft controls', icon: 'autopilot' },
  { id: 'panel-studio', label: 'Panel Studio', icon: 'panel-studio' },
  ...(PRESET_STUDIO_ENABLED ? [{ id: 'preset-studio', label: 'Preset Studio', icon: 'preset-studio' }] : []),
  { id: 'dispatch', label: 'Simbrief', icon: 'dispatch' },
  { id: 'timeline', label: 'Logbook', icon: 'timeline' },
  { id: 'settings', label: 'Settings', icon: 'settings' },
  { id: 'system', label: 'System', icon: 'system' },
]);

// Reachable from the footer, the mobile More sheet or in-app actions rather
// than the primary navigation.
const CONTEXTUAL_TAB_IDS = Object.freeze([
  'landing',
]);

export const VALID_TAB_IDS = new Set([
  ...DESKTOP_TABS.map(tab => tab.id),
  ...CONTEXTUAL_TAB_IDS,
]);

const MOBILE_PRIMARY_TABS = Object.freeze([
  { id: 'livemap', label: 'Live', icon: 'livemap' },
  { id: 'autopilot', label: 'Controls', ariaLabel: 'Aircraft controls', icon: 'autopilot' },
  { id: 'dispatch', label: 'Simbrief', icon: 'dispatch' },
  { id: 'timeline', label: 'Logbook', icon: 'timeline' },
]);

// Navigation no longer depends on saved workspace choices. Keep every route
// reachable and group Map/Overview only at the presentation boundary.
export function resolveTabs(includeStudios = false) {
  const primary = includeStudios ? DESKTOP_TABS : DESKTOP_TABS.filter(tab => !['panel-studio', 'preset-studio'].includes(tab.id));
  return {
    desktopPrimary: primary,
    desktopSecondary: [],
    mobilePrimary: MOBILE_PRIMARY_TABS,
    mobileMore: primary.filter(tab => tab.id !== 'preset-studio' && !MOBILE_PRIMARY_TABS.some(item => item.id === tab.id)),
  };
}

// Map and Overview share one Flight entry. The inner switch selects the route.
export function navigationTabId(tabId) {
  return tabId === 'flight' ? 'livemap' : tabId;
}

export function resolveNavigation(includeStudios = false, phonePanels = false) {
  const resolved = resolveTabs(includeStudios);
  const group = (primary, secondary) => {
    const seen = new Set();
    const collect = list => list.flatMap(tab => {
      const id = navigationTabId(tab.id);
      if (seen.has(id)) return [];
      seen.add(id);
      return [{ ...tab, id, ...(id === 'livemap' ? { label: 'Flight', icon: 'livemap' } : {}) }];
    });
    return [collect(primary), collect(secondary)];
  };
  const [desktopPrimary, desktopSecondary] = group(resolved.desktopPrimary, resolved.desktopSecondary);
  const [mobilePrimary, mobileMore] = group(resolved.mobilePrimary, resolved.mobileMore);
  if (phonePanels) {
    // Panels opens over the current page. It has no route or persisted tab ID.
    const logbook = mobilePrimary.findIndex(tab => tab.id === 'timeline');
    mobileMore.unshift(...mobilePrimary.splice(logbook, 1));
    const controls = mobilePrimary.findIndex(tab => tab.id === 'autopilot');
    mobilePrimary.splice(controls + 1, 0, { id: 'panels', label: 'Panels', icon: 'panel-studio', dialog: true });
  }
  return { desktopPrimary, desktopSecondary, mobilePrimary, mobileMore };
}

export function normalizeTabId(tabId, fallback = DEFAULT_TAB_ID) {
  const normalized = String(tabId || '').trim();
  const mapped = normalized === 'systems' || normalized === 'launcher'
    ? 'system'
    : normalized === 'profiles'
      ? 'settings'
      : normalized;
  return VALID_TAB_IDS.has(mapped) ? mapped : fallback;
}
