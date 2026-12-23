export declare const NAV_RADIO_FIELDS: Set<string>;
export type NavRadioSample = {
    value: unknown;
    updatedAt: string | null;
};
export declare function captureNavRadios(samples: Record<string, NavRadioSample>, status: unknown, nowMs?: number, notBeforeMs?: number): {
    [k: string]: {
        installed: boolean;
        activeMhz: number;
        standbyMhz: number;
    };
};
type NavRadios = ReturnType<typeof captureNavRadios>;
declare const NAV_KNOB_STEPS: {
    readonly mhzDown: -20;
    readonly mhzUp: 20;
    readonly khzDown: -1;
    readonly khzUp: 1;
};
type NavOperation = keyof typeof NAV_KNOB_STEPS | 'swap' | 'setBothActive';
/** Resolve direct actions and command requests from the same trusted profile bindings. */
export declare function integrationNavIntent(bindings: Readonly<Record<string, unknown>> | undefined, actionId: unknown): {
    targets: readonly ["nav1", "nav2"];
    operation: "setBothActive";
} | {
    targets: ("nav1" | "nav2")[];
    operation: NavOperation;
};
/** Replace a single-field "changed" test with the expected receiver state.
 * Keep the route's primary field for command results and diagnostics. */
export declare function planIntegrationNavReadback(target: string, operation: NavOperation, value: unknown, before: NavRadios): {
    fieldId: string;
    expectedValue: number;
    capture(radios: NavRadios, samples: Record<string, NavRadioSample>): {
        fresh: boolean;
        observed: number;
        companionMatches: boolean;
        sequence: number;
        updatedAtMs: number;
    };
};
/** Both banks must be observed in the same receiver, even for a standby-only change. */
export declare function planNavRadioChange({ target, operation, value }: {
    target: string;
    operation: string;
    value?: unknown;
}, before: NavRadios): {
    ok: false;
    code: string;
    error: string;
    result?: undefined;
    matches?: undefined;
} | {
    ok: true;
    result: {
        noOp?: boolean;
        idempotent?: boolean;
        ok: boolean;
        code: string;
        confirmedValue: number;
    };
    matches(after: NavRadios, samples: Record<string, NavRadioSample>, dispatchedAtMs: number, deadlineMs?: number): boolean;
    code?: undefined;
    error?: undefined;
};
export {};
