import type { AircraftIntegrationDefinition } from './types.js';
import { AIRCRAFT_DEFINITION_MAX_BYTES, createDocumentValidator, loadYamlDocument, logicalIdSchema, strictObject } from './definition-yaml.js';

// Aircraft commands are data: shared-commands.yaml holds the vocabulary and the
// simulator-generic bindings, and each integration's `commands` section binds
// commands to its own actions. This module validates both and compiles them to
// the runtime bindings that aircraft-command-catalogue.ts merges and resolves.

export type AircraftCommandInput = Readonly<
  | { kind: 'none' }
  | { kind: 'boolean' }
  | { kind: 'number'; min: number; max: number; step: number; units: string }
  | { kind: 'enum'; values: readonly string[]; aliases?: Readonly<Record<string, string>> }
>;

export type AircraftCommandSpeech = Readonly<{
  /** One complete spoken form shown beside a preset that takes a value. */
  example?: string;
  fixedInputs?: Readonly<Record<string, Readonly<{ value: boolean }>>>;
  hints?: readonly string[];
  patterns: readonly string[];
}>;

export type AircraftCommandDefinition = Readonly<{
  description?: string;
  group: string;
  id: string;
  input: AircraftCommandInput;
  kind?: 'action' | 'preset';
  label: string;
  speech?: AircraftCommandSpeech;
}>;

/** A control request; an `aircraft-specific` request names an action of the active integration. */
export type AircraftCommandRequest = Readonly<{
  actionId?: string;
  control: string;
  operation: string;
  target?: string;
  value?: unknown;
}>;

export type AircraftCommandStep = Readonly<{ label: string; request: AircraftCommandRequest; settleMs?: number }>;

// A switch step takes no value: the input selects the last position whose
// `from` it reaches, such as a dome switch following a flood-light preset.
export type AircraftCommandInputStep =
  | Readonly<{ label: string; request: AircraftCommandRequest; positions?: never }>
  | Readonly<{ label: string; request?: never; positions: readonly Readonly<{ from: number; request: AircraftCommandRequest }>[] }>;

export type AircraftCommandObservation = Readonly<{
  fieldId: string;
  expectedValue: boolean | string;
  label: string;
  inhibitsRequest?: boolean;
}>;

export type AircraftCommandBinding = Readonly<{
  commandId: string;
  label?: string;
  speech?: AircraftCommandSpeech;
  input?: AircraftCommandInput;
  brightnessFields?: readonly string[];
  // Multi-position switches the preset sets, shown read-only beside its brightness reading.
  switchFields?: readonly Readonly<{ fieldId: string; label: string }>[];
  observations?: readonly AircraftCommandObservation[];
} & (
  | { kind: 'fixed'; request: AircraftCommandRequest }
  | { kind: 'input'; inputKey: string; request: AircraftCommandRequest }
  | { kind: 'choice'; choices: Readonly<Record<string, AircraftCommandRequest>> }
  | { kind: 'choice-sequence'; description: string; choices: Readonly<Record<string, readonly AircraftCommandStep[]>> }
  | { kind: 'sequence'; description: string; steps: readonly AircraftCommandStep[] }
  | { kind: 'input-sequence'; description: string; inputKey: string; steps: readonly AircraftCommandInputStep[] }
)>;

export type AircraftCommandSet = Readonly<{
  /** Every command the app, voice control and toolbar can use, in catalogue order. */
  definitions: Readonly<Record<string, AircraftCommandDefinition>>;
  /** Simulator-generic bindings for aircraft without their own command list. */
  genericBindings: readonly AircraftCommandBinding[];
  /** An integration's authored bindings, or null when it has no `commands` section. */
  forIntegration(adapterId: string): Readonly<{ defaults: 'none' | 'generic'; bindings: readonly AircraftCommandBinding[] }> | null;
}>;

type Primitive = string | number | boolean;
type RequestData = string | Readonly<{ action?: string; control?: string; operation?: string; target?: string; value?: Primitive }>;
type StepData = Readonly<{ label: string; settleMs?: number; action?: string; control?: string; operation?: string; target?: string; value?: Primitive }>;
type BindingObject = Readonly<{
  action?: string;
  control?: string;
  operation?: string;
  target?: string;
  value?: Primitive;
  choices?: Readonly<Record<string, RequestData | readonly StepData[]>>;
  steps?: readonly StepData[];
  sameAs?: string;
  input?: AircraftCommandInput;
  description?: string;
  observations?: readonly AircraftCommandObservation[];
}>;
type BindingData = string | BindingObject;
export type IntegrationCommands = Readonly<{ defaults: 'none' | 'generic'; bindings: Readonly<Record<string, BindingData>> }>;
type CommandDefinitionData = Readonly<{
  label: string;
  group?: string;
  kind?: 'action' | 'preset';
  description?: string;
  input: AircraftCommandInput;
  speech?: AircraftCommandSpeech;
}>;
export type SharedCommandsDocument = Readonly<{
  schemaVersion: 1;
  commands: Readonly<Record<string, CommandDefinitionData>>;
  genericBindings: Readonly<Record<string, BindingData>>;
}>;

/** Longest pause a sequence step may ask for after it confirms, before the next step. */
const MAX_STEP_SETTLE_MS = 10_000;
const GENERIC = 'generic';

const label = { type: 'string', minLength: 1, maxLength: 160 };
const text = { type: 'string', minLength: 1, maxLength: 400 };
const primitive = { anyOf: [{ type: 'string' }, { type: 'number' }, { type: 'boolean' }] };
const requestName = { type: 'string', pattern: '^[a-z][A-Za-z0-9]*(?![\\s\\S])' };
const enumValue = { type: 'string', pattern: '^[a-z0-9][a-z0-9-]*(?![\\s\\S])' };
const settleMs = { type: 'integer', minimum: 1, maximum: MAX_STEP_SETTLE_MS };
const inputSchema = { oneOf: [
  strictObject({ kind: { const: 'none' } }),
  strictObject({ kind: { const: 'boolean' } }),
  strictObject({ kind: { const: 'number' }, min: { type: 'number' }, max: { type: 'number' },
    step: { type: 'number', exclusiveMinimum: 0 }, units: { type: 'string', pattern: '^[a-z][a-z-]*(?![\\s\\S])' } }),
  strictObject({ kind: { const: 'enum' },
    values: { type: 'array', minItems: 1, maxItems: 64, uniqueItems: true, items: enumValue },
    aliases: { type: 'object', minProperties: 1, maxProperties: 64, propertyNames: enumValue, additionalProperties: enumValue },
  }, ['kind', 'values']),
] };
const actionRequest = { action: logicalIdSchema, value: primitive };
const genericRequest = { control: requestName, operation: requestName, target: requestName, value: primitive };
const request = { oneOf: [
  logicalIdSchema,
  strictObject(actionRequest, ['action']),
  strictObject(genericRequest, ['control', 'operation']),
] };
const steps = { type: 'array', minItems: 1, maxItems: 32, items: { oneOf: [
  strictObject({ label, settleMs, ...actionRequest }, ['label', 'action']),
  strictObject({ label, settleMs, ...genericRequest }, ['label', 'control', 'operation']),
] } };
const observation = strictObject({
  fieldId: logicalIdSchema, expectedValue: { anyOf: [{ type: 'boolean' }, { type: 'string' }] }, label,
  inhibitsRequest: { type: 'boolean' },
}, ['fieldId', 'expectedValue', 'label']);
const bindingOptions = { input: inputSchema, observations: { type: 'array', minItems: 1, maxItems: 16, items: observation } };
const bindingSchema = { oneOf: [
  // `generic` takes the shared generic binding; any other string is an action id.
  { anyOf: [{ const: GENERIC }, logicalIdSchema] },
  strictObject({ ...actionRequest, ...bindingOptions }, ['action']),
  strictObject({ ...genericRequest, ...bindingOptions }, ['control', 'operation']),
  strictObject({ choices: { type: 'object', minProperties: 1, maxProperties: 64, propertyNames: enumValue,
    additionalProperties: { oneOf: [request, steps] } }, description: text, ...bindingOptions }, ['choices']),
  strictObject({ steps, description: text, ...bindingOptions }, ['steps']),
  strictObject({ sameAs: logicalIdSchema }),
] };
const bindingsSchema = { type: 'object', maxProperties: 1024, propertyNames: logicalIdSchema, additionalProperties: bindingSchema };

export const integrationCommandsSchema = strictObject({
  defaults: { enum: ['none', GENERIC] },
  bindings: { ...bindingsSchema, minProperties: 1 },
});
const validateIntegrationCommands = createDocumentValidator<IntegrationCommands>(integrationCommandsSchema);
const validateSharedCommands = createDocumentValidator<SharedCommandsDocument>(strictObject({
  schemaVersion: { const: 1 },
  commands: { type: 'object', minProperties: 1, maxProperties: 1024, propertyNames: logicalIdSchema,
    additionalProperties: strictObject({
      label,
      group: requestName,
      kind: { enum: ['action', 'preset'] },
      description: text,
      input: inputSchema,
      speech: strictObject({
        patterns: { type: 'array', minItems: 1, maxItems: 64, uniqueItems: true, items: { type: 'string', minLength: 1, maxLength: 120 } },
        fixedInputs: { type: 'object', minProperties: 1, maxProperties: 32,
          propertyNames: { type: 'string', minLength: 1, maxLength: 120 },
          additionalProperties: strictObject({ value: { type: 'boolean' } }) },
        example: { type: 'string', minLength: 1, maxLength: 120 },
        hints: { type: 'array', minItems: 1, maxItems: 16, uniqueItems: true,
          items: { type: 'string', pattern: '^[A-Z0-9][A-Z0-9 /]*(?![\\s\\S])' } },
      }, ['patterns']),
    }, ['label', 'input']) },
  genericBindings: bindingsSchema,
}));

/** Read the shared vocabulary and generic bindings; the command set checks their references. */
export function loadSharedCommands(filePath: string): SharedCommandsDocument {
  return loadYamlDocument(filePath, validateSharedCommands, AIRCRAFT_DEFINITION_MAX_BYTES);
}

function isStepList(value: RequestData | readonly StepData[]): value is readonly StepData[] {
  return Array.isArray(value);
}

function requestsOf(binding: BindingObject): readonly (RequestData | StepData)[] {
  if (binding.sameAs !== undefined) return [];
  if (binding.steps) return binding.steps;
  if (!binding.choices) return [binding];
  const entries: (RequestData | StepData)[] = [];
  for (const choice of Object.values(binding.choices)) {
    if (isStepList(choice)) entries.push(...choice);
    else entries.push(choice);
  }
  return entries;
}

/**
 * Structure and references within one integration: its actions, fields and
 * other bindings. The vocabulary is checked when the command set is built.
 */
export function assertIntegrationCommands(definition: AircraftIntegrationDefinition): void {
  const commands = definition.commands;
  if (commands === undefined) return;
  if (!validateIntegrationCommands(commands)) throw new TypeError(`Invalid commands for "${definition.id}".`);
  for (const [commandId, data] of Object.entries(commands.bindings)) {
    const fail = (reason: string) => {
      throw new TypeError(`Aircraft integration "${definition.id}" command "${commandId}": ${reason}.`);
    };
    const binding: BindingObject = typeof data === 'string' ? (data === GENERIC ? {} : { action: data }) : data;
    for (const entry of requestsOf(binding)) {
      const actionId = typeof entry === 'string' ? entry : entry.action;
      if (actionId !== undefined && !Object.hasOwn(definition.actions, actionId)) fail(`unknown action "${actionId}"`);
    }
    for (const { fieldId } of binding.observations || []) {
      if (!Object.hasOwn(definition.fields, fieldId)) fail(`unknown observation field "${fieldId}"`);
    }
    if (binding.sameAs !== undefined) {
      const target = Object.hasOwn(commands.bindings, binding.sameAs) ? commands.bindings[binding.sameAs] : undefined;
      if (target === undefined || binding.sameAs === commandId) fail('sameAs must name another binding in this list');
      if (typeof target === 'object' && target.sameAs !== undefined) fail('sameAs must not name another sameAs binding');
    }
  }
}

function freezeDeep<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freezeDeep(child);
    Object.freeze(value);
  }
  return value;
}

function compileRequest(data: RequestData): AircraftCommandRequest {
  const entry = typeof data === 'string' ? { action: data } : data;
  const value = entry.value === undefined ? {} : { value: entry.value };
  if (entry.action !== undefined) {
    return { control: 'aircraft-specific', operation: 'execute', actionId: entry.action, target: entry.action, ...value };
  }
  return { control: String(entry.control), operation: String(entry.operation),
    ...(entry.target === undefined ? {} : { target: entry.target }), ...value };
}

function compileStep({ label: stepLabel, settleMs: pause, ...request }: StepData): AircraftCommandStep {
  return { label: stepLabel, request: compileRequest(request), ...(pause ? { settleMs: pause } : {}) };
}

function definitionsFrom(commands: SharedCommandsDocument['commands']): Readonly<Record<string, AircraftCommandDefinition>> {
  const definitions: Record<string, AircraftCommandDefinition> = {};
  for (const [id, data] of Object.entries(commands)) {
    const input = data.input;
    if (input.kind === 'number' && input.min > input.max) throw new TypeError(`Command "${id}" has min above max.`);
    if (input.kind === 'enum' && Object.entries(input.aliases || {})
      .some(([alias, value]) => input.values.includes(alias) || !input.values.includes(value))) {
      throw new TypeError(`Command "${id}" aliases must name other spellings of its values.`);
    }
    definitions[id] = { id, label: data.label, group: data.group ?? id.split('.')[0], input,
      ...(data.kind === undefined ? {} : { kind: data.kind }),
      ...(data.description === undefined ? {} : { description: data.description }),
      ...(data.speech === undefined ? {} : { speech: data.speech }) };
  }
  return freezeDeep(definitions);
}

type CompileContext = Readonly<{
  owner: string;
  definitions: Readonly<Record<string, AircraftCommandDefinition>>;
  /** Null while compiling the generic bindings themselves: they use generic requests only. */
  generic: ReadonlyMap<string, AircraftCommandBinding> | null;
}>;

function compileBindings(data: Readonly<Record<string, BindingData>>, context: CompileContext): readonly AircraftCommandBinding[] {
  const compiled = new Map<string, AircraftCommandBinding>();
  const sameInput = (left: AircraftCommandInput, right: AircraftCommandInput) => JSON.stringify(left) === JSON.stringify(right);
  for (const [commandId, entry] of Object.entries(data)) {
    const fail = (reason: string): never => {
      throw new TypeError(`${context.owner} command "${commandId}": ${reason}.`);
    };
    const definition = context.definitions[commandId] || fail('is not in shared-commands.yaml');
    if (entry === GENERIC) {
      compiled.set(commandId, context.generic?.get(commandId) || fail('has no generic binding'));
      continue;
    }
    const binding: BindingObject = typeof entry === 'string' ? { action: entry } : entry;
    if (binding.sameAs !== undefined) continue;
    if (context.generic === null && requestsOf(binding).some(item => typeof item === 'string' || item.action !== undefined)) {
      fail('generic bindings use generic requests only');
    }
    if (context.generic === null && binding.observations) fail('generic bindings have no aircraft fields to observe');
    if (binding.input && binding.input.kind !== definition.input.kind) fail(`input must stay ${definition.input.kind}`);
    const input = binding.input || definition.input;
    const common = {
      commandId,
      ...(binding.input ? { input: binding.input } : {}),
      ...(binding.observations ? { observations: binding.observations } : {}),
    };
    const description = binding.description ?? '';
    const withValue = (steps: readonly StepData[]) => steps.some(step => step.value !== undefined);
    if (binding.steps) {
      if (input.kind === 'none') {
        compiled.set(commandId, { ...common, kind: 'sequence', description, steps: binding.steps.map(compileStep) });
        continue;
      }
      // Every step receives the command's value.
      if (withValue(binding.steps) || binding.steps.some(step => step.settleMs !== undefined)) {
        fail('steps that take the command value cannot set their own value or settleMs');
      }
      compiled.set(commandId, { ...common, kind: 'input-sequence', description, inputKey: 'value',
        steps: binding.steps.map(step => ({ label: step.label, request: compileStep(step).request })) });
      continue;
    }
    if (binding.choices) {
      const keys = Object.keys(binding.choices);
      const allowed = input.kind === 'boolean' ? ['true', 'false'] : input.kind === 'enum' ? input.values : [];
      const unknown = keys.filter(key => !allowed.includes(key));
      if (unknown.length) fail(`choices ${unknown.join(', ')} are not values of its ${input.kind} input`);
      const choices = Object.values(binding.choices);
      if (choices.every(isStepList)) {
        compiled.set(commandId, { ...common, kind: 'choice-sequence', description, choices: Object.fromEntries(
          Object.entries(binding.choices).map(([key, steps]) => [key, (steps as readonly StepData[]).map(compileStep)])) });
        continue;
      }
      if (choices.some(isStepList)) fail('choices must all be requests or all be step lists');
      if (binding.description !== undefined) fail('description applies only to step bindings');
      compiled.set(commandId, { ...common, kind: 'choice', choices: Object.fromEntries(
        Object.entries(binding.choices).map(([key, choice]) => [key, compileRequest(choice as RequestData)])) });
      continue;
    }
    const request = compileRequest(binding);
    if (input.kind === 'none') {
      compiled.set(commandId, { ...common, kind: 'fixed', request });
      continue;
    }
    if (binding.value !== undefined) fail('a request that takes the command value cannot set its own value');
    compiled.set(commandId, { ...common, kind: 'input', inputKey: 'value', request });
  }
  for (const [commandId, entry] of Object.entries(data)) {
    if (typeof entry !== 'object' || entry.sameAs === undefined) continue;
    const source = Object.hasOwn(data, entry.sameAs) ? data[entry.sameAs] : undefined;
    const target = typeof source === 'object' && source.sameAs !== undefined ? undefined : compiled.get(entry.sameAs);
    if (!target || !sameInput(context.definitions[commandId].input, context.definitions[entry.sameAs].input)) {
      throw new TypeError(`${context.owner} command "${commandId}": sameAs must name another binding, not a sameAs, of a command with the same input.`);
    }
    compiled.set(commandId, { ...target, commandId });
  }
  return freezeDeep(Object.keys(data).map(commandId => compiled.get(commandId) as AircraftCommandBinding));
}

/** Check every reference against the shared vocabulary and compile the runtime bindings once. */
export function createAircraftCommandSet(
  shared: SharedCommandsDocument,
  integrations: readonly AircraftIntegrationDefinition[],
): AircraftCommandSet {
  const definitions = definitionsFrom(shared.commands);
  const genericBindings = compileBindings(shared.genericBindings, { owner: 'Shared generic binding', definitions, generic: null });
  const generic = new Map(genericBindings.map(binding => [binding.commandId, binding]));
  const byIntegration = new Map<string, ReturnType<AircraftCommandSet['forIntegration']>>();
  for (const integration of integrations) {
    if (!integration.commands) continue;
    const owner = `Aircraft integration "${integration.id}"`;
    byIntegration.set(integration.id, Object.freeze({ defaults: integration.commands.defaults,
      bindings: compileBindings(integration.commands.bindings, { owner, definitions, generic }) }));
  }
  return Object.freeze({
    definitions,
    genericBindings,
    forIntegration: (adapterId: string) => byIntegration.get(adapterId) || null,
  });
}
