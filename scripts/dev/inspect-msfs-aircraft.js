#!/usr/bin/env node
'use strict';

// Explicit developer command only. Read metadata, never mount packages, start
// a simulator provider, load desktop settings or execute aircraft expressions.
const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { createHash } = require('node:crypto');
const { SaxesParser } = require('saxes');
const { loadTypeScriptCommonJs } = require('../typescript-source-loader');
const modules = new Map();
const { readBundledDefinitionBytes } = loadTypeScriptCommonJs(
  path.resolve(__dirname, '../../backend/aircraft/integration-engine/yaml-reader.ts'),
  modules,
);

const HELP = [
  'FlightFabric offline MSFS aircraft inspector',
  'node scripts/dev/inspect-msfs-aircraft.js [options]',
  '  --installed NAME     Exact installed MSFS 2024 package directory name',
  '  --source PATH        One aircraft folder or XML, CFG or .fsarchive file instead',
  '  --capture FILE       Saved Input Event inventory or observed-value JSON snapshot',
  '  --after FILE         Compare readings with a second snapshot of the same aircraft',
  '  --restored FILE      Include a third snapshot following restoration',
  '  --profile FILE       One personal aircraft YAML file to compare',
  '  --integration ID     Compare bundled actions and direct controls, e.g. inibuilds-a350',
  '  --expect-config CFG  Require this capture configuration path',
  '  --find TEXT          Search identifiers and filenames in the text report',
  '  --json               Full metadata report on stdout',
  '  --help               Show this help',
  'At least one source, capture or profile is required. No simulator connection or writes.',
].join('\n');
const MiB = 1024 * 1024;
const maxItems = 65536;
const literalId = /^[a-zA-Z0-9_][a-zA-Z0-9_:.-]{0,125}$/;
const plainText = (value, max) => typeof value === 'string' && value.trim().length > 0
  && value.length <= max && !/\p{C}/u.test(value);
const normalPath = value => value.replaceAll('\\', '/').toLowerCase();
const displayValue = value => Number(value.toPrecision(12));

function decode(bytes) {
  const encoding = bytes[0] === 255 && bytes[1] === 254 ? 'utf-16le'
    : bytes[0] === 254 && bytes[1] === 255 ? 'utf-16be' : 'utf-8';
  const text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
  if (text.includes('\0')) throw new Error('Invalid text');
  return text;
}

function installedPackage(name) {
  if (!/^[a-zA-Z0-9_-][a-zA-Z0-9_. -]*$/.test(name) || /[. ]$/.test(name)) {
    throw new Error('Expected a package folder name. Use --source for a path.');
  }
  const { APPDATA, LOCALAPPDATA } = process.env;
  const configs = [
    APPDATA && path.join(APPDATA, 'Microsoft Flight Simulator 2024', 'UserCfg.opt'),
    LOCALAPPDATA && path.join(LOCALAPPDATA, 'Packages', 'Microsoft.Limitless_8wekyb3d8bbwe', 'LocalCache', 'UserCfg.opt'),
  ];
  const matches = new Set();
  for (const config of configs) {
    if (!config || !fs.existsSync(config)) continue;
    const text = decode(readBundledDefinitionBytes(config, MiB));
    const root = /^\s*InstalledPackagesPath\s+"([^"\r\n]+)"\s*$/mi.exec(text)?.[1];
    if (!root || !path.isAbsolute(root)) continue;
    for (const category of ['Community', 'Community2024', 'Official2020', 'Official2024', 'StreamedPackages']) {
      const folder = path.join(root, category, name);
      if (fs.existsSync(folder)) matches.add(folder);
    }
  }
  if (matches.size !== 1) throw new Error('Found ' + matches.size + ' matching packages. Select one folder with --source.');
  return [...matches][0];
}

// Only index visible filenames and exact identifiers already supplied by the
// operator. Neither the container signature nor a name proves readable content.
function archiveInfo(file, bytes, known) {
  const references = new Set();
  const mentions = new Set();
  const header = bytes.subarray(0, 4);
  // Overlap both UTF-16 alignments and narrow text. Never return a token
  // cut by a window boundary, or convert an entire archive to three strings.
  const token = /[a-zA-Z0-9_.:-]+/g;
  for (let offset = 0; offset < bytes.length; offset += MiB) {
    const chunk = bytes.subarray(offset, offset + MiB + 324);
    for (const text of [chunk.toString('latin1'), chunk.toString('utf16le'), chunk.subarray(1).toString('utf16le')]) {
      for (let match; (match = token.exec(text));) {
        const name = match[0];
        if (name.length > 160 || (offset && !match.index) ||
          (offset + chunk.length < bytes.length && token.lastIndex === text.length)) continue;
        if (name.length > 4 && /\.(?:xml|cfg)$/i.test(name)) references.add(name);
        if (known.has(name)) mentions.add(name);
        if (references.size + mentions.size > 4096) throw new Error('Archive metadata limit exceeded');
      }
    }
  }
  return {
    file, header: /^[ -~]{4}$/.test(header.toString('latin1')) ? header.toString('latin1') : header.toString('hex'),
    references: [...references].sort(), mentions: [...mentions].sort(),
  };
}

// Presets and references are intentionally separate. An InputEvent group,
// a template parameter or an RPN reference does not declare a usable preset.
function xmlInfo(file, text) {
  const parser = new SaxesParser();
  // Some projected behavior files repeat Percent on an animation tooltip.
  // Ignore both display hints only in this exact form, keeping line numbers
  // and the original file hash. Duplicate binding attributes must still fail.
  let ignoredTooltips = 0;
  if (/\.behavior\.xml$/i.test(file)) {
    text = text.replace(/<AnimTooltip Percent="[0-9]+(?:\.[0-9]+)?" Percent="[A-Za-z]+">/g, () => {
      ignoredTooltips++;
      return '<AnimTooltip>';
    });
  }
  // MSFS parameter tags can start with digits or contain #PARAM# or @.
  // Make only the tag names inert. Never expand parameters in preset IDs.
  text = text.replace(/<\/?[\w.#@-]+/g, tag => tag.replaceAll('#', '_ff_param_')
    .replaceAll('@', '_ff_at_').replace(/^(<\/?)(?=\d)/, '$1_ff_digit_'));
  parser.ENTITIES.deg = '\u00b0';
  const stack = [];
  const groups = new Set();
  const references = new Set();
  const presets = [];
  let dynamic = 0;
  let active;
  let activeDepth;
  let units = '';
  function inValueCode() {
    return active && stack.length === activeDepth + 2 && stack.at(-2) === 'Value' && stack.at(-1) === 'Code';
  }
  function content(value) {
    if (inValueCode() && value.trim()) active.hasValueCode = true;
    if (active && stack.length === activeDepth + 2 && stack.at(-2) === 'Value' && stack.at(-1) === 'Units') {
      units += value;
    }
    collect(value);
  }
  function collect(value) {
    for (const [, name] of value.matchAll(/\(\s*>?\s*([BLKH]:[a-zA-Z0-9_.:-]{1,126})(?=[,\s)])/gi)) {
      references.add(name);
    }
  }
  parser.on('doctype', () => { throw new Error('DTD is unsupported'); });
  parser.on('error', () => { throw new Error('Invalid XML near line ' + parser.line); });
  parser.on('opentag', ({ name, attributes }) => {
    if (stack.length >= 128) throw new Error('XML depth limit exceeded');
    stack.push(name);
    const id = attributes.ID;
    // Some installed XML declares operations directly on an owner-qualified
    // InputEvent. Keep that evidence distinct from source-format presets.
    const direct = name === 'InputEvent' && Boolean(attributes.OwnerID);
    if (name === 'InputEvent' && !direct && id && literalId.test(id)) groups.add(id);
    if (name === 'UseInputEvent' && id && literalId.test(id)) references.add('UseInputEvent:' + id);
    if (name === 'Extend' && stack.includes('InputEvent')) dynamic++;
    if (direct || (name === 'Preset' && stack.includes('Presets') && stack.includes('InputEvent'))) {
      if (active) throw new Error('Unexpected nested preset');
      if (id && literalId.test(id)) {
        active = { id, element: name, file, line: parser.line, units: null, operations: [],
          hasValueCode: false, setParameterTypes: [] };
        activeDepth = stack.length;
        units = '';
      } else dynamic++;
    }
    // Record literal metadata only. A code reference says nothing about the
    // accepted range or whether the value follows an actual cockpit control.
    if (inValueCode() && attributes.StringID?.trim()) active.hasValueCode = true;
    if (active && stack.length === activeDepth + 3 && name === 'Param' &&
        stack.at(-2) === 'Parameters' && stack.at(-3) === 'Set') {
      if (active.setParameterTypes.length >= 128) throw new Error('Set parameter limit exceeded');
      active.setParameterTypes.push(/^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(attributes.Type ?? '') ? attributes.Type : null);
    }
    if (active && ((stack.length === activeDepth + 1 && ['Set', 'Inc', 'Dec'].includes(name)) ||
      (stack.length === activeDepth + 2 && stack.at(-2) === 'Value' && name === 'Init'))) {
      active.operations.push(name);
    }
    for (const value of Object.values(attributes)) collect(value);
  });
  parser.on('text', content);
  parser.on('cdata', content);
  parser.on('closetag', () => {
    if (active && stack.length === activeDepth) {
      if (/^[a-zA-Z0-9% ._/-]{1,64}$/.test(units.trim())) active.units = units.trim();
      presets.push(active);
      active = undefined;
    }
    stack.pop();
  });
  parser.write(text).close();
  return { presets, groups: [...groups].sort(), references: [...references].sort(), dynamic, ignoredTooltips };
}

function aircraftTitles(text) {
  const titles = new Set();
  let variant = false;
  for (const line of text.split(/\r?\n/)) {
    if (line.trimStart().startsWith('[')) variant = /^\s*\[fltsim\.\d+\]/i.test(line);
    if (!variant) continue;
    const match = /^\s*title\s*=\s*(?:"([^"]+)"|([^;]*))/i.exec(line);
    const title = (match?.[1] ?? match?.[2])?.trim();
    if (plainText(title, 160)) titles.add(title);
  }
  return [...titles];
}

function scanSource(root, known, warnings) {
  const info = { name: path.basename(root), files: [], archives: [], titles: [], presets: [], dynamic: 0 };
  let remaining = 192 * MiB;
  let entries = 0;
  let metadata = 0;
  function visit(location, depth) {
    if (depth > 24) throw new Error('Choose a shallower aircraft folder');
    const file = (path.relative(root, location) || path.basename(root)).replaceAll('\\', '/');
    if (!plainText(file, 1024)) throw new Error('Invalid source filename');
    const ext = path.extname(location).toLowerCase();
    let stat;
    try { stat = fs.lstatSync(location); }
    catch (error) {
      if (!depth) throw error;
      warnings.push(file + ' skipped (' + error.code + ')');
      return;
    }
    if (stat.isSymbolicLink()) {
      if (!depth) throw new Error('Select the real aircraft folder, not a link');
      warnings.push(file + ' skipped (link)');
      return;
    }
    if (stat.isDirectory()) {
      let children;
      try {
        children = [];
        const directory = fs.opendirSync(location);
        try {
          for (let entry; (entry = directory.readSync());) {
            if (++entries > 50000) throw new Error('Directory entry limit exceeded');
            if (entry.isDirectory() || entry.isSymbolicLink() || /\.(?:fsarchive|xml|cfg)$/i.test(entry.name)) {
              children.push(entry.name);
            }
          }
        } finally { directory.closeSync(); }
      } catch (error) {
        if (!depth || !error.code) throw error;
        warnings.push(file + ' skipped (' + error.code + ')');
        return;
      }
      for (const name of children.sort()) visit(path.join(location, name), depth + 1);
      return;
    }
    if (!stat.isFile() || !['.fsarchive', '.xml', '.cfg'].includes(ext)) {
      if (!depth) throw new Error('Choose an aircraft directory, .fsarchive, .xml or .cfg file');
      return;
    }
    const limit = (ext === '.fsarchive' ? 64 : 8) * MiB;
    if (stat.size > limit) {
      warnings.push(file + ' skipped (exceeds ' + limit / MiB + ' MiB)');
      return;
    }
    if (stat.size > remaining) throw new Error('Source exceeds 192 MiB. Select a smaller folder.');
    try {
      const bytes = readBundledDefinitionBytes(location, Math.min(limit, remaining));
      remaining -= bytes.length;
      const item = { file, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
      if (ext === '.fsarchive') {
        const archive = archiveInfo(file, bytes, known);
        info.archives.push(archive);
        metadata += archive.references.length + archive.mentions.length;
      } else if (ext === '.xml') {
        if (!bytes.length) throw new Error('Empty XML');
        const { presets, groups, references, dynamic, ignoredTooltips } = xmlInfo(file, decode(bytes));
        if (ignoredTooltips) warnings.push(file + ' ignored repeated Percent attributes on ' + ignoredTooltips + ' animation tooltips');
        info.presets.push(...presets);
        info.dynamic += dynamic;
        metadata += presets.length + references.length + groups.length;
        Object.assign(item, { groups, references, dynamic });
      } else if (path.basename(location).toLowerCase() === 'aircraft.cfg') {
        item.titles = aircraftTitles(decode(bytes));
        metadata += item.titles.length;
        info.titles.push(...item.titles);
      }
      info.files.push(item);
    } catch (error) {
      if (!depth) throw error;
      warnings.push(file + ' skipped (' + (error.code || error.message) + ')');
    }
    if (metadata > maxItems) throw new Error('Too many metadata entries. Select a smaller folder.');
  }
  visit(root, 0);
  info.titles = [...new Set(info.titles)];
  if (!info.files.length) warnings.push('No readable XML, CFG or archive files found.');
  return info;
}

function readCapture(file) {
  const raw = JSON.parse(decode(readBundledDefinitionBytes(file, 12 * MiB, true)));
  // A menu capture can attach selection metadata to a bare sidecar response.
  // Only carry the identity fields forward, and never choose between conflicting records.
  function recorded(field, limit) {
    const supplied = raw?.[field];
    const selected = raw?.context?.[field];
    if (supplied !== undefined && selected !== undefined && supplied !== selected) {
      throw new Error('Conflicting capture ' + field);
    }
    const value = supplied === undefined ? selected : supplied;
    if (value !== undefined && !plainText(value, limit)) throw new Error('Invalid capture ' + field);
    return value;
  }
  const title = recorded('title', 160);
  const profileKey = recorded('profileKey', 100);
  const events = new Map();
  if (raw?.type === 'inputEventInventory') {
    if (raw.ok !== true || raw.complete !== true || raw.error != null || !plainText(raw.aircraft, 1024)
      || !Array.isArray(raw.events) || raw.events.length > maxItems) {
      throw new Error('Expected a complete, successful inventory with an aircraft configuration path');
    }
    const hashes = new Map();
    for (const tuple of raw.events) {
      if (!Array.isArray(tuple) || tuple.length !== 3) throw new Error('Malformed Input Event tuple');
      const [name, hash, kind] = tuple;
      if (!plainText(name, 126) || typeof hash !== 'string' || !/^(0|[1-9]\d{0,19})$/.test(hash)
        || BigInt(hash) > 0xffffffffffffffffn || ![0, 1].includes(kind)) throw new Error('Invalid Input Event descriptor');
      const previous = hashes.get(hash);
      if (previous) events.get(previous).status = 'ambiguous';
      // Session hashes never go into the report or a command.
      const status = previous || events.has(name) ? 'ambiguous' : kind === 0 ? 'listed' : 'non-numeric';
      events.set(name, { name, status });
      hashes.set(hash, name);
    }
    return { kind: 'inventory', title, cfg: raw.aircraft, profileKey, events: [...events.values()] };
  }
  if (!plainText(raw?.title, 160) || !plainText(raw.cfg, 1024) || !raw.observed
    || typeof raw.observed !== 'object' || Array.isArray(raw.observed) || raw.type !== undefined
    || raw.ok === false || raw.complete === false || raw.error != null || Object.keys(raw.observed).length > maxItems) {
    throw new Error('Expected a snapshot with title, cfg and observed values');
  }
  for (const [name, value] of Object.entries(raw.observed)) {
    if (!plainText(name, 126) || !Number.isFinite(value)) throw new Error('Invalid observed Input Event name or value');
    events.set(name, { name, status: 'observed', observed: value });
  }
  if (raw.time !== undefined && (!plainText(raw.time, 64) || !Number.isFinite(Date.parse(raw.time)))) {
    throw new Error('Invalid snapshot timestamp');
  }
  return { kind: 'snapshot', title, cfg: raw.cfg, profileKey,
    time: raw.time, events: [...events.values()] };
}

function readProfile(file) {
  const { readAircraft, normalizeAircraftTitle } = loadTypeScriptCommonJs(
    path.resolve(__dirname, '../../backend/aircraft/control/user-aircraft.ts'), modules,
  );
  const data = readAircraft(file);
  if (data.override && (data.id || data.match || data.name)) throw new Error('Mixed profile identity');
  if (Object.keys(data.add || {}).some(id => Object.hasOwn(data.replace || {}, id))) {
    throw new Error('A command cannot appear in both add and replace');
  }
  return {
    key: data.override || 'local/msfs/' + data.id,
    titles: data.match?.msfsTitles, normalizeAircraftTitle, aliases: data.aliases, fields: data.fields,
    controls: Object.entries({ ...data.replace, ...data.add }),
  };
}

// Use the same expansion and validation as the bundled catalogue, including
// fixed selectors that define multiple actions for a single Input Event.
function readIntegration(id, samples, warnings) {
  if (!/^[a-z][a-z0-9-]{0,62}$/.test(id)) throw new Error('Expected a bundled integration ID');
  const { loadAircraftIntegrationDefinition } = loadTypeScriptCommonJs(
    path.resolve(__dirname, '../../backend/aircraft/integration-engine/integration-loader.ts'), modules,
  );
  const definition = loadAircraftIntegrationDefinition(
    path.resolve(__dirname, '../../backend/aircraft/aircraft-definitions/integrations', id + '.yaml'), id,
  );
  const controls = [];
  for (const [action, { routes }] of Object.entries(definition.actions)) {
    for (const route of routes) {
      if (route.transport !== 'input-event') continue;
      // A single action can operate several switches, e.g. both MAX landing lights.
      for (const event of route.events ?? [route]) controls.push([action, { ...event, id: route.id }]);
    }
  }
  const { trustedProfileKeys, controlDefaults } = definition;
  const profile = { key: id, trustedProfileKeys, controls };
  if (!controlDefaults) return profile;
  // A shared adapter can own defaults for just one of its profiles. Without
  // a capture we can list them, but comparing samples requires their key.
  if (trustedProfileKeys.length > 1 && samples.some(s => s.profileKey !== controlDefaults.override)) {
    if (samples.some(s => !s.profileKey)) warnings.push('Shared integration. Record the profile key on every capture to compare profile-specific defaults.');
    return profile;
  }
  controls.push(...Object.entries({ ...controlDefaults.replace, ...controlDefaults.add }));
  return { ...profile, defaultsProfileKey: controlDefaults.override, aliases: controlDefaults.aliases };
}

// A change is a recorded observation. It says nothing about the cause, the
// switch position in the cockpit or an unobserved event between samples.
function compareReadings(before, after, restored) {
  const samples = restored ? [before, after, restored] : [before, after];
  if (samples.some(s => s?.kind !== 'snapshot' || s.title !== before.title || normalPath(s.cfg) !== normalPath(before.cfg))
    || new Set(samples.map(s => s.profileKey).filter(Boolean)).size > 1) {
    throw new Error('Use snapshots of the same aircraft title and configuration for each reading');
  }
  const times = samples.map(s => s.time ?? null);
  let previous;
  for (const time of times) {
    if (time === null) continue;
    const now = Date.parse(time);
    if (previous !== undefined && now <= previous) throw new Error('Snapshot times must be strictly increasing');
    previous = now;
  }
  const values = samples.map(s => new Map(s.events.map(e => [e.name, e.observed])));
  const changes = [];
  const incomplete = [];
  let unchanged = 0;
  for (const name of new Set(values.flatMap(map => [...map.keys()]))) {
    const [start, next, end] = values.map(map => map.get(name) ?? null);
    const row = { name, before: start, after: next, restored: end };
    if (start === null || next === null || end === null) incomplete.push(row);
    else if (start !== next || (restored && end !== start)) changes.push(row);
    else unchanged++;
  }
  return { times, changes, incomplete, unchanged };
}

function checkIdentity(profile, capture) {
  if (!profile || !capture) return;
  const keys = profile.trustedProfileKeys || [profile.key];
  if (capture.profileKey && !keys.includes(capture.profileKey)) throw new Error('Capture profile key does not match the YAML');
  if (profile.titles && capture.title) {
    const normalized = profile.normalizeAircraftTitle;
    if (!profile.titles.some(t => normalized(t) === normalized(capture.title))) {
      throw new Error('Capture title does not match the selected personal profile');
    }
    return 'title-match';
  }
  return capture.profileKey ? 'profile-key-match' : 'unchecked';
}

function compare(profile, capture, source, identity) {
  const events = new Map(capture?.events.map(event => [event.name, event]));
  const xml = new Map();
  for (const { id } of source?.presets || []) xml.set(id, (xml.get(id) || 0) + 1);
  const bindings = [];
  const standard = [];
  const lvars = [];
  for (const [command, control] of profile?.controls || []) {
    if (control.standard) standard.push(command);
    if (control.readLvar) lvars.push({ command, read: control.readLvar });
    const fieldId = control.readback?.fieldId ?? control.readField;
    // Bundled action readbacks refer to the adapter's own field contract.
    if (fieldId && !profile.trustedProfileKeys) {
      const read = profile.fields?.[fieldId]?.sources[0].route.name;
      if (!read || control.readLvar || (control.readField && control.readback)) {
        throw new Error(command + ' needs one read source from this document');
      }
      lvars.push({ command, read, fieldId, role: control.readback ? 'readback' : 'indication' });
    }
    const routes = control.increase ? [['increase', control.increase], ['decrease', control.decrease]] : [[undefined, control]];
    for (const [direction, route] of routes) {
      const { value, release } = route;
      const { values, units, step } = control;
      const declared = { value, release, values, units, step };
      if (route.lvar) lvars.push({ command, direction, write: route.lvar, declared });
      const event = route.inputEvent;
      if (!event) continue;
      const sample = events.get(event);
      const status = sample?.status || (!capture ? 'no-capture' : capture.kind === 'snapshot' ? 'not-sampled' : 'not-listed');
      const owner = route.id ? { action: command, route: route.id } : { command, direction };
      const entry = { ...owner, event, status, xmlMatches: xml.get(event) || 0, observed: sample?.observed, declared };
      if (control.input === 'number' && control.min != null && control.max != null) {
        entry.declaredRange = [control.min, control.max];
        if (entry.observed < control.min || entry.observed > control.max) entry.reviewScale = true;
      }
      bindings.push(entry);
    }
  }
  const mapped = new Set(bindings.map(b => b.event));
  const candidates = (capture?.events || []).filter(e => ['listed', 'observed'].includes(e.status) && !mapped.has(e.name))
    .map(e => ({ event: e.name, xmlMatches: xml.get(e.name) || 0 }));
  return {
    profile: profile?.key, identity, trustedProfileKeys: profile?.trustedProfileKeys, defaultsProfileKey: profile?.defaultsProfileKey,
    aliases: Object.keys(profile?.aliases || {}).length, bindings, standard, lvars, candidates,
  };
}

function printMatches(query, { source, capture, comparison }) {
  let count = 0;
  const pattern = query.toLowerCase();
  const match = (label, value) => {
    if (!value.toLowerCase().includes(pattern)) return;
    if (++count <= 50) console.log('  %s  %s', label, value);
  };
  for (const b of comparison.bindings) {
    const target = b.declared.value == null ? '' : 'YAML value ' + b.declared.value;
    match('Mapping', [b.action || b.command, b.direction, b.event, target].filter(Boolean).join('  '));
  }
  for (const b of comparison.lvars) {
    match(b.write ? 'LVAR write' : 'LVAR read', [b.command, b.direction, b.role, b.fieldId, b.write || b.read].filter(Boolean).join('  '));
  }
  for (const command of comparison.standard) match('Standard', command);
  for (const { name, status, observed } of capture?.events || []) match(status, name + (observed == null ? '' : ' = ' + displayValue(observed)));
  for (const { file, references, mentions } of source?.archives || []) {
    for (const name of [...references, ...mentions]) match('Archive text in ' + file, name);
  }
  for (const { file, references, groups } of source?.files || []) {
    match('File', file);
    for (const name of references || []) match('Reference in ' + file, name);
    for (const name of groups || []) match('Group in ' + file, name);
  }
  for (const p of source?.presets || []) {
    const value = p.hasValueCode ? 'Value code listed' : 'No direct Value code';
    const params = p.setParameterTypes.length ? 'Set(' + p.setParameterTypes.map(type => type || '?').join(', ') + ')' : '';
    match(p.element + ' in ' + p.file + ':' + p.line, [p.id, p.operations.join('/'), p.units, value, params].filter(Boolean).join('  '));
  }
  console.log('%d search results%s', count, count > 50 ? ' (first 50 shown)' : '');
}

function printReport(report, query) {
  const { source, capture, comparison, warnings } = report;
  console.log('FlightFabric | Offline aircraft inspection');
  if (source) {
    console.log('%s | %d files, %d literal XML input declarations, %d dynamic definitions or extensions',
      source.name, source.files.length, source.presets.length, source.dynamic);
    if (source.titles.length) console.log('Aircraft titles  ' + source.titles.slice(0, 6).join(', '));
    for (const item of source.archives.slice(0, 10)) {
      console.log('  %s [%s]  %d visible XML/CFG names, %d known identifiers', item.file, item.header,
        item.references.length, item.mentions.length);
    }
    if (source.archives.length) console.log('Archive names alone do not establish file access or event support.');
    if (source.presets.length && !query) {
      console.log('%d distinct XML input IDs. Search with --find.', new Set(source.presets.map(p => p.id)).size);
    }
  }
  if (capture) console.log('%s | %s | %s | %d names', capture.kind, capture.title || 'Inventory', capture.cfg, capture.events.length);
  const { profile, bindings, standard, lvars, candidates } = comparison;
  if (profile) {
    const matched = bindings.filter(b => b.status === 'observed' || b.status === 'listed').length;
    if (comparison.identity === 'unchecked') console.log('Profile identity unchecked. Confirm the aircraft before using name matches.');
    const scope = comparison.trustedProfileKeys ? 'bundled Input Event bindings' : 'personal Input Event bindings';
    console.log('%s | %s %s%s', profile, capture ? matched + '/' + bindings.length : bindings.length, scope,
      capture ? ' matched by name' : '');
    if (comparison.defaultsProfileKey) console.log('Direct controls for %s only', comparison.defaultsProfileKey);
    if (!comparison.trustedProfileKeys || comparison.defaultsProfileKey) {
      console.log('%d standard commands, %d LVAR references, %d aliases', standard.length, lvars.length, comparison.aliases);
    }
    if (source && bindings.length) {
      const names = new Set(bindings.map(b => b.event));
      const found = new Set(bindings.filter(b => b.xmlMatches).map(b => b.event));
      console.log('%d/%d distinct mapped names found in XML declarations', found.size, names.size);
    }
    for (const b of bindings) {
      const note = b.reviewScale ? '  Check read/write scales (read ' + displayValue(b.observed) + ', profile ' + b.declaredRange.join('..') + ')' : '';
      if (note || ['not-listed', 'not-sampled', 'ambiguous', 'non-numeric'].includes(b.status)) {
        console.log('  %s  %s  %s%s', b.action || b.command, b.event, b.status, note);
      }
    }
  }
  if (report.readings) {
    const { changes, incomplete, unchanged, times } = report.readings;
    console.log('Recorded readings | %d changed, %d incomplete, %d unchanged', changes.length, incomplete.length, unchanged);
    console.log(times.length === 3 ? '  Before -> after -> restoration sample' : '  Before -> after');
    for (const row of changes.slice(0, 20)) {
      const numbers = [row.before, row.after, row.restored].slice(0, times.length);
      console.log('  %s  %s', row.name, numbers.map(displayValue).join(' -> '));
    }
    if (changes.length > 20 || incomplete.length) console.log('Use --json for all changed and incomplete readings.');
  }
  if (profile && candidates.length) console.log('%d captured names outside these bindings. Use --find or --json to review.', candidates.length);
  if (query) printMatches(query, report);
  for (const warning of warnings.slice(0, 3)) console.log('Warning  ' + warning);
  if (warnings.length > 3) console.log('%d additional warnings in --json', warnings.length - 3);
  console.log('Offline evidence only. Write values and cockpit effects still require independent confirmation.');
}

function main() {
  const { values } = parseArgs({ options: {
    source: { type: 'string' }, installed: { type: 'string' }, capture: { type: 'string' },
    after: { type: 'string' }, restored: { type: 'string' },
    profile: { type: 'string' }, integration: { type: 'string' }, 'expect-config': { type: 'string' },
    find: { type: 'string' }, json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
  } });
  if (values.help) return console.log(HELP);
  if (values.find && values.json) throw new Error('Use --find for text or --json for the full report');
  if (values.installed && values.source) throw new Error('Choose either --source or --installed');
  const root = values.installed ? installedPackage(values.installed) : values.source;
  if (values.integration && values.profile) throw new Error('Choose either --profile or --integration');
  if (!root && !values.capture && !values.profile && !values.integration) throw new Error(HELP);
  const warnings = [];
  const capture = values.capture ? readCapture(values.capture) : undefined;
  if (values.restored && !values.after) throw new Error('--restored requires --after');
  const after = values.after ? readCapture(values.after) : undefined;
  const restored = values.restored ? readCapture(values.restored) : undefined;
  const readings = after ? compareReadings(capture, after, restored) : undefined;
  if (readings?.times.includes(null)) warnings.push('Missing timestamps. Confirm the order of the snapshots.');
  if (values['expect-config'] !== undefined &&
    (!capture || normalPath(values['expect-config']) !== normalPath(capture.cfg))) {
    throw new Error('Capture configuration does not match --expect-config');
  }
  const samples = [capture, after, restored].filter(Boolean);
  const profile = values.integration ? readIntegration(values.integration, samples, warnings) : values.profile ? readProfile(values.profile) : undefined;
  const identities = samples.map(sample => checkIdentity(profile, sample));
  const identity = identities.includes('unchecked') ? 'unchecked' : identities[0];
  if (root && capture) warnings.push('Source files and capture are separate evidence. Confirm the aircraft variant and version.');
  const known = new Set(capture?.events.map(e => e.name));
  for (const [, route] of profile?.controls || []) {
    for (const op of [route, route.increase, route.decrease]) if (op?.inputEvent) known.add(op.inputEvent);
  }
  const source = root ? scanSource(path.resolve(root), known, warnings) : undefined;
  const comparison = compare(profile, capture, source, identity);
  const report = { offline: true, source, capture, readings, comparison, warnings };
  if (values.json) console.log(JSON.stringify(report, null, 2));
  else printReport(report, values.find);
}

try { main(); }
catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
