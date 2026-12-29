const fs = require('fs');
const path = require('path');

function firstExistingPath(candidates) {
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

function loadBackendRuntimeModule(relativePath) {
  const devPath = firstExistingPath([
    path.resolve(__dirname, '..', 'dist', 'backend', relativePath),
  ]);
  const packagedPath = process.resourcesPath
    ? path.join(process.resourcesPath, 'backend', relativePath)
    : null;
  const candidates = [devPath, packagedPath].filter(Boolean);

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return require(candidate);
    }
  }

  throw new Error(`Unable to locate backend runtime module ${relativePath}. Run \`npm run build:backend:runtime\` first.`);
}

const {
  ensureDirExists,
  getAppDataRoot,
  resolveSettingsFilePath,
} = loadBackendRuntimeModule(path.join('utils', 'storage-paths.js'));
const {
  safeReplaceTextFileSync,
} = loadBackendRuntimeModule(path.join('utils', 'safe-fs.js'));
const {
  aircraftProfileSettingKey,
  migrateLegacyXplaneProfile,
  parseProfileLocator,
} = loadBackendRuntimeModule(path.join('aircraft', 'profiles', 'aircraft-profile-identity.js'));

const {
  APP_SETTINGS_DEFAULTS,
  assertDistinctNetworkPorts,
  sanitizeSimulatorProtocol,
} = loadBackendRuntimeModule(path.join('..', 'shared', 'app-settings-shared.js'));

const APP_DATA_DIR = getAppDataRoot();
const USER_SETTINGS_FILE = resolveSettingsFilePath();

const LAUNCHER_SETTINGS_DEFAULTS = Object.freeze({
  aircraft: 'auto',
  simconnect: APP_SETTINGS_DEFAULTS.simconnectProtocol,
  wsPort: 8099,
  httpPort: 8100,
  remoteAccess: false,
});

function sanitizeAircraftProfile(value) {
  const normalized = typeof value === 'string' && value.trim()
    ? value.trim()
    : LAUNCHER_SETTINGS_DEFAULTS.aircraft;
  return parseProfileLocator(normalized)?.namespace === 'local'
    ? LAUNCHER_SETTINGS_DEFAULTS.aircraft
    : normalized;
}

function mapUserSettingsToLauncherSettings(userSettings) {
  const network = userSettings?.network || {};
  const aircraft = userSettings?.aircraft || {};
  const protocol = sanitizeSimulatorProtocol(userSettings?.simulator?.protocol);

  return {
    aircraft: sanitizeAircraftProfile(aircraft[aircraftProfileSettingKey(protocol)]),
    simconnect: protocol,
    wsPort: Number.isFinite(Number(network.wsPort))
      ? Number(network.wsPort)
      : LAUNCHER_SETTINGS_DEFAULTS.wsPort,
    httpPort: Number.isFinite(Number(network.httpPort))
      ? Number(network.httpPort)
      : LAUNCHER_SETTINGS_DEFAULTS.httpPort,
    remoteAccess: typeof network.remoteAccess === 'boolean'
      ? network.remoteAccess
      : LAUNCHER_SETTINGS_DEFAULTS.remoteAccess,
  };
}

function applyLauncherSettingsToUserSettings(userSettings, launcherSettings) {
  const next = { ...(userSettings || {}) };
  const isLegacySettings = Object.hasOwn(next, '_version') && Number(next._version) < 4;

  // The backend telemetry cadence is fixed at 100 ms. Remove the retired key
  // whenever the legacy launcher writes settings so stale files are not
  // misleading and cannot appear to configure runtime behavior.
  if (next.performance && typeof next.performance === 'object' && !Array.isArray(next.performance)) {
    next.performance = { ...next.performance };
    delete next.performance.pollRateMs;
    if (Object.keys(next.performance).length === 0) delete next.performance;
  }

  // Backend diagnostics are not a launcher/user setting. Remove the retired
  // value whenever the launcher writes the shared settings file.
  if (next.advanced && typeof next.advanced === 'object' && !Array.isArray(next.advanced)) {
    next.advanced = { ...next.advanced };
    delete next.advanced.debugMode;
    if (Object.keys(next.advanced).length === 0) delete next.advanced;
  }

  next.aircraft = { ...next.aircraft };
  next.simulator = next.simulator || {};
  next.network = next.network || {};

  const profileKey = aircraftProfileSettingKey(launcherSettings.simconnect, launcherSettings.aircraft);
  next.aircraft[profileKey] = launcherSettings.aircraft;
  next.simulator.protocol = launcherSettings.simconnect;
  next.network.wsPort = launcherSettings.wsPort;
  next.network.httpPort = launcherSettings.httpPort;
  next.network.remoteAccess = launcherSettings.remoteAccess;
  if (isLegacySettings && !Object.hasOwn(next.network, 'remoteAircraftControl')) {
    // Settings saved before v4 intentionally left aircraft commands off when
    // LAN access was enabled. Do not reinterpret that preference merely
    // because the launcher updates another network field.
    next.network.remoteAircraftControl = false;
  }

  next._version = 4;
  next._description = 'FlightFabric user settings. Edit values below and restart the app.';
  next._lastUpdated = new Date().toISOString();

  return next;
}

function sanitizeLauncherSettings(payload) {
  const input = payload || {};
  const rawWsPort = Number(input.wsPort);
  const rawHttpPort = Number(input.httpPort);
  return {
    aircraft: sanitizeAircraftProfile(input.aircraft),
    simconnect: sanitizeSimulatorProtocol(input.simconnect),
    // Clamp ports to unprivileged range
    wsPort: Number.isFinite(rawWsPort) && rawWsPort >= 1024 && rawWsPort <= 65535 ? Math.round(rawWsPort) : LAUNCHER_SETTINGS_DEFAULTS.wsPort,
    httpPort: Number.isFinite(rawHttpPort) && rawHttpPort >= 1024 && rawHttpPort <= 65535 ? Math.round(rawHttpPort) : LAUNCHER_SETTINGS_DEFAULTS.httpPort,
    remoteAccess: input.remoteAccess === true,
  };
}

function createSettingsStore({ settingsFile = USER_SETTINGS_FILE, logger = () => {} } = {}) {
  const appDataDir = path.dirname(settingsFile);

  function ensureAppDataDir() {
    ensureDirExists(APP_DATA_DIR);
    ensureDirExists(appDataDir);
  }

  function readUserSettingsFile() {
    let settings;
    try {
      if (!fs.existsSync(settingsFile)) return {};
      const raw = fs.readFileSync(settingsFile, 'utf8');
      settings = JSON.parse(raw);
    } catch (err) {
      logger('[settings] Failed to read settings file:', err.message);
      return {};
    }
    migrateLegacyXplaneProfile(settings?.aircraft);
    return settings;
  }

  function writeUserSettingsFile(settingsObject) {
    ensureAppDataDir();
    safeReplaceTextFileSync({
      allowedExtensions: ['.json'],
      data: JSON.stringify(settingsObject, null, 2),
      operation: 'saveElectronSettings',
      rootDir: appDataDir,
      targetPath: settingsFile,
    });
  }

  function getSettings() {
    return mapUserSettingsToLauncherSettings(readUserSettingsFile());
  }

  function saveSettings(payload) {
    try {
      const sanitized = sanitizeLauncherSettings(payload);
      assertDistinctNetworkPorts(sanitized);
      const current = readUserSettingsFile();
      const updated = applyLauncherSettingsToUserSettings(current, sanitized);
      writeUserSettingsFile(updated);
      return { success: true, settings: mapUserSettingsToLauncherSettings(updated) };
    } catch (err) {
      return { success: false, message: err.message };
    }
  }

  function resetSettings() {
    try {
      const current = readUserSettingsFile();
      const updated = applyLauncherSettingsToUserSettings(current, LAUNCHER_SETTINGS_DEFAULTS);
      updated.aircraft.profile = 'auto';
      updated.aircraft.xplaneProfile = 'auto';
      writeUserSettingsFile(updated);
      return { success: true, settings: mapUserSettingsToLauncherSettings(updated) };
    } catch (err) {
      return { success: false, message: err.message };
    }
  }

  function refreshRuntimeNetworkFromSettings(runtimeState, env = process.env) {
    const settings = getSettings();
    const next = { ...runtimeState };
    if (env.SIMBRIDGE_WS_PORT === undefined || String(env.SIMBRIDGE_WS_PORT).trim() === '') {
      next.backendWsPort = settings.wsPort;
    }
    if (env.HTTP_PORT === undefined || String(env.HTTP_PORT).trim() === '') {
      next.backendHttpPort = settings.httpPort;
    }
    return next;
  }

  return {
    getSettings,
    saveSettings,
    resetSettings,
    refreshRuntimeNetworkFromSettings,
    settingsFile,
  };
}

// Placement belongs to the Electron profile, not the backend settings document.
// Reuse the same contained, atomic write policy without rewriting user settings.
function createDesktopWindowStateStore({ stateFile, logger = () => {} }) {
  return {
    read() {
      try {
        const stat = fs.lstatSync(stateFile);
        if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 16 * 1024) return null;
        return JSON.parse(fs.readFileSync(stateFile, 'utf8'));
      } catch (error) {
        if (error.code !== 'ENOENT') logger('[window-state] Could not read placement:', error.message);
        return null;
      }
    },
    save(state) {
      try {
        safeReplaceTextFileSync({
          allowedExtensions: ['.json'],
          allowedBasenames: [path.basename(stateFile)],
          data: JSON.stringify(state),
          operation: 'saveDesktopWindowState',
          rootDir: path.dirname(stateFile),
          targetPath: stateFile,
        });
        return true;
      } catch (error) {
        logger('[window-state] Could not save placement:', error.message);
        return false;
      }
    },
  };
}

module.exports = {
  createSettingsStore,
  createDesktopWindowStateStore,
};
