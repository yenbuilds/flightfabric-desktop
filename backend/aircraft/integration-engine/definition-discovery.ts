// Discover bundled YAML files without loading the integration registry or profile cache.
import fs from 'node:fs';
import { join } from 'node:path';

/** The shared command vocabulary is neither an integration nor a profile source. */
export const SHARED_COMMANDS_FILE = 'shared-commands.yaml';

/** Definition paths use forward slashes, including in the release manifest. */
export function isIntegrationDefinitionFile(file: string): boolean {
  return file.startsWith('integrations/');
}

/** Both loaders use the same filename order regardless of filesystem enumeration order. */
export function readAircraftDefinitionFiles(directory: string): readonly string[] {
  const files: string[] = [];
  function scan(folder: string): void {
    for (const entry of fs.readdirSync(join(directory, folder), { withFileTypes: true })) {
      const name = entry.name;
      if (!folder && (name === 'integrations' || name === 'profiles')) {
        if (!entry.isDirectory()) throw new Error(`Invalid aircraft definition directory "${join(directory, name)}"`);
        scan(name);
        continue;
      }
      if (!name.endsWith('.yaml')) continue;
      const misplaced = folder ? name === SHARED_COMMANDS_FILE : name !== SHARED_COMMANDS_FILE;
      if (misplaced || !entry.isFile() || !/^[a-z0-9][a-z0-9_-]*\.yaml$/.test(name)) {
        throw new Error(`Invalid aircraft definition file "${join(directory, folder, name)}"`);
      }
      files.push(folder ? `${folder}/${name}` : name);
      if (files.length > 256) throw new Error(`More than 256 aircraft definitions in "${directory}"`);
    }
  }
  scan('');
  if (!files.length) throw new Error(`No aircraft definitions in "${directory}"`);
  return files.sort();
}
