'use strict';

type AnyRecord = Record<string, any>;

const {
  sanitizePrecipRateMm,
  sanitizePrecipState,
} = require('../utils/weather-telemetry') as {
  sanitizePrecipRateMm: (value: unknown) => number | null;
  sanitizePrecipState: (value: unknown) => number | null;
};

const RAD_TO_DEG = 180 / Math.PI;
const NAV_CDI_FULL_SCALE = 127;
const NAV_GSI_FULL_SCALE = 119;
const NAV_NEEDLE_FULL_SCALE_DOTS = 2.5;

function finiteNumberOrNull(value: unknown): number | null {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

function nonNegativeFiniteNumberOrNull(value: unknown): number | null {
  const numeric = finiteNumberOrNull(value);
  return numeric != null && numeric >= 0 ? numeric : null;
}

function preferNonNegativeFiniteNumber(primary: unknown, fallback: unknown): number | null {
  return nonNegativeFiniteNumberOrNull(primary) ?? nonNegativeFiniteNumberOrNull(fallback);
}

function integerOrNull(value: unknown): number | null {
  const numeric = finiteNumberOrNull(value);
  return numeric == null ? null : Math.round(numeric);
}

function radiansToDegreesOrNull(value: unknown): number | null {
  const numeric = finiteNumberOrNull(value);
  return numeric == null ? null : numeric * RAD_TO_DEG;
}

function negateFiniteNumberOrNull(value: unknown): number | null {
  const numeric = finiteNumberOrNull(value);
  return numeric == null ? null : -numeric;
}

function percentOver100ToPercent(value: unknown): number | null {
  const numeric = finiteNumberOrNull(value);
  if (numeric == null) return null;
  return numeric >= 0 && numeric <= 1 ? numeric * 100 : numeric;
}

function navNeedleToDotsOrNull(value: unknown, fullScale: number): number | null {
  const numeric = finiteNumberOrNull(value);
  if (numeric == null || Math.abs(numeric) > fullScale) return null;
  return numeric / fullScale * NAV_NEEDLE_FULL_SCALE_DOTS;
}

function formatDate(year: unknown, month: unknown, day: unknown): string | null {
  const y = integerOrNull(year);
  const m = integerOrNull(month);
  const d = integerOrNull(day);
  if (y == null || m == null || d == null) return null;
  if (y < 1900 || y > 9999 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (
    date.getUTCFullYear() !== y
    || date.getUTCMonth() !== m - 1
    || date.getUTCDate() !== d
  ) {
    return null;
  }
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function formatDateTime(
  year: unknown,
  month: unknown,
  day: unknown,
  seconds: unknown,
  suffix: string,
): string | null {
  const date = formatDate(year, month, day);
  const hms = secToHmsString(seconds);
  return date && hms ? `${date}T${hms}${suffix}` : null;
}

function secToHmsString(seconds: unknown): string | null {
  const totalSeconds = finiteNumberOrNull(seconds);
  if (totalSeconds == null || totalSeconds < 0 || totalSeconds >= 86400) return null;
  const wholeSeconds = Math.floor(totalSeconds);
  const hours = Math.floor(wholeSeconds / 3600);
  const minutes = Math.floor((wholeSeconds % 3600) / 60);
  const secs = wholeSeconds % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function buildSimConnectFdmData(d: AnyRecord, boolOrNull: (value: unknown) => boolean | null) {
  return {
    // Aerodynamics
    mach: d.mach ?? null,

    // Environment
    oatC: d.oat ?? null,
    pressureAltFt: d.pressureAlt ?? null,

    // Altitude/reference diagnostics. `altIndicatedFt` is the pilot-adjustable
    // cockpit indication retained by frame.alt_msl for compatibility.
    altIndicatedFt: d.altMsl ?? null,
    altCalibratedFt: d.altCalibrated ?? null,
    altPlaneFt: d.altPlane ?? null,
    aircraftAglFt: d.aircraftAgl ?? null,
    aircraftAboveObstaclesFt: d.aircraftAboveObstacles ?? null,
    planeAglFt: d.planeAgl ?? null,
    planeAglMinusCgFt: d.planeAglMinusCg ?? null,

    // Weather
    precipRateMm: sanitizePrecipRateMm(d.precipRateMm),
    precipState: sanitizePrecipState(d.precipState),
    surfaceCondition: d.surfaceCondition ?? null,

    // Weight & Balance
    grossWeightLbs: d.totalWeight ?? null,
    fuelTotalGal: preferNonNegativeFiniteNumber(d.fuelTotalGalEx1, d.fuelTotalGal),
    fuelTotalPct: percentOver100ToPercent(d.fuelTotalPct),
    fuelTotalWeightLbs: preferNonNegativeFiniteNumber(d.fuelTotalWeightLbsEx1, d.fuelTotalWeightLbs),
    fuelWeightPerGal: d.fuelWeightPerGal ?? null,

    // Turbine N1
    eng1N1: d.eng1N1 ?? null,
    eng2N1: d.eng2N1 ?? null,
    eng3N1: d.eng3N1 ?? null,
    eng4N1: d.eng4N1 ?? null,

    // ILS deviations. MSFS NAV CDI/GSI needles are bounded raw deflections;
    // values outside that range are invalid/stale and must not enter CSV as dots.
    nav1GsiRaw: finiteNumberOrNull(d.gsNeedle),
    nav1CdiRaw: finiteNumberOrNull(d.locNeedle),
    nav1HasGlideSlope: boolOrNull(d.navHasGlideSlope),
    nav1HasLocalizer: boolOrNull(d.navHasLocalizer),
    nav1Signal: finiteNumberOrNull(d.navSignal),
    nav1ActiveMhz: finiteNumberOrNull(d.nav1ActiveMhz),
    nav1StandbyMhz: finiteNumberOrNull(d.nav1StandbyMhz),
    nav2ActiveMhz: finiteNumberOrNull(d.nav2ActiveMhz),
    nav2StandbyMhz: finiteNumberOrNull(d.nav2StandbyMhz),
    gsDeviationDots: navNeedleToDotsOrNull(d.gsNeedle, NAV_GSI_FULL_SCALE),
    locDeviationDots: navNeedleToDotsOrNull(d.locNeedle, NAV_CDI_FULL_SCALE),

    // Engine combustion state
    eng1Running: d.eng1Combustion ?? null,
    eng2Running: d.eng2Combustion ?? null,
    eng3Running: d.eng3Combustion ?? null,
    eng4Running: d.eng4Combustion ?? null,
    anyEngineRunning: (d.eng1Combustion != null || d.eng2Combustion != null || d.eng3Combustion != null || d.eng4Combustion != null)
      ? Boolean(d.eng1Combustion || d.eng2Combustion || d.eng3Combustion || d.eng4Combustion)
      : null,

    // Vertical g
    gForce: d.gforce ?? null,

    // Angular rates (roll and yaw; pitch rate is not read from the simulator)
    rollRateRadS: d.rotVelBodyY ?? null,
    yawRateRadS: d.rotVelBodyZ ?? null,

    // Flight control inputs
    yokeXPct: d.yokeX != null ? d.yokeX * 100 : null,
    yokeYPct: d.yokeY != null ? d.yokeY * 100 : null,
    rudderPedalPct: d.rudderPedal != null ? d.rudderPedal * 100 : null,
    // Ground handling: nose-gear steer angle as a percentage of full travel
    // (signed, right positive) and toe-brake application per side, 0-100.
    noseSteerPct: d.noseSteer != null ? d.noseSteer * 100 : null,
    brakeLeftPct: d.brakeLeftPos != null ? d.brakeLeftPos * 100 : null,
    brakeRightPct: d.brakeRightPos != null ? d.brakeRightPos * 100 : null,

    // Autopilot state
    apMaster: d.apMaster ?? null,
    apAltHold: d.apAltHold ?? null,
    apHdgHold: d.apHdgHold ?? null,
    apNavHold: d.apNavHold ?? null,
    apApprHold: d.apApprHold ?? null,
    apVsHold: d.apVsHold ?? null,
    apFlcHold: d.apFlcHold ?? null,
    apSpeedHold: d.apSpeedHold ?? null,
    apFdActive: d.apFdActive ?? null,
    athrActive: d.athrActive ?? null,
    apAltTargetFt: d.apAltTargetFt ?? null,
    apHdgTargetDeg: d.apHdgTargetDeg ?? null,
    apVsTargetFpm: d.apVsTargetFpm ?? null,
    apSpeedTargetKts: d.apSpeedTargetKts ?? null,
    apMachTarget: d.apMachTarget ?? null,
    athrArmed: d.athrArmed ?? null,
  };
}

function buildSimConnectTouchdownData(d: AnyRecord) {
  const normalVelocityFps = finiteNumberOrNull(d.touchdownNormalVelocityFps);
  return {
    source: 'msfs_last_touchdown',
    bankDeg: negateFiniteNumberOrNull(d.touchdownBankDeg),
    headingMagDeg: finiteNumberOrNull(d.touchdownHeadingMagDeg),
    headingTrueDeg: finiteNumberOrNull(d.touchdownHeadingTrueDeg),
    latDeg: radiansToDegreesOrNull(d.touchdownLatRad),
    lonDeg: radiansToDegreesOrNull(d.touchdownLonRad),
    normalVelocityFps,
    normalVelocityFpm: normalVelocityFps == null ? null : normalVelocityFps * 60,
    pitchDeg: negateFiniteNumberOrNull(d.touchdownPitchDeg),
  };
}

function buildSimConnectSimTime(d: AnyRecord) {
  const zuluIso = formatDateTime(d.zuluYear, d.zuluMonthOfYear, d.zuluDayOfMonth, d.zuluTimeSec, 'Z');
  const localIso = formatDateTime(d.localYear, d.localMonthOfYear, d.localDayOfMonth, d.localTimeSec, '');

  return {
    zuluIso,
    localIso,
    absoluteSec: d.absoluteTimeSec ?? null,
    timeOfDay: d.timeOfDay ?? null,
    valid: zuluIso != null,
  };
}

function buildSimConnectAssists(d: AnyRecord, boolOrNull: (value: unknown) => boolean | null) {
  const unlimitedFuel = boolOrNull(d.unlimitedFuel);
  const landingAssist = boolOrNull(d.assistLanding);
  const takeoffAssist = boolOrNull(d.assistTakeoff);
  const aiControls = boolOrNull(d.aiControls);
  const aiAutotrim = boolOrNull(d.aiAutotrim);
  const aiDelegated = boolOrNull(d.aiDelegated);
  const aiAntistall = integerOrNull(d.aiAntistall);
  const aiAntistallActive = aiAntistall != null ? (aiAntistall === 0 || aiAntistall === 1) : null;
  const slewActive = boolOrNull(d.slewActive);
  // AI ANTISTALL STATE is an AI-pilot system state, not a user realism toggle.
  // Keep the raw/active state for telemetry, but don't let it alone mark the
  // flight as assisted or non-realistic.
  const assistFlags = [
    unlimitedFuel,
    landingAssist,
    takeoffAssist,
    aiControls,
    aiAutotrim,
    aiDelegated,
    slewActive,
  ];
  const assistProbeAvailable = assistFlags.some((value) => value !== null);
  return {
    unlimitedFuel,
    realismPercent: d.realismPercent ?? null,
    landingAssist,
    takeoffAssist,
    aiControls,
    aiAutotrim,
    aiDelegated,
    aiAntistall,
    aiAntistallActive,
    taxiRibbons: null,
    slewActive,
    anyAssistActive: assistProbeAvailable ? assistFlags.some((value) => value === true) : null,
    fullRealism: assistProbeAvailable ? !assistFlags.some((value) => value === true) : null,
  };
}

function buildSimConnectWarnings(d: AnyRecord, boolOrNull: (value: unknown) => boolean | null) {
  return {
    overspeed: boolOrNull(d.overspeedWarning),
    stall: boolOrNull(d.stallWarning),
  };
}

module.exports = {
  buildSimConnectAssists,
  buildSimConnectFdmData,
  buildSimConnectSimTime,
  buildSimConnectTouchdownData,
  buildSimConnectWarnings,
};

export {};
