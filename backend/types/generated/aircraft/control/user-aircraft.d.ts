import type { AircraftCommandBinding, AircraftCommandDefinition } from '../integration-engine/schemas/command-schema';
import type { AircraftIntegrationFieldSource } from '../integration-engine/integration-types';
type Press = {
    lvar?: string;
    inputEvent?: string;
    value?: number;
    release?: number;
};
type Control = Press & {
    label?: string;
    input?: 'boolean' | 'enum' | 'number' | 'button' | 'rotary';
    readLvar?: string;
    readField?: string;
    values?: Record<string, number>;
    standard?: true;
    readback?: {
        fieldId: string;
        expectedInput: true;
        freshness: 'field';
        timeoutMs: number;
    };
    min?: number;
    max?: number;
    step?: number;
    units?: string;
    increase?: Press;
    decrease?: Press;
};
type FixedCommand = {
    command: string;
    value?: boolean | string | number;
};
export type PersonalPreset = {
    label: string;
    steps: FixedCommand[];
};
type CompiledAliases = Record<string, FixedCommand | {
    command: null;
}>;
type LocalAircraft = {
    category?: string;
    engines?: {
        count: number;
        type: string;
    };
    flaps?: {
        notches: {
            value: number;
            label: string;
        }[];
        landingNotches?: number[];
    };
};
type Fields = Record<string, {
    sources: [AircraftIntegrationFieldSource];
}>;
type Document = {
    override?: string;
    id?: string;
    name?: string;
    match?: {
        msfsTitles: string[];
    };
    add?: Record<string, Control>;
    replace?: Record<string, Control>;
    aliases?: Record<string, unknown>;
    presets?: Record<string, unknown>;
    aircraft?: LocalAircraft;
    fields?: Fields;
};
export type AircraftControlDefaults = Pick<Document, 'add' | 'replace'> & {
    schemaVersion: 1;
    override: string;
    aliases?: Record<string, FixedCommand>;
};
type StandardWrite = {
    type: 'standard';
    name: string;
    control: 'lights' | 'autopilot' | 'radios' | 'spoilers' | 'autobrake';
    operation: 'set' | 'setStandby' | 'increment' | 'decrement';
};
type Write = {
    type: 'lvar' | 'input-event';
    name: string;
    release?: number;
} | StandardWrite;
type LocalControl = {
    field: string;
    read?: string;
    decode?: Record<string, unknown>;
    writes: Map<string, Write>;
    confirmationTimeoutMs?: number;
};
type Configuration = {
    id: string;
    bindings: readonly AircraftCommandBinding[];
    definitions: Readonly<Record<string, AircraftCommandDefinition>>;
    presets?: ReadonlyMap<string, readonly FixedCommand[]>;
};
export type CompiledAircraft = {
    key: string;
    name: string;
    titles: string[];
    profile: object;
    configuration: Configuration;
    controls: Map<string, LocalControl>;
    aliases: CompiledAliases;
};
export type AircraftControlCompiler = {
    base: (override: string | undefined, titles: readonly string[]) => {
        profile: object;
        name: string;
        bindings: readonly AircraftCommandBinding[];
        id: string;
        defaults?: CompiledAircraft;
    } | null;
    definitions: Configuration['definitions'];
    incompletePhrases: ReadonlySet<string>;
    eligible: (profile: object, binding: AircraftCommandBinding) => boolean;
    normalizeFixedCommand: (definition: AircraftCommandDefinition, binding: AircraftCommandBinding | undefined, target: FixedCommand) => FixedCommand | null;
};
export declare function normalizeAircraftTitle(title: unknown): string;
export declare function readAircraft(file: string, separateOverrides?: Set<string>): Document;
export declare function validateAircraftDocument(data: unknown): Document;
export declare function compileAircraft(data: Document, compiler: AircraftControlCompiler, bundled?: boolean, reportIssue?: (error: Error) => void): CompiledAircraft;
export declare function listUserAircraftFiles(root: string): {
    folder: string;
    files: string[];
    canCreate: boolean;
};
declare class UserAircraft {
    private views;
    private readonly studios;
    private readonly titles;
    readonly profiles: {
        name: string;
        qualifiedId: string;
        simulator: string;
    }[];
    readonly issues: string[];
    aliases: CompiledAliases;
    get(profile: unknown): CompiledAircraft;
    studio(key: string): object;
    createView(plane: CompiledAircraft, aircraft?: LocalAircraft): object;
    select<T extends object>(base: T, key: string, title: unknown): T;
    load(root: string, compiler: AircraftControlCompiler, familyMembers: (key: string) => readonly string[]): void;
}
export declare const userAircraft: UserAircraft;
export {};
