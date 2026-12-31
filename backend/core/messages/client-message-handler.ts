// client-message-handler.js
// Handles WebSocket client messages for simbridge-core.
//
// "Client message" means a JSON command/request sent FROM a connected UI client
// TO the backend over WebSocket (opposite of telemetry stream messages).
//
// Examples:
//   { type: 'requestState' }
//   { type: 'endFlightManual' }
//   { type: 'requestTimeline', flightId: '...' }
//
// Non-examples:
//   Telemetry push messages like { type: 'ias', value: ... } which are emitted
//   by the backend and consumed by clients.

import type { FlightCsvStore } from '../../flight-recording/flight-csv-store';
import type { TargetLocation } from '../flight-plan/destination-target-store';
import { meanLongitudeDegrees } from '../../utils/aviation-frames';

const { MSG } = require('./message-types');
const path = require('path');
const timeSource = require('../time-source');
const { aircraftProfileSettingKey, parseProfileLocator } = require('../../aircraft/profiles/aircraft-profile-identity.js');
const { APP_DATA_DIR, loadUserSettings, updateUserSettings, SETTINGS_FILE } = require('../settings/user-settings');
const { DESTINATION_TARGET_FILE, ORIGIN_TARGET_FILE } = require('../flight-plan/destination-target-store');
const { withFlightCountriesList, withLandingCountryList } = require('../../landing/airport-country') as typeof import('../../landing/airport-country');
const { createFlightCsvStore } = require('../../flight-recording/flight-csv-store');
const { getFlightLogsStorageInfo } = require('../../utils/flight-logs-dir');
const { PHASES } = require('../../lifecycle/phases');
const { getDisplayAppVersion } = require('../updates/app-version');
const {
  APP_SETTINGS_DEFAULTS,
  assertDistinctNetworkPorts,
  normalizeAppSettings,
  sanitizeAppSettingsPatch: sanitizeSharedAppSettingsPatch,
} = require('../../../shared/app-settings-shared.js');
const BACKEND_VERSION = getDisplayAppVersion();
const { getLastUpdateMsg } = require('../updates/update-checker');
const aircraftControlService = require('../../aircraft/control/aircraft-control-service');
import { isClientMessageAuthorized, isLocalDesktop } from './client-message-authorization';
import { createFlightPlanRelay, normalizeRouteAirportCode, sanitizeFlightPlanFields } from '../flight-plan/flight-plan-relay';
import { PUBLIC_STORAGE_LABELS } from './server-message-projection';
import { aircraftPanelLibrary, panelLibraryKey } from '../settings/aircraft-panels';
import { buildPanelDesignCatalogue, buildPresetDesignCatalogue } from '../../aircraft/control/aircraft-control-service';
import { userAircraft } from '../../aircraft/control/user-aircraft';
const { sanitizeVoiceStatusFields } = require('./voice-status-relay') as typeof import('./voice-status-relay');

type AnyRecord = Record<string, any>;
type WsLike = {
  send: (_payload: string) => void;
  __ffLoopbackClient?: boolean;
  __ffPrivilegedClient?: boolean;
  __ffAircraftControlClient?: boolean;
  __ffSubscribedTypes?: ReadonlySet<string> | null;
};
type DebugLike = { log: (_scope: string, _event: string, _payload?: AnyRecord) => void };

type ClientRecordingStats = {
  filePath?: string | null;
  flightId?: string | null;
  rowCount?: number;
};
type ClientProviderRequest = (
  message: AnyRecord,
  owner: unknown,
  isCurrent: () => boolean,
) => AnyRecord | Promise<AnyRecord>;

// Dependencies are optional because each message uses a subset. Denied requests
// need only Debug; the core's normal dispatch supplies the complete key set.
export type ClientMessageContext = {
  lastSimState?: Record<string, unknown> | null;
  getSimState?: () => Record<string, unknown> | null;
  getPhase?: () => string | null;
  getAirportGeometryLookupContext?: () => { dataSource?: string | null; simulator?: string | null };
  flightCsvWriter?: {
    isRecording: () => boolean;
    getStats: () => ClientRecordingStats | null;
    isFinalizing?: () => boolean;
    getFinalizingStats?: () => ClientRecordingStats | null;
    flush?: () => boolean | void | Promise<boolean | void>;
  } | null;
  getFlightRecordingStatus?: () => AnyRecord;
  flightCsvStore?: FlightCsvStore;
  recordingBundleGuard?: {
    isOwnedCsvPath?: (csvPath: unknown) => boolean;
    isFinalizing?: () => boolean;
    isBusy?: () => boolean;
    getActiveCsvPath?: () => string | null;
    flushActiveBundle?: () => Promise<boolean>;
  } | null;
  flightActive?: boolean;
  startFlightManual?: () => AnyRecord | Promise<AnyRecord> | null;
  endFlight?: (nowEpochMs: number, reason: string) => ClientRecordingStats | Promise<ClientRecordingStats> | null;
  getDestinationTarget?: () => TargetLocation | null;
  setDestinationTarget?: (target: TargetLocation) => TargetLocation | null;
  clearDestinationTarget?: () => void;
  getOriginTarget?: () => TargetLocation | null;
  setOriginTarget?: (target: TargetLocation) => TargetLocation | null;
  clearOriginTarget?: () => void;
  replayMessages?: ReadonlyArray<Record<string, unknown>>;
  // Set for a phone app voice command; rechecked before each simulator write.
  commandGrant?: () => boolean;
  provider?: {
    getLiveControlSignal?: () => AbortSignal;
    requestCdu?: (message: AnyRecord, canWrite: () => boolean) => AnyRecord | Promise<AnyRecord>;
    requestPushback?: ClientProviderRequest;
    requestTaxiGuidance?: ClientProviderRequest;
  };
  broadcast?: (message: AnyRecord) => void;
  timeNow?: () => number;
  Debug?: DebugLike;
};

let aircraftControlRequestTail: Promise<void> = Promise.resolve();
let pushbackRequestGeneration = 0;

function serializeAircraftControlRequest<T>(operation: () => T | Promise<T>): Promise<T> {
  const result = aircraftControlRequestTail.then(operation, operation);
  aircraftControlRequestTail = result.then(() => undefined, () => undefined);
  return result;
}

// Reserve the entire recipe before joining the queue. A slow confirmation
// can outlast the provider cooldown, so checking only at dispatch is too late.
const pendingControlGroups = new Set<string>();
async function queueAircraftWrite(groups: readonly string[], operation: () => Promise<AnyRecord>): Promise<AnyRecord> {
  if (groups.some(group => pendingControlGroups.has(group))) {
    return {
      ok: false, code: 'action_in_progress', error: 'This aircraft control is already in use.',
      profileKey: profileLoader.getActiveProfileId(), profileRevision: profileLoader.getActiveProfileRevision(),
    };
  }
  for (const group of groups) pendingControlGroups.add(group);
  try {
    return await serializeAircraftControlRequest(operation);
  } finally {
    for (const group of groups) pendingControlGroups.delete(group);
  }
}

// Last known fuel unit preference - replayed to newly-connected clients on requestState.
let lastFuelUnitPref = null;
const VALID_FUEL_UNITS = new Set(['gal', 'lbs', 'kg']);

// Reconnecting panels need the current dispatch state even if they missed Clear.
const clearedFlightPlan = Object.freeze({ type: MSG.FLIGHT_PLAN, cleared: true, username: '' });
const flightPlanRelay = createFlightPlanRelay(clearedFlightPlan);

// Last known desktop voice-control status - replayed to newly-connected clients
// on requestState so in-sim views show the current push-to-talk state.
let lastVoiceStatus = null;

/**
 * Sanitize an incoming flightPlan relay payload from a UI client.
 * Returns a clean object or null if the payload is too malformed to relay.
 */
function sanitizeFlightPlan(payload) {
  if (!payload || typeof payload !== 'object') return null;

  // A cleared message only needs cleared:true - no flight data required.
  if (payload.cleared === true) {
    return clearedFlightPlan;
  }

  const username = typeof payload.username === 'string' ? payload.username.trim().slice(0, 40) : '';
  if (!username) return null; // Username is the minimum required field

  const fetchedAt = Number(payload.fetchedAt);
  return {
    type: MSG.FLIGHT_PLAN,
    username,
    fetchedAt: Number.isFinite(fetchedAt) ? fetchedAt : timeSource.now(),
    ...sanitizeFlightPlanFields(payload),
  };
}

/** Sanitize an incoming voiceStatus relay payload; return null if it has no usable status. */
function sanitizeVoiceStatus(payload) {
  const fields = sanitizeVoiceStatusFields(payload);
  if (!fields) return null;
  return { type: MSG.VOICE_STATUS, updatedAt: timeSource.now(), ...fields };
}
const profileLoader = require('../../aircraft/profiles/aircraft-profile-loader');
const SETTINGS_FILE_LABEL = PUBLIC_STORAGE_LABELS.settingsFile;

function buildStorageSummary(options: { includeLocalPaths?: boolean } = {}) {
  if (options.includeLocalPaths !== true) return PUBLIC_STORAGE_LABELS;
  const flightLogs = getFlightLogsStorageInfo();
  return {
    appDataDir: APP_DATA_DIR,
    settingsFile: SETTINGS_FILE,
    bundledAircraftProfilesDir: profileLoader.BUILTIN_BUNDLED_DIR,
    destinationTargetFile: DESTINATION_TARGET_FILE,
    originTargetFile: ORIGIN_TARGET_FILE,
    flightLogsDir: flightLogs.dir,
    flightLogsExists: flightLogs.exists === true,
    flightLogsFileCount: Number(flightLogs.fileCount) || 0,
    flightLogsTotalBytes: Number(flightLogs.totalBytes) || 0,
  };
}

function buildClientSafeAppSettings(settings) {
  const normalized = normalizeAppSettings(settings, {
    defaults: APP_SETTINGS_DEFAULTS,
  });
  const protocol = normalized.simulator.protocol;
  const selected = settings?.aircraft?.[aircraftProfileSettingKey(protocol)] ?? 'auto';
  normalized.aircraft.profile = profileLoader.resolveProfileOverride(selected, protocol) || 'auto';
  return normalized;
}

function buildAppSettingsMessage(
  settings,
  options: {
    includeLocalPaths?: boolean;
  } = {},
) {
  const normalizedSettings = buildClientSafeAppSettings(settings);
  const includeLocalPaths = options.includeLocalPaths === true;
  return {
    type: MSG.APP_SETTINGS,
    settings: normalizedSettings,
    settingsFile: includeLocalPaths ? SETTINGS_FILE : SETTINGS_FILE_LABEL,
    storage: buildStorageSummary({ includeLocalPaths }),
    backendVersion: BACKEND_VERSION,
  };
}

function sanitizeAppSettingsPatch(input) {
  return sanitizeSharedAppSettingsPatch(input, {
    defaults: APP_SETTINGS_DEFAULTS,
  });
}

function sanitizeTimelineRequestId(value: unknown): string | number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const requestId = value.trim().slice(0, 128);
  return requestId || null;
}

function resolveTimelineScoringMode(value: unknown): 'recorded' | 'current-preview' {
  return value === 'current-preview' ? 'current-preview' : 'recorded';
}

function sanitizeAnalysisRevision(value: unknown): number | null {
  const numeric = Number(value);
  return Number.isSafeInteger(numeric) && numeric >= 0 ? numeric : null;
}

function sanitizeAnalysisFingerprint(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const fingerprint = value.trim().toLowerCase();
  return /^[a-f0-9]{64}$/.test(fingerprint) ? fingerprint : null;
}

let lastAppSettings;

function refreshAppSettingsMessage(
  options: {
    includeLocalPaths?: boolean;
  } = {},
) {
  const settings = loadUserSettings();
  lastAppSettings = buildAppSettingsMessage(settings);
  return options.includeLocalPaths === true
    ? buildAppSettingsMessage(settings, { includeLocalPaths: true })
    : lastAppSettings;
}

function sendRequestStateSnapshot(ws: WsLike, {
  lastSimState,
  getPhase,
  flightCsvWriter,
  getFlightRecordingStatus,
  replayMessages,
  Debug,
}: AnyRecord) {
  Debug.log('ws', 'State requested by client');

  if (lastSimState) {
    ws.send(JSON.stringify(lastSimState));
  }

  if (Array.isArray(replayMessages)) {
    for (const message of replayMessages) {
      if (!message || typeof message !== 'object') continue;
      if (message.type === MSG.SIM_STATE) continue;
      if (message.type === MSG.PHASE) continue;
      if (message.type === MSG.FLIGHT_RECORDING) continue;
      if (message.type === MSG.FLIGHT_PLAN) continue;
      if (message.type === MSG.TOOLBAR_FLIGHT_HISTORY && !ws.__ffSubscribedTypes?.has(MSG.TOOLBAR_FLIGHT_HISTORY)) continue;
      try {
        ws.send(JSON.stringify(message));
      } catch {}
    }
  }

  const currentPhase = getPhase();
  if (currentPhase && currentPhase !== PHASES.UNKNOWN) {
    ws.send(JSON.stringify({ type: MSG.PHASE, value: currentPhase }));
  }

  if (typeof getFlightRecordingStatus === 'function') {
    ws.send(JSON.stringify(getFlightRecordingStatus()));
  } else if (flightCsvWriter.isRecording()) {
    const csvStats = flightCsvWriter.getStats();
    ws.send(JSON.stringify({
      type: MSG.FLIGHT_RECORDING,
      status: 'recording',
      fileName: typeof csvStats?.filePath === 'string' ? path.basename(csvStats.filePath) : '',
      flightId: csvStats?.flightId,
    }));
  } else {
    ws.send(JSON.stringify({
      type: MSG.FLIGHT_RECORDING,
      status: 'stopped',
    }));
  }

  if (lastFuelUnitPref) {
    ws.send(JSON.stringify(lastFuelUnitPref));
  }
  ws.send(JSON.stringify(flightPlanRelay.snapshot()));
  if (lastVoiceStatus) {
    ws.send(JSON.stringify(lastVoiceStatus));
  }

  const pendingUpdate = getLastUpdateMsg();
  if (pendingUpdate) {
    ws.send(JSON.stringify(pendingUpdate));
  }

  ws.send(JSON.stringify(refreshAppSettingsMessage({
    includeLocalPaths: isLocalDesktop(ws),
  })));
}

function sendPrivilegeDenied(ws: WsLike, msg: AnyRecord) {
  const error = 'Privileged session required for this action.';

  switch (msg.type) {
    case 'sendCduKey':
      ws.send(JSON.stringify({ type: 'cduState', requestId: msg.requestId || null, ok: false,
        error: 'Pair this device for aircraft controls before using CDU keys.' }));
      return;
    case 'pushback':
      ws.send(JSON.stringify({ type: 'pushbackState', requestId: sanitizeTimelineRequestId(msg.requestId), ok: false,
        error: 'Aircraft control permission is required for pushback.' }));
      return;
    case 'requestTaxiGuidance':
      ws.send(JSON.stringify({ type: 'toolbarTaxiState', requestId: sanitizeTimelineRequestId(msg.requestId), ok: false,
        error: 'Open Taxi guidance from the local toolbar or a paired device.' }));
      return;
    case 'saveAppSettings':
      ws.send(JSON.stringify({
        type: MSG.APP_SETTINGS_SAVED,
        requestId: sanitizeTimelineRequestId(msg.requestId),
        ok: false,
        error,
        settingsFile: SETTINGS_FILE_LABEL,
      }));
      return;
    case 'executeAircraftCommand':
    case 'executeAircraftControl':
      ws.send(JSON.stringify({
        type: msg.type === 'executeAircraftCommand'
          ? MSG.AIRCRAFT_COMMAND_RESULT
          : MSG.AIRCRAFT_CONTROL_RESULT,
        requestId: msg.requestId || null,
        ok: false,
        code: 'auth_required',
        error: 'Aircraft controls need the desktop app or a paired phone or tablet.',
      }));
      return;
    case 'startRecording':
      ws.send(JSON.stringify({
        type: MSG.START_FLIGHT_RESULT,
        success: false,
        error,
      }));
      return;
    case 'endFlightManual':
      ws.send(JSON.stringify({
        type: MSG.END_FLIGHT_RESULT,
        success: false,
        error,
      }));
      return;
    case 'requestTimeline':
      ws.send(JSON.stringify({
        type: MSG.TIMELINE_ERROR,
        requestId: sanitizeTimelineRequestId(msg.requestId),
        scoringMode: resolveTimelineScoringMode(msg.scoringMode),
        error,
      }));
      return;
    case 'requestTimelineList':
      ws.send(JSON.stringify({
        type: MSG.TIMELINE_LIST_ERROR,
        requestId: msg.requestId || null,
        error,
      }));
      return;
    case 'deleteFlightCsv':
      ws.send(JSON.stringify({
        type: MSG.DELETE_FLIGHT_CSV_RESULT,
        requestId: msg.requestId || null,
        success: false,
        error,
      }));
      return;
    case 'applyFlightAnalysisRescore':
    case 'revertFlightAnalysisRescore':
      ws.send(JSON.stringify({
        type: MSG.FLIGHT_ANALYSIS_RESCORE_RESULT,
        requestId: sanitizeTimelineRequestId(msg.requestId),
        action: msg.type === 'revertFlightAnalysisRescore' ? 'revert' : 'apply',
        success: false,
        error,
      }));
      return;
    case 'requestHistoryIndexStatus':
    case 'checkHistoryIndex':
    case 'rebuildHistoryIndex':
      ws.send(JSON.stringify({
        type: MSG.HISTORY_INDEX_STATUS,
        success: false,
        error,
      }));
      return;
    case 'setDestinationTarget':
    case 'clearDestinationTarget':
      ws.send(JSON.stringify({
        type: MSG.DESTINATION_TARGET_ERROR,
        error,
      }));
      return;
    case 'setOriginTarget':
    case 'clearOriginTarget':
      ws.send(JSON.stringify({
        type: MSG.ORIGIN_TARGET_ERROR,
        error,
      }));
      return;
    case 'listProfiles':
      ws.send(JSON.stringify({
        type: MSG.PROFILE_ERROR,
        errors: [error],
      }));
      return;
    default:
      break;
  }
}

function getManualRecordingStateBlocker(lastSimState: unknown): string {
  if (!lastSimState || typeof lastSimState !== 'object') return '';
  const state = lastSimState as AnyRecord;
  if (state.type !== MSG.SIM_STATE && state.type !== 'simState') return '';
  if (state.simconnectConnected === false) return 'Simulator telemetry is not connected';
  if (state.inMenu === true) return 'Simulator is still in menus';
  return '';
}

function handleAirportLookup(
  ws: WsLike, msg: AnyRecord, Debug: DebugLike,
  getAirportGeometryLookupContext: ClientMessageContext['getAirportGeometryLookupContext'],
) {
  const requestedIcao = String(msg.icao || '').trim().toUpperCase();
  const requestId = msg.requestId || null;

  const sendLookupResult = (payload: AnyRecord) => {
    ws.send(JSON.stringify({
      type: MSG.AIRPORT_LOOKUP_RESULT,
      requestId,
      icao: requestedIcao,
      ...payload,
    }));
  };

  if (!normalizeRouteAirportCode(requestedIcao)) {
    sendLookupResult({
      success: false,
      error: 'Enter an airport code with 3 to 7 letters or numbers',
    });
    return;
  }

  try {
    const { getAirport, getDatabaseStats } = require('../../landing/airport-geometry-service');
    // Route targets use a complete local airport database, including during a live flight.
    const geometry = { ...getAirportGeometryLookupContext?.(), localOnly: true };
    const airport: AnyRecord | null = getAirport(requestedIcao, geometry);

    if (!airport) {
      const stats = getDatabaseStats(geometry);
      if (!stats || stats.airportCount === 0) {
        sendLookupResult({
          success: false,
          retryable: stats?.state === 'loading',
          error: stats?.statusMessage || 'Airport database unavailable',
        });
        return;
      }

      sendLookupResult({
        success: false,
        error: `Airport not found: ${requestedIcao}`,
      });
      return;
    }

    const thresholds = Object.values(airport.runways || {})
      .map((runway: any) => runway?.threshold)
      .filter((threshold) => (
        threshold &&
        Number.isFinite(Number(threshold.lat)) &&
        Number.isFinite(Number(threshold.lon))
      )) as Array<{ lat: number | string; lon: number | string }>;

    if (thresholds.length === 0) {
      sendLookupResult({
        success: false,
        error: `No runway coordinates available for ${requestedIcao}`,
      });
      return;
    }

    sendLookupResult({
      success: true,
      name: airport.name || requestedIcao,
      lat: thresholds.reduce((sum, threshold) => sum + Number(threshold.lat), 0) / thresholds.length,
      lon: meanLongitudeDegrees(thresholds.map(threshold => Number(threshold.lon))),
      runwayCount: Object.keys(airport.runways || {}).length,
    });
  } catch (err) {
    Debug.log('ws', 'requestAirportLookup error', { error: err.message });
    sendLookupResult({
      success: false,
      error: 'Airport lookup failed',
    });
  }
}

function sendRouteTargetSnapshot(ws: WsLike, getTarget: unknown, {
  targetType,
  requestId,
  requestLog,
  errorLog,
  Debug,
}: AnyRecord) {
  const snapshotRequestId = typeof requestId === 'string' ? requestId : undefined;
  try {
    const target = typeof getTarget === 'function'
      ? getTarget()
      : null;
    Debug.log('ws', requestLog, {
      hasTarget: !!target,
      icao: target?.icao || null,
    });
    ws.send(JSON.stringify({
      type: targetType,
      target: target || null,
      requestId: snapshotRequestId,
    }));
  } catch (err) {
    Debug.log('ws', errorLog, { error: err.message });
    ws.send(JSON.stringify({ type: targetType, target: null, error: 'Internal error', requestId: snapshotRequestId }));
  }
}

function setRouteTarget(ws: WsLike, msg: AnyRecord, setTarget: unknown, broadcast: (_payload: AnyRecord) => void, {
  targetType,
  errorType,
  targetName,
  unavailableError,
  setLog,
  errorLog,
  Debug,
}: AnyRecord) {
  try {
    if (typeof setTarget !== 'function') {
      throw new Error(unavailableError);
    }

    const leg = targetType === MSG.ORIGIN_TARGET ? 'origin' : 'destination';
    if (msg.fromFlightPlan === true) {
      // A second window can finish an airport lookup after the desktop clears
      // the dispatch or manually changes this leg.
      const plan = flightPlanRelay.snapshot();
      if (plan[leg] !== normalizeRouteAirportCode(msg.target?.icao)
        || (Array.isArray(plan.mapTargetOverrides) && plan.mapTargetOverrides.includes(leg))) return;
    }
    const target = setTarget(msg.target);
    if (!target) {
      ws.send(JSON.stringify({
        type: errorType,
        error: `Invalid ${targetName} target payload`,
      }));
      return;
    }

    flightPlanRelay.selectTarget(leg, target.icao);
    Debug.log('ws', setLog, {
      icao: target.icao,
      name: target.name,
      lat: target.lat,
      lon: target.lon,
      hasInitialDistance: Number.isFinite(target.initialDistanceNm),
    });

    broadcast({
      type: targetType,
      target,
    });
  } catch (err) {
    Debug.log('ws', errorLog, { error: err.message });
    ws.send(JSON.stringify({
      type: errorType,
      error: 'Internal error',
    }));
  }
}

function clearRouteTarget(ws: WsLike, clearTarget: unknown, broadcast: (_payload: AnyRecord) => void, {
  targetType,
  errorType,
  clearLog,
  errorLog,
  Debug,
}: AnyRecord) {
  try {
    if (typeof clearTarget === 'function') {
      clearTarget();
      flightPlanRelay.selectTarget(targetType === MSG.ORIGIN_TARGET ? 'origin' : 'destination', null);
    }

    Debug.log('ws', clearLog);

    broadcast({
      type: targetType,
      target: null,
    });
  } catch (err) {
    Debug.log('ws', errorLog, { error: err.message });
    ws.send(JSON.stringify({
      type: errorType,
      error: 'Internal error',
    }));
  }
}

/**
 * Handle one incoming WebSocket client message.
 * @param {WebSocket} ws - WebSocket connection
 * @param {Object} msg - Parsed client->server command object (must include msg.type)
 * @param {Object} context - Backend capabilities required to service client commands
 *                           (state accessors, lifecycle controls, broadcaster, logger)
 */
async function handleClientMessage(ws, msg, context: ClientMessageContext) {
  const {
    lastSimState,
    getSimState,
    getPhase,
    getAirportGeometryLookupContext,
    flightCsvWriter,
    getFlightRecordingStatus,
    flightCsvStore : runtimeFlightCsvStore,
    recordingBundleGuard,
    flightActive,
    startFlightManual,
    endFlight,
    getDestinationTarget,
    setDestinationTarget,
    clearDestinationTarget,
    getOriginTarget,
    setOriginTarget,
    clearOriginTarget,
    replayMessages,
    commandGrant,
    provider,
    broadcast,
    timeNow = Date.now,
    Debug
  } = context;

  if (!msg || !msg.type) return;
  if (!isClientMessageAuthorized(ws, msg.type)) {
    try {
      Debug?.log?.('ws', 'Denied client message', {
        type: typeof msg.type === 'string' ? msg.type.slice(0, 128) : null,
      });
    } catch {}
    sendPrivilegeDenied(ws, msg);
    return;
  }

  const flightCsvStore = runtimeFlightCsvStore
    || createFlightCsvStore({ flightCsvWriter, recordingBundleGuard, Debug });

  switch (msg.type) {
    case 'requestPresetStudio':
    case 'savePresetStudio': {
      if (ws.readyState !== undefined && ws.readyState !== 1) return;
      const requestId = typeof msg.requestId === 'string' && msg.requestId.length <= 100 ? msg.requestId : null;
      const profileKey = typeof msg.profileKey === 'string' && msg.profileKey.length <= 128
        && parseProfileLocator(msg.profileKey)?.profileKey === msg.profileKey ? msg.profileKey : null;
      const reply = { type: MSG.PRESET_STUDIO, requestId, profileKey };
      const save = msg.type === 'savePresetStudio';
      if (!requestId || !profileKey || (save && typeof msg.revision !== 'string')) {
        ws.send(JSON.stringify({ ...reply, ok: false, error: 'Invalid Preset Studio request.' }));
        return;
      }
      // Resolve the selected file afresh. Never broadcast personal data or
      // apply an editor change to the running simulator or command registry.
      const { PresetStudioError, readPresetStudio, savePresetStudio } =
        require('../../aircraft/control/preset-studio') as typeof import('../../aircraft/control/preset-studio');
      let response: AnyRecord;
      try {
        const { revision, presets, aliases, incompletePhrases, profile } = save
          ? savePresetStudio(APP_DATA_DIR, profileKey, msg.revision, msg.edit)
          : readPresetStudio(APP_DATA_DIR, profileKey);
        response = { ...reply, ok: true, revision, presets, aliases, incompletePhrases, catalogue: buildPresetDesignCatalogue(profile) };
      } catch (error) {
        // An unexpected failure building the reply can follow a completed write.
        const known = error instanceof PresetStudioError;
        response = { ...reply, ok: false, ...(save && (!known || error.needsReload) ? { needsReload: true } : {}),
          error: known ? error.message
            : save ? 'Could not verify the save. Reload the aircraft before trying again.' : 'Could not open the aircraft presets.' };
      }
      ws.send(JSON.stringify(response));
      return;
    }
    case 'requestPanelStudio':
    case 'savePanelStudio':
    case 'requestAircraftPanels':
    case 'saveAircraftPanels': {
      const requestId = typeof msg.requestId === 'string' ? msg.requestId.slice(0, 100) : null;
      const type = MSG.AIRCRAFT_PANELS;
      const studio = msg.type === 'requestPanelStudio' || msg.type === 'savePanelStudio';
      const save = msg.type === 'savePanelStudio' || msg.type === 'saveAircraftPanels';
      const reply = { type, requestId, ...(studio ? { studio: true } : {}) };
      let result: ReturnType<typeof aircraftPanelLibrary>;
      let catalogue: ReturnType<typeof buildPanelDesignCatalogue> | undefined;
      const profileKey = msg.profileKey;
      const modelKey = studio ? msg.modelKey ?? profileKey : profileKey;
      try {
        if (studio) {
          // The model supplies controls. Only its PC-resolved library owns
          // the panels and revision, including when a family shares a file.
          const entry = profileLoader.listProfiles().find((item: AnyRecord) =>
            !item.abstract && item.qualifiedId === modelKey);
          const profile = userAircraft.studio(modelKey) || (entry && profileLoader.loadProfile(entry.qualifiedId));
          if (!profile || (userAircraft.get(profile)?.key ?? profile._profileKey) !== modelKey
              || panelLibraryKey(modelKey) !== profileKey) {
            ws.send(JSON.stringify({ ...reply, error: 'profile' }));
            return;
          }
          if (!save) catalogue = buildPanelDesignCatalogue(profile);
        } else {
          const profile = profileLoader.getActiveProfile();
          if (!profileKey || profileKey !== panelLibraryKey(userAircraft.get(profile)?.key || profile?._profileKey || profile?._qualifiedId)
              || msg.profileRevision !== profileLoader.getActiveProfileRevision()) {
            ws.send(JSON.stringify({ ...reply, error: 'profile' }));
            return;
          }
        }
        result = aircraftPanelLibrary(profileKey, save ? { revision: msg.revision, panels: msg.panels } : undefined);
      } catch {
        ws.send(JSON.stringify({ ...reply, error: 'unavailable' }));
        return;
      }
      ws.send(JSON.stringify({ ...reply, ...result.library, catalogue, error: result.error,
        ...(modelKey !== profileKey ? { modelKey } : {}),
        ...(!studio ? { profileRevision: msg.profileRevision } : {}) }));
      // Studio metadata and inactive aircraft layouts stay on the desktop.
      if (save && !result.error && profileKey === panelLibraryKey(userAircraft.get(profileLoader.getActiveProfile())?.key ?? profileLoader.getActiveProfileId())) {
        broadcast?.({ type, ...result.library, profileRevision: profileLoader.getActiveProfileRevision() });
      }
      return;
    }
    case 'requestCduState':
    case 'sendCduKey': {
      try {
        if (typeof msg.requestId !== 'string' || msg.requestId.length > 128) throw new Error('Invalid CDU request identifier.');
        if (typeof provider?.requestCdu !== 'function') throw new Error('Remote CDU is available with the MSFS provider only.');
        const receivedAt = timeSource.now();
        const canWrite = () => isClientMessageAuthorized(ws, 'sendCduKey')
          && (ws.readyState === undefined || ws.readyState === 1)
          && !aircraftControlService.validateSimState({ requireStableSimState: true,
            simState: lastSimState, getSimState: typeof getSimState === 'function' ? getSimState : undefined });
        const operation = () => {
          // Keys must never wait behind a long preset/minimums transaction and then replay.
          if (msg.type === 'sendCduKey' && (timeSource.now() - receivedAt > 500 || !canWrite())) throw new Error('CDU key was not sent. Wait for aircraft controls to become ready.');
          return provider.requestCdu(msg, canWrite);
        };
        const result = msg.type === 'sendCduKey' ? await serializeAircraftControlRequest(operation) : await operation();
        ws.send(JSON.stringify({ ...result, type: 'cduState', requestId: msg.requestId, ok: true }));
      } catch (err) {
        ws.send(JSON.stringify({ type: 'cduState', requestId: typeof msg.requestId === 'string' ? msg.requestId.slice(0, 128) : null, ok: false,
          error: err instanceof Error ? err.message : 'CDU request failed.' }));
      }
      break;
    }
    // Request current state (for page refresh/reconnect)
    case 'pushback': {
      const requestId = sanitizeTimelineRequestId(msg.requestId);
      try {
        if (!['status', 'start', 'stop'].includes(msg.operation)) throw new Error('Unsupported pushback request.');
        if (typeof provider?.requestPushback !== 'function') throw new Error('Pushback is available with MSFS only.');
        const receivedAt = timeNow(), connected = () => isClientMessageAuthorized(ws, 'pushback') && (ws.readyState === undefined || ws.readyState === 1);
        const generation = msg.operation === 'status' ? pushbackRequestGeneration : ++pushbackRequestGeneration;
        const result = msg.operation === 'start' ? await serializeAircraftControlRequest(() => {
          if (generation !== pushbackRequestGeneration || !connected() || timeNow() - receivedAt > 3000) throw new Error('Pushback request cancelled or expired.');
          return provider.requestPushback(msg, ws, connected);
        }) : await provider.requestPushback(msg, ws, connected);
        ws.send(JSON.stringify({ ...result, type: 'pushbackState', requestId, ok: true }));
      } catch (err) {
        ws.send(JSON.stringify({ type: 'pushbackState', requestId, ok: false,
          error: err instanceof Error ? err.message : 'Pushback request failed.' }));
      }
      break;
    }
    case 'requestTaxiGuidance': {
      const requestId = sanitizeTimelineRequestId(msg.requestId);
      try {
        if (!['status', 'preview', 'parkings'].includes(msg.operation)) throw new Error('Unsupported taxi guidance request.');
        if (typeof provider?.requestTaxiGuidance !== 'function') throw new Error('Taxi guidance is available with the MSFS provider only.');
        const connected = () => isClientMessageAuthorized(ws, 'requestTaxiGuidance') && (ws.readyState === undefined || ws.readyState === 1);
        if (!connected()) throw new Error('Taxi guidance connection lost.');
        const result = await provider.requestTaxiGuidance(msg, ws, connected);
        const reply: AnyRecord = { type: 'toolbarTaxiState', requestId, ok: true };
        for (const key of ['canGuide', 'guidanceUnavailableReason', 'currentProfileKey', 'currentProfileRevision',
          'aircraft', 'sceneKey', 'scene', 'preview', 'pushbackPreview', 'stands', 'standOptions']) {
          if (Object.prototype.hasOwnProperty.call(result, key)) reply[key] = result[key];
        }
        if (connected()) ws.send(JSON.stringify(reply));
      } catch (err) {
        ws.send(JSON.stringify({ type: 'toolbarTaxiState', requestId, ok: false,
          error: err instanceof Error ? err.message : 'Taxi guidance request failed.' }));
      }
      break;
    }
    case 'requestState': {
      sendRequestStateSnapshot(ws, {
        lastSimState,
        getPhase,
        flightCsvWriter,
        getFlightRecordingStatus,
        replayMessages,
        Debug,
      });
      break;
    }

    case 'requestAppSettings': {
      ws.send(JSON.stringify(refreshAppSettingsMessage({
        includeLocalPaths: isLocalDesktop(ws),
      })));
      break;
    }

    case 'saveAppSettings': {
      try {
        const patch = sanitizeAppSettingsPatch(msg.settings);
        if (patch.network) assertDistinctNetworkPorts(patch.network);
        const savedSettings = updateUserSettings(patch);

        const restartReasons = [];
        if (patch.simulator) restartReasons.push('Simulator protocol');
        if (patch.aircraft) restartReasons.push('Aircraft profile override');
        if (patch.network) restartReasons.push('Network ports / remote access');
        if (patch.recording) restartReasons.push('Automatic recording');

        lastAppSettings = buildAppSettingsMessage(savedSettings);
        const clientAppSettings = buildAppSettingsMessage(savedSettings, {
          includeLocalPaths: isLocalDesktop(ws),
        });

        broadcast(lastAppSettings);
        ws.send(JSON.stringify({
          type: MSG.APP_SETTINGS_SAVED,
          requestId: sanitizeTimelineRequestId(msg.requestId),
          ok: true,
          settings: clientAppSettings.settings,
          settingsFile: clientAppSettings.settingsFile,
          storage: clientAppSettings.storage,
          restartRequired: restartReasons.length > 0,
          restartReasons,
        }));
      } catch (err) {
        ws.send(JSON.stringify({
          type: MSG.APP_SETTINGS_SAVED,
          requestId: sanitizeTimelineRequestId(msg.requestId),
          ok: false,
          error: err.message || 'Failed to save settings',
          settingsFile: SETTINGS_FILE_LABEL,
        }));
      }
      break;
    }

    // ========================================
    // Fuel Unit Preference Relay
    // ========================================

    case MSG.FUEL_UNIT: {
      const unit = msg.unit;
      if (!VALID_FUEL_UNITS.has(unit)) break;
      const fuelUnitMsg = { type: MSG.FUEL_UNIT, unit };
      lastFuelUnitPref = fuelUnitMsg;
      broadcast(fuelUnitMsg);
      break;
    }

    // ========================================
    // Active SimBrief OFP Relay
    // ========================================

    case MSG.FLIGHT_PLAN: {
      // Keep one bounded plan in memory for reconnects. Each socket receives
      // the briefing or just the map fields through the outbound projection.
      const plan = sanitizeFlightPlan(msg);
      if (!plan) break;
      if (plan === clearedFlightPlan) {
        clearOriginTarget?.();
        clearDestinationTarget?.();
        broadcast({ type: MSG.ORIGIN_TARGET, target: null });
        broadcast({ type: MSG.DESTINATION_TARGET, target: null });
      }
      broadcast(flightPlanRelay.update(plan));
      break;
    }

    // ========================================
    // Desktop Voice Status Relay
    // ========================================

    case MSG.VOICE_STATUS: {
      // Sanitize and relay the desktop voice-control status so in-sim views
      // (the MSFS toolbar panel) can show push-to-talk state and outcomes.
      const status = sanitizeVoiceStatus(msg);
      if (!status) break;
      lastVoiceStatus = status;
      broadcast(status);
      break;
    }

    case 'executeAircraftControl':
    case 'executeAircraftCommand': {
      const command = msg.type === 'executeAircraftCommand';
      const type = command ? MSG.AIRCRAFT_COMMAND_RESULT : MSG.AIRCRAFT_CONTROL_RESULT;
      const requestId = msg.requestId || null;
      try {
        const presetsOnly = ws.__ffToolbarPresetClient === true
          && ws.__ffPrivilegedClient !== true && ws.__ffAircraftControlClient !== true;
        // Keep the initiating grant throughout queued and multi-step writes.
        // Neither a toolbar nor a native voice grant can run a personal preset.
        const desktop = isLocalDesktop(ws);
        const canUseLocalCommands = () => (desktop ? isLocalDesktop(ws) : ws.__ffAircraftControlClient === true)
          && ws.__ffToolbarPresetClient !== true && commandGrant === undefined && msg.phoneVoiceSessionId === undefined;
        const groups = aircraftControlService.aircraftControlGroups(msg, { command, presetsOnly, localCommands: canUseLocalCommands() });
        const liveControlSignal = provider?.getLiveControlSignal?.();
        const execute = command ? aircraftControlService.executeAircraftCommand : aircraftControlService.executeAircraftControl;
        const result = await queueAircraftWrite(groups, () => execute(provider, msg, {
          liveControlSignal,
          presetsOnly,
          canUseLocalCommands,
          canExecute: () => isClientMessageAuthorized(ws, msg.type) && (ws.readyState === undefined || ws.readyState === 1)
            && (!command || commandGrant === undefined || commandGrant()),
          profile: profileLoader.getActiveProfile(),
          profileRevision: profileLoader.getActiveProfileRevision?.() ?? null,
          requireProfileToken: true,
          requireStableSimState: true,
          simState: lastSimState,
          getSimState,
        }));
        ws.send(JSON.stringify({ ...result, type, requestId }));
      } catch (err) {
        Debug.log('ws', msg.type + ' error', { error: err.message });
        ws.send(JSON.stringify({
          type, requestId, ok: false, code: 'internal_error',
          error: command ? 'Aircraft command request failed internally.' : 'Aircraft control request failed internally.',
        }));
      }
      break;
    }

    // ========================================
    // Recording Session Controls
    // ========================================

    case 'startRecording': {
      Debug.log('ws', 'Manual recording start requested');
      try {
        if (typeof startFlightManual !== 'function') {
          ws.send(JSON.stringify({
            type: MSG.START_FLIGHT_RESULT,
            success: false,
            error: 'Manual recording start is unavailable',
          }));
          break;
        }

        const stateBlocker = getManualRecordingStateBlocker(lastSimState);
        if (stateBlocker) {
          ws.send(JSON.stringify({
            type: MSG.START_FLIGHT_RESULT,
            success: false,
            reason: 'user_manual',
            error: stateBlocker,
          }));
          break;
        }

        const result = await startFlightManual();
        ws.send(JSON.stringify({
          type: MSG.START_FLIGHT_RESULT,
          success: result?.success === true,
          reason: result?.reason || 'user_manual',
          flightId: result?.flightId || undefined,
          fileName: result?.fileName || undefined,
          error: result?.success === true ? undefined : (result?.error || 'Failed to start recording'),
        }));
      } catch (err) {
        Debug.log('ws', 'startRecording error', { error: err.message });
        broadcast({
          type: MSG.FLIGHT_RECORDING,
          status: 'error',
          error: 'Failed to start recording',
        });
        ws.send(JSON.stringify({
          type: MSG.START_FLIGHT_RESULT,
          success: false,
          error: 'Failed to start recording',
        }));
      }
      break;
    }

    // Manual flight end (user-initiated via UI)
    case 'endFlightManual': {
      Debug.log('ws', 'Manual flight end requested');
      try {
        if (!flightActive) {
          ws.send(JSON.stringify({
            type: MSG.END_FLIGHT_RESULT,
            success: false,
            error: 'No active flight to end',
          }));
        } else {
          const nowEpochMs = timeNow();
          const hasActiveRecording = flightCsvWriter?.isRecording?.() === true;
          if (hasActiveRecording) {
            const finalizingMessage = {
              type: MSG.FLIGHT_RECORDING,
              status: 'finalizing',
            };
            broadcast(finalizingMessage);
          }
          const finalizeResult = typeof endFlight === 'function'
            ? endFlight(nowEpochMs, 'user_manual')
            : null;
          const csvStats = finalizeResult && typeof (finalizeResult as Promise<ClientRecordingStats>).then === 'function'
            ? await finalizeResult
            : finalizeResult as ClientRecordingStats | null;
          const stoppedMessage = {
            type: MSG.FLIGHT_RECORDING,
            status: 'stopped',
          };
          broadcast(stoppedMessage);
          ws.send(JSON.stringify({
            type: MSG.END_FLIGHT_RESULT,
            success: true,
            reason: 'user_manual',
            fileName: typeof csvStats?.filePath === 'string' ? path.basename(csvStats.filePath) : undefined,
            rowCount: Number.isFinite(csvStats?.rowCount) ? csvStats.rowCount : undefined,
          }));
        }
      } catch (err) {
        Debug.log('ws', 'endFlightManual error', { error: err.message });
        broadcast({
          type: MSG.FLIGHT_RECORDING,
          status: 'error',
          error: 'Failed to end flight',
        });
        ws.send(JSON.stringify({
          type: MSG.END_FLIGHT_RESULT,
          success: false,
          error: 'Failed to end flight',
        }));
      }
      break;
    }

    // ========================================
    // Timeline Inspector
    // ========================================

    case 'requestTimeline': {
      const requestId = sanitizeTimelineRequestId(msg.requestId);
      const scoringMode = resolveTimelineScoringMode(msg.scoringMode);
      const timelineOptions = { requestId, scoringMode };
      Debug.log('ws', 'Timeline requested', {
        filePath: msg.filePath,
        flightId: msg.flightId,
        requestId,
        scoringMode,
      });
      try {
        const result = msg.filePath
          ? await flightCsvStore.generateTimelineFromFile(msg.filePath, timelineOptions)
          : (msg.flightId
              ? await flightCsvStore.generateTimelineForFlightId(msg.flightId, timelineOptions)
              : null);

        if (!result) {
          ws.send(JSON.stringify({
            type: MSG.TIMELINE_ERROR,
            requestId,
            scoringMode,
            error: 'Timeline requests must specify a filePath or flightId for historic data only',
          }));
        } else if (result.success) {
          ws.send(JSON.stringify({
            type: MSG.TIMELINE,
            requestId,
            scoringMode,
            timeline: result.timeline,
          }));
        } else {
          ws.send(JSON.stringify({
            type: MSG.TIMELINE_ERROR,
            requestId,
            scoringMode,
            error: result.error || 'Timeline not found',
          }));
        }
      } catch (err) {
        Debug.log('ws', 'requestTimeline error', { error: err.message });
        ws.send(JSON.stringify({
          type: MSG.TIMELINE_ERROR,
          requestId,
          scoringMode,
          error: 'Failed to generate timeline',
        }));
      }
      break;
    }


    case 'applyFlightAnalysisRescore':
    case 'revertFlightAnalysisRescore': {
      const action = msg.type === 'revertFlightAnalysisRescore' ? 'revert' : 'apply';
      const requestId = sanitizeTimelineRequestId(msg.requestId);
      try {
        const result = action === 'apply'
          ? await flightCsvStore.applyFlightAnalysisRescore({
              filePath: msg.filePath,
              flightId: msg.flightId,
              expectedRevision: sanitizeAnalysisRevision(msg.baseRevision),
              expectedSourceFingerprint: sanitizeAnalysisFingerprint(msg.sourceFingerprint),
              expectedPreviewFingerprint: sanitizeAnalysisFingerprint(msg.previewFingerprint),
              expectedAnalysisContractFingerprint: sanitizeAnalysisFingerprint(msg.analysisContractFingerprint),
            })
          : await flightCsvStore.revertFlightAnalysisRescore({
              filePath: msg.filePath,
              flightId: msg.flightId,
              expectedRevision: sanitizeAnalysisRevision(msg.expectedRevision),
              expectedSnapshotFingerprint: sanitizeAnalysisFingerprint(msg.expectedSnapshotFingerprint),
            });
        ws.send(JSON.stringify({
          type: MSG.FLIGHT_ANALYSIS_RESCORE_RESULT,
          requestId,
          action,
          success: result?.success === true,
          ...(Number.isSafeInteger(result?.revision) ? { revision: result.revision } : {}),
          ...(typeof result?.appliedAt === 'string' ? { appliedAt: result.appliedAt } : {}),
          ...(typeof result?.snapshotFingerprint === 'string'
            ? { snapshotFingerprint: result.snapshotFingerprint }
            : {}),
          ...(typeof result?.reverted === 'boolean' ? { reverted: result.reverted } : {}),
          ...(result?.success === true ? {} : { error: result?.error || 'Could not update the saved flight analysis' }),
        }));
      } catch (err) {
        Debug.log('ws', 'flight analysis rescore error', {
          action,
          error: err instanceof Error ? err.message : String(err || 'Unknown error'),
        });
        ws.send(JSON.stringify({
          type: MSG.FLIGHT_ANALYSIS_RESCORE_RESULT,
          requestId,
          action,
          success: false,
          error: 'Could not update the saved flight analysis',
        }));
      }
      break;
    }

    case 'requestTimelineList': {
      Debug.log('ws', 'Timeline list requested');
      try {
        const useHistoryIndex = msg.useHistoryIndex === true;
        const result = useHistoryIndex && typeof flightCsvStore.listFlightsIndexed === 'function'
          ? await flightCsvStore.listFlightsIndexed({
            aircraftFilter: msg.aircraftFilter,
            indexOnly: msg.indexOnly === true,
            limit: msg.limit,
            offset: msg.offset,
            routeFilter: msg.routeFilter,
            sort: msg.sort,
          })
          : await flightCsvStore.listFlights();
        if (!result.success) {
          const retryable = result.error === 'Active flight CSV is not ready yet';
          ws.send(JSON.stringify({
            type: MSG.TIMELINE_LIST_ERROR,
            requestId: msg.requestId || null,
            error: result.error || 'Failed to list flights',
            ...(retryable ? { retryable: true, retryAfterMs: 500 } : {}),
          }));
          break;
        }

        ws.send(JSON.stringify({
          type: MSG.TIMELINE_LIST,
          requestId: msg.requestId || null,
          flights: withFlightCountriesList(result.flights),
          storage: result.storage,
          ...(result.index ? { index: result.index } : {}),
        }));
      } catch (err) {
        Debug.log('ws', 'Timeline list error', { error: err.message });
        ws.send(JSON.stringify({
          type: MSG.TIMELINE_LIST_ERROR,
          requestId: msg.requestId || null,
          error: 'Failed to list flights',
        }));
      }
      break;
    }

    case 'deleteFlightCsv': {
      // Delete a flight-log CSV through the guarded store, which blocks active
      // recordings and keeps raw disk paths out of the response.
      try {
        const result = flightCsvStore.deleteFlightCsv(msg.filePath, {
          mtimeMs: msg.mtimeMs,
          sizeBytes: msg.sizeBytes,
        });
        const response = {
          type: MSG.DELETE_FLIGHT_CSV_RESULT,
          requestId: msg.requestId || null,
          filePath: msg.filePath || null,
          // Explicitly list only safe fields - do NOT spread result directly,
          // as it includes 'deleted: <absolute path>' (disk path info-disclosure).
          success: result.success,
          error: result.error || null,
          storage: result.success ? (result.storage || null) : null,
        };

        ws.send(JSON.stringify(response));

        // Let any other connected windows remove the row without forcing the
        // backend to synchronously parse every CSV again.
        if (result.success) {
          broadcast({ ...response, requestId: null });
        }
      } catch (err) {
        Debug.log('ws', 'deleteFlightCsv error', { error: err.message });
        ws.send(JSON.stringify({
          type: MSG.DELETE_FLIGHT_CSV_RESULT,
          requestId: msg.requestId || null,
          success: false,
          error: 'Delete failed',
        }));
      }
      break;
    }

    case 'requestAirportLookup': {
      handleAirportLookup(ws, msg, Debug, getAirportGeometryLookupContext);
      break;
    }

    case 'requestDestinationTarget': {
      sendRouteTargetSnapshot(ws, getDestinationTarget, {
        targetType: MSG.DESTINATION_TARGET,
        requestId: msg.requestId,
        requestLog: 'destination_target_requested',
        errorLog: 'requestDestinationTarget error',
        Debug,
      });
      break;
    }

    case 'setDestinationTarget': {
      setRouteTarget(ws, msg, setDestinationTarget, broadcast, {
        targetType: MSG.DESTINATION_TARGET,
        errorType: MSG.DESTINATION_TARGET_ERROR,
        targetName: 'destination',
        unavailableError: 'Destination target storage unavailable',
        setLog: 'destination_target_set',
        errorLog: 'setDestinationTarget error',
        Debug,
      });
      break;
    }

    case 'clearDestinationTarget': {
      clearRouteTarget(ws, clearDestinationTarget, broadcast, {
        targetType: MSG.DESTINATION_TARGET,
        errorType: MSG.DESTINATION_TARGET_ERROR,
        clearLog: 'destination_target_cleared',
        errorLog: 'clearDestinationTarget error',
        Debug,
      });
      break;
    }

    case 'requestOriginTarget': {
      sendRouteTargetSnapshot(ws, getOriginTarget, {
        targetType: MSG.ORIGIN_TARGET,
        requestId: msg.requestId,
        requestLog: 'origin_target_requested',
        errorLog: 'requestOriginTarget error',
        Debug,
      });
      break;
    }

    case 'setOriginTarget': {
      setRouteTarget(ws, msg, setOriginTarget, broadcast, {
        targetType: MSG.ORIGIN_TARGET,
        errorType: MSG.ORIGIN_TARGET_ERROR,
        targetName: 'origin',
        unavailableError: 'Origin target storage unavailable',
        setLog: 'origin_target_set',
        errorLog: 'setOriginTarget error',
        Debug,
      });
      break;
    }

    case 'clearOriginTarget': {
      clearRouteTarget(ws, clearOriginTarget, broadcast, {
        targetType: MSG.ORIGIN_TARGET,
        errorType: MSG.ORIGIN_TARGET_ERROR,
        clearLog: 'origin_target_cleared',
        errorLog: 'clearOriginTarget error',
        Debug,
      });
      break;
    }

    // --- Read-only profile inspection ---------------------------------------
    case 'listProfiles': {
      try {
        const profiles = profileLoader.listProfiles();
        if (isLocalDesktop(ws)) {
          for (const p of profiles) {
            if (p.studioProfileKey && p.studioProfileKey !== p.qualifiedId && panelLibraryKey(p.qualifiedId) === p.qualifiedId) {
              p.hasVariantPanels = true;
            }
          }
        }
        ws.send(JSON.stringify({ type: MSG.PROFILE_LIST, profiles, ...(isLocalDesktop(ws) ? {
          customProfiles: userAircraft.profiles, customIssues: userAircraft.issues,
        } : {}) }));
      } catch (err) {
        Debug.log('ws', 'listProfiles error', { error: err.message });
        ws.send(JSON.stringify({ type: MSG.PROFILE_ERROR, errors: ['Failed to list profiles'] }));
      }
      break;
    }

    case 'requestLogbook': {
      try {
        const result = await flightCsvStore.getLogbook({ entryLimit: msg.limit });
        if (!result.success) throw new Error(result.error);
        ws.send(JSON.stringify({
          type: MSG.LOGBOOK,
          entries: withLandingCountryList(result.entries),
          stats: result.stats,
          index: result.index || null,
          takeoffs: withLandingCountryList(result.takeoffs || []),
          takeoffStats: result.takeoffStats || null,
        }));
      } catch (err) {
        Debug.log('ws', 'requestLogbook error', { error: err.message });
        ws.send(JSON.stringify({
          type: MSG.LOGBOOK,
          entries: [],
          takeoffs: [],
          takeoffStats: null,
          stats: {
            total: 0,
            grades: {},
            outcomeGrades: {},
            longLandingCount: 0,
            avgVsFpm: null,
            bestVsFpm: null,
            airports: 0,
            aircraft: 0,
            trends: { aircraft: [], airports: [], runways: [] },
          },
        }));
      }
      break;
    }

    case 'requestHistoryIndexStatus': {
      ws.send(JSON.stringify({
        type: MSG.HISTORY_INDEX_STATUS,
        success: true,
        status: flightCsvStore.getHistoryIndexStatus(),
      }));
      break;
    }

    case 'checkHistoryIndex':
    case 'rebuildHistoryIndex': {
      try {
        const result = await flightCsvStore.startHistoryIndex({
          rebuild: msg.type === 'rebuildHistoryIndex',
        });
        ws.send(JSON.stringify({
          type: MSG.HISTORY_INDEX_STATUS,
          success: result.success === true,
          status: result.status || flightCsvStore.getHistoryIndexStatus(),
          ...(result.error ? { error: result.error } : {}),
        }));
      } catch (err) {
        Debug.log('ws', 'history index action error', { error: err.message });
        ws.send(JSON.stringify({
          type: MSG.HISTORY_INDEX_STATUS,
          success: false,
          status: flightCsvStore.getHistoryIndexStatus(),
          error: 'Could not start the flight history index',
        }));
      }
      break;
    }

  }
}

const clientMessageHandlerApi = { handleClientMessage };

module.exports = clientMessageHandlerApi;

export {};
