import type { AircraftIntegrationActionRoute, AircraftIntegrationNumberInput, BarometerControl } from '../integration-engine/integration-types.js';
type Ack = {
    ok?: boolean;
    sendId?: number;
    sendIds?: readonly number[];
};
type ExecutionRequest = {
    value?: number;
    isCurrent: () => boolean;
    capture: () => {
        raw: (id: string) => {
            value: unknown;
            updatedAt: unknown;
        };
        decoded: (id: string) => {
            observed: unknown;
            fresh: boolean;
            updatedAtMs: number;
        };
    } | null;
    sendEvent: (name: string, value: number) => Promise<Ack>;
    setNamedVar: (input: {
        name: string;
        unit: string;
        value: number;
    }) => Promise<Ack>;
    executeCode: (code: string) => Promise<Ack>;
    findException?: (ids: number[], since: number) => unknown;
    now?: () => number;
    sleep?: (ms: number) => Promise<unknown>;
};
type BarometerResult = {
    ok: boolean;
    code: string;
    error?: string;
    executionStarted?: boolean;
    noOp?: boolean;
    idempotent?: boolean;
    baro: {
        target: BarometerControl['target'];
        confirmedSides: string[];
    } & ({
        mode: 'std';
    } | {
        mode: 'qnh';
        unit: 'hPa' | 'inHg';
        value: number;
    });
};
export declare function resolveBarometerExecution(input: AircraftIntegrationNumberInput | undefined, route: AircraftIntegrationActionRoute): {
    requiresCalculatorTransport: boolean;
    execute: (request: ExecutionRequest) => Promise<BarometerResult>;
} | null;
export {};
