'use strict';

function finiteNumberOrNull(value: unknown): number | null {
  if (value == null || value === '') return null;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

function sanitizePrecipRateMm(value: unknown): number | null {
  const numeric = finiteNumberOrNull(value);
  if (numeric == null) return null;
  if (numeric < 0) return numeric >= -0.5 ? 0 : null;
  return numeric <= 500 ? numeric : null;
}

function sanitizePrecipState(value: unknown): number | null {
  const numeric = finiteNumberOrNull(value);
  if (numeric == null) return null;
  const rounded = Math.round(numeric);
  if (Math.abs(numeric - rounded) > 0.001) return null;
  return rounded >= 0 && rounded <= 15 ? rounded : null;
}

type SurfaceConditionInputs = {
  surfaceCondition?: number | null;
  xplaneRunwayFriction?: number | null;
  precipState?: number | null;
  precipRateMm?: number | null;
  oatC?: number | null;
};

export type ResolvedSurfaceCondition = {
  surface: 'dry' | 'wet' | 'ice' | 'snow' | null;
  source: 'simconnect' | 'xplane' | 'inferred' | 'unavailable';
  confident: boolean;
};

const SIMCONNECT_SURFACE_ENUM = ['dry', 'wet', 'ice', 'snow'] as const;

// Both adapters publish this observation in the frame. Direct runway readings
// take precedence over an uncertain estimate from precipitation and temperature.
function inferSurfaceCondition(inputs: SurfaceConditionInputs = {}): ResolvedSurfaceCondition {
  const { surfaceCondition, xplaneRunwayFriction, precipState, precipRateMm, oatC } = inputs;

  if (typeof surfaceCondition === 'number' && Number.isInteger(surfaceCondition) && surfaceCondition >= 0 && surfaceCondition < SIMCONNECT_SURFACE_ENUM.length) {
    return { surface: SIMCONNECT_SURFACE_ENUM[surfaceCondition], source: 'simconnect', confident: true };
  }

  // X-Plane 12 runway_friction enum: dry=0, wet/puddly=1-6,
  // snowy=7-9, icy=10-12, snowy/icy=13-15.
  if (typeof xplaneRunwayFriction === 'number' && Number.isInteger(xplaneRunwayFriction)) {
    if (xplaneRunwayFriction === 0) return { surface: 'dry', source: 'xplane', confident: true };
    if (xplaneRunwayFriction >= 1 && xplaneRunwayFriction <= 6) return { surface: 'wet', source: 'xplane', confident: true };
    if (xplaneRunwayFriction >= 7 && xplaneRunwayFriction <= 9) return { surface: 'snow', source: 'xplane', confident: true };
    if (xplaneRunwayFriction >= 10 && xplaneRunwayFriction <= 15) return { surface: 'ice', source: 'xplane', confident: true };
  }

  const oatKnown = typeof oatC === 'number' && Number.isFinite(oatC);
  const precipStateKnown = typeof precipState === 'number' && Number.isFinite(precipState);
  const precipRateKnown = typeof precipRateMm === 'number' && Number.isFinite(precipRateMm);
  // MSFS 2024 exposes AMBIENT PRECIP STATE as a mask: 2=None, 4=Rain, 8=Snow.
  // Keep 0/1 as legacy no-precip values for older/fixture data.
  const precipStateMask = precipStateKnown ? Math.trunc(precipState) : null;
  const stateHasRain = precipStateMask != null && (precipStateMask & 4) !== 0;
  const stateHasSnow = precipStateMask != null && (precipStateMask & 8) !== 0;
  const stateHasPrecip = stateHasRain || stateHasSnow;
  const stateNoPrecip = precipStateMask != null
    ? ((precipStateMask & 2) !== 0 || precipStateMask <= 1)
    : false;
  // "No precipitation" requires either an explicit none state OR a measured rate of 0.
  const hasPrecip = (precipStateKnown && stateHasPrecip) || (precipRateKnown && precipRateMm > 0.05);
  const noPrecip = (precipStateKnown && stateNoPrecip) || (precipRateKnown && precipRateMm <= 0.05);

  // The state mask already identifies rain versus snow. OAT cannot turn a
  // reported rain state into snow; freezing rain and runway ice would require
  // observations that the simulator does not provide here.
  if (stateHasSnow) return { surface: 'snow', source: 'inferred', confident: false };
  if (hasPrecip) {
    // A rate without a precipitation-type state cannot distinguish rain/snow.
    return { surface: 'wet', source: 'inferred', confident: false };
  }
  if (noPrecip && oatKnown) {
    if (oatC <= -2) return { surface: 'wet', source: 'inferred', confident: false }; // residual contamination plausible
    return { surface: 'dry', source: 'inferred', confident: false };
  }
  // Outside temperature alone cannot establish runway condition.
  return { surface: null, source: 'unavailable', confident: false };
}

export {
  inferSurfaceCondition,
  sanitizePrecipRateMm,
  sanitizePrecipState,
};
