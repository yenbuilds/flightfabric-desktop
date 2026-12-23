#!/usr/bin/env node
'use strict';

const path = require('node:path');
const { loadTypeScriptCommonJs } = require('./typescript-source-loader');
const { assertAircraftReleaseFiles } = require('./release-profile-loader');

const ROOT = path.resolve(__dirname, '..');

/** Run the production parsing/registration boundaries without starting the app. */
function validateAircraftDefinitions({ compiled = false, directory } = {}) {
  const backend = path.join(ROOT, ...(compiled ? ['dist', 'backend'] : ['backend']));
  const modules = new Map();
  const load = name => compiled
    ? require(path.join(backend, `${name}.js`))
    : loadTypeScriptCommonJs(path.join(backend, `${name}.ts`), modules);
  const { isIntegrationDefinitionFile, readAircraftDefinitionFiles, SHARED_COMMANDS_FILE } = load('aircraft/integration-engine/definition-discovery');
  const { loadAircraftIntegrationDefinition } = load('aircraft/integration-engine/integration-loader');
  const { buildIntegrationCatalogue } = load('aircraft/integration-engine/schemas/catalogue-schema');
  const { createAircraftCommandSet, loadSharedCommands } = load('aircraft/integration-engine/schemas/command-schema');
  const { createAircraftIntegrationRegistry } = load('aircraft/integration-engine/integration-registry');
  const { listBundledProfileSources, clearBundledProfileSourceCache } = load('aircraft/profiles/aircraft-profile-sources');
  const definitionDirectory = directory || path.join(backend, 'aircraft/aircraft-integrations');
  const files = readAircraftDefinitionFiles(definitionDirectory);
  if (!directory) assertAircraftReleaseFiles(files);
  const catalogue = buildIntegrationCatalogue(files.filter(isIntegrationDefinitionFile)
    .map(file => loadAircraftIntegrationDefinition(path.join(definitionDirectory, file), file.slice(0, -5))));
  const definitions = createAircraftIntegrationRegistry(catalogue.definitions).list();
  const commandSet = createAircraftCommandSet(loadSharedCommands(path.join(definitionDirectory, SHARED_COMMANDS_FILE)), definitions);
  // Repeated checks must inspect edited files, including profile-only documents.
  clearBundledProfileSourceCache();
  try {
    const profiles = listBundledProfileSources(definitionDirectory);
    const actions = definitions.flatMap(definition => Object.values(definition.actions));
    return {
      documents: files.length,
      integrations: definitions.length,
      profiles: profiles.length,
      fields: definitions.reduce((sum, definition) => sum + Object.keys(definition.fields).length, 0),
      actions: actions.length,
      routes: actions.reduce((sum, action) => sum + action.routes.length, 0),
      commands: Object.keys(commandSet.definitions).length,
      bindings: definitions.reduce((sum, definition) => sum + (commandSet.forIntegration(definition.id)?.bindings.length || 0), 0),
    };
  } finally {
    clearBundledProfileSourceCache();
  }
}

function main(argv = process.argv.slice(2)) {
  const options = {};
  for (let index = 0; index < argv.length; index++) {
    if (argv[index] === '--dist') options.compiled = true;
    else if (argv[index] === '--directory' && argv[index + 1] && !argv[index + 1].startsWith('--')) {
      options.directory = path.resolve(argv[++index]);
    } else throw new Error('Usage: validate-aircraft-definitions.js [--dist] [--directory PATH]');
  }
  const result = validateAircraftDefinitions(options);
  console.log(`Aircraft definitions valid (${options.compiled ? 'compiled' : 'source'}): ${JSON.stringify(result)}`);
  return 0;
}

if (require.main === module) {
  try { process.exitCode = main(); }
  catch (error) {
    console.error(`Aircraft definition validation failed: ${error.message}`);
    process.exitCode = 1;
  }
}

module.exports = { validateAircraftDefinitions, main };
