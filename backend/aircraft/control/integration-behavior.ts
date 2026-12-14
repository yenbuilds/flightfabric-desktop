const { defaultAircraftIntegrationRegistry } = require('../integration-engine');
import type { LightingOverlayRecipe } from '../integration-engine/behavior-schema.js';

// Runtime resolvers for an integration's `behavior` section: key-event policy,
// readback advice and the lighting overlay. Providers call these instead of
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
