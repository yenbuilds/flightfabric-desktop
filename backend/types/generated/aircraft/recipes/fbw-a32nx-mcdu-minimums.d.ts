import type { McduMinimumsRecipe } from './fbw-a32nx-mcdu-minimums-contract.js';
import type { AircraftIntegrationActionRoute } from '../integration-engine/integration-types.js';
export declare function readMcduMinimumsPage(raw: unknown, recipe: McduMinimumsRecipe): {
    title: string;
    scratchpad: string;
    fields: {
        [k: string]: string | boolean;
    };
};
export declare function executeMcduMinimums({ recipe, value, isCurrent, createSocket, timeoutMs, stepTimeoutMs, }: {
    recipe: McduMinimumsRecipe;
    value: unknown;
    isCurrent: () => boolean;
    createSocket?: () => any;
    timeoutMs?: number;
    stepTimeoutMs?: number;
}): Promise<{
    ok: boolean;
    code: string;
    error: string;
    executionStarted: boolean;
    noOp?: undefined;
    confirmedValue?: undefined;
} | {
    ok: boolean;
    noOp: boolean;
    confirmedValue: number;
    executionStarted: boolean;
    code?: undefined;
    error?: undefined;
} | {
    ok: boolean;
    confirmedValue: number;
    executionStarted: boolean;
    code?: undefined;
    error?: undefined;
    noOp?: undefined;
}>;
type MinimumsExecutionRequest = Omit<Parameters<typeof executeMcduMinimums>[0], 'recipe'>;
/** Public minimums result adapter for the validated MCDU minimums recipe. */
export declare function resolveMinimumsExecution(_adapterId: string, route: AircraftIntegrationActionRoute): {
    execute: (request: MinimumsExecutionRequest) => Promise<{
        ok: boolean;
        code: string;
        error: string;
        executionStarted: boolean;
        noOp?: undefined;
        confirmedValue?: undefined;
    } | {
        ok: boolean;
        noOp: boolean;
        confirmedValue: number;
        executionStarted: boolean;
        code?: undefined;
        error?: undefined;
    } | {
        ok: boolean;
        confirmedValue: number;
        executionStarted: boolean;
        code?: undefined;
        error?: undefined;
        noOp?: undefined;
    } | {
        code: string;
        ok: boolean;
        noOp: boolean;
        confirmedValue: number;
        executionStarted: boolean;
        error?: undefined;
    } | {
        code: string;
        ok: boolean;
        confirmedValue: number;
        executionStarted: boolean;
        error?: undefined;
        noOp?: undefined;
    }>;
};
export {};
