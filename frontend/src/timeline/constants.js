import '../../../shared/violation-rules.js';

export const { VIOLATION_RULE } = globalThis.FlightFabricViolationRules;

export const INSPECTOR_FILTER_OPTIONS = Object.freeze([
  { key: 'configuration_event', label: 'Configuration changes', detail: 'Flaps, gear and spoilers' },
  { key: 'automation_event', label: 'Automation', detail: 'Autopilot and autothrottle changes' },
  { key: 'flight_guidance_event', label: 'Flight guidance', detail: 'Selected targets and guidance modes' },
]);

export const TYPE_LABELS = Object.freeze({
  crash: 'Crash',
  phase_start: 'Phase',
  phase_end: 'Phase End',
  violation_start: 'Violation',
  violation_end: 'Violation End',
  score_change: 'Score',
  score_final: 'Final Score',
  automation_event: 'Automation',
  flight_guidance_event: 'Flight Guidance',
  configuration_event: 'Configuration',
  marker: 'Marker',
  worst_moment: 'Worst Moment',
  landing: 'Landing',
});

export const MARKER_LABELS = Object.freeze({
  altitude_1000: '1000ft',
  altitude_500: '500ft',
  altitude_200: '200ft',
  altitude_100: '100ft',
  altitude_50: '50ft',
  touchdown: 'Touchdown',
  rollout_start: 'Rollout',
  rollout_end: 'Stopped',
  go_around: 'Possible Go-Around',
  takeoff: 'Takeoff',
  ap_disconnect: 'AP Disconnect',
  at_disconnect: 'A/T Disconnect',
});

export const RULE_LABELS = Object.freeze({
  approach_vertical_profile: 'Vertical approach profile',
  approach_airspeed: 'Approach airspeed',
  approach_bank: 'Approach bank angle',
  approach_pitch: 'Approach pitch',
  approach_localizer: 'Approach localizer',
  [VIOLATION_RULE.LATE_GO_AROUND]: 'Possible late go-around',
  below_glidepath: 'Path rate too steep',
});

export const RULE_END_LABELS = Object.freeze({
  approach_vertical_profile: 'Vertical profile recovered',
  approach_airspeed: 'Airspeed recovered',
  approach_bank: 'Bank angle recovered',
  approach_pitch: 'Pitch recovered',
  approach_localizer: 'Localizer recovered',
  below_glidepath: 'Path rate recovered',
});

// Path rate is a proxy: shown wherever a steep/shallow path-rate finding could
// be read as a measured position below or above the approach path.
export const PATH_RATE_NOTE = 'Path rate is estimated from descent rate and ground speed, not your position on the approach path.';

// One short sentence, only where it adds what the title and rows don't say.
export const RULE_DESCRIPTIONS = Object.freeze({
  [VIOLATION_RULE.HIGH_SINK_RATE]: 'FlightFabric\'s sink rate limit, not the GPWS "SINK RATE" callout, which also depends on height.',
  [VIOLATION_RULE.EXCESS_IAS_DEVIATION]: 'Airspeed drifted further from the target speed than allowed during the approach.',
  [VIOLATION_RULE.GLIDEPATH_DEVIATION]: 'Glideslope was off by more than 1 dot during the approach.',
  localizer_deviation: 'Localizer was off by more than 1 dot during the approach.',
  [VIOLATION_RULE.EXCESSIVE_BANK]: 'Bank angle went past the limit during the approach.',
  [VIOLATION_RULE.UNSTABLE_APPROACH]: 'One or more stable approach checks failed after the stability gate (1,000 ft by default).',
  [VIOLATION_RULE.LATE_GO_AROUND]: 'Go-around detected below 200 ft AGL, which is a very late call.',
  [VIOLATION_RULE.GEAR_NOT_DOWN]: 'Gear wasn\'t down by the gate.',
  [VIOLATION_RULE.FLAPS_NOT_SET]: 'Flaps weren\'t set for landing by the gate.',
  [VIOLATION_RULE.CABIN_ALTITUDE_HIGH]: 'Cabin altitude went past the warning limit. Without oxygen, that\'s a hypoxia risk.',
  [VIOLATION_RULE.AP_DISCONNECT]: 'Noted for reference.',
  [VIOLATION_RULE.AT_DISCONNECT]: 'Noted for reference.',
  [VIOLATION_RULE.ENGINE_ASYMMETRY]: 'Big thrust difference between the engines. On the rollout, that can pull you off the runway.',
  GLIDESLOPE: 'Glideslope needle more than 1 dot off; which side isn\'t recorded.',
  below_glidepath: PATH_RATE_NOTE,
  dangerously_low_approach: 'Down to 50 ft radio height while still more than 500 ft short of the runway threshold.',
  [VIOLATION_RULE.UPSET_PITCH_NOSE_UP]: 'Upset: nose up more than 25°, the airline upset limit used by the FAA and ICAO.',
  [VIOLATION_RULE.UPSET_PITCH_NOSE_DOWN]: 'Upset: nose down more than 10°, the airline upset limit used by the FAA and ICAO.',
  [VIOLATION_RULE.UPSET_BANK]: 'Upset: bank more than 45°, the airline upset limit used by the FAA and ICAO.',
  [VIOLATION_RULE.LOAD_FACTOR_ADVISORY]: 'G load went past the caution level but stayed under the high G limit.',
  [VIOLATION_RULE.GFORCE_HIGH]: 'G load went past 2.5 g. That\'s a general alert level, not this aircraft\'s structural limit.',
  [VIOLATION_RULE.GFORCE_NEGATIVE]: 'G load dropped below -0.3 g, usually a hard pushover or severe turbulence.',
  [VIOLATION_RULE.APPROACH_OVERSPEED]: 'Approach overspeed: airspeed went above the normal approach speed for this type of aircraft, plus a margin, while descending below the gate.',
});
