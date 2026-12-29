// Load one integration, validate its document structure and check its field and action references.
import type {
  AircraftIntegrationAction, AircraftIntegrationActionRoute, AircraftIntegrationDefinition,
  AircraftIntegrationField, AircraftIntegrationPrimitive, AircraftIntegrationReadback,
} from './integration-types.js';
import { actionDefinitionSchema, fixedControlSchema, mcduMinimumsDisplaySchema } from './schemas/action-definition-schema.js';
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

type MinimumsRecipe = Extract<AircraftIntegrationActionRoute, { transport: 'simbridge-mcdu' }>['mcduMinimums'];
type MinimumsDisplay = Pick<MinimumsRecipe, 'channel' | 'page' | 'timing'>;
type AuthoredIntegration = Omit<AircraftIntegrationDefinition, 'fields' | 'actions'> & {
  fields: Record<string, Omit<AircraftIntegrationField, 'id'> & { id?: string }>;
  actions: Record<string, Record<string, unknown>>;
  mcduMinimumsDisplay?: MinimumsDisplay;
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

// Both entries use the action's numeric range and the same display. The
// complete recipe still goes through the action schema and registry checks.
function minimumsRecipe(id: string, display: MinimumsDisplay, input: unknown, settings: unknown) {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)
    || ['channel', 'input', 'page', 'timing'].some(name => Object.hasOwn(settings, name))) {
    throw new Error(`${id}: invalid MCDU minimums entry or shared setting override`);
  }
  const { min, max, step } = (input ?? {}) as Record<string, unknown>;
  const { channel, page, timing } = display;
  return { channel, input: { min, max, step }, page, ...settings, timing };
}

function expandActions(authored: AuthoredIntegration['actions'], display?: MinimumsDisplay): AircraftIntegrationDefinition['actions'] {
  const actions = new Map<string, AircraftIntegrationAction>();
  let displayUsed = false;
  function add(id: string, action: unknown) {
    if (actions.has(id)) throw new Error(`duplicate action "${id}"`);
    if (actions.size >= MAX_ACTIONS) throw new Error(`more than ${MAX_ACTIONS} actions`);
    actions.set(id, validateDefinition(action, validateAction, `definition/integration/actions/${id}`));
  }
  for (const [key, entry] of Object.entries(authored)) {
    if (!Object.hasOwn(entry, 'settings')) {
      const action: Record<string, unknown> = { id: key, ...entry };
      if (display && Array.isArray(entry.routes)) {
        action.routes = entry.routes.map(route => {
          if (route?.transport !== 'simbridge-mcdu') return route;
          displayUsed = true;
          return { ...route, mcduMinimums: minimumsRecipe(key, display, entry.input, route.mcduMinimums) };
        });
      }
      add(key, action);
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
  if (display && !displayUsed) throw new Error('MCDU minimums display has no matching route');
  return Object.fromEntries(actions);
}

const trustedProfileKey = { type: 'string', pattern: '^[a-z0-9][a-z0-9-]*/[a-z0-9][a-z0-9-]*/[a-z0-9][a-z0-9-]*(?![\\s\\S])' };
const { definitions } = require('../profiles/user-aircraft-schema.json');
const validateDefaults = createDocumentValidator<NonNullable<AircraftIntegrationDefinition['controlDefaults']>>({
  definitions, $ref: '#/definitions/aircraft', type: 'object', properties: { presets: false },
});
const lightingTargets = { type: 'array', minItems: 1, maxItems: 12, uniqueItems: true, items: logicalIdSchema };
const definitionSchema = strictObject({
  id: adapterIdSchema,
  aircraft: strictObject({ vendor: { type: 'string', minLength: 1 }, family: { type: 'string', minLength: 1 } }),
  trustedProfileKeys: { type: 'array', minItems: 1, uniqueItems: true, items: trustedProfileKey },
  msfsRadioBanks: strictObject({
    profiles: { type: 'array', minItems: 1, uniqueItems: true, items: bundledProfileKeySchema },
    com: { type: 'boolean' }, nav: { type: 'boolean' },
  }),
  presentation: strictObject({ templateId: adapterIdSchema, studioProfileKey: bundledProfileKeySchema,
    directLighting: strictObject({ cockpit: lightingTargets, flood: lightingTargets, displays: lightingTargets }, ['cockpit']),
    cockpitLightingGroups: cockpitLightingGroupsSchema,
    cockpitLightingSwitches: cockpitLightingSwitchesSchema }, ['templateId']),
  commands: integrationCommandsSchema,
  controlDefaults: { type: 'object' },
  mcduMinimumsDisplay: mcduMinimumsDisplaySchema,
  fields: { type: 'object', maxProperties: 4096, propertyNames: logicalIdSchema, additionalProperties: fieldDefinitionSchema },
  actions: { type: 'object', maxProperties: MAX_ACTIONS, propertyNames: logicalIdSchema, additionalProperties: { type: 'object' } },
  behavior: integrationBehaviorSchema,
  catalogue: catalogueSchema,
}, ['id', 'aircraft', 'trustedProfileKeys', 'presentation', 'fields', 'actions']);
type ProfileIdentity = { namespace?: string; simulator?: string; id?: string; abstract?: boolean };
const validate = createDocumentValidator<{ schemaVersion: 1; integration: AuthoredIntegration; profiles?: Record<string, ProfileIdentity> }>(strictObject({
  schemaVersion: { const: 1 }, integration: definitionSchema,
  // Profile documents are validated by their existing schema/normalizer at the
  // profile-source boundary. They do not grant integration write authority.
  profiles: { type: 'object', minProperties: 1, propertyNames: bundledProfileKeySchema, additionalProperties: { type: 'object' } },
}, ['schemaVersion', 'integration']));

/** Load explicit release-owned data, then apply the existing execution-contract checks. */
export function loadAircraftIntegrationDefinition(filePath: string, expectedId?: string): AircraftIntegrationDefinition {
  try {
    const { integration, profiles } = loadYamlDocument(filePath, validate, AIRCRAFT_DEFINITION_MAX_BYTES);
    if (expectedId !== undefined && integration.id !== expectedId) {
      throw new Error(`expected integration "${expectedId}", received "${integration.id}"`);
    }
    const { studioProfileKey } = integration.presentation;
    if (studioProfileKey) {
      const profile = profiles?.[studioProfileKey];
      if (!profile || profile.abstract || !integration.trustedProfileKeys.includes(studioProfileKey)
          || studioProfileKey !== `${profile.namespace}/${profile.simulator}/${profile.id}`
          || integration.trustedProfileKeys.some(key => key.split('/')[1] !== profile.simulator)) {
        throw new Error('studioProfileKey must name a concrete trusted profile in this document for the same simulator');
      }
    }
    if (integration.controlDefaults) {
      const defaults = validateDefinition(integration.controlDefaults, validateDefaults, 'integration/controlDefaults');
      if (!defaults.override || !integration.trustedProfileKeys.includes(defaults.override)
          || !Object.hasOwn(profiles ?? {}, defaults.override)) {
        throw new Error('Control defaults must name a trusted profile in this document');
      }
      // Only direct lighting writes are bundled here. Telemetry, sequences
      // and controls requiring confirmation belong in fields and actions.
      const controls = [...Object.entries(defaults.add ?? {}), ...Object.entries(defaults.replace ?? {})];
      if (!controls.length || controls.length > 64 || new Set(controls.map(([id]) => id)).size !== controls.length
          || controls.some(([id, control]) => !/^(lights|user)\./.test(id)
            || (!control.inputEvent && !control.standard) || control.readLvar || control.readField || control.readback
            || control.increase || control.decrease
            || control.value !== undefined || control.release !== undefined
            || (control.input && !['number', 'boolean'].includes(control.input)))) {
        throw new Error('Expected distinct direct lighting controls in controlDefaults');
      }
    }
    const { directLighting, cockpitLightingGroups } = integration.presentation;
    if (directLighting) {
      // A shipped scene can use only this profile's own reviewed percentage
      // controls. Do not infer groups from input names or mix in new writes.
      const targets = Object.values(directLighting).flat();
      if (cockpitLightingGroups || targets.length > 12 || new Set(targets).size !== targets.length
          || targets.some(id => {
            const control = integration.controlDefaults?.add?.[id];
            return !id.startsWith('user.') || !control?.inputEvent || control.input !== 'number'
              || control.units !== 'percent' || control.min !== 0 || control.max !== 100 || control.step !== 1;
          })) throw new Error('Expected distinct bundled percentage controls in directLighting');
    }
    // Keep an explicit ID visible to registry validation so a mismatch still fails.
    const fields: Record<string, AircraftIntegrationField> = {};
    for (const [id, field] of Object.entries(integration.fields)) {
      fields[id] = { id, ...field };
      for (const { decode } of field.sources) {
        if (decode.type === 'boolean' && decode.trueValues.some(value => decode.falseValues.includes(value))) {
          throw new Error(`overlapping true/false decoder values for "${id}"`);
        }
      }
    }
    const { mcduMinimumsDisplay, ...definition } = integration;
    return defineAircraftIntegration({ ...definition, fields, actions: expandActions(integration.actions, mcduMinimumsDisplay) });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Invalid aircraft integration "${filePath}": ${reason}`, { cause: error });
  }
}
