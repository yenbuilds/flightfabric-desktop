import { defineStore } from 'pinia';
import { getFlightFabricAppSettings } from '../../app/shared-globals.js';

const { APP_SETTINGS_DEFAULTS } = getFlightFabricAppSettings();

export const useSettingsEditorStore = defineStore('settingsEditor', {
  state: () => ({
    aircraftProfile: 'auto',
    simconnectProtocol: APP_SETTINGS_DEFAULTS.simconnectProtocol,
    wsPort: '8099',
    httpPort: '8100',
    remoteAccess: false,
    remoteAircraftControl: APP_SETTINGS_DEFAULTS.remoteAircraftControl,
    updateChecks: APP_SETTINGS_DEFAULTS.updateChecks,
    onlineMapTiles: APP_SETTINGS_DEFAULTS.onlineMapTiles,
    recordingAutoStart: true,
    stabilityCriteria: { ...APP_SETTINGS_DEFAULTS.stabilityCriteria },
  }),

  actions: {
    applySettings(settings) {
      const {
        normalizeAppSettings,
      } = getFlightFabricAppSettings();
      const next = normalizeAppSettings(settings, {
        defaults: APP_SETTINGS_DEFAULTS,
      });

      this.aircraftProfile = next.aircraft.profile;
      this.simconnectProtocol = next.simulator.protocol;
      this.wsPort = String(next.network.wsPort);
      this.httpPort = String(next.network.httpPort);
      this.remoteAccess = next.network.remoteAccess;
      this.remoteAircraftControl = next.network.remoteAircraftControl;
      this.updateChecks = next.network.updateChecks;
      this.onlineMapTiles = next.network.onlineMapTiles;
      this.recordingAutoStart = next.recording.autoStart;
      this.stabilityCriteria = { ...next.debrief.stabilityCriteria };
    },

    sanitizeAircraftProfile() {
      const { sanitizeNonEmptyString } = getFlightFabricAppSettings();
      this.aircraftProfile = sanitizeNonEmptyString(this.aircraftProfile, 'auto');
    },

    serializeSettings() {
      const {
        normalizeAppSettings,
      } = getFlightFabricAppSettings();

      const normalized = normalizeAppSettings({
        aircraft: {
          profile: this.aircraftProfile,
        },
        simulator: {
          protocol: this.simconnectProtocol,
        },
        network: {
          wsPort: this.wsPort,
          httpPort: this.httpPort,
          remoteAccess: this.remoteAccess === true,
          remoteAircraftControl: this.remoteAircraftControl === true,
          updateChecks: this.updateChecks === true,
          onlineMapTiles: this.onlineMapTiles === true,
        },
        recording: {
          autoStart: this.recordingAutoStart === true,
        },
        debrief: {
          stabilityCriteria: this.stabilityCriteria,
        },
      }, {
        defaults: APP_SETTINGS_DEFAULTS,
      });

      return normalized;
    },
  },
});
