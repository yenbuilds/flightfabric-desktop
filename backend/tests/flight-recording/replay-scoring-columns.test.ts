import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';

// Recording columns that rescoring depends on.
//
// The live approach score is calculated from in-memory samples and saved in
// the LANDING row. Replay reads that saved result, and rebuilds the score from
// SAMPLE rows when a flight is rescored or an older recording has no saved
// result. Dropping one of those columns from the recording therefore breaks
// nothing live and no other test notices; only later rescoring degrades.
// This test watches which columns the replay actually reads and requires each
// one to still be written by the recorder.

type Row = Record<string, unknown>;
type TimelineEvent = Row & { type?: string };
type TimelineResult = { success: boolean; error?: string; timeline?: { events: TimelineEvent[] } };

const { getV1Columns } = require('../../flight-recording/csv/schema-field-map') as {
  getV1Columns: () => string[];
};
const { buildCanonicalStabilityFrameFromCsvRow } = require('../../analysis/flight-analysis') as {
  buildCanonicalStabilityFrameFromCsvRow: (row: Row, dtMs: number | null) => Row;
};
const runwayDatabase = require('../../landing/runway-database');
const geometry = require('../../landing/airport-geometry-service') as {
  resetAirportGeometryProviders: () => void;
};
const { _generateTimelineFromRows: generateTimelineFromRows } = require('../../events/timeline-generator') as {
  _generateTimelineFromRows: (csvPath: string, rows: Row[], options?: Row) => TimelineResult;
};

// The 16 approach-stability metrics. New recordings carry them only in the
// packed ultimate_stability_breakdown cell; recordings made before 2026-12-13
// also have one ultimate_stability_<metric>_ok_pct column each.
const STABILITY_METRICS = Object.freeze([
  'gear', 'flaps', 'spoilers', 'config', 'speed', 'speed_trend', 'vs', 'glidepath', 'glidepath_below',
  'glidepath_above', 'thrust', 'thrust_not_idle', 'thrust_stable', 'pitch', 'bank', 'lateral_offset',
]);

// Names the replay reads that are deliberately not recording columns, with the
// reason. Each entry must still be read, so stale entries fail too.
const NOT_RECORDING_COLUMNS: Readonly<Record<string, string>> = Object.freeze({
  flaps_percent: 'Overspeed event payload name; the recorder writes flaps_pct.',
  fuel_total: 'Alternate name accepted by the fuel helpers; the recorder writes fuel_total_gal.',
  fuel_weight_lbs: 'Alternate name accepted by the fuel helpers; the recorder writes fuel_total_weight_lbs.',
  timestamp_ms: 'Landing and event payload time; the recorder writes it as ts.',
  // Retired from new recordings on 2026-12-13 (docs/CSV-DATA-CONTRACT.md). The
  // replay keeps reading them so older recordings lose nothing.
  sim_date_local: 'Older recordings only; the recorder writes the whole value as sim_datetime_local.',
  sim_time_local_hms: 'Older recordings only; the recorder writes the whole value as sim_datetime_local.',
  sim_date_utc: 'Older recordings only; the recorder writes the whole value as sim_datetime_utc.',
  sim_time_zulu_hms: 'Older recordings only; the recorder writes the whole value as sim_datetime_utc.',
  track_true_deg: 'Not recorded; holding detection uses hdg_true_deg when it is empty.',
  ...Object.fromEntries(STABILITY_METRICS.map(metric => [
    `ultimate_stability_${metric}_ok_pct`,
    'Older recordings only; the recorder writes every metric in ultimate_stability_breakdown.',
  ])),
});

// Recording columns are snake_case. Other property names (JavaScript protocol
// lookups, camelCase fallbacks shared with in-memory frames) cannot refer to a
// column.
const COLUMN_NAME = /^[a-z][a-z0-9_]*$/;
const NOT_COLUMN_NAMES = new Set(['then', 'constructor', 'length']);

// Records which columns code reads from a row. A whole-row copy ({ ...row })
// enumerates the keys and looks up each descriptor right before reading it;
// those reads are copies, not uses of a column.
function watchColumns(row: Row, reads: Set<string>): Row {
  let enumerated = new Set<PropertyKey>();
  let copiedKey: PropertyKey | null = null;
  const note = (key: PropertyKey) => {
    if (typeof key === 'string' && COLUMN_NAME.test(key) && !NOT_COLUMN_NAMES.has(key)) reads.add(key);
  };
  return new Proxy(row, {
    get(target, key, receiver) {
      if (key === copiedKey) copiedKey = null;
      else {
        copiedKey = null;
        note(key);
      }
      return Reflect.get(target, key, receiver);
    },
    has(target, key) {
      note(key);
      return Reflect.has(target, key);
    },
    ownKeys(target) {
      const keys = Reflect.ownKeys(target);
      enumerated = new Set(keys);
      return keys;
    },
    getOwnPropertyDescriptor(target, key) {
      if (enumerated.delete(key)) copiedKey = key;
      else note(key);
      return Reflect.getOwnPropertyDescriptor(target, key);
    },
  });
}

// --- A realistic ILS approach and landing --------------------------------
// Boeing 737-800, flaps 30, hand-flown at Vapp 145 kt in calm air onto a
// 9,000 ft runway at 700 ft elevation. A 3 degree glidepath at 147 kt ground
// speed descends at about 780 fpm; from 1,500 ft the aircraft is 4.7 nm out
// and reaches the 30 ft flare height after 113 s. Touchdown is about 1,500 ft
// past the threshold at -185 fpm and 1.27 g, followed by a 3.5 kt/s rollout.
// Engines 3 and 4 read 0, as MSFS reports for slots a twin does not have.

const FLIGHT_ID = 'replay-columns';
const START_MS = Date.UTC(2026, 10, 6, 7, 0, 0);
const FIELD_ELEVATION_FT = 700;
const THRESHOLD = { lat: 37, lon: -122 };
const FT_PER_DEG_LAT = 364_000;
const KT_TO_FT_PER_S = 6076.12 / 3600;
const GLIDEPATH_TAN = Math.tan(3 * Math.PI / 180);
const AIM_POINT_PAST_THRESHOLD_FT = 1000;
const APPROACH_START_HEIGHT_FT = 1500;
const TOUCHDOWN_SECOND = 118;
const ROLLOUT_END_SECOND = 145;

const RUNWAY = Object.freeze({
  icao: 'TST1', airportName: 'Test Field', runway: '36', runwayId: '36',
  heading: 360, headingTrueDeg: 0, heading_true_deg: 0,
  threshold: THRESHOLD, physicalThreshold: THRESHOLD,
  lengthFt: 9000, physicalLengthFt: 9000, widthFt: 150, displacedThresholdFt: 0,
  elevation_ft: FIELD_ELEVATION_FT, elevationReference: 'runway', surface: 'ASPHALT', source: 'ourairports',
});

type FlightState = {
  heightFt: number; iasKts: number; gsKts: number; vsFpm: number; pitchDeg: number;
  thrPct: number; n1Pct: number; gForce: number; onGround: boolean; phase: string;
  spoilerState: string; spoilerPct: number;
};

// Flare from 30 ft: thrust to idle at about 20 ft, speed decays 7 kt.
const FLARE: readonly Omit<FlightState, 'onGround' | 'phase' | 'spoilerState' | 'spoilerPct' | 'gForce'>[] = [
  { heightFt: 30, iasKts: 145, gsKts: 147, vsFpm: -780, pitchDeg: 1.8, thrPct: 38, n1Pct: 57 },
  { heightFt: 21, iasKts: 144, gsKts: 146, vsFpm: -620, pitchDeg: 2.4, thrPct: 13, n1Pct: 50 },
  { heightFt: 14, iasKts: 142, gsKts: 144, vsFpm: -480, pitchDeg: 2.9, thrPct: 13, n1Pct: 42 },
  { heightFt: 8, iasKts: 140, gsKts: 142, vsFpm: -340, pitchDeg: 3.3, thrPct: 13, n1Pct: 36 },
  { heightFt: 3, iasKts: 138, gsKts: 140, vsFpm: -220, pitchDeg: 3.5, thrPct: 13, n1Pct: 32 },
];

function flightStateAt(second: number): FlightState {
  const airborne = { onGround: false, phase: 'APPROACH', spoilerState: 'ARMED', spoilerPct: 0, gForce: 1.0 };
  const flareStart = TOUCHDOWN_SECOND - FLARE.length;
  if (second < flareStart) {
    return {
      ...airborne,
      heightFt: APPROACH_START_HEIGHT_FT - 147 * KT_TO_FT_PER_S * GLIDEPATH_TAN * second,
      iasKts: 145, gsKts: 147, vsFpm: -780, pitchDeg: 1.5, thrPct: 38, n1Pct: 57,
    };
  }
  if (second < TOUCHDOWN_SECOND) return { ...airborne, ...FLARE[second - flareStart] };
  const rolloutSeconds = second - TOUCHDOWN_SECOND;
  return {
    heightFt: 0,
    iasKts: 135 - 3.5 * rolloutSeconds,
    gsKts: 137 - 3.5 * rolloutSeconds,
    vsFpm: rolloutSeconds === 0 ? -185 : 0,
    pitchDeg: rolloutSeconds < 3 ? 3.6 - 1.2 * rolloutSeconds : 0,
    thrPct: 13, n1Pct: Math.max(22, 30 - rolloutSeconds),
    gForce: rolloutSeconds === 0 ? 1.27 : 1.0,
    onGround: true, phase: 'LANDING',
    spoilerState: 'EXTENDED', spoilerPct: 100,
  };
}

// Rows as the replay receives them after CSV parsing: numbers, 1/0 flags and
// null for empty cells.
function rowTiming(second: number, recordType: string): Row {
  const ts = START_MS + second * 1000;
  return {
    flight_id: FLIGHT_ID, record_type: recordType, ts,
    timestamp_utc: new Date(ts).toISOString(), flight_elapsed_ms: second * 1000,
  };
}

function buildFlightRows(): Row[] {
  const rows: Row[] = [{
    ...rowTiming(0, 'RECORDING_MANIFEST'),
    aircraft: 'Boeing 737-800', aircraft_profile_id: 'pmdg-737', data_source: 'rust-simvars',
  }];
  const startAlongFt = AIM_POINT_PAST_THRESHOLD_FT - APPROACH_START_HEIGHT_FT / GLIDEPATH_TAN;
  let alongFt = startAlongFt;
  let touchdownRow: Row | null = null;
  for (let second = 0; second <= ROLLOUT_END_SECOND; second++) {
    const state = flightStateAt(second);
    if (second > 0) alongFt += flightStateAt(second - 1).gsKts * KT_TO_FT_PER_S;
    const heightFt = Math.round(state.heightFt * 10) / 10;
    const row: Row = {
      ...rowTiming(second, 'SAMPLE'),
      phase: state.phase,
      lat_deg: THRESHOLD.lat + alongFt / FT_PER_DEG_LAT, lon_deg: THRESHOLD.lon,
      ra_ft: heightFt, alt_msl_ft: FIELD_ELEVATION_FT + heightFt, alt_indicated_ft: FIELD_ELEVATION_FT + heightFt,
      on_ground: state.onGround ? 1 : 0, sim_paused: 0, sim_in_menu: 0,
      ias_kts: state.iasKts, gs_kts: state.gsKts, vs_fpm: state.vsFpm, g_force: state.gForce,
      hdg_true_deg: 0, pitch_deg: state.pitchDeg, bank_deg: 0,
      gear_down_locked: 1, flaps_pct: 87.5, flaps_notch: 30,
      spoiler_pct: state.spoilerPct, spoiler_state: state.spoilerState,
      thr1_pct: state.thrPct, thr2_pct: state.thrPct, thr3_pct: 0, thr4_pct: 0,
      eng1_n1_pct: state.n1Pct, eng2_n1_pct: state.n1Pct, eng3_n1_pct: 0, eng4_n1_pct: 0,
      ap_reliable: 1, athr_reliable: 1, athr_active: 0,
      nav1_has_glideslope: 1, nav1_has_localizer: 1, nav1_signal: 256,
      gs_deviation_dots: state.onGround ? null : 0, loc_deviation_dots: 0,
    };
    rows.push(row);
    if (second === TOUCHDOWN_SECOND) touchdownRow = row;
  }
  assert.ok(touchdownRow, 'flight has a touchdown sample');
  const touchdownDistanceFt = Math.round(((touchdownRow.lat_deg as number) - THRESHOLD.lat) * FT_PER_DEG_LAT);
  // The live recorder's LANDING row: touchdown facts, recorded runway geometry
  // and the saved approach score.
  rows.push({
    ...touchdownRow,
    ...rowTiming(TOUCHDOWN_SECOND, 'LANDING'),
    phase: 'LANDING',
    icao: RUNWAY.icao, runway: RUNWAY.runway,
    touchdown_distance_ft: touchdownDistanceFt, runway_geometry_source: 'ourairports',
    runway_heading_true_deg: 0, runway_length_ft: RUNWAY.lengthFt, runway_physical_length_ft: RUNWAY.lengthFt,
    runway_width_ft: RUNWAY.widthFt, runway_surface: RUNWAY.surface,
    runway_threshold_lat: THRESHOLD.lat, runway_threshold_lon: THRESHOLD.lon,
    runway_physical_threshold_lat: THRESHOLD.lat, runway_physical_threshold_lon: THRESHOLD.lon,
    runway_displaced_threshold_ft: 0,
    lateral_offset_ft: 0, lateral_offset_side: 'center',
    bounce_count: 0,
    first_touchdown_lat: touchdownRow.lat_deg, first_touchdown_lon: touchdownRow.lon_deg,
    first_touchdown_vs_fpm: -185, first_touchdown_gforce: 1.27,
    ultimate_stability_score: 92, ultimate_stability_verdict: 'stable', ultimate_stability_samples: 113,
    ultimate_stability_gate_stable: 1, ultimate_stability_gate_failures: null,
    ultimate_stability_breakdown: JSON.stringify(
      Object.fromEntries(STABILITY_METRICS.map(metric => [`${metric}_ok`, 100])),
    ),
  });
  return rows;
}

function columnsReadByStabilityBuilder(): Set<string> {
  const reads = new Set<string>();
  // Every column empty reaches the fallbacks; every column present reaches
  // branches that need another value first. Together they cover every read.
  buildCanonicalStabilityFrameFromCsvRow(watchColumns({}, reads), 1000);
  const allPresent = new Proxy({}, { get: (_target, key) => (typeof key === 'string' ? 1 : undefined) });
  buildCanonicalStabilityFrameFromCsvRow(watchColumns(allPresent, reads), 1000);
  return reads;
}

function columnsReadByReplay(t: TestContext) {
  t.mock.method(runwayDatabase, 'findRunwayByPosition', () => ({ ...RUNWAY }));
  const reads = new Set<string>();
  const landings: Record<string, TimelineEvent[]> = {};
  for (const scoringMode of ['recorded', 'current-preview']) {
    geometry.resetAirportGeometryProviders();
    const rows = buildFlightRows().map(row => watchColumns(row, reads));
    const result = generateTimelineFromRows(`${FLIGHT_ID}.csv`, rows, { scoringMode });
    assert.equal(result.success, true, `${scoringMode} replay failed: ${result.error}`);
    landings[scoringMode] = (result.timeline?.events || []).filter(event => event.type === 'landing');
  }
  geometry.resetAirportGeometryProviders();
  return { reads, landings };
}

function notWrittenByRecorder(reads: Iterable<string>): string[] {
  const recorded = new Set(getV1Columns());
  return [...reads]
    .filter(column => !recorded.has(column) && !Object.hasOwn(NOT_RECORDING_COLUMNS, column))
    .sort();
}

const REMEDY = 'Keep them in backend/flight-recording/csv/schema-field-map.ts, or change the replay and list each '
  + 'name in NOT_RECORDING_COLUMNS with the reason.';

test('every column the stability input builder reads is still recorded', () => {
  const reads = columnsReadByStabilityBuilder();
  for (const column of ['eng1_n1_pct', 'eng4_n1_pct', 'ias_kts', 'ap_speed_target_kts', 'ts']) {
    assert.ok(reads.has(column), `column discovery missed ${column}`);
  }
  const missing = notWrittenByRecorder(reads);
  assert.deepEqual(missing, [], `Rescoring reads columns the recording no longer writes: ${missing.join(', ')}. ${REMEDY}`);
});

test('every column the replay reads for an approach and landing is still recorded', (t) => {
  const { reads, landings } = columnsReadByReplay(t);
  for (const [mode, events] of Object.entries(landings)) {
    assert.equal(events.length, 1, `${mode} replay found one landing`);
  }
  // The saved score and the rebuilt-from-samples score were both read.
  for (const column of ['ultimate_stability_score', 'ultimate_stability_breakdown', 'eng1_n1_pct', 'ra_ft']) {
    assert.ok(reads.has(column), `replay never read ${column}`);
  }
  const missing = notWrittenByRecorder(reads);
  assert.deepEqual(missing, [], `Rescoring reads columns the recording no longer writes: ${missing.join(', ')}. ${REMEDY}`);
  t.diagnostic(`replay of one approach and landing reads ${reads.size} recording columns`);
});

test('listed exceptions are read and are not recording columns', (t) => {
  const reads = new Set([...columnsReadByStabilityBuilder(), ...columnsReadByReplay(t).reads]);
  const recorded = new Set(getV1Columns());
  for (const column of Object.keys(NOT_RECORDING_COLUMNS)) {
    assert.ok(reads.has(column), `${column} is no longer read; remove it from NOT_RECORDING_COLUMNS`);
    assert.ok(!recorded.has(column), `${column} is a recording column; remove it from NOT_RECORDING_COLUMNS`);
  }
});
