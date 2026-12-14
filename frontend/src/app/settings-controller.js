import { emitAppSettings } from './runtime-signals.js';
import { formatReleaseVersion } from './version-labels.js';

export function createAppSettingsController({
  $,
} = {}) {
  let currentAppSettings = null;
  let currentAppStorage = null;

  function apply(settings, meta = {}) {
    currentAppSettings = settings && typeof settings === 'object' ? settings : {};
    if (meta.storage && typeof meta.storage === 'object') {
      currentAppStorage = meta.storage;
    }

    let backendVersion = null;
    if (meta.backendVersion) {
      backendVersion = formatReleaseVersion(meta.backendVersion);
      const verEl = typeof $ === 'function' ? $('app-version') : null;
      if (verEl) verEl.textContent = backendVersion;
    }

    emitAppSettings({
      backendVersion,
      settings: currentAppSettings,
      settingsFile: meta.settingsFile || null,
      storage: currentAppStorage,
    });
  }

  return {
    apply,
    getSettings: () => currentAppSettings,
  };
}
