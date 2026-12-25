import type { AircraftCommandBinding, AircraftCommandDefinition } from '../integration-engine/schemas/command-schema';
type Alias = {
    command: string;
    value?: boolean | string | number;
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
};
type Configuration = {
    id: string;
    bindings: readonly AircraftCommandBinding[];
    definitions: Readonly<Record<string, AircraftCommandDefinition>>;
};
type Aircraft = {
    key: string;
    name: string;
    titles: string[];
    profile: object;
    configuration: Configuration;
    controls: Map<string, LocalControl>;
    aliases: Record<string, Alias>;
};
type Compiler = {
    base: (override: string | undefined, titles: readonly string[]) => {
        profile: object;
        name: string;
        bindings: readonly AircraftCommandBinding[];
        id: string;
    } | null;
    definitions: Configuration['definitions'];
    speechPatterns: readonly string[];
    eligible: (profile: object, binding: AircraftCommandBinding) => boolean;
    normalizeAlias: (definition: AircraftCommandDefinition, binding: AircraftCommandBinding | undefined, alias: Alias) => Alias | null;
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
    aliases: Record<string, Alias>;
    get(profile: unknown): Aircraft;
    studio(key: string): object;
    select<T extends object>(base: T, key: string, title: unknown): T;
    load(root: string, compiler: Compiler): void;
}
export declare const userAircraft: UserAircraft;
export {};
