import { computed, watch } from 'vue';
import { readStorageValue, writeStorageValue } from '../../app/browser-environment.js';
import { defaultStudioProfileKey } from '../aircraft-specific/panel-templates.js';
import { FEATURED_AIRCRAFT } from '../aircraft-specific/template-registry.js';
import { useAircraftControlsStore } from '../stores/aircraft/aircraft-controls.js';
import { useProfilesStore } from '../stores/aircraft/profiles.js';

const simulators = { msfs: 'MSFS 2024', xplane: 'X-Plane 12' };

// Only the bundled profile summary can declare a shared studio library.
// A local aircraft keeps its own key even if it uses a bundled cockpit.
function studioKey(profiles, key) {
  return profiles.builtInProfiles.find(p => p.qualifiedId === key)?.studioProfileKey || key;
}

// Both editors follow Aircraft controls' family order, then installed lighting
// profiles and personal aircraft. An override keeps its original place.
function studioAircraft(profiles, includeVariant) {
  const installed = profiles.builtInProfiles.filter(p => !p.abstract && p.qualifiedId && p.id !== 'generic');
  const overrides = new Set(profiles.customProfiles.map(p => p.qualifiedId));
  const extra = [...installed.filter(p => p.hasControlDefaults), ...profiles.customProfiles];
  return Object.keys(simulators).flatMap(simulator => {
    const choices = new Map();
    const { labels, additionalStudioLabels } = FEATURED_AIRCRAFT[simulator];
    for (const [id, name] of Object.entries(labels)) {
      const p = installed.find(item => item.simulator === simulator && item.id === id);
      if (p) choices.set(p.qualifiedId, { ...p, name });
    }
    for (const p of extra) {
      if (p.simulator !== simulator || !p.qualifiedId) continue;
      const key = studioKey(profiles, p.qualifiedId);
      if (choices.has(key)) continue;
      const profile = key === p.qualifiedId ? p : installed.find(item => item.qualifiedId === key);
      if (profile) choices.set(key, { ...profile, name: additionalStudioLabels?.[profile.id] || profile.name });
    }
    return [...choices.values()].map(family => ({
      ...family,
      variants: installed.filter(p => p.studioProfileKey === family.qualifiedId
        && p.qualifiedId !== family.qualifiedId && (overrides.has(p.qualifiedId) || includeVariant?.(p))),
    }));
  });
}

// Each editor owns its current profile and admits or refuses the change.
// Only remember accepted choices, separately for each editor and simulator.
export function useStudioAircraft({ active, editor, load, preference, includeVariant }) {
  const profiles = useProfilesStore(), live = useAircraftControlsStore();
  const aircraft = computed(() => studioAircraft(profiles, includeVariant));
  const family = computed(() => familyFor(editor.profileKey));
  const selected = computed(() => modelFor(editor.profileKey));
  const choices = computed(() => aircraft.value.filter(p => p.simulator === family.value?.simulator));
  const lastAircraft = new Map();

  function familyFor(key) {
    const id = studioKey(profiles, key);
    return aircraft.value.find(p => p.qualifiedId === id);
  }

  // A saved model preference can outlive its local override or panel file.
  function modelFor(key) {
    const group = familyFor(key);
    return group?.variants.find(p => p.qualifiedId === key) || group;
  }

  function choose(key) {
    const profile = modelFor(key);
    if (profile && load(profile)) {
      lastAircraft.set(profile.simulator, profile.qualifiedId);
      writeStorageValue(preference, profile.qualifiedId);
    }
  }

  function chooseSimulator(simulator) {
    if (simulator === selected.value?.simulator) return;
    const options = aircraft.value.filter(p => p.simulator === simulator);
    const preferred = modelFor(lastAircraft.get(simulator))
      || options.find(p => p.qualifiedId === defaultStudioProfileKey)
      || options[0] || aircraft.value[0];
    if (preferred) choose(preferred.qualifiedId);
  }

  // Automatic detection and reconnects must never redirect an existing draft.
  watch([active, () => editor.canEdit, aircraft], ([visible, ready, available]) => {
    if (!visible || !ready || !available.length) return;
    if (selected.value?.qualifiedId === editor.profileKey) {
      // A backend restart can return an empty variant library to the family
      // while the exact model remains selectable through its custom profile.
      if (editor.libraryKey) load(selected.value);
      return;
    }
    const catalogue = live.aircraftCommandCatalogue;
    const preferred = modelFor(readStorageValue(preference)) || modelFor(catalogue.panelProfileKey || catalogue.profileKey);
    if (preferred) choose(preferred.qualifiedId);
    else chooseSimulator(profiles.selectedSimulator || available[0].simulator);
  }, { immediate: true });

  return { profiles, simulators, aircraft, family, selected, choices, choose, chooseSimulator };
}
