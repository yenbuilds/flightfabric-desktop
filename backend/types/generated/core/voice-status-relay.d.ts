export declare const VOICE_STATUS_VALUES: ReadonlyArray<string>;
export type VoiceStatusFields = {
    status: string;
    shortcut: string;
    enabled: boolean;
    available: boolean;
    profileKey: string;
};
/**
 * Keep only fixed states and configuration before caching or sending a
 * status. Older clients can include speech in statusText and lastCommand
 * as well as transcript, even when recognition failed.
 */
export declare function sanitizeVoiceStatusFields(source: unknown): VoiceStatusFields | null;
