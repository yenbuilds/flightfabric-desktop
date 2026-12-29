import { type AnySchema, type ValidateFunction } from 'ajv';
export declare const logicalIdSchema: {
    type: string;
    pattern: string;
};
export declare const adapterIdSchema: {
    type: string;
    pattern: string;
};
export declare const bundledProfileKeySchema: {
    type: string;
    pattern: string;
};
export declare const AIRCRAFT_DEFINITION_MAX_BYTES: number;
export declare function strictObject(properties: Record<string, AnySchema>, required?: string[]): {
    type: string;
    additionalProperties: boolean;
    required: string[];
    properties: Record<string, AnySchema>;
};
export declare function createDocumentValidator<T>(schema: AnySchema): ValidateFunction<T>;
export declare function validateDefinition<T>(data: unknown, validate: ValidateFunction<T>, dataVar: string): T;
/** Bound both the initial allocation and the descriptor read. User files must be independent regular files. */
export declare function readBundledDefinitionBytes(filePath: string, maxBytes: number, userFile?: boolean): Buffer;
/** Keep the BOM and exact line endings for revision checks in Preset Studio. */
export declare function readUserYamlText(filePath: string): string;
/** Local files always take the strict syntax tree path, even for JSON-shaped input. */
export declare function parseUserYamlDocument(text: string): import("yaml").Document.Parsed<import("yaml").Alias.Parsed, true> | import("yaml").Document.Parsed<import("yaml").Scalar.Parsed, true> | import("yaml").Document.Parsed<import("yaml").YAMLMap.Parsed<import("yaml").ParsedNode, import("yaml").ParsedNode>, true> | import("yaml").Document.Parsed<import("yaml").YAMLSeq.Parsed<import("yaml").ParsedNode>, true>;
export declare function readUserYaml(filePath: string): unknown;
/** Shared parsing boundary for bundled data. Tags, aliases and executable modules are never loaded. */
export declare function loadYamlDocument<T>(filePath: string, validate: ValidateFunction<T>, maxBytes?: number): T;
