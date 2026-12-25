const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

type EnvSnapshot = Record<string, string | undefined>;

const ENV_KEYS = [
  'APPDATA',
  'HOME',
  'USERPROFILE',
  'XDG_CONFIG_HOME',
  'DEBUG_ENABLE',
  'ELECTRON_PACKAGED',
  'FLIGHT_ENV_MODE',
  'NODE_ENV',
];

function snapshotEnv(): EnvSnapshot {
  return Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
}

function restoreEnv(snapshot: EnvSnapshot): void {
  for (const key of ENV_KEYS) {
    if (snapshot[key] === undefined) delete process.env[key];
    else process.env[key] = snapshot[key];
  }
}

function clearCoreModuleCache(): void {
  for (const modulePath of [
    '../../core/debug',
    '../../core/config',
    '../../core/settings/user-settings',
    '../../core/time-source',
    '../../utils/storage-paths',
  ]) {
    try {
      delete require.cache[require.resolve(modulePath)];
    } catch {}
  }
}

test('packaged debug logging stays silent and opted-in development logs redact cyclic objects', () => {
  const envSnapshot = snapshotEnv();
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'flight-fabric-debug-test-'));
  const originalLog = console.log;

  try {
    process.env.APPDATA = path.join(tempRoot, 'AppData', 'Roaming');
    process.env.HOME = tempRoot;
    process.env.USERPROFILE = tempRoot;
    process.env.XDG_CONFIG_HOME = path.join(tempRoot, '.config');
    process.env.DEBUG_ENABLE = '1';
    process.env.ELECTRON_PACKAGED = '1';
    process.env.FLIGHT_ENV_MODE = 'packaged';
    clearCoreModuleCache();

    const debugLines: unknown[][] = [];
    console.log = (...args: unknown[]) => {
      if (typeof args[0] === 'string' && args[0].includes('[DEBUG:debug-test]')) debugLines.push(args);
    };
    const cyclic: Record<string, unknown> = {
      filePath: path.join(tempRoot, 'FlightFabric', 'flight.csv'),
    };
    cyclic.self = cyclic;

    const emit = () => require('../../core/debug').log('debug-test', `path ${path.join(tempRoot, 'flight.csv')}`, cyclic);
    assert.doesNotThrow(emit);
    assert.equal(debugLines.length, 0);

    process.env.NODE_ENV = 'development';
    process.env.ELECTRON_PACKAGED = '0';
    process.env.FLIGHT_ENV_MODE = 'dev';
    clearCoreModuleCache();
    assert.doesNotThrow(emit);

    assert.equal(debugLines.length, 1);
    assert.equal(String(debugLines[0][1]).includes(tempRoot), false);
    const data = debugLines[0][2] as Record<string, any>;
    assert.equal(data.filePath.includes(tempRoot), false);
    assert.equal(data.self, '[Circular]');
  } finally {
    console.log = originalLog;
    restoreEnv(envSnapshot);
    clearCoreModuleCache();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
