import type { AnySchema } from 'ajv';
export type LightingPresetGroup = Readonly<{
    actionId: string;
    label: string;
    fields: readonly string[];
    displays?: boolean;
    ambient?: boolean;
}>;
export declare const cockpitLightingGroupsSchema: AnySchema;
/** Presentation may refer only to actions and observations owned by this definition. */
export declare function hasValidCockpitLightingGroups(definition: {
    presentation?: {
        cockpitLightingGroups?: unknown;
    };
    actions: Readonly<Record<string, unknown>>;
    fields: Readonly<Record<string, unknown>>;
}): boolean;
/**
 * A multi-position cockpit light switch, such as a dome OFF/DIM/BRT switch,
 * that follows the flood/task and all-cockpit presets. It is not a percentage
 * dimmer: the preset value selects the last position whose `from` percentage
 * it reaches, and the switch stays out of the presets' brightness readings.
 */
export type LightingPresetSwitch = Readonly<{
    label: string;
    fieldId: string;
    positions: readonly Readonly<{
        value: string;
        actionId: string;
        from: number;
    }>[];
}>;
export declare const cockpitLightingSwitchesSchema: AnySchema;
/**
 * Each position must be a fixed action whose every route confirms that the
 * switch reached that position. Switches need a flood/task group to follow and
 * may not reuse a dimmer's field or action.
 */
export declare function hasValidCockpitLightingSwitches(definition: {
    presentation?: {
        cockpitLightingGroups?: unknown;
        cockpitLightingSwitches?: unknown;
    };
    actions: Readonly<Record<string, unknown>>;
    fields: Readonly<Record<string, unknown>>;
}): boolean;
