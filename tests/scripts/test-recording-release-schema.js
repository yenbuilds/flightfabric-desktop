'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { getRepoScratchPath } = require('./repo-scratch');
const { resolveBackendRuntimeFile: runtime } = require('./backend-runtime-paths');
const baseline = require('../fixtures/csv-header-v0.10.0.json');
const { TAKEOFF_SCORING_ENABLED } = require('../../shared/app-settings-shared');
const takeoffColumns = [
  'takeoff_liftoff_timestamp_ms', 'takeoff_roll_distance_ft', 'takeoff_roll_duration_s', 'takeoff_roll_start_source',
  'takeoff_liftoff_distance_ft', 'takeoff_runway_remaining_ft', 'takeoff_runway_used_pct', 'takeoff_runway_use_score',
  'takeoff_runway_use_grade', 'takeoff_runway_use_zone', 'takeoff_screen_height_ft', 'takeoff_screen_height_distance_ft',
  'takeoff_screen_height_remaining_ft', 'takeoff_screen_height_elapsed_s', 'takeoff_rotation_rate_deg_s',
  'takeoff_max_pitch_deg', 'takeoff_max_lateral_offset_ft', 'takeoff_hop_count', 'takeoff_assessment',
  'takeoff_analysis', 'takeoff_final',
];
// Keep the published fixture intact. Only the explicitly retired columns are
// removed; every other column retains its original order and meaning.
const retiredCabinColumns = ['cabin_alt_ft', 'cabin_alt_rate_fpm', 'cabin_delta_p_psi', 'cabin_alt_target_ft', 'cabin_dump_switch'];
// Retired on 2026-12-13 because nothing in the app read them; see
// docs/CSV-DATA-CONTRACT.md#unused-column-retirement-2026-12-13.
const retiredUnusedColumns = [
  'user_id', 'session_id', 'recorded_at_ms', 'recorded_at_utc', 'stability', 'attitude_valid', 'tas_kts',
  'ias_trend_kts', 'magvar_deg', 'track_true_deg', 'td_sim_source', 'td_sim_trusted', 'td_sim_fresh',
  'td_sim_position_delta_ft', 'td_sim_lat_deg', 'td_sim_lon_deg', 'td_sim_hdg_true_deg',
  'td_sim_hdg_mag_deg', 'td_sim_pitch_deg', 'td_sim_bank_deg', 'td_sim_normal_velocity_fps',
  'td_sim_normal_velocity_fpm', 'aoa_deg', 'sideslip_deg', 'spoiler_source', 'spoiler_available',
  'brake_pct', 'aileron_pct', 'elevator_pct', 'rudder_pct', 'elev_trim_pct', 'eng1_n2_pct', 'eng2_n2_pct',
  'eng3_n2_pct', 'eng4_n2_pct', 'eng1_egt_c', 'eng2_egt_c', 'eng3_egt_c', 'eng4_egt_c', 'eng1_ff_pph',
  'eng2_ff_pph', 'eng3_ff_pph', 'eng4_ff_pph', 'gross_weight_lbs', 'cg_pct', 'ap_alt_hold', 'ap_hdg_hold',
  'ap_nav_hold', 'ap_appr_hold', 'ap_vs_hold', 'ap_fd_active', 'ap_flc_hold', 'ap_speed_hold',
  'ap_alt_target_ft', 'ap_hdg_target_deg', 'ap_vs_target_fpm', 'ap_mach_target', 'ap_reliability_reason',
  'athr_armed', 'tat_c', 'visibility_m', 'surface_condition', 'density_alt_ft', 'surface_raw',
  'surface_runway_like', 'surface_on_ground', 'sim_time_zulu_sec', 'sim_time_local_sec', 'sim_time_zulu_hms',
  'sim_time_local_hms', 'sim_date_utc', 'sim_date_local', 'sim_datetime_source', 'sim_timezone_offset_sec',
  'sim_absolute_time_sec', 'sim_time_of_day', 'sim_local_year', 'sim_local_month', 'sim_local_day',
  'sim_local_day_of_year', 'sim_local_day_of_week', 'sim_zulu_sunrise_sec', 'sim_zulu_sunset_sec',
  'signal_reliability', 'fdm_surface_condition', 'fdm_precip_state', 'fdm_precip_rate_mm', 'fdm_oat_c',
  'runway_occupancy_s', 'landing_final', 'ultimate_stability_gear_ok_pct', 'ultimate_stability_flaps_ok_pct',
  'ultimate_stability_spoilers_ok_pct', 'ultimate_stability_config_ok_pct',
  'ultimate_stability_speed_ok_pct', 'ultimate_stability_speed_trend_ok_pct', 'ultimate_stability_vs_ok_pct',
  'ultimate_stability_glidepath_ok_pct', 'ultimate_stability_glidepath_below_ok_pct',
  'ultimate_stability_glidepath_above_ok_pct', 'ultimate_stability_thrust_ok_pct',
  'ultimate_stability_thrust_not_idle_ok_pct', 'ultimate_stability_thrust_stable_ok_pct',
  'ultimate_stability_pitch_ok_pct', 'ultimate_stability_bank_ok_pct',
  'ultimate_stability_lateral_offset_ok_pct', 'warning_type', 'warning_active',
];
// Retired later on 2026-12-13 for the same reason; see the same section.
const retiredLaterColumns = [
  'kohlsman_setting_mb', 'kohlsman_tuned_mb', 'kohlsman_std', 'mach', 'pressure_mb', 'sea_level_pressure_mb',
  'pitch_rate_rad_s', 'yaw_rate_rad_s', 'g_force_lateral', 'g_force_longitudinal', 'precip_rate_mm',
  'precip_state', 'in_cloud',
];
// The sample rate and its reason: only a developer script read them.
const retiredSamplingColumns = ['sample_rate_hz', 'escalation_reason'];
const retiredColumns = baseline.columns.filter(name => name.startsWith('convective_')
  || name === 'risk_level' || name === 'confidence_level' || retiredCabinColumns.includes(name)
  || retiredUnusedColumns.includes(name) || retiredLaterColumns.includes(name)
  || retiredSamplingColumns.includes(name));
const expectedColumns = [...baseline.columns.filter(name => !retiredColumns.includes(name)), ...takeoffColumns];

const scratch = getRepoScratchPath('recording-release-schema');
fs.mkdirSync(scratch, { recursive: true });
const outputDir = fs.mkdtempSync(path.join(scratch, 'recording-'));
// Isolate configuration/logbook paths before loading the writer. Recording output
// is also explicit so this check never opens the user's Flight Logs directory.
process.env.APPDATA = path.join(outputDir, 'app-data');
const writer = require(runtime('flight-recording', 'csv', 'flight-csv-writer.js'));
const { parseCsvLine, splitCsvLines } = require(runtime('utils', 'csv.js'));

for (const [label, Writer] of [['inline', writer.FlightCSVWriter], ['worker', writer.WorkerFlightCSVWriter]]) {
  test(`${label} recording removes only the retired columns and preserves other fields`, async () => {
    assert.equal(TAKEOFF_SCORING_ENABLED, true);
    assert.equal(baseline.columns.length, 331);
    // 114 retired; the six pilot-input columns came back on 14 December 2026.
    assert.equal(new Set(retiredUnusedColumns).size, 108);
    assert.deepEqual(retiredUnusedColumns.filter(name => !baseline.columns.includes(name)), []);
    assert.equal(new Set(retiredLaterColumns).size, 13);
    assert.deepEqual(retiredLaterColumns.filter(name => !baseline.columns.includes(name)), []);
    assert.deepEqual(retiredSamplingColumns.filter(name => !baseline.columns.includes(name)), []);
    assert.equal(retiredColumns.length, 156);
    assert.equal(expectedColumns.length, 196);
    assert.deepEqual(writer.getV1Columns(), expectedColumns);
    const recording = new Writer({ flightId: `release-schema-${label}`, outputDir: path.join(outputDir, label), syncIntervalMs: 60000 });
    try {
      assert.equal(recording.start(), true);
      assert.equal(recording.writeSample({ ias: 140, wow: false, takeoff_final: true, takeoff_runway_use_score: 100 }), true);
      assert.equal(recording.writeEvent('LANDING', { vs_fpm: -180, grade: 'GOOD', takeoff_roll_distance_ft: 2500 }), true);
      assert.equal(recording.writeEvent('TAKEOFF', { takeoff_final: true, takeoff_runway_use_score: 95, takeoff_assessment: 'caution',
        takeoff_analysis: { flags: [{ code: 'climb_incomplete', label: 'Climb-out incomplete', severity: 'caution' }] } }), true);
    } finally {
      const stats = await recording.close();
      const lines = splitCsvLines(fs.readFileSync(stats.filePath, 'utf8'), { trimAndDropEmpty: true });
      const header = parseCsvLine(lines[0]);
      assert.deepEqual(header, expectedColumns, 'on-disk columns retain the published fields except the retired columns');
      const rows = lines.slice(1).map(line => parseCsvLine(line));
      assert.ok(rows.length >= 3, 'manifest, sample and landing rows were written');
      for (const row of rows) assert.equal(row.length, expectedColumns.length, 'every record matches the release header');
      const recordTypes = rows.map(row => row[header.indexOf('record_type')]);
      assert.ok(recordTypes.includes('SAMPLE'));
      assert.ok(recordTypes.includes('LANDING'));
      assert.ok(recordTypes.includes('TAKEOFF'));
      const takeoff = rows.find(row => row[header.indexOf('record_type')] === 'TAKEOFF');
      assert.equal(takeoff[header.indexOf('takeoff_runway_use_score')], '95');
      assert.equal(JSON.parse(takeoff[header.indexOf('takeoff_analysis')]).flags[0].code, 'climb_incomplete');
      const landing = rows.find(row => row[header.indexOf('record_type')] === 'LANDING');
      assert.equal(landing[header.indexOf('vs_fpm')], '-180.0');
    }
  });
}
