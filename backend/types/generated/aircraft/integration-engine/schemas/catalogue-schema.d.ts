import type { AircraftIntegrationDefinition } from '../integration-types.js';
export type IntegrationCatalogue = Readonly<{
    order: number;
}>;
export declare const catalogueSchema: {
    type: string;
    additionalProperties: boolean;
    required: string[];
    properties: Record<string, import("ajv").AnySchema>;
};
/** Optional on custom definitions; bundled catalogue entries opt in explicitly. */
export declare function assertIntegrationCatalogue(definition: AircraftIntegrationDefinition): void;
export declare function buildIntegrationCatalogue(input: readonly AircraftIntegrationDefinition[]): AircraftIntegrationDefinition[];
