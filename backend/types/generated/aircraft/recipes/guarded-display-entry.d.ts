import type { GuardedDisplayEntryRecipe } from './guarded-display-entry-contract.js';
import type { AircraftIntegrationActionRoute } from '../integration-engine/types.js';
export declare function readDisplayEntryPage(raw: unknown, recipe: GuardedDisplayEntryRecipe): {
    title: string;
    scratchpad: string;
    fields: {
        [k: string]: string | boolean;
    };
};
/** Guarded, observed text entry. Never navigate, clear pilot input or retry a key. */
export declare function executeGuardedDisplayEntry({ recipe, value, isCurrent, createSocket, timeoutMs, stepTimeoutMs, }: {
    recipe: GuardedDisplayEntryRecipe;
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
type MinimumsExecutionRequest = Omit<Parameters<typeof executeGuardedDisplayEntry>[0], 'recipe'>;
/** Public minimums result adapter for the registry-validated display-entry recipe. */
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
