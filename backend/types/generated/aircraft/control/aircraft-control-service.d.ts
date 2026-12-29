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
    defaults: ({
        id: string;
        steps: readonly Readonly<{
            command: string;
            value: number;
        }>[];
    } | {
        id: string;
        steps: {
            command: string;
        }[];
    })[];
    personalAliases: Record<string, ({
        command: string;
        value?: boolean | string | number;
    } | {
        command: null;
    }) & {
        priority?: number;
    }>;
};
export declare function buildPanelDesignCatalogue(profile: GenericRecord): {
    configurationId: string;
    commands: {
        id: string;
        label: string;
        group: string;
        kind: "action" | "preset";
        input: import("../integration-engine/schemas/command-schema").AircraftCommandInput;
    }[];
};
export {};
