// Bundled integrations have a stable registration order independent of filenames.
import type { AircraftIntegrationDefinition } from '../integration-types.js';
import { createDocumentValidator, strictObject } from '../yaml-reader.js';

export type IntegrationCatalogue = Readonly<{ order: number }>;

export const catalogueSchema = strictObject({
  order: { type: 'integer', minimum: 0, maximum: 4095 },
});
const validate = createDocumentValidator<IntegrationCatalogue>(catalogueSchema);

/** Optional on custom definitions; bundled catalogue entries opt in explicitly. */
export function assertIntegrationCatalogue(definition: AircraftIntegrationDefinition): void {
  const catalogue = definition.catalogue;
  if (catalogue === undefined) return;
  if (!validate(catalogue)) {
    throw new TypeError(`Invalid integration catalogue for "${definition.id}".`);
  }
}

export function buildIntegrationCatalogue(input: readonly AircraftIntegrationDefinition[]): AircraftIntegrationDefinition[] {
  const orders = new Set<number>();
  for (const definition of input) {
    assertIntegrationCatalogue(definition);
    const catalogue = definition.catalogue;
    if (!catalogue) throw new TypeError(`Missing integration catalogue for "${definition.id}".`);
    if (orders.has(catalogue.order)) throw new TypeError('Duplicate integration catalogue order.');
    orders.add(catalogue.order);
  }
  return [...input].sort((left, right) => left.catalogue.order - right.catalogue.order);
}
