// Central event bus for decoupling emission from transport.

export type EventHandler = (payload: unknown) => void;

const listeners = new Map<string, Set<EventHandler>>();

export function emit(event: string, payload: unknown): void {
  const handlers = listeners.get(event);
  if (!handlers || handlers.size === 0) return;

  for (const handler of handlers) {
    try {
      handler(payload);
    } catch (error) {
      const err = error as Error;
      console.error(`[event-bus] Handler error for '${event}':`, err.message || err);
    }
  }
}

export function on(event: string, handler: EventHandler): () => void {
  if (typeof handler !== 'function') {
    throw new Error('[event-bus] handler must be a function');
  }

  if (!listeners.has(event)) {
    listeners.set(event, new Set());
  }

  listeners.get(event)!.add(handler);
  return () => off(event, handler);
}

export function once(event: string, handler: EventHandler): () => void {
  const wrapper: EventHandler = (payload) => {
    off(event, wrapper);
    handler(payload);
  };
  return on(event, wrapper);
}

export function off(event: string, handler: EventHandler): void {
  const handlers = listeners.get(event);
  if (handlers) {
    handlers.delete(handler);
  }
}

export function removeAllListeners(event?: string): void {
  if (event) {
    listeners.delete(event);
  } else {
    listeners.clear();
  }
}

export function listenerCount(event: string): number {
  const handlers = listeners.get(event);
  return handlers ? handlers.size : 0;
}

// ============================================================================
// STANDARD EVENT NAMES (documentation / type hints)
// ============================================================================
// Telemetry streams (high frequency, per-poll):
//   telemetry:{wsType} - mirrored automatically by ws-broadcaster for every
//                        backend WebSocket payload with a `type` field
//   telemetry:frame     - normalized full telemetry frame
//   telemetry:vs        - { value: number }
//   telemetry:ias       - { value: number }
//   telemetry:altitude  - { msl: number, ra: number }
//   telemetry:phase     - { value: string }
//   telemetry:gear      - { data: object }
//   telemetry:flaps     - { value: object }
//   telemetry:spoilers  - { value: object }
//   telemetry:engines   - { data: object }
//   telemetry:lights    - { data: object }
//   telemetry:attitude  - { pitchDeg, bankDeg, valid }
//   telemetry:position  - { lat, lon, hdg }
//   telemetry:surface   - { value: object }
//   telemetry:xwind     - { value: number|null }
//   telemetry:iast      - { value: number }
//
// Flight lifecycle:
//   flight:started      - { flightId, reason, timestamp }
//   flight:ended        - { flightId, timestamp }
//   simconnect:aircraftChanged - {
//     title, previousTitle,                  // legacy aliases
//     aircraftConfigPath, previousAircraftConfigPath,
//     configPathIsAuthoritative,             // optional flag for providers with a definitive aircraft file
//     metadataOnly,                          // the same loaded aircraft on the same connection
//     displayName, previousDisplayName,
//     xplane, previousXplane,                // { acfPath, acfFileName, id } when sourced from X-Plane
//   }
//   Also emitted for same-aircraft identity enrichment/reconfirmation. Reset
//   consumers must compare current/previous identity (prefer explicit paths);
//   matching nonempty identities are metadata updates, not aircraft swaps.
//
// Landing events:
//   telemetry:landing  - immediate/final WebSocket landing feedback
//   landing:final       - { vs_fpm, grade, gforce, runwayExcursion, ... }
//
// Takeoff events:
//   takeoff:final       - { takeoff_runway_use_grade, takeoff_roll_distance_ft, ... }
//
// Phase events:
//   phase:goAround      - { altitude, aircraft }
//
// Simulator warnings:
//   sim:overspeed       - { active, ias, overspeedType, ... }
//   sim:stall           - { active, ias, ... }
//   sim:fuelExhausted   - fuel exhausted warning payload
//
// Storage:
//   storage:diskExhausted - CSV writer disk exhaustion warning
