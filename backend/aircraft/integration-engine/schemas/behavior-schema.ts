// Validate aircraft behaviour settings and their references to fields and profiles.
import type { AircraftIntegrationDefinition } from '../integration-types.js';
import { createDocumentValidator, logicalIdSchema, strictObject } from '../yaml-reader.js';

type OverlayInput = { key: string; allowed: number[] } | { key: string; min: number; max: number; coerceNumber?: boolean };
export type LightingOverlayRecipe = {
  snapshotStatus: string; freshnessMs: number; futureToleranceMs: number;
  inputs: Record<string, OverlayInput>;
  outputs: Record<string, { any: { input: string; equals: number }[] }>;
};
export type IntegrationBehavior = {
  keyEventPolicy?: { eventGroups: Record<string, string>; cooldownMs: number; inFlightError: string; cooldownError: string };
  readbackFailureHints?: { actionPrefix: string; text: string }[];
  lightingOverlay?: LightingOverlayRecipe;
  spoilerLever?: { armedField: string; positionField: string; fullDetent: number; freshnessMs: number };
};

const text = { type: 'string', minLength: 1, maxLength: 1024 };
const name = { type: 'string', pattern: '^[a-z][A-Za-z0-9]*(?![\\s\\S])' };
const milliseconds = { type: 'number', minimum: 0, maximum: 60_000 };
const number = { type: 'number', minimum: -1_000_000, maximum: 1_000_000 };
const lightingOverlay = strictObject({
  snapshotStatus: { enum: ['running', 'connected'] }, freshnessMs: milliseconds, futureToleranceMs: milliseconds,
  inputs: { type: 'object', minProperties: 1, maxProperties: 64, propertyNames: name, additionalProperties: {
    oneOf: [strictObject({ key: text, allowed: { type: 'array', minItems: 1, maxItems: 64, uniqueItems: true, items: number } }),
      strictObject({ key: text, min: number, max: number, coerceNumber: { type: 'boolean' } }, ['key', 'min', 'max'])],
  } },
  outputs: { type: 'object', minProperties: 1, maxProperties: 16,
    propertyNames: { enum: ['nav', 'beacon', 'strobe', 'logo', 'landing', 'taxi', 'turnoff'] },
    additionalProperties: strictObject({ any: { type: 'array', minItems: 1, maxItems: 16,
      items: strictObject({ input: name, equals: number }) } }),
  },
});
export const integrationBehaviorSchema = strictObject({
  keyEventPolicy: strictObject({
    eventGroups: { type: 'object', minProperties: 1, maxProperties: 128,
      propertyNames: { type: 'string', pattern: '^[A-Z][A-Z0-9_]*(?![\\s\\S])' }, additionalProperties: name },
    cooldownMs: milliseconds, inFlightError: text, cooldownError: text,
  }),
  readbackFailureHints: { type: 'array', minItems: 1, maxItems: 32, items: strictObject({ actionPrefix: text, text }) },
  lightingOverlay,
  spoilerLever: strictObject({
    armedField: logicalIdSchema, positionField: logicalIdSchema,
    fullDetent: { type: 'integer', minimum: 1, maximum: 100 }, freshnessMs: milliseconds,
  }),
}, []);
const validate = createDocumentValidator<IntegrationBehavior>(integrationBehaviorSchema);

/** Shared metadata validation also covers definitions registered without the YAML loader. */
export function assertIntegrationBehavior(definition: AircraftIntegrationDefinition) {
  const behavior = definition.behavior;
  if (behavior === undefined) return;
  if (!validate(behavior)) throw new TypeError(`Invalid integration behavior for "${definition.id}".`);
  const overlay = behavior.lightingOverlay;
  if (overlay && (Object.values(overlay.inputs).some(input => 'min' in input && input.min > input.max)
    || Object.values(overlay.outputs).some(output => output.any.some(condition => !Object.hasOwn(overlay.inputs, condition.input))))) {
    throw new TypeError(`Invalid lighting overlay references for "${definition.id}".`);
  }
  const lever = behavior.spoilerLever;
  if (lever) {
    const armed = definition.fields[lever.armedField]?.sources[0];
    const position = definition.fields[lever.positionField]?.sources[0];
    if (armed?.route.type !== 'lvar' || armed.decode.type !== 'boolean'
      || position?.route.type !== 'lvar' || position.decode.type !== 'enum'
      || !Object.values(position.decode.values).includes(lever.fullDetent)) {
      throw new TypeError(`Invalid spoiler lever fields for "${definition.id}".`);
    }
  }
}
