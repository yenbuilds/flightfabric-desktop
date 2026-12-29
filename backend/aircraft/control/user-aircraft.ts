// User data has no access to the bundled integration registry. The catalogue
// translates declarations into typed commands and private simulator targets.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createDocumentValidator, readUserYaml } from '../integration-engine/yaml-reader';
import { attachLegacyCompatibilityAliases } from '../profiles/aircraft-profile-model.js';
import type { AircraftCommandBinding, AircraftCommandDefinition, AircraftCommandInput } from '../integration-engine/schemas/command-schema';
import type { AircraftIntegrationFieldSource } from '../integration-engine/integration-types';

type Press = { lvar?: string; inputEvent?: string; value?: number; release?: number };
type Control = Press & {
  label?: string; input?: 'boolean' | 'enum' | 'number' | 'button' | 'rotary';
  readLvar?: string; readField?: string; values?: Record<string, number>; standard?: true;
  readback?: { fieldId: string; expectedInput: true; freshness: 'field'; timeoutMs: number };
  min?: number; max?: number; step?: number; units?: string;
  increase?: Press; decrease?: Press;
};
type FixedCommand = { command: string; value?: boolean | string | number };
export type PersonalPreset = { label: string; steps: FixedCommand[] };
// Keep a disabled phrase in the catalogue so a broken override cannot
// silently operate a different control at a lower priority.
type CompiledAliases = Record<string, FixedCommand | { command: null }>;
type LocalAircraft = {
  category?: string;
  engines?: { count: number; type: string };
  flaps?: { notches: { value: number; label: string }[]; landingNotches?: number[] };
};
type Fields = Record<string, { sources: [AircraftIntegrationFieldSource] }>;
type Document = {
  override?: string; id?: string; name?: string; match?: { msfsTitles: string[] };
  add?: Record<string, Control>; replace?: Record<string, Control>; aliases?: Record<string, unknown>;
  presets?: Record<string, unknown>;
  aircraft?: LocalAircraft; fields?: Fields;
};
type AircraftDocument = {
  profiles?: Record<string, {
    id: string; name: string; aircraft: LocalAircraft;
    integration: { matching: { titleEquals: string[] } };
  }>;
  integration?: { id?: string; controlDefaults: Document; fields?: Fields };
};
export type AircraftControlDefaults = Pick<Document, 'add' | 'replace'> & {
  schemaVersion: 1; override: string; aliases?: Record<string, FixedCommand>;
};
type StandardWrite = {
  type: 'standard'; name: string; control: 'lights' | 'autopilot' | 'radios' | 'spoilers' | 'autobrake';
  operation: 'set' | 'setStandby' | 'increment' | 'decrement';
};
type Write = { type: 'lvar' | 'input-event'; name: string; release?: number } | StandardWrite;
type LocalControl = {
  field: string; read?: string; decode?: Record<string, unknown>; writes: Map<string, Write>;
  confirmationTimeoutMs?: number;
};
type Configuration = {
  id: string; bindings: readonly AircraftCommandBinding[];
  definitions: Readonly<Record<string, AircraftCommandDefinition>>;
  presets?: ReadonlyMap<string, readonly FixedCommand[]>;
};
export type CompiledAircraft = {
  key: string; name: string; titles: string[]; profile: object; configuration: Configuration;
  controls: Map<string, LocalControl>; aliases: CompiledAliases;
};
export type AircraftControlCompiler = {
  base: (override: string | undefined, titles: readonly string[]) => {
    profile: object; name: string; bindings: readonly AircraftCommandBinding[]; id: string;
    defaults?: CompiledAircraft;
  } | null;
  definitions: Configuration['definitions'];
  incompletePhrases: ReadonlySet<string>;
  eligible: (profile: object, binding: AircraftCommandBinding) => boolean;
  normalizeFixedCommand: (definition: AircraftCommandDefinition, binding: AircraftCommandBinding | undefined, target: FixedCommand) => FixedCommand | null;
};

const genericProfiles = new Set(['bundled/msfs/generic', 'bundled/xplane/generic']);
const lightId = /^lights\.(nav|beacon|strobe|landing|taxi|wing|logo|wheelWell)\.set$/;
const schema = require('../profiles/user-aircraft-schema.json');
// Check individual phrases and presets separately so one invalid entry
// cannot discard unrelated controls. Keep the enclosing limits strict.
const { propertyNames, additionalProperties, ...aliasMap } = schema.definitions.aliases;
const { propertyNames: presetId, additionalProperties: preset, ...presetMap } = schema.definitions.presets;
const definitions = { ...schema.definitions, aliases: aliasMap, presets: presetMap };
const validatePhrase = createDocumentValidator<string>(propertyNames);
const validateAlias = createDocumentValidator<FixedCommand>({ definitions, ...additionalProperties });
const validatePresetId = createDocumentValidator<string>(presetId);
const validatePreset = createDocumentValidator<PersonalPreset>({ definitions, ...preset });
const validateVoice = createDocumentValidator<Document>({ definitions, $ref: '#/definitions/voice' });
const validateAircraft = createDocumentValidator<Document>({ definitions, $ref: '#/definitions/aircraft' });
const validateXplanePresets = createDocumentValidator<Document>({ definitions, $ref: '#/definitions/xplanePresets' });
const validateDocument = createDocumentValidator<AircraftDocument>({ definitions, $ref: '#/definitions/aircraftDocument' });

// Only these shared command IDs can opt into a standard MSFS operation.
// Event names, encoding and parameters stay in the control service and provider.
function standardWrite(id: string): StandardWrite | undefined {
  const [, name] = id.split('.');
  if (/^lights\.(nav|beacon|strobe|landing|taxi)\.set$/.test(id)) {
    return { type: 'standard', name, control: 'lights', operation: 'set' };
  }
  if (/^flightGuidance\.(heading|speed|altitude|verticalSpeed)\.set$/.test(id)) {
    return { type: 'standard', name, control: 'autopilot', operation: 'set' };
  }
  if (/^radios\.(com[12]|nav[12])\.setStandby$/.test(id)) {
    return { type: 'standard', name, control: 'radios', operation: 'setStandby' };
  }
  if (id === 'surfaces.spoilersArmed.set') return { type: 'standard', name, control: 'spoilers', operation: 'set' };
  if (id === 'surfaces.autobrake.stepUp' || id === 'surfaces.autobrake.stepDown') {
    return { type: 'standard', name, control: 'autobrake', operation: id.endsWith('stepUp') ? 'increment' : 'decrement' };
  }
}

export function normalizeAircraftTitle(title: unknown) {
  return typeof title === 'string' ? title.trim().replace(/\s+/g, ' ').toLowerCase() : '';
}

function checked<T>(data: unknown, validate: import('ajv').ValidateFunction<T>): T {
  if (!validate(data)) {
    const issue = validate.errors?.[0];
    const key = issue?.params.additionalProperty ?? issue?.params.missingProperty ?? '';
    throw new Error(`${issue?.instancePath || 'document'} ${key} ${issue?.message || 'invalid'}`);
  }
  return data;
}

// Read only data supported by both formats. A local profile cannot supply
// registry identity, inheritance, adapter routes, templates or scoring rules.
export function readAircraft(file: string, separateOverrides?: Set<string>): Document {
  const data = readUserYaml(file);
  // A recognizable override still owns its model if validation fails. A
  // broken binding must not silently activate a different family phrase.
  const raw = data as (Document & AircraftDocument) | null;
  const key = raw?.override ?? raw?.integration?.controlDefaults?.override;
  if (typeof key === 'string') separateOverrides?.add(key);
  return validateAircraftDocument(data);
}

export function validateAircraftDocument(data: unknown): Document {
  // X-Plane can compose the aircraft's existing commands only. MSFS
  // control mappings and local title matching stay in the MSFS schema.
  if (data && typeof data === 'object' && 'override' in data &&
      typeof data.override === 'string' && data.override.startsWith('bundled/xplane/')) {
    return checked(data, validateXplanePresets);
  }
  if (!data || typeof data !== 'object' || (!Object.hasOwn(data, 'profiles') && !Object.hasOwn(data, 'integration'))) {
    return checked(data, validateAircraft);
  }
  const { profiles, integration } = checked(data, validateDocument);
  const defaults = integration?.controlDefaults;
  const fields = integration?.fields;
  if (!profiles) {
    if (!defaults || defaults.override?.startsWith('local/')) throw new Error('Missing local profile in this document');
    if (integration?.id && integration.id !== (defaults.id ?? defaults.override?.split('/')[2])) {
      throw new Error('Integration id must match the aircraft id');
    }
    return { ...defaults, fields };
  }
  const [[key, profile]] = Object.entries(profiles);
  const { id, name, aircraft } = profile;
  if (key !== 'local/msfs/' + id || (integration?.id && integration.id !== id)
      || (defaults && (defaults.override !== key || defaults.id || defaults.name || defaults.match))) {
    throw new Error('Profile key, id and control defaults must identify the same local aircraft');
  }
  const flaps = aircraft.flaps;
  if (flaps) {
    const positions = new Set(flaps.notches.map(notch => notch.value));
    if (positions.size !== flaps.notches.length || flaps.landingNotches?.some(value => !positions.has(value))) {
      throw new Error('Use distinct flap values and list only declared detents in landingNotches');
    }
  }
  return { id, name, aircraft, fields, match: { msfsTitles: profile.integration.matching.titleEquals },
    add: defaults?.add, replace: defaults?.replace, presets: defaults?.presets, aliases: defaults?.aliases };
}

function indicationSource(item: Control, input: AircraftCommandInput, fields: Fields | undefined, description: string) {
  const id = item.readback?.fieldId ?? item.readField;
  if (!id) return;
  const source = fields?.[id]?.sources[0];
  if (item.readLvar || (item.readField && item.readback) || !source || source.route.type !== 'lvar' || source.decode.type !== input.kind) {
    throw new Error(`${description} needs one compatible field from this document`);
  }
  if (item.readback && (item.standard || item.lvar?.toLowerCase() === source.route.name.toLowerCase())) {
    throw new Error(`${description} needs an independent readback for a named Input Event or LVar`);
  }
  const { decode } = source;
  if (decode.type === 'boolean' && decode.trueValues.some(value => decode.falseValues.includes(value))) {
    throw new Error(`${description} has overlapping true and false values`);
  }
  if (decode.type === 'enum' && input.kind === 'enum') {
    const values = new Set(Object.values(decode.values));
    if (values.size !== input.values.length || input.values.some(value => !values.has(value))
        || Object.keys(decode.values).some(key => String(Number(key)) !== key)) {
      throw new Error(`${description} needs a numeric field mapping for every position`);
    }
  }
  return { id, name: source.route.name, decode };
}

function compileAliases(data: Document, compiler: AircraftControlCompiler, configuration?: Configuration,
  report?: (error: Error) => void): CompiledAliases {
  const result: CompiledAliases = Object.create(null);
  const issues: string[] = [];
  const reject = (reason: string) => {
    if (!report) throw new Error(reason); // Bundled defaults must be valid in full.
    issues.push(reason);
  };
  const vocabulary = configuration?.definitions ?? compiler.definitions;
  const bindingFor = (id: string) => configuration?.bindings.find(item => item.commandId === id);
  const voiceEligible = (id: string) => id.startsWith('user.')
    || (bindingFor(id)?.speech ?? vocabulary[id]?.speech)?.patterns.length;
  for (const [phrase, alias] of Object.entries(data.aliases ?? {})) {
    const key = phrase.toLowerCase();
    if (!validatePhrase(phrase)) {
      reject('Invalid voice phrase. Use at least two words with single spaces');
      continue;
    }
    if (compiler.incompletePhrases.has(key) || /^(show|open) .+ panel$/.test(key)) {
      reject(`Incomplete or reserved phrase "${phrase}"`);
      continue;
    }
    const duplicate = Object.hasOwn(result, key);
    result[key] = { command: null };
    if (duplicate || !validateAlias(alias)) {
      reject(`${duplicate ? 'Duplicate' : 'Invalid'} alias "${phrase}"`);
      continue;
    }
    const definition = vocabulary[alias.command];
    const binding = bindingFor(alias.command);
    const numeric = key.endsWith(' {value}');
    // A preset alias must not make a control available by voice when its
    // individual command would be ineligible.
    const steps = configuration?.presets?.get(alias.command);
    const eligible = steps ? steps.every(step => voiceEligible(step.command))
      : (!configuration || binding) && !Object.hasOwn(data.presets ?? {}, alias.command) && voiceEligible(alias.command);
    const normalized = definition && eligible
      && (numeric ? (binding?.input ?? definition.input).kind === 'number' && alias.value === undefined && alias
        : compiler.normalizeFixedCommand(definition, binding, alias));
    if (normalized) result[key] = normalized;
    else reject(`Alias "${phrase}" has an unavailable command or invalid value`);
  }
  // Keep diagnostics bounded to one message per file.
  if (issues.length) report?.(new Error(issues[0] + (issues.length > 1 ? ` (+${issues.length - 1} more)` : '')));
  return result;
}

const sharedSelectors = /^(?:cabin\.(?:seatBelts|noSmoking|noMobile|emergencyExit)\.set|lights\.(?:logo|position|strobe|navLogo|nose|nav)Mode\.set|flightGuidance\.(?:heading|altitude|speed|verticalSpeed)\.set|warnings\.(?:masterCaution|masterWarning)\.press)$/;

function customInput(item: Control, description: string): AircraftCommandInput {
  if (!item.label) throw new Error(`${description} needs a label`);
  switch (item.input) {
    case 'button': return { kind: 'none' };
    case 'rotary': return { kind: 'enum', values: ['decrease', 'increase'] };
    case 'boolean': return { kind: 'boolean' };
    case 'enum': return { kind: 'enum', values: Object.keys(item.values ?? {}) };
    case 'number': {
      const { min, max, step = 1, units = 'number' } = item;
      if (min === undefined || max === undefined || min >= max
          || Math.abs((max - min) / step - Math.round((max - min) / step)) > 1e-7 || step > max - min) {
        throw new Error(`${description} needs min and max spanning whole steps`);
      }
      // Standalone user dials have no shared command contract. Preserve their
      // existing protection against clipped headings in version 1 files.
      return { kind: 'number', min, max, step, units, ...(units === 'degrees' ? { minimumSpokenDigits: 3 } : {}) };
    }
    default: throw new Error(`${description} needs an input type`);
  }
}

// Only this compiler knows the file's transport syntax. Panels and speech see
// the same command inputs regardless of which simulator action receives them.
function compileControl(item: Control, commandId: string, input: AircraftCommandInput, field: string,
  description: string, standard?: StandardWrite): { route: LocalControl; binding: AircraftCommandBinding } {
  const request = { control: 'user-control', operation: 'set', target: commandId };
  const writes = new Map<string, Write>();
  const route: LocalControl = { field, writes };
  const rotary = item.input === 'rotary';
  if ((item.increase || item.decrease) && !rotary
    || (item.value !== undefined || item.release !== undefined) && (input.kind !== 'none' || standard)
    || item.readLvar && (rotary || input.kind === 'none')
    || item.values && (rotary || (input.kind !== 'boolean' && input.kind !== 'enum') || item.standard)
    || (item.min !== undefined || item.max !== undefined || item.step !== undefined || item.units) && item.input !== 'number') {
    throw new Error(`${description} has options for another input type`);
  }
  const target = (source: Press): Write => {
    if (source.lvar) return { type: 'lvar', name: source.lvar, release: source.release };
    if (source.inputEvent) return { type: 'input-event', name: source.inputEvent, release: source.release };
    if (standard) return standard;
    throw new Error(`${description} needs a supported target`);
  };
  const press = (source: Press, operation: string) => {
    const value = source.value ?? 1;
    if (source.release === value) throw new Error(`${description} needs different press and release values`);
    writes.set(operation, target(source));
    return { ...request, operation, value };
  };
  if (rotary) {
    if (!item.increase || !item.decrease) throw new Error(`${description} needs increase and decrease`);
    return { route, binding: { commandId, kind: 'choice', choices: {
      decrease: press(item.decrease, 'decrease'), increase: press(item.increase, 'increase'),
    } } };
  }
  if (input.kind === 'none') {
    return { route, binding: { commandId, kind: 'fixed', request: press(item, 'set') } };
  }
  writes.set('set', target(item));
  route.read = item.readLvar ?? item.lvar;
  if (input.kind === 'number') {
    route.decode = { type: 'number' };
    return { route, binding: { commandId, kind: 'input', inputKey: 'value', request,
      ...(route.read ? { dial: { field } } : {}) } };
  }
  const binary = input.kind === 'boolean';
  const positions = binary ? ['off', 'on'] : input.values;
  const values = item.values ?? (binary ? { off: 0, on: 1 } : {});
  if (!positions.length || positions.some(key => !Object.hasOwn(values, key))
      || Object.keys(values).length !== positions.length || new Set(Object.values(values)).size !== positions.length) {
    throw new Error(`${description} needs a distinct value for every position`);
  }
  route.decode = binary ? { type: 'boolean', trueValues: [values.on], falseValues: [values.off] }
    : { type: 'enum', values: Object.fromEntries(positions.map(key => [values[key], key])) };
  const choices = Object.fromEntries(positions.map(key => [binary ? String(key === 'on') : key,
    { ...request, value: item.standard ? key === 'on' : values[key] }]));
  return { route, binding: { commandId, kind: 'choice', choices,
    ...(route.read ? { indication: { fields: [field] } } : {}) } };
}

export function compileAircraft(data: Document, compiler: AircraftControlCompiler, bundled = false,
  reportIssue?: (error: Error) => void): CompiledAircraft {
  const { override, id, name, match } = data;
  if (override ? (id || name || match || genericProfiles.has(override)) : (!id || !name || !match)) {
    throw new Error('Use either a concrete override or id, name and match.msfsTitles');
  }
  const key = override || `local/msfs/${id}`;
  const titles = match?.msfsTitles.map(normalizeAircraftTitle) || [];
  if (titles.some(title => !title) || new Set(titles).size !== titles.length) throw new Error('Empty or repeated aircraft title');
  const base = compiler.base(override, titles);
  if (!base) throw new Error('Unknown or abstract aircraft');
  const bindings = new Map(base.bindings.map(item => [item.commandId, item]));
  const definitions = { ...compiler.definitions };
  const routes = new Map<string, LocalControl>();
  const referencedFields = new Set<string>();
  for (const mode of ['add', 'replace'] as const) {
    for (const [commandId, item] of Object.entries(data[mode] || {})) {
      // Old files use add for commands now included with the aircraft. Keep
      // accepting those files and allow an explicit replacement as well.
      const existing = bindings.get(commandId);
      const replacesDefault = mode === 'replace' && base.defaults?.controls.has(commandId);
      const custom = commandId.startsWith('user.');
      const standard = item.standard ? standardWrite(commandId) : undefined;
      const description = `${mode}.${commandId}`;
      if (routes.has(commandId) || (!replacesDefault && Boolean(existing) !== (mode === 'replace'))) {
        throw new Error(`${description} conflicts with an existing binding or is missing its replacement target`);
      }
      const original = definitions[commandId];
      if (item.standard && !standard) throw new Error(`${description} needs a supported target`);
      if (!custom && (!original || (!standard && !lightId.test(commandId) && !sharedSelectors.test(commandId)) || item.label || item.input
          || (existing && !compiler.eligible(base.profile, existing)))) {
        throw new Error(`${description} is not an eligible control`);
      }
      const input = custom ? customInput(item, description) : existing?.input ?? original.input;
      const source = indicationSource(item, input, data.fields, description);
      const control = source ? { ...item, readLvar: source.name } : item;
      const { route, binding } = compileControl(control, commandId, input, `userControl.value${routes.size}`, description, standard);
      if (source) {
        route.decode = source.decode;
        if (item.readback) route.confirmationTimeoutMs = item.readback.timeoutMs;
        referencedFields.add(source.id);
      }
      routes.set(commandId, route);
      definitions[commandId] = custom
        ? { id: commandId, label: item.label!, group: bundled ? 'lights' : 'user', input }
        : { ...original, input, indication: undefined };
      bindings.set(commandId, { ...binding, ...(existing?.speech ? { speech: existing.speech } : {}) });
    }
  }
  if (Object.keys(data.fields ?? {}).length !== referencedFields.size) throw new Error('Each field needs a control using readField or readback');
  if (routes.size > 64 || (!routes.size && !data.aircraft && !data.presets && (!override || !data.aliases))) {
    throw new Error('Expected 1 to 64 controls, personal presets or an override with aliases');
  }
  // Apply untouched defaults after validating the personal document against
  // the original bindings. They consume none of the user's 64 control slots.
  const defaults = base.defaults;
  if (defaults) {
    for (const binding of defaults.configuration.bindings) {
      const id = binding.commandId;
      // Shipped presets can never acquire a personal write through an
      // override. Omit the preset if any participating control was replaced.
      if (binding.presetTargets) {
        if (binding.presetTargets.every(({ command }) => defaults.controls.has(command)
            && defaults.controls.get(command) === routes.get(command))) bindings.set(id, binding);
        continue;
      }
      const route = defaults.controls.get(id);
      if (!route || routes.has(id)) continue;
      bindings.set(id, binding);
      definitions[id] = defaults.configuration.definitions[id];
      routes.set(id, route);
    }
  }
  // Only concrete bindings can be steps. Presets get their own IDs, never a
  // binding, so neither forward references nor self references can nest them.
  const presets = new Map<string, readonly FixedCommand[]>();
  for (const [id, entry] of Object.entries(data.presets ?? {})) {
    try {
      if (!validatePresetId(id)) throw new Error('Expected user.preset.name');
      if (bundled || Object.hasOwn(definitions, id)) throw new Error('Presets need distinct personal command IDs');
      const { label, steps } = checked(entry, validatePreset);
      const resolved = steps.map((step, index) => {
        const binding = bindings.get(step.command);
        const target = binding && compiler.normalizeFixedCommand(definitions[step.command], binding, step);
        if (!target) throw new Error(`Step ${index + 1} has an unavailable command or invalid value (${step.command})`);
        return target;
      });
      presets.set(id, resolved);
      definitions[id] = { id, label, group: 'presets', kind: 'preset', input: { kind: 'none' } };
    } catch (error) {
      if (!reportIssue) throw error;
      reportIssue(new Error(`presets.${id}: ${(error as Error).message}`));
    }
  }
  const configuration = { id: base.id, bindings: [...bindings.values()], definitions, ...(presets.size ? { presets } : {}) };
  return { profile: base.profile, key, name: name || base.name, titles, configuration, controls: routes,
    aliases: compileAliases(data, compiler, configuration, reportIssue) };
}

function directory(folder: string) {
  const stat = fs.lstatSync(folder, { throwIfNoEntry: false });
  if (!stat) return false;
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Expected a regular folder without links');
  return true;
}

export function listUserAircraftFiles(root: string) {
  const custom = path.join(root, 'Custom');
  const folder = path.join(custom, 'Aircraft');
  const files: string[] = [];
  let count = 0;
  if (directory(root) && directory(custom) && directory(folder)) {
    const dir = fs.opendirSync(folder);
    try {
      let entry;
      while ((entry = dir.readSync())) {
        if (++count > 512) throw new Error('Too many directory entries');
        if (!/\.yaml$/i.test(entry.name)) continue;
        files.push(entry.name);
        if (files.length > 64) throw new Error('At most 64 aircraft files are supported');
      }
    } finally { dir.closeSync(); }
  }
  return { folder, files: files.sort(), canCreate: count < 512 && files.length < 64 };
}

// The active view is distinct from the cached bundled object, including when two
// local aircraft share a base. Only the view receives local aircraft data.
class UserAircraft {
  private views = new WeakMap<object, CompiledAircraft>();
  private readonly studios = new Map<string, object>();
  private readonly titles = new Map<string, object>();
  readonly profiles: { name: string; qualifiedId: string; simulator: string }[] = [];
  readonly issues: string[] = [];
  aliases: CompiledAliases = {};
  get(profile: unknown) { return profile && typeof profile === 'object' ? this.views.get(profile) : undefined; }
  studio(key: string) { return this.studios.get(key); }
  // The editor also needs an effective view, without publishing it to the
  // current profile list or changing the aircraft selected for live commands.
  createView(plane: CompiledAircraft, aircraft?: LocalAircraft): object {
    const base: { aircraft?: object } = plane.profile;
    const view = aircraft ? { ...base, name: plane.name, aircraft: { ...base.aircraft, ...aircraft } } : { ...base };
    // Spreading a profile drops its non-enumerable telemetry and aircraft
    // getters. Rebind them to the view so local detents are visible too.
    attachLegacyCompatibilityAliases(view);
    this.views.set(view, plane);
    return view;
  }
  select<T extends object>(base: T, key: string, title: unknown): T {
    const exact = this.titles.get(normalizeAircraftTitle(title));
    const view = exact && this.get(exact)?.profile === base ? exact : this.studios.get(key);
    return view ? view as T : base;
  }

  load(root: string, compiler: AircraftControlCompiler, familyMembers: (key: string) => readonly string[]) {
    this.views = new WeakMap();
    this.studios.clear();
    this.titles.clear();
    this.profiles.length = this.issues.length = 0;
    this.aliases = {};
    const report = (file: string, error: unknown) => {
      const reason = error instanceof Error && !('code' in error) ? error.message : 'Cannot read file or directory';
      this.issues.push(`${file}: ${reason}`.replace(/[\p{C}<>]/gu, ' ').slice(0, 180));
    };
    const folder = path.join(root, 'Custom');
    try {
      if (!directory(root) || !directory(folder)) return;
      const voice = path.join(folder, 'voice.yaml');
      try {
        if (fs.lstatSync(voice, { throwIfNoEntry: false })) {
          this.aliases = compileAliases(checked(readUserYaml(voice), validateVoice), compiler, undefined,
            error => report('voice.yaml', error));
        }
      } catch (error) { report('voice.yaml', error); }
      const { folder: aircraft, files } = listUserAircraftFiles(root);
      const pending = new Map<string, { plane: CompiledAircraft; claims: string[]; aircraft?: LocalAircraft }>();
      const separateOverrides = new Set<string>();
      const claimed = new Set<string>(), conflicts = new Set<string>();
      for (const file of files) {
        try {
          const document = readAircraft(path.join(aircraft, file), separateOverrides);
          const plane = compileAircraft(document, compiler, false, error => report(file, error));
          const claims = [plane.key, ...plane.titles.map(title => 'title:' + title)];
          for (const claim of claims) {
            if (claimed.has(claim)) conflicts.add(claim);
            claimed.add(claim);
          }
          pending.set(file, { plane, claims, aircraft: document.aircraft });
        } catch (error) { report(file, error); }
      }
      for (const [file, { plane, claims, aircraft }] of pending) {
        if (claims.some(claim => conflicts.has(claim))) {
          report(file, new Error('Duplicate profile, override or aircraft title'));
          continue;
        }
        const view = this.createView(plane, aircraft);
        this.studios.set(plane.key, view);
        for (const title of plane.titles) this.titles.set(title, view);
        this.profiles.push({ qualifiedId: plane.key, name: plane.name, simulator: plane.key.split('/')[1] });
        const siblings = familyMembers(plane.key).filter(key => !separateOverrides.has(key));
        if (!siblings.length || !plane.configuration.presets?.size) continue;
        // Never transfer personal writes or fall back to a stock command
        // with the same identifier as a replacement.
        const presets = Object.fromEntries([...plane.configuration.presets]
          .filter(([, steps]) => steps.every(step => !plane.controls.has(step.command)))
          .map(([id, steps]) => [id, { label: plane.configuration.definitions[id].label, steps }]));
        if (!Object.keys(presets).length) continue;
        const aliases = Object.fromEntries(Object.entries(plane.aliases)
          .filter(([, alias]) => alias.command && Object.hasOwn(presets, alias.command)));
        for (const key of siblings) {
          try {
            // Missing bindings on another model are expected. Compile independently
            // so an unavailable step disables its whole preset and masks its phrase.
            const sibling = compileAircraft({ override: key, presets, aliases }, compiler, false, () => {});
            if (sibling.configuration.presets?.size || Object.keys(sibling.aliases).length) {
              this.studios.set(key, this.createView(sibling));
            }
          } catch (error) { report(file, error); }
        }
      }
    } catch (error) { report('Custom', error); }
  }
}

export const userAircraft = new UserAircraft();
