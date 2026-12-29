import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import {
  readStorageJson,
  readStorageValue,
  removeStorageValue,
  writeStorageJson,
  writeStorageValue,
} from '../../../app/browser-environment.js';

const STORAGE_KEY_PLAN = 'ff_flightPlan';
const STORAGE_KEY_CLEAR = 'ff_simbriefClear';
const STORAGE_KEY_USERNAME = 'ff_simbriefUsername';
const CLEARED_PLAN = { type: 'flightPlan', cleared: true, username: '' };

function sameDispatch(first, second) {
  return first && first.fetchedAt === second.fetchedAt && first.username === second.username;
}

function fmtEte(sec) {
  if (!sec || !Number.isFinite(sec)) return '--';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return h > 0 ? `${h} h ${m} min` : `${m} min`;
}

function fmtFuel(value, units = 'lbs') {
  if (value === null || value === undefined || !Number.isFinite(value)) return '--';
  return `${Math.round(value).toLocaleString()} ${units}`;
}

function fmtFetchedAt(ts) {
  if (!ts) return '';
  try {
    const date = new Date(ts);
    const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    return `Fetched ${day} ${date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  } catch {
    return '';
  }
}

function displayValue(value) {
  return value !== null && value !== undefined && value !== '' ? String(value) : '--';
}

function finiteNumber(value) {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function textValue(value) {
  return typeof value === 'string' || Number.isFinite(value) ? String(value).trim() || null : null;
}

function weatherReportValue(value, depth = 0) {
  if (value && typeof value === 'object') {
    if (depth >= 3) return null;
    const reports = Object.values(value).map(item => weatherReportValue(item, depth + 1)).filter(Boolean);
    return reports.length ? reports.join('\n') : null;
  }
  return textValue(value);
}

function normalizeCollection(value) {
  if (!value || typeof value !== 'object') return [];
  return Object.values(value).filter((item) => item && typeof item === 'object' && !Array.isArray(item));
}

function normalizeScalarFields(value) {
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value)
    .filter(([, fieldValue]) => ['string', 'number'].includes(typeof fieldValue) && String(fieldValue) !== '')
    .map(([key, fieldValue]) => ({ key, value: String(fieldValue) }));
}

function normalizeNavlog(navlog) {
  const source = navlog?.fix || navlog?.waypoints || navlog;
  return normalizeCollection(source).map((fix) => ({
    ident: textValue(fix.ident || fix.name || fix.icao_code),
    type: textValue(fix.type),
    altitude: finiteNumber(fix.altitude_feet ?? fix.altitude),
    windDirection: finiteNumber(fix.wind_dir ?? fix.wind_direction),
    windSpeed: finiteNumber(fix.wind_spd ?? fix.wind_speed),
    temperature: finiteNumber(fix.oat ?? fix.temperature),
    distance: finiteNumber(fix.distance),
    legTime: finiteNumber(fix.time_leg ?? fix.leg_time),
    fuelRemaining: finiteNumber(fix.fuel_plan_onboard ?? fix.fuel_remaining),
  })).filter((fix) => fix.ident);
}

function normalizeTlrSection(section) {
  if (!section || typeof section !== 'object') return null;
  const conditions = section.conditions && typeof section.conditions === 'object' ? section.conditions : {};
  const runwaySource = section.runway || section.runways;
  const runways = normalizeCollection(runwaySource);
  if (!runways.length && runwaySource && typeof runwaySource === 'object') runways.push(runwaySource);
  return {
    conditions: normalizeScalarFields(conditions),
    runways: runways.map(normalizeScalarFields),
    distanceReports: [
      { condition: 'dry', fields: normalizeScalarFields(section.distance_dry) },
      { condition: 'wet', fields: normalizeScalarFields(section.distance_wet) },
    ].filter((report) => report.fields.length),
  };
}

function normalizeRunwayValue(value) {
  const normalized = textValue(value)?.toUpperCase().replace(/^RWY\s+/i, '');
  if (!normalized || normalized === '0' || normalized === 'NONE' || normalized === 'N/A' || normalized === '--') {
    return null;
  }
  return /^[A-Z0-9-]{1,12}$/.test(normalized) ? normalized : null;
}

/** SimBrief writes an empty ident when no SID, STAR or transition is planned. */
function normalizeProcedureValue(value) {
  const normalized = textValue(value)?.toUpperCase();
  if (!normalized || ['0', 'NONE', 'N/A', '--', 'DCT'].includes(normalized)) return null;
  return /^[A-Z0-9]{1,10}$/.test(normalized) ? normalized : null;
}

function firstRunwayValue(...values) {
  for (const value of values) {
    const runway = normalizeRunwayValue(value);
    if (runway) return runway;
  }
  return null;
}

function normalizeOfp(ofp, username) {
  if (!ofp || typeof ofp !== 'object' || Array.isArray(ofp)) return null;
  const airport = value => typeof value === 'string' && /^[A-Za-z0-9]{3,7}$/.test(value.trim())
    ? value.trim().toUpperCase() : null;
  const departure = airport(ofp.origin?.icao_code);
  const arrival = airport(ofp.destination?.icao_code);
  if (!departure || !arrival) return null;

  const general = ofp.general || {};
  const origin = ofp.origin || {};
  const destination = ofp.destination || {};
  const alternate = ofp.alternate || {};
  const aircraft = ofp.aircraft || {};
  const times = ofp.times || {};
  const atc = ofp.atc || {};
  const weather = ofp.weather || {};
  const params = ofp.params || {};

  const units = textValue(params.units)?.toLowerCase();
  const weightUnit = ['kg', 'kgs'].includes(units) ? 'kg' : ['lb', 'lbs'].includes(units) ? 'lbs' : null;
  const fuel = weightUnit && ofp.fuel || {};
  const weights = weightUnit && ofp.weights || {};
  const feet = finiteNumber(general.initial_altitude);
  const level = textValue(general.initial_altitude);
  const cruiseAltFl = feet !== null ? `FL${Math.round(feet / 100)}` : /^FL\d{1,3}$/.test(level) ? level : null;

  return {
    username: String(username || ''),
    fetchedAt: Date.now(),
    origin: departure,
    originName: textValue(origin.name),
    departureRunway: firstRunwayValue(
      origin.plan_rwy,
      origin.runway,
      origin.rwy,
      general.origin_runway,
      general.departure_runway,
      general.dep_runway,
      general.dep_rwy,
      atc.dep_runway,
      atc.dep_rwy,
    ),
    destination: arrival,
    destinationName: textValue(destination.name),
    arrivalRunway: firstRunwayValue(
      destination.plan_rwy,
      destination.runway,
      destination.rwy,
      general.destination_runway,
      general.arrival_runway,
      general.arr_runway,
      general.arr_rwy,
      atc.arr_runway,
      atc.arr_rwy,
    ),
    procedures: {
      sid: normalizeProcedureValue(general.sid_ident),
      sidTransition: normalizeProcedureValue(general.sid_trans),
      star: normalizeProcedureValue(general.star_ident),
      starTransition: normalizeProcedureValue(general.star_trans),
    },
    alternate: airport(alternate.icao_code),
    aircraft: textValue(aircraft.icaocode)?.toUpperCase() || null,
    aircraftName: textValue(aircraft.name),
    callsign: textValue(atc.callsign)?.toUpperCase() || null,
    flightNumber: textValue(general.flight_number)?.toUpperCase() || null,
    route: textValue(general.route),
    cruiseAltFl,
    cruiseMach: textValue(general.cruise_mach),
    eteSeconds: finiteNumber(times.est_time_enroute),
    fuelLbs: finiteNumber(fuel.plan_ramp),
    costIndex: finiteNumber(general.costindex),
    weightUnit,
    registration: textValue(aircraft.reg),
    airac: textValue(params.airac),
    generatedAt: finiteNumber(params.time_generated),
    scheduledOut: finiteNumber(times.sched_out),
    scheduledOff: finiteNumber(times.sched_off),
    scheduledOn: finiteNumber(times.sched_on),
    scheduledIn: finiteNumber(times.sched_in),
    estimatedOut: finiteNumber(times.est_out),
    estimatedOff: finiteNumber(times.est_off),
    estimatedOn: finiteNumber(times.est_on),
    estimatedIn: finiteNumber(times.est_in),
    blockSeconds: finiteNumber(times.est_block ?? times.sched_block),
    taxiOutSeconds: finiteNumber(times.taxi_out),
    taxiInSeconds: finiteNumber(times.taxi_in),
    enduranceSeconds: finiteNumber(times.endurance),
    fuel: {
      taxi: finiteNumber(fuel.taxi),
      trip: finiteNumber(fuel.enroute_burn),
      contingency: finiteNumber(fuel.contingency),
      alternate: finiteNumber(fuel.alternate_burn),
      reserve: finiteNumber(fuel.reserve),
      extra: finiteNumber(fuel.extra),
      takeoff: finiteNumber(fuel.plan_takeoff),
      landing: finiteNumber(fuel.plan_landing),
    },
    weights: {
      passengers: finiteNumber(weights.pax_count ?? general.passengers),
      cargo: finiteNumber(weights.cargo),
      payload: finiteNumber(weights.payload),
      zeroFuel: finiteNumber(weights.est_zfw),
      ramp: finiteNumber(weights.est_ramp),
      takeoff: finiteNumber(weights.est_tow),
      landing: finiteNumber(weights.est_ldw),
      maxTakeoff: finiteNumber(weights.max_tow),
      maxLanding: finiteNumber(weights.max_ldw),
    },
    performance: {
      averageWindComponent: finiteNumber(general.avg_wind_comp),
      averageWindDirection: finiteNumber(general.avg_wind_dir),
      averageWindSpeed: finiteNumber(general.avg_wind_spd),
      routeDistance: finiteNumber(general.route_distance),
      airDistance: finiteNumber(general.air_distance),
      greatCircleDistance: finiteNumber(general.gc_distance),
      cruiseTas: finiteNumber(general.cruise_tas),
      stepClimbs: textValue(general.stepclimb_string || general.step_climbs),
    },
    weather: {
      originMetar: textValue(weather.orig_metar),
      originTaf: textValue(weather.orig_taf),
      destinationMetar: textValue(weather.dest_metar),
      destinationTaf: textValue(weather.dest_taf),
      alternateMetar: textValue(weather.altn_metar),
      alternateTaf: textValue(weather.altn_taf),
      etopsMetar: weatherReportValue(weather.etops_metar),
      etopsTaf: weatherReportValue(weather.etops_taf),
    },
    navlog: normalizeNavlog(ofp.navlog),
    icaoFlightPlan: textValue(atc.flightplan_text),
    tlr: {
      takeoff: normalizeTlrSection(ofp.tlr?.takeoff),
      landing: normalizeTlrSection(ofp.tlr?.landing),
    },
  };
}

export const useSimbriefStore = defineStore('simbrief', () => {
  const username = ref('');
  const plan = ref(null);
  const status = ref('');
  const statusIsError = ref(false);
  const error = ref('');
  const fetchInProgress = ref(false);
  const routeClearCount = ref(0);
  const copyLabel = ref('Copy');
  const relayActionBound = ref(false);
  const copyRouteActionBound = ref(false);
  const backendHttpBase = ref('');
  let relayPlanAction = null;
  let copyRouteAction = null;
  let getBackendHttpBaseAction = null;
  let fetchSimbriefAction = null;
  let backendInstanceId = null;
  let fullControl = null;
  let pendingRelay = null;
  let activeFetch = null;

  const statusTone = computed(() => (statusIsError.value ? 'danger' : 'muted'));
  const fetchedAtLabel = computed(() => fmtFetchedAt(plan.value?.fetchedAt));
  const alternateLabel = computed(() => displayValue(plan.value?.alternate || 'None'));
  const cruiseLabel = computed(() => displayValue([
    plan.value?.cruiseAltFl,
    plan.value?.cruiseMach ? `M${plan.value.cruiseMach}` : null,
  ].filter(Boolean).join(' / ')));
  const eteLabel = computed(() => fmtEte(plan.value?.eteSeconds));
  const fuelLabel = computed(() => fmtFuel(plan.value?.fuelLbs, plan.value?.weightUnit));

  function setStatus(message, isError = false) {
    status.value = message || '';
    statusIsError.value = isError === true;
  }

  function cacheActivePlan() {
    if (backendInstanceId && plan.value) {
      writeStorageJson(STORAGE_KEY_PLAN, {
        backendInstanceId,
        plan: plan.value,
        awaitingRelay: fullControl === true && !!sameDispatch(pendingRelay, plan.value),
      });
    }
  }

  // A desktop Clear waits for the backend echo. A phone Clear is device-local.
  // Only remember the choice and its owning run, never the discarded route.
  function rememberClear() {
    if (backendInstanceId) writeStorageJson(STORAGE_KEY_CLEAR, { backendInstanceId, fullControl });
  }

  function resetBriefing() {
    activeFetch?.abort();
    activeFetch = null;
    fetchInProgress.value = false;
    plan.value = null;
    error.value = '';
    copyLabel.value = 'Copy';
    setStatus('');
  }

  function normalizeBackendHttpBase(value) {
    return typeof value === 'string' ? value.trim().replace(/\/+$/, '') : '';
  }

  function resolveBackendHttpBase() {
    let nextBase = '';
    if (typeof getBackendHttpBaseAction === 'function') {
      try {
        nextBase = normalizeBackendHttpBase(getBackendHttpBaseAction());
      } catch {
        nextBase = '';
      }
    }
    if (!nextBase) {
      nextBase = normalizeBackendHttpBase(backendHttpBase.value);
    }
    backendHttpBase.value = nextBase;
    return nextBase;
  }

  function sendPendingRelay() {
    if (!pendingRelay || typeof relayPlanAction !== 'function') return false;
    try {
      return relayPlanAction({ ...pendingRelay, type: 'flightPlan' }) !== false;
    } catch {
      return false;
    }
  }

  function relayPlan(nextPlan = plan.value) {
    if (!nextPlan) return false;
    pendingRelay = fullControl === false ? null : nextPlan;
    cacheActivePlan();
    return sendPendingRelay();
  }

  async function fetchOfpJson(sanitizedUsername, signal) {
    const httpBase = resolveBackendHttpBase();
    try {
      const response = await fetch(`${httpBase}/api/simbrief?username=${encodeURIComponent(sanitizedUsername)}`, { signal });
      const body = await response.json();
      return {
        ok: response.ok && body?.ok !== false,
        status: response.status,
        body,
      };
    } catch (fetchError) {
      if (signal.aborted) throw fetchError;
      if (typeof fetchSimbriefAction !== 'function') {
        throw new Error(`Could not reach FlightFabric backend at ${httpBase || 'the configured HTTP server'}: ${fetchError.message}`);
      }
      const result = await fetchSimbriefAction(sanitizedUsername);
      const body = result?.body && typeof result.body === 'object'
        ? result.body
        : { ok: result?.ok === true, error: result?.error || 'Electron SimBrief fetch failed' };
      return {
        ok: result?.ok === true && body?.ok !== false,
        status: Number(result?.status) || 0,
        body,
      };
    }
  }

  function restore() {
    const savedUsername = readStorageValue(STORAGE_KEY_USERNAME, { fallback: '' });
    if (savedUsername) username.value = savedUsername;

    // Older versions persisted a plan without recording which run owned it.
    const saved = readStorageJson(STORAGE_KEY_PLAN);
    if (!saved?.backendInstanceId) removeStorageValue(STORAGE_KEY_PLAN);
  }

  function connectSession(instanceId, canPublish) {
    fullControl = canPublish;
    if (instanceId && instanceId !== backendInstanceId) {
      if (backendInstanceId) {
        pendingRelay = null;
        resetBriefing();
        routeClearCount.value = 0;
      }
      backendInstanceId = instanceId;
      const cleared = readStorageJson(STORAGE_KEY_CLEAR);
      if (cleared?.backendInstanceId === instanceId && cleared.fullControl === fullControl && !pendingRelay && !plan.value) {
        routeClearCount.value++;
        if (fullControl) pendingRelay = CLEARED_PLAN;
      } else if (cleared) {
        removeStorageValue(STORAGE_KEY_CLEAR);
      }
      const saved = readStorageJson(STORAGE_KEY_PLAN);
      if (saved?.backendInstanceId !== instanceId) removeStorageValue(STORAGE_KEY_PLAN);
      else if (!plan.value && !pendingRelay && !routeClearCount.value && saved.plan) {
        plan.value = saved.plan;
        if (saved.awaitingRelay === true) pendingRelay = saved.plan;
        setStatus(fmtFetchedAt(saved.plan.fetchedAt));
      }
    }
    if (!pendingRelay) return;
    if (pendingRelay.cleared) rememberClear();
    else cacheActivePlan();
    if (fullControl) sendPendingRelay();
    else pendingRelay = null;
  }

  function receiveSharedPlan(message) {
    // requestState can arrive before the echo of a fetch or Clear made offline.
    if (pendingRelay) {
      const acknowledged = pendingRelay.cleared ? message.cleared : sameDispatch(pendingRelay, message);
      if (!acknowledged) return false;
      pendingRelay = null;
      if (!message.cleared) cacheActivePlan();
    }
    if (message.cleared) {
      if (plan.value) resetBriefing();
      removeStorageValue(STORAGE_KEY_PLAN);
      removeStorageValue(STORAGE_KEY_CLEAR);
    } else if (message.username && !sameDispatch(plan.value, message)) {
      plan.value = message;
      routeClearCount.value = 0;
      error.value = '';
      copyLabel.value = 'Copy';
      setStatus(fmtFetchedAt(message.fetchedAt));
      cacheActivePlan();
    }
    return true;
  }

  async function fetchOfp() {
    if (fetchInProgress.value) return;

    const sanitizedUsername = username.value.trim().replace(/[^A-Za-z0-9_-]/g, '');
    if (!sanitizedUsername) {
      setStatus('Enter your SimBrief username or pilot ID.', true);
      return;
    }

    writeStorageValue(STORAGE_KEY_USERNAME, sanitizedUsername);

    const request = new AbortController();
    activeFetch = request;
    fetchInProgress.value = true;
    setStatus('Contacting SimBrief...', false);
    error.value = '';

    try {
      const { ok, body } = await fetchOfpJson(sanitizedUsername, request.signal);
      if (activeFetch !== request) return;

      if (!ok || body?.ok !== true) {
        error.value = typeof body?.error === 'string' ? body.error : 'Unexpected SimBrief response. Try again later.';
        setStatus('', false);
        return;
      }

      const nextPlan = normalizeOfp(body.ofp, sanitizedUsername);
      if (!nextPlan) {
        error.value = plan.value
          ? 'SimBrief returned an unrecognised flight plan. The previous plan is still loaded.'
          : 'SimBrief returned an unrecognised flight plan. No plan was loaded.';
        setStatus('', false);
        return;
      }

      plan.value = nextPlan;
      routeClearCount.value = 0;
      removeStorageValue(STORAGE_KEY_CLEAR);
      copyLabel.value = 'Copy';
      relayPlan(nextPlan);
      setStatus('OFP loaded successfully.', false);
    } catch (err) {
      if (activeFetch !== request) return;
      error.value = `Network error: ${err.message}`;
      setStatus('', false);
    } finally {
      if (activeFetch === request) {
        activeFetch = null;
        fetchInProgress.value = false;
      }
    }
  }

  function clearOfp() {
    routeClearCount.value++;
    resetBriefing();
    removeStorageValue(STORAGE_KEY_PLAN);
    rememberClear();
    setStatus('Flight plan cleared.', false);
    return relayPlan(CLEARED_PLAN);
  }

  async function copyRoute() {
    const copiedPlan = plan.value;
    const route = plan.value?.route || '';
    if (!route || typeof copyRouteAction !== 'function') return false;
    try {
      const copied = await copyRouteAction(route);
      if (copied === false || copiedPlan !== plan.value) return false;
      copyLabel.value = 'Copied!';
      globalThis.setTimeout(() => { if (copiedPlan === plan.value) copyLabel.value = 'Copy'; }, 2000);
      return true;
    } catch {
      return false;
    }
  }

  function bindRuntime({
    sendMessage = null,
    httpBase = '',
    getHttpBase = null,
    copyRouteText = null,
    fetchSimbrief = null,
  } = {}) {
    relayPlanAction = typeof sendMessage === 'function' ? sendMessage : null;
    copyRouteAction = typeof copyRouteText === 'function' ? copyRouteText : null;
    getBackendHttpBaseAction = typeof getHttpBase === 'function' ? getHttpBase : null;
    fetchSimbriefAction = typeof fetchSimbrief === 'function' ? fetchSimbrief : null;
    relayActionBound.value = relayPlanAction != null;
    copyRouteActionBound.value = copyRouteAction != null;
    backendHttpBase.value = normalizeBackendHttpBase(httpBase);
    if (getBackendHttpBaseAction) {
      resolveBackendHttpBase();
    }
  }

  return {
    alternateLabel,
    backendHttpBase,
    bindRuntime,
    clearOfp,
    connectSession,
    copyLabel,
    copyRouteActionBound,
    copyRoute,
    cruiseLabel,
    displayValue,
    fmtEte,
    fmtFuel,
    error,
    eteLabel,
    fetchedAtLabel,
    fetchInProgress,
    fetchOfp,
    fuelLabel,
    plan,
    relayActionBound,
    relayPlan,
    receiveSharedPlan,
    restore,
    routeClearCount,
    status,
    statusTone,
    username,
  };
});
