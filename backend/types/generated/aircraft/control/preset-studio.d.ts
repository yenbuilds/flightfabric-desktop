import { type CompiledAircraft, type PersonalPreset } from './user-aircraft';
type StudioPreset = PersonalPreset & {
    id: string;
    phrases: string[];
};
type Snapshot = {
    revision: string;
    presets: StudioPreset[];
    profile: object;
    aliases: CompiledAircraft['aliases'];
    incompletePhrases: readonly string[];
};
/** Only these messages are suitable for forwarding to the desktop editor. */
export declare class PresetStudioError extends Error {
    readonly needsReload: boolean;
    constructor(message: string, needsReload?: boolean);
}
export declare function readPresetStudio(root: string, profileKey: string): Snapshot;
export declare function savePresetStudio(root: string, profileKey: string, revision: string, edit: unknown): Snapshot;
export {};
