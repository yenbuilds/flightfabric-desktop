'use strict';

import { normalizeComFrequencyMhz } from '../../utils/radio-frequency.js';
import { encodeSquawkBco16 } from '../../utils/transponder-code.js';
const { hasPersonalVoiceAlias } = require('../../../shared/voice-phrases.js') as {
  hasPersonalVoiceAlias(phrase: string, aliases: Record<string, unknown>): boolean;
};
import { compileAircraft, userAircraft, type AircraftControlCompiler, type CompiledAircraft } from './user-aircraft';
import type { AircraftIntegrationDefinition } from '../integration-engine/integration-types.js';
import type { LightingPresetGroup, LightingPresetSwitch } from '../integration-engine/schemas/cockpit-lighting-schema.js';
import type {
  AircraftCommandBinding,
  AircraftCommandDefinition,
  AircraftCommandInput,
  AircraftCommandInputStep,
  AircraftCommandRequest,
  AircraftCommandSet,
} from '../integration-engine/schemas/command-schema.js';

// Command vocabulary and per-aircraft bindings are data: see
// aircraft-definitions/shared-commands.yaml and each integration's `commands`
// section. This module holds only rules that are the same for every aircraft.
const { defaultAircraftCommandSet, defaultAircraftIntegrationRegistry } = require('../integration-engine') as {
  defaultAircraftCommandSet: AircraftCommandSet;
  defaultAircraftIntegrationRegistry: {
    getById(adapterId: string): GenericRecord | null;
    resolveForProfile(key: string): AircraftIntegrationDefinition | null;
    resolveIntegration(adapterId: string, context: { profileKey: unknown }): AircraftIntegrationDefinition | null;
  };
};

const AIRCRAFT_COMMAND_DEFINITIONS: Readonly<Record<string, AircraftCommandDefinition>> = defaultAircraftCommandSet.definitions;
const PANEL_LIGHTING_PATTERNS = ['set panel lighting {value}', 'set panel backlighting {value}', 'set panel lights {value}'];
const GENERIC_AIRCRAFT_COMMAND_CONFIGURATION: AircraftCommandConfiguration = Object.freeze({
  id: 'generic',
  bindings: defaultAircraftCommandSet.genericBindings,
});

/** Return independent presentation values; callers cannot mutate the frozen catalogue. */
export function cockpitLightingGroups(adapterId: string): readonly LightingPresetGroup[] {
  const groups: readonly LightingPresetGroup[] = defaultAircraftIntegrationRegistry.getById(adapterId)
    ?.presentation.cockpitLightingGroups || [];
  return groups.map(group => ({ ...group, fields: [...group.fields] }));
}

type GenericRecord = Record<string, any>;

// Publish short forms in the catalogue so voice, search, toolbar and generated
// references share one contract. Only omit SET when a target remains explicit;
// do not turn an incomplete switch name or procedure into an executable command.
function withShortSettingPatterns(speech: AircraftCommandDefinition['speech']): AircraftCommandDefinition['speech'] {
  if (!speech) return undefined;
  const short = speech.patterns.filter(pattern => pattern.startsWith('set ') && pattern.includes('{value}'))
    .map(pattern => pattern.slice(4));
  return { ...speech, patterns: [...new Set([...speech.patterns, ...short])] };
}

// Panel Studio and paired screens never receive personal aliases. Omit any
// built-in hint they redirect, leaving the desktop voice catalogue intact.
export function filterPanelVoiceHints<T extends Pick<AircraftCommandDefinition, 'speech'>>(
  commands: T[], aliases?: Record<string, unknown>,
): T[] {
  if (!aliases) return commands;
  return commands.map(command => {
    const speech = command?.speech;
    if (!speech || !Array.isArray(speech.patterns)) return command;
    const patterns = speech.patterns.filter(pattern => typeof pattern === 'string' && !hasPersonalVoiceAlias(pattern, aliases));
    const hidden = speech.example && hasPersonalVoiceAlias(speech.example, aliases);
    if (!hidden && patterns.length === speech.patterns.length) return command;
    const filtered = { ...speech, patterns };
    if (hidden) delete filtered.example;
    return { ...command, speech: filtered };
  });
}

// An omitted target stays incomplete even if this aircraft lacks the control.
// Some settings also have a complete literal command (e.g. "heading hold").
function incompleteSettingPhrases() {
  const patterns = withShortSettingPatterns({ patterns: [
    ...Object.values(AIRCRAFT_COMMAND_DEFINITIONS).flatMap(command => command.speech?.patterns ?? []),
    ...PANEL_LIGHTING_PATTERNS,
  ] })!.patterns;
  const incomplete = new Set(patterns.filter(pattern => pattern.includes('{value}'))
    .map(pattern => pattern.replace('{value}', '').trim().replace(/ +/g, ' ')));
  for (const pattern of patterns) incomplete.delete(pattern);
  return incomplete;
}
const incompletePhrases = incompleteSettingPhrases();

export type AircraftCommandConfiguration = Readonly<{
  definitions?: Readonly<Record<string, AircraftCommandDefinition>>;
  presets?: CompiledAircraft['configuration']['presets'];
  bindings: readonly AircraftCommandBinding[];
  id: string;
}>;

export type NormalizedAircraftCommandRequest = Readonly<{
  commandId: string;
  input: Readonly<Record<string, boolean | number | string>>;
  profileKey: string | null;
  profileRevision: number | null;
  requestId: string | null;
}>;

const BOOLEAN_INPUT = Object.freeze({ kind: 'boolean' } as const);
const enumInput = (values: readonly string[]): AircraftCommandInput => ({ kind: 'enum', values });

const aircraftAction = (actionId: string): AircraftCommandRequest => ({
  control: 'aircraft-specific',
  operation: 'execute',
  actionId,
  target: actionId,
});

function fixed(commandId: string, request: AircraftCommandRequest): AircraftCommandBinding {
  return Object.freeze({ commandId, kind: 'fixed', request: Object.freeze({ ...request }) });
}

function input(commandId: string, request: AircraftCommandRequest): AircraftCommandBinding {
  return Object.freeze({ commandId, kind: 'input', inputKey: 'value', request: Object.freeze({ ...request }) });
}

function choice(
  commandId: string,
  choices: Record<string, AircraftCommandRequest>,
  inputOverride?: AircraftCommandInput,
): AircraftCommandBinding {
  return Object.freeze({
    commandId,
    kind: 'choice',
    choices: Object.freeze(Object.fromEntries(
      Object.entries(choices).map(([key, request]) => [key, Object.freeze({ ...request })]),
    )),
    ...(inputOverride ? { input: Object.freeze(inputOverride) } : {}),
  });
}

function sequence(
  commandId: string,
  description: string,
  steps: readonly Readonly<{ label: string; request: AircraftCommandRequest }>[],
): AircraftCommandBinding {
  return Object.freeze({
    commandId,
    kind: 'sequence',
    description,
    steps: Object.freeze(steps.map(step => Object.freeze({ label: step.label, request: Object.freeze({ ...step.request }) }))),
  });
}

function inputSequence(commandId: string, description: string, steps: readonly AircraftCommandInputStep[]): AircraftCommandBinding {
  return Object.freeze({
    commandId,
    kind: 'input-sequence',
    description,
    inputKey: 'value',
    steps: Object.freeze(steps.map((step): AircraftCommandInputStep => (step.positions === undefined
      ? Object.freeze({ label: step.label, request: Object.freeze({ ...step.request }) })
      : Object.freeze({ label: step.label, positions: Object.freeze(step.positions.map(position => Object.freeze({
        from: position.from, request: Object.freeze({ ...position.request }),
      }))) })))),
  });
}

function getDeclaredAdapterId(profile: unknown): string {
  const adapter = (profile as GenericRecord | null)?.integration?.aircraftSpecific?.adapter;
  return typeof adapter === 'string' ? adapter.trim() : '';
}

/**
 * Bindings derived from a profile's own selector and action ids, for aircraft
 * that start from the generic set. They follow the aircraft's authored list.
 */
function profileActionBindings(controls: GenericRecord | undefined): AircraftCommandBinding[] {
  const bindings: AircraftCommandBinding[] = [];
  const actions = controls?.aircraftSpecific?.actions;
  // Separate left and right runway turnoff lights also make the combined command.
  const turnoffLights = ['lights.turnoffLeft', 'lights.turnoffRight'];
  if (actions && !actions['lights.runwayTurnoff.on'] && !actions['lights.runwayTurnoff.off']
    && turnoffLights.every(light => actions[`${light}.on`] && actions[`${light}.off`])) {
    const steps = (state: string) => Object.freeze(turnoffLights.map(light => Object.freeze({
      label: `${AIRCRAFT_COMMAND_DEFINITIONS[`${light}.set`].label} ${state.toUpperCase()}`,
      request: aircraftAction(`${light}.${state}`),
    })));
    bindings.push(Object.freeze({ commandId: 'lights.runwayTurnoff.set', kind: 'choice-sequence', input: BOOLEAN_INPUT,
      description: '', choices: Object.freeze({ true: steps('on'), false: steps('off') }) }));
  }
  const selectors = controls?.autopilot?.selectorActions;
  if (selectors) {
    const courses = [
      { id: 'flightGuidance.course.captain', label: 'Captain course', request: { control: 'autopilot', target: 'courseCaptain', operation: 'set' } },
      { id: 'flightGuidance.course.firstOfficer', label: 'First officer course', request: { control: 'autopilot', target: 'courseFirstOfficer', operation: 'set' } },
    ].filter(({ request }) => selectors[`${request.target}Set`]);
    for (const { id, request } of courses) bindings.push(input(id, request));
    if (courses.length === 2) bindings.push(inputSequence('flightGuidance.course.setBoth', 'Set both course windows.', courses));
  }
  if (actions) {
    for (const id of Object.keys(actions)) {
      if (AIRCRAFT_COMMAND_DEFINITIONS[id]?.input.kind === 'none') bindings.push(fixed(id, aircraftAction(id)));
    }
    if (actions['baro.captain.std'] && actions['baro.firstOfficer.std'] && !actions['baro.both.std']) {
      bindings.push(sequence('baro.both.std', 'Select standard pressure on both altimeters.', [
        { label: 'Captain standard pressure', request: aircraftAction('baro.captain.std') },
        { label: 'First officer standard pressure', request: aircraftAction('baro.firstOfficer.std') },
      ]));
    }
    // Only the positions that the aircraft actually maps are valid speech inputs.
    const settings = new Set(Object.keys(actions).map(id => id.slice(0, id.lastIndexOf('.'))));
    for (const setting of settings) {
      const id = `${setting}.set`;
      const contract = AIRCRAFT_COMMAND_DEFINITIONS[id]?.input;
      if (contract?.kind !== 'boolean' && contract?.kind !== 'enum') continue;
      const values = (contract.kind === 'boolean' ? ['off', 'on'] : contract.values)
        .filter(value => Object.hasOwn(actions, `${setting}.${value}`));
      if (values.length < 2) continue;
      bindings.push(choice(id, Object.fromEntries(values.map(value => [
        contract.kind === 'boolean' ? String(value === 'on') : value, aircraftAction(`${setting}.${value}`),
      ])), contract.kind === 'boolean' ? contract : enumInput(values)));
    }
  }
  return bindings;
}

/** Flap detents from a profile's flap set action and notch mapping, labelled as in the cockpit. */
function flapDetentBindings(profile: unknown, controls: GenericRecord | undefined): AircraftCommandBinding[] {
  if (!controls?.flaps?.setAction || !controls.flaps.notchMapping) return [];
  const notches = (profile as GenericRecord).aircraft?.flaps?.notches;
  const choices: Record<string, AircraftCommandRequest> = Object.create(null);
  const values: string[] = [];
  const aliases: Record<string, string> = {};
  for (const key of Object.keys(controls.flaps.notchMapping)) {
    const value = Number(key);
    const notch = Array.isArray(notches) ? notches.find(entry => entry?.value === value) : undefined;
    const cockpitLabel = typeof notch?.label === 'string' ? notch.label.trim().toLowerCase() : '';
    const label = cockpitLabel || (key === '0' ? 'up' : key);
    values.push(label);
    choices[label] = { control: 'flaps', operation: 'set', value };
    if (notch?.handleRatio === 0 && (label === '0' || label === 'up')) {
      aliases[label === 'up' ? '0' : 'up'] = label;
    }
  }
  return [choice('surfaces.flaps.set', choices, {
    kind: 'enum', values, ...(Object.keys(aliases).length ? { aliases } : {}),
  })];
}

// Only numbered MSFS banks declared for this exact variant. Existing cockpit
// bindings (including stepped NAV controls) remain owned by the aircraft.
function simulatorRadioBindings(adapterId: string, profile: unknown): AircraftCommandBinding[] {
  const record = profile as GenericRecord | null;
  const banks = adapterId && defaultAircraftIntegrationRegistry.resolveIntegration(adapterId, {
    profileKey: record?._profileKey || record?._qualifiedId,
  })?.msfsRadioBanks;
  if (!banks) return [];
  const bindings: AircraftCommandBinding[] = [];
  if (banks.com) {
    for (const index of [1, 2]) {
      const tune = `radios.com${index}.setStandby`, swap = `radios.com${index}.swap`;
      bindings.push(input(tune, aircraftAction(tune)), fixed(swap, aircraftAction(swap)));
    }
  }
  if (banks.nav) bindings.push(...defaultAircraftCommandSet.genericBindings.filter(
    binding => /^radios\.nav[12]\.(setStandby|swap)$/.test(binding.commandId),
  ));
  return bindings.map(binding => Object.freeze({ ...binding, msfsRadio: true as const,
    label: `MSFS ${AIRCRAFT_COMMAND_DEFINITIONS[binding.commandId].label}` }));
}

export function resolveAircraftCommandConfiguration(profile: unknown): AircraftCommandConfiguration {
  return resolveProfileControls(profile)?.configuration ?? baseCommandConfiguration(profile);
}

// These are editable starting values, not new aircraft mappings. Studio shows
// the same targets that the aircraft's own lighting bindings expand below.
function addCockpitPresets(
  bindings: AircraftCommandBinding[],
  groups: NonNullable<AircraftIntegrationDefinition['presentation']['directLighting']>,
  definitions = AIRCRAFT_COMMAND_DEFINITIONS,
) {
  for (const [id, cockpit, flood, displays] of [
    ['configuration.cockpit.day', 10, 0, 90], ['configuration.cockpit.night', 25, 5, 45],
  ] as const) {
    const presetTargets = [
      ...groups.cockpit.map(command => ({ command, value: cockpit })),
      ...(groups.flood ?? []).map(command => ({ command, value: flood })),
      ...(groups.displays ?? []).map(command => ({ command, value: displays })),
    ];
    const actions: { label: string; request: AircraftCommandRequest }[] = [];
    const fields: string[] = [];
    const labels: string[] = [];
    for (const { command, value } of presetTargets) {
      const binding = bindings.find(item => item.commandId === command);
      if (!binding || (binding.kind !== 'input' && binding.kind !== 'input-sequence')) return;
      const requests = requestsForBinding(binding, { value });
      if (!requests?.length) return;
      const label = binding.label || definitions[command].label;
      actions.push(...requests.map(step => step.label ? step : { ...step, label }));
      fields.push(...(binding.brightnessFields ?? []));
      labels.push(`${label} ${value}%`);
    }
    bindings.push(Object.freeze({
      ...sequence(id, labels.join(' · '), actions),
      presetTargets: Object.freeze(presetTargets.map(target => Object.freeze(target))),
      ...(fields.length ? { brightnessFields: Object.freeze(fields) } : {}),
    }));
  }
}

function baseCommandConfiguration(profile: unknown): AircraftCommandConfiguration {
  const adapterId = getDeclaredAdapterId(profile);
  const controls = (profile as GenericRecord | null)?.integration?.controls;
  // `defaults: none` makes the authored list the aircraft's command set;
  // otherwise it starts from the generic set and the authored list comes first.
  const authored = defaultAircraftCommandSet.forIntegration(adapterId);
  const fromGeneric = !authored || authored.defaults === 'generic';
  const original = fromGeneric ? GENERIC_AIRCRAFT_COMMAND_CONFIGURATION : Object.freeze({ id: adapterId, bindings: authored.bindings });
  const overrides = [
    ...(fromGeneric ? [...(authored?.bindings || []), ...profileActionBindings(controls)] : []),
    ...flapDetentBindings(profile, controls),
    ...simulatorRadioBindings(adapterId, profile),
  ];
  // An override replaces the binding of the same command in place, otherwise
  // it is appended; the first override for a command wins.
  const configuration = overrides.length ? { id: adapterId || original.id, bindings: [
    ...original.bindings.map(binding => overrides.find(override => override.commandId === binding.commandId) || binding),
    ...overrides.filter(override => !original.bindings.some(binding => binding.commandId === override.commandId)),
  ] } : original;
  const groups = cockpitLightingGroups(adapterId);
  if (groups.length === 0) return configuration;
  const bindings = [...configuration.bindings];
  const hasAmbient = groups.some(group => group.ambient);
  // Multi-position switches, such as a dome OFF/DIM/BRT switch, follow the
  // flood/task and all-cockpit presets but are not dimmers: they stay out of
  // brightnessFields, and the description states which value selects each position.
  const switches: readonly LightingPresetSwitch[] = defaultAircraftIntegrationRegistry.getById(adapterId)
    ?.presentation.cockpitLightingSwitches || [];
  const switchSteps: AircraftCommandInputStep[] = switches.map(item => ({ label: item.label,
    positions: item.positions.map(position => ({ from: position.from, request: aircraftAction(position.actionId) })) }));
  const switchText = switches.map(item => ` · ${item.label} ${item.positions.map((position, index) => `${position.value.toUpperCase()} ${
    index === 0 ? `below ${item.positions[1].from}%` : `from ${position.from}%`}`).join(', ')}`).join('');
  for (const target of ['cockpit', 'flood', 'displays', 'all']) {
    const selected = groups.filter(group => target === 'displays' ? group.displays
      : target === 'flood' ? group.ambient
        : target === 'all' ? !group.displays : !group.displays && !group.ambient);
    if (selected.length === 0) continue;
    const commandId = `configuration.lighting.${target}`;
    const brightnessFields = Object.freeze(selected.flatMap(group => [...group.fields]));
    const followsSwitches = target === 'flood' || target === 'all';
    bindings.push(Object.freeze({
      ...inputSequence(commandId, `${brightnessFields.length} dimmers · ${target === 'displays'
        ? 'PFD, navigation and engine displays · cockpit lighting unchanged'
        : target === 'flood' ? `${selected.map(group => group.label).join('; ')}${switchText} · panel backlighting and flight displays unchanged`
          : target === 'cockpit' && hasAmbient ? 'panel backlighting · flood/task lights and flight displays unchanged'
            : `panel, flood and background lighting${followsSwitches ? switchText : ''} · flight displays unchanged`}`,
      [...selected.map(group => ({ label: group.label, request: aircraftAction(group.actionId) })),
        ...(followsSwitches ? switchSteps : [])]),
      brightnessFields,
      // The flood card reads each switch position back beside its dimmers.
      ...(target === 'flood' && switches.length ? { switchFields: Object.freeze(switches.map(item =>
        Object.freeze({ fieldId: item.fieldId, label: item.label }))) } : {}),
      ...(target === 'cockpit' && hasAmbient ? {
        label: 'Panel backlighting',
        speech: {
          patterns: ['set cockpit lighting {value}', 'set cockpit lights {value}', ...PANEL_LIGHTING_PATTERNS],
          example: 'panel lights fifty percent',
          hints: ['SET PANEL BACKLIGHTING', 'SET COCKPIT LIGHTING'],
        },
      } : {}),
    }));
  }
  addCockpitPresets(bindings, {
    cockpit: ['configuration.lighting.cockpit'],
    ...(hasAmbient ? { flood: ['configuration.lighting.flood'] } : {}),
    displays: ['configuration.lighting.displays'],
  });
  return Object.freeze({ id: adapterId, bindings: Object.freeze(bindings) });
}

function normalizeProfileKey(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed && trimmed.length <= 180 ? trimmed : null;
}

function normalizeProfileRevision(value: unknown): number | null {
  const numeric = Number(value);
  return Number.isSafeInteger(numeric) && numeric >= 0 ? numeric : null;
}

function normalizeAircraftCommandRequest(rawRequest: unknown, definitions = AIRCRAFT_COMMAND_DEFINITIONS): NormalizedAircraftCommandRequest | null {
  if (!rawRequest || typeof rawRequest !== 'object' || Array.isArray(rawRequest)) return null;
  const request = rawRequest as GenericRecord;
  const commandId = typeof request.commandId === 'string' ? request.commandId.trim() : '';
  if (!Object.prototype.hasOwnProperty.call(definitions, commandId)) return null;
  if (request.input != null && (typeof request.input !== 'object' || Array.isArray(request.input))) return null;
  return Object.freeze({
    commandId,
    input: Object.freeze({ ...(request.input || {}) }),
    profileKey: normalizeProfileKey(request.profileKey ?? request.expectedProfileKey),
    profileRevision: normalizeProfileRevision(request.profileRevision ?? request.expectedProfileRevision),
    requestId: typeof request.requestId === 'string' && request.requestId.trim()
      ? request.requestId.trim().slice(0, 160)
      : null,
  });
}

function isStepAligned(value: number, min: number, step: number): boolean {
  const quotient = (value - min) / step;
  return Math.abs(quotient - Math.round(quotient)) < 1e-7;
}

function normalizeCommandInput(
  definition: AircraftCommandDefinition,
  binding: AircraftCommandBinding | undefined,
  rawInput: Readonly<Record<string, unknown>>,
): Readonly<{ ok: true; input: Readonly<Record<string, boolean | number | string>> } | { ok: false; error: string }> {
  const contract = binding?.input || definition.input;
  const keys = Object.keys(rawInput);
  if (contract.kind === 'none') {
    if (keys.length > 0) return { ok: false, error: `${definition.label} does not accept input.` };
    return { ok: true, input: Object.freeze({}) };
  }
  if (keys.length !== 1 || keys[0] !== 'value') {
    return { ok: false, error: `${definition.label} requires exactly one value.` };
  }
  const value = rawInput.value;
  if (contract.kind === 'boolean') {
    if (typeof value !== 'boolean') return { ok: false, error: `${definition.label} requires an on/off value.` };
    return { ok: true, input: Object.freeze({ value }) };
  }
  if (contract.kind === 'enum') {
    const key = typeof value === 'string' ? value.trim().toLowerCase() : String(value);
    const normalized = !contract.values.includes(key) && contract.aliases && Object.hasOwn(contract.aliases, key)
      ? contract.aliases[key] : key;
    if (!contract.values.includes(normalized)) {
      return { ok: false, error: `${definition.label} requires one of: ${contract.values.join(', ')}.` };
    }
    return { ok: true, input: Object.freeze({ value: normalized }) };
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return { ok: false, error: `${definition.label} requires a finite numeric value.` };
  }
  if (contract.units === 'com-megahertz' && normalizeComFrequencyMhz(value) == null) {
    return { ok: false, error: 'Enter a valid COM channel from 118.000 to 136.990 MHz. Unsupported channels are not rounded.' };
  }
  if (contract.units === 'squawk' && encodeSquawkBco16(value) == null) {
    return { ok: false, error: 'Squawk requires four digits from 0 to 7.' };
  }
  if (value < contract.min || value > contract.max || !isStepAligned(value, contract.min, contract.step)) {
    return {
      ok: false,
      error: `${definition.label} must be ${contract.min} to ${contract.max} in steps of ${contract.step}.`,
    };
  }
  return { ok: true, input: Object.freeze({ value }) };
}

function requestsForBinding(
  binding: AircraftCommandBinding,
  inputValue: Readonly<Record<string, boolean | number | string>>,
): readonly Readonly<{ label: string; request: AircraftCommandRequest }>[] | null {
  if (binding.kind === 'sequence') {
    return binding.steps.map((step) => ({ label: step.label, request: { ...step.request }, ...(step.settleMs ? { settleMs: step.settleMs } : {}) }));
  }
  if (binding.kind === 'input-sequence') {
    const value = inputValue[binding.inputKey];
    const steps: Readonly<{ label: string; request: AircraftCommandRequest }>[] = [];
    for (const step of binding.steps) {
      if (step.positions === undefined) {
        steps.push({ label: step.label, request: { ...step.request, value } });
        continue;
      }
      const reached = step.positions.filter(position => typeof value === 'number' && value >= position.from);
      if (reached.length === 0) return null;
      steps.push({ label: step.label, request: { ...reached[reached.length - 1].request } });
    }
    return steps;
  }
  if (binding.kind === 'fixed') return [{ label: '', request: { ...binding.request } }];
  if (binding.kind === 'input') {
    return [{ label: '', request: { ...binding.request, value: inputValue[binding.inputKey] } }];
  }
  const key = String(inputValue.value);
  if (binding.kind === 'choice-sequence') return Object.prototype.hasOwnProperty.call(binding.choices, key)
    ? binding.choices[key].map(step => ({ label: step.label, request: { ...step.request }, ...(step.settleMs ? { settleMs: step.settleMs } : {}) })) : null;
  return Object.prototype.hasOwnProperty.call(binding.choices, key)
    ? [{ label: '', request: { ...binding.choices[key] } }]
    : null;
}

function controlCompiler(base: AircraftControlCompiler['base']): AircraftControlCompiler {
  return {
    base,
    definitions: AIRCRAFT_COMMAND_DEFINITIONS,
    incompletePhrases,
    eligible(profile, binding) {
      const integration = defaultAircraftIntegrationRegistry.resolveIntegration(getDeclaredAdapterId(profile),
        { profileKey: (profile as GenericRecord)._profileKey });
      const requests = binding.kind === 'choice' ? Object.values(binding.choices)
        : binding.kind === 'input' || binding.kind === 'fixed' ? [binding.request] : [];
      return requests.length > 0 && requests.every(request => {
        if (['lights', 'autopilot', 'radios', 'spoilers', 'autobrake'].includes(request.control)) return true;
        const action = request.actionId && integration?.actions[request.actionId];
        return !!action && action.routes.every(route => route.transport !== 'sdk');
      });
    },
    normalizeFixedCommand(definition, binding, target) {
      const inputValue = target.value === undefined ? {} : { value: target.value };
      const normalized = normalizeCommandInput(definition, binding, inputValue);
      return normalized.ok ? { command: target.command, ...normalized.input } : null;
    },
  };
}

// Keep shipped controls independent of Custom folder discovery and of the
// user's profile list. A shared adapter can serve different aircraft keys.
const compiledDefaults = new WeakMap<object, CompiledAircraft>();
function bundledControls(profile: unknown): CompiledAircraft | undefined {
  const record = profile as GenericRecord | null;
  if (!record || record.simulator !== 'msfs' || record.abstract) return;
  const profileKey = record._profileKey;
  const integration = defaultAircraftIntegrationRegistry.resolveIntegration(getDeclaredAdapterId(record), { profileKey });
  const defaults = integration?.controlDefaults;
  if (!defaults || defaults.override !== profileKey) return;
  const cached = compiledDefaults.get(record);
  if (cached && cached.key === profileKey) return cached;
  const compiled = compileAircraft(defaults, controlCompiler(() => ({
    profile: record, name: record.name, ...baseCommandConfiguration(record),
  })), true);
  if (integration?.presentation.directLighting) {
    const bindings = [...compiled.configuration.bindings];
    addCockpitPresets(bindings, integration.presentation.directLighting, compiled.configuration.definitions);
    compiled.configuration.bindings = bindings;
  }
  compiledDefaults.set(record, compiled);
  return compiled;
}

export function resolveProfileControls(profile: unknown): CompiledAircraft | undefined {
  return userAircraft.get(profile) ?? bundledControls(profile);
}

export function personalAircraftCompiler(loadBase: (override: string | undefined, titles: readonly string[]) => GenericRecord | null) {
  return controlCompiler((override, titles) => {
    const profile = loadBase(override, titles);
    if (!profile || (override && profile._profileKey !== override) || profile.abstract) return null;
    return { profile, name: profile.name, ...baseCommandConfiguration(profile), defaults: bundledControls(profile) };
  });
}

export function loadUserAircraft(root: string, loadBase: Parameters<typeof personalAircraftCompiler>[0]) {
  userAircraft.load(root, personalAircraftCompiler(loadBase), key => {
    const integration = defaultAircraftIntegrationRegistry.resolveForProfile(key);
    return integration?.presentation.studioProfileKey === key ? integration.trustedProfileKeys : [];
  });
}

// A personal preset request identifies the local definition. It cannot
// carry alternative steps, bindings or simulator targets.
const presetRequestKeys = new Set([
  'type', 'requestId', 'commandId', 'input', 'profileKey', 'profileRevision', 'expectedProfileKey', 'expectedProfileRevision',
]);
export function resolveAircraftCommandRequest(rawRequest: unknown, profile: unknown): GenericRecord {
  const configuration = resolveAircraftCommandConfiguration(profile);
  const request = normalizeAircraftCommandRequest(rawRequest, configuration.definitions);
  if (!request || (configuration.presets?.has(request.commandId)
      && Object.keys(rawRequest as object).some(key => !presetRequestKeys.has(key)))) {
    return { ok: false, code: 'invalid_command_request', error: 'Invalid aircraft command request.' };
  }
  return resolveConfiguredCommand(request, configuration);
}

function resolveConfiguredCommand(
  request: NormalizedAircraftCommandRequest,
  configuration: AircraftCommandConfiguration,
): GenericRecord {
  const preset = configuration.presets?.get(request.commandId);
  if (!preset) return resolveBoundCommand(request, configuration);
  const definition = configuration.definitions![request.commandId];
  const input = normalizeCommandInput(definition, undefined, request.input);
  if (input.ok === false) return { ok: false, code: 'invalid_command_input', error: input.error, command: request };

  // Resolve the same command IDs and fixed inputs as individual requests.
  // Keep the source of every control step for its guard and readback contract.
  const controlSteps: GenericRecord[] = [];
  for (const target of preset) {
    const child = resolveBoundCommand({
      ...request, commandId: target.command, input: target.value === undefined ? {} : { value: target.value },
    }, configuration);
    if (!child.ok) return child;
    for (const step of child.controlSteps) {
      controlSteps.push({ ...step, command: child.command });
    }
  }
  return {
    ok: true, command: request, definition, configurationId: configuration.id, input: definition.input,
    kind: 'preset', personalPreset: true, controlSteps,
    controlRequests: controlSteps.map(step => step.request), controlRequest: controlSteps[0].request,
  };
}

function resolveBoundCommand(
  request: NormalizedAircraftCommandRequest,
  configuration: AircraftCommandConfiguration,
): GenericRecord {
  const binding = configuration.bindings.find((candidate) => candidate.commandId === request.commandId);
  if (!binding) {
    return {
      ok: false,
      code: 'unsupported_command',
      error: 'The active aircraft does not support this command.',
      command: request,
      configurationId: configuration.id,
    };
  }
  const definition = { ...(configuration.definitions ?? AIRCRAFT_COMMAND_DEFINITIONS)[request.commandId],
    ...(binding.label ? { label: binding.label } : {}), ...(binding.speech ? { speech: binding.speech } : {}) };
  const normalizedInput = normalizeCommandInput(definition, binding, request.input);
  if (normalizedInput.ok === false) {
    return {
      ok: false,
      code: 'invalid_command_input',
      error: normalizedInput.error,
      command: request,
      configurationId: configuration.id,
    };
  }
  const boundSteps = requestsForBinding(binding, normalizedInput.input);
  if (!boundSteps || boundSteps.length === 0) {
    return {
      ok: false,
      code: 'invalid_command_input',
      error: 'The command value is not mapped for the active aircraft.',
      command: request,
      configurationId: configuration.id,
    };
  }
  const controlSteps = boundSteps.map((step) => Object.freeze({
    label: step.label || definition.label,
    request: Object.freeze({
      ...step.request,
      profileKey: request.profileKey,
      profileRevision: request.profileRevision,
      requestId: request.requestId,
    }),
    ...(Number.isFinite((step as GenericRecord).settleMs) && Number((step as GenericRecord).settleMs) > 0 ? { settleMs: Number((step as GenericRecord).settleMs) } : {}),
  }));
  const controlRequests = controlSteps.map((step) => step.request);
  return {
    ok: true,
    command: Object.freeze({ ...request, input: normalizedInput.input }),
    configurationId: configuration.id,
    controlRequest: controlRequests[0],
    controlRequests,
    controlSteps,
    definition,
    input: binding.input || definition.input,
    kind: binding.kind === 'sequence' || binding.kind === 'input-sequence' ? 'preset' : 'action',
  };
}

function sampleInputs(
  inputContract: AircraftCommandInput,
  binding: AircraftCommandBinding,
): readonly Readonly<Record<string, boolean | number | string>>[] {
  switch (inputContract.kind) {
    case 'none': return Object.freeze([Object.freeze({})]);
    case 'boolean': return Object.freeze([
      Object.freeze({ value: false }),
      Object.freeze({ value: true }),
    ]);
    case 'number': {
      // Also reach every position a switch step can select, so each of its
      // actions is listed and checked for an available route.
      const values = new Set([inputContract.min]);
      for (const step of binding.kind === 'input-sequence' ? binding.steps : []) {
        for (const position of step.positions || []) {
          if (position.from > inputContract.min && position.from <= inputContract.max
            && isStepAligned(position.from, inputContract.min, inputContract.step)) values.add(position.from);
        }
      }
      return Object.freeze([...values].map(value => Object.freeze({ value })));
    }
    case 'enum': return Object.freeze(inputContract.values.map((value) => Object.freeze({ value })));
    default: return Object.freeze([Object.freeze({})]);
  }
}

function describeCommand(binding: AircraftCommandBinding, definition: AircraftCommandDefinition) {
  const indication = binding.indication ?? definition.indication;
  return {
    id: definition.id,
    label: binding.label || definition.label,
    ...(binding.msfsRadio ? { msfsRadio: true } : {}),
    group: definition.group,
    kind: definition.kind || 'action',
    input: binding.input || definition.input,
    ...(binding.kind === 'sequence' || binding.kind === 'input-sequence' || binding.kind === 'choice-sequence'
      ? { description: binding.description }
      : (definition.description ? { description: definition.description } : {})),
    ...((binding.speech || definition.speech) ? { speech: withShortSettingPatterns(binding.speech || definition.speech) } : {}),
    ...(binding.observations ? { observations: binding.observations } : {}),
    ...(indication ? { indication } : {}),
    ...(binding.dial ? { dial: binding.dial } : {}),
    ...(binding.brightnessFields ? { brightnessFields: binding.brightnessFields } : {}),
    ...(binding.switchFields ? { switchFields: binding.switchFields } : {}),
  };
}

export function buildAircraftCommandCatalogue(
  profile: unknown,
  options: {
    profileRevision?: unknown;
    excludeAircraftAliases?: boolean;
    resolveControl: (request: unknown) => GenericRecord;
  },
) {
  const configuration = resolveAircraftCommandConfiguration(profile);
  const profileKey = String(
    (profile as GenericRecord | null)?._profileKey
      || (profile as GenericRecord | null)?._qualifiedId
      || (profile as GenericRecord | null)?.id
      || 'generic',
  );
  const commands: ReturnType<typeof describeCommand>[] = [];
  const inventory: GenericRecord[] = [];
  // Sample against this build's bindings. Provider availability is checked for every route.
  for (const binding of configuration.bindings) {
    const definition = (configuration.definitions ?? AIRCRAFT_COMMAND_DEFINITIONS)[binding.commandId];
    if (!definition) continue;
    const inputContract = binding.input || definition.input;
    const actionIds = new Set<string>();
    let mapped = true;
    let allRoutesAvailable = true;
    for (const commandInput of sampleInputs(inputContract, binding)) {
      const resolved = resolveConfiguredCommand({
        commandId: definition.id,
        input: commandInput,
        profileKey: null, profileRevision: null, requestId: null,
      }, configuration);
      if (resolved.ok !== true) {
        mapped = allRoutesAvailable = false;
        continue;
      }
      for (const request of resolved.controlRequests as AircraftCommandRequest[]) {
        if (
          request.control === 'aircraft-specific'
          && typeof request.actionId === 'string'
          && request.actionId
        ) {
          actionIds.add(request.actionId);
        }
        // A missing transport can recover. A missing aircraft mapping cannot.
        // Check every step even when an earlier one is currently offline.
        const route = options.resolveControl(request);
        if (route.ok !== true) allRoutesAvailable = false;
        if (route.code === 'unmapped_control') mapped = false;
      }
    }
    const descriptor = describeCommand(binding, definition);
    inventory.push({
      ...descriptor,
      mapped,
      supported: allRoutesAvailable,
      ...(actionIds.size > 0 ? { actionIds: [...actionIds] } : {}),
    });
    if (allRoutesAvailable) commands.push(descriptor);
  }
  const local = userAircraft.get(profile);
  // Isolate personal descriptors for per-socket projection. A panel needs
  // the affected dimmers to retire drafts, never the underlying sequence.
  const localCommands: (AircraftCommandDefinition & { brightnessFields?: string[] })[] = [];
  for (const [commandId, steps] of configuration.presets ?? []) {
    const resolved = resolveConfiguredCommand({
      commandId, input: {}, profileKey: null, profileRevision: null, requestId: null,
    }, configuration);
    if (resolved.ok && resolved.controlRequests.every((request: AircraftCommandRequest) => options.resolveControl(request).ok)) {
      const brightnessFields = [...new Set(steps.flatMap(step =>
        commands.find(command => command.id === step.command)?.brightnessFields ?? []))];
      localCommands.push({ ...resolved.definition, ...(brightnessFields.length ? { brightnessFields } : {}) });
    }
  }
  const defaults = bundledControls(local?.profile ?? profile);
  // Resolve identical keys once. Keep the source priority for spoken values
  // where a literal and a different {value} key can match the same transcript.
  const personalAliases: Record<string, CompiledAircraft['aliases'][string] & { priority?: number }> = {};
  // Studio needs the command a phrase would select without the aircraft file's override.
  const aircraftAliases = options.excludeAircraftAliases ? undefined : local?.aliases;
  for (const [priority, aliases] of [defaults?.aliases, userAircraft.aliases, aircraftAliases].entries()) {
    if (!aliases) continue;
    for (const [phrase, alias] of Object.entries(aliases)) {
      // A replaced control must not inherit phrases for a different target.
      if (priority === 0 && local && defaults && alias.command
          && defaults.controls.get(alias.command) !== local.controls.get(alias.command)) continue;
      personalAliases[phrase] = priority ? { ...alias, priority } : alias;
    }
  }
  return {
    configurationId: configuration.id,
    ...(local ? { panelProfileKey: local.key } : {}),
    ...(localCommands.length ? { localCommands } : {}),
    ...(Object.keys(personalAliases).length ? { personalAliases } : {}),
    profileKey,
    profileRevision: normalizeProfileRevision(options.profileRevision),
    commands,
    inventory,
  };
}


module.exports = {
  personalAircraftCompiler,
  loadUserAircraft,
  resolveProfileControls,
  cockpitLightingGroups,
  buildAircraftCommandCatalogue,
  filterPanelVoiceHints,
  resolveAircraftCommandConfiguration,
  resolveAircraftCommandRequest,
};
