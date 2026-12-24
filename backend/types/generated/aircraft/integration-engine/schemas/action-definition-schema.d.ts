import type { AnySchema } from 'ajv';
import type { BarometerControl } from '../integration-types.js';
export declare const isBarometerControl: import("ajv").ValidateFunction<BarometerControl>;
export declare const fixedControlSchema: {
    type: string;
    additionalProperties: boolean;
    required: string[];
    properties: Record<string, AnySchema>;
};
export declare const mcduMinimumsDisplaySchema: {
    type: string;
    additionalProperties: boolean;
    required: string[];
    properties: Record<string, AnySchema>;
};
export declare const actionDefinitionSchema: AnySchema;
