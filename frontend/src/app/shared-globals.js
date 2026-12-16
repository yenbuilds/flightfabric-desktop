function getGlobalRootObject() {
  if (typeof globalThis !== 'undefined') return globalThis;
  return typeof window !== 'undefined' ? window : {};
}

export function getFlightFabricAppSettings() {
  const shared = getGlobalRootObject().FlightFabricAppSettings;
  if (!shared || typeof shared.normalizeAppSettings !== 'function') {
    throw new Error('FlightFabricAppSettings shared module is required before settings consumers');
  }
  return shared;
}
