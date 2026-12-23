const { defaultAircraftIntegrationRegistry } = require('../integration-engine');
const { decodeAircraftSpecificValue } = require('../state/aircraft-specific-state.js');
import type { LightingOverlayRecipe } from '../integration-engine/schemas/behavior-schema.js';

// Runtime resolvers for an integration's `behavior` section: key-event policy,
// readback advice and telemetry overlays. Providers call these instead of
// reading the YAML recipes themselves.

/** Compatibility policy for already-validated profile key-event requests. */
export function resolveProfileKeyEventPolicy(profileKey: string, eventName: string) {
  const definition = defaultAircraftIntegrationRegistry.resolveForProfile(profileKey);
  const policy = definition?.trustedProfileKeys.includes(profileKey) ? definition.behavior?.keyEventPolicy : null;
  const groupId = policy && Object.hasOwn(policy.eventGroups, eventName) ? policy.eventGroups[eventName] : null;
  return groupId ? { groupId, cooldownMs: policy.cooldownMs,
    inFlightError: policy.inFlightError, cooldownError: policy.cooldownError } : null;
}

/** Aircraft advice supplements a failed readback; it never authorizes a write. */
export function getAircraftReadbackFailureHint(adapterId: string, actionId: string): string {
  const definition = defaultAircraftIntegrationRegistry.getById(adapterId);
  const hints = definition?.id === adapterId ? definition.behavior?.readbackFailureHints : null;
  return hints?.find(hint => actionId.startsWith(hint.actionPrefix))?.text || '';
}

export function getLightingOverlayRecipe(adapterId: string): LightingOverlayRecipe | null {
  return defaultAircraftIntegrationRegistry.getById(adapterId)?.behavior?.lightingOverlay || null;
}

/** Project a manual lever with evenly spaced detents. An absent recipe keeps
 * the simulator source. A declared but unreadable lever must stay unknown. */
export function resolveSpoilerLever(config: {
  integrationId: string | null;
  profileKey: string;
  fields: { id: string; source: Record<string, unknown>; decode: Record<string, unknown> }[];
} | undefined, snapshot: {
  enabled: boolean; profileId: string; status: string; error?: unknown;
  values: Record<string, unknown>; valueUpdatedAt: Record<string, string>;
}, now = Date.now()) {
  if (!config?.integrationId) return undefined;
  const definition = defaultAircraftIntegrationRegistry.getById(config.integrationId);
  const lever = definition?.behavior?.spoilerLever;
  if (!lever) return undefined;
  const unavailable = { available: false, _source: 'lvar', armed: null, state: null, percent: null, fraction: null };
  if (!definition.trustedProfileKeys.includes(config.profileKey) || snapshot.profileId !== config.profileKey
    || !snapshot.enabled || snapshot.status !== 'running' || snapshot.error) return unavailable;
  const read = (id: string): unknown => {
    const field = config.fields.find(candidate => candidate.id === id);
    if (field?.source.type !== 'lvar' || typeof field.source.key !== 'string') return undefined;
    const key = field.source.key;
    const age = now - Date.parse(snapshot.valueUpdatedAt?.[key]);
    if (!Number.isFinite(age) || age < 0 || age > lever.freshnessMs) return undefined;
    return decodeAircraftSpecificValue(snapshot.values?.[key], field.decode);
  };
  const armed = read(lever.armedField), position = read(lever.positionField);
  if (typeof armed !== 'boolean' || typeof position !== 'number'
    || !Number.isInteger(position) || position < 0 || position > lever.fullDetent) return unavailable;
  const fraction = position / lever.fullDetent;
  return { available: true, _source: 'lvar', armed, fraction, percent: Math.round(fraction * 100),
    state: position > 0 ? 'EXTENDED' : armed ? 'ARMED' : 'STOWED' };
}

/** The engagement strip must agree with the aircraft's decoded AP and A/T fields.
 * Only canonical profile subscriptions can supply these two observation keys. */
export function resolveEngagementLvars(profile: Record<string, any>, snapshot: Record<string, any> | null, now = Date.now()) {
  const policy = profile.integration?.telemetry?.autopilot?.engagementLvars;
  const definition = defaultAircraftIntegrationRegistry.getById(profile.integration?.aircraftSpecific?.adapter);
  const read = (key: 'autopilot' | 'autothrottle') => {
    if (!policy?.[key] || !definition?.trustedProfileKeys.includes(profile._profileKey)
      || snapshot?.profileId !== profile._profileKey || snapshot?.status !== 'running'
      || snapshot.enabled === false || snapshot.error) return null;
    const source = definition.fields[policy[key]]?.sources[0];
    if (source?.route.type !== 'lvar' || source.decode.type !== 'boolean'
      || source.route.name !== 'L:' + profile.dataSource?.lvars?.[key]) return null;
    const age = now - Date.parse(snapshot.valueUpdatedAt?.[key]);
    if (!Number.isFinite(age) || age < 0 || age > policy.freshnessMs) return null;
    const value = decodeAircraftSpecificValue(snapshot.values?.[key], source.decode);
    return typeof value === 'boolean' ? value : null;
  };
  return { autopilot: read('autopilot'), autothrottle: read('autothrottle') };
}

/** Stable selections from declared, independently timestamped snapshot inputs. */
export function resolveLightingOverlay(snapshot: any, adapterId: string, now = Date.now()): Record<string, boolean> | null {
  const definition = defaultAircraftIntegrationRegistry.getById(adapterId);
  const recipe: LightingOverlayRecipe = definition?.behavior?.lightingOverlay;
  if (!recipe || !definition.trustedProfileKeys.includes(snapshot?.profileId) || snapshot.status !== recipe.snapshotStatus) return null;
  const inputs: Record<string, number> = {};
  for (const [id, input] of Object.entries(recipe.inputs)) {
    const raw = snapshot.values?.[input.key], time = Date.parse(snapshot.valueUpdatedAt?.[input.key]);
    if (!Number.isFinite(time) || now - time < -recipe.futureToleranceMs || now - time > recipe.freshnessMs) return null;
    if ('allowed' in input) {
      if (!input.allowed.includes(raw)) return null;
      inputs[id] = raw;
    } else {
      const value = input.coerceNumber ? Number(raw) : raw;
      if (typeof value !== 'number' || !Number.isFinite(value) || value < input.min || value > input.max) return null;
      inputs[id] = value;
    }
  }
  return Object.fromEntries(Object.entries(recipe.outputs).map(([id, output]) => [
    id, output.any.some(condition => inputs[condition.input] === condition.equals),
  ]));
}
