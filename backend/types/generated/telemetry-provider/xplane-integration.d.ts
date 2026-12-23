type AnyRecord = Record<string, any>;
type Primitive = string | number | boolean;
export type XPlaneFieldSample = Readonly<{
    observed: Primitive | null;
    /** True only for a successful read of the active profile's field during this control session. */
    fresh: boolean;
}>;
export type XPlaneControlBlock = Readonly<{
    code: string;
    error: string;
}>;
export type XPlaneIntegrationPorts = Readonly<{
    /** Read and decode a confirmation field directly from X-Plane. */
    readField: (fieldId: string) => Promise<XPlaneFieldSample>;
    /** Press a command; holdMs keeps it held for aircraft that scan buttons once a frame. */
    activate: (command: string, holdMs?: number) => Promise<void>;
    write: (dataref: string, index: number | undefined, value: number) => Promise<void>;
    /** Connection, profile, live-flight and session checks before and after every write. */
    blocked: () => XPlaneControlBlock | null;
    now?: () => number;
    sleep?: (ms: number) => Promise<unknown>;
}>;
export type XPlaneIntegrationLock = Readonly<{
    key: string;
    inFlight: Set<string>;
    lastAttemptAt: Map<string, number>;
}>;
/**
 * Thrown by a port when X-Plane could not name the command or dataref, or
 * refused the request before applying it, so nothing reached the cockpit.
 */
export declare class XPlaneRouteUnavailable extends Error {
    readonly code: 'unmapped_control' | 'provider_error';
    readonly name: string;
    constructor(code: 'unmapped_control' | 'provider_error', name: string, message?: string);
}
/**
 * Run one trusted route. The caller has already resolved the integration,
 * action, route and normalized input against the active profile generation.
 */
export declare function executeXplaneIntegrationRoute({ action, route, value, ports, lock, }: {
    action: AnyRecord;
    route: AnyRecord;
    value?: number;
    ports: XPlaneIntegrationPorts;
    lock: XPlaneIntegrationLock;
}): Promise<AnyRecord>;
type WsInstance = {
    on: (eventName: string, handler: (...args: any[]) => void) => void;
    send: (payload: string) => void;
    close: () => void;
    removeAllListeners: () => void;
};
export type XPlaneWatchedDataref = Readonly<{
    key: string;
    id: number;
    index?: number;
}>;
/**
 * One WebSocket subscription for the active integration's page fields, kept
 * apart from the base telemetry socket so a profile change cannot disturb it.
 * X-Plane sends a dataref's full requested value when any element changes.
 */
export declare class XPlaneDatarefWatch {
    private readonly createSocket;
    private socket;
    private planKey;
    private profileKey;
    private status;
    private values;
    private bindings;
    private additions;
    constructor(createSocket: (url: string) => WsInstance);
    private bind;
    private subscribe;
    /** One optional second subscription on this socket. Never remap an existing array. */
    add(datarefs: readonly XPlaneWatchedDataref[]): void;
    /** Subscribe to exactly these datarefs for one profile generation. An unchanged plan is a no-op. */
    update(profileKey: string, generation: string, wsUrl: string, datarefs: readonly XPlaneWatchedDataref[]): void;
    close(): void;
    snapshot(): AnyRecord;
}
export {};
