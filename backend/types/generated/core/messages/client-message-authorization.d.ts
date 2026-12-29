type ClientAuthorizationFlags = {
    __ffLoopbackClient?: boolean;
    __ffPrivilegedClient?: boolean;
    __ffAircraftControlClient?: boolean;
    __ffToolbarPresetClient?: boolean;
};
export declare const TRUSTED_LAN_SAFE_READ_MESSAGE_TYPES: readonly ["requestState", "requestCduState", "requestAppSettings", "requestAirportLookup", "requestDestinationTarget", "requestOriginTarget"];
export declare const AIRCRAFT_CONTROL_MESSAGE_TYPES: readonly ["pushback", "sendCduKey", "executeAircraftCommand", "executeAircraftControl", "requestAircraftPanels"];
export declare const TAXI_GUIDANCE_READ_MESSAGE_TYPES: readonly ["requestTaxiGuidance"];
export declare const PRIVILEGED_CLIENT_MESSAGE_TYPES: readonly ["saveAppSettings", "saveAircraftPanels", "requestPanelStudio", "savePanelStudio", "requestPresetStudio", "savePresetStudio", "fuelUnit", "flightPlan", "voiceStatus", "startRecording", "endFlightManual", "requestTimeline", "applyFlightAnalysisRescore", "revertFlightAnalysisRescore", "requestTimelineList", "deleteFlightCsv", "setDestinationTarget", "clearDestinationTarget", "setOriginTarget", "clearOriginTarget", "listProfiles", "requestLogbook", "requestHistoryIndexStatus", "checkHistoryIndex", "rebuildHistoryIndex", "requestDevicePairingRequests", "approveDevicePairingRequest"];
export declare function isLocalDesktop(client: ClientAuthorizationFlags | null | undefined): boolean;
export declare function isClientMessageAuthorized(client: ClientAuthorizationFlags | null | undefined, messageType: unknown): boolean;
export {};
