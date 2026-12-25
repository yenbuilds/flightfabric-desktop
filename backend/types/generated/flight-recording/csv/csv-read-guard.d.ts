type CsvRecordingIdentity = {
    flightId: string;
    flightStartIso: string;
    recordingSessionId: string | null;
    strictBundle: boolean;
};
declare function readCsvRecordingIdentity(csvPath: string): Promise<CsvRecordingIdentity>;
type AnyRecord = Record<string, any>;
type DebugLike = {
    log?: (_scope: string, _event: string, _payload?: AnyRecord) => void;
} | null | undefined;
type RecordingBundleGuard = {
    isOwnedCsvPath?: (_csvPath: unknown) => boolean;
    isFinalizing?: () => boolean;
    isBusy?: () => boolean;
    getActiveCsvPath?: () => string | null;
    flushActiveBundle?: () => Promise<boolean>;
} | null | undefined;
declare function compareCsvPath(value: unknown): string | null;
declare function getActiveCsvPath(flightCsvWriter: AnyRecord | null | undefined): string | null;
declare function getFinalizingCsvPath(flightCsvWriter: AnyRecord | null | undefined): string | null;
declare function isActiveCsvPath(flightCsvWriter: AnyRecord | null | undefined, csvPath: unknown): boolean;
declare function isFinalizingCsvPath(flightCsvWriter: AnyRecord | null | undefined, csvPath: unknown): boolean;
declare function flushActiveCsvBeforeRead(flightCsvWriter: AnyRecord | null | undefined, csvPath: unknown, Debug?: DebugLike, recordingBundleGuard?: RecordingBundleGuard): Promise<boolean>;
declare function flushActiveCsvBeforeDirectoryRead(flightCsvWriter: AnyRecord | null | undefined, Debug?: DebugLike, recordingBundleGuard?: RecordingBundleGuard): Promise<{
    ready: boolean;
    activeCsvPath: string | null;
}>;
export { type CsvRecordingIdentity, readCsvRecordingIdentity, compareCsvPath, flushActiveCsvBeforeDirectoryRead, flushActiveCsvBeforeRead, getActiveCsvPath, getFinalizingCsvPath, isActiveCsvPath, isFinalizingCsvPath, };
