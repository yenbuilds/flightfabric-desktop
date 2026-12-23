import type { AircraftIntegrationDefinition } from '../integration-types.js';
type OverlayInput = {
    key: string;
    allowed: number[];
} | {
    key: string;
    min: number;
    max: number;
    coerceNumber?: boolean;
};
export type LightingOverlayRecipe = {
    snapshotStatus: string;
    freshnessMs: number;
    futureToleranceMs: number;
    inputs: Record<string, OverlayInput>;
    outputs: Record<string, {
        any: {
            input: string;
            equals: number;
        }[];
    }>;
};
export type IntegrationBehavior = {
    keyEventPolicy?: {
        eventGroups: Record<string, string>;
        cooldownMs: number;
        inFlightError: string;
        cooldownError: string;
    };
    readbackFailureHints?: {
        actionPrefix: string;
        text: string;
    }[];
    lightingOverlay?: LightingOverlayRecipe;
    spoilerLever?: {
        armedField: string;
        positionField: string;
        fullDetent: number;
        freshnessMs: number;
    };
};
export declare const integrationBehaviorSchema: {
    type: string;
    additionalProperties: boolean;
    required: string[];
    properties: Record<string, import("ajv").AnySchema>;
};
/** Shared metadata validation also covers definitions registered without the YAML loader. */
export declare function assertIntegrationBehavior(definition: AircraftIntegrationDefinition): void;
export {};
