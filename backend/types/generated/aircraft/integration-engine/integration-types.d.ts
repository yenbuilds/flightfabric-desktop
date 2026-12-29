import type { IntegrationBehavior } from './schemas/behavior-schema.js';
import type { IntegrationCatalogue } from './schemas/catalogue-schema.js';
import type { IntegrationCommands } from './schemas/command-schema.js';
import type { LightingPresetGroup, LightingPresetSwitch } from './schemas/cockpit-lighting-schema.js';
import type { McduMinimumsRecipe } from '../recipes/fbw-a32nx-mcdu-minimums-contract.js';
import type { AircraftControlDefaults } from '../control/user-aircraft.js';
export type AircraftIntegrationPrimitive = string | number | boolean;
export type AircraftIntegrationDecoder = Readonly<{
    type: 'squawk-bco16';
} | {
    type: 'number';
    offset?: number;
    precision?: number;
    scale?: number;
    /** Exact raw numeric values published by the aircraft as unavailable sentinels. */
    unavailableValues?: readonly number[];
} | {
    type: 'boolean';
    falseValues: readonly AircraftIntegrationPrimitive[];
    trueValues: readonly AircraftIntegrationPrimitive[];
} | {
    type: 'enum';
    values: Readonly<Record<string, AircraftIntegrationPrimitive>>;
    /** Disjoint, inclusive numeric intervals; gaps and unknown values remain unavailable. */
    numberRanges?: readonly Readonly<{
        min: number;
        max: number;
        value: AircraftIntegrationPrimitive;
    }>[];
}>;
export type AircraftIntegrationReadRoute = Readonly<{
    type: 'lvar';
    name: string;
    unit: string;
} | {
    type: 'simvar';
    name: string;
    unit: string;
} | {
    type: 'input-event';
    name: string;
} | {
    type: 'sdk';
    adapter: string;
    path: string;
} | {
    /** X-Plane Web API dataref; index selects one element of an array dataref. */
    type: 'xplane-dataref';
    name: string;
    index?: number;
}>;
export type AircraftIntegrationFieldSource = Readonly<{
    decode: AircraftIntegrationDecoder;
    route: AircraftIntegrationReadRoute;
}>;
export type AircraftIntegrationField = Readonly<{
    id: string;
    /** Ordered candidates; the loader compiles the first supported binding. */
    sources: readonly AircraftIntegrationFieldSource[];
}>;
export type AircraftIntegrationReadback = Readonly<{
    /** Stable, transport-independent field used for confirmation. */
    fieldId: string;
    timeoutMs: number;
    /** Require an independently dated field sample, including advancement after dispatch. */
    freshness?: 'field';
    /** Accept the value only after a fresh independent field says the selector has settled. */
    readyWhen?: Readonly<{
        fieldId: string;
        expectedValue: AircraftIntegrationPrimitive;
        freshness: 'field';
    }>;
} & ({
    expectedValue: AircraftIntegrationPrimitive;
} | {
    /** Confirm against the adapter-validated logical number supplied by the client. */
    expectedInput: true;
} | {
    /** Confirm a momentary/rotary control by requiring a newer, different value. */
    confirmation: 'changed';
})>;
export type AircraftIntegrationNumberInput = Readonly<{
    max: number;
    min: number;
    step: number;
    type: 'number';
}>;
export type AircraftIntegrationInputValue = Readonly<{
    encoding?: 'frequency-bcd16' | 'squawk-bco16';
    offset?: number;
    round?: 'nearest';
    scale?: number;
    source: 'input';
}>;
export type AircraftIntegrationSdkInputValue = AircraftIntegrationInputValue;
type MobiFlightCalculatorActionRouteBase = Readonly<{
    id: string;
    transport: 'mobiflight-calculator';
}>;
type RequestAcknowledgement = Readonly<{
    /** Accept the interaction without inferring its eventual aircraft outcome. */
    confirmation: 'transport-acknowledged';
    readback?: never;
    readbacks?: never;
}>;
export type AircraftIntegrationActionPrecondition = Readonly<{
    freshness?: 'field';
    expectedValue: AircraftIntegrationPrimitive;
    fieldId: string;
}>;
/** Conditions that must remain true throughout a control transaction. */
export type AircraftIntegrationActionCondition = (Readonly<{
    failureHint?: string;
}> & ((AircraftIntegrationActionPrecondition & Readonly<{
    freshness: 'field';
}>) | Readonly<{
    fieldId: string;
    freshness: 'field';
    min: number;
    max: number;
}>));
type BarometerTarget = Readonly<{
    target: 'captain' | 'firstOfficer' | 'both';
    operation: 'qnhHpa' | 'qnhInHg' | 'std';
}>;
export type BarometerControl = BarometerTarget & Readonly<{
    freshnessMs: number;
} & ({
    adjustment: 'detents';
    totalTimeoutMs: number;
    maxSteps?: number;
} | {
    adjustment: 'absolute';
    maxPushes?: number;
    modes: Readonly<{
        std: number;
        qnh: number;
        qfe: number;
    }>;
    display: Readonly<{
        std: number;
        hpa: number;
        inhg: number;
    }>;
})>;
export type MobiFlightCalculatorActionRoute = (MobiFlightCalculatorActionRouteBase & Readonly<{
    mode: 'barometer';
    baro: BarometerControl;
    codes: readonly string[];
    readback?: never;
    readbacks: readonly AircraftIntegrationReadback[];
}>) | (MobiFlightCalculatorActionRouteBase & Readonly<{
    /** One fixed, adapter-owned calculator expression. */
    code: string;
    mode?: 'single';
}> & Readonly<{
    readback: AircraftIntegrationReadback;
    readbacks?: never;
} | {
    /** Every readback must confirm after the calculator expression. */
    readback?: never;
    readbacks: readonly AircraftIntegrationReadback[];
}>) | (MobiFlightCalculatorActionRouteBase & Readonly<{
    /** Physical-button press/release expressions executed once, in order. */
    delayMs: number;
    mode: 'pulse';
    precondition?: AircraftIntegrationActionPrecondition;
}> & (Readonly<{
    pressCode: string;
    releaseCode: string;
    pulses?: never;
}> | Readonly<{
    /** Select exactly one trusted button from fresh state, retaining its release. */
    pulses: readonly Readonly<{
        when: readonly AircraftIntegrationActionPrecondition[];
        pressCode: string;
        releaseCode: string;
    }>[];
    pressCode?: never;
    releaseCode?: never;
}>) & (RequestAcknowledgement | Readonly<{
    confirmation?: never;
}> & (Readonly<{
    readback: AircraftIntegrationReadback;
    readbacks?: never;
}> | Readonly<{
    readback?: never;
    readbacks: readonly AircraftIntegrationReadback[];
}>))) | (MobiFlightCalculatorActionRouteBase & Readonly<{
    /** Readback-paced trusted increments/decrements toward a bounded numeric target. */
    circular?: true;
    decreaseCode: string;
    increaseCode: string;
    maxSteps: number;
    mode: 'step-to-target';
    /** Establish the required selector scale, then confirm it before rotating. */
    prepareCode?: string;
    precondition?: AircraftIntegrationActionPrecondition;
    /**
     * One code that moves `{steps}` detents at once, bounded by maxBatchSteps;
     * both codes or neither. Every batch still lands on an exact readback
     * before the next is sent.
     */
    batchDecreaseCode?: string;
    batchIncreaseCode?: string;
    maxBatchSteps?: number;
    /**
     * Written once per encoder and aircraft before its first movement. A fresh
     * encoder's first touch is otherwise unpredictable (Fenix: a first click
     * moved the heading 89 degrees, or nothing at all).
     */
    primeCode?: string;
    readback: AircraftIntegrationReadback;
    readbacks?: never;
}>);
export type InputEventActionRoute = Readonly<{
    id: string;
    precondition?: AircraftIntegrationActionPrecondition;
    transport: 'input-event';
}> & (Readonly<{
    inputEvent: string;
    value: number;
    events?: never;
}> & (Readonly<{
    readback: AircraftIntegrationReadback;
    readbacks?: never;
}> | Readonly<{
    readback?: never;
    /** A shared selector can control several independently confirmed outputs. */
    readbacks: readonly AircraftIntegrationReadback[];
}>) | Readonly<{
    inputEvent?: never;
    value?: never;
    /** Bounded, fixed native writes under one control lock, with no retry. */
    events: readonly Readonly<{
        inputEvent: string;
        value: number;
    }>[];
    readback?: never;
    /** Every independently dated field must confirm; acknowledgement is dispatch only. */
    readbacks: readonly AircraftIntegrationReadback[];
}>);
export type LvarActionRoute = Readonly<{
    id: string;
    lvar: string;
    readback: AircraftIntegrationReadback;
    transport: 'lvar';
    unit: string;
    value: boolean | number;
}>;
export type SimConnectSequenceOperation = Readonly<{
    inputValue?: AircraftIntegrationInputValue;
    name: string;
    /** Adapter-owned secondary parameters, optionally filled from bounded input. */
    parameters?: readonly (number | AircraftIntegrationInputValue)[];
    /** Complete an accepted press on this aircraft even if the panel closes. */
    release?: true;
    type: 'event';
    value?: number;
} | {
    inputValue?: AircraftIntegrationInputValue;
    name: string;
    type: 'lvar';
    unit: string;
    value?: boolean | number;
} | {
    milliseconds: number;
    type: 'delay';
} | {
    name: string;
    type: 'simvar';
    unit: string;
    value: boolean | number;
}>;
/** Select STD on active EFIS panels, skipping sides already at standard pressure. */
export type EfisStdSelection = Readonly<{
    freshnessMs: number;
    targets: readonly Readonly<{
        id: string;
        operationIndex: number;
        prerequisiteFieldIds: readonly string[];
        readbackFieldId: string;
    }>[];
}>;
type SimConnectSequenceActionRouteBase = Readonly<{
    id: string;
    /** Compatibility events that still require matching SDK data connectivity. */
    requiredSdkAdapter?: string;
    /** Confirmed radio transaction; tuning is verified before an optional single swap. */
    comRadio?: Readonly<{
        index: 1 | 2;
        operation: 'setStandby' | 'swap' | 'switchTo';
    }>;
    /** Barometer transaction with independent confirmation per side. */
    baro?: BarometerControl | (BarometerTarget & {
        operation: 'std';
    });
    /** Each selected side has an active-panel prerequisite and its own STD readback. */
    efisStdSelection?: EfisStdSelection;
    operations: readonly SimConnectSequenceOperation[];
    /** Confirm the configured control resolution before sending its target. */
    prepareEvent?: Readonly<{
        name: string;
        value: number;
    }>;
    precondition?: AircraftIntegrationActionPrecondition;
    transport: 'simconnect-sequence';
}>;
export type SimConnectSequenceActionRoute = SimConnectSequenceActionRouteBase & Readonly<{
    /** The sidecar accepted every fixed operation; cockpit state is not inferred. */
    confirmation: 'transport-acknowledged';
    readback?: never;
    readbacks?: never;
} | {
    confirmation?: never;
    readback: AircraftIntegrationReadback;
    readbacks?: never;
} | {
    /** Every readback must confirm before the coordinated write succeeds. */
    confirmation?: never;
    readback?: never;
    readbacks: readonly AircraftIntegrationReadback[];
}>;
export type SdkActionRoute = Readonly<{
    adapter: string;
    command: string;
    id: string;
    inputValue?: AircraftIntegrationSdkInputValue;
    transport: 'sdk';
    value?: AircraftIntegrationPrimitive;
    /** Same trusted SDK event sent in order, for momentary press/release controls. */
    values?: readonly AircraftIntegrationPrimitive[];
}> & (RequestAcknowledgement | Readonly<{
    confirmation?: never;
    readback: AircraftIntegrationReadback;
}>);
type ObservedRoute = Readonly<{
    confirmation?: never;
    readback: AircraftIntegrationReadback;
    readbacks?: never;
} | {
    confirmation?: never;
    readback?: never;
    readbacks: readonly AircraftIntegrationReadback[];
}>;
/**
 * Bring a selector into the state a route requires before it moves, such as
 * the altitude increment or a dashed window's first touch. It runs only when
 * a fresh readback differs from its expected value, and must then confirm.
 */
export type XPlaneRoutePreparation = Readonly<{
    readback: AircraftIntegrationReadback & Readonly<{
        expectedValue: AircraftIntegrationPrimitive;
    }>;
} & ({
    command: string;
    dataref?: never;
} | {
    command?: never;
    dataref: string;
    index?: number;
    value: number;
})>;
export type XPlaneCommandActionRoute = Readonly<{
    id: string;
    transport: 'xplane-command';
}> & ((Readonly<{
    command: string;
    mode?: 'single';
    /**
     * Hold the button this long, in milliseconds. Some aircraft scan a
     * push-button once a frame and miss a press that starts and ends at once.
     */
    holdMs?: number;
}> & (RequestAcknowledgement | ObservedRoute)) | Readonly<{
    /** Readback-paced knob commands toward a bounded numeric target. */
    mode: 'step-to-target';
    increaseCommand: string;
    decreaseCommand: string;
    maxSteps: number;
    /** Commands sent in one batch before the readback is checked. */
    maxBatchSteps?: number;
    circular?: true;
    prepare?: XPlaneRoutePreparation;
    readback: AircraftIntegrationReadback;
    readbacks?: never;
}>);
export type XPlaneDatarefActionRoute = Readonly<{
    id: string;
    transport: 'xplane-dataref';
    dataref: string;
    index?: number;
}> & Readonly<{
    value: number;
    inputValue?: never;
    prepare?: never;
} | {
    value?: never;
    inputValue: Readonly<{
        source: 'input';
        scale?: number;
        offset?: number;
        round?: 'nearest';
    }>;
    /** A switch the aircraft needs before it takes the written value exactly. */
    prepare?: XPlaneRoutePreparation;
}> & ObservedRoute;
export type AircraftIntegrationActionRoute = Readonly<{
    id: string;
    transport: 'simbridge-mcdu';
    target: 'baro' | 'radio';
    mcduMinimums: McduMinimumsRecipe;
    readback?: never;
}> | MobiFlightCalculatorActionRoute | InputEventActionRoute | LvarActionRoute | SimConnectSequenceActionRoute | SdkActionRoute | XPlaneCommandActionRoute | XPlaneDatarefActionRoute;
export type AircraftIntegrationTransport = AircraftIntegrationActionRoute['transport'];
/** Opaque selection safe to pass between backend orchestration layers. */
export type AircraftIntegrationRouteSelection = Readonly<{
    actionId: string;
    adapterId: string;
    routeId: string;
    transport: AircraftIntegrationTransport;
}>;
export type AircraftIntegrationAction = Readonly<{
    guard: Readonly<{
        cooldownMs: number;
        groupId: string;
        retry: 'never';
        /**
         * False when the confirmation field alone cannot prove the full requested
         * selector state (for example, strobe output while AUTO is selected).
         */
        skipIfSatisfied?: boolean;
        /** Any fresh matching observation suppresses dispatch; absent data is unknown. */
        skipWhen?: readonly AircraftIntegrationActionPrecondition[];
        /** Fresh mode/power/domain checks, including before a same-state no-op. */
        requires?: readonly AircraftIntegrationActionCondition[];
    }>;
    id: string;
    input?: AircraftIntegrationNumberInput;
    /** Ordered by preference; runtime support determines the selected route. */
    routes: readonly AircraftIntegrationActionRoute[];
    verification: 'untested' | 'partial' | 'verified';
}>;
export type AircraftIntegrationDefinition = Readonly<{
    /** Numbered simulator banks, scoped independently of the adapter's other variants. */
    msfsRadioBanks?: Readonly<{
        profiles: readonly string[];
        com: boolean;
        nav: boolean;
    }>;
    behavior?: IntegrationBehavior;
    catalogue?: IntegrationCatalogue;
    /** Command bindings to this integration's actions; see shared-commands.yaml. */
    commands?: IntegrationCommands;
    /** Single-profile lighting controls using the restricted control document format. */
    controlDefaults?: AircraftControlDefaults;
    actions: Readonly<Record<string, AircraftIntegrationAction>>;
    aircraft: Readonly<{
        family: string;
        vendor: string;
    }>;
    fields: Readonly<Record<string, AircraftIntegrationField>>;
    id: string;
    presentation: Readonly<{
        templateId: string;
        /** Preferred concrete profile for Studio when this integration covers several variants. */
        studioProfileKey?: string;
        /** Existing, single-profile percent controls for Day and Night cockpit. */
        directLighting?: Readonly<{
            cockpit: readonly string[];
            flood?: readonly string[];
            displays?: readonly string[];
        }>;
        cockpitLightingGroups?: readonly LightingPresetGroup[];
        cockpitLightingSwitches?: readonly LightingPresetSwitch[];
    }>;
    /** Exact profile keys allowed to activate this trusted executable mapping. */
    trustedProfileKeys: readonly string[];
}>;
export type ResolveAircraftIntegrationContext = Readonly<{
    profileKey?: unknown;
}>;
export type ResolveAircraftIntegrationActionContext = Readonly<{
    actionId?: unknown;
    adapterId?: unknown;
    profileKey?: unknown;
}>;
export type ResolveAircraftIntegrationRouteContext = ResolveAircraftIntegrationActionContext & Readonly<{
    routeId?: unknown;
}>;
export {};
