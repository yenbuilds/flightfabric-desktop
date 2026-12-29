import { defineStore } from 'pinia';
import { buildLandingPresentation } from '../../../landing/scoring.js';
import { roundedDisplayHeading } from '../../../telemetry/display.js';
import { toFiniteNumber } from '../../../utils/number.js';

const DEFAULT_GRADE_COLOR = '#4a5e74';
const RA_DISPLAY_THRESHOLD = 2500;
const LBS_TO_KG = 0.453592;

function formatNumber(value, fallback = '--') {
  const numericValue = toFiniteNumber(value);
  return Number.isFinite(numericValue) ? Math.round(numericValue).toLocaleString() : fallback;
}

function formatSignedNumber(value, fallback = '--') {
  const numericValue = toFiniteNumber(value);
  if (!Number.isFinite(numericValue)) return fallback;
  const rounded = Math.round(numericValue);
  return rounded > 0 ? `+${rounded}` : String(rounded);
}

function descentTone(value) {
  const numericValue = Number(value);
  if (!Number.isFinite(numericValue)) return null;
  if (numericValue < -1000) return 'danger';
  if (numericValue < -500) return 'warning';
  return null;
}

function formatFuelValue(totalGal, totalWeightLbs, unit) {
  const numericGallons = typeof totalGal === 'number' && Number.isFinite(totalGal) ? totalGal : null;
  const numericWeightLbs = typeof totalWeightLbs === 'number' && Number.isFinite(totalWeightLbs)
    ? totalWeightLbs
    : null;
  if (unit === 'lbs') {
    return numericWeightLbs != null ? Math.round(numericWeightLbs).toLocaleString() : '----';
  }
  if (unit === 'kg') {
    return numericWeightLbs != null
      ? Math.round(numericWeightLbs * LBS_TO_KG).toLocaleString()
      : '----';
  }
  return numericGallons != null ? Math.round(numericGallons).toLocaleString() : '----';
}

function getDefaultTelemetry() {
  return {
    ias: '---',
    gs: '---',
    vs: '----',
    alt: '-----',
    ra: '----',
    raVisible: true,
    hdg: '---',
    xwind: '--',
    xwindArrow: '\u2190',
    xwindArrowOpacity: '0.5',
    fuel: '----',
    fuelUnit: 'gal',
    fuelTotalWeightLbs: null,
    gearState: '--',
    gearReceivedAt: null,
    flapsDetent: null,
    spoilersReceivedAt: null,
    gear: {
      nose: null,
      left: null,
      right: null,
      parkingBrake: null,
    },
    flaps: '--',
    flapsUnit: '',
    spoilers: '--',
    engines: {
      count: 2,
      values: ['--', '--', '--', '--'],
    },
    oat: '--',
    lights: {
      available: false,
      nav: null,
      beacon: null,
      strobe: null,
      landing: null,
      taxi: null,
    },
    quickGlance: {
      ias: '---',
      vs: '----',
      ra: '---',
    },
    tones: {
      vs: null,
      ra: null,
      xwind: null,
      fuel: null,
    },
  };
}

function getDefaultWarnings() {
  return {
    speed: {
      active: false,
      label: '',
    },
    fuelExhausted: {
      visible: false,
    },
  };
}

function gearDotState(value) {
  if (value >= 1) return 'down';
  if (value > 0) return 'transit';
  return '';
}

function normalizeGearState(value) {
  const state = String(value || '').trim().toUpperCase();
  if (state === 'UNKNOWN') return '--';
  if (state === 'DOWN' || state === 'UP' || state === 'TRANSIT') return state;
  if (state === 'TRANS') return 'TRANSIT';
  return null;
}

function resolveGearState(data) {
  const backendState = normalizeGearState(data?.gearState);
  if (backendState) return backendState;
  if (data?.locked === true) return 'DOWN';

  const left = toFiniteNumber(data?.left);
  const right = toFiniteNumber(data?.right);
  const nose = Number(data?.nose);
  if (left == null || right == null) return '--';
  const hasNose = data?.nose == null || Number.isFinite(nose);
  const noseDown = data?.nose == null || nose >= 0.99;
  const noseUp = data?.nose == null || nose <= 0.05;
  const allDown = hasNose && left >= 0.99 && right >= 0.99 && noseDown;
  const allUp = hasNose && left <= 0.05 && right <= 0.05 && noseUp;
  return allDown ? 'DOWN' : allUp ? 'UP' : 'TRANSIT';
}

function resolveGearDotValue(data, position, state) {
  if (data?.[position] === null) return null;
  if (state === 'DOWN') return 1;
  if (state === 'UP') return 0;
  return toFiniteNumber(data?.[position]);
}

const FLIGHT_STATES = Object.freeze({
  connecting: {
    title: 'Connecting to your flight',
    copy: 'Keep FlightFabric open on your simulator PC. Live readings will appear here when the connection is ready.',
    hidden: false,
    muted: true,
  },
  waiting: {
    title: 'Ready when you are',
    copy: 'Start or resume a flight in your simulator to see live readings here.',
    hidden: false,
    muted: true,
  },
  disconnected: {
    title: 'Waiting for a connection',
    copy: 'Check that FlightFabric is running on your simulator PC. We will reconnect automatically.',
    hidden: false,
    muted: true,
  },
  error: {
    title: 'Connection failed',
    copy: 'Check that FlightFabric and your simulator are running on the simulator PC. We will keep trying to reconnect.',
    hidden: false,
    muted: true,
  },
  inMenu: {
    title: 'Simulator is in menus',
    copy: 'Live flight data is paused until the simulator returns to an active flight session.',
    hidden: true,
    muted: true,
  },
  live: {
    title: '',
    copy: '',
    hidden: true,
    muted: false,
  },
});

function resolveFlightState(mode, overrides = {}) {
  return {
    ...(FLIGHT_STATES[mode] || FLIGHT_STATES.waiting),
    ...overrides,
  };
}

function getDefaultLandingPreview() {
  return {
    available: false,
    status: 'Waiting for touchdown in this session.',
    grade: '--',
    vs: '--',
    runway: '--',
    stability: '--',
    stabilityScore: '',
    stabilityTone: 'text-gray-400',
    bounce: '--',
    bounceDetail: '',
    bounceTone: 'text-gray-400',
    tdz: '--',
    tdzDetail: '',
    tdzTone: 'text-gray-400',
    color: DEFAULT_GRADE_COLOR,
  };
}

export const useFlightStore = defineStore('flight', {
  state: () => {
    const initialFlightState = resolveFlightState('connecting');
    return {
      mode: 'connecting',
      title: initialFlightState.title,
      copy: initialFlightState.copy,
      panelHidden: initialFlightState.hidden === true,
      muted: initialFlightState.muted !== false,
      lastLanding: getDefaultLandingPreview(),
      telemetry: getDefaultTelemetry(),
      warnings: getDefaultWarnings(),
    };
  },

  getters: {
    flightStateVisible: (state) => state.panelHidden !== true,
    valueToneClass: (state) => (key) => {
      const tone = state.telemetry.tones[key];
      return tone ? `text-${tone}` : '';
    },
    xwindArrowStyle: (state) => ({
      minWidth: '24px',
      textAlign: 'center',
      opacity: state.telemetry.xwindArrowOpacity,
    }),
    engineCards: (state) => state.telemetry.engines.values.map((value, index) => ({
      number: index + 1,
      value,
      visible: index < state.telemetry.engines.count,
    })),
    gearDotClass: (state) => (position) => {
      const dotState = gearDotState(state.telemetry.gear[position]);
      return dotState ? `gear-dot lg:w-4 lg:h-4 ${dotState}` : 'gear-dot lg:w-4 lg:h-4';
    },
    quickGlanceGearDotClass: (state) => (position) => {
      const dotState = gearDotState(state.telemetry.gear[position]);
      return dotState ? `qg-gear-dot ${dotState}` : 'qg-gear-dot';
    },
    parkingBrakeClass: (state) => `brake-indicator ${state.telemetry.gear.parkingBrake === true ? 'set' : 'off'} lg:text-sm lg:px-3 lg:py-1`,
    lightClass: (state) => (name) => `light-indicator${state.telemetry.lights[name] ? ' on' : ''}`,
    speedWarningVisible: (state) => state.warnings.speed.active === true,
    speedWarningLabel: (state) => state.warnings.speed.label || '',
    fuelExhaustedWarningVisible: (state) => state.warnings.fuelExhausted.visible === true,
  },

  actions: {
    setFlightState(mode, overrides = {}) {
      const next = resolveFlightState(mode, overrides);
      this.mode = mode || 'waiting';
      this.title = next.title || '';
      this.copy = next.copy || '';
      this.panelHidden = next.hidden === true;
      this.muted = next.muted !== false;
      return next;
    },

    resetLiveTelemetry() {
      const fuelUnit = this.telemetry.fuelUnit || 'gal';
      this.telemetry = getDefaultTelemetry();
      this.warnings = getDefaultWarnings();
      this.telemetry.fuelUnit = fuelUnit;
      this.telemetry.raVisible = false;
      this.telemetry.xwindArrow = '\u2014';
      this.telemetry.xwindArrowOpacity = '0.3';
    },

    updateSpeedDisplay({ ias = null, gs = null } = {}) {
      if (ias != null) {
        const roundedIas = Math.round(Number(ias));
        if (Number.isFinite(roundedIas)) {
          this.telemetry.ias = String(roundedIas);
          this.telemetry.quickGlance.ias = String(roundedIas);
        }
      }

      if (gs != null) {
        this.telemetry.gs = formatNumber(gs, '---');
      }
    },

    updateVerticalSpeedDisplay(vsRaw) {
      this.telemetry.vs = formatSignedNumber(vsRaw, '----');
      this.telemetry.quickGlance.vs = this.telemetry.vs;
      this.telemetry.tones.vs = descentTone(vsRaw);
    },

    updateAltitudeDisplay({ msl, ra = null } = {}) {
      if (msl !== undefined) {
        this.telemetry.alt = formatNumber(msl, '-----');
      }

      const numericRa = Number(ra);
      if (ra != null && Number.isFinite(numericRa) && numericRa < RA_DISPLAY_THRESHOLD) {
        this.telemetry.ra = formatNumber(numericRa, '----');
        this.telemetry.quickGlance.ra = String(Math.round(numericRa));
        this.telemetry.tones.ra = numericRa < 200 ? 'warning' : null;
        this.telemetry.raVisible = true;
        return;
      }

      this.telemetry.quickGlance.ra = '---';
      this.telemetry.raVisible = false;
    },

    updateHeadingDisplay(message = {}) {
      const heading = roundedDisplayHeading(message);
      this.telemetry.hdg = heading == null ? '---' : String(heading).padStart(3, '0');
    },

    updateCrosswindDisplay(value) {
      const numericValue = typeof value === 'number' && Number.isFinite(value) ? value : null;
      if (numericValue == null) {
        this.telemetry.xwind = '--';
        this.telemetry.tones.xwind = null;
        this.telemetry.xwindArrow = '\u2014';
        this.telemetry.xwindArrowOpacity = '0.3';
        return;
      }
      const rounded = Math.abs(Math.round(numericValue));
      this.telemetry.xwind = Number.isFinite(rounded) ? String(rounded) : '--';
      this.telemetry.tones.xwind = Number.isFinite(rounded)
        ? (rounded > 15 ? 'danger' : rounded > 10 ? 'warning' : null)
        : null;

      if (!Number.isFinite(numericValue) || numericValue === 0) {
        this.telemetry.xwindArrow = '\u2014';
        this.telemetry.xwindArrowOpacity = '0.3';
        return;
      }

      this.telemetry.xwindArrow = numericValue > 0 ? '\u2190' : '\u2192';
      this.telemetry.xwindArrowOpacity = '0.8';
    },

    updateFuelDisplay({ displayValue = null, unit = 'gal', totalGal = null, totalWeightLbs = null } = {}) {
      this.telemetry.fuel = displayValue != null ? String(displayValue) : '----';
      this.telemetry.fuelUnit = unit || 'gal';
      this.telemetry.fuelTotalWeightLbs = typeof totalWeightLbs === 'number' && Number.isFinite(totalWeightLbs)
        ? totalWeightLbs
        : null;
      const numericFuel = typeof totalGal === 'number' && Number.isFinite(totalGal) ? totalGal : null;
      if (numericFuel == null) {
        this.telemetry.tones.fuel = null;
      } else if (numericFuel < 100) {
        this.telemetry.tones.fuel = 'danger';
      } else if (numericFuel < 500) {
        this.telemetry.tones.fuel = 'warning';
      } else {
        this.telemetry.tones.fuel = null;
      }
    },

    ingestMessage(message) {
      if (!message || typeof message !== 'object') return;

      switch (message.type) {
        case 'ias':
          this.updateSpeedDisplay({ ias: message.value });
          break;
        case 'gs':
          this.updateSpeedDisplay({ gs: message.value });
          break;
        case 'vs':
          this.updateVerticalSpeedDisplay(message.value);
          break;
        case 'altitude':
          this.updateAltitudeDisplay(message);
          break;
        case 'heading':
          this.updateHeadingDisplay(message);
          break;
        case 'xwind':
          this.updateCrosswindDisplay(message.value);
          break;
        case 'fuel': {
          const unit = this.telemetry.fuelUnit || 'gal';
          this.updateFuelDisplay({
            displayValue: message.displayValue ?? formatFuelValue(message.totalGal, message.totalWeightLbs, unit),
            unit: message.unit || unit,
            totalGal: message.totalGal,
            totalWeightLbs: message.totalWeightLbs,
          });
          break;
        }
        case 'gear':
          this.updateGear(message.data);
          break;
        case 'lights':
          this.updateLights(message.data);
          break;
        case 'flaps':
          this.updateFlaps(message);
          break;
        case 'spoilers':
          this.updateSpoilers(message.value);
          break;
        case 'engines':
          this.updateEngineDisplay(message.data);
          break;
        case 'environment':
          this.updateEnvironment(message);
          break;
        case 'overspeed':
        case 'stall':
          this.updateSpeedWarning(message);
          break;
        case 'fuelExhausted':
          this.showFuelExhaustedWarning(message);
          break;
        case 'aircraftChanged':
          this.resetLiveTelemetry();
          break;
      }
    },

    updateGear(data) {
      this.telemetry.gearReceivedAt = data && data.available !== false ? Date.now() : null;
      if (!data) return;
      const state = resolveGearState(data);
      this.telemetry.gearState = state;
      this.telemetry.gear = {
        nose: resolveGearDotValue(data, 'nose', state),
        left: resolveGearDotValue(data, 'left', state),
        right: resolveGearDotValue(data, 'right', state),
        locked: typeof data.locked === 'boolean' ? data.locked : null,
        parkingBrake: typeof data.parkingBrake === 'boolean' ? data.parkingBrake : null,
      };
    },

    updateLights(data) {
      if (!data) return;
      this.telemetry.lights = {
        available: data.available !== false,
        ...Object.fromEntries(['nav', 'beacon', 'strobe', 'landing', 'taxi'].map(light => [light,
          data.available !== false && typeof data[light] === 'boolean' ? data[light] : null,
        ])),
      };
    },

    updateFlaps(message = {}) {
      const flapsValue = message.value;
      const notch = flapsValue?.notch;
      const percent = Number.isFinite(flapsValue?.percent) ? flapsValue.percent
        : Number.isFinite(flapsValue?.fraction) ? flapsValue.fraction * 100 : null;
      const validNotch = Number.isFinite(notch) && notch >= 0;
      const validPercent = percent != null && percent >= 0 && percent <= 100;
      // Only the mapped handle index supplies a profile detent. UP can be
      // both notch 0 and 0 percent. An angle or percentage alone is ambiguous.
      this.telemetry.flapsDetent = validNotch && flapsValue.source === 'profile' && flapsValue.available !== false
        && typeof flapsValue.label === 'string' && flapsValue.label.trim()
        ? { value: flapsValue.label.trim().toLowerCase(), receivedAt: Date.now() } : null;
      if (validNotch && notch !== percent) {
        const label = flapsValue.label || flapsValue.notch;
        this.telemetry.flaps = label === 0 || label === '0' ? 'UP' : String(label);
        this.telemetry.flapsUnit = '';
        return;
      }

      if (!validPercent) {
        this.telemetry.flaps = '--';
        this.telemetry.flapsUnit = '';
        return;
      }
      this.telemetry.flaps = percent < 1 ? 'UP' : String(Math.round(percent));
      this.telemetry.flapsUnit = percent >= 1 ? '%' : '';
    },

    updateSpoilers(value) {
      this.telemetry.spoilersReceivedAt = value && value.available !== false ? Date.now() : null;
      this.telemetry.spoilers = value?.state != null ? String(value.state) : 'N/A';
    },

    updateEngineDisplay(data) {
      if (!data) return;
      const count = Number(data.count ?? 2);
      this.telemetry.engines.count = Number.isFinite(count) ? Math.max(0, Math.min(4, count)) : 2;
      this.telemetry.engines.values = [1, 2, 3, 4].map((engineNumber) => {
        const value = data[`eng${engineNumber}Text`] || data[`eng${engineNumber}`];
        return value != null ? String(value) : '--';
      });
    },

    updateEnvironment(message = {}) {
      this.telemetry.oat = message.oatC != null ? String(message.oatC) : '--';
    },

    updateSpeedWarning({ type = '', active = false, overspeedType = '' } = {}) {
      if (active !== true) {
        this.warnings.speed = getDefaultWarnings().speed;
        return;
      }

      const label = type === 'overspeed'
        ? (overspeedType === 'vfe' ? 'FLAP OVERSPEED' : 'OVERSPEED')
        : 'STALL';

      this.warnings.speed = {
        active: true,
        label,
      };
    },

    showFuelExhaustedWarning(message = {}) {
      if (message.exhausted !== true) return;
      this.warnings.fuelExhausted.visible = true;
    },

    hideFuelExhaustedWarning() {
      this.warnings.fuelExhausted.visible = false;
    },

    resetLandingPreview() {
      this.lastLanding = getDefaultLandingPreview();
    },

    updateLandingPreview(rawLanding) {
      if (!rawLanding) return null;
      const observedVs = rawLanding.vs !== null
        && rawLanding.vs !== undefined
        && rawLanding.vs !== ''
        && Number.isFinite(Number(rawLanding.vs))
        ? Number(rawLanding.vs)
        : null;
      const hasKnownNonDescendingRate = observedVs !== null && observedVs >= 0;
      const vs = observedVs !== null && observedVs < 0 ? observedVs : NaN;
      const presentation = buildLandingPresentation(hasKnownNonDescendingRate
        ? { ...rawLanding, grade: null, color: null }
        : rawLanding);
      const baseStatus = rawLanding.final
        ? 'Latest touchdown report is ready.'
        : 'Preview from selected Logbook timeline event.';
      const stabilityText = presentation.approachText
        || (presentation.stabilityScore != null ? 'NO VERDICT' : '--');
      const touchdownDistance = rawLanding.touchdownDistance;
      const touchdownDistanceFt = Number(touchdownDistance?.distanceFt);
      const hasTouchdownDistance = touchdownDistance?.distanceFt != null
        && Number.isFinite(touchdownDistanceFt);

      this.lastLanding = {
        available: true,
        status: baseStatus,
        grade: presentation.touchdownGrade,
        vs: Number.isFinite(vs) ? `${Math.round(vs)} fpm` : '--',
        runway: rawLanding.icao && rawLanding.runway
          ? `${rawLanding.icao} ${rawLanding.runway}`
          : (rawLanding.icao || '--'),
        stability: stabilityText,
        stabilityScore: presentation.approachFindingsText || presentation.approachScoreText || '',
        stabilityTone: presentation.stabilityVerdict === 'unstable'
          ? 'text-red-400'
          : presentation.stabilityVerdict === 'marginal'
            ? 'text-amber-400'
            : presentation.stabilityVerdict === 'stable'
              ? 'text-green-400'
              : 'text-gray-400',
        bounce: presentation.bounceText || '--',
        bounceDetail: presentation.bounceKnown
          ? (presentation.verdict.bounce.bounceGrade || '')
          : '',
        bounceTone: !presentation.bounceKnown
          ? 'text-gray-400'
          : presentation.bounceCount === 0
            ? 'text-green-400'
            : presentation.verdict.bounce.severity >= 3
              ? 'text-red-400'
              : 'text-amber-400',
        tdz: hasTouchdownDistance
          ? `${Math.round(touchdownDistanceFt)} ft`
          : (touchdownDistance?.grade || '--'),
        tdzDetail: [
          hasTouchdownDistance ? touchdownDistance?.grade : null,
          presentation.verdict.flags.runwayExcursion ? 'Runway excursion' : null,
        ].filter(Boolean).join(' · '),
        tdzTone: presentation.verdict.touchdown.textClass || 'text-gray-400',
        color: presentation.touchdownColor || DEFAULT_GRADE_COLOR,
      };
    },
  },
});
