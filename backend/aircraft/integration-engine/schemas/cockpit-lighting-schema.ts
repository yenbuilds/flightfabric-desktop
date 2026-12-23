// Validate cockpit lighting groups, switches and their integration references.
import type { AnySchema } from 'ajv';
import { logicalIdSchema } from '../yaml-reader.js';

export type LightingPresetGroup = Readonly<{
  actionId: string;
  label: string;
  fields: readonly string[];
  displays?: boolean;
  ambient?: boolean;
}>;

export const cockpitLightingGroupsSchema: AnySchema = {
  type: 'array', minItems: 1, maxItems: 32,
  items: {
    type: 'object', additionalProperties: false, required: ['actionId', 'label', 'fields'],
    properties: {
      actionId: logicalIdSchema,
      label: { type: 'string', minLength: 1, maxLength: 160 },
      fields: { type: 'array', minItems: 1, maxItems: 32, uniqueItems: true, items: logicalIdSchema },
      displays: { type: 'boolean' },
      ambient: { type: 'boolean' },
    },
  },
};

/** Presentation may refer only to actions and observations owned by this definition. */
export function hasValidCockpitLightingGroups(definition: {
  presentation?: { cockpitLightingGroups?: unknown };
  actions: Readonly<Record<string, unknown>>;
  fields: Readonly<Record<string, unknown>>;
}): boolean {
  const groups = definition.presentation?.cockpitLightingGroups;
  if (groups === undefined) return true;
  if (!Array.isArray(groups) || groups.length < 1 || groups.length > 32) return false;
  const actionIds = new Set<string>();
  return groups.every(group => {
    if (!group || typeof group !== 'object' || Array.isArray(group)
      || Object.keys(group).some(key => !['actionId', 'label', 'fields', 'displays', 'ambient'].includes(key))
      || typeof group.actionId !== 'string' || !Object.hasOwn(definition.actions, group.actionId)
      || actionIds.has(group.actionId)
      || typeof group.label !== 'string' || !group.label.length || group.label.length > 160
      || (group.displays !== undefined && typeof group.displays !== 'boolean')
      || (group.ambient !== undefined && typeof group.ambient !== 'boolean')
      || (group.displays === true && group.ambient === true)
      || !Array.isArray(group.fields) || group.fields.length < 1 || group.fields.length > 32
      || new Set(group.fields).size !== group.fields.length
      || group.fields.some(fieldId => typeof fieldId !== 'string' || !Object.hasOwn(definition.fields, fieldId))) return false;
    actionIds.add(group.actionId);
    return true;
  });
}

/**
 * A multi-position cockpit light switch, such as a dome OFF/DIM/BRT switch,
 * that follows the flood/task and all-cockpit presets. It is not a percentage
 * dimmer: the preset value selects the last position whose `from` percentage
 * it reaches, and the switch stays out of the presets' brightness readings.
 */
export type LightingPresetSwitch = Readonly<{
  label: string;
  fieldId: string;
  positions: readonly Readonly<{ value: string; actionId: string; from: number }>[];
}>;

export const cockpitLightingSwitchesSchema: AnySchema = {
  type: 'array', minItems: 1, maxItems: 8,
  items: {
    type: 'object', additionalProperties: false, required: ['label', 'fieldId', 'positions'],
    properties: {
      label: { type: 'string', minLength: 1, maxLength: 160 },
      fieldId: logicalIdSchema,
      positions: {
        type: 'array', minItems: 2, maxItems: 8,
        items: {
          type: 'object', additionalProperties: false, required: ['value', 'actionId', 'from'],
          properties: {
            value: { type: 'string', minLength: 1, maxLength: 64 },
            actionId: logicalIdSchema,
            from: { type: 'integer', minimum: 0, maximum: 100 },
          },
        },
      },
    },
  },
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/**
 * Each position must be a fixed action whose every route confirms that the
 * switch reached that position. Switches need a flood/task group to follow and
 * may not reuse a dimmer's field or action.
 */
export function hasValidCockpitLightingSwitches(definition: {
  presentation?: { cockpitLightingGroups?: unknown; cockpitLightingSwitches?: unknown };
  actions: Readonly<Record<string, unknown>>;
  fields: Readonly<Record<string, unknown>>;
}): boolean {
  const switches = definition.presentation?.cockpitLightingSwitches;
  if (switches === undefined) return true;
  const groups = definition.presentation?.cockpitLightingGroups;
  if (!Array.isArray(switches) || switches.length < 1 || switches.length > 8
    || !Array.isArray(groups) || !groups.some(group => isRecord(group) && group.ambient === true)) return false;
  const usedFields = new Set(groups.flatMap(group => (isRecord(group) && Array.isArray(group.fields) ? group.fields : [])));
  const usedActions = new Set(groups.map(group => (isRecord(group) ? group.actionId : undefined)));
  return switches.every(item => {
    if (!isRecord(item) || Object.keys(item).some(key => !['label', 'fieldId', 'positions'].includes(key))
      || typeof item.label !== 'string' || !item.label.length || item.label.length > 160
      || typeof item.fieldId !== 'string' || !Object.hasOwn(definition.fields, item.fieldId) || usedFields.has(item.fieldId)
      || !Array.isArray(item.positions) || item.positions.length < 2 || item.positions.length > 8) return false;
    const fieldId = item.fieldId;
    usedFields.add(fieldId);
    const values = new Set<string>();
    return item.positions.every((position, index, positions) => {
      if (!isRecord(position) || Object.keys(position).some(key => !['value', 'actionId', 'from'].includes(key))
        || typeof position.value !== 'string' || !position.value.length || position.value.length > 64 || values.has(position.value)
        || !Number.isInteger(position.from) || Number(position.from) < 0 || Number(position.from) > 100
        || (index === 0 ? position.from !== 0 : Number(position.from) <= Number((positions[index - 1] as Record<string, unknown>)?.from))
        || typeof position.actionId !== 'string' || usedActions.has(position.actionId)) return false;
      const action = definition.actions[position.actionId];
      if (!isRecord(action) || action.input !== undefined || !Array.isArray(action.routes) || !action.routes.length
        || !action.routes.every(route => {
          if (!isRecord(route)) return false;
          const readbacks = Array.isArray(route.readbacks) ? route.readbacks : [route.readback];
          return readbacks.some(readback => isRecord(readback)
            && readback.fieldId === fieldId && readback.expectedValue === position.value);
        })) return false;
      values.add(position.value);
      usedActions.add(position.actionId);
      return true;
    });
  });
}
