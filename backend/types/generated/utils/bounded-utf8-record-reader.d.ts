type RecordMode = 'csv' | 'line';
type RecordMetadata = {
    recordNumber: number;
    terminated: boolean;
};
type StreamUtf8RecordsOptions = {
    expectedStat: import('node:fs').BigIntStats;
    filePath: string;
    label: string;
    maxBytes: number;
    maxRecordChars: number;
    mode: RecordMode;
    appendOnlyPrefixBytes?: number;
    onRecord: (_record: string, _metadata: RecordMetadata) => void;
};
type StreamUtf8RecordsResult = {
    fileSizeBytes: number;
    recordCount: number;
    sha256: string;
};
/**
 * Read a bounded UTF-8 file without ever materializing the whole byte buffer,
 * decoded document, or split-record array. The caller still decides what
 * records must be retained.
 *
 * CSV mode understands quoted newlines and escaped quotes. It deliberately
 * leaves syntax policy to the CSV parser; its only job is finding safe logical
 * record boundaries.
 */
export declare function streamUtf8Records(options: StreamUtf8RecordsOptions): Promise<StreamUtf8RecordsResult>;
export {};
