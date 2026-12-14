/** The shared command vocabulary: listed and packaged with the definitions, but neither an integration nor a profile source. */
export declare const SHARED_COMMANDS_FILE = "shared-commands.yaml";
/** Integration documents; profile-only documents start with `profile-`. */
export declare function isIntegrationDefinitionFile(file: string): boolean;
/** One bounded release-owned file list serves both integration and profile discovery. */
export declare function readAircraftDefinitionFiles(directory: string): readonly string[];
