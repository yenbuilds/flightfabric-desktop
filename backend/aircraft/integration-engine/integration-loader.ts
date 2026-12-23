// Load one integration, validate its document structure and check its field and action references.
import type { AircraftIntegrationAction, AircraftIntegrationDefinition, AircraftIntegrationPrimitive, AircraftIntegrationReadback } from './integration-types.js';
import { actionDefinitionSchema, fixedControlSchema } from './schemas/action-definition-schema.js';
import { fieldDefinitionSchema } from './schemas/field-definition-schema.js';
import { integrationBehaviorSchema } from './schemas/behavior-schema.js';
import { catalogueSchema } from './schemas/catalogue-schema.js';
import { cockpitLightingGroupsSchema, cockpitLightingSwitchesSchema } from './schemas/cockpit-lighting-schema.js';
import { integrationCommandsSchema } from './schemas/command-schema.js';
import { adapterIdSchema, AIRCRAFT_DEFINITION_MAX_BYTES, bundledProfileKeySchema, createDocumentValidator, loadYamlDocument, logicalIdSchema, strictObject, validateDefinition } from './yaml-reader.js';
export { AIRCRAFT_DEFINITION_MAX_BYTES } from './yaml-reader.js';

const { defineAircraftIntegration } = require('./integration-registry') as {
  defineAircraftIntegration: (definition: AircraftIntegrationDefinition) => AircraftIntegrationDefinition;
};

type AuthoredIntegration = Omit<AircraftIntegrationDefinition, 'actions'> & {
  actions: Record<string, Record<string, unknown>>;
};
type FixedControl = Pick<AircraftIntegrationAction, 'guard' | 'verification'> & {
  routePrefix?: string;
  routeSuffix?: string;
  write: { via: string | string[] } & Record<string, unknown>;
  readback: Pick<AircraftIntegrationReadback, 'fieldId' | 'timeoutMs' | 'freshness' | 'readyWhen'>;
  settings: { name: string; value: number; expected: AircraftIntegrationPrimitive }[];
};
const MAX_ACTIONS = 4096;
const validateControl = createDocumentValidator<FixedControl>(fixedControlSchema);
const validateAction = createDocumentValidator<AircraftIntegrationAction>(actionDefinitionSchema);

function fixedRoutes(control: FixedControl, actionId: string, setting: FixedControl['settings'][number]) {
  const { routePrefix, routeSuffix, write } = control;
  const { via, ...target } = write;
  const { fieldId, ...timing } = control.readback;
  const { value, expected } = setting;
  const readback = { fieldId, expectedValue: expected, ...timing };
  if (via === 'xplane-dataref') {
    if (routePrefix || routeSuffix) throw new Error(`${actionId}: X-Plane dataref route ID is fixed`);
    return [{ id: via, transport: via, ...target, value, readback }];
  }
  if (!routePrefix) throw new Error(`${actionId}: missing routePrefix`);
  const base = `${routePrefix}.${actionId}`;
  // The schema permits exactly one fallback pair, writing the same numeric LVAR.
  if (Array.isArray(via)) {
    if (routeSuffix) throw new Error(`${actionId}: paired LVAR route suffixes are fixed`);
    return [
      { id: `${base}.mobiflight`, transport: via[0], code: `${value} (>${target.lvar}, ${target.unit})`, readback },
      { id: `${base}.lvar`, transport: via[1], ...target, value, readback },
    ];
  }
  const id = routeSuffix ? `${base}.${routeSuffix}` : base;
  if (via === 'simconnect-sequence') {
    const { parameters, ...operation } = target;
    const operations = [{ ...operation, value, ...(parameters ? { parameters } : {}) }];
    return [{ id, transport: via, operations, readback }];
  }
  return [{ id, transport: via, ...target, value, readback }];
}

function expandActions(authored: AuthoredIntegration['actions']): AircraftIntegrationDefinition['actions'] {
  const actions = new Map<string, AircraftIntegrationAction>();
  function add(id: string, action: unknown) {
    if (actions.has(id)) throw new Error(`duplicate action "${id}"`);
    if (actions.size >= MAX_ACTIONS) throw new Error(`more than ${MAX_ACTIONS} actions`);
    actions.set(id, validateDefinition(action, validateAction, `definition/integration/actions/${id}`));
  }
  for (const [key, entry] of Object.entries(authored)) {
    if (!Object.hasOwn(entry, 'settings')) {
      add(key, entry);
      continue;
    }
    const control = validateDefinition(entry, validateControl, `definition/integration/actions/${key}`);
    if (new Set(control.settings.map(setting => setting.value)).size !== control.settings.length) {
      throw new Error(`${key}: fixed settings must use distinct write values`);
    }
    // Keep the authored order of guard, routes and verification in catalogue fingerprints.
    for (const setting of control.settings) {
      const id = `${key}.${setting.name}`;
      const action: Record<string, unknown> = { id };
      for (const field of Object.keys(control)) {
        if (field === 'guard' || field === 'verification') action[field] = control[field];
        if (field === 'write') action.routes = fixedRoutes(control, id, setting);
      }
      add(id, action);
    }
  }
  return Object.fromEntries(actions);
}

const trustedProfileKey = { type: 'string', pattern: '^[a-z0-9][a-z0-9-]*/[a-z0-9][a-z0-9-]*/[a-z0-9][a-z0-9-]*(?![\\s\\S])' };
const definitionSchema = strictObject({
  id: adapterIdSchema,
  aircraft: strictObject({ vendor: { type: 'string', minLength: 1 }, family: { type: 'string', minLength: 1 } }),
  trustedProfileKeys: { type: 'array', minItems: 1, uniqueItems: true, items: trustedProfileKey },
  msfsRadioBanks: strictObject({
    profiles: { type: 'array', minItems: 1, uniqueItems: true, items: bundledProfileKeySchema },
    com: { type: 'boolean' }, nav: { type: 'boolean' },
  }),
  presentation: strictObject({ templateId: adapterIdSchema, cockpitLightingGroups: cockpitLightingGroupsSchema,
    cockpitLightingSwitches: cockpitLightingSwitchesSchema }, ['templateId']),
  commands: integrationCommandsSchema,
  fields: { type: 'object', maxProperties: 4096, propertyNames: logicalIdSchema, additionalProperties: fieldDefinitionSchema },
  actions: { type: 'object', maxProperties: MAX_ACTIONS, propertyNames: logicalIdSchema, additionalProperties: { type: 'object' } },
  behavior: integrationBehaviorSchema,
  catalogue: catalogueSchema,
}, ['id', 'aircraft', 'trustedProfileKeys', 'presentation', 'fields', 'actions']);
const validate = createDocumentValidator<{ schemaVersion: 1; integration: AuthoredIntegration }>(strictObject({
  schemaVersion: { const: 1 }, integration: definitionSchema,
  // Profile documents are validated by their existing schema/normalizer at the
  // profile-source boundary. They do not grant integration write authority.
  profiles: { type: 'object', minProperties: 1, propertyNames: bundledProfileKeySchema, additionalProperties: { type: 'object' } },
}, ['schemaVersion', 'integration']));

/** Load explicit release-owned data, then apply the existing execution-contract checks. */
export function loadAircraftIntegrationDefinition(filePath: string, expectedId?: string): AircraftIntegrationDefinition {
  try {
    const { integration } = loadYamlDocument(filePath, validate, AIRCRAFT_DEFINITION_MAX_BYTES);
    if (expectedId !== undefined && integration.id !== expectedId) {
      throw new Error(`expected integration "${expectedId}", received "${integration.id}"`);
    }
    for (const field of Object.values(integration.fields)) {
      for (const { decode } of field.sources) {
        if (decode.type === 'boolean' && decode.trueValues.some(value => decode.falseValues.includes(value))) {
          throw new Error(`overlapping true/false decoder values for "${field.id}"`);
        }
      }
    }
    return defineAircraftIntegration({ ...integration, actions: expandActions(integration.actions) });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Invalid aircraft integration "${filePath}": ${reason}`, { cause: error });
  }
}
