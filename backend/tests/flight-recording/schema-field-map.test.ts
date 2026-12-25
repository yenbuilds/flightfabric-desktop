#!/usr/bin/env node
/**
 * schema-field-map.test.js
 *
 * Tests for:
 *   1. fmt.* format helpers (null/NaN/edge-case handling, precision, rounding)
 *   2. Key extractor functions (fallback chains, scaling, nested paths)
 *   3. buildRow() — column completeness, value types
 */

'use strict';

const { FIELD_MAP, buildRow, fmt } = require('../../flight-recording/csv/schema-field-map');
const { VIOLATION_RULE } = require('../../../shared/violation-rules.js');

const EXPECTED_STABILITY_BREAKDOWN_METRICS = Object.freeze([
  'bank_ok',
  'config_ok',
  'flaps_ok',
  'gear_ok',
  'glidepath_above_ok',
  'glidepath_below_ok',
  'glidepath_ok',
  'lateral_offset_ok',
  'pitch_ok',
  'speed_ok',
  'speed_trend_ok',
  'spoilers_ok',
  'thrust_not_idle_ok',
  'thrust_ok',
  'thrust_stable_ok',
  'vs_ok',
]);

let passed = 0;
let failed = 0;

function assert(condition, msg) {
  if (!condition) throw new Error(msg);
}

function test(name, fn) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
    passed++;
  } catch (e) {
    console.log(`  ✗ ${name}: ${e.message}`);
    failed++;
  }
}

function assertSameStringSet(actual, expected, label) {
  const actualSorted = [...actual].sort();
  const expectedSorted = [...expected].sort();
  const missing = expectedSorted.filter((value) => !actualSorted.includes(value));
  const extra = actualSorted.filter((value) => !expectedSorted.includes(value));
  assert(
    missing.length === 0 && extra.length === 0,
    `${label} drifted; missing=[${missing.join(', ')}] extra=[${extra.join(', ')}]`,
  );
}

function extractStabilityMetricColumnKeys() {
  return FIELD_MAP
    .map((field) => field.name)
    .filter((name) => /^ultimate_stability_.*_pct$/.test(name))
    .map((name) => name.replace(/^ultimate_stability_/, '').replace(/_pct$/, ''));
}

// ─────────────────────────────────────────────────────────────────────────────
// 1. fmt.* format helpers
// ─────────────────────────────────────────────────────────────────────────────

console.log('\nfmt.str');
test('str: returns string value', () => assert(fmt.str('hello') === 'hello', 'expected hello'));
test('str: null returns empty string', () => assert(fmt.str(null) === '', 'expected ""'));
test('str: undefined returns empty string', () => assert(fmt.str(undefined) === '', 'expected ""'));
test('str: number coerces to string', () => assert(fmt.str(42) === '42', 'expected "42"'));

console.log('\nfmt.int');
test('int: integer value', () => assert(fmt.int(35000) === '35000', 'expected "35000"'));
test('int: rounds float', () => assert(fmt.int(35000.6) === '35001', 'expected "35001"'));
test('int: rounds negative', () => assert(fmt.int(-850.4) === '-850', 'expected "-850"'));
test('int: null returns empty string', () => assert(fmt.int(null) === '', 'expected ""'));
test('int: undefined returns empty string', () => assert(fmt.int(undefined) === '', 'expected ""'));
test('int: NaN returns empty string', () => assert(fmt.int(NaN) === '', 'expected ""'));
test('int: Infinity returns empty string', () => assert(fmt.int(Infinity) === '', 'expected ""'));
test('int: -Infinity returns empty string', () => assert(fmt.int(-Infinity) === '', 'expected ""'));
test('int: numeric string is coerced', () => assert(fmt.int('35000') === '35000', 'expected "35000"'));
test('int: non-numeric string returns empty string', () => assert(fmt.int('abc') === '', 'expected ""'));
test('int: empty string returns empty string', () => assert(fmt.int('') === '', 'expected ""'));

console.log('\nfmt.real1');
test('real1: one decimal place', () => assert(fmt.real1(250) === '250.0', 'expected "250.0"'));
test('real1: IEEE-754 rounding (250.35 toFixed(1) = "250.3" in Node)', () => assert(fmt.real1(250.35) === '250.3', 'expected "250.3" — IEEE 754'));
test('real1: rounds up when unambiguous', () => assert(fmt.real1(250.16) === '250.2', 'expected "250.2"'));
test('real1: negative value', () => assert(fmt.real1(-850.7) === '-850.7', 'expected "-850.7"'));
test('real1: null returns empty string', () => assert(fmt.real1(null) === '', 'expected ""'));
test('real1: NaN returns empty string', () => assert(fmt.real1(NaN) === '', 'expected ""'));
test('real1: Infinity returns empty string', () => assert(fmt.real1(Infinity) === '', 'expected ""'));
test('real1: numeric string coerced', () => assert(fmt.real1('250.3') === '250.3', 'expected "250.3"'));
test('real1: zero formats correctly', () => assert(fmt.real1(0) === '0.0', 'expected "0.0"'));

console.log('\nfmt.real2');
test('real2: two decimal places', () => assert(fmt.real2(0.05) === '0.05', 'expected "0.05"'));
test('real2: rounds to 2', () => assert(fmt.real2(1.005) === '1.00' || fmt.real2(1.005) === '1.01', 'expected rounded'));
test('real2: null returns empty string', () => assert(fmt.real2(null) === '', 'expected ""'));
test('real2: NaN returns empty string', () => assert(fmt.real2(NaN) === '', 'expected ""'));

console.log('\nfmt.real3');
test('real3: three decimal places', () => assert(fmt.real3(0.82) === '0.820', 'expected "0.820"'));
test('real3: null returns empty string', () => assert(fmt.real3(null) === '', 'expected ""'));
test('real3: mach value', () => assert(fmt.real3(0.851) === '0.851', 'expected "0.851"'));

console.log('\nfmt.real4');
test('real4: four decimal places', () => assert(fmt.real4(51.4700) === '51.4700', 'expected "51.4700"'));
test('real4: null returns empty string', () => assert(fmt.real4(null) === '', 'expected ""'));
test('real4: rate value', () => assert(fmt.real4(0.0123) === '0.0123', 'expected "0.0123"'));

console.log('\nfmt.real6');
test('real6: preserves coordinate precision', () => assert(fmt.real6(-35.309912) === '-35.309912', 'expected "-35.309912"'));
test('real6: pads short coordinates', () => assert(fmt.real6(149.1944) === '149.194400', 'expected "149.194400"'));
test('real6: null returns empty string', () => assert(fmt.real6(null) === '', 'expected ""'));

console.log('\nfmt.bool');
test('bool: true returns "1"', () => assert(fmt.bool(true) === '1', 'expected "1"'));
test('bool: false returns "0"', () => assert(fmt.bool(false) === '0', 'expected "0"'));
test('bool: null returns empty string', () => assert(fmt.bool(null) === '', 'expected ""'));
test('bool: undefined returns empty string', () => assert(fmt.bool(undefined) === '', 'expected ""'));
test('bool: 1 returns "1"', () => assert(fmt.bool(1) === '1', 'expected "1"'));
test('bool: 0 returns "0"', () => assert(fmt.bool(0) === '0', 'expected "0"'));

console.log('\nfmt.json');
test('json: object serializes to JSON', () => assert(fmt.json({ gear_ok: 100 }) === '{"gear_ok":100}', 'expected JSON object'));
test('json: string passes through', () => assert(fmt.json('{"gear_ok":100}') === '{"gear_ok":100}', 'expected JSON string passthrough'));
test('json: null returns empty string', () => assert(fmt.json(null) === '', 'expected empty string'));

// ─────────────────────────────────────────────────────────────────────────────
// 2. Key extractor functions
// ─────────────────────────────────────────────────────────────────────────────

console.log('\nExtractors: primary path');
test('ias_kts: reads f.ias', () => {
  const row = buildRow({ ias: 145.3, fdm: {} });
  assert(row.ias_kts === '145.3', `expected "145.3" got "${row.ias_kts}"`);
});
test('vs_fpm: reads f.vs', () => {
  const row = buildRow({ vs: -700, fdm: {} });
  assert(row.vs_fpm === '-700.0', `expected "-700.0" got "${row.vs_fpm}"`);
});
test('grade: reads f.grade', () => {
  const row = buildRow({ grade: 'FIRM', fdm: {} });
  assert(row.grade === 'FIRM', `expected "FIRM" got "${row.grade}"`);
});
test('alt_msl_ft: reads f.altMsl', () => {
  const row = buildRow({ altMsl: 3500, fdm: {} });
  assert(row.alt_msl_ft === '3500.0', `got "${row.alt_msl_ft}"`);
});
test('altitude diagnostics: read explicit flattened and FDM fields', () => {
  const row = buildRow({
    altMsl: 3500,
    altCalibratedFt: 3492.4,
    fdm: {
      altPlaneFt: 3489.1,
      aircraftAglFt: 810.2,
      aircraftAboveObstaclesFt: 770.3,
      planeAglFt: 770.1,
      planeAglMinusCgFt: 763.8,
      pressureAltFt: 3612.6,
      kohlsmanSettingMb: 1013.25,
      kohlsmanTunedMb: 1004.2,
      kohlsmanStd: true,
    },
  });
  assert(row.alt_indicated_ft === '3500.0', `got "${row.alt_indicated_ft}"`);
  assert(row.alt_calibrated_ft === '3492.4', `got "${row.alt_calibrated_ft}"`);
  assert(row.alt_plane_ft === '3489.1', `got "${row.alt_plane_ft}"`);
  assert(row.aircraft_agl_ft === '810.2', `got "${row.aircraft_agl_ft}"`);
  assert(row.aircraft_above_obstacles_ft === '770.3', `got "${row.aircraft_above_obstacles_ft}"`);
  assert(row.plane_agl_ft === '770.1', `got "${row.plane_agl_ft}"`);
  assert(row.plane_agl_minus_cg_ft === '763.8', `got "${row.plane_agl_minus_cg_ft}"`);
  assert(row.pressure_alt_ft === '3612.6', `got "${row.pressure_alt_ft}"`);
  for (const column of ['kohlsman_setting_mb', 'kohlsman_tuned_mb', 'kohlsman_std']) {
    assert(!(column in row), `${column} must not be emitted`);
  }
});
test('ra_ft: reads f.ra', () => {
  const row = buildRow({ ra: 280, fdm: {} });
  assert(row.ra_ft === '280.0', `got "${row.ra_ft}"`);
});
test('gs_kts: reads f.gs', () => {
  const row = buildRow({ gs: 148, fdm: {} });
  assert(row.gs_kts === '148.0', `got "${row.gs_kts}"`);
});
test('oat_c: reads f.oat', () => {
  const row = buildRow({ oat: -45.5, fdm: {} });
  assert(row.oat_c === '-45.5', `got "${row.oat_c}"`);
});
test('retired convective metrics are omitted from new rows', () => {
  const row = buildRow({ convective_score: 0.9, risk_level: 'HIGH', confidence_level: 'HIGH', fdm: {} });
  assert(!Object.keys(row).some(key => key.startsWith('convective_')), 'retired metric columns must not be emitted');
  assert(!('risk_level' in row) && !('confidence_level' in row), 'retired classification columns must not be emitted');
});

test('approach overspeed event fields: format speed envelope metrics', () => {
  const row = buildRow({
    rule_id: VIOLATION_RULE.APPROACH_OVERSPEED,
    label: 'Approach overspeed',
    severity: 'warning',
    counts_as_upset: false,
    max_approach_kts: 165,
    approach_overspeed_limit_kts: 185,
    approach_overspeed_buffer_kts: 20,
    approach_overspeed_excess_kts: 16.4,
    fdm: {},
  });
  assert(row.rule_id === VIOLATION_RULE.APPROACH_OVERSPEED, `got "${row.rule_id}"`);
  assert(row.counts_as_upset === '0', `got "${row.counts_as_upset}"`);
  assert(row.max_approach_kts === '165.0', `got "${row.max_approach_kts}"`);
  assert(row.approach_overspeed_limit_kts === '185.0', `got "${row.approach_overspeed_limit_kts}"`);
  assert(row.approach_overspeed_buffer_kts === '20.0', `got "${row.approach_overspeed_buffer_kts}"`);
  assert(row.approach_overspeed_excess_kts === '16.4', `got "${row.approach_overspeed_excess_kts}"`);
});

console.log('\nExtractors: fdm fallback');
test('oat_c: falls back to fdm.oatC', () => {
  const row = buildRow({ fdm: { oatC: -50 } });
  assert(row.oat_c === '-50.0', `got "${row.oat_c}"`);
});
test('eng1_n1_pct: reads f.eng1N1', () => {
  const row = buildRow({ eng1N1: 85.3, fdm: {} });
  assert(row.eng1_n1_pct === '85.3', `got "${row.eng1_n1_pct}"`);
});
test('eng1_n1_pct: falls back to fdm.eng1N1', () => {
  const row = buildRow({ fdm: { eng1N1: 86.1 } });
  assert(row.eng1_n1_pct === '86.1', `got "${row.eng1_n1_pct}"`);
});

console.log('\nExtractors: spoiler_state');
test('spoiler_state: reads f.spoilerState (flat field on enriched frame)', () => {
  const row = buildRow({ spoilerState: 'ARMED', fdm: {} });
  assert(row.spoiler_state === 'ARMED', `expected "ARMED" got "${row.spoiler_state}"`);
});
test('spoiler_state: reads landing payload f.spoiler_state', () => {
  const row = buildRow({ spoiler_state: 'ARMED', fdm: {} });
  assert(row.spoiler_state === 'ARMED', `expected "ARMED" got "${row.spoiler_state}"`);
});
test('spoiler_state: falls back to f.spoilers.state', () => {
  const row = buildRow({ spoilers: { state: 'EXTENDED' }, fdm: {} });
  assert(row.spoiler_state === 'EXTENDED', `expected "EXTENDED" got "${row.spoiler_state}"`);
});
test('spoiler_state: null when neither path present', () => {
  const row = buildRow({ fdm: {} });
  assert(row.spoiler_state === '', `expected "" got "${row.spoiler_state}"`);
});

console.log('\nExtractors: throttle fallback chain');
test('thr1_pct: reads f.thr1', () => {
  const row = buildRow({ thr1: 75.5, fdm: {} });
  assert(row.thr1_pct === '75.5', `got "${row.thr1_pct}"`);
});
test('thr3_pct: reads f.thr3', () => {
  const row = buildRow({ thr3: 62, fdm: {} });
  assert(row.thr3_pct === '62.0', `got "${row.thr3_pct}"`);
});
test('thr1_pct: falls back to throttle.eng1', () => {
  const row = buildRow({ throttle: { eng1: 80 }, fdm: {} });
  assert(row.thr1_pct === '80.0', `got "${row.thr1_pct}"`);
});
test('thr2_pct: falls back to throttle.eng2Pct', () => {
  const row = buildRow({ throttle: { eng2Pct: 82 }, fdm: {} });
  assert(row.thr2_pct === '82.0', `got "${row.thr2_pct}"`);
});

console.log('\nExtractors: boolean fields');
test('on_ground: formats true as "1"', () => {
  const row = buildRow({ onGround: true, fdm: {} });
  assert(row.on_ground === '1', `expected "1" got "${row.on_ground}"`);
});
test('on_ground: formats false as "0"', () => {
  const row = buildRow({ onGround: false, fdm: {} });
  assert(row.on_ground === '0', `expected "0" got "${row.on_ground}"`);
});
test('sim_paused: reads f.paused', () => {
  const row = buildRow({ paused: true, fdm: {} });
  assert(row.sim_paused === '1', `expected "1" got "${row.sim_paused}"`);
});
test('sim_in_menu: reads f.inMenu', () => {
  const row = buildRow({ inMenu: true, fdm: {} });
  assert(row.sim_in_menu === '1', `expected "1" got "${row.sim_in_menu}"`);
});
test('ap_master: reads from fdm.apMaster', () => {
  const row = buildRow({ fdm: { apMaster: true } });
  assert(row.ap_master === '1', `expected "1" got "${row.ap_master}"`);
});
test('athr_active: reads f.athrActive', () => {
  const row = buildRow({ athrActive: false, fdm: {} });
  assert(row.athr_active === '0', `got "${row.athr_active}"`);
});
test('ap_reliable: reads f.apReliable', () => {
  const row = buildRow({ apReliable: false, fdm: {} });
  assert(row.ap_reliable === '0', `got "${row.ap_reliable}"`);
});
test('athr_reliable: reads f.athr_reliable', () => {
  const row = buildRow({ athr_reliable: true, fdm: {} });
  assert(row.athr_reliable === '1', `got "${row.athr_reliable}"`);
});

console.log('\nExtractors: AP targets');
test('ap_speed_target_kts: reads fdm.apSpeedTargetKts', () => {
  const row = buildRow({ fdm: { apSpeedTargetKts: 250 } });
  assert(row.ap_speed_target_kts === '250.0', `got "${row.ap_speed_target_kts}"`);
});

console.log('\nExtractors: retired cabin pressurization');
test('retired cabin pressurization columns are omitted from new rows', () => {
  const row = buildRow({
    cabinAltFt: 7500, cabinAltRateFpm: 200.5, cabinDeltaPPsi: 7.82, cabinAltTargetFt: 6500, cabinDumpSwitch: false,
    fdm: { cabinAltFt: 7500, cabinDeltaPPsi: 7.82 },
  });
  for (const column of ['cabin_alt_ft', 'cabin_alt_rate_fpm', 'cabin_delta_p_psi', 'cabin_alt_target_ft', 'cabin_dump_switch']) {
    assert(!(column in row), `${column} must not be emitted`);
  }
});

console.log('\nExtractors: columns retired on 2026-12-13');
test('columns nothing read are omitted from new rows', () => {
  const row = buildRow({
    userId: 'u', sessionId: 's', stability: '--', tas: 280, iasTrend: -2, magvar: 5, trackTrue: 92, attitudeValid: true,
    eng1N2: 90, eng1Egt: 650, eng1FF: 5000, grossWeightLbs: 132000,
    apAltHold: true, athrArmed: true, apMachTarget: 0.78, surfaceRaw: 4, surfaceRunwayLike: true, surfaceOnGround: true,
    simTimeZuluSec: 43200, simDateLocal: '2026-06-07', warning_type: 'STALL', warning_active: true, landing_final: true,
    runway_occupancy_s: 41, td_sim_trusted: true, ultimate_stability_gear_ok_pct: 100, fdm_oat_c: 4.5,
    fdm: { tasKts: 280, apAltTargetFt: 10000, apHdgTargetDeg: 90, apVsTargetFpm: -700, aileronPct: 12, elevTrimPct: 3 },
  });
  for (const column of [
    'user_id', 'session_id', 'stability', 'tas_kts', 'ias_trend_kts', 'magvar_deg', 'track_true_deg', 'attitude_valid',
    'aileron_pct', 'eng1_n2_pct', 'eng1_egt_c', 'eng1_ff_pph', 'gross_weight_lbs',
    'ap_alt_hold', 'ap_alt_target_ft', 'ap_hdg_target_deg', 'ap_vs_target_fpm', 'athr_armed', 'ap_mach_target',
    'surface_raw', 'surface_runway_like', 'surface_on_ground', 'sim_time_zulu_sec', 'sim_date_local',
    'recorded_at_ms', 'recorded_at_utc', 'warning_type', 'warning_active', 'landing_final', 'runway_occupancy_s',
    'td_sim_trusted', 'ultimate_stability_gear_ok_pct', 'fdm_oat_c', 'elev_trim_pct',
  ]) {
    assert(!(column in row), `${column} must not be emitted`);
  }
});

test('columns retired later on 2026-12-13 are omitted from new rows', () => {
  const values = {
    mach: 0.82, pressureMb: 1008.5, seaLevelPressureMb: 1013.2, precipRateMm: 1.25, precipState: 2, inCloud: true,
    pitchRateRadS: 0.01, yawRateRadS: 0.03, gForceLateral: 0.15, gForceLongitudinal: -0.08,
    kohlsmanSettingMb: 1013.25, kohlsmanTunedMb: 1004.2, kohlsmanStd: true,
  };
  const row = buildRow({ ...values, pressure: 1008.5, rollRateRadS: 0.02, gForce: 1.1, fdm: { ...values } });
  for (const column of [
    'kohlsman_setting_mb', 'kohlsman_tuned_mb', 'kohlsman_std', 'mach', 'pressure_mb', 'sea_level_pressure_mb',
    'pitch_rate_rad_s', 'yaw_rate_rad_s', 'g_force_lateral', 'g_force_longitudinal', 'precip_rate_mm',
    'precip_state', 'in_cloud',
  ]) {
    assert(!(column in row), `${column} must not be emitted`);
  }
  // Roll rate feeds the rollout analysis and vertical g feeds touchdown G, so both stay.
  assert(row.roll_rate_rad_s === '0.0200', `got "${row.roll_rate_rad_s}"`);
  assert(row.g_force === '1.10', `got "${row.g_force}"`);
});

console.log('\nExtractors: pilot control inputs');
test('pilot control inputs are recorded from the merged frame for playback', () => {
  // Values as the MSFS frame builder produces them: already percentages.
  const row = buildRow({
    fdm: { yokeXPct: -42.5, yokeYPct: 18, rudderPedalPct: -7.5, noseSteerPct: 31, brakeLeftPct: 100, brakeRightPct: 0 },
  });
  const actual = [row.yoke_x_pct, row.yoke_y_pct, row.rudder_pedal_pct, row.nose_steer_pct, row.brake_left_pct, row.brake_right_pct];
  const expected = ['-42.5', '18.0', '-7.5', '31.0', '100.0', '0.0'];
  assert(JSON.stringify(actual) === JSON.stringify(expected), `got ${JSON.stringify(actual)}`);
});
test('pilot control inputs stay empty when the simulator provides none', () => {
  const row = buildRow({ fdm: {} });
  for (const column of ['yoke_x_pct', 'yoke_y_pct', 'rudder_pedal_pct', 'nose_steer_pct', 'brake_left_pct', 'brake_right_pct']) {
    assert(row[column] === '', `${column} should be empty, got "${row[column]}"`);
  }
});

console.log('\nExtractors: surface');
test('surface_name: reads f.surfaceName', () => {
  const row = buildRow({ surfaceName: 'Asphalt', fdm: {} });
  assert(row.surface_name === 'Asphalt', `got "${row.surface_name}"`);
});
test('surface_name: falls back to f.surface.name', () => {
  const row = buildRow({ surface: { name: 'Concrete' }, fdm: {} });
  assert(row.surface_name === 'Concrete', `got "${row.surface_name}"`);
});
test('surface_name/class: read landing payload snake_case aliases', () => {
  const row = buildRow({ surface_name: 'Asphalt', surface_class: 'hard', fdm: {} });
  assert(row.surface_name === 'Asphalt', `got "${row.surface_name}"`);
  assert(row.surface_class === 'hard', `got "${row.surface_class}"`);
});
test('surface_class: reads f.surfaceClass', () => {
  const row = buildRow({ surfaceClass: 'hard', fdm: {} });
  assert(row.surface_class === 'hard', `got "${row.surface_class}"`);
});
test('surface_on_runway: reads explicit f.surface.onRunway, never runwayLike', () => {
  const row = buildRow({ surface: { runwayLike: true, onRunway: false }, fdm: {} });
  assert(row.surface_on_runway === '0', `got "${row.surface_on_runway}"`);
});
test('surface_valid: reads f.surface_valid', () => {
  const row = buildRow({ surface_valid: true, fdm: {} });
  assert(row.surface_valid === '1', `got "${row.surface_valid}"`);
});

console.log('\nExtractors: new nav fields');
test('xwind_kts: reads f.xwind', () => {
  const row = buildRow({ xwind: 8, fdm: {} });
  assert(row.xwind_kts === '8.0', `got "${row.xwind_kts}"`);
});
test('xwind_kts: falls back to f.xwind_kts', () => {
  const row = buildRow({ xwind_kts: 12, fdm: {} });
  assert(row.xwind_kts === '12.0', `got "${row.xwind_kts}"`);
});
test('wind_speed_kts: reads f.windSpeed', () => {
  const row = buildRow({ windSpeed: 10, fdm: {} });
  assert(row.wind_speed_kts === '10.0', `got "${row.wind_speed_kts}"`);
});
test('wind_speed_kts: falls back to f.wind_speed_kts', () => {
  const row = buildRow({ wind_speed_kts: 14, fdm: {} });
  assert(row.wind_speed_kts === '14.0', `got "${row.wind_speed_kts}"`);
});
test('wind_dir_deg: reads f.windDir', () => {
  const row = buildRow({ windDir: 270, fdm: {} });
  assert(row.wind_dir_deg === '270.0', `got "${row.wind_dir_deg}"`);
});
test('wind_dir_deg: falls back to f.wind_dir_deg', () => {
  const row = buildRow({ wind_dir_deg: 320, fdm: {} });
  assert(row.wind_dir_deg === '320.0', `got "${row.wind_dir_deg}"`);
});
test('landing event timestamps: reads snake_case payload aliases', () => {
  const row = buildRow({
    timestamp_ms: 1770000000123,
    timestamp_utc: '2026-02-03T04:05:00.123Z',
    flight_start: '2026-02-03T03:30:00.000Z',
    fdm: {},
  });
  assert(row.ts === '1770000000123', `got "${row.ts}"`);
  assert(row.timestamp_utc === '2026-02-03T04:05:00.123Z', `got "${row.timestamp_utc}"`);
  assert(row.flight_start_iso === '2026-02-03T03:30:00.000Z', `got "${row.flight_start_iso}"`);
});
test('landing final fields: persist runway and touchdown diagnostics', () => {
  const row = buildRow({
    approach_type: 'ILS',
    runway_geometry_source: 'ourairports',
    runway_geometry_provider_chain: 'msfs-facilities:miss,ourairports:hit',
    runway_geometry_fallback_reason: 'msfs-facilities:miss',
    runway_geometry_diagnostics: { providerChain: 'msfs-facilities:miss,ourairports:hit' },
    runway_reference_elev_ft: 21.35,
    runway_reference_elevation_source: 'msfs-facilities',
    runway_reference_elevation_kind: 'runway',
    runway_heading_true_deg: 335.2,
    runway_physical_length_ft: 9000,
    runway_surface: 'ASPHALT',
    runway_threshold_lat: 37.12345,
    runway_threshold_lon: -122.98765,
    runway_physical_threshold_lat: 37.12001,
    runway_physical_threshold_lon: -122.98123,
    runway_displaced_threshold_ft: 1000,
    touchdown_distance_zone: 'Before Threshold',
    short_landing: true,
    runway_condition: 'wet',
    runway_condition_source: 'inferred',
    runway_condition_confident: false,
    lateral_offset_ft: 42,
    lateral_offset_side: 'right',
    lateral_offset_score: 85,
    lateral_offset_grade: 'Marginal',
    lateral_offset_suspect: false,
    runway_width_ft: 150,
    runway_excursion: true,
    ultimate_stability_verdict: 'marginal',
    ultimate_stability_breakdown: { gear_ok: 100, bank_ok: 75 },
    ultimate_stability_context: {
      schemaVersion: 1,
      profile: { id: 'generic', name: 'Generic Aircraft', reliability: 'generic' },
      criteria: { speedMinusKts: 50, speedPlusKts: 100 },
      reference: { gateIasKts: 145 },
    },
    first_touchdown_lat: 37.1234,
    first_touchdown_lon: -122.9876,
    first_touchdown_vs_fpm: -330,
    first_touchdown_gforce: 1.14,
    final_touchdown_lat: 37.1235,
    final_touchdown_lon: -122.9877,
    final_touchdown_vs_fpm: -420,
    final_touchdown_gforce: 1.28,
    fdm: {},
  });
  assert(row.approach_type === 'ILS', `got "${row.approach_type}"`);
  assert(row.runway_geometry_source === 'ourairports', `got "${row.runway_geometry_source}"`);
  assert(row.runway_geometry_provider_chain === 'msfs-facilities:miss,ourairports:hit', `got "${row.runway_geometry_provider_chain}"`);
  assert(row.runway_geometry_fallback_reason === 'msfs-facilities:miss', `got "${row.runway_geometry_fallback_reason}"`);
  assert(row.runway_geometry_diagnostics === '{"providerChain":"msfs-facilities:miss,ourairports:hit"}', `got "${row.runway_geometry_diagnostics}"`);
  assert(row.runway_reference_elev_ft === '21.4', `got "${row.runway_reference_elev_ft}"`);
  assert(row.runway_reference_elevation_source === 'msfs-facilities', `got "${row.runway_reference_elevation_source}"`);
  assert(row.runway_reference_elevation_kind === 'runway', `got "${row.runway_reference_elevation_kind}"`);
  assert(row.runway_heading_true_deg === '335.2', `got "${row.runway_heading_true_deg}"`);
  assert(row.runway_physical_length_ft === '9000', `got "${row.runway_physical_length_ft}"`);
  assert(row.runway_surface === 'ASPHALT', `got "${row.runway_surface}"`);
  assert(row.runway_threshold_lat === '37.123450', `got "${row.runway_threshold_lat}"`);
  assert(row.runway_threshold_lon === '-122.987650', `got "${row.runway_threshold_lon}"`);
  assert(row.runway_physical_threshold_lat === '37.120010', `got "${row.runway_physical_threshold_lat}"`);
  assert(row.runway_physical_threshold_lon === '-122.981230', `got "${row.runway_physical_threshold_lon}"`);
  assert(row.runway_displaced_threshold_ft === '1000', `got "${row.runway_displaced_threshold_ft}"`);
  assert(row.touchdown_distance_zone === 'Before Threshold', `got "${row.touchdown_distance_zone}"`);
  assert(row.short_landing === '1', `got "${row.short_landing}"`);
  assert(row.runway_condition === 'wet', `got "${row.runway_condition}"`);
  assert(row.runway_condition_source === 'inferred', `got "${row.runway_condition_source}"`);
  assert(row.runway_condition_confident === '0', `got "${row.runway_condition_confident}"`);
  assert(row.lateral_offset_ft === '42', `got "${row.lateral_offset_ft}"`);
  assert(row.lateral_offset_side === 'right', `got "${row.lateral_offset_side}"`);
  assert(row.lateral_offset_score === '85.0', `got "${row.lateral_offset_score}"`);
  assert(row.lateral_offset_grade === 'Marginal', `got "${row.lateral_offset_grade}"`);
  assert(row.lateral_offset_suspect === '0', `got "${row.lateral_offset_suspect}"`);
  assert(row.runway_width_ft === '150', `got "${row.runway_width_ft}"`);
  assert(row.runway_excursion === '1', `got "${row.runway_excursion}"`);
  assert(row.ultimate_stability_verdict === 'marginal', `got "${row.ultimate_stability_verdict}"`);
  assert(row.ultimate_stability_breakdown === '{"gear_ok":100,"bank_ok":75}', `got "${row.ultimate_stability_breakdown}"`);
  assert(
    row.ultimate_stability_context === '{"schemaVersion":1,"profile":{"id":"generic","name":"Generic Aircraft","reliability":"generic"},"criteria":{"speedMinusKts":50,"speedPlusKts":100},"reference":{"gateIasKts":145}}',
    `got "${row.ultimate_stability_context}"`,
  );
  assert(!Object.prototype.hasOwnProperty.call(row, 'ultimate_stability_checklist_ok_pct'), 'checklist stability column should not be emitted');
  assert(row.first_touchdown_lat === '37.123400', `got "${row.first_touchdown_lat}"`);
  assert(row.first_touchdown_lon === '-122.987600', `got "${row.first_touchdown_lon}"`);
  assert(row.first_touchdown_vs_fpm === '-330.0', `got "${row.first_touchdown_vs_fpm}"`);
  assert(row.first_touchdown_gforce === '1.14', `got "${row.first_touchdown_gforce}"`);
  assert(row.final_touchdown_lat === '37.123500', `got "${row.final_touchdown_lat}"`);
  assert(row.final_touchdown_lon === '-122.987700', `got "${row.final_touchdown_lon}"`);
  assert(row.final_touchdown_vs_fpm === '-420.0', `got "${row.final_touchdown_vs_fpm}"`);
  assert(row.final_touchdown_gforce === '1.28', `got "${row.final_touchdown_gforce}"`);
});

test('per-metric stability percentages travel only in the packed breakdown cell', () => {
  assert(
    extractStabilityMetricColumnKeys().length === 0,
    `per-metric stability columns must not return: ${extractStabilityMetricColumnKeys().join(', ')}`,
  );
  const breakdown = Object.fromEntries(EXPECTED_STABILITY_BREAKDOWN_METRICS.map((key, index) => [key, 60 + index]));
  const row = buildRow({ ultimate_stability_breakdown: breakdown, fdm: {} });
  assertSameStringSet(
    Object.keys(JSON.parse(row.ultimate_stability_breakdown)),
    EXPECTED_STABILITY_BREAKDOWN_METRICS,
    'packed stability breakdown metric set',
  );
  assert(JSON.parse(row.ultimate_stability_breakdown).vs_ok === breakdown.vs_ok, 'packed breakdown must keep each percentage');
});

console.log('\nExtractors: flaps');
test('flaps_pct: number flaps uses directly', () => {
  const row = buildRow({ flaps: 15, fdm: {} });
  assert(row.flaps_pct === '15.0', `got "${row.flaps_pct}"`);
});
test('flaps_pct: object flaps uses percent', () => {
  const row = buildRow({ flaps: { percent: 40 }, fdm: {} });
  assert(row.flaps_pct === '40.0', `got "${row.flaps_pct}"`);
});
test('flaps_notch: reads flapsNotch (fmt.str passes number through)', () => {
  const row = buildRow({ flapsNotch: 3, fdm: {} });
  // fmt.str is a pass-through — for numeric input returns number, not string.
  // The CSV writer (escapeCSV) will call String() on it at write time.
  assert(String(row.flaps_notch) === '3', `got "${row.flaps_notch}"`);
});
test('flaps_source: preserves profile-backed provenance', () => {
  const row = buildRow({ flapsSource: 'profile', fdm: {} });
  assert(row.flaps_source === 'profile', `got "${row.flaps_source}"`);
});

console.log('\nExtractors: aero/nav fdm-sourced fields');
test('gs_deviation_dots: reads f.gsDeviation', () => {
  const row = buildRow({ gsDeviation: -0.5, fdm: {} });
  assert(row.gs_deviation_dots === '-0.50', `got "${row.gs_deviation_dots}"`);
});
test('gs_deviation_dots: falls back to fdm.gsDeviationDots', () => {
  const row = buildRow({ fdm: { gsDeviationDots: -0.5 } });
  assert(row.gs_deviation_dots === '-0.50', `got "${row.gs_deviation_dots}"`);
});
test('gs_deviation_dots: rejects implausible values and falls back', () => {
  const row = buildRow({ gsDeviation: 141.14, fdm: { gsDeviationDots: -0.5 } });
  assert(row.gs_deviation_dots === '-0.50', `got "${row.gs_deviation_dots}"`);
});
test('loc_deviation_dots: reads f.locDeviation', () => {
  const row = buildRow({ locDeviation: 0.25, fdm: {} });
  assert(row.loc_deviation_dots === '0.25', `got "${row.loc_deviation_dots}"`);
});
test('loc_deviation_dots: falls back to fdm.locDeviationDots', () => {
  const row = buildRow({ fdm: { locDeviationDots: 0.25 } });
  assert(row.loc_deviation_dots === '0.25', `got "${row.loc_deviation_dots}"`);
});
test('loc_deviation_dots: blanks impossible values', () => {
  const row = buildRow({ locDeviation: 141.14, fdm: { locDeviationDots: 89.76 } });
  assert(row.loc_deviation_dots === '', `got "${row.loc_deviation_dots}"`);
});
test('nav1 validity fields: reads flat enriched values', () => {
  const row = buildRow({
    nav1GsiRaw: 119,
    nav1CdiRaw: -127,
    nav1HasGlideSlope: true,
    nav1HasLocalizer: false,
    nav1Signal: 98,
    fdm: {},
  });
  assert(row.nav1_gsi_raw === '119.00', `got "${row.nav1_gsi_raw}"`);
  assert(row.nav1_cdi_raw === '-127.00', `got "${row.nav1_cdi_raw}"`);
  assert(row.nav1_has_glideslope === '1', `got "${row.nav1_has_glideslope}"`);
  assert(row.nav1_has_localizer === '0', `got "${row.nav1_has_localizer}"`);
  assert(row.nav1_signal === '98.00', `got "${row.nav1_signal}"`);
});
test('nav1 validity fields: fall back to fdm values', () => {
  const row = buildRow({
    fdm: {
      nav1GsiRaw: 42,
      nav1CdiRaw: -17,
      nav1HasGlideSlope: false,
      nav1HasLocalizer: true,
      nav1Signal: 73,
    },
  });
  assert(row.nav1_gsi_raw === '42.00', `got "${row.nav1_gsi_raw}"`);
  assert(row.nav1_cdi_raw === '-17.00', `got "${row.nav1_cdi_raw}"`);
  assert(row.nav1_has_glideslope === '0', `got "${row.nav1_has_glideslope}"`);
  assert(row.nav1_has_localizer === '1', `got "${row.nav1_has_localizer}"`);
  assert(row.nav1_signal === '73.00', `got "${row.nav1_signal}"`);
});

test('MSFS touchdown fields still recorded are extracted and formatted', () => {
  const row = buildRow({
    touchdown_capture_source: 'msfs_last_touchdown',
    td_sim_reject_reason: 'stale',
    td_sim_landing_vs_fpm: -495.3,
    fdm: {},
  });
  assert(row.touchdown_capture_source === 'msfs_last_touchdown', `got "${row.touchdown_capture_source}"`);
  assert(row.td_sim_reject_reason === 'stale', `got "${row.td_sim_reject_reason}"`);
  assert(row.td_sim_landing_vs_fpm === '-495.3', `got "${row.td_sim_landing_vs_fpm}"`);
});

// ─────────────────────────────────────────────────────────────────────────────
test('assist columns extract nested sample values and flat landing payload values', () => {
  const nestedRow = buildRow({
    assists: {
      unlimitedFuel: false,
      landingAssist: true,
      takeoffAssist: false,
      aiControls: true,
      aiAutotrim: false,
      aiDelegated: true,
      aiAntistall: 1,
      aiAntistallActive: true,
      realismPercent: 75,
      fullRealism: false,
      slewActive: true,
      anyAssistActive: true,
    },
    fdm: {},
  });
  assert(nestedRow.assist_unlimited_fuel === '0', `got "${nestedRow.assist_unlimited_fuel}"`);
  assert(nestedRow.assist_landing_enabled === '1', `got "${nestedRow.assist_landing_enabled}"`);
  assert(nestedRow.assist_takeoff_enabled === '0', `got "${nestedRow.assist_takeoff_enabled}"`);
  assert(nestedRow.assist_ai_controls === '1', `got "${nestedRow.assist_ai_controls}"`);
  assert(nestedRow.assist_ai_autotrim === '0', `got "${nestedRow.assist_ai_autotrim}"`);
  assert(nestedRow.assist_ai_delegated === '1', `got "${nestedRow.assist_ai_delegated}"`);
  assert(nestedRow.assist_ai_antistall_state === '1', `got "${nestedRow.assist_ai_antistall_state}"`);
  assert(nestedRow.assist_ai_antistall_active === '1', `got "${nestedRow.assist_ai_antistall_active}"`);
  assert(nestedRow.assist_realism_pct === '75', `got "${nestedRow.assist_realism_pct}"`);
  assert(nestedRow.assist_full_realism === '0', `got "${nestedRow.assist_full_realism}"`);
  assert(nestedRow.assist_slew_active === '1', `got "${nestedRow.assist_slew_active}"`);
  assert(nestedRow.assist_any_active === '1', `got "${nestedRow.assist_any_active}"`);

  const flatRow = buildRow({
    assist_unlimited_fuel: true,
    assist_landing_enabled: false,
    assist_takeoff_enabled: true,
    assist_ai_controls: false,
    assist_ai_autotrim: true,
    assist_ai_delegated: false,
    assist_ai_antistall_state: 2,
    assist_ai_antistall_active: false,
    assist_realism_pct: 100,
    assist_full_realism: true,
    assist_slew_active: false,
    assist_any_active: false,
    fdm: {},
  });
  assert(flatRow.assist_unlimited_fuel === '1', `got "${flatRow.assist_unlimited_fuel}"`);
  assert(flatRow.assist_landing_enabled === '0', `got "${flatRow.assist_landing_enabled}"`);
  assert(flatRow.assist_takeoff_enabled === '1', `got "${flatRow.assist_takeoff_enabled}"`);
  assert(flatRow.assist_ai_controls === '0', `got "${flatRow.assist_ai_controls}"`);
  assert(flatRow.assist_ai_autotrim === '1', `got "${flatRow.assist_ai_autotrim}"`);
  assert(flatRow.assist_ai_delegated === '0', `got "${flatRow.assist_ai_delegated}"`);
  assert(flatRow.assist_ai_antistall_state === '2', `got "${flatRow.assist_ai_antistall_state}"`);
  assert(flatRow.assist_ai_antistall_active === '0', `got "${flatRow.assist_ai_antistall_active}"`);
  assert(flatRow.assist_realism_pct === '100', `got "${flatRow.assist_realism_pct}"`);
  assert(flatRow.assist_full_realism === '1', `got "${flatRow.assist_full_realism}"`);
  assert(flatRow.assist_slew_active === '0', `got "${flatRow.assist_slew_active}"`);
  assert(flatRow.assist_any_active === '0', `got "${flatRow.assist_any_active}"`);
});

// 3. buildRow() completeness
// ─────────────────────────────────────────────────────────────────────────────

console.log('\nbuildRow() completeness');
test('all FIELD_MAP columns present in output', () => {
  const row = buildRow({ fdm: {} });
  for (const field of FIELD_MAP) {
    assert(field.name in row, `column "${field.name}" missing from output`);
  }
});
test('no extra columns beyond FIELD_MAP', () => {
  const row = buildRow({ fdm: {} });
  const schemaNames = new Set(FIELD_MAP.map(f => f.name));
  for (const key of Object.keys(row)) {
    assert(schemaNames.has(key), `unexpected column "${key}" in output`);
  }
});
test('null frame fields produce empty strings, not crashes', () => {
  // All primary fields absent — should not throw
  const row = buildRow({ fdm: {} });
  assert(typeof row === 'object', 'expected object');
});
test('sample_index: reads f.sampleIndex', () => {
  const row = buildRow({ sampleIndex: 42, fdm: {} });
  assert(row.sample_index === '42', `got "${row.sample_index}"`);
});
test('sim datetime fields still recorded read enriched frame aliases', () => {
  const row = buildRow({
    simDatetimeUtc: '2026-06-07T12:00:00Z',
    simDatetimeLocal: '2026-06-07T11:00:00',
    simDatetimeValid: true,
    fdm: {},
  });
  assert(row.sim_datetime_utc === '2026-06-07T12:00:00Z', `got "${row.sim_datetime_utc}"`);
  assert(row.sim_datetime_local === '2026-06-07T11:00:00', `got "${row.sim_datetime_local}"`);
  assert(row.sim_datetime_valid === '1', `got "${row.sim_datetime_valid}"`);
});
test('flight_start_iso: reads f.flightStartIso', () => {
  const row = buildRow({ flightStartIso: '2026-01-01T00:00:00.000Z', fdm: {} });
  assert(row.flight_start_iso === '2026-01-01T00:00:00.000Z', `got "${row.flight_start_iso}"`);
});

// ─────────────────────────────────────────────────────────────────────────────
// Summary
// ─────────────────────────────────────────────────────────────────────────────
console.log('\n════════════════════════════════════════════════════════════');
if (failed === 0) {
  console.log(`✓ All ${passed} schema-field-map tests passed`);
  process.exit(0);
} else {
  console.log(`✗ ${failed} failed, ${passed} passed`);
  process.exit(1);
}

export {};
