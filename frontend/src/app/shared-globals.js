function getGlobalRootObject() {
  if (typeof globalThis !== 'undefined') return globalThis;
  return typeof window !== 'undefined' ? window : {};
}

// Vite embeds the release switch. Unbundled views use the same shared settings.
export const PRESET_STUDIO_ENABLED = import.meta.PRESET_STUDIO_ENABLED
  ?? (getGlobalRootObject().FlightFabricAppSettings?.PRESET_STUDIO_ENABLED === true);

export function getFlightFabricAppSettings() {
  const shared = getGlobalRootObject().FlightFabricAppSettings;
  if (!shared || typeof shared.normalizeAppSettings !== 'function') {
    throw new Error('FlightFabricAppSettings shared module is required before settings consumers');
  }
  return shared;
}
