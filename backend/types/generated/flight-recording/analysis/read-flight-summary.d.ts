type ViolationSummary = {
    rule_id: string;
    label: string;
    severity: string | null;
    duration_ms: number | null;
};
type FlightSummary = {
    departure_time_ms: number | null;
    departure_time_utc: string | null;
    max_alt_ft: number | null;
    max_ias_kts: number | null;
    go_around_count: number;
    overspeed_count: number;
    violations: ViolationSummary[];
    holding: unknown | null;
    insights: unknown | null;
};
export type SummaryRow = {
    record_type?: unknown;
    ts?: unknown;
    alt_msl_ft?: unknown;
    ias_kts?: unknown;
    rule_id?: unknown;
    label?: unknown;
    severity?: unknown;
    duration_ms?: unknown;
    timestamp_ms?: unknown;
    phase?: unknown;
    on_ground?: unknown;
    sim_paused?: unknown;
    sim_in_menu?: unknown;
    gs_kts?: unknown;
    ra_ft?: unknown;
    bank_deg?: unknown;
    roll_rate_rad_s?: unknown;
    hdg_true_deg?: unknown;
    track_true_deg?: unknown;
    lat_deg?: unknown;
    lon_deg?: unknown;
    g_force?: unknown;
    fuel_total_gal?: unknown;
    fuel_total_weight_lbs?: unknown;
    fuel_weight_per_gal?: unknown;
    ap_master?: unknown;
    ap_reliable?: unknown;
    wind_speed_kts?: unknown;
    gear_down_locked?: unknown;
    flaps_notch?: unknown;
    flaps_pct?: unknown;
};
export declare function readFlightSummary(filePath: string): FlightSummary | null;
export declare function computeFlightSummaryFromRows(rows: SummaryRow[]): FlightSummary | null;
type RecordingSnapshot = {
    filePath: string;
    recordingSessionId: string | null;
    fileSizeBytes: number;
    creationIdentity?: {
        dev: number;
        ino: number;
    } | null;
};
export declare function createLandingSummaryReader(source: {
    flushActiveBundle: () => Promise<boolean>;
    getStats: () => RecordingSnapshot | null;
    isFinalizing?: (recordingSessionId: string | null) => boolean;
}): {
    cancel: () => void;
    publish: (recording: Pick<RecordingSnapshot, "filePath" | "recordingSessionId" | "creationIdentity"> | null, onSummary: (summary: FlightSummary) => void) => Promise<void>;
    recordingFinalized: (sessionId: string, stats: RecordingSnapshot | null) => void;
};
export {};
