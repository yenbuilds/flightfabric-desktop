type GenericRecord = Record<string, any>;
export declare function buildPresetDesignCatalogue(profile: GenericRecord): {
    configurationId: string;
    commands: {
        msfsRadio?: true;
        id: string;
        label: string;
        group: string;
        kind: "action" | "preset";
        input: import("../integration-engine/schemas/command-schema").AircraftCommandInput;
        description: string;
        speech: Readonly<{
            example?: string;
            fixedInputs?: Readonly<Record<string, Readonly<{
                value: boolean;
            }>>>;
            valueAliases?: Readonly<Record<string, string>>;
            hints?: readonly string[];
            patterns: readonly string[];
        }>;
    }[];
};
export declare function buildPanelDesignCatalogue(profile: GenericRecord): {
    configurationId: string;
    commands: {
        msfsRadio?: true;
        id: string;
        label: string;
        group: string;
        kind: "action" | "preset";
        input: import("../integration-engine/schemas/command-schema").AircraftCommandInput;
        description: string;
        speech: Readonly<{
            example?: string;
            fixedInputs?: Readonly<Record<string, Readonly<{
                value: boolean;
            }>>>;
            valueAliases?: Readonly<Record<string, string>>;
            hints?: readonly string[];
            patterns: readonly string[];
        }>;
    }[];
};
export {};
