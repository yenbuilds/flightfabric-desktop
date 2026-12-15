// message-types.js
// Centralized message type constants for WebSocket broadcasts.
// Prevents typos and enables autocomplete/refactoring.
//
// Usage:
//   const { MSG } = require('./message-types');
//   broadcast({ type: MSG.IAS, value: 123 });

const { PHASES } = require('../lifecycle/phases.js') as {
  PHASES: Readonly<Record<string, string>>;
};

/**
 * WebSocket message types for telemetry broadcasts.
 * @readonly
 * @enum {string}
 */
const MSG = Object.freeze({
  PUSHBACK_STATE: 'pushbackState',
  TOOLBAR_TAXI_STATE: 'toolbarTaxiState',
  CDU_STATE: 'cduState',
  // Scalar streams
  IAS: 'ias',
  VS: 'vs',
  GS: 'gs',
  ALTITUDE: 'altitude',
  HEADING: 'heading',
  IAS_TREND: 'iast',
  CROSSWIND: 'xwind',
  RATES: 'rates',
  FUEL: 'fuel',
  PHASE: 'phase',
  ULTIMATE_STABILITY_SCORE: 'ultimateStabilityScore',

  // Structured data
  LIGHTS: 'lights',
  NAV_RADIOS: 'navRadios',
  GEAR: 'gear',
  FLAPS: 'flaps',
  SPOILERS: 'spoilers',
  ENGINES: 'engines',
  LANDING: 'landing',
  TAKEOFF: 'takeoff',
  TOOLBAR_PRESET_STATE: 'toolbarPresetState', // bounded preset readback, at most 2 Hz per subscribed socket
  TOOLBAR_FLIGHT_HISTORY: 'toolbarFlightHistory', // opt-in reconnect snapshot, never a live landing event
  FLIGHT_SUMMARY: 'flightSummary',
  FLIGHT_VIOLATION: 'flightViolation',

  // Attitude & position
  ATTITUDE: 'attitude',
  SURFACE: 'surface',
  POSITION: 'position',

  // Pilot control inputs (yoke/sidestick and rudder pedals)
  CONTROLS: 'controls', // { yokeX: +/-1, yokeY: +/-1, rudderPedalPct: +/-100, noseSteerPct: +/-100, brakeLeftPct: 0-100, brakeRightPct: 0-100 }

  // Time & lifecycle
  FLIGHT_TIME: 'flightTime',
  AIRCRAFT_CHANGED: 'aircraftChanged',
  SIM_STATE: 'simState',
  // The simulator's own clock (Zulu and local), for time-of-day presentation
  SIM_TIME: 'simTime',

  // System
  CONNECTED: 'connected',
  AIRCRAFT_PROFILE: 'aircraftProfile',
  AIRCRAFT_SPECIFIC_STATE: 'aircraftSpecificState',
  ASSISTS: 'assists',

  // Runway context and airport data (during approach)
  RUNWAY_CONTEXT: 'runwayContext',
  AIRPORT_LOOKUP_RESULT: 'airportLookupResult',
  DESTINATION_TARGET: 'destinationTarget',
  DESTINATION_TARGET_ERROR: 'destinationTargetError',
  ORIGIN_TARGET: 'originTarget',
  ORIGIN_TARGET_ERROR: 'originTargetError',

  // Aircraft warnings (overspeed, stall, fuel)
  OVERSPEED: 'overspeed',
  STALL: 'stall',
  FUEL_EXHAUSTED: 'fuelExhausted',

  // Data source status (which telemetry sources are active)
  DATA_SOURCES: 'dataSources',

  // Flight recording status (V1 CSV logging)
  FLIGHT_RECORDING: 'flightRecording',
  START_FLIGHT_RESULT: 'startFlightResult',
  END_FLIGHT_RESULT: 'endFlightResult',

  // Environment data (outside air temperature)
  ENVIRONMENT: 'environment',

  // Autopilot state (MCP settings, engaged modes)
  AUTOPILOT: 'autopilot',

  // Disk space warnings (low disk, disk exhausted)
  DISK_WARNING: 'diskWarning',

  // Update available notification
  UPDATE_AVAILABLE: 'updateAvailable',

  // Supporter goal from the update manifest (shown in Settings > About)
  SUPPORT_GOAL: 'supportGoal',

  // Timeline/logbook and flight history requests.
  TIMELINE: 'timeline',
  TIMELINE_ERROR: 'timelineError',
  TIMELINE_LIST: 'timelineList',
  TIMELINE_LIST_ERROR: 'timelineListError',
  FLIGHT_ANALYSIS_RESCORE_RESULT: 'flightAnalysisRescoreResult',
  DELETE_FLIGHT_CSV_RESULT: 'deleteFlightCsvResult',
  LOGBOOK: 'logbook',
  HISTORY_INDEX_STATUS: 'historyIndexStatus',

  // Aircraft profile management.
  PROFILE_LIST: 'profileList',
  PROFILE_ERROR: 'profileError',
  AIRCRAFT_COMMAND_RESULT: 'aircraftCommandResult',
  AIRCRAFT_CONTROL_RESULT: 'aircraftControlResult',
  AUTHORIZATION_SCOPE: 'authorizationScope',
  DEVICE_PAIRING_REQUESTS: 'devicePairingRequests',
  DEVICE_PAIRING_APPROVAL_RESULT: 'devicePairingApprovalResult',

  // UI display preferences (client->server relay; replayed on requestState)
  // Relayed to all connected clients so the MSFS toolbar panel stays in sync.
  FUEL_UNIT: 'fuelUnit', // { unit: 'gal'|'lbs'|'kg' }

  // Active SimBrief OFP (client->server relay; replayed on requestState).
  // Sent by the main UI when the user fetches a new flight plan.
  // Relayed to all connected clients (toolbar panel, mobile) so the
  // active OFP is always available without requiring a re-fetch.
  FLIGHT_PLAN: 'flightPlan', // { username, origin, destination, ... }

  // Desktop voice-control status (client->server relay; replayed on requestState).
  // Sent by the desktop UI whenever push-to-talk state, the last transcript or
  // the last command outcome changes, so in-sim views (the MSFS toolbar panel)
  // can show whether a spoken command was understood without leaving the sim.
  VOICE_STATUS: 'voiceStatus', // { status, statusText, transcript, lastCommand, shortcut, ... }

  // Persisted UI-configurable app settings.
  APP_SETTINGS: 'appSettings',
  APP_SETTINGS_SAVED: 'appSettingsSaved',
});

/**
 * Flight phase values.
 * @readonly
 * @enum {string}
 */
const PHASE = PHASES;

const messageTypes = {
  MSG,
  PHASE,
};

module.exports = messageTypes;

export {};
