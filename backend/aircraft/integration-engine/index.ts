// Load the bundled integrations and shared commands once, then expose the default registry and command set.
'use strict';

import { join } from 'node:path';
import { isIntegrationDefinitionFile, readAircraftDefinitionFiles, SHARED_COMMANDS_FILE } from './definition-discovery.js';
import { buildIntegrationCatalogue } from './schemas/catalogue-schema.js';
import { createAircraftCommandSet, loadSharedCommands } from './schemas/command-schema.js';
import { loadAircraftIntegrationDefinition } from './integration-loader.js';

const {
  createAircraftIntegrationRegistry,
  defineAircraftIntegration,
  normalizeAircraftIntegrationActionInput,
} = require('./integration-registry');

const definitionDirectory = join(__dirname, '..', 'aircraft-integrations');
const catalogue = buildIntegrationCatalogue(readAircraftDefinitionFiles(definitionDirectory)
  .filter(isIntegrationDefinitionFile)
  .map(file => loadAircraftIntegrationDefinition(join(definitionDirectory, file), file.slice(0, -5))));
const defaultAircraftIntegrationRegistry = createAircraftIntegrationRegistry(catalogue.definitions);
const defaultAircraftCommandSet = createAircraftCommandSet(
  loadSharedCommands(join(definitionDirectory, SHARED_COMMANDS_FILE)),
  defaultAircraftIntegrationRegistry.list(),
);

module.exports = Object.fromEntries([
  ...catalogue.legacyExports,
  ['createAircraftIntegrationRegistry', createAircraftIntegrationRegistry],
  ['defaultAircraftCommandSet', defaultAircraftCommandSet],
  ['defaultAircraftIntegrationRegistry', defaultAircraftIntegrationRegistry],
  ['defineAircraftIntegration', defineAircraftIntegration],
  ['normalizeAircraftIntegrationActionInput', normalizeAircraftIntegrationActionInput],
]);

export {};
