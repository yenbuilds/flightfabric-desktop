/** The shared command vocabulary is neither an integration nor a profile source. */
export declare const SHARED_COMMANDS_FILE = "shared-commands.yaml";
/** Definition paths use forward slashes, including in the release manifest. */
export declare function isIntegrationDefinitionFile(file: string): boolean;
/** Both loaders use the same filename order regardless of filesystem enumeration order. */
export declare function readAircraftDefinitionFiles(directory: string): readonly string[];
