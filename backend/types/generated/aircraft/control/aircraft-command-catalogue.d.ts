import { type AircraftControlCompiler, type CompiledAircraft } from './user-aircraft';
import type { LightingPresetGroup } from '../integration-engine/schemas/cockpit-lighting-schema.js';
import type { AircraftCommandBinding, AircraftCommandDefinition, AircraftCommandInput } from '../integration-engine/schemas/command-schema.js';
/** Return independent presentation values; callers cannot mutate the frozen catalogue. */
export declare function cockpitLightingGroups(adapterId: string): readonly LightingPresetGroup[];
type GenericRecord = Record<string, any>;
export declare function filterPanelVoiceHints<T extends Pick<AircraftCommandDefinition, 'speech'>>(commands: T[], aliases?: Record<string, unknown>): T[];
export type AircraftCommandConfiguration = Readonly<{
    definitions?: Readonly<Record<string, AircraftCommandDefinition>>;
    presets?: CompiledAircraft['configuration']['presets'];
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
export declare function resolveProfileControls(profile: unknown): CompiledAircraft | undefined;
export declare function personalAircraftCompiler(loadBase: (override: string | undefined, titles: readonly string[]) => GenericRecord | null): AircraftControlCompiler;
export declare function loadUserAircraft(root: string, loadBase: Parameters<typeof personalAircraftCompiler>[0]): void;
export declare function resolveAircraftCommandRequest(rawRequest: unknown, profile: unknown): GenericRecord;
export declare function buildAircraftCommandCatalogue(profile: unknown, options: {
    profileRevision?: unknown;
    excludeAircraftAliases?: boolean;
    resolveControl: (request: unknown) => GenericRecord;
}): {
    profileKey: string;
    profileRevision: number;
    commands: {
        switchFields?: readonly Readonly<{
            fieldId: string;
            label: string;
        }>[];
        brightnessFields?: readonly string[];
        dial?: Readonly<{
            field: string;
            round?: "floor";
            managed?: string;
            dashed?: string;
            when?: Readonly<Record<string, boolean>>;
            mode?: Readonly<{
                field: string;
                value: boolean | string;
                alternate: string;
            }>;
            scaleField?: string;
            scaleCommands?: Readonly<Record<string, string>>;
        }>;
        indication?: Readonly<{
            fields: readonly string[];
            states?: Readonly<Record<string, boolean | string>>;
            when?: Readonly<Record<string, boolean>>;
            exclusive?: readonly string[];
        }>;
        observations?: readonly Readonly<{
            fieldId: string;
            expectedValue: boolean | string;
            label: string;
            inhibitsRequest?: boolean;
        }>[];
        speech?: Readonly<{
            example?: string;
            fixedInputs?: Readonly<Record<string, Readonly<{
                value: boolean;
            }>>>;
            valueAliases?: Readonly<Record<string, string>>;
            hints?: readonly string[];
            patterns: readonly string[];
        }>;
        description?: string;
        group: string;
        kind: "action" | "preset";
        input: AircraftCommandInput;
        msfsRadio?: boolean;
        id: string;
        label: string;
    }[];
    inventory: GenericRecord[];
    personalAliases?: Record<string, ({
        command: string;
        value?: boolean | string | number;
    } | {
        command: null;
    }) & {
        priority?: number;
    }>;
    localCommands?: (Readonly<{
        description?: string;
        group: string;
        id: string;
        indication?: Readonly<{
            fields: readonly string[];
            states?: Readonly<Record<string, boolean | string>>;
            when?: Readonly<Record<string, boolean>>;
            exclusive?: readonly string[];
        }>;
        input: AircraftCommandInput;
        kind?: "action" | "preset";
        label: string;
        speech?: import("../integration-engine/schemas/command-schema.js").AircraftCommandSpeech;
    }> & {
        brightnessFields?: string[];
    })[];
    panelProfileKey?: string;
    configurationId: string;
};
export {};
