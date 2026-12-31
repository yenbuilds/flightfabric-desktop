// Preset Studio owns editing one personal aircraft file. The startup loader
// owns selection and activation. Studio never reloads it or opens voice.yaml.
import { createHash } from 'node:crypto';
import * as path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { YAMLMap, YAMLSeq } from 'yaml';
import { createDocumentValidator, parseUserYamlDocument, readUserYamlText, strictObject } from '../integration-engine/yaml-reader';
import { personalAircraftCompiler } from './aircraft-command-catalogue';
import {
  compileAircraft, listUserAircraftFiles, normalizeAircraftTitle, userAircraft, validateAircraftDocument,
  type CompiledAircraft, type PersonalPreset,
} from './user-aircraft';

const { loadUserAircraftBase } = require('../profiles/aircraft-profile-loader.js') as {
  loadUserAircraftBase: Parameters<typeof personalAircraftCompiler>[0];
};
type Target = { rootDir: string; targetPath: string; allowedBasenames: string[]; operation: string };
const { safeReplaceTextFileSync } = require('../../utils/safe-fs.js') as {
  safeReplaceTextFileSync: (target: Target & { data: string }) => string;
};

type StudioPreset = PersonalPreset & { id: string; phrases: string[] };
type Snapshot = {
  revision: string; presets: StudioPreset[]; profile: object;
  aliases: CompiledAircraft['aliases']; incompletePhrases: readonly string[];
};
type Edit = { type: 'create'; preset: StudioPreset }
  | { type: 'update'; preset: StudioPreset; stepOrigins?: (number | null)[] }
  | { type: 'delete'; id: string };
type Yaml = ReturnType<typeof parseUserYamlDocument>;

const { definitions } = require('../profiles/user-aircraft-schema.json');
const id = definitions.presets.propertyNames;
const presetFields = definitions.presets.additionalProperties.properties;
const presetSchema = strictObject({
  id, ...presetFields,
  phrases: { type: 'array', maxItems: definitions.aliases.maxProperties, items: definitions.aliases.propertyNames },
});
const validateEdit = createDocumentValidator<Edit>({
  definitions,
  oneOf: [
    strictObject({ type: { const: 'delete' }, id }),
    strictObject({ type: { const: 'create' }, preset: presetSchema }),
    strictObject({ type: { const: 'update' }, preset: presetSchema, stepOrigins: {
      type: 'array', maxItems: presetFields.steps.maxItems, items: { type: 'integer', minimum: 0, nullable: true },
    } }, ['type', 'preset']),
  ],
});
const compiler = personalAircraftCompiler(loadUserAircraftBase);
// Incomplete settings are reserved across aircraft, including commands absent in this editor's catalogue.
const incompletePhrases = Object.freeze([...compiler.incompletePhrases]);

/** Only these messages are suitable for forwarding to the desktop editor. */
export class PresetStudioError extends Error {
  constructor(message: string, readonly needsReload = false) { super(message); }
}

function fileConflict() {
  return new PresetStudioError('The aircraft file changed. Reload before editing again.', true);
}

function checked<T>(context: string, operation: () => T): T {
  try { return operation(); }
  catch (error) {
    if (error instanceof PresetStudioError) throw error;
    // Keep OS errors, absolute paths and parser internals out of replies.
    const detail = error instanceof Error && !('code' in error) && !/[/\\]/.test(error.message)
      ? ' ' + error.message : '';
    throw new PresetStudioError((context + detail).replace(/[\p{C}<>]/gu, ' ').slice(0, 200));
  }
}

function snapshot(key: string, file: string, source: string | undefined,
  data: ReturnType<typeof validateAircraftDocument>): Snapshot {
  // Unlike startup, refuse a partial compilation. Saving must never discard
  // a disabled alias or silently change a broken sequence in the same file.
  const plane = compileAircraft(data, compiler);
  if (plane.key !== key) throw fileConflict();
  const phrases = Object.keys(data.aliases ?? {});
  const presets: StudioPreset[] = [];
  for (const [id, steps] of plane.configuration.presets ?? []) {
    presets.push({ id, label: plane.configuration.definitions[id].label, steps: [...steps],
      phrases: phrases.filter(phrase => plane.aliases[phrase.toLowerCase()].command === id) });
  }
  const revision = createHash('sha256').update(JSON.stringify([key, file, source])).digest('hex');
  return { revision, presets, profile: userAircraft.createView(plane, data.aircraft), aliases: plane.aliases, incompletePhrases };
}

function openAircraft(root: string, key: string) {
  const match = typeof key === 'string' && /^(bundled\/xplane|bundled\/msfs|local\/msfs)\/([a-z0-9][a-z0-9_-]{0,63})$/.exec(key);
  if (!match || !path.isAbsolute(root)) throw new PresetStudioError('Select a supported aircraft.');
  const { folder, files, canCreate } = checked('Cannot check the Custom aircraft folder.', () => listUserAircraftFiles(root));
  let target: { file: string; source: string; yaml: Yaml; titles: string[]; data: ReturnType<typeof validateAircraftDocument> } | undefined;
  const otherTitles = new Set<string>();
  for (const file of files) {
    // A malformed file could be another override for this key. Do not create
    // a competing file or guess which of two aircraft owns a shared title.
    const entry = checked(`Check ${file} before editing presets.`, () => {
      const source = readUserYamlText(path.join(folder, file));
      const yaml = parseUserYamlDocument(source);
      const data = validateAircraftDocument(yaml.toJS({ maxAliasCount: 0 }));
      return { file, source, yaml, data, key: data.override ?? 'local/msfs/' + data.id,
        titles: data.match?.msfsTitles.map(normalizeAircraftTitle) ?? [] };
    });
    if (entry.key !== key) {
      for (const title of entry.titles) otherTitles.add(title);
    } else if (target) throw new PresetStudioError('More than one file defines this aircraft.');
    else target = entry;
  }
  if (target?.titles.some(title => otherTitles.has(title))) {
    throw new PresetStudioError('Multiple aircraft files claim the same MSFS title.');
  }
  const file = target?.file ?? (match[1] === 'bundled/xplane' ? 'xplane-' : '') + match[2] + '.yaml';
  if (!target) {
    if (match[1] === 'local/msfs') throw new PresetStudioError('This local aircraft file is missing.');
    if (!canCreate) throw new PresetStudioError('The aircraft folder is full.');
    if (files.some(name => name.toLowerCase() === file)) throw new PresetStudioError('Another aircraft uses this filename.');
  }
  const yaml = target?.yaml ?? parseUserYamlDocument(`schemaVersion: 1\noverride: ${key}\n`);
  if (!target) yaml.set('presets', yaml.createNode({}));
  const source = target?.source;
  const state = checked(`Cannot edit ${file}.`, () =>
    snapshot(key, file, source, target?.data ?? validateAircraftDocument(yaml.toJS())));
  return { file, source, yaml, state, targetPath: path.join(folder, file) };
}

// Older editors send no step identities. Reserve exact matches across the
// whole sequence before assigning a changed value to a remaining command.
function matchSteps(previous: StudioPreset['steps'], next: StudioPreset['steps']) {
  const unused = new Set(previous.keys());
  function take(step: StudioPreset['steps'][number], exact: boolean) {
    for (const index of unused) {
      if (previous[index].command !== step.command || (exact && previous[index].value !== step.value)) continue;
      unused.delete(index);
      return index;
    }
    return null;
  }
  const exact = next.map(step => take(step, true));
  return exact.map((index, i) => index ?? take(next[i], false));
}

function updateSteps(yaml: Yaml, source: string, entry: string[], previous: StudioPreset['steps'],
  next: StudioPreset['steps'], origins = matchSteps(previous, next)) {
  if (origins.length !== next.length || origins.some((origin, i) => origin !== null &&
      (origins.indexOf(origin) !== i || previous[origin]?.command !== next[i].command))) {
    throw new PresetStudioError('The original preset steps do not match. Reload before editing again.');
  }
  const sequence = yaml.getIn([...entry, 'steps']) as YAMLSeq<YAMLMap>;
  // YAML attaches comments above the first dash to the sequence. Only move
  // contiguous comment lines directly above it, leaving a steps: heading alone.
  if (sequence.commentBefore && !sequence.flow) {
    const lines = source.slice(0, sequence.range[0]).split(/\r?\n/);
    let count = 0;
    for (let i = lines.length - 2; i >= 0 && /^\s*#/.test(lines[i]); i--) count++;
    const comments = sequence.commentBefore.split(/\r?\n/);
    if (count) {
      const first = sequence.items[0];
      first.commentBefore = [...comments.splice(-count), first.commentBefore].filter(Boolean).join('\n');
    }
    // The parser records the separator as a trailing newline on the heading.
    // Only spaceBefore below should emit it, even when the first step has no note.
    sequence.commentBefore = comments.join('\n').replace(/[\r\n]+$/, '') || null;
  }
  sequence.items = origins.map((origin, i) => {
    const step = next[i];
    if (origin === null) return yaml.createNode(step);
    const node = sequence.items[origin];
    if (step.value === undefined) node.delete('value');
    else node.set('value', step.value); // Retain the existing scalar's comments and style.
    return node;
  });
  // Keep a sequence heading distinct when the YAML writer puts it on its own line.
  if (sequence.commentBefore && !sequence.flow) sequence.items[0].spaceBefore = true;
}

function applyEdit({ yaml, source, state }: ReturnType<typeof openAircraft>, edit: Edit, key: string) {
  const preset = edit.type === 'delete' ? undefined : edit.preset;
  const id = edit.type === 'delete' ? edit.id : edit.preset.id;
  const current = state.presets.find(item => item.id === id);
  if (edit.type === 'create' && current) throw new PresetStudioError('This preset ID is already in use.');
  if (edit.type !== 'create' && !current) throw new PresetStudioError('This preset no longer exists.');
  if (!current && state.presets.length >= definitions.presets.maxProperties) {
    throw new PresetStudioError(`Each aircraft can have up to ${definitions.presets.maxProperties} personal presets.`);
  }
  const phrases = preset?.phrases ?? [];
  const otherAliases = Object.keys(state.aliases).length - (current?.phrases.length ?? 0);
  if (otherAliases + phrases.length > definitions.aliases.maxProperties) {
    throw new PresetStudioError(`Each aircraft file can have up to ${definitions.aliases.maxProperties} phrases.`);
  }
  const seen = new Set<string>();
  for (const phrase of phrases) {
    const normalized = phrase.toLowerCase();
    const alias = state.aliases[normalized];
    if (seen.has(normalized) || (alias && alias.command !== id)) {
      throw new PresetStudioError(`The phrase "${phrase}" is already in use.`);
    }
    seen.add(normalized);
  }
  // A profile-only document has no integration until its first edit.
  const base = yaml.has('integration') || yaml.has('profiles') ? ['integration', 'controlDefaults'] : [];
  if (base.length && !yaml.hasIn(base)) yaml.setIn(base, yaml.createNode({ schemaVersion: 1, override: key }));
  const entry = [...base, 'presets', id];
  if (!preset) yaml.deleteIn(entry); // An empty presets map keeps a preset-only override valid.
  else if (!current) yaml.setIn(entry, yaml.createNode({ label: preset.label, steps: preset.steps }));
  else if (edit.type === 'update') {
    yaml.setIn([...entry, 'label'], preset.label);
    updateSteps(yaml, source, entry, current.steps, preset.steps, edit.stepOrigins);
  }
  const aliases = [...base, 'aliases'];
  for (const phrase of current?.phrases ?? []) if (!phrases.includes(phrase)) yaml.deleteIn([...aliases, phrase]);
  for (const phrase of phrases) if (!yaml.hasIn([...aliases, phrase])) yaml.setIn([...aliases, phrase], yaml.createNode({ command: id }));
  if (!phrases.length && !otherAliases) yaml.deleteIn(aliases);
}

export function readPresetStudio(root: string, profileKey: string) {
  return openAircraft(root, profileKey).state;
}

export function savePresetStudio(root: string, profileKey: string, revision: string, edit: unknown) {
  if (!validateEdit(edit)) throw new PresetStudioError('Check the preset ID, label, steps and phrases.');
  const opened = openAircraft(root, profileKey);
  if (opened.state.revision !== revision) throw fileConflict();
  const { file, source, yaml, targetPath } = opened;
  return checked('Cannot save the aircraft file.', () => {
    applyEdit(opened, edit, profileKey);
    let data = yaml.toString({ lineWidth: 0 });
    if (source?.startsWith('\uFEFF')) data = '\uFEFF' + data;
    if (source?.includes('\r\n')) data = data.replace(/\r?\n/g, '\r\n');
    const result = parseUserYamlDocument(data).toJS({ maxAliasCount: 0 });
    if (!isDeepStrictEqual(result, yaml.toJS())) throw new PresetStudioError('Cannot safely preserve this YAML format.');
    const next = snapshot(profileKey, file, data, validateAircraftDocument(result));
    // Keep the final file check and the guarded atomic replacement in one
    // synchronous operation, including changes made outside FlightFabric.
    if (openAircraft(root, profileKey).state.revision !== revision) throw fileConflict();
    safeReplaceTextFileSync({ rootDir: root, targetPath, allowedBasenames: [file], operation: 'presetStudio', data });
    return next;
  });
}
