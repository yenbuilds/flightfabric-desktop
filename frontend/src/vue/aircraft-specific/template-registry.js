import { defineAsyncComponent } from 'vue';

// The waiting page lists these families in display order when their profile is bundled.
export const FEATURED_AIRCRAFT = Object.freeze({
  msfs: {
    heading: 'MSFS 2024 aircraft controls',
    labels: {
      'fbw-a32nx': 'FlyByWire A32NX',
      'fenix-a320': 'Fenix Airbus A32X',
      'inibuilds-a350-900': 'iniBuilds Airbus A350',
      'inibuilds-a380-800-rr': 'iniBuilds Airbus A380-800',
      'pmdg-737': 'PMDG Boeing 737',
      'pmdg-777': 'PMDG Boeing 777',
      'tfdi-md-11': 'TFDi Design MD-11',
    },
    // Families offered through lighting profiles keep their place after
    // the featured aircraft without adding them to the waiting screen.
    additionalStudioLabels: {
      'inibuilds-a320neo-v2': 'Microsoft / iniBuilds A320neo V2 / A321LR',
    },
  },
  xplane: {
    heading: 'X-Plane 12 aircraft controls (experimental)',
    labels: {
      'laminar-737-800': 'Boeing 737-800 (stock)',
      'laminar-a330-300': 'Airbus A330-300 (stock)',
      'zibo-737-800': 'Zibo Boeing 737-800X',
      'toliss-a320-family': 'ToLiss Airbus A320 family',
    },
  },
});

const trustedAircraftSpecificTemplates = Object.freeze({
  'asobo-787': defineAsyncComponent(() => import('../components/aircraft-specific/templates/MicrosoftBoeing787_10AircraftPanel.vue')),
  'fenix-a32x': defineAsyncComponent(() => import('../components/aircraft-specific/templates/FenixA32xAircraftPanel.vue')),
  'fbw-a32nx': defineAsyncComponent(() => import('../components/aircraft-specific/templates/FbwA32nxAircraftPanel.vue')),
  'fbw-a380x': defineAsyncComponent(() => import('../components/aircraft-specific/templates/FbwA380xAircraftPanel.vue')),
  'ifly-737-max-8': defineAsyncComponent(() => import('../components/aircraft-specific/templates/Ifly737Max8AircraftPanel.vue')),
  'inibuilds-a310': defineAsyncComponent(() => import('../components/aircraft-specific/templates/MicrosoftIniBuildsA310AircraftPanel.vue')),
  'inibuilds-a330': defineAsyncComponent(() => import('../components/aircraft-specific/templates/IniBuildsA330AircraftPanel.vue')),
  'inibuilds-a350': defineAsyncComponent(() => import('../components/aircraft-specific/templates/IniBuildsA350AircraftPanel.vue')),
  'inibuilds-a380': defineAsyncComponent(() => import('../components/aircraft-specific/templates/IniBuildsA380AircraftPanel.vue')),
  'inibuilds-tristar': defineAsyncComponent(() => import('../components/aircraft-specific/templates/IniBuildsTriStarAircraftPanel.vue')),
  'laminar-737-800': defineAsyncComponent(() => import('../components/aircraft-specific/templates/Laminar737AircraftPanel.vue')),
  'laminar-a330-300': defineAsyncComponent(() => import('../components/aircraft-specific/templates/LaminarA330AircraftPanel.vue')),
  'microsoft-737-max-8': defineAsyncComponent(() => import('../components/aircraft-specific/templates/Microsoft737Max8AircraftPanel.vue')),
  'microsoft-atr-72-600': defineAsyncComponent(() => import('../components/aircraft-specific/templates/MicrosoftAtr72_600AircraftPanel.vue')),
  'microsoft-inibuilds-a32x': defineAsyncComponent(() => import('../components/aircraft-specific/templates/MicrosoftIniBuildsA32xAircraftPanel.vue')),
  'pmdg-737': defineAsyncComponent(() => import('../components/aircraft-specific/templates/Pmdg737AircraftPanel.vue')),
  'pmdg-777': defineAsyncComponent(() => import('../components/aircraft-specific/templates/Pmdg777AircraftPanel.vue')),
  'tfdi-md-11': defineAsyncComponent(() => import('../components/aircraft-specific/templates/TfdiMd11AircraftPanel.vue')),
  'toliss-a320-family': defineAsyncComponent(() => import('../components/aircraft-specific/templates/TolissA320AircraftPanel.vue')),
  'workingtitle-747-8': defineAsyncComponent(() => import('../components/aircraft-specific/templates/MicrosoftBoeing747_8AircraftPanel.vue')),
  'zibo-737-800': defineAsyncComponent(() => import('../components/aircraft-specific/templates/Zibo737AircraftPanel.vue')),
});

// These templates present their own EFIS and altimeter controls from their
// aircraft fields, so the shared radios and approach card would only repeat them.
const templatesWithOwnAvionics = Object.freeze(new Set(['laminar-737-800', 'laminar-a330-300', 'toliss-a320-family', 'zibo-737-800']));

export function templateOwnsAvionics(templateId) {
  return typeof templateId === 'string' && templatesWithOwnAvionics.has(templateId);
}

// These templates render the shared radios and approach card in their avionics
// slot; the value is the page section it follows in the section navigation.
const avionicsPlacements = Object.freeze({
  'pmdg-737': 'radios', 'pmdg-777': 'mcp', 'fenix-a32x': 'fcu',
  'fbw-a32nx': 'fcu', 'fbw-a380x': 'fcu-autopilot', 'inibuilds-a350': 'fcu', 'inibuilds-a380': 'apu',
});

export function templateAvionicsPlacement(templateId) {
  return typeof templateId === 'string' && Object.hasOwn(avionicsPlacements, templateId) ? avionicsPlacements[templateId] : null;
}

// Presentation of the shared avionics controls is scoped to exact profiles.
// Command availability and current values still come from the live stores.
const avionicsByProfile = new Map();
for (const [profiles, presentation] of [
  [['fbw-a32nx'], { separateEfis: true, confirmsIdent: true }],
  [['fbw-a380x'], { standardBaroOnly: true }],
  [['fenix-a319', 'fenix-a320', 'fenix-a321'], { qnhSelector: true, efisNamespace: 'navigation' }],
  [['inibuilds-a350-900', 'inibuilds-a350-1000'], { efisNamespace: 'navigation', lsOnFlightGuidance: true, rangeDependsOnMode: true }],
  [['pmdg-737', 'pmdg-737-600', 'pmdg-737-700', 'pmdg-737-900'], { efisNamespace: 'efis' }],
  [['pmdg-777', 'pmdg-777-200er', 'pmdg-777-200lr', 'pmdg-777f'], { efisNamespace: 'efis', showMinimums: true }],
]) {
  for (const id of profiles) avionicsByProfile.set(`bundled/msfs/${id}`, Object.freeze(presentation));
}

const defaultAvionics = Object.freeze({});
export function avionicsPresentation(profileKey) {
  return avionicsByProfile.get(profileKey) ?? defaultAvionics;
}

export function efisFieldId(profileKey, side, control) {
  const { efisNamespace, lsOnFlightGuidance } = avionicsPresentation(profileKey);
  if (!efisNamespace || !['captain', 'firstOfficer'].includes(side)) return null;
  if (efisNamespace === 'efis') return control === 'ls' ? null : `efis.${side}.${control === 'range' ? 'rangeNm' : control}`;
  if (control === 'minimumsMode') return null;
  if (lsOnFlightGuidance && control === 'ls') return `flightGuidance.ls${side === 'captain' ? 'Captain' : 'FirstOfficer'}`;
  return `navigation.${side}.${control}`;
}

// These templates have page section navigation that sticks while scrolling: the
// shell keeps their overflow open and gives phones the section ribbon, not search.
const templatesWithSectionRibbon = Object.freeze(new Set([
  'fbw-a32nx', 'fbw-a380x', 'fenix-a32x', 'inibuilds-a350', 'inibuilds-a380', 'pmdg-737', 'pmdg-777',
  'laminar-737-800', 'laminar-a330-300', 'toliss-a320-family', 'zibo-737-800',
]));

export function templateUsesSectionRibbon(templateId) {
  return typeof templateId === 'string' && templatesWithSectionRibbon.has(templateId);
}

export function resolveAircraftSpecificTemplate(templateId) {
  if (
    typeof templateId !== 'string'
    || !Object.prototype.hasOwnProperty.call(trustedAircraftSpecificTemplates, templateId)
  ) {
    return null;
  }
  return trustedAircraftSpecificTemplates[templateId];
}
