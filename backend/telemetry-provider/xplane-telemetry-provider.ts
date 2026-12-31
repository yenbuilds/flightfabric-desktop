const http = require('http') as typeof import('http');
const { deriveMagneticHeadingFromTrue, deriveTrueHeadingFromMagnetic, finiteNumberOrNull, isValidAttitudeDegrees, normalizeHeadingDegrees } =
  require('../utils/aviation-frames') as typeof import('../utils/aviation-frames');
const https = require('https') as typeof import('https');
const { isIPv6 } = require('node:net') as typeof import('node:net');
const { setTimeout: wait } = require('node:timers/promises') as typeof import('node:timers/promises');
const WebSocket = require('ws') as new (url: string) => WsInstance;

const config = require('../core/config') as ConfigModule;
const eventBus = require('../core/event-bus') as EventBusModule;
type XPlaneVariant = { icao: string[]; acfPathPattern: string };
const profileLoader = require('../aircraft/profiles/aircraft-profile-loader') as {
  xplaneVariantIcaos: (variants: XPlaneVariant[], acfPath: string) => readonly string[];
  getActiveProfile: () => {
    simulator?: string;
    aircraft?: { engines?: { count?: number }; flaps?: { notches?: { handleRatio?: number }[] } };
    integration?: {
      matching?: { xplane?: { acfPaths?: string[]; variants?: XPlaneVariant[] } };
      controls?: { backend?: string; xplaneIdentity?: { icao: string; acfPathPattern: string } };
      telemetry?: { parkingBrakeSource?: 'valve' };
    };
  } | null;
  getActiveProfileId: () => string | null;
  getActiveProfileRevision: () => number;
  getAircraftSpecificConfig?: () => AircraftSpecificConfig | null;
};
const {
  defaultAircraftIntegrationRegistry,
  normalizeAircraftIntegrationActionInput,
} = require('../aircraft/integration-engine') as {
  defaultAircraftIntegrationRegistry: AnyRecord;
  normalizeAircraftIntegrationActionInput: (
    action: AnyRecord | null | undefined,
    value: unknown,
  ) => Readonly<{ ok: true; value?: number } | { ok: false; error: string }>;
};
const { decodeAircraftSpecificValue } = require('../aircraft/state/aircraft-specific-state.js') as {
  decodeAircraftSpecificValue: (rawValue: unknown, decoder: AnyRecord | null | undefined) => string | number | boolean | undefined;
};
const { decodeSurfaceType } = require('../telemetry-provider/simulator-state') as HelpersModule;
import { executeXplaneIntegrationRoute, XPlaneDatarefWatch, XPlaneRouteUnavailable } from './xplane-integration';
import type { XPlaneFieldSample, XPlaneWatchedDataref } from './xplane-integration';
import { prepareXplaneAirportGeometry } from '../landing/airport-geometry-service';
import { inferSurfaceCondition } from '../utils/weather-telemetry';

type ConfigModule = {
  xplane: {
    host: string;
    port: number;
  };
};

type HelpersModule = {
  decodeSurfaceType: (surfaceType: number, wow: boolean, fallback: unknown) => unknown;
};

type EventBusModule = {
  emit: (eventName: string, payload: unknown) => void;
};

type AnyRecord = Record<string, any>;

type AircraftSpecificField = { id: string; source?: AnyRecord; decode?: AnyRecord };
type AircraftSpecificConfig = {
  profileKey?: string;
  profileRevision?: number;
  integrationId?: string | null;
  fields?: AircraftSpecificField[];
  confirmationFields?: AircraftSpecificField[];
};

type BroadcastFn = ((payload: Record<string, unknown>) => void) | null;

type WsInstance = {
  on: (eventName: string, handler: (...args: any[]) => void) => void;
  send: (payload: string) => void;
  close: () => void;
  removeAllListeners: () => void;
};

type DatarefSpec = {
  key: string;
  path: string;
  fallbackPaths?: string[];
  index?: number[];
  required?: boolean;
  stringData?: boolean;
};

type ResolvedDatarefSpec = DatarefSpec & {
  id: number;
};

type CapabilitiesInfo = {
  apiVersions: unknown[];
  xplaneVersion: string | null;
};

type XPlaneAircraftIdentity = {
  acfPath: string | null;
  acfFileName: string | null;
  id: string | null;
  displayName: string | null;
  icao: string | null;
};

const FT_TO_M = 0.3048;
const M_TO_FT = 3.28084;
const MPS_TO_KTS = 1.94384;
const FPM_TO_MPS = 0.00508;
const MPS_TO_FPM = 1 / FPM_TO_MPS;
const KG_TO_LBS = 2.2046226218;
const DEG_TO_RAD = Math.PI / 180;
const RECONNECT_DELAY_MS = 2000;
const WATCH_RETRY_MAX_MS = 60_000;
// The newest Web API version this provider was written and tested against.
const LATEST_SUPPORTED_API_VERSION = 3;
const HTTP_TIMEOUT_MS = 5000;
const HTTP_RESPONSE_MAX_BYTES = 1024 * 1024;
const XPLANE_SPOILER_STOWED_DEADBAND_RATIO = 0.05;

const DATAREF_SPECS = Object.freeze([
  { key: 'iasKts', path: 'sim/cockpit2/gauges/indicators/airspeed_kts_pilot' },
  // Use physical vertical velocity for landing-rate fidelity. The cockpit VVI
  // is an indicated value and can lag the actual aircraft motion in the flare.
  { key: 'verticalVelocityMs', path: 'sim/flightmodel/position/local_vy' },
  { key: 'indicatedVsFpm', path: 'sim/flightmodel/position/vh_ind_fpm', required: false },
  { key: 'raFt', path: 'sim/cockpit2/gauges/indicators/radio_altimeter_height_ft_pilot' },
  { key: 'wow', path: 'sim/flightmodel/failures/onground_any' },
  { key: 'gsMs', path: 'sim/flightmodel/position/groundspeed' },
  { key: 'latDeg', path: 'sim/flightmodel/position/latitude' },
  { key: 'lonDeg', path: 'sim/flightmodel/position/longitude' },
  { key: 'flapsHandleRatio', path: 'sim/cockpit2/controls/flap_handle_request_ratio' },
  { key: 'flapsAngleDeg', path: 'sim/flightmodel2/wing/flap1_deg', index: [0, 1, 2, 3], required: false },
  { key: 'gearHandleDown', path: 'sim/cockpit2/controls/gear_handle_down', required: false },
  { key: 'gearTypes', path: 'sim/aircraft/parts/acf_gear_type', required: false },
  { key: 'gearAttachX', path: 'sim/aircraft/parts/acf_gear_xnodef', required: false },
  { key: 'gearAttachZ', path: 'sim/aircraft/parts/acf_gear_znodef', required: false },
  { key: 'gearDeploy', path: 'sim/flightmodel2/gear/deploy_ratio' },
  { key: 'parkingBrakeRatio', path: 'sim/flightmodel/controls/parkbrake', required: false },
  { key: 'parkingBrakeValve', path: 'sim/cockpit2/controls/park_brake_valve', required: false },
  { key: 'spoilersRatio', path: 'sim/cockpit2/controls/speedbrake_ratio' },
  { key: 'lightNav', path: 'sim/cockpit/electrical/nav_lights_on', required: false },
  { key: 'lightBeacon', path: 'sim/cockpit/electrical/beacon_lights_on', required: false },
  { key: 'lightLanding', path: 'sim/cockpit/electrical/landing_lights_on', required: false },
  { key: 'lightTaxi', path: 'sim/cockpit/electrical/taxi_light_on', required: false },
  { key: 'lightStrobe', path: 'sim/cockpit/electrical/strobe_lights_on', required: false },
  { key: 'aircraftAcfRelativePath', path: 'sim/aircraft/view/acf_relative_path', required: false, stringData: true },
  // Plane Maker's short UI name; the description is free text, often a sentence.
  { key: 'aircraftUiName', path: 'sim/aircraft/view/acf_ui_name', required: false, stringData: true },
  { key: 'aircraftDescription', path: 'sim/aircraft/view/acf_descrip', required: false, stringData: true },
  { key: 'aircraftIcao', path: 'sim/aircraft/view/acf_ICAO', required: false, stringData: true },
  { key: 'pitchDeg', path: 'sim/flightmodel/position/true_theta' },
  { key: 'bankDeg', path: 'sim/flightmodel/position/true_phi' },
  { key: 'headingTrueDeg', path: 'sim/flightmodel/position/true_psi' },
  { key: 'headingMagDeg', path: 'sim/flightmodel/position/mag_psi' },
  { key: 'magvarDeg', path: 'sim/flightmodel/position/magnetic_variation' },
  { key: 'engineCount', path: 'sim/aircraft/engine/acf_num_engines', required: false },
  { key: 'engineN1', path: 'sim/flightmodel2/engines/N1_percent', index: [0, 1, 2, 3] },
  { key: 'engineRunning', path: 'sim/flightmodel/engine/ENGN_running', required: false },
  { key: 'oatC', path: 'sim/cockpit2/temperature/outside_air_temp_degc' },
  { key: 'runwayFriction', path: 'sim/weather/region/runway_friction', required: false },
  { key: 'fuelTotalKg', path: 'sim/flightmodel/weight/m_fuel_total' },
  { key: 'altMslM', path: 'sim/flightmodel/position/elevation' },
  { key: 'altIndicatedFt', path: 'sim/cockpit2/gauges/indicators/altitude_ft_pilot', required: false },
  { key: 'pressureAltFt', path: 'sim/flightmodel2/position/pressure_altitude', required: false },
  { key: 'gForce', path: 'sim/flightmodel/forces/g_nrml', required: false },
  { key: 'paused', path: 'sim/time/paused' },
  { key: 'inReplay', path: 'sim/time/is_in_replay', fallbackPaths: ['sim/operation/prefs/replay_mode'], required: false },
  // Simulator clock: seconds since midnight, with the day and month X-Plane
  // itself derives from them. There is no year dataref (see buildSimTime).
  { key: 'simZuluTimeSec', path: 'sim/time/zulu_time_sec', required: false },
  { key: 'simZuluDay', path: 'sim/cockpit2/clock_timer/zulu_day', required: false },
  { key: 'simZuluMonth', path: 'sim/cockpit2/clock_timer/zulu_month', required: false },
  { key: 'simLocalTimeSec', path: 'sim/time/local_time_sec', required: false },
  { key: 'simLocalDay', path: 'sim/cockpit2/clock_timer/current_day', required: false },
  { key: 'simLocalMonth', path: 'sim/cockpit2/clock_timer/current_month', required: false },
  {
    key: 'windSpeedMs',
    path: 'sim/weather/aircraft/wind_now_speed_msc',
    fallbackPaths: ['sim/weather/wind_speed_kt'],
    required: false,
  },
  {
    key: 'windDirTrueDeg',
    path: 'sim/weather/aircraft/wind_now_direction_degt',
    fallbackPaths: ['sim/weather/wind_direction_degt'],
    required: false,
  },
]);

class XPlaneHttpError extends Error {
  constructor(readonly status: number) {
    super(`X-Plane HTTP ${status}`);
  }
}

type JsonRequest = { method?: 'GET' | 'POST' | 'PATCH'; body?: object; signal?: AbortSignal };

// The flight and aircraft signals can live for hours. Detach each control's
// cancellation hooks when it settles instead of accumulating AbortSignal.any
// registrations on those sessions for every attempt.
function controlRequestSignal(...sources: AbortSignal[]) {
  const controller = new AbortController();
  const cancel = (event: Event) => controller.abort((event.target as AbortSignal).reason);
  for (const source of sources) {
    if (source.aborted) {
      controller.abort(source.reason);
      break;
    }
    source.addEventListener('abort', cancel, { once: true });
  }
  return {
    signal: controller.signal,
    release() {
      for (const source of sources) source.removeEventListener('abort', cancel);
    },
  };
}

function requestJson(urlString: string, options: JsonRequest = {}): Promise<AnyRecord> {
  return new Promise<AnyRecord>((resolve, reject) => {
    const url = new URL(urlString);
    const transport = url.protocol === 'https:' ? https : http;
    const payload = options.body === undefined ? undefined : JSON.stringify(options.body);
    const deadline = AbortSignal.timeout(HTTP_TIMEOUT_MS);
    const req = transport.request(url, {
      method: options.method || 'GET',
      signal: options.signal ? AbortSignal.any([options.signal, deadline]) : deadline,
      headers: {
        Accept: 'application/json',
        ...(payload === undefined ? {} : { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }),
      },
    }, (res) => {
      let body = '';
      let bodyBytes = 0;
      res.setEncoding('utf8');
      res.on('error', reject);
      res.on('data', (chunk) => {
        bodyBytes += Buffer.byteLength(String(chunk), 'utf8');
        if (bodyBytes > HTTP_RESPONSE_MAX_BYTES) {
          reject(new Error('X-Plane HTTP response exceeded 1 MB'));
          req.destroy();
          return;
        }
        body += chunk;
      });
      res.on('end', () => {
        const statusCode = res.statusCode ?? 0;
        if (statusCode < 200 || statusCode >= 300) {
          reject(new XPlaneHttpError(statusCode));
          return;
        }
        try {
          resolve(body ? JSON.parse(body) : {});
        } catch {
          reject(new Error('Invalid JSON response from X-Plane'));
        }
      });
    });
    req.on('error', reject);
    req.end(payload);
  });
}

type ControlValue = number | string | number[];
type ControlWrite =
  | { type: 'command'; duration: number }
  | { type: 'dataref'; value: ControlValue; index?: number };
type ControlBlock = { code: string; error: string };

function prepareControlWrite(action: AnyRecord): ControlWrite | null {
  const parameters: unknown = action.parameters ?? [];
  if (!Array.isArray(parameters) || parameters.length > 1) return null;
  const [parameter] = parameters;
  if (action.type === 'command') {
    if (parameter !== undefined && (typeof parameter !== 'number' || !Number.isFinite(parameter))) return null;
    return { type: 'command', duration: Math.min(10, Math.max(0, parameter ?? 0)) };
  }
  const { value, valueType } = action;
  const isArray = valueType === 'int_array' || valueType === 'float_array';
  if (parameter !== undefined && (!isArray || !Number.isSafeInteger(parameter) || parameter < 0)) return null;
  if (valueType === 'data') {
    return typeof value === 'string' ? { type: 'dataref', value: Buffer.from(value, 'utf8').toString('base64') } : null;
  }
  if (!isArray && !['int', 'float', 'double'].includes(valueType)) return null;
  const values = isArray && Array.isArray(value) ? value : [value];
  if (!values.length || (parameter !== undefined && values.length !== 1)) return null;
  const numbers: number[] = [];
  for (const raw of values) {
    if (typeof raw !== 'number' && typeof raw !== 'boolean' && !(typeof raw === 'string' && raw.trim())) return null;
    const number = Number(raw);
    if (!Number.isFinite(number)) return null;
    numbers.push(valueType === 'int' || valueType === 'int_array' ? Math.round(number) : number);
  }
  return { type: 'dataref', value: isArray && parameter === undefined ? numbers : numbers[0], index: parameter };
}

function datarefValueMatches(expected: ControlValue, observed: unknown, valueType: string): boolean {
  if (Array.isArray(expected)) {
    return Array.isArray(observed) && expected.length === observed.length
      && expected.every((value, index) => datarefValueMatches(value, observed[index], valueType));
  }
  // X-Plane returns single-precision floats rounded to the dataref's native precision.
  if ((valueType === 'float' || valueType === 'float_array') && typeof expected === 'number') {
    return typeof observed === 'number' && Math.fround(expected) === Math.fround(observed);
  }
  return expected === observed;
}

function toFiniteNumber(value: unknown, fallback: number): number;
function toFiniteNumber(value: unknown, fallback?: null): number | null;
function toFiniteNumber(value: unknown, fallback: number | null = null): number | null {
  return finiteNumberOrNull(value) ?? fallback;
}

function cleanDecodedStringData(value: string): string | null {
  const end = value.indexOf('\0');
  const withoutNulls = (end < 0 ? value : value.slice(0, end)).trim();
  if (withoutNulls.includes('\uFFFD')) return null;
  if (/[\x00-\x08\x0E-\x1F\x7F]/.test(withoutNulls)) return null;
  return withoutNulls;
}

function maybeDecodeBase64StringData(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return value;

  const compact = trimmed.replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(compact) || compact.length % 4 === 1) {
    return value;
  }

  const padded = compact.padEnd(Math.ceil(compact.length / 4) * 4, '=');
  try {
    const buffer = Buffer.from(padded, 'base64');
    if (buffer.length === 0) return value;

    const canonicalInput = compact.replace(/=+$/, '');
    const canonicalDecoded = buffer.toString('base64').replace(/=+$/, '');
    if (canonicalDecoded !== canonicalInput) return value;

    const decoded = cleanDecodedStringData(buffer.toString('utf8'));
    return decoded ?? value;
  } catch {
    return value;
  }
}

function decodeStringDataValue(value: unknown): unknown {
  if (typeof value === 'string') return maybeDecodeBase64StringData(value);

  if (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((item) => Number.isInteger(item) && item >= 0 && item <= 255)
  ) {
    return cleanDecodedStringData(Buffer.from(value as number[]).toString('utf8'));
  }

  return Array.isArray(value) ? value.map(decodeStringDataValue) : value;
}

function toCleanString(value: unknown): string | null {
  // String datarefs have already been decoded at the subscription boundary.
  if (Array.isArray(value)) {
    for (const item of value) {
      const cleaned = toCleanString(item);
      if (cleaned) return cleaned;
    }
    return null;
  }

  if (typeof value === 'string') {
    return cleanDecodedStringData(value) || null;
  }

  return null;
}

function normalizeXplanePath(value: unknown): string | null {
  const cleaned = toCleanString(value);
  if (!cleaned) return null;
  return cleaned.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+/g, '/');
}

function getBaseName(value: string | null): string | null {
  if (!value) return null;
  const parts = value.replace(/\\/g, '/').split('/').filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : null;
}

function toIdentitySlug(value: string | null): string | null {
  if (!value) return null;
  const slug = value
    .replace(/\\/g, '/')
    .split('/')
    .pop()
    ?.replace(/\.acf$/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || '';
  return slug || null;
}

function toBoolOrNull(value: unknown): boolean | null {
  if (value == null) return null;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const trimmed = value.trim().toLowerCase();
    if (!trimmed) return null;
    if (trimmed === 'true') return true;
    if (trimmed === 'false') return false;
  }

  const num = toFiniteNumber(value, null);
  if (num != null) return num !== 0;

  return Boolean(value);
}

function safeArray(values: unknown, length: number): Array<number | null> {
  const out = new Array<number | null>(length).fill(null);
  if (!Array.isArray(values)) return out;
  for (let i = 0; i < Math.min(values.length, length); i += 1) {
    out[i] = finiteNumberOrNull(values[i]);
  }
  return out;
}

function readGear(d: Record<string, unknown>) {
  const types = safeArray(d.gearTypes, 10);
  const positions = safeArray(d.gearDeploy, 10).map(ratio => ratio != null && ratio >= 0 && ratio <= 1 ? ratio : null);
  const x = safeArray(d.gearAttachX, 10);
  const z = safeArray(d.gearAttachZ, 10);
  const fitted = types.every(type => type != null && Number.isInteger(type) && type >= 0)
    ? positions.map((ratio, i) => ({ ratio, x: x[i], z: z[i] })).filter((_, i) => types[i] !== 0)
    : [];

  let gearPositionState: 'UNKNOWN' | 'DOWN' | 'UP' | 'TRANSIT' = 'UNKNOWN';
  if (fitted.length && fitted.every(leg => leg.ratio != null)) {
    if (fitted.every(leg => leg.ratio === 1)) gearPositionState = 'DOWN';
    else if (fitted.every(leg => leg.ratio === 0)) gearPositionState = 'UP';
    else gearPositionState = 'TRANSIT';
  }

  // Native slot order varies by aircraft. A missing lateral coordinate could
  // belong to either side, so wait for all fitted attach points before labelling.
  const located = fitted.every(leg => leg.x != null) ? fitted : [];
  const left = located.filter(leg => leg.x != null && leg.x < 0);
  const right = located.filter(leg => leg.x != null && leg.x > 0);
  function deploymentPercent(legs: typeof fitted): number | null {
    if (!legs.length) return null;
    let total = 0;
    for (const leg of legs) {
      if (leg.ratio == null) return null;
      total += leg.ratio;
    }
    return (total / legs.length) * 100;
  }

  // Airplane Z increases aft. Identify a nose leg only when there is one
  // centerline candidate ahead of both the CG and all lateral gear.
  let gearNose: number | null = null;
  if (left.length && right.length && located.every(leg => leg.z != null)) {
    const forwardMainZ = Math.min(0, ...[...left, ...right].map(leg => leg.z!));
    const nose = located.filter(leg => leg.x === 0 && leg.z != null && leg.z < forwardMainZ);
    if (nose.length === 1) gearNose = deploymentPercent(nose);
  }
  return { gearPositionState, gearNose, gearLeft: deploymentPercent(left), gearRight: deploymentPercent(right) };
}

function maxFiniteValue(value: unknown, fallback: number | null = null): number | null {
  if (Array.isArray(value)) {
    let best = fallback;
    for (const item of value) {
      const num = toFiniteNumber(item, null);
      if (num == null) continue;
      if (best == null || num > best) best = num;
    }
    return best;
  }
  return fallback == null
    ? toFiniteNumber(value, null)
    : toFiniteNumber(value, fallback);
}

function toLightBoolean(value: unknown): boolean | null {
  if (Array.isArray(value)) {
    const switches = value.map(finiteNumberOrNull);
    if (switches.some(item => item != null && item !== 0)) return true;
    return switches.length && switches.every(item => item === 0) ? false : null;
  }

  const num = finiteNumberOrNull(value);
  return num == null ? null : num !== 0;
}

function buildLightsFromDatarefs(d: Record<string, unknown>) {
  const nav = toLightBoolean(d.lightNav);
  const beacon = toLightBoolean(d.lightBeacon);
  const landing = toLightBoolean(d.lightLanding);
  const taxi = toLightBoolean(d.lightTaxi);
  const strobe = toLightBoolean(d.lightStrobe);

  const raw = {
    nav: d.lightNav ?? null,
    beacon: d.lightBeacon ?? null,
    landing: d.lightLanding ?? null,
    taxi: d.lightTaxi ?? null,
    strobe: d.lightStrobe ?? null,
  };

  const available = [nav, beacon, landing, taxi, strobe].some(value => value != null);
  return {
    nav,
    beacon,
    landing,
    taxi,
    strobe,
    panel: null,
    recog: null,
    turnoff: null,
    // Laminar does not publish dedicated global logo/wing light datarefs.
    // Generic-light indices are aircraft-defined, so these cannot be mapped
    // authoritatively by a simulator-wide provider.
    wing: null,
    logo: null,
    cabin: null,
    raw: available ? raw : null,
    available,
    _source: 'xplane',
  };
}

function buildXplaneAircraftIdentity(d: Record<string, unknown>): XPlaneAircraftIdentity | null {
  const acfPath = normalizeXplanePath(d.aircraftAcfRelativePath);
  const acfFileName = getBaseName(acfPath);
  const displayName = toCleanString(d.aircraftUiName) || toCleanString(d.aircraftDescription);
  const id = toIdentitySlug(acfPath)
    || toIdentitySlug(acfFileName);

  if (!acfPath && !acfFileName && !displayName && !id) return null;

  return {
    acfPath,
    acfFileName,
    id,
    displayName,
    icao: toCleanString(d.aircraftIcao)?.toUpperCase() ?? null,
  };
}

function getIdentityKey(identity: XPlaneAircraftIdentity | null): string {
  if (!identity) return '';
  return [
    identity.acfPath || '',
    identity.acfFileName || '',
    identity.id || '',
    identity.displayName || '',
    identity.icao || '',
  ].join('|');
}

function getIdentityTitle(identity: XPlaneAircraftIdentity | null): string | null {
  if (!identity) return null;
  return identity.displayName || identity.acfPath || identity.acfFileName || identity.id || null;
}

function buildSpoilersFromRatio(rawRatio: unknown) {
  const ratio = toFiniteNumber(rawRatio, 0);
  if (ratio < 0) {
    return {
      percent: 0,
      fraction: 0,
      state: 'ARMED',
      _source: 'xplane',
    };
  }

  const clamped = Math.max(0, Math.min(1, ratio));
  if (clamped <= XPLANE_SPOILER_STOWED_DEADBAND_RATIO) {
    return {
      percent: 0,
      fraction: 0,
      state: 'STOWED',
      _source: 'xplane',
    };
  }

  const percent = clamped * 100;
  return {
    percent: Math.round(percent),
    fraction: clamped,
    state: 'EXTENDED',
    _source: 'xplane',
  };
}

/**
 * The moment a simulator clock reading names, as UTC milliseconds, in the
 * calendar year that puts it nearest to `nearMs`. A day that does not exist
 * in any of those years, or a reading outside one day, is no reading.
 */
function clockReadingNear(month: unknown, day: unknown, secondsOfDay: unknown, nearMs: number): number | null {
  const m = finiteNumberOrNull(month);
  const dayOfMonth = finiteNumberOrNull(day);
  const seconds = finiteNumberOrNull(secondsOfDay);
  if (m == null || dayOfMonth == null || seconds == null || seconds < 0 || seconds >= 86400) return null;
  const nearYear = new Date(nearMs).getUTCFullYear();
  let nearest: number | null = null;
  for (const year of [nearYear - 1, nearYear, nearYear + 1]) {
    const midnight = new Date(Date.UTC(year, m - 1, dayOfMonth));
    if (midnight.getUTCMonth() !== m - 1 || midnight.getUTCDate() !== dayOfMonth) continue;
    const ms = midnight.getTime() + seconds * 1000;
    if (nearest == null || Math.abs(ms - nearMs) < Math.abs(nearest - nearMs)) nearest = ms;
  }
  return nearest;
}

/**
 * X-Plane publishes the time of day with a day and month, in Zulu and at the
 * aircraft's position, but no year: its date setting has none. The year is
 * the one that puts the simulator date nearest to the computer's date, which
 * is the real date whenever the simulator follows real time. Local time takes
 * the year that keeps it beside Zulu across a new year.
 *
 * `absoluteSec` is the same Zulu clock as continuous seconds, fractions kept,
 * for measurements that follow simulator time. Only its differences mean
 * anything.
 */
function buildSimTime(d: Record<string, unknown>, computerNowMs: number) {
  const zuluMs = clockReadingNear(d.simZuluMonth, d.simZuluDay, d.simZuluTimeSec, computerNowMs);
  if (zuluMs == null) return null;
  const localMs = clockReadingNear(d.simLocalMonth, d.simLocalDay, d.simLocalTimeSec, zuluMs);
  const isoSeconds = (ms: number) => new Date(ms).toISOString().slice(0, 19);
  return {
    zuluIso: `${isoSeconds(zuluMs)}Z`,
    localIso: localMs == null ? null : isoSeconds(localMs),
    absoluteSec: zuluMs / 1000,
    valid: true,
  };
}

function buildEnginesFromN1(n1: Array<number | null>) {
  const fmt = (value: number | null | undefined): string => (value != null ? `${Math.round(value)}%` : '--');
  return {
    count: n1.length,
    source: 'xplane',
    eng1: n1[0] ?? null,
    eng2: n1[1] ?? null,
    eng3: n1[2] ?? null,
    eng4: n1[3] ?? null,
    eng1Text: fmt(n1[0]),
    eng2Text: fmt(n1[1]),
    eng3Text: fmt(n1[2]),
    eng4Text: fmt(n1[3]),
  };
}

class XPlaneTelemetryProvider {
  _host: string;
  _port: number;
  _httpBaseUrl: string;
  _apiVersion: string;
  _restBaseUrl: string;
  _wsUrl: string;
  _available: boolean;
  _connected: boolean;
  _stopped: boolean;
  _started: boolean;
  _connectLoopPromise: Promise<void> | null;
  _reconnectTimer: ReturnType<typeof setTimeout> | null;
  _ws: WsInstance | null;
  _onBroadcast: BroadcastFn;
  _nextReqId: number;
  _capabilitiesInfo: CapabilitiesInfo | null;
  _resolvedSpecs: ResolvedDatarefSpec[];
  _data: Record<string, unknown>;
  _lastAircraftIdentity: XPlaneAircraftIdentity | null;
  _lastAircraftIdentityKey: string;
  private connectionSession = new AbortController();
  private controlSession = new AbortController();
  private liveControlSession: AbortController | null = null;
  private readonly commandIds = new Map<string, number>();
  private readonly datarefIds = new Map<string, number>();
  private readonly datarefTypes = new Map<string, string>();
  private readonly integrationWatch = new XPlaneDatarefWatch((url) => new WebSocket(url));
  private integrationWatchSync: Promise<void> | null = null;
  private integrationWatchKey = '';
  private integrationWatchRetryAt = 0;
  private integrationWatchRetryDelayMs = RECONNECT_DELAY_MS;
  /** A lookup failed for a reason other than an unregistered name; retry it later. */
  private integrationWatchIncomplete = false;
  /** One lookup for plugin names that were missing at load, independent of socket backoff. */
  private missingWatch: { names: Set<string>; retryAt: number } | null = null;
  private readonly integrationInFlight = new Set<string>();
  private readonly integrationLastAttemptAt = new Map<string, number>();
  private scenery: ReturnType<typeof prepareXplaneAirportGeometry> | null = null;
  capabilities: {
    isMock: boolean;
    enableLandingRunner: boolean;
    supportsAutomationEngagementReadback: boolean;
  };

  constructor({
    host = config.xplane.host,
    port = config.xplane.port,
  }: { host?: string; port?: number } = {}) {
    const hostname = host.trim();
    this._host = isIPv6(hostname) ? `[${hostname}]` : hostname;
    this._port = port;
    this._httpBaseUrl = `http://${this._host}:${port}`;
    // X-Plane 12.1.1 introduced Web API v1. Do not assume v3, which only
    // exists from X-Plane 12.4.0 onward; capabilities negotiation upgrades
    // these endpoints when the running simulator advertises a newer version.
    this._apiVersion = 'v1';
    this._restBaseUrl = `${this._httpBaseUrl}/api/${this._apiVersion}`;
    this._wsUrl = `ws://${this._host}:${port}/api/${this._apiVersion}`;

    this._available = false;
    this._connected = false;
    this._stopped = false;
    this._started = false;
    this._connectLoopPromise = null;
    this._reconnectTimer = null;
    this._ws = null;
    this._onBroadcast = null;
    this._nextReqId = 1;
    this._capabilitiesInfo = null;
    this._resolvedSpecs = [];
    this._data = Object.create(null);
    this._lastAircraftIdentity = null;
    this._lastAircraftIdentityKey = '';

    this.capabilities = {
      isMock: false,
      enableLandingRunner: true,
      supportsAutomationEngagementReadback: false,
    };
  }

  setBroadcast(fn: BroadcastFn): void {
    this._onBroadcast = fn;
  }

  getAircraftControlCapabilities() {
    const ready = this._connected && this._available && this.matchesControlProfile();
    // Trusted routes need both command activation and value reads: Web API v2+.
    const integration = ready && this._apiVersion !== 'v1' && this.activeIntegrationConfig() !== null;
    return {
      simulator: 'xplane',
      actionTypes: ready
        ? [...(this._apiVersion === 'v1' ? ['dataref'] : ['command', 'dataref']), ...(integration ? ['aircraft-integration'] : [])]
        : [],
      integrationTransports: integration ? ['xplane-command', 'xplane-dataref'] : [],
    };
  }

  /** The loaded profile's trusted integration, only while it controls this X-Plane aircraft. */
  private activeIntegrationConfig(profileKey?: string, profileRevision?: number): AircraftSpecificConfig | null {
    const config = profileLoader.getAircraftSpecificConfig?.();
    if (!config?.integrationId || !config.profileKey || config.profileKey !== profileLoader.getActiveProfileId()) return null;
    if (profileKey !== undefined && (config.profileKey !== profileKey || config.profileRevision !== profileRevision)) return null;
    return this.matchesControlProfile() ? config : null;
  }

  getLiveControlSignal(): AbortSignal {
    return this.liveControlSession?.signal ?? AbortSignal.abort();
  }

  private matchesLoadedProfile(profile: ReturnType<typeof profileLoader.getActiveProfile>): boolean {
    const path = this._lastAircraftIdentity?.acfPath?.toLowerCase();
    if (!path || profile?.simulator !== 'xplane') return false;
    const paths = profile.integration?.matching?.xplane?.acfPaths;
    return !paths?.length || paths.some((entry: string) => normalizeXplanePath(entry)?.toLowerCase() === path);
  }

  private matchesControlProfile(): boolean {
    const profile = profileLoader.getActiveProfile();
    const controls = profile?.integration?.controls;
    if (controls?.backend !== 'xplane' || !this.matchesLoadedProfile(profile)) return false;
    const { acfPath, icao } = this._lastAircraftIdentity ?? {};
    const variants = profile.integration?.matching?.xplane?.variants;
    const required = controls.xplaneIdentity;
    if (!variants && !required) return true;
    if (!acfPath || !icao) return false;
    if (variants && !profileLoader.xplaneVariantIcaos(variants, acfPath).includes(icao)) return false;
    if (!required) return true;
    try {
      return icao === required.icao && new RegExp(required.acfPathPattern, 'i').test(acfPath);
    } catch {
      return false;
    }
  }

  private retireControlSession(): void {
    this.controlSession.abort();
    this.controlSession = new AbortController();
    this.commandIds.clear();
    this.datarefIds.clear();
    this.datarefTypes.clear();
    this.integrationWatch.close();
    this.integrationWatchKey = '';
    this.integrationWatchIncomplete = false;
    this.missingWatch = null;
    this.integrationWatchRetryDelayMs = RECONNECT_DELAY_MS;
  }

  private async resolveControlId(kind: 'commands' | 'datarefs', name: string, signal: AbortSignal): Promise<number> {
    const result = await requestJson(`${this._restBaseUrl}/${kind}?filter[name]=${encodeURIComponent(name)}`, { signal });
    const entry = Array.isArray(result?.data) ? result.data.find((item: AnyRecord) => item?.name === name) : null;
    if (!Number.isSafeInteger(entry?.id) || entry.id < 0 || (kind === 'commands' && entry.id === 0)) throw new XPlaneHttpError(404);
    if (kind === 'datarefs' && typeof entry.value_type === 'string') this.datarefTypes.set(name, entry.value_type);
    return entry.id;
  }

  private async resolveCachedControlId(kind: 'commands' | 'datarefs', name: string, signal: AbortSignal): Promise<number> {
    const cache = kind === 'commands' ? this.commandIds : this.datarefIds;
    const cached = cache.get(name);
    if (cached !== undefined) return cached;
    const id = await this.resolveControlId(kind, name, signal);
    if (!signal.aborted) cache.set(name, id);
    return id;
  }

  /** Keep the page's dataref watch aligned with the loaded integration, off the telemetry socket. */
  private syncIntegrationWatch(): void {
    if (this.integrationWatchSync) return;
    const config = this._connected && this._apiVersion !== 'v1' ? this.activeIntegrationConfig() : null;
    const sources = new Map<string, { name: string; index?: number }>();
    for (const field of [...(config?.fields || []), ...(config?.confirmationFields || [])]) {
      const source = field?.source;
      if (source?.type === 'xplane-dataref' && typeof source.key === 'string' && typeof source.name === 'string') {
        sources.set(source.key, { name: source.name, ...(source.index === undefined ? {} : { index: source.index }) });
      }
    }
    const key = config && sources.size > 0
      ? `${config.profileKey}|${config.profileRevision}|${[...sources.keys()].sort().join(',')}` : '';
    const watchStatus = this.integrationWatch.snapshot().status;
    if (watchStatus === 'running') this.integrationWatchRetryDelayMs = RECONNECT_DELAY_MS;
    if ((watchStatus === 'error' || this.integrationWatchIncomplete) && Date.now() >= this.integrationWatchRetryAt) {
      this.integrationWatchRetryAt = Date.now() + this.integrationWatchRetryDelayMs;
      // Back off while X-Plane keeps refusing, so a permanent refusal costs one socket a minute.
      if (watchStatus === 'error') {
        this.integrationWatchRetryDelayMs = Math.min(this.integrationWatchRetryDelayMs * 2, WATCH_RETRY_MAX_MS);
      }
      this.integrationWatchIncomplete = false;
      this.integrationWatchKey = '';
    }
    const sameWatch = key === this.integrationWatchKey;
    const missing = sameWatch ? this.missingWatch : null;
    if (sameWatch && (!missing || Date.now() < missing.retryAt || watchStatus === 'connecting' || watchStatus === 'error')) return;
    this.missingWatch = null;
    if (!key || !config) {
      this.integrationWatch.close();
      this.integrationWatchKey = key;
      return;
    }
    const session = this.controlSession.signal;
    const wsUrl = this._wsUrl;
    this.integrationWatchSync = (async () => {
      const datarefs: XPlaneWatchedDataref[] = [];
      // Plugins can register names after the aircraft loads. Give just the
      // missing names one batched read, without rebuilding a working watch.
      if (missing) {
        const items = await this.fetchExactDatarefs([...missing.names], session);
        if (session.aborted || !this.activeIntegrationConfig(config.profileKey, config.profileRevision)) return;
        const ids = new Map<string, number>();
        for (const item of items) {
          if (missing.names.has(item?.name) && Number.isSafeInteger(item.id) && item.id >= 0) ids.set(item.name, item.id);
        }
        for (const [entryKey, source] of sources) {
          const id = ids.get(source.name);
          if (id !== undefined) datarefs.push({ key: entryKey, id, index: source.index });
        }
        if (!datarefs.length) return;
        if (watchStatus === 'disabled') this.integrationWatch.update(String(config.profileKey), String(config.profileRevision), wsUrl, datarefs);
        else this.integrationWatch.add(datarefs);
        return;
      }
      const unregistered = new Set<string>();
      let incomplete = false;
      for (const [entryKey, source] of sources) {
        if (unregistered.has(source.name)) continue;
        try {
          const id = await this.resolveCachedControlId('datarefs', source.name, session);
          datarefs.push({ key: entryKey, id, ...(source.index === undefined ? {} : { index: source.index }) });
        } catch (error) {
          if (session.aborted) return;
          if (error instanceof XPlaneHttpError && error.status === 404) unregistered.add(source.name);
          else incomplete = true;
        }
      }
      if (session.aborted) return;
      this.integrationWatch.update(String(config.profileKey), String(config.profileRevision), wsUrl, datarefs);
      this.integrationWatchKey = key;
      if (incomplete) {
        this.integrationWatchIncomplete = true;
        this.integrationWatchRetryAt = Date.now() + RECONNECT_DELAY_MS;
      } else if (unregistered.size) {
        this.missingWatch = { names: unregistered, retryAt: Date.now() + RECONNECT_DELAY_MS };
      }
    })().catch(() => {}).finally(() => {
      this.integrationWatchSync = null;
    });
  }

  private async executeIntegrationAction(action: AnyRecord, options: {
    profileKey?: string; profileRevision?: number; request?: AnyRecord; validateContext?: () => ControlBlock | null;
  }): Promise<AnyRecord> {
    const backendSource = 'xplane-web';
    const profileKey = typeof options.profileKey === 'string' ? options.profileKey : '';
    const adapterId = typeof action?.name === 'string' ? action.name : '';
    const actionId = options.request?.actionId || options.request?.target;
    const config = this.activeIntegrationConfig(profileKey, options.profileRevision);
    if (!config || config.integrationId !== adapterId) {
      return { ok: false, code: 'untrusted_aircraft_integration', backendSource,
        error: 'The requested aircraft integration does not match the active profile generation.' };
    }
    if (this._apiVersion === 'v1') {
      return { ok: false, code: 'provider_unsupported', backendSource, error: 'X-Plane aircraft controls require Web API v2 or newer.' };
    }
    const context = { adapterId, profileKey, actionId };
    const integrationAction = defaultAircraftIntegrationRegistry.resolveAction(context);
    const selection = defaultAircraftIntegrationRegistry.selectActionRoute(context, ['xplane-command', 'xplane-dataref']);
    const route = selection ? defaultAircraftIntegrationRegistry.resolveActionRoute({ ...context, routeId: selection.routeId }) : null;
    if (!integrationAction || !route || route.transport !== selection.transport) {
      return { ok: false, code: 'untrusted_aircraft_integration_route', backendSource,
        error: 'No trusted X-Plane route exists for this aircraft control.' };
    }
    const input = normalizeAircraftIntegrationActionInput(integrationAction, options.request?.value);
    if (input.ok === false) return { ok: false, code: 'invalid_value', error: input.error, backendSource };

    const session = this.controlSession.signal;
    const liveSession = this.getLiveControlSignal();
    const blocked = (): ControlBlock | null => {
      if (!this._connected || !this._available || this._stopped) return { code: 'provider_disconnected', error: 'X-Plane is disconnected.' };
      if (session.aborted || !this.activeIntegrationConfig(profileKey, options.profileRevision)) {
        return { code: 'stale_profile', error: 'The loaded X-Plane aircraft or its control profile changed.' };
      }
      const paused = toBoolOrNull(this._data.paused);
      if (paused === true) return { code: 'sim_state_blocked', error: 'X-Plane is paused.' };
      if (paused === null || toBoolOrNull(this._data.inReplay) !== false || liveSession.aborted) {
        return { code: 'sim_state_blocked', error: 'X-Plane must be in live flight to operate a cockpit control.' };
      }
      return options.validateContext?.() ?? null;
    };
    const initial = blocked();
    if (initial) return { ok: false, ...initial, backendSource };
    const fields = new Map((config.confirmationFields || []).map(field => [field.id, field]));
    const { signal, release } = controlRequestSignal(session, liveSession);
    // X-Plane refuses a request before applying it when its incoming traffic policy denies access.
    const isDenied = (error: unknown) => error instanceof XPlaneHttpError && error.status === 403;
    const denied = (name: string) => new XPlaneRouteUnavailable('provider_error', name, 'X-Plane denied access to this control.');
    // A failed lookup happens before any write is sent.
    const lookUp = async (kind: 'commands' | 'datarefs', name: string): Promise<number> => {
      try {
        return await this.resolveCachedControlId(kind, name, signal);
      } catch (error) {
        if (isDenied(error)) throw denied(name);
        throw new XPlaneRouteUnavailable(error instanceof XPlaneHttpError && error.status === 404 ? 'unmapped_control' : 'provider_error', name);
      }
    };
    const send = async (name: string, url: string, init: Parameters<typeof requestJson>[1]) => {
      // The initiating panel can disconnect or lose access during ID lookup.
      // No write has started, so the route can release its cooldown.
      if (blocked()) throw new XPlaneRouteUnavailable('provider_error', name);
      try {
        await requestJson(url, init);
      } catch (error) {
        if (isDenied(error)) throw denied(name);
        throw error;
      }
    };
    const result = await executeXplaneIntegrationRoute({
      action: integrationAction,
      route,
      ...(Object.prototype.hasOwnProperty.call(input, 'value') ? { value: (input as { value: number }).value } : {}),
      lock: { key: `${profileKey}:${adapterId}:${integrationAction.guard.groupId}`,
        inFlight: this.integrationInFlight, lastAttemptAt: this.integrationLastAttemptAt },
      ports: {
        blocked,
        readField: async (fieldId: string): Promise<XPlaneFieldSample> => {
          const field = fields.get(fieldId);
          const source = field?.source;
          if (source?.type !== 'xplane-dataref' || typeof source.name !== 'string') return { observed: null, fresh: false };
          try {
            const id = await this.resolveCachedControlId('datarefs', source.name, signal);
            const indexQuery = source.index === undefined ? '' : `?index=${source.index}`;
            const response = await requestJson(`${this._restBaseUrl}/datarefs/${id}/value${indexQuery}`, { signal });
            const raw = source.index === undefined ? response?.data
              : (Array.isArray(response?.data) && response.data.length === 1 ? response.data[0] : undefined);
            const decoded = decodeAircraftSpecificValue(raw, field?.decode);
            return { observed: decoded === undefined ? null : decoded, fresh: blocked() === null };
          } catch (error) {
            // A refused read must not be reported as a missing readback.
            if (isDenied(error)) throw denied(source.name);
            return { observed: null, fresh: false };
          }
        },
        activate: async (command: string, holdMs?: number) => {
          const id = await lookUp('commands', command);
          // The definition bounds holdMs; clamp again so a press never sticks.
          const duration = Number.isFinite(holdMs) ? Math.min(1, Math.max(0, Number(holdMs) / 1000)) : 0;
          await send(command, `${this._restBaseUrl}/command/${id}/activate`, { method: 'POST', body: { duration }, signal });
        },
        write: async (dataref: string, index: number | undefined, value: number) => {
          const id = await lookUp('datarefs', dataref);
          const valueType = this.datarefTypes.get(dataref);
          const data = valueType === 'int' || valueType === 'int_array' ? Math.round(value) : value;
          const indexQuery = index === undefined ? '' : `?index=${index}`;
          await send(dataref, `${this._restBaseUrl}/datarefs/${id}/value${indexQuery}`, { method: 'PATCH', body: { data }, signal });
        },
      },
    }).finally(release);
    return { ...result, backendSource, integrationId: adapterId, actionId: integrationAction.id,
      routeId: route.id, transportMode: route.transport };
  }

  async executeAircraftControlAction(action: AnyRecord, options: {
    profileKey?: string; profileRevision?: number; request?: AnyRecord; validateContext?: () => ControlBlock | null;
  } = {}): Promise<AnyRecord> {
    if (action?.type === 'aircraft-integration') return this.executeIntegrationAction(action, options);
    const name = action?.name;
    if (typeof name !== 'string' || !name || !['command', 'dataref'].includes(action.type)) {
      return { ok: false, code: 'unsupported_action_type', error: 'This action has no X-Plane command or dataref mapping.' };
    }
    const session = this.controlSession.signal;
    const liveSession = this.getLiveControlSignal();
    const blocked = (): ControlBlock | null => {
      if (!this._connected || !this._available || this._stopped) return { code: 'provider_disconnected', error: 'X-Plane is disconnected.' };
      if (!options.profileKey || options.profileRevision == null) return { code: 'profile_token_required', error: 'The current aircraft profile token is required.' };
      if (session.aborted || options.profileKey !== profileLoader.getActiveProfileId()
        || options.profileRevision !== profileLoader.getActiveProfileRevision() || !this.matchesControlProfile()) {
        return { code: 'stale_profile', error: 'The loaded X-Plane aircraft or its control profile changed.' };
      }
      const paused = toBoolOrNull(this._data.paused);
      if (paused === true) return { code: 'sim_state_blocked', error: 'X-Plane is paused.' };
      if (paused === null || toBoolOrNull(this._data.inReplay) !== false) {
        return { code: 'sim_state_blocked', error: 'X-Plane must be in live flight to operate a cockpit control.' };
      }
      if (liveSession.aborted) return { code: 'sim_state_blocked', error: 'X-Plane left live flight during this control request.' };
      return options.validateContext?.() ?? null;
    };
    const initialBlock = blocked();
    if (initialBlock) return { ok: false, ...initialBlock };
    if (action.type === 'command' && this._apiVersion === 'v1') {
      return { ok: false, code: 'provider_unsupported', error: 'X-Plane command activation requires Web API v2 or newer.' };
    }
    const write = prepareControlWrite(action);
    if (!write) return { ok: false, code: 'invalid_value', error: 'The value or parameter is invalid for this X-Plane action.' };
    const kind = write.type === 'command' ? 'commands' : 'datarefs';
    const cache = write.type === 'command' ? this.commandIds : this.datarefIds;
    let id = cache.get(name);
    let executionStarted = false;
    let valueUrl = '';
    // A pause retires lookups and observations. An already sent write can
    // still return its acknowledgement within the original request deadline.
    const { signal, release } = controlRequestSignal(session, AbortSignal.timeout(HTTP_TIMEOUT_MS));
    const { signal: readSignal, release: releaseRead } = controlRequestSignal(signal, liveSession);
    try {
      // Only a cached ID explicitly rejected by the write endpoint may be retried.
      for (;;) {
        const cached = id !== undefined;
        id ??= await this.resolveControlId(kind, name, readSignal);
        const beforeWrite = blocked();
        if (beforeWrite) return { ok: false, ...beforeWrite };
        signal.throwIfAborted();
        cache.set(name, id);
        executionStarted = true;
        try {
          if (write.type === 'command') {
            await requestJson(`${this._restBaseUrl}/command/${id}/activate`, { method: 'POST', body: { duration: write.duration }, signal });
          } else {
            const indexQuery = write.index === undefined ? '' : `?index=${write.index}`;
            valueUrl = `${this._restBaseUrl}/datarefs/${id}/value${indexQuery}`;
            await requestJson(valueUrl, { method: 'PATCH', body: { data: write.value }, signal });
          }
          break;
        } catch (error) {
          // Laminar rejects invalid, forbidden and unknown writes before applying them.
          if (!(error instanceof XPlaneHttpError) || ![400, 403, 404].includes(error.status)) throw error;
          executionStarted = false;
          if (error.status !== 404) throw error;
          const retired = blocked();
          if (retired) return { ok: false, ...retired };
          if (cache.get(name) === id) cache.delete(name);
          if (!cached) throw error;
          id = undefined;
        }
      }
      const accepted = { confirmed: null, executionStarted, transportAcknowledged: true };
      const afterWrite = blocked();
      if (afterWrite) return { ok: false, ...afterWrite, ...accepted };
      const sent = { ok: true, code: 'sent_unconfirmed', ...accepted };
      if (write.type === 'command') return { ...sent, commandId: id, duration: write.duration };
      const detail = { datarefId: id, value: write.value, index: write.index };
      let observedValue: unknown;
      try {
        const readback = await requestJson(valueUrl, { signal: readSignal });
        observedValue = readback?.data;
        if (write.index !== undefined) observedValue = Array.isArray(observedValue) && observedValue.length === 1 ? observedValue[0] : null;
      } catch {
        // The write was accepted. A failed observation must never replay it.
      }
      const afterRead = blocked();
      if (afterRead) return { ok: false, ...afterRead, ...accepted };
      if (observedValue == null) return { ...sent, ...detail };
      if (!datarefValueMatches(write.value, observedValue, action.valueType)) {
        return { ...sent, ...detail, confirmed: false, observedValue };
      }
      return { ok: true, code: 'executed', confirmed: true, confirmedValue: observedValue, observedValue, executionStarted, ...detail };
    } catch (error) {
      // A lost reply or server-side failure cannot tell us whether the press
      // reached the cockpit. Retrying a relative control could move it twice.
      if (executionStarted) {
        const retiredReason = session.aborted ? blocked()?.error : null;
        const acknowledgementError = signal.aborted
          ? 'The X-Plane acknowledgement timed out.'
          : 'X-Plane did not acknowledge the control request.';
        return { ok: false, code: 'observation_interrupted', executionStarted, error: retiredReason ?? acknowledgementError };
      }
      const retired = blocked();
      if (retired) return { ok: false, ...retired, executionStarted };
      if (error instanceof XPlaneHttpError && error.status === 404) {
        return { ok: false, code: 'unmapped_control', error: `X-Plane has no registered mapping for ${name}.` };
      }
      if (error instanceof XPlaneHttpError && error.status === 403) {
        return { ok: false, code: 'provider_error', error: 'X-Plane denied access to this control.' };
      }
      return { ok: false, code: 'provider_error', executionStarted, error: signal.aborted
        ? 'The X-Plane control request timed out.' : 'X-Plane could not complete the control request.' };
    } finally {
      releaseRead();
      release();
    }
  }

  async start(): Promise<void> {
    if (this._started) return;
    this._started = true;
    this._stopped = false;
    this._scheduleReconnect(0);
    // Start reading scenery during connection, before takeoff or touchdown needs it.
    this.scenery = prepareXplaneAirportGeometry();
  }

  stop(): void {
    this._stopped = true;
    this._started = false;
    this.connectionSession.abort();
    this.connectionSession = new AbortController();
    this.scenery = null;

    if (this._reconnectTimer) {
      clearTimeout(this._reconnectTimer);
      this._reconnectTimer = null;
    }

    if (this._ws) {
      try {
        this._ws.removeAllListeners();
        this._ws.close();
      } catch {}
      this._ws = null;
    }

    this._resetConnectionState();
  }

  isConnected(): boolean {
    return this._connected;
  }

  getPrimaryDataSource() {
    return { type: 'xplane', name: 'X-Plane Web API', connected: this._connected };
  }

  private setConnected(connected: boolean): void {
    if (this._connected === connected) return;
    this._connected = connected;
    if (!this._onBroadcast) return;
    const primary = this.getPrimaryDataSource();
    const secondary = this.getSecondaryDataSources();
    this._onBroadcast({ type: 'dataSources', primary, secondary, sources: [primary, ...secondary] });
  }

  getSecondaryDataSources(): unknown[] {
    const stats = this.scenery?.getDatabaseStats?.();
    if (!stats) return [];
    return [{
      type: 'xplane-airports',
      name: 'X-Plane airport scenery',
      connected: stats.state === 'ready',
      status: stats.state,
      error: stats.loadError,
      description: stats.statusMessage || `${stats.airportCount} airports with land runways`,
      categories: ['airports'],
    }];
  }

  _maybeEmitAircraftChanged(identity: XPlaneAircraftIdentity | null): void {
    const identityKey = getIdentityKey(identity);
    if (identityKey === this._lastAircraftIdentityKey) return;

    const previous = this._lastAircraftIdentity;
    // Two eligible variants can share a file. Never carry pending commands or
    // cached simulator IDs across a change of the reported aircraft type.
    const integration = profileLoader.getActiveProfile()?.integration;
    const variantChanged = (integration?.controls?.xplaneIdentity || integration?.matching?.xplane?.variants)
      && identity?.icao !== previous?.icao;
    const metadataOnly = Boolean(identity?.acfPath && identity.acfPath === previous?.acfPath && !variantChanged);
    if (!metadataOnly) this.retireControlSession();
    this._lastAircraftIdentity = identity;
    this._lastAircraftIdentityKey = identityKey;

    eventBus.emit('simconnect:aircraftChanged', {
      title: getIdentityTitle(identity),
      displayName: identity?.displayName ?? null,
      aircraftConfigPath: identity?.acfPath ?? null,
      configPathIsAuthoritative: true,
      metadataOnly,
      previousTitle: getIdentityTitle(previous),
      previousDisplayName: previous?.displayName || null,
      previousAircraftConfigPath: previous?.acfPath || null,
      xplane: identity ? {
        acfPath: identity.acfPath,
        acfFileName: identity.acfFileName,
        id: identity.id,
      } : null,
      previousXplane: previous ? {
        acfPath: previous.acfPath,
        acfFileName: previous.acfFileName,
        id: previous.id,
      } : null,
      source: 'xplane-web',
    });
  }

  async nextFrame() {
    const d = this._data;
    const aircraftIdentity = buildXplaneAircraftIdentity(d);
    this._maybeEmitAircraftChanged(aircraftIdentity);
    this.syncIntegrationWatch();

    const paused = toBoolOrNull(d.paused);
    const inReplay = toBoolOrNull(d.inReplay);
    const iasKts = toFiniteNumber(d.iasKts, 0);
    const verticalVelocityMs = toFiniteNumber(d.verticalVelocityMs, null);
    const vsFpm = verticalVelocityMs == null
      ? toFiniteNumber(d.indicatedVsFpm, 0)
      : verticalVelocityMs * MPS_TO_FPM;
    const raFtRaw = toFiniteNumber(d.raFt, 0);
    const raFt = (raFtRaw < 0 || raFtRaw > 100000) ? 0 : raFtRaw;
    const wow = toBoolOrNull(d.wow) === true;
    const gsMs = toFiniteNumber(d.gsMs, 0);
    const gsKts = gsMs * MPS_TO_KTS;
    const lat = toFiniteNumber(d.latDeg, null);
    const lon = toFiniteNumber(d.lonDeg, null);
    const profile = profileLoader.getActiveProfile();
    const loadedProfile = this.matchesLoadedProfile(profile) ? profile : null;
    const handleRatio = finiteNumberOrNull(d.flapsHandleRatio);
    const flaps = handleRatio == null ? null : Math.max(0, Math.min(100, handleRatio * 100));
    // A lever between its aircraft's declared stops has no discrete index.
    const notches = loadedProfile?.aircraft?.flaps?.notches;
    const flapIndex = handleRatio != null && Array.isArray(notches)
      ? notches.findIndex(notch => notch?.handleRatio === handleRatio) : -1;
    const flapsAngleDeg = maxFiniteValue(d.flapsAngleDeg, null);
    const spoilers = buildSpoilersFromRatio(d.spoilersRatio);

    const { gearPositionState, gearNose, gearLeft, gearRight } = readGear(d);
    const gearDownLocked = gearPositionState === 'UNKNOWN' ? null : Number(gearPositionState === 'DOWN');
    const gearHandleValue = toBoolOrNull(d.gearHandleDown);
    const gearHandle = gearHandleValue == null
      ? gearDownLocked
      : (gearHandleValue ? 1 : 0);
    const usesBrakeValve = loadedProfile?.integration?.telemetry?.parkingBrakeSource === 'valve';
    const parkingBrake = finiteNumberOrNull(usesBrakeValve ? d.parkingBrakeValve : d.parkingBrakeRatio);

    const pitchDeg = toFiniteNumber(d.pitchDeg);
    const bankDeg = toFiniteNumber(d.bankDeg);
    const attitudeValid = isValidAttitudeDegrees(pitchDeg, bankDeg);
    const rawHeadingTrueDeg = normalizeHeadingDegrees(d.headingTrueDeg);
    const rawHeadingMagDeg = normalizeHeadingDegrees(d.headingMagDeg);
    // The native dataref is the correction added to true heading. The archived
    // Moorabbin flight recorded 176.0 true, 163.9 magnetic and -12.12 variation.
    const magvarDeg = rawHeadingTrueDeg != null && rawHeadingMagDeg != null
      ? (((rawHeadingMagDeg - rawHeadingTrueDeg + 540) % 360) - 180)
      : finiteNumberOrNull(d.magvarDeg);
    const headingTrueDeg = rawHeadingTrueDeg ?? deriveTrueHeadingFromMagnetic(rawHeadingMagDeg, magvarDeg);
    const headingMagDeg = rawHeadingMagDeg ?? deriveMagneticHeadingFromTrue(rawHeadingTrueDeg, magvarDeg);
    const windSpeed = (() => {
      const rawSpeed = toFiniteNumber(d.windSpeedMs, null);
      if (rawSpeed == null) return null;
      // Both the current XP12 dataref and the replaced compatibility dataref
      // are metres per second. Laminar explicitly documents that the legacy
      // sim/weather/wind_speed_kt name is erroneous; its value is still m/s.
      return rawSpeed * MPS_TO_KTS;
    })();
    const windDir = toFiniteNumber(d.windDirTrueDeg, null);
    const oatC = toFiniteNumber(d.oatC, null);
    const runwayFriction = toFiniteNumber(d.runwayFriction, null);
    // X-Plane exposes total fuel as mass. Do not manufacture a volume using a
    // fixed Jet-A density: fuel type/density is not available in this provider.
    const fuelTotalGal = null;
    const fuelTotalWeightLbs = (() => {
      const fuelKg = toFiniteNumber(d.fuelTotalKg, null);
      return fuelKg == null ? null : fuelKg * KG_TO_LBS;
    })();
    const elevationM = finiteNumberOrNull(d.altMslM);
    const altIndicatedFt = finiteNumberOrNull(d.altIndicatedFt);
    const gforce = toFiniteNumber(d.gForce, null);
    const raM = raFt * FT_TO_M;
    const vsMs = verticalVelocityMs ?? (vsFpm * FPM_TO_MPS);
    const inFlightContext = this._connected && paused === false && inReplay === false;
    // Laminar's engine arrays have 16 slots even when the aircraft has one
    // engine or none. Only installed engines contribute readings.
    const count = finiteNumberOrNull(d.engineCount)
      ?? loadedProfile?.aircraft?.engines?.count;
    const engineCount = count != null && Number.isInteger(count) && count >= 0 && count <= 16 ? count : null;
    const engineN1 = safeArray(d.engineN1, Math.min(engineCount ?? 0, 4));
    const engines = engineCount == null ? null : buildEnginesFromN1(engineN1);
    const runningFlags = safeArray(d.engineRunning, engineCount ?? 0);
    const hasRunningEngine = runningFlags.some(value => value !== null && value !== 0);
    const allEnginesReported = engineCount !== null && runningFlags.every(value => value !== null);
    const anyEngineRunning = hasRunningEngine || allEnginesReported ? hasRunningEngine : null;
    const simVersion = this._capabilitiesInfo?.xplaneVersion || null;

    const simconnectFdm = {
      altIndicatedFt,
      altPlaneFt: elevationM == null ? null : elevationM * M_TO_FT,
      pressureAltFt: finiteNumberOrNull(d.pressureAltFt),
      fuelTotalGal,
      fuelTotalWeightLbs,
      eng1N1: engines?.eng1 ?? null,
      eng2N1: engines?.eng2 ?? null,
      eng3N1: engines?.eng3 ?? null,
      eng4N1: engines?.eng4 ?? null,
      oatC,
      xplaneRunwayFriction: runwayFriction,
    };

    const surface = decodeSurfaceType(Number.NaN, wow, null);

    return {
      ias: iasKts,
      vs: vsMs,
      ra: raM,
      wow,
      display: {
        iasKts,
        vsFpm,
        raFt,
        gsKts,
      },
      paused,
      inReplay,
      inMenu: !inFlightContext,
      simTime: buildSimTime(d, Date.now()),
      surface,
      runwayCondition: inferSurfaceCondition(simconnectFdm),
      gearHandle,
      gearDownLocked,
      gearPositionState,
      gearConfigurationAvailable: gearPositionState !== 'UNKNOWN',
      gearLeft,
      gearRight,
      gearNose,
      brake: parkingBrake == null ? null : Math.max(0, Math.min(1, parkingBrake)),
      lights: buildLightsFromDatarefs(d),
      flaps,
      flapsIndex: flapIndex < 0 ? null : flapIndex,
      flapsAngleDeg,
      spoilers,
      pitch: attitudeValid ? pitchDeg! * DEG_TO_RAD : null,
      bank: attitudeValid ? bankDeg! * DEG_TO_RAD : null,
      attitudeValid,
      attitudeDebug: {
        pitchSource: 'xplane',
        bankSource: 'xplane',
        pitchDegPrimary: attitudeValid ? pitchDeg : null,
        bankDegPrimary: attitudeValid ? bankDeg : null,
      },
      gs: gsKts,
      windSpeed,
      windDir,
      heading: headingTrueDeg,
      magvar: magvarDeg,
      lat,
      lon,
      gpsSource: 'xplane',
      alt_msl: altIndicatedFt,
      engines,
      throttle: null,
      gforce,
      simconnect: {
        available: this._available,
        connected: this._connected,
        simRunning: this._connected,
        inFlightContext,
        systemSim: null,
        dialogMode: null,
        systemStateAvailable: false,
        cameraState: null,
        cameraUserControl: null,
        crashFlag: null,
        crashSequence: null,
        crashActive: false,
        lat,
        lon,
        aircraftLoadedName: getIdentityTitle(aircraftIdentity),
        xplane: aircraftIdentity ? {
          acfPath: aircraftIdentity.acfPath,
          acfFileName: aircraftIdentity.acfFileName,
          id: aircraftIdentity.id,
        } : null,
        hdgTrueDeg: headingTrueDeg,
        hdgMagDeg: headingMagDeg,
        magvarDeg,
        simVersion,
        applicationName: 'X-Plane Web API',
        fdm: simconnectFdm,
      },
      fdm: {
        ...simconnectFdm,
        gForce: gforce,
        anyEngineRunning,
      },
      assists: {
        unlimitedFuel: null,
        realismPercent: null,
        landingAssist: null,
        takeoffAssist: null,
        aiControls: null,
        aiAutotrim: null,
        aiDelegated: null,
        aiAntistall: null,
        aiAntistallActive: null,
        taxiRibbons: null,
        slewActive: null,
        anyAssistActive: null,
        fullRealism: null,
      },
      warnings: {
        overspeed: null,
        stall: null,
      },
      lvars: {
        enabled: false,
        profileId: 'generic',
        source: 'disabled',
        status: 'disabled',
        subscriptions: [],
        values: {},
        updatedAt: null,
        error: null,
      },
      sdk: {
        source: 'disabled',
        status: 'disabled',
        values: {},
        updatedAt: null,
        error: null,
      },
      xplaneDatarefs: this.integrationWatchSnapshot(),
    };
  }

  /**
   * Looking up the page's datarefs is part of connecting. Only a closed watch
   * with no lookup running means the integration is off for this aircraft.
   */
  private integrationWatchSnapshot(): AnyRecord {
    const snapshot = this.integrationWatch.snapshot();
    return this.integrationWatchSync && snapshot.status === 'disabled' ? { ...snapshot, status: 'connecting' } : snapshot;
  }

  _scheduleReconnect(delayMs = RECONNECT_DELAY_MS): void {
    if (this._stopped || this._reconnectTimer || this._connectLoopPromise) return;
    const timer = setTimeout(() => {
      this._reconnectTimer = null;
      this._ensureConnectLoop().catch(() => {});
    }, delayMs);
    this._reconnectTimer = timer;
    timer.unref?.();
  }

  async _ensureConnectLoop(): Promise<void> {
    if (this._stopped) return;
    if (this._connectLoopPromise) return this._connectLoopPromise;

    const session = this.connectionSession.signal;
    this._connectLoopPromise = (async () => {
      let lastFailureMessage: string | null = null;
      while (!session.aborted && !this._stopped && !this._connected) {
        try {
          await this._connectOnce(session);
          return;
        } catch (err) {
          if (session.aborted) return;
          this._resetConnectionState();
          if (this._stopped) return;
          const errorMessage = err instanceof Error ? err.message : String(err);
          if (errorMessage !== lastFailureMessage) {
            console.warn(`[XPlaneTelemetry] Connection attempt failed: ${errorMessage}`);
            lastFailureMessage = errorMessage;
          }
          await wait(RECONNECT_DELAY_MS, undefined, { signal: session, ref: false }).catch(() => {});
        }
      }
    })();

    try {
      await this._connectLoopPromise;
    } finally {
      this._connectLoopPromise = null;
      if (this._started && !this._connected) this._scheduleReconnect(0);
    }
  }

  async _connectOnce(session = this.connectionSession.signal): Promise<void> {
    await this._fetchCapabilities(session);
    const specs = await this._resolveDatarefs(session);
    session.throwIfAborted();
    this._resolvedSpecs = specs;
    await this._openSocketAndSubscribe(session);
  }

  async _fetchCapabilities(signal = this.connectionSession.signal): Promise<void> {
    let json: AnyRecord | null = null;
    try {
      json = await requestJson(`${this._httpBaseUrl}/api/capabilities`, { signal });
    } catch (err) {
      // /api/capabilities is only available in Web API v2+ (XP 12.1.4+).
      // Phase 1 targets XP 12.1.1+, so a 404/endpoint miss should not block v1.
      const message = err instanceof Error ? err.message : String(err);
      const missingCapabilities = message.includes('HTTP 404') || message.includes('HTTP 400');
      if (!missingCapabilities) throw err;
    }

    signal.throwIfAborted();
    const versions = Array.isArray(json?.api?.versions)
      ? json.api.versions
      : Array.isArray(json?.data?.api?.versions)
        ? json.data.api.versions
        : [];

    const advertisedVersions = versions
      .map((version) => String(version).trim().toLowerCase())
      .filter((version) => /^v\d+$/.test(version))
      .sort((left, right) => Number(right.slice(1)) - Number(left.slice(1)));
    // A newer version may change these contracts. Use one only when X-Plane offers nothing else.
    this._apiVersion = advertisedVersions.find((version) => Number(version.slice(1)) <= LATEST_SUPPORTED_API_VERSION)
      || advertisedVersions.at(-1) || 'v1';
    this._restBaseUrl = `${this._httpBaseUrl}/api/${this._apiVersion}`;
    this._wsUrl = `ws://${this._host}:${this._port}/api/${this._apiVersion}`;

    this._capabilitiesInfo = {
      apiVersions: versions,
      xplaneVersion: json?.['x-plane']?.version || json?.data?.['x-plane']?.version || null,
    };
    this._available = true;
  }

  private async fetchExactDatarefs(names: string[], signal: AbortSignal): Promise<AnyRecord[]> {
    const query = names.map((name) => `filter[name]=${encodeURIComponent(name)}`).join('&');
    const json = await requestJson(`${this._restBaseUrl}/datarefs?${query}`, { signal });
    return Array.isArray(json?.data) ? json.data : [];
  }

  async _resolveDatarefs(signal = this.connectionSession.signal): Promise<ResolvedDatarefSpec[]> {
    const names = DATAREF_SPECS.flatMap((spec) => [spec.path, ...(spec.fallbackPaths || [])]);

    let items: AnyRecord[];
    try {
      items = await this.fetchExactDatarefs(names, signal);
    } catch (error) {
      if (!(error instanceof XPlaneHttpError) || error.status !== 404) throw error;

      // Before the first flight every filtered name returns 404. A count
      // distinguishes an empty simulator from one missing optional datarefs.
      const inventory = await requestJson(`${this._restBaseUrl}/datarefs/count`, { signal }).catch(countError => {
        if (countError instanceof XPlaneHttpError && countError.status === 404) return null;
        throw countError;
      });
      if (inventory?.data === 0) throw new Error('Waiting for X-Plane to load its first flight.');

      // The official API permits a 404 for a name that is not registered.
      // Retry names separately so an absent optional dataref (or one side of a
      // version fallback) cannot prevent the provider from connecting.
      const results: AnyRecord[][] = [];
      const lookupBatchSize = 6;
      for (let index = 0; index < names.length; index += lookupBatchSize) {
        const lookupBatch = names.slice(index, index + lookupBatchSize);
        const batchResults = await Promise.all(lookupBatch.map(async (name) => {
          try {
            return await this.fetchExactDatarefs([name], signal);
          } catch (singleError) {
            if (singleError instanceof XPlaneHttpError && singleError.status === 404) return [];
            throw singleError;
          }
        }));
        results.push(...batchResults);
      }
      items = results.flat();
    }
    const byName = new Map(items.map((item) => [item?.name || item?.attributes?.name, item]));

    const resolved: ResolvedDatarefSpec[] = [];
    const missing: string[] = [];

    for (const spec of DATAREF_SPECS) {
      const candidatePaths = [spec.path, ...(spec.fallbackPaths || [])];
      const resolvedPath = candidatePaths.find((candidate) => {
        const candidateItem = byName.get(candidate);
        return Number.isFinite(Number(candidateItem?.id ?? candidateItem?.attributes?.id));
      });
      const item = resolvedPath ? byName.get(resolvedPath) : null;
      const id = Number(item?.id ?? item?.attributes?.id);
      if (!Number.isFinite(id)) {
        if (spec.required !== false) {
          missing.push(spec.path);
        }
        continue;
      }
      resolved.push({ ...spec, path: resolvedPath as string, id });
    }

    if (missing.length > 0) {
      throw new Error(`Missing required datarefs: ${missing.join(', ')}`);
    }

    return resolved;
  }

  _openSocketAndSubscribe(session = this.connectionSession.signal): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      if (this._stopped || session.aborted) {
        reject(new Error('Provider stopped'));
        return;
      }

      let settled = false;
      const ws = new WebSocket(this._wsUrl);
      let subscribeReqId: number;
      let unsubscribeReqId: number | null = null;
      let handshake: AbortSignal | null = null;
      const cancelHandshake = () => fail(new Error('X-Plane subscription interrupted'));
      const beginHandshake = () => {
        handshake = AbortSignal.any([session, AbortSignal.timeout(HTTP_TIMEOUT_MS)]);
        handshake.addEventListener('abort', cancelHandshake, { once: true });
      };
      const endHandshake = () => {
        handshake?.removeEventListener('abort', cancelHandshake);
        handshake = null;
      };

      const fail = (err: Error): void => {
        endHandshake();
        if (settled) {
          ws.close(); // Recover a failed refresh through the normal reconnect path.
          return;
        }
        settled = true;
        try {
          ws.removeAllListeners();
          // Closing a socket while it is still connecting emits an error.
          ws.on('error', () => {});
          ws.close();
        } catch {}
        reject(err);
      };
      const subscribe = () => {
        subscribeReqId = this._nextReqId++;
        const payload = {
          req_id: subscribeReqId,
          type: 'dataref_subscribe_values',
          params: {
            datarefs: this._resolvedSpecs.map((spec) => {
              const dataref: { id: number; index?: number[] } = { id: spec.id };
              if (typeof spec.index !== 'undefined') dataref.index = spec.index;
              return dataref;
            }),
          },
        };

        try {
          ws.send(JSON.stringify(payload));
        } catch (err) {
          fail(err instanceof Error ? err : new Error(String(err)));
        }
      };
      beginHandshake();
      ws.on('open', subscribe);

      ws.on('message', (raw) => {
        let message: AnyRecord;
        try {
          message = JSON.parse(raw.toString());
        } catch (err) {
          const errorMessage = err instanceof Error ? err.message : String(err);
          if (!settled) fail(new Error(`Invalid WS message: ${errorMessage}`));
          return;
        }

        if (message?.type === 'result' && unsubscribeReqId !== null && message.req_id === unsubscribeReqId) {
          unsubscribeReqId = null;
          if (message.success === true) subscribe();
          else fail(new Error('X-Plane could not renew the telemetry subscription'));
          return;
        }
        if (message?.type === 'result' && message.req_id === subscribeReqId) {
          if (message.success !== true) {
            fail(new Error(message.error_message || message.error_code || 'Subscription failed'));
            return;
          }

          endHandshake();
          if (settled) return;
          this._ws = ws;
          this._available = true;
          this.setConnected(true);
          settled = true;
          // A restarted simulator may have enabled or reordered scenery packs.
          void this.scenery?.ensureLoaded?.(true);
          resolve();
          return;
        }

        if (this._ws === ws && message?.type === 'dataref_update_values') {
          const needsSnapshot = this._applyUpdate(message.data);
          if (needsSnapshot && !handshake) {
            // Later messages contain only changes. A new subscription recovers
            // readings whose values happen to match the previous aircraft.
            beginHandshake();
            unsubscribeReqId = this._nextReqId++;
            try {
              ws.send(JSON.stringify({ req_id: unsubscribeReqId, type: 'dataref_unsubscribe_values', params: { datarefs: 'all' } }));
            } catch (err) {
              fail(err instanceof Error ? err : new Error(String(err)));
            }
          }
        }
      });

      ws.on('error', (err) => {
        if (!settled) {
          fail(err instanceof Error ? err : new Error(String(err)));
          return;
        }
        const errorMessage = err instanceof Error ? err.message : String(err);
        console.warn(`[XPlaneTelemetry] WebSocket error: ${errorMessage}`);
      });

      ws.on('close', () => {
        endHandshake();
        this._ws = null;
        this._resetConnectionState();
        if (!settled) {
          fail(new Error('WebSocket closed before subscription completed'));
          return;
        }
        if (!this._stopped) {
          this._scheduleReconnect();
        }
      });
    });
  }

  _applyUpdate(data: Record<string, unknown> | null | undefined): boolean {
    if (!data || typeof data !== 'object') return false;

    const update: Record<string, unknown> = {};
    for (const spec of this._resolvedSpecs) {
      const rawValue = data[String(spec.id)];
      if (typeof rawValue === 'undefined') continue;
      update[spec.key] = spec.stringData ? decodeStringDataValue(rawValue) : rawValue;
    }
    const aircraftChanged = 'aircraftAcfRelativePath' in update && 'aircraftAcfRelativePath' in this._data
      && normalizeXplanePath(update.aircraftAcfRelativePath) !== normalizeXplanePath(this._data.aircraftAcfRelativePath);
    if (aircraftChanged) this._data = update;
    else Object.assign(this._data, update);
    if (toBoolOrNull(this._data.paused) !== false || toBoolOrNull(this._data.inReplay) !== false) {
      this.liveControlSession?.abort();
      this.liveControlSession = null;
    } else {
      this.liveControlSession ??= new AbortController();
    }
    this._maybeEmitAircraftChanged(buildXplaneAircraftIdentity(this._data));
    return aircraftChanged && Object.keys(update).length < this._resolvedSpecs.length;
  }

  _resetConnectionState(): void {
    this.retireControlSession();
    this.liveControlSession?.abort();
    this.liveControlSession = null;
    this._lastAircraftIdentity = null;
    this._lastAircraftIdentityKey = '';
    this._available = false;
    this._resolvedSpecs = [];
    this._data = Object.create(null);
    this.setConnected(false);
  }
}

module.exports = { XPlaneTelemetryProvider };

export {};
