type ClientScopeFlags = {
    __ffLoopbackClient?: boolean;
    __ffPrivilegedClient?: boolean;
    __ffAircraftControlClient?: boolean;
    __ffToolbarPresetClient?: boolean;
};
type ServerMessage = Record<string, any>;
export declare const PUBLIC_STORAGE_LABELS: Readonly<{
    appDataDir: "Stored on this PC in FlightFabric's app data folder";
    settingsFile: "Stored on this PC in FlightFabric's settings folder";
    bundledAircraftProfilesDir: "Installed with FlightFabric; read only";
    destinationTargetFile: "Previous versions stored the destination here";
    originTargetFile: "Previous versions stored the origin here";
    flightLogsDir: "Stored on this PC in your flight logs folder";
}>;
export declare function isLocalDesktop(client: ClientScopeFlags | null | undefined): boolean;
export declare const TOOLBAR_SUBSCRIBABLE_MESSAGE_TYPES: readonly string[];
export declare const UNPAIRED_PASSTHROUGH_SERVER_MESSAGE_TYPES: ReadonlyArray<string>;
export declare const UNPAIRED_PROJECTED_SERVER_MESSAGE_TYPES: ReadonlyArray<string>;
export declare const UNPAIRED_SUPPRESSED_SERVER_MESSAGE_TYPES: ReadonlyArray<string>;
export declare function projectServerMessageForClient(client: ClientScopeFlags | null | undefined, message: unknown): ServerMessage | null;
/** Read the type for subscription filtering and projection without parsing every telemetry tick. */
export declare function serializedMessageType(payload: string): string | null;
export declare function projectSerializedServerMessageForClient(client: ClientScopeFlags | null | undefined, payload: string): string | null;
export {};
