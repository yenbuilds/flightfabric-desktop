// User data has no access to the bundled integration registry. The catalogue
// translates declarations into typed commands and private simulator targets.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createDocumentValidator, readUserYaml } from '../integration-engine/yaml-reader';
import type { AircraftCommandBinding, AircraftCommandDefinition, AircraftCommandInput } from '../integration-engine/schemas/command-schema';

type Press = { lvar?: string; inputEvent?: string; value?: number; release?: number };
type Control = Press & {
  label?: string; input?: 'boolean' | 'enum' | 'number' | 'button' | 'rotary';
  readLvar?: string; values?: Record<string, number>; standard?: true;
  min?: number; max?: number; step?: number; units?: string;
  increase?: Press; decrease?: Press;
};
type Alias = { command: string; value?: boolean | string | number };
type Document = {
  override?: string; id?: string; name?: string; match?: { msfsTitles: string[] };
  add?: Record<string, Control>; replace?: Record<string, Control>; aliases?: Record<string, Alias>;
};
type StandardWrite = {
  type: 'standard'; name: string; control: 'lights' | 'autopilot' | 'radios' | 'spoilers' | 'autobrake';
  operation: 'set' | 'setStandby' | 'increment' | 'decrement';
};
type Write = { type: 'lvar' | 'input-event'; name: string; release?: number } | StandardWrite;
type LocalControl = {
  field: string; read?: string; decode?: Record<string, unknown>; writes: Map<string, Write>;
};
type Configuration = {
  id: string; bindings: readonly AircraftCommandBinding[];
  definitions: Readonly<Record<string, AircraftCommandDefinition>>;
};
type Aircraft = {
  key: string; name: string; titles: string[]; profile: object; configuration: Configuration;
  controls: Map<string, LocalControl>; aliases: Record<string, Alias>;
};
type Compiler = {
  base: (override: string | undefined, titles: readonly string[]) => { profile: object; name: string; bindings: readonly AircraftCommandBinding[]; id: string } | null;
  definitions: Configuration['definitions'];
  speechPatterns: readonly string[];
  eligible: (profile: object, binding: AircraftCommandBinding) => boolean;
  normalizeAlias: (definition: AircraftCommandDefinition, binding: AircraftCommandBinding | undefined, alias: Alias) => Alias | null;
};

const GENERIC = 'bundled/msfs/generic';
const lightId = /^lights\.(nav|beacon|strobe|landing|taxi|wing|logo|wheelWell)\.set$/;
const { definitions } = require('../profiles/user-aircraft-schema.json');
const validateVoice = createDocumentValidator<Document>({ definitions, $ref: '#/definitions/voice' });
const validateAircraft = createDocumentValidator<Document>({ definitions, $ref: '#/definitions/aircraft' });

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

function normalizeTitle(title: unknown) {
  return typeof title === 'string' ? title.trim().replace(/\s+/g, ' ').toLowerCase() : '';
}

function read(file: string, voice = false) {
  const data = readUserYaml(file);
  const validate = voice ? validateVoice : validateAircraft;
  if (!validate(data)) {
    const issue = validate.errors?.[0];
    const key = issue?.params.additionalProperty ?? issue?.params.missingProperty ?? '';
    throw new Error(`${issue?.instancePath || 'document'} ${key} ${issue?.message || 'invalid'}`);
  }
  return data;
}

function compileAliases(data: Document, compiler: Compiler, configuration?: Configuration) {
  const result: Record<string, Alias> = Object.create(null);
  if (!data.aliases) return result;
  // Reserve built-in literals and value slots even on an aircraft which lacks
  // the command. The live interpreter also checks its aircraft-specific forms.
  const literals = new Set<string>();
  const slots: string[][] = [];
  for (const raw of compiler.speechPatterns) {
    const pattern = raw.toLowerCase();
    if (!pattern.includes('{value}')) literals.add(pattern);
    else {
      const [prefix, suffix] = pattern.split('{value}').map(part => part.trim());
      slots.push([prefix, suffix]);
      if (prefix.startsWith('set ')) slots.push([prefix.slice(4), suffix]);
    }
  }
  for (const [phrase, alias] of Object.entries(data.aliases || {})) {
    const key = phrase.toLowerCase();
    const definition = (configuration?.definitions ?? compiler.definitions)[alias.command];
    const binding = configuration?.bindings.find(item => item.commandId === alias.command);
    const occupied = literals.has(key) || slots.some(([prefix, suffix]) => (prefix || suffix)
      && (!prefix || key === prefix || key.startsWith(prefix + ' '))
      && (!suffix || key === suffix || key.endsWith(' ' + suffix)));
    if (result[key] || occupied || /^(show|open) .+ panel$/.test(key)) {
      throw new Error(`Duplicate or reserved phrase "${phrase}"`);
    }
    const numeric = key.endsWith(' {value}');
    const normalized = definition && (!configuration || binding)
      && (alias.command.startsWith('user.') || (binding?.speech ?? definition.speech)?.patterns.length)
      && (numeric ? (binding?.input ?? definition.input).kind === 'number' && alias.value === undefined && alias
        : compiler.normalizeAlias(definition, binding, alias));
    if (!normalized) {
      throw new Error(`aliases.${phrase} has an unavailable command or invalid value`);
    }
    result[key] = normalized;
  }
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
      return { kind: 'number', min, max, step, units };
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

function compileAircraft(data: Document, compiler: Compiler): Aircraft {
  const { override, id, name, match } = data;
  if (override ? (id || name || match || override === GENERIC) : (!id || !name || !match)) {
    throw new Error('Use either a concrete override or id, name and match.msfsTitles');
  }
  const key = override || `local/msfs/${id}`;
  const titles = match?.msfsTitles.map(normalizeTitle) || [];
  if (titles.some(title => !title) || new Set(titles).size !== titles.length) throw new Error('Empty or repeated aircraft title');
  const base = compiler.base(override, titles);
  if (!base) throw new Error('Unknown or abstract aircraft');
  const bindings = new Map(base.bindings.map(item => [item.commandId, item]));
  const definitions = { ...compiler.definitions };
  const routes = new Map<string, LocalControl>();
  for (const mode of ['add', 'replace'] as const) {
    for (const [commandId, item] of Object.entries(data[mode] || {})) {
      const existing = bindings.get(commandId);
      const custom = commandId.startsWith('user.');
      const standard = item.standard ? standardWrite(commandId) : undefined;
      const description = `${mode}.${commandId}`;
      if (routes.has(commandId) || Boolean(existing) !== (mode === 'replace')) {
        throw new Error(`${description} conflicts with an existing binding or is missing its replacement target`);
      }
      const original = definitions[commandId];
      if (item.standard && !standard) throw new Error(`${description} needs a supported target`);
      if (!custom && (!original || (!standard && !lightId.test(commandId) && !sharedSelectors.test(commandId)) || item.label || item.input
          || (existing && !compiler.eligible(base.profile, existing)))) {
        throw new Error(`${description} is not an eligible control`);
      }
      const input = custom ? customInput(item, description) : existing?.input ?? original.input;
      const { route, binding } = compileControl(item, commandId, input, `userControl.value${routes.size}`, description, standard);
      routes.set(commandId, route);
      definitions[commandId] = custom
        ? { id: commandId, label: item.label!, group: 'user', input }
        : { ...original, input, indication: undefined };
      bindings.set(commandId, { ...binding, ...(existing?.speech ? { speech: existing.speech } : {}) });
    }
  }
  if (routes.size > 64 || (!routes.size && (!override || !data.aliases))) throw new Error('Expected 1 to 64 controls or an override with aliases');
  const configuration = { id: base.id, bindings: [...bindings.values()], definitions };
  return { profile: base.profile, key, name: name || base.name, titles, configuration, controls: routes, aliases: compileAliases(data, compiler, configuration) };
}

function directory(folder: string) {
  const stat = fs.lstatSync(folder, { throwIfNoEntry: false });
  if (!stat) return false;
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Expected a regular folder without links');
  return true;
}

// The active view is distinct from the cached bundled object, including when two
// local aircraft share a base. No document data is spread into the trusted profile.
class UserAircraft {
  private views = new WeakMap<object, Aircraft>();
  private readonly studios = new Map<string, object>();
  private readonly titles = new Map<string, object>();
  readonly profiles: { name: string; qualifiedId: string; simulator: string }[] = [];
  readonly issues: string[] = [];
  aliases: Record<string, Alias> = {};
  get(profile: unknown) { return profile && typeof profile === 'object' ? this.views.get(profile) : undefined; }
  studio(key: string) { return this.studios.get(key); }
  select<T extends object>(base: T, key: string, title: unknown): T {
    const exact = this.titles.get(normalizeTitle(title));
    const view = exact && this.get(exact)?.profile === base ? exact : this.studios.get(key);
    return view ? view as T : base;
  }

  load(root: string, compiler: Compiler) {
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
    const aircraft = path.join(folder, 'Aircraft');
    try {
      if (!directory(root) || !directory(folder)) return;
      const voice = path.join(folder, 'voice.yaml');
      try {
        if (fs.lstatSync(voice, { throwIfNoEntry: false })) this.aliases = compileAliases(read(voice, true), compiler);
      } catch (error) { report('voice.yaml', error); }
      if (!directory(aircraft)) return;
      const files: string[] = [];
      const dir = fs.opendirSync(aircraft);
      try {
        let entry;
        let count = 0;
        while ((entry = dir.readSync())) {
          if (++count > 512) throw new Error('Too many directory entries');
          if (!/\.yaml$/i.test(entry.name)) continue;
          files.push(entry.name);
          if (files.length > 64) throw new Error('At most 64 aircraft files are supported');
        }
      } finally { dir.closeSync(); }
      const pending = new Map<string, { plane: Aircraft; claims: string[] }>();
      const claimed = new Set<string>(), conflicts = new Set<string>();
      for (const file of files.sort()) {
        try {
          const plane = compileAircraft(read(path.join(aircraft, file)), compiler);
          if (Object.keys(plane.aliases).some(key => Object.hasOwn(this.aliases, key))) {
            throw new Error('Repeated phrase from voice.yaml');
          }
          const claims = [plane.key, ...plane.titles.map(title => 'title:' + title)];
          for (const claim of claims) {
            if (claimed.has(claim)) conflicts.add(claim);
            claimed.add(claim);
          }
          pending.set(file, { plane, claims });
        } catch (error) { report(file, error); }
      }
      for (const [file, { plane, claims }] of pending) {
        if (claims.some(claim => conflicts.has(claim))) {
          report(file, new Error('Duplicate profile, override or aircraft title'));
          continue;
        }
        const view = { ...plane.profile };
        this.views.set(view, plane);
        this.studios.set(plane.key, view);
        for (const title of plane.titles) this.titles.set(title, view);
        this.profiles.push({ qualifiedId: plane.key, name: plane.name, simulator: 'msfs' });
      }
    } catch (error) { report('Custom', error); }
  }
}

export const userAircraft = new UserAircraft();
