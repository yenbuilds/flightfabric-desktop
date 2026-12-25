/**
 * Schema Field Map - Single source of truth for V1 CSV field extraction
 * 
 * ═══════════════════════════════════════════════════════════════════════════
 * PURPOSE: Define HOW to extract each field from the frame object for V1 CSV.
 * This is the SINGLE SOURCE OF TRUTH for V1 flight data output.
 * 
 * ADDING A NEW FIELD:
 *   1. Add entry to BASE_FIELD_MAP below with extract function
 *   2. V1 CSV automatically picks it up (no other file edits needed!)
 * ═══════════════════════════════════════════════════════════════════════════
 */

'use strict';

const timeSource = require('../../core/time-source') as TimeSourceModule;
const { TAKEOFF_SCORING_ENABLED } = require('../../../shared/app-settings-shared.js') as {
  TAKEOFF_SCORING_ENABLED: boolean;
};

type TimeSourceModule = {
  now: () => number;
};

type FrameRecord = Record<string, any>;
type Formatter = (value: unknown) => string;
type FieldDef = {
  name: string;
  extract: (frame: FrameRecord) => unknown;
  format: Formatter;
};
type FieldRow = Record<string, string>;

/**
 * Field definition with extraction logic.
 * @typedef {Object} FieldDef
 * @property {string} name - Column name
 * @property {function(Object): any} extract - How to get value from frame
 * @property {function(any): string} format - How to format for CSV
 */

// ═══════════════════════════════════════════════════════════════════════════
// Format helpers
// ═══════════════════════════════════════════════════════════════════════════

const fmt: Record<'str' | 'int' | 'real1' | 'real2' | 'real3' | 'real4' | 'real6' | 'bool' | 'json', Formatter> = {
  str: (v: unknown) => String(v ?? ''),
  json: (v: unknown) => {
    if (v == null || v === '') return '';
    return typeof v === 'string' ? v : JSON.stringify(v);
  },
  int: (v: unknown) => {
    if (v == null || v === '') return '';
    const n = typeof v === 'number' ? v : Number(v);
    return Number.isFinite(n) ? String(Math.round(n)) : '';
  },
  real1: (v: unknown) => {
    if (v == null || v === '') return '';
    const n = typeof v === 'number' ? v : Number(v);
    return Number.isFinite(n) ? n.toFixed(1) : '';
  },
  real2: (v: unknown) => {
    if (v == null || v === '') return '';
    const n = typeof v === 'number' ? v : Number(v);
    return Number.isFinite(n) ? n.toFixed(2) : '';
  },
  real3: (v: unknown) => {
    if (v == null || v === '') return '';
    const n = typeof v === 'number' ? v : Number(v);
    return Number.isFinite(n) ? n.toFixed(3) : '';
  },
  real4: (v: unknown) => {
    if (v == null || v === '') return '';
    const n = typeof v === 'number' ? v : Number(v);
    return Number.isFinite(n) ? n.toFixed(4) : '';
  },
  real6: (v: unknown) => {
    if (v == null || v === '') return '';
    const n = typeof v === 'number' ? v : Number(v);
    return Number.isFinite(n) ? n.toFixed(6) : '';
  },
  bool: (v: unknown) => v != null ? (v ? '1' : '0') : '',
};

const MAX_PLAUSIBLE_ILS_DEVIATION_DOTS = 3;

function plausibleIlsDeviationDots(value: unknown): number | null {
  if (value == null || value === '') return null;
  const numeric = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(numeric)) return null;
  return Math.abs(numeric) <= MAX_PLAUSIBLE_ILS_DEVIATION_DOTS ? numeric : null;
}

function coalescePlausibleIlsDeviationDots(...values: unknown[]): number | null {
  for (const value of values) {
    const plausible = plausibleIlsDeviationDots(value);
    if (plausible !== null) return plausible;
  }
  return null;
}

// ═══════════════════════════════════════════════════════════════════════════
// Field Definitions
// ═══════════════════════════════════════════════════════════════════════════
function assistValue(frame: FrameRecord, assistKey: string, flatKey: string): unknown {
  const assists = frame.assists;
  if (assists && typeof assists === 'object' && assistKey in assists) {
    return assists[assistKey];
  }
  return frame[flatKey];
}

// 114 columns that nothing in the app read were retired on 2026-12-13, and 13
// more later that day (altimeter setting, Mach, air pressure, pitch and yaw
// rate, side and fore-aft g, rain and in-cloud), then the sample rate and its
// reason. The lists, and the reader
// fallbacks kept for older recordings, are in
// docs/CSV-DATA-CONTRACT.md#unused-column-retirement-2026-12-13.
const BASE_FIELD_MAP: FieldDef[] = [
  {
    name: "record_type",
    extract: (f) => f._recordType ?? 'SAMPLE',
    format: fmt.str,
  },
  {
    name: "sample_index",
    extract: (f) => f.sampleIndex ?? f.sample_index,
    format: fmt.int,
  },
  {
    name: "schema_version",
    extract: (f) => f.schemaVersion ?? f.schema_version ?? 3,
    format: fmt.int,
  },
  {
    name: "recording_session_id",
    extract: (f) => f.recordingSessionId ?? f.recording_session_id,
    format: fmt.str,
  },
  {
    name: "bundle_status_required",
    extract: (f) => f.bundleStatusRequired ?? f.bundle_status_required,
    format: fmt.bool,
  },
  {
    name: "ts",
    extract: (f) => f.timestampMs ?? f.timestamp_ms ?? f.ts ?? timeSource.now(),
    format: fmt.int,
  },
  {
    name: "timestamp_utc",
    extract: (f) => f.timestampIso ?? f.timestamp_utc ?? new Date(f.timestampMs ?? f.timestamp_ms ?? f.ts ?? timeSource.now()).toISOString(),
    format: fmt.str,
  },
  {
    name: "flight_id",
    extract: (f) => f.flightId ?? f.flight_id,
    format: fmt.str,
  },
  {
    name: "flight_elapsed_ms",
    extract: (f) => f.flightElapsedMs ?? f.flight_elapsed_ms,
    format: fmt.int,
  },
  {
    name: "timestamp_monotonic",
    extract: (f) =>
      f.timestampMonotonic ??
      f.timestamp_monotonic ??
      f.flightElapsedMs ??
      f.flight_elapsed_ms,
    format: fmt.int,
  },
  {
    name: "flight_phase_hint",
    extract: (f) => f.flightPhaseHint ?? f.flight_phase_hint ?? f.phase,
    format: fmt.str,
  },
  {
    name: "phase",
    extract: (f) => f.phase,
    format: fmt.str,
  },
  {
    name: "on_ground",
    extract: (f) => f.onGround ?? f.on_ground,
    format: fmt.bool,
  },
  {
    name: "sim_paused",
    extract: (f) => f.paused ?? f.sim_paused ?? false,
    format: fmt.bool,
  },
  {
    name: "sim_in_menu",
    extract: (f) => f.inMenu ?? f.sim_in_menu ?? false,
    format: fmt.bool,
  },
  {
    name: "ias_kts",
    extract: (f) => f.ias ?? f.ias_kts,
    format: fmt.real1,
  },
  {
    name: "gs_kts",
    extract: (f) => f.gs ?? f.gs_kts,
    format: fmt.real1,
  },
  {
    name: "vs_fpm",
    extract: (f) => f.vs ?? f.vs_fpm,
    format: fmt.real1,
  },
  {
    name: "grade",
    extract: (f) => f.grade ?? f.landingGrade,
    format: fmt.str,
  },
  {
    // Compact snapshot of the exact touchdown-rate policy, recorded aircraft
    // profile and thresholds used for this result. This is deliberately
    // landing-only; SAMPLE rows leave the column empty.
    name: "landing_rate_context",
    extract: (f) => f.landingRateContext ?? f.landing_rate_context,
    format: fmt.json,
  },
  {
    name: "alt_msl_ft",
    extract: (f) => f.altMsl ?? f.altitude?.msl ?? f.alt_msl_ft,
    format: fmt.real1,
  },
  {
    name: "alt_indicated_ft",
    extract: (f) => f.altIndicatedFt ?? f.alt_indicated_ft ?? f.fdm?.altIndicatedFt ?? f.altMsl ?? f.alt_msl_ft,
    format: fmt.real1,
  },
  {
    name: "alt_calibrated_ft",
    extract: (f) => f.altCalibratedFt ?? f.alt_calibrated_ft ?? f.fdm?.altCalibratedFt,
    format: fmt.real1,
  },
  {
    name: "alt_plane_ft",
    extract: (f) => f.altPlaneFt ?? f.alt_plane_ft ?? f.fdm?.altPlaneFt,
    format: fmt.real1,
  },
  {
    name: "ra_ft",
    extract: (f) => f.ra ?? f.altitude?.ra ?? f.ra_ft,
    format: fmt.real1,
  },
  {
    name: "aircraft_agl_ft",
    extract: (f) => f.aircraftAglFt ?? f.aircraft_agl_ft ?? f.fdm?.aircraftAglFt,
    format: fmt.real1,
  },
  {
    name: "aircraft_above_obstacles_ft",
    extract: (f) => f.aircraftAboveObstaclesFt ?? f.aircraft_above_obstacles_ft ?? f.fdm?.aircraftAboveObstaclesFt,
    format: fmt.real1,
  },
  {
    name: "plane_agl_ft",
    extract: (f) => f.planeAglFt ?? f.plane_agl_ft ?? f.fdm?.planeAglFt,
    format: fmt.real1,
  },
  {
    name: "plane_agl_minus_cg_ft",
    extract: (f) => f.planeAglMinusCgFt ?? f.plane_agl_minus_cg_ft ?? f.fdm?.planeAglMinusCgFt,
    format: fmt.real1,
  },
  {
    name: "pressure_alt_ft",
    extract: (f) => f.pressureAltFt ?? f.pressure_alt_ft ?? f.fdm?.pressureAltFt,
    format: fmt.real1,
  },
  {
    name: "xwind_kts",
    extract: (f) => f.xwind ?? f.xwind_kts ?? null,
    format: fmt.real1,
  },
  {
    name: "hdg_true_deg",
    extract: (f) => f.hdgTrue ?? f.heading?.true ?? f.hdg_true_deg,
    format: fmt.real1,
  },
  {
    name: "hdg_mag_deg",
    extract: (f) => f.hdgMag ?? f.heading?.mag ?? f.hdg_mag_deg,
    format: fmt.real1,
  },
  {
    name: "wind_speed_kts",
    extract: (f) => f.windSpeed ?? f.wind?.speed ?? f.wind_speed_kts,
    format: fmt.real1,
  },
  {
    name: "wind_dir_deg",
    extract: (f) => f.windDir ?? f.wind?.direction ?? f.wind_dir_deg,
    format: fmt.real1,
  },
  {
    name: "pitch_deg",
    extract: (f) => f.pitch ?? f.pitch_deg,
    format: fmt.real1,
  },
  {
    name: "bank_deg",
    extract: (f) => f.bank ?? f.bank_deg,
    format: fmt.real1,
  },
  {
    name: "touchdown_capture_source",
    extract: (f) => f.touchdownCaptureSource ?? f.touchdown_capture_source,
    format: fmt.str,
  },
  {
    name: "td_sim_reject_reason",
    extract: (f) => f.tdSimRejectReason ?? f.td_sim_reject_reason,
    format: fmt.str,
  },
  {
    name: "td_sim_landing_vs_fpm",
    extract: (f) => f.tdSimLandingVsFpm ?? f.td_sim_landing_vs_fpm,
    format: fmt.real1,
  },
  {
    name: "roll_rate_rad_s",
    extract: (f) => f.rollRateRadS ?? f.fdm?.rollRateRadS,
    format: fmt.real4,
  },
  {
    name: "g_force",
    extract: (f) => f.gForce ?? f.gforce ?? f.fdm?.gForce,
    format: fmt.real2,
  },
  {
    name: "lat_deg",
    extract: (f) => f.lat ?? f.position?.lat ?? f.lat_deg,
    format: fmt.real6,
  },
  {
    name: "lon_deg",
    extract: (f) => f.lon ?? f.position?.lon ?? f.lon_deg,
    format: fmt.real6,
  },
  {
    name: "gear_down_locked",
    extract: (f) => f.gearDownLocked ?? f.gear?.locked ?? f.gear_down_locked,
    format: fmt.bool,
  },
  {
    name: "flaps_notch",
    extract: (f) => f.flapsNotch ?? f.flaps?.notch ?? f.flaps_notch ?? f.flapsIndex,
    format: fmt.str,
  },
  {
    // Distinguishes a validated profile/LVAR detent from generic percent or
    // physical-angle fallbacks when reconstructing configuration events.
    name: "flaps_source",
    extract: (f) => f.flapsSource ?? f.flaps?.source ?? f.flaps_source,
    format: fmt.str,
  },
  {
    name: "flaps_pct",
    extract: (f) => {
      // If flaps is a number, use it directly
      if (typeof f.flaps === 'number') return f.flaps;
      // If flaps is an object with percent, use that
      if (f.flaps && typeof f.flaps.percent === 'number') return f.flaps.percent;
      // Fallback
      return f.flaps_pct ?? null;
    },
    format: fmt.real1,
  },
  {
    name: "spoiler_pct",
    extract: (f) => f.spoilerPct ?? f.spoilers?.percent ?? f.fdm?.spoilerPct,
    format: fmt.real1,
  },
  {
    // spoiler_state: canonical state string from spoilers.js — STOWED, ARMED, or EXTENDED.
    // ARMED means the lever is in the armed detent but panels are not raised (correct SOP
    // on approach). Storing this avoids having to re-derive it from the numeric percent
    // when the timeline replays the CSV: the percent alone is ambiguous for aircraft
    // with non-zero armed detents, which can look identical to partial deployment without the boolean context.
    // Note: the enriched frame stores this as `spoilerState` (flat), not nested `spoilers.state`.
    name: "spoiler_state",
    extract: (f) => f.spoilerState ?? f.spoiler_state ?? f.spoilers?.state ?? null,
    format: fmt.str,
  },
  // Pilot control inputs, kept for flight playback (owner decision,
  // 14 December 2026). MSFS fills them from YOKE X/Y POSITION, RUDDER PEDAL
  // POSITION, GEAR STEER ANGLE PCT:0 and BRAKE LEFT/RIGHT POSITION; X-Plane
  // leaves them empty. All are percentages: yoke and pedals -100..100,
  // nose steering signed with right positive, toe brakes 0..100 per side.
  {
    name: "yoke_x_pct",
    extract: (f) => f.yokeXPct ?? f.fdm?.yokeXPct ?? null,
    format: fmt.real1,
  },
  {
    name: "yoke_y_pct",
    extract: (f) => f.yokeYPct ?? f.fdm?.yokeYPct ?? null,
    format: fmt.real1,
  },
  {
    name: "rudder_pedal_pct",
    extract: (f) => f.rudderPedalPct ?? f.fdm?.rudderPedalPct ?? null,
    format: fmt.real1,
  },
  {
    name: "nose_steer_pct",
    extract: (f) => f.noseSteerPct ?? f.fdm?.noseSteerPct ?? null,
    format: fmt.real1,
  },
  {
    name: "brake_left_pct",
    extract: (f) => f.brakeLeftPct ?? f.fdm?.brakeLeftPct ?? null,
    format: fmt.real1,
  },
  {
    name: "brake_right_pct",
    extract: (f) => f.brakeRightPct ?? f.fdm?.brakeRightPct ?? null,
    format: fmt.real1,
  },
  {
    name: "thr1_pct",
    extract: (f) => f.thr1 ?? f.throttle?.eng1 ?? f.throttle?.eng1Pct,
    format: fmt.real1,
  },
  {
    name: "thr2_pct",
    extract: (f) => f.thr2 ?? f.throttle?.eng2 ?? f.throttle?.eng2Pct,
    format: fmt.real1,
  },
  {
    name: "thr3_pct",
    extract: (f) => f.thr3 ?? f.throttle?.eng3 ?? f.throttle?.eng3Pct,
    format: fmt.real1,
  },
  {
    name: "thr4_pct",
    extract: (f) => f.thr4 ?? f.throttle?.eng4 ?? f.throttle?.eng4Pct,
    format: fmt.real1,
  },
  {
    name: "eng1_n1_pct",
    extract: (f) => f.eng1N1 ?? f.fdm?.eng1N1,
    format: fmt.real1,
  },
  {
    name: "eng2_n1_pct",
    extract: (f) => f.eng2N1 ?? f.fdm?.eng2N1,
    format: fmt.real1,
  },
  {
    name: "eng3_n1_pct",
    extract: (f) => f.eng3N1 ?? f.fdm?.eng3N1,
    format: fmt.real1,
  },
  {
    name: "eng4_n1_pct",
    extract: (f) => f.eng4N1 ?? f.fdm?.eng4N1,
    format: fmt.real1,
  },
  {
    name: "fuel_total_gal",
    extract: (f) => f.fuelTotal ?? f.fuel?.totalGal ?? f.fdm?.fuelTotalGal,
    format: fmt.real1,
  },
  {
    name: "fuel_total_weight_lbs",
    extract: (f) => f.fuelTotalWeightLbs ?? f.fdm?.fuelTotalWeightLbs,
    format: fmt.real1,
  },
  {
    name: "fuel_weight_per_gal",
    extract: (f) => f.fuelWeightPerGal ?? f.fdm?.fuelWeightPerGal,
    format: fmt.real3,
  },
  {
    name: "gs_deviation_dots",
    extract: (f) => coalescePlausibleIlsDeviationDots(f.gsDeviation, f.fdm?.gsDeviationDots),
    format: fmt.real2,
  },
  {
    name: "loc_deviation_dots",
    extract: (f) => coalescePlausibleIlsDeviationDots(f.locDeviation, f.fdm?.locDeviationDots),
    format: fmt.real2,
  },
  {
    name: "nav1_gsi_raw",
    extract: (f) => f.nav1GsiRaw ?? f.fdm?.nav1GsiRaw,
    format: fmt.real2,
  },
  {
    name: "nav1_cdi_raw",
    extract: (f) => f.nav1CdiRaw ?? f.fdm?.nav1CdiRaw,
    format: fmt.real2,
  },
  {
    name: "nav1_has_glideslope",
    extract: (f) => f.nav1HasGlideSlope ?? f.fdm?.nav1HasGlideSlope,
    format: fmt.bool,
  },
  {
    name: "nav1_has_localizer",
    extract: (f) => f.nav1HasLocalizer ?? f.fdm?.nav1HasLocalizer,
    format: fmt.bool,
  },
  {
    name: "nav1_signal",
    extract: (f) => f.nav1Signal ?? f.fdm?.nav1Signal,
    format: fmt.real2,
  },
  {
    name: "ap_master",
    extract: (f) => f.apMaster ?? f.autopilot?.master ?? f.fdm?.apMaster,
    format: fmt.bool,
  },
  {
    name: "ap_speed_target_kts",
    extract: (f) => f.fdm?.apSpeedTargetKts ?? null,
    format: fmt.real1,
  },
  {
    name: "ap_reliable",
    extract: (f) => f.apReliable ?? f.ap_reliable ?? null,
    format: fmt.bool,
  },
  {
    name: "athr_reliable",
    extract: (f) => f.athrReliable ?? f.athr_reliable ?? null,
    format: fmt.bool,
  },
  {
    name: "athr_active",
    extract: (f) => f.athrActive ?? f.autothrottle?.active ?? f.fdm?.athrActive,
    format: fmt.bool,
  },
  {
    name: "oat_c",
    extract: (f) => f.oat ?? f.fdm?.oatC,
    format: fmt.real1,
  },
  // cabin_alt_ft, cabin_alt_rate_fpm, cabin_delta_p_psi, cabin_alt_target_ft and
  // cabin_dump_switch were retired on 2026-12-13 (see docs/CSV-DATA-CONTRACT.md).
  {
    name: "surface_name",
    extract: (f) => f.surfaceName ?? f.surface_name ?? f.surface?.name ?? null,
    format: fmt.str,
  },
  {
    name: "surface_class",
    extract: (f) => f.surfaceClass ?? f.surface_class ?? f.surface?.class ?? null,
    format: fmt.str,
  },
  {
    name: "surface_on_runway",
    extract: (f) => f.surfaceOnRunway ?? f.surface_on_runway ?? f.surface?.onRunway ?? null,
    format: fmt.bool,
  },
  {
    name: "surface_valid",
    extract: (f) => f.surfaceValid ?? f.surface_valid ?? null,
    format: fmt.bool,
  },
  {
    name: "aircraft",
    extract: (f) => f.aircraft ?? f.aircraftTitle,
    format: fmt.str,
  },
  {
    name: "aircraft_profile_id",
    extract: (f) => f.aircraftProfileId ?? f.aircraft_profile_id,
    format: fmt.str,
  },
  {
    name: "sim_version",
    extract: (f) => f.simVersion ?? f.sim_version,
    format: fmt.str,
  },
  {
    name: "sim_datetime_utc",
    extract: (f) => f.simDatetimeUtc ?? f.sim_datetime_utc ?? f.simTime?.zuluIso ?? null,
    format: fmt.str,
  },
  {
    name: "sim_datetime_local",
    extract: (f) => f.simDatetimeLocal ?? f.sim_datetime_local ?? f.simTime?.localIso ?? null,
    format: fmt.str,
  },
  {
    name: "sim_datetime_valid",
    extract: (f) => f.simDatetimeValid ?? f.sim_datetime_valid ?? f.simTime?.valid ?? null,
    format: fmt.bool,
  },
  {
    name: "flight_start_iso",
    extract: (f) => f.flightStartIso ?? f.flight_start ?? null,
    format: fmt.str,
  },
  {
    name: "data_source",
    extract: (f) => f.dataSource ?? f.data_source,
    format: fmt.str,
  },
  {
    name: "assist_unlimited_fuel",
    extract: (f) => assistValue(f, 'unlimitedFuel', 'assist_unlimited_fuel'),
    format: fmt.bool,
  },
  {
    name: "assist_landing_enabled",
    extract: (f) => assistValue(f, 'landingAssist', 'assist_landing_enabled'),
    format: fmt.bool,
  },
  {
    name: "assist_takeoff_enabled",
    extract: (f) => assistValue(f, 'takeoffAssist', 'assist_takeoff_enabled'),
    format: fmt.bool,
  },
  {
    name: "assist_ai_controls",
    extract: (f) => assistValue(f, 'aiControls', 'assist_ai_controls'),
    format: fmt.bool,
  },
  {
    name: "assist_ai_autotrim",
    extract: (f) => assistValue(f, 'aiAutotrim', 'assist_ai_autotrim'),
    format: fmt.bool,
  },
  {
    name: "assist_ai_delegated",
    extract: (f) => assistValue(f, 'aiDelegated', 'assist_ai_delegated'),
    format: fmt.bool,
  },
  {
    name: "assist_ai_antistall_state",
    extract: (f) => assistValue(f, 'aiAntistall', 'assist_ai_antistall_state'),
    format: fmt.int,
  },
  {
    name: "assist_ai_antistall_active",
    extract: (f) => assistValue(f, 'aiAntistallActive', 'assist_ai_antistall_active'),
    format: fmt.bool,
  },
  {
    name: "assist_realism_pct",
    extract: (f) => assistValue(f, 'realismPercent', 'assist_realism_pct'),
    format: fmt.int,
  },
  {
    name: "assist_full_realism",
    extract: (f) => assistValue(f, 'fullRealism', 'assist_full_realism'),
    format: fmt.bool,
  },
  {
    name: "assist_slew_active",
    extract: (f) => assistValue(f, 'slewActive', 'assist_slew_active'),
    format: fmt.bool,
  },
  {
    name: "assist_any_active",
    extract: (f) => assistValue(f, 'anyAssistActive', 'assist_any_active'),
    format: fmt.bool,
  },
  {
    name: "event_id",
    extract: (f) => f.eventId ?? f.event_id,
    format: fmt.str,
  },
  {
    name: "icao",
    extract: (f) => f.icao,
    format: fmt.str,
  },
  {
    name: "runway",
    extract: (f) => f.runway,
    format: fmt.str,
  },
  {
    name: "approach_type",
    extract: (f) => f.approachType ?? f.approach_type,
    format: fmt.str,
  },
  {
    name: "touchdown_distance_ft",
    extract: (f) => f.touchdownDistanceFt ?? f.touchdown_distance_ft,
    format: fmt.int,
  },
  {
    name: "touchdown_distance_score",
    extract: (f) => f.touchdown_distance_score,
    format: fmt.real1,
  },
  {
    name: "touchdown_distance_grade",
    extract: (f) => f.touchdown_distance_grade,
    format: fmt.str,
  },
  {
    name: "touchdown_distance_zone",
    extract: (f) => f.touchdownDistanceZone ?? f.touchdown_distance_zone,
    format: fmt.str,
  },
  {
    name: "touchdown_zone_end_ft",
    extract: (f) => f.tdzEndFt ?? f.touchdown_zone_end_ft,
    format: fmt.int,
  },
  {
    name: "runway_geometry_source",
    extract: (f) => f.runwayGeometrySource ?? f.runway_geometry_source,
    format: fmt.str,
  },
  {
    name: "runway_geometry_provider_chain",
    extract: (f) => f.runwayGeometryProviderChain ?? f.runway_geometry_provider_chain,
    format: fmt.str,
  },
  {
    name: "runway_geometry_fallback_reason",
    extract: (f) => f.runwayGeometryFallbackReason ?? f.runway_geometry_fallback_reason,
    format: fmt.str,
  },
  {
    name: "runway_geometry_diagnostics",
    extract: (f) => f.runwayGeometryDiagnostics ?? f.runway_geometry_diagnostics,
    format: fmt.json,
  },
  {
    name: "runway_reference_elev_ft",
    extract: (f) => f.runwayReferenceElevFt ?? f.runway_reference_elev_ft,
    format: fmt.real1,
  },
  {
    name: "runway_reference_elevation_source",
    extract: (f) => f.runwayReferenceElevationSource ?? f.runway_reference_elevation_source,
    format: fmt.str,
  },
  {
    name: "runway_reference_elevation_kind",
    extract: (f) => f.runwayReferenceElevationKind ?? f.runway_reference_elevation_kind,
    format: fmt.str,
  },
  {
    name: "runway_heading_true_deg",
    extract: (f) => f.runwayHeadingTrueDeg ?? f.runway_heading_true_deg,
    format: fmt.real1,
  },
  {
    name: "runway_length_ft",
    extract: (f) => f.runway_length_ft,
    format: fmt.int,
  },
  {
    name: "runway_physical_length_ft",
    extract: (f) => f.runwayPhysicalLengthFt ?? f.runway_physical_length_ft,
    format: fmt.int,
  },
  {
    name: "runway_surface",
    extract: (f) => f.runwaySurface ?? f.runway_surface,
    format: fmt.str,
  },
  {
    name: "runway_threshold_lat",
    extract: (f) => f.runwayThresholdLat ?? f.runway_threshold_lat,
    format: fmt.real6,
  },
  {
    name: "runway_threshold_lon",
    extract: (f) => f.runwayThresholdLon ?? f.runway_threshold_lon,
    format: fmt.real6,
  },
  {
    name: "runway_physical_threshold_lat",
    extract: (f) => f.runwayPhysicalThresholdLat ?? f.runway_physical_threshold_lat,
    format: fmt.real6,
  },
  {
    name: "runway_physical_threshold_lon",
    extract: (f) => f.runwayPhysicalThresholdLon ?? f.runway_physical_threshold_lon,
    format: fmt.real6,
  },
  {
    name: "runway_displaced_threshold_ft",
    extract: (f) => f.runwayDisplacedThresholdFt ?? f.runway_displaced_threshold_ft,
    format: fmt.int,
  },
  {
    name: "short_landing",
    extract: (f) => f.shortLanding ?? f.short_landing,
    format: fmt.bool,
  },
  {
    name: "runway_condition",
    extract: (f) => f.runwayCondition ?? f.runway_condition,
    format: fmt.str,
  },
  {
    name: "runway_condition_source",
    extract: (f) => f.runwayConditionSource ?? f.runway_condition_source,
    format: fmt.str,
  },
  {
    name: "runway_condition_confident",
    extract: (f) => f.runwayConditionConfident ?? f.runway_condition_confident,
    format: fmt.bool,
  },
  {
    name: "lateral_offset_ft",
    extract: (f) => f.lateralOffsetFt ?? f.lateral_offset_ft,
    format: fmt.int,
  },
  {
    name: "lateral_offset_side",
    extract: (f) => f.lateralOffsetSide ?? f.lateral_offset_side,
    format: fmt.str,
  },
  {
    name: "lateral_offset_score",
    extract: (f) => f.lateralOffsetScore ?? f.lateral_offset_score,
    format: fmt.real1,
  },
  {
    name: "lateral_offset_grade",
    extract: (f) => f.lateralOffsetGrade ?? f.lateral_offset_grade,
    format: fmt.str,
  },
  {
    name: "lateral_offset_suspect",
    extract: (f) => f.lateralOffsetSuspect ?? f.lateral_offset_suspect,
    format: fmt.bool,
  },
  {
    name: "runway_width_ft",
    extract: (f) => f.runwayWidthFt ?? f.runway_width_ft,
    format: fmt.int,
  },
  {
    name: "runway_excursion",
    extract: (f) => f.runwayExcursion ?? f.runway_excursion,
    format: fmt.bool,
  },
  {
    name: "rollout_analysis",
    extract: (f) => f.rolloutAnalysis ?? f.rollout_analysis,
    format: fmt.json,
  },
  {
    name: "bounce_count",
    extract: (f) => f.bounce_count,
    format: fmt.int,
  },
  {
    name: "bounce_grade",
    extract: (f) => f.bounce_grade,
    format: fmt.str,
  },
  {
    name: "bounce_score",
    extract: (f) => f.bounce_score,
    format: fmt.real1,
  },
  {
    name: "bounce_distance_ft",
    extract: (f) => f.bounce_distance_ft,
    format: fmt.int,
  },
  {
    name: "bounce_worst_gforce",
    extract: (f) => f.bounce_worst_gforce,
    format: fmt.real2,
  },
  {
    name: "first_touchdown_lat",
    extract: (f) => f.first_touchdown_lat,
    format: fmt.real6,
  },
  {
    name: "first_touchdown_lon",
    extract: (f) => f.first_touchdown_lon,
    format: fmt.real6,
  },
  {
    name: "first_touchdown_vs_fpm",
    extract: (f) => f.first_touchdown_vs_fpm,
    format: fmt.real1,
  },
  {
    name: "first_touchdown_gforce",
    extract: (f) => f.first_touchdown_gforce,
    format: fmt.real2,
  },
  {
    name: "final_touchdown_lat",
    extract: (f) => f.final_touchdown_lat,
    format: fmt.real6,
  },
  {
    name: "final_touchdown_lon",
    extract: (f) => f.final_touchdown_lon,
    format: fmt.real6,
  },
  {
    name: "final_touchdown_vs_fpm",
    extract: (f) => f.final_touchdown_vs_fpm,
    format: fmt.real1,
  },
  {
    name: "final_touchdown_gforce",
    extract: (f) => f.final_touchdown_gforce,
    format: fmt.real2,
  },
  {
    name: "ultimate_stability_score",
    extract: (f) => f.ultimate_stability_score,
    format: fmt.real1,
  },
  {
    name: "ultimate_stability_verdict",
    extract: (f) => f.ultimate_stability_verdict ?? f.ultimateStabilityVerdict,
    format: fmt.str,
  },
  {
    name: "ultimate_stability_samples",
    extract: (f) => f.ultimate_stability_samples,
    format: fmt.int,
  },
  {
    name: "ultimate_stability_gate_stable",
    extract: (f) => f.ultimate_stability_gate_stable ?? f.ultimate_stability_gateStable,
    format: fmt.bool,
  },
  {
    name: "ultimate_stability_gate_failures",
    extract: (f) => {
      const v = f.ultimate_stability_gate_failures ?? f.ultimate_stability_gateFailures;
      if (Array.isArray(v)) return v.join('|');
      return v;
    },
    format: fmt.str,
  },
  {
    name: "ultimate_stability_breakdown",
    extract: (f) => f.ultimate_stability_breakdown ?? null,
    format: fmt.json,
  },
  {
    name: "ultimate_stability_context",
    extract: (f) => f.ultimate_stability_context ?? f.ultimateStabilityContext ?? null,
    format: fmt.json,
  },
  {
    name: "previous_phase",
    extract: (f) => f.previousPhase ?? f.previous_phase,
    format: fmt.str,
  },
  {
    name: "goaround_altitude_ft",
    extract: (f) => f.goaroundAltitudeFt ?? f.goaround_altitude_ft,
    format: fmt.real1,
  },
  {
    name: "overspeed_type",
    extract: (f) => f.overspeedType ?? f.overspeed_type,
    format: fmt.str,
  },
  {
    name: "barber_pole_kts",
    extract: (f) => f.barberPoleKts ?? f.barber_pole_kts,
    format: fmt.real1,
  },
  {
    name: "warning_duration_ms",
    extract: (f) => f.warningDurationMs ?? f.warning_duration_ms,
    format: fmt.int,
  },
  // ── Flight violation event columns (FLIGHT_VIOLATION_START / END) ─────────
  {
    name: "rule_id",
    extract: (f) => f.rule_id,
    format: fmt.str,
  },
  {
    name: "label",
    extract: (f) => f.label,
    format: fmt.str,
  },
  {
    name: "severity",
    extract: (f) => f.severity,
    format: fmt.str,
  },
  {
    name: "counts_as_upset",
    extract: (f) => f.countsAsUpset ?? f.counts_as_upset,
    format: fmt.bool,
  },
  {
    name: "max_approach_kts",
    extract: (f) => f.maxApproachKts ?? f.max_approach_kts,
    format: fmt.real1,
  },
  {
    name: "approach_overspeed_limit_kts",
    extract: (f) => f.approachOverspeedLimitKts ?? f.approach_overspeed_limit_kts,
    format: fmt.real1,
  },
  {
    name: "approach_overspeed_buffer_kts",
    extract: (f) => f.approachOverspeedBufferKts ?? f.approach_overspeed_buffer_kts,
    format: fmt.real1,
  },
  {
    name: "approach_overspeed_excess_kts",
    extract: (f) => f.approachOverspeedExcessKts ?? f.approach_overspeed_excess_kts,
    format: fmt.real1,
  },
  {
    name: "duration_ms",
    extract: (f) => f.duration_ms,
    format: fmt.int,
  },
];

const TAKEOFF_FIELD_MAP: FieldDef[] = [
  // ═══════════════════════════════════════════════════════════════════════════
  // Takeoff (sparse - only on TAKEOFF event rows; see takeoff-csv-contract.ts)
  // ═══════════════════════════════════════════════════════════════════════════
  {
    name: "takeoff_liftoff_timestamp_ms",
    extract: (f) => f.takeoff_liftoff_timestamp_ms ?? f.takeoffLiftoffTimestampMs,
    format: fmt.int,
  },
  {
    name: "takeoff_roll_distance_ft",
    extract: (f) => f.takeoff_roll_distance_ft ?? f.takeoffRollDistanceFt,
    format: fmt.int,
  },
  {
    name: "takeoff_roll_duration_s",
    extract: (f) => f.takeoff_roll_duration_s ?? f.takeoffRollDurationS,
    format: fmt.real1,
  },
  {
    name: "takeoff_roll_start_source",
    extract: (f) => f.takeoff_roll_start_source ?? f.takeoffRollStartSource,
    format: fmt.str,
  },
  {
    name: "takeoff_liftoff_distance_ft",
    extract: (f) => f.takeoff_liftoff_distance_ft ?? f.takeoffLiftoffDistanceFt,
    format: fmt.int,
  },
  {
    name: "takeoff_runway_remaining_ft",
    extract: (f) => f.takeoff_runway_remaining_ft ?? f.takeoffRunwayRemainingFt,
    format: fmt.int,
  },
  {
    name: "takeoff_runway_used_pct",
    extract: (f) => f.takeoff_runway_used_pct ?? f.takeoffRunwayUsedPct,
    format: fmt.real1,
  },
  {
    name: "takeoff_runway_use_score",
    extract: (f) => f.takeoff_runway_use_score ?? f.takeoffRunwayUseScore,
    format: fmt.int,
  },
  {
    name: "takeoff_runway_use_grade",
    extract: (f) => f.takeoff_runway_use_grade ?? f.takeoffRunwayUseGrade,
    format: fmt.str,
  },
  {
    name: "takeoff_runway_use_zone",
    extract: (f) => f.takeoff_runway_use_zone ?? f.takeoffRunwayUseZone,
    format: fmt.str,
  },
  {
    name: "takeoff_screen_height_ft",
    extract: (f) => f.takeoff_screen_height_ft ?? f.takeoffScreenHeightFt,
    format: fmt.int,
  },
  {
    name: "takeoff_screen_height_distance_ft",
    extract: (f) => f.takeoff_screen_height_distance_ft ?? f.takeoffScreenHeightDistanceFt,
    format: fmt.int,
  },
  {
    name: "takeoff_screen_height_remaining_ft",
    extract: (f) => f.takeoff_screen_height_remaining_ft ?? f.takeoffScreenHeightRemainingFt,
    format: fmt.int,
  },
  {
    name: "takeoff_screen_height_elapsed_s",
    extract: (f) => f.takeoff_screen_height_elapsed_s ?? f.takeoffScreenHeightElapsedS,
    format: fmt.real1,
  },
  {
    name: "takeoff_rotation_rate_deg_s",
    extract: (f) => f.takeoff_rotation_rate_deg_s ?? f.takeoffRotationRateDegS,
    format: fmt.real2,
  },
  {
    name: "takeoff_max_pitch_deg",
    extract: (f) => f.takeoff_max_pitch_deg ?? f.takeoffMaxPitchDeg,
    format: fmt.real1,
  },
  {
    name: "takeoff_max_lateral_offset_ft",
    extract: (f) => f.takeoff_max_lateral_offset_ft ?? f.takeoffMaxLateralOffsetFt,
    format: fmt.real1,
  },
  {
    name: "takeoff_hop_count",
    extract: (f) => f.takeoff_hop_count ?? f.takeoffHopCount,
    format: fmt.int,
  },
  {
    name: "takeoff_assessment",
    extract: (f) => f.takeoff_assessment ?? f.takeoffAssessment,
    format: fmt.str,
  },
  {
    name: "takeoff_analysis",
    extract: (f) => f.takeoff_analysis ?? f.takeoffAnalysis,
    format: fmt.json,
  },
  {
    name: "takeoff_final",
    extract: (f) => f.takeoff_final ?? f.takeoffFinal,
    format: fmt.bool,
  },
];


// ═══════════════════════════════════════════════════════════════════════════
// Build Index for fast lookup
// ═══════════════════════════════════════════════════════════════════════════

// Keep new recording output identical to 0.10.0 while takeoff scoring is off.
// Historical readers use recorded headers; optional field definitions remain available.
const FIELD_MAP: FieldDef[] = [
  ...BASE_FIELD_MAP,
  ...(TAKEOFF_SCORING_ENABLED ? TAKEOFF_FIELD_MAP : []),
];
const FIELD_BY_NAME = new Map<string, FieldDef>(
  [...BASE_FIELD_MAP, ...TAKEOFF_FIELD_MAP].map((f): [string, FieldDef] => [f.name, f]),
);

// ═══════════════════════════════════════════════════════════════════════════
// Public API
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Get column names for V1 CSV output.
 * @returns {string[]}
 */
function getV1Columns(): string[] {
  return FIELD_MAP.map((f) => f.name);
}

/**
 * Build a row object for V1 CSV output.
 * @param {Object} frame - The telemetry frame
 * @returns {Object} Row object with column:value pairs
 */
function buildRow(frame: FrameRecord): FieldRow {
  const row: FieldRow = {};
  
  for (const col of FIELD_MAP) {
    const value = col.extract(frame);
    row[col.name] = col.format(value);
  }
  
  return row;
}

/**
 * Get a specific field definition.
 * @param {string} name 
 * @returns {FieldDef|undefined}
 */
function getField(name: string): FieldDef | undefined {
  return FIELD_BY_NAME.get(name);
}

module.exports = {
  FIELD_MAP,
  getV1Columns,
  buildRow,
  getField,
  fmt,
};

export {};
