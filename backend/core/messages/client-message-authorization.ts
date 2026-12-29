// Central authorization policy for inbound WebSocket client messages.
//
// Trusted-LAN sockets are intentionally useful for live, read-only dashboards,
// but new commands must not become remotely callable by omission. Keep this
// allowlist narrow; everything else requires the full per-session token, except
// for the separately paired aircraft-control capability.

const { PRESET_STUDIO_ENABLED } = require('../../../shared/app-settings-shared.js') as {
  PRESET_STUDIO_ENABLED: boolean;
};

type ClientAuthorizationFlags = {
  __ffLoopbackClient?: boolean;
  __ffPrivilegedClient?: boolean;
  __ffAircraftControlClient?: boolean;
  __ffToolbarPresetClient?: boolean;
};

export const TRUSTED_LAN_SAFE_READ_MESSAGE_TYPES = Object.freeze([
  'requestState',
  'requestCduState',
  'requestAppSettings',
  'requestAirportLookup',
  'requestDestinationTarget',
  'requestOriginTarget',
] as const);

export const AIRCRAFT_CONTROL_MESSAGE_TYPES = Object.freeze([
  'pushback',
  'sendCduKey',
  'executeAircraftCommand',
  'executeAircraftControl',
  'requestAircraftPanels',
] as const);

// Read-only planning still needs an authenticated toolbar or paired device.
export const TAXI_GUIDANCE_READ_MESSAGE_TYPES = Object.freeze([
  'requestTaxiGuidance',
] as const);

export const PRIVILEGED_CLIENT_MESSAGE_TYPES = Object.freeze([
  'saveAppSettings',
  'saveAircraftPanels',
  'requestPanelStudio',
  'savePanelStudio',
  'requestPresetStudio',
  'savePresetStudio',
  'fuelUnit',
  'flightPlan',
  'voiceStatus',
  'startRecording',
  'endFlightManual',
  'requestTimeline',
  'applyFlightAnalysisRescore',
  'revertFlightAnalysisRescore',
  'requestTimelineList',
  'deleteFlightCsv',
  'setDestinationTarget',
  'clearDestinationTarget',
  'setOriginTarget',
  'clearOriginTarget',
  'listProfiles',
  'requestLogbook',
  'requestHistoryIndexStatus',
  'checkHistoryIndex',
  'rebuildHistoryIndex',
  'requestDevicePairingRequests',
  'approveDevicePairingRequest',
] as const);

const TRUSTED_LAN_SAFE_READ_MESSAGE_TYPE_SET: ReadonlySet<string> = new Set(
  TRUSTED_LAN_SAFE_READ_MESSAGE_TYPES,
);
const AIRCRAFT_CONTROL_MESSAGE_TYPE_SET: ReadonlySet<string> = new Set(
  AIRCRAFT_CONTROL_MESSAGE_TYPES,
);
const PRIVILEGED_CLIENT_MESSAGE_TYPE_SET: ReadonlySet<string> = new Set(
  PRIVILEGED_CLIENT_MESSAGE_TYPES,
);

export function isLocalDesktop(client: ClientAuthorizationFlags | null | undefined): boolean {
  return client?.__ffLoopbackClient === true && client.__ffPrivilegedClient === true;
}

export function isClientMessageAuthorized(
  client: ClientAuthorizationFlags | null | undefined,
  messageType: unknown,
): boolean {
  if (typeof messageType !== 'string' || messageType.length === 0) return false;
  if (TRUSTED_LAN_SAFE_READ_MESSAGE_TYPE_SET.has(messageType)) return true;
  if ((TAXI_GUIDANCE_READ_MESSAGE_TYPES as readonly string[]).includes(messageType)) return client?.__ffToolbarPresetClient === true
    || client?.__ffAircraftControlClient === true || client?.__ffPrivilegedClient === true;
  // The toolbar may run reviewed presets and bounded pushback operations.
  // It still has no arbitrary cockpit-control or settings permission.
  if (['executeAircraftCommand', 'pushback'].includes(messageType) && client?.__ffToolbarPresetClient === true) return true;
  if (AIRCRAFT_CONTROL_MESSAGE_TYPE_SET.has(messageType)) {
    return client?.__ffPrivilegedClient === true
      || client?.__ffAircraftControlClient === true;
  }
  if (PRIVILEGED_CLIENT_MESSAGE_TYPE_SET.has(messageType)) {
    if (messageType === 'requestPresetStudio' || messageType === 'savePresetStudio') {
      return PRESET_STUDIO_ENABLED === true && isLocalDesktop(client) && client?.__ffToolbarPresetClient !== true;
    }
    return client?.__ffPrivilegedClient === true;
  }
  return false;
}
