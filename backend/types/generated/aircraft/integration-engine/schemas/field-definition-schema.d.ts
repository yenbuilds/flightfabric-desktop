/** X-Plane dataref and command names: slash-separated plugin paths. */
export declare const XPLANE_NAME_SCHEMA: {
    type: string;
    maxLength: number;
    pattern: string;
};
export declare const XPLANE_INDEX_SCHEMA: {
    type: string;
    minimum: number;
    maximum: number;
};
/** Existing read contracts; source selection and decoding stay in the shared runtime. */
export declare const fieldDefinitionSchema: {
    type: string;
    additionalProperties: boolean;
    required: string[];
    properties: Record<string, import("ajv").AnySchema>;
};
