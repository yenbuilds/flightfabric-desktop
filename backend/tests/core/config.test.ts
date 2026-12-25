// config.test.js
// Tests for feature flag defaults in dev vs packaged modes

'use strict';

import { execFileSync } from 'node:child_process';

const fs = require('fs') as typeof import('fs');
const os = require('os') as typeof import('os');
const path = require('path') as typeof import('path');
const {
  resolveXPlaneStartupSelection,
} = require('../../core/runtime/xplane-startup-gate.js') as {
  resolveXPlaneStartupSelection: (options: {
    explicitEnable?: boolean;
    cliRequested?: boolean;
    simulatorProtocol?: unknown;
  }) => {
    requested: boolean;
    enabled: boolean;
    blocked: boolean;
    isXPlane: boolean;
    simulatorProtocol: 'KittyHawk' | 'XPLANE_WEB';
  };
};

const tempHomeRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-config-test-'));
process.env.HOME = path.join(tempHomeRoot, 'home');
process.env.USERPROFILE = process.env.HOME;
process.env.APPDATA = path.join(tempHomeRoot, 'AppData', 'Roaming');
process.env.XDG_CONFIG_HOME = path.join(tempHomeRoot, 'config');

let passed = 0;
let failed = 0;

function test(name: string, fn: () => void): void {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ✗ ${name}`);
    const errorMessage = err instanceof Error ? err.message : String(err);
    console.error(`    ${errorMessage}`);
  }
}

function assertEqual(actual: unknown, expected: unknown, msg = ''): void {
  if (actual !== expected) {
    throw new Error(`${msg} Expected ${expected}, got ${actual}`);
  }
}

function assertTrue(value: unknown, msg = ''): void {
  if (!value) {
    throw new Error(msg || 'Expected truthy value');
  }
}

function assertFalse(value: unknown, msg = ''): void {
  if (value) {
    throw new Error(msg || 'Expected falsy value');
  }
}

console.log('\n=== Config Feature Flag Tests ===\n');

// -----------------------------------------------------------------------------
// Dev Mode Tests (default when not in Electron)
// -----------------------------------------------------------------------------
console.log('\n--- Dev Mode (default) ---\n');

// Clear any cached config module
delete require.cache[require.resolve('../../core/config')];
// Ensure dev mode
process.env.NODE_ENV = 'test';
delete process.env.ELECTRON_PACKAGED;
delete process.env.FLIGHT_ENV_MODE;
delete process.env.ELECTRON_RUN_AS_NODE;
delete process.env.FF_ELECTRON_BACKEND;
delete process.env.FF_PARENT_STDIN_LIFELINE;
delete process.env.RUST_SIMVARS_MAX_VARS;
delete process.env.RECORDING_AUTO_START;
delete process.env.DEBUG_ENABLE;
delete process.env.FLIGHT_LIFECYCLE_CONSOLE_LOG;
delete process.env.FLIGHT_LIFECYCLE_CONSOLE_VERBOSE;
delete process.env.FF_ENABLE_EXPERIMENTAL_XPLANE;
delete process.env.SIMCONNECT_PROTOCOL;
delete process.env.POLL_RATE_MS;
delete process.env.POLL_INTERVAL_MS;

const devConfig = require('../../core/config');

test('envMode should be "dev" by default', () => {
  assertEqual(devConfig.env.mode, 'dev', 'env.mode');
});

test('isDev should be true', () => {
  assertTrue(devConfig.env.isDev, 'isDev');
});

test('isPackaged should be false', () => {
  assertFalse(devConfig.env.isPackaged, 'isPackaged');
});

test('parent stdin lifeline should require an explicit supervisor opt-in', () => {
  assertFalse(devConfig.env.parentStdinLifeline, 'parentStdinLifeline');
});

test('VRE ultra fidelity should default enabled', () => {
  assertTrue(devConfig.vre.ultraFidelityEnable, 'vre.ultraFidelityEnable');
});

test('LVAR sidecar provider should default to auto', () => {
  assertEqual(devConfig.lvarSidecar.provider, 'auto', 'lvarSidecar.provider');
});

test('Rust SimVars max vars should default to uncapped', () => {
  assertEqual(devConfig.simconnect.rustMaxVars, 0, 'simconnect.rustMaxVars');
});

test('Retired cabin announcement options are not part of the config', () => {
  assertFalse(Object.hasOwn(devConfig, 'cabinAnnouncements'), 'cabinAnnouncements');
});

test('Backend diagnostics should default disabled', () => {
  assertFalse(Object.values(devConfig.debug).some(Boolean), 'debug flags');
});

test('Production and packaged runtimes ignore diagnostic opt-ins even with a dev override', () => {
  // Each launch needs fresh config and its own process flags.
  const configPath = require.resolve('../../core/config');
  const optIn = {
    ...process.env, FLIGHT_ENV_MODE: 'dev', DEBUG_ENABLE: '1',
    FLIGHT_LIFECYCLE_CONSOLE_LOG: '1', FLIGHT_LIFECYCLE_CONSOLE_VERBOSE: '1',
  };
  for (const [mode, overrides] of Object.entries({
    production: { NODE_ENV: 'production' },
    packaged: { FLIGHT_ENV_MODE: 'packaged' },
    electron: { ELECTRON_PACKAGED: '1' },
    launchFlag: {},
    standalone: {},
  })) {
    const source = `
      if (${mode === 'standalone'}) process.pkg = {};
      const { debug } = require(${JSON.stringify(configPath)});
      require('node:assert/strict').equal(Object.values(debug).some(Boolean), false, '${mode}');
    `;
    execFileSync(process.execPath, ['-e', source, '--', ...(mode === 'launchFlag' ? ['--ff-packaged'] : [])], {
      env: { ...optIn, ...overrides }, timeout: 15000, windowsHide: true,
    });
  }
});

test('telemetry polling should be fixed at 100ms', () => {
  assertEqual(devConfig.poll.rateMs, 100, 'poll.rateMs');
  assertEqual(devConfig.poll.intervalMs, 100, 'poll.intervalMs');
});

delete require.cache[require.resolve('../../core/config')];
process.env.POLL_RATE_MS = '50';
process.env.POLL_INTERVAL_MS = '500';
const devConfigWithRetiredPollOverrides = require('../../core/config');

test('retired poll environment overrides should be ignored', () => {
  assertEqual(devConfigWithRetiredPollOverrides.poll.rateMs, 100, 'poll.rateMs');
  assertEqual(devConfigWithRetiredPollOverrides.poll.intervalMs, 100, 'poll.intervalMs');
});

delete process.env.POLL_RATE_MS;
delete process.env.POLL_INTERVAL_MS;

test('Recording auto-start should default enabled', () => {
  assertTrue(devConfig.recording.autoStart, 'recording.autoStart');
});

test('Update checks default on in the desktop app', () => {
  assertEqual(devConfig.updates.enabled, true, 'updates.enabled');
});

test('Trusted-LAN aircraft control should remain inactive while LAN access is disabled', () => {
  assertFalse(devConfig.http.remoteAircraftControlEnable, 'http.remoteAircraftControlEnable');
});

test('a fresh profile starts MSFS and also offers X-Plane', () => {
  assertTrue(devConfig.xplane.experimentalEnable, 'xplane.experimentalEnable');
  assertEqual(devConfig.simconnect.requestedProtocol, 'KittyHawk', 'simconnect.requestedProtocol');
  assertEqual(devConfig.simconnect.protocol, 'KittyHawk', 'simconnect.protocol');
});

test('an explicit disable overrides the X-Plane protocol setting', () => {
  const selection = resolveXPlaneStartupSelection({
    explicitEnable: false,
    simulatorProtocol: 'XPLANE_WEB',
  });

  assertTrue(selection.requested, 'requested');
  assertTrue(selection.blocked, 'blocked');
  assertFalse(selection.enabled, 'enabled');
  assertFalse(selection.isXPlane, 'isXPlane');
  assertEqual(selection.simulatorProtocol, 'KittyHawk', 'simulatorProtocol');
});

test('an explicit disable overrides --xplane', () => {
  const selection = resolveXPlaneStartupSelection({
    explicitEnable: false,
    cliRequested: true,
  });

  assertTrue(selection.blocked, 'blocked');
  assertFalse(selection.isXPlane, 'isXPlane');
  assertEqual(selection.simulatorProtocol, 'KittyHawk', 'simulatorProtocol');
});

test('an X-Plane protocol selection activates the provider by default', () => {
  const selection = resolveXPlaneStartupSelection({
    simulatorProtocol: 'XPLANE_WEB',
  });

  assertFalse(selection.blocked, 'blocked');
  assertTrue(selection.enabled, 'enabled');
  assertTrue(selection.isXPlane, 'isXPlane');
  assertEqual(selection.simulatorProtocol, 'XPLANE_WEB', 'simulatorProtocol');
});

test('--xplane activates the provider by default', () => {
  const selection = resolveXPlaneStartupSelection({
    cliRequested: true,
  });

  assertTrue(selection.enabled, 'enabled');
  assertTrue(selection.isXPlane, 'isXPlane');
  assertEqual(selection.simulatorProtocol, 'XPLANE_WEB', 'simulatorProtocol');
});

test('enabling availability alone keeps MSFS selected', () => {
  const selection = resolveXPlaneStartupSelection({
    explicitEnable: true,
  });

  assertFalse(selection.requested, 'requested');
  assertFalse(selection.enabled, 'enabled');
  assertFalse(selection.isXPlane, 'isXPlane');
  assertEqual(selection.simulatorProtocol, 'KittyHawk', 'simulatorProtocol');
});

delete require.cache[require.resolve('../../core/config')];
process.env.FF_ENABLE_EXPERIMENTAL_XPLANE = '1';
const devConfigXPlaneExplicitlyEnabled = require('../../core/config');

test('the existing explicit enable override keeps the configured simulator', () => {
  assertTrue(devConfigXPlaneExplicitlyEnabled.xplane.experimentalEnable, 'xplane.experimentalEnable');
  assertEqual(
    devConfigXPlaneExplicitlyEnabled.simconnect.protocol,
    devConfig.simconnect.protocol,
    'the availability gate alone must not change the effective simulator',
  );
});

delete require.cache[require.resolve('../../core/config')];
process.env.FF_ENABLE_EXPERIMENTAL_XPLANE = '0';
process.env.SIMCONNECT_PROTOCOL = 'XPLANE_WEB';
const devConfigXPlaneRequestBlocked = require('../../core/config');

test('explicitly disabling X-Plane keeps the effective simulator on MSFS', () => {
  assertEqual(devConfigXPlaneRequestBlocked.simconnect.requestedProtocol, 'XPLANE_WEB', 'simconnect.requestedProtocol');
  assertEqual(devConfigXPlaneRequestBlocked.simconnect.protocol, 'KittyHawk', 'simconnect.protocol');
});

delete require.cache[require.resolve('../../aircraft/profiles/aircraft-profile-loader.js')];
const profileLoaderWithBlockedXPlaneRequest = require('../../aircraft/profiles/aircraft-profile-loader.js') as {
  loadProfile: (id: string) => { _qualifiedId?: string } | null;
};

test('blocked X-Plane requests should keep generic profile resolution on MSFS', () => {
  assertEqual(
    profileLoaderWithBlockedXPlaneRequest.loadProfile('generic')?._qualifiedId,
    'bundled/msfs/generic',
    'generic profile',
  );
});

delete require.cache[require.resolve('../../core/config')];
delete process.env.FF_ENABLE_EXPERIMENTAL_XPLANE;
const devConfigXPlaneRequestEnabled = require('../../core/config');

test('the protocol environment override selects X-Plane without another flag', () => {
  assertEqual(devConfigXPlaneRequestEnabled.simconnect.requestedProtocol, 'XPLANE_WEB', 'simconnect.requestedProtocol');
  assertEqual(devConfigXPlaneRequestEnabled.simconnect.protocol, 'XPLANE_WEB', 'simconnect.protocol');
});

test('a remote X-Plane host uses explicitly selected scenery rather than a local installer list', () => {
  const previous = process.env.XPLANE_HOST;
  const configPath = require.resolve('../../core/config');
  const cached = require.cache[configPath];
  try {
    process.env.XPLANE_HOST = 'sim-pc.example';
    delete require.cache[configPath];
    assertEqual(require(configPath).xplane.installListPath, null, 'remote simulator scenery selection');
  } finally {
    if (previous === undefined) delete process.env.XPLANE_HOST;
    else process.env.XPLANE_HOST = previous;
    require.cache[configPath] = cached;
  }
});

delete require.cache[require.resolve('../../aircraft/profiles/aircraft-profile-loader.js')];
const profileLoaderWithEnabledXPlaneRequest = require('../../aircraft/profiles/aircraft-profile-loader.js') as {
  loadProfile: (id: string) => { _qualifiedId?: string } | null;
  loadRecordedProfile: (id: string) => { _qualifiedId?: string } | null;
};

test('X-Plane can replay an older MSFS profile without offering that aircraft for live control', () => {
  const loader = profileLoaderWithEnabledXPlaneRequest;
  assertEqual(loader.loadRecordedProfile('fbw-a380x')?._qualifiedId, 'bundled/msfs/fbw-a380x', 'older recorded profile');
  assertEqual(loader.loadRecordedProfile('bundled/xplane/fbw-a380x'), null, 'explicit recorded simulator is authoritative');
  assertEqual(loader.loadProfile('fbw-a380x'), null, 'live profile lookup stays simulator-specific');
});

test('intentional X-Plane activation should retain X-Plane generic profile resolution', () => {
  assertEqual(
    profileLoaderWithEnabledXPlaneRequest.loadProfile('generic')?._qualifiedId,
    'bundled/xplane/generic',
    'generic profile',
  );
});

delete process.env.SIMCONNECT_PROTOCOL;

delete require.cache[require.resolve('../../core/config')];
process.env.SIMCONNECT_PROTOCOL = 'KittyHawk';
process.argv.push('--xplane');
const devConfigXPlaneCliEnabled = require('../../core/config');
process.argv.pop();
delete process.env.SIMCONNECT_PROTOCOL;

test('config should expose X-Plane as effective for the intentional CLI activation path', () => {
  assertEqual(devConfigXPlaneCliEnabled.simconnect.requestedProtocol, 'KittyHawk', 'simconnect.requestedProtocol');
  assertEqual(devConfigXPlaneCliEnabled.simconnect.protocol, 'XPLANE_WEB', 'simconnect.protocol');
});

delete require.cache[require.resolve('../../aircraft/profiles/aircraft-profile-loader.js')];
const profileLoaderWithEnabledXPlaneCli = require('../../aircraft/profiles/aircraft-profile-loader.js') as {
  loadProfile: (id: string) => { _qualifiedId?: string } | null;
};

test('intentional CLI activation should keep generic profile resolution on X-Plane', () => {
  assertEqual(
    profileLoaderWithEnabledXPlaneCli.loadProfile('generic')?._qualifiedId,
    'bundled/xplane/generic',
    'generic profile',
  );
});

test('switching simulators only applies a saved override to its own simulator after restart', () => {
  const settingsPath = require.resolve('../../core/settings/user-settings');
  const configPath = require.resolve('../../core/config');
  const loaderPath = require.resolve('../../aircraft/profiles/aircraft-profile-loader.js');
  const override = 'bundled/msfs/fbw-a32nx';
  require(settingsPath).updateUserSettings({ simulator: { protocol: 'KittyHawk' }, aircraft: { profile: override } });
  for (const protocol of ['XPLANE_WEB', 'KittyHawk']) {
    require(settingsPath).updateUserSettings({ simulator: { protocol } });
    delete require.cache[settingsPath];
    delete require.cache[configPath];
    delete require.cache[loaderPath];
    assertEqual(require(configPath).simconnect.protocol, protocol, 'saved simulator after restart');
    const loader = require(loaderPath);
    if (protocol === 'XPLANE_WEB') {
      assertEqual(loader.getActiveProfileId(), 'bundled/xplane/generic', 'waiting for X-Plane identity');
      const live = loader.setActiveProfileFromTitle(null, { xplane: { acfPath: 'Aircraft/Laminar Research/Boeing 737-800/b738.acf' } });
      assertEqual(live._qualifiedId, 'bundled/xplane/laminar-737-800', 'detected X-Plane aircraft');
      assertEqual(loader.loadRecordedProfile(override)._qualifiedId, override, 'older MSFS flight still resolves');
      assertEqual(loader.getActiveProfileId(), live._qualifiedId, 'opening history keeps the live aircraft');
    } else {
      assertEqual(loader.getActiveProfileId(), override, 'manual selection restored on return');
      assertEqual(loader.setActiveProfileFromTitle('Unknown repaint')._qualifiedId, override, 'matching override survives identity update');
    }
  }
  require(settingsPath).updateUserSettings({ aircraft: { profile: 'auto' } });
});

delete require.cache[require.resolve('../../core/config')];
process.env.REMOTE_AIRCRAFT_CONTROL_ENABLE = 'true';
delete process.env.REMOTE_ACCESS_ENABLE;
const devConfigAircraftControlWithoutLan = require('../../core/config');

test('Trusted-LAN aircraft control should fail closed unless remote access is also enabled', () => {
  assertFalse(
    devConfigAircraftControlWithoutLan.http.remoteAircraftControlEnable,
    'http.remoteAircraftControlEnable',
  );
});

delete require.cache[require.resolve('../../core/config')];
process.env.REMOTE_ACCESS_ENABLE = 'true';
const devConfigAircraftControlEnabled = require('../../core/config');

test('Trusted-LAN aircraft control should enable with LAN access by default', () => {
  assertTrue(devConfigAircraftControlEnabled.http.remoteAircraftControlEnable, 'http.remoteAircraftControlEnable');
});

delete process.env.REMOTE_ACCESS_ENABLE;
delete process.env.REMOTE_AIRCRAFT_CONTROL_ENABLE;

delete require.cache[require.resolve('../../core/config')];
process.env.DEBUG_ENABLE = 'true';
const devConfigBackendDebugEnabled = require('../../core/config');

test('DEBUG_ENABLE can still enable developer diagnostics outside user settings', () => {
  assertTrue(devConfigBackendDebugEnabled.debug.enable, 'debug.enable');
});

delete process.env.DEBUG_ENABLE;

delete require.cache[require.resolve('../../core/config')];
process.env.VRE_ULTRA_FIDELITY_ENABLE = '0';
const devConfigVreDisabled = require('../../core/config');

test('VRE ultra fidelity env override should disable feature', () => {
  assertFalse(devConfigVreDisabled.vre.ultraFidelityEnable, 'vre.ultraFidelityEnable');
});

delete process.env.VRE_ULTRA_FIDELITY_ENABLE;

delete require.cache[require.resolve('../../core/config')];
process.env.RECORDING_AUTO_START = '0';
const devConfigRecordingAutoStartDisabled = require('../../core/config');

test('Recording auto-start env override should disable automatic recording', () => {
  assertFalse(devConfigRecordingAutoStartDisabled.recording.autoStart, 'recording.autoStart');
});

delete process.env.RECORDING_AUTO_START;

delete require.cache[require.resolve('../../core/config')];
process.env.FF_ELECTRON_BACKEND = '1';
const devConfigElectronBackend = require('../../core/config');

test('Electron-launched backend should retain its launch marker', () => {
  assertTrue(devConfigElectronBackend.env.isElectronBackend, 'env.isElectronBackend');
});

delete process.env.FF_ELECTRON_BACKEND;

test('Stability high-altitude reset threshold should default to 5000 ft', () => {
  assertEqual(devConfig.stability.highAltResetRaFt, 5000, 'stability.highAltResetRaFt');
});

delete require.cache[require.resolve('../../core/config')];
process.env.SIMCONNECT_PROVIDER = 'rust';
process.env.LVAR_SIDECAR_BINARY = 'C:\\custom\\ff-rust-simconnect-sidecar.exe';
const devConfigSidecarOverride = require('../../core/config');

test('LVAR sidecar env overrides should honor canonical provider values', () => {
  assertEqual(devConfigSidecarOverride.lvarSidecar.provider, 'rust', 'lvarSidecar.provider');
  assertEqual(devConfigSidecarOverride.lvarSidecar.binaryPath, 'C:\\custom\\ff-rust-simconnect-sidecar.exe', 'lvarSidecar.binaryPath');
  assertEqual(devConfigSidecarOverride.simconnect.provider, 'rust', 'simconnect.provider');
});

delete process.env.SIMCONNECT_PROVIDER;
delete process.env.LVAR_SIDECAR_BINARY;

delete require.cache[require.resolve('../../core/config')];
process.env.RUST_SIMVARS_MAX_VARS = '132';
const devConfigRustSimvarsMaxVars = require('../../core/config');

test('Rust SimVars max vars env override should be honored', () => {
  assertEqual(devConfigRustSimvarsMaxVars.simconnect.rustMaxVars, 132, 'simconnect.rustMaxVars');
});

delete process.env.RUST_SIMVARS_MAX_VARS;

delete require.cache[require.resolve('../../core/config')];
process.env.CSV_WRITER_MODE = 'worker';
const devConfigCsvWriterWorker = require('../../core/config');

test('CSV writer mode should default to worker', () => {
  assertEqual(devConfig.recording.csvWriterMode, 'worker', 'recording.csvWriterMode');
});

test('CSV writer mode should allow worker', () => {
  assertEqual(devConfigCsvWriterWorker.recording.csvWriterMode, 'worker', 'recording.csvWriterMode');
});

delete process.env.CSV_WRITER_MODE;

delete require.cache[require.resolve('../../core/config')];
process.env.CSV_WRITER_MODE = 'rust';
const devConfigCsvWriterInvalid = require('../../core/config');

test('invalid CSV writer mode should normalize to inline', () => {
  assertEqual(devConfigCsvWriterInvalid.recording.csvWriterMode, 'inline', 'recording.csvWriterMode');
});

delete process.env.CSV_WRITER_MODE;

// -----------------------------------------------------------------------------
// Packaged Mode Tests (simulated via env var)
// -----------------------------------------------------------------------------
console.log('\n--- Packaged Mode (ELECTRON_PACKAGED=1) ---\n');

// Clear cached config
delete require.cache[require.resolve('../../core/config')];
// Set packaged mode
process.env.ELECTRON_PACKAGED = '1';
delete process.env.FLIGHT_ENV_MODE;

const packagedConfig = require('../../core/config');

test('envMode should be "packaged" when ELECTRON_PACKAGED=1', () => {
  assertEqual(packagedConfig.env.mode, 'packaged', 'env.mode');
});

test('isDev should be false', () => {
  assertFalse(packagedConfig.env.isDev, 'isDev');
});

test('isPackaged should be true', () => {
  assertTrue(packagedConfig.env.isPackaged, 'isPackaged');
});

test('packaged Electron should apply the build update policy by default', () => {
  assertEqual(packagedConfig.updates.enabled, true, 'updates.enabled');
});

delete require.cache[require.resolve('../../core/config')];
process.env.UPDATE_CHECKS_ENABLED = '1';
const packagedConfigUpdateChecksRequested = require('../../core/config');
test('an explicit update request must respect the build update policy', () => {
  assertEqual(packagedConfigUpdateChecksRequested.updates.enabled, true, 'updates.enabled');
});

delete require.cache[require.resolve('../../core/config')];
process.env.UPDATE_CHECKS_ENABLED = '0';
const packagedConfigUpdateChecksDisabled = require('../../core/config');

test('update checks can be explicitly disabled', () => {
  assertFalse(packagedConfigUpdateChecksDisabled.updates.enabled, 'updates.enabled');
});

// -----------------------------------------------------------------------------
// Cleanup and Summary
// -----------------------------------------------------------------------------

// Clean up env
delete process.env.ELECTRON_PACKAGED;
delete process.env.UPDATE_CHECKS_ENABLED;
delete process.env.FF_ENABLE_EXPERIMENTAL_XPLANE;
delete process.env.SIMCONNECT_PROTOCOL;

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed > 0 ? 1 : 0);

export {};
