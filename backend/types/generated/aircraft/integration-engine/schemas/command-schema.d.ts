import type { AircraftIntegrationDefinition } from '../integration-types.js';
export type AircraftCommandInput = Readonly<{
    kind: 'none';
} | {
    kind: 'boolean';
} | {
    kind: 'number';
    min: number;
    max: number;
    step: number;
    units: string;
    minimumSpokenDigits?: number;
} | {
    kind: 'enum';
    values: readonly string[];
    aliases?: Readonly<Record<string, string>>;
}>;
export type AircraftCommandSpeech = Readonly<{
    /** One complete spoken form shown beside a preset that takes a value. */
    example?: string;
    fixedInputs?: Readonly<Record<string, Readonly<{
        value: boolean;
    }>>>;
    /** Spoken spellings only. The command still requires a canonical selector value. */
    valueAliases?: Readonly<Record<string, string>>;
    hints?: readonly string[];
    patterns: readonly string[];
}>;
export type AircraftCommandDefinition = Readonly<{
    description?: string;
    group: string;
    id: string;
    indication?: CommandIndication;
    input: AircraftCommandInput;
    kind?: 'action' | 'preset';
    label: string;
    speech?: AircraftCommandSpeech;
}>;
/** A control request; an `aircraft-specific` request names an action of the active integration. */
export type AircraftCommandRequest = Readonly<{
    actionId?: string;
    control: string;
    operation: string;
    target?: string;
    value?: unknown;
}>;
export type AircraftCommandStep = Readonly<{
    label: string;
    request: AircraftCommandRequest;
    settleMs?: number;
}>;
export type AircraftCommandInputStep = Readonly<{
    label: string;
    request: AircraftCommandRequest;
    positions?: never;
}> | Readonly<{
    label: string;
    request?: never;
    positions: readonly Readonly<{
        from: number;
        request: AircraftCommandRequest;
    }>[];
}>;
export type AircraftCommandObservation = Readonly<{
    fieldId: string;
    expectedValue: boolean | string;
    label: string;
    inhibitsRequest?: boolean;
}>;
type CommandIndication = Readonly<{
    fields: readonly string[];
    states?: Readonly<Record<string, boolean | string>>;
    when?: Readonly<Record<string, boolean>>;
    exclusive?: readonly string[];
}>;
type CommandDial = Readonly<{
    field: string;
    round?: 'floor';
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
export type AircraftCommandBinding = Readonly<{
    commandId: string;
    msfsRadio?: true;
    label?: string;
    speech?: AircraftCommandSpeech;
    input?: AircraftCommandInput;
    brightnessFields?: readonly string[];
    /** Editable source commands for a derived lighting preset, for local Studio only. */
    presetTargets?: readonly Readonly<{
        command: string;
        value: number;
    }>[];
    switchFields?: readonly Readonly<{
        fieldId: string;
        label: string;
    }>[];
    observations?: readonly AircraftCommandObservation[];
    indication?: CommandIndication;
    dial?: CommandDial;
} & ({
    kind: 'fixed';
    request: AircraftCommandRequest;
} | {
    kind: 'input';
    inputKey: string;
    request: AircraftCommandRequest;
} | {
    kind: 'choice';
    choices: Readonly<Record<string, AircraftCommandRequest>>;
} | {
    kind: 'choice-sequence';
    description: string;
    choices: Readonly<Record<string, readonly AircraftCommandStep[]>>;
} | {
    kind: 'sequence';
    description: string;
    steps: readonly AircraftCommandStep[];
} | {
    kind: 'input-sequence';
    description: string;
    inputKey: string;
    steps: readonly AircraftCommandInputStep[];
})>;
export type AircraftCommandSet = Readonly<{
    /** Every command the app, voice control and toolbar can use, in catalogue order. */
    definitions: Readonly<Record<string, AircraftCommandDefinition>>;
    /** Simulator-generic bindings for aircraft without their own command list. */
    genericBindings: readonly AircraftCommandBinding[];
    /** An integration's authored bindings, or null when it has no `commands` section. */
    forIntegration(adapterId: string): Readonly<{
        defaults: 'none' | 'generic';
        bindings: readonly AircraftCommandBinding[];
    }> | null;
}>;
type Primitive = string | number | boolean;
type RequestData = string | Readonly<{
    action?: string;
    control?: string;
    operation?: string;
    target?: string;
    value?: Primitive;
}>;
type StepData = Readonly<{
    label: string;
    settleMs?: number;
    action?: string;
    control?: string;
    operation?: string;
    target?: string;
    value?: Primitive;
}>;
type BindingObject = Readonly<{
    action?: string;
    control?: string;
    operation?: string;
    target?: string;
    value?: Primitive;
    choices?: Readonly<Record<string, RequestData | readonly StepData[]>>;
    valueAliases?: AircraftCommandSpeech['valueAliases'];
    steps?: readonly StepData[];
    sameAs?: string;
    input?: AircraftCommandInput;
    description?: string;
    observations?: readonly AircraftCommandObservation[];
    indication?: CommandIndication;
    dial?: CommandDial;
}>;
type BindingData = string | BindingObject;
export type IntegrationCommands = Readonly<{
    defaults: 'none' | 'generic';
    bindings: Readonly<Record<string, BindingData>>;
}>;
type CommandDefinitionData = Readonly<{
    label: string;
    group?: string;
    indication?: CommandIndication;
    kind?: 'action' | 'preset';
    description?: string;
    input: AircraftCommandInput;
    speech?: AircraftCommandSpeech;
}>;
export type SharedCommandsDocument = Readonly<{
    schemaVersion: 1;
    commands: Readonly<Record<string, CommandDefinitionData>>;
    genericBindings: Readonly<Record<string, BindingData>>;
}>;
export declare const integrationCommandsSchema: {
    type: string;
    additionalProperties: boolean;
    required: string[];
    properties: Record<string, import("ajv").AnySchema>;
};
/** Read the shared vocabulary and generic bindings; the command set checks their references. */
export declare function loadSharedCommands(filePath: string): SharedCommandsDocument;
/**
 * Structure and references within one integration: its actions, fields and
 * other bindings. The vocabulary is checked when the command set is built.
 */
export declare function assertIntegrationCommands(definition: AircraftIntegrationDefinition): void;
/** Check every reference against the shared vocabulary and compile the runtime bindings once. */
export declare function createAircraftCommandSet(shared: SharedCommandsDocument, integrations: readonly AircraftIntegrationDefinition[]): AircraftCommandSet;
export {};
