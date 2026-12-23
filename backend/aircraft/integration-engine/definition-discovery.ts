// Discover bundled YAML files without loading the integration registry or profile cache.
import fs from 'node:fs';
import { join } from 'node:path';

/** The shared command vocabulary is neither an integration nor a profile source. */
export const SHARED_COMMANDS_FILE = 'shared-commands.yaml';

/** Integration documents; profile-only documents start with `profile-`. */
export function isIntegrationDefinitionFile(file: string): boolean {
  return file !== SHARED_COMMANDS_FILE && !file.startsWith('profile-');
}

/** Both loaders use the same filename order regardless of filesystem enumeration order. */
export function readAircraftDefinitionFiles(directory: string): readonly string[] {
  const files: string[] = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (!entry.name.endsWith('.yaml')) continue;
    if (!entry.isFile() || !/^[a-z0-9][a-z0-9_-]*\.yaml$/.test(entry.name)) {
      throw new Error(`Invalid aircraft definition file "${join(directory, entry.name)}"`);
    }
    files.push(entry.name);
    if (files.length > 256) throw new Error(`More than 256 aircraft definitions in "${directory}"`);
  }
  if (!files.length) throw new Error(`No aircraft definitions in "${directory}"`);
  return files.sort();
}
