import type { LightingPresetGroup } from '../integration-engine/schemas/cockpit-lighting-schema.js';
import type { AircraftCommandBinding, AircraftCommandInput } from '../integration-engine/schemas/command-schema.js';
/** Return independent presentation values; callers cannot mutate the frozen catalogue. */
export declare function cockpitLightingGroups(adapterId: string): readonly LightingPresetGroup[];
type GenericRecord = Record<string, any>;
export type AircraftCommandConfiguration = Readonly<{
    bindings: readonly AircraftCommandBinding[];
    id: string;
}>;
export type NormalizedAircraftCommandRequest = Readonly<{
    commandId: string;
    input: Readonly<Record<string, boolean | number | string>>;
    profileKey: string | null;
    profileRevision: number | null;
    requestId: string | null;
}>;
export declare function resolveAircraftCommandConfiguration(profile: unknown): AircraftCommandConfiguration;
export declare function resolveAircraftCommandRequest(rawRequest: unknown, profile: unknown): GenericRecord;
export declare function buildPanelDesignCatalogue(profile: unknown): {
    configurationId: string;
    commands: {
        msfsRadio?: true;
        id: string;
        label: string;
        group: string;
        kind: "action" | "preset";
        input: AircraftCommandInput;
        description: string;
        speech: Readonly<{
            example?: string;
            fixedInputs?: Readonly<Record<string, Readonly<{
                value: boolean;
            }>>>;
            hints?: readonly string[];
            patterns: readonly string[];
        }>;
    }[];
};
export declare function buildAircraftCommandCatalogue(profile: unknown, options: {
    profileRevision?: unknown;
    resolveControl: (request: unknown) => GenericRecord;
}): GenericRecord;
export {};
