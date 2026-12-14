import { emitLandingReceived } from '../app/runtime-signals.js';
import { approachProfileApi } from './approach-profile-renderer.js';
import { gradeHex, gradeSeverity } from './scoring.js';
import { buildLandingDetailSections } from '../timeline/landing-detail.js';
import { VIOLATION_RULE } from '../timeline/constants.js';
import {
  HIDDEN_STABILITY_METRICS,
  getStabilityContextSummary,
  getStabilityMetricPresentation,
} from './stability-context.js';


const RETIRED_STABILITY_FAILURES = new Set(['spoilers_moved_after_gate']);

function normalizeGateFailures(value) {
  if (Array.isArray(value)) {
    return value
      .map(String)
      .map((failure) => failure.trim())
      .filter((failure) => failure && !RETIRED_STABILITY_FAILURES.has(failure));
  }
  if (typeof value === 'string' && value.trim()) {
    return value
      .split('|')
      .map((failure) => failure.trim())
      .filter((failure) => failure && !RETIRED_STABILITY_FAILURES.has(failure));
  }
  return [];
}

function normalizeUltimateStability(value, { preserveEmpty = false } = {}) {
  if (!value || typeof value !== 'object') return null;

  const score = value.score != null ? Number(value.score) : NaN;
  const samples = value.samples != null ? Number(value.samples) : NaN;
  const gateFailures = normalizeGateFailures(value.gateFailures);
  const breakdown = value.breakdown && typeof value.breakdown === 'object'
    ? value.breakdown
    : null;
  const scoringContext = value.scoringContext && typeof value.scoringContext === 'object'
    ? value.scoringContext
    : null;
  const gateStable = value.gateStable === true || value.gateStable === false
    ? value.gateStable
    : null;
  const verdict = typeof (value.verdict ?? value.stabilityVerdict) === 'string'
    ? String(value.verdict ?? value.stabilityVerdict).trim().toLowerCase()
    : null;

  const hasData = Number.isFinite(score)
    || Number.isFinite(samples)
    || gateStable !== null
    || Boolean(verdict)
    || gateFailures.length > 0
    || Boolean(breakdown)
    || Boolean(scoringContext);
  if (!hasData && !preserveEmpty) return null;

  return {
    score: Number.isFinite(score) ? score : null,
    samples: Number.isFinite(samples) ? samples : null,
    gateStable,
    ...(verdict ? { verdict } : {}),
    gateFailures,
    ...(breakdown ? { breakdown } : {}),
    ...(scoringContext ? { scoringContext } : {}),
  };
}

function mergeLandingMessageUltimateStability(msg, fallbackUltimateStability) {
  if (!msg || typeof msg !== 'object') return msg;

  const hasCurrentValue = Object.prototype.hasOwnProperty.call(msg, 'ultimateStability');
  if (hasCurrentValue && (msg.ultimateStability === null || typeof msg.ultimateStability !== 'object')) {
    return msg;
  }

  const currentSource = msg.ultimateStability;
  const current = normalizeUltimateStability(currentSource, { preserveEmpty: true });
  const fallback = normalizeUltimateStability(fallbackUltimateStability);
  if (!fallback) return msg;

  const hasCurrentField = (...keys) => Boolean(currentSource)
    && keys.some((key) => Object.prototype.hasOwnProperty.call(currentSource, key));
  const verdict = hasCurrentField('verdict', 'stabilityVerdict')
    ? current?.verdict ?? null
    : fallback.verdict ?? null;
  const breakdown = hasCurrentField('breakdown')
    ? current?.breakdown ?? null
    : fallback.breakdown ?? null;
  const scoringContext = hasCurrentField('scoringContext')
    ? current?.scoringContext ?? null
    : fallback.scoringContext ?? null;

  return {
    ...msg,
    ultimateStability: {
      score: hasCurrentField('score') ? current?.score ?? null : fallback.score,
      samples: hasCurrentField('samples') ? current?.samples ?? null : fallback.samples,
      gateStable: hasCurrentField('gateStable') ? current?.gateStable ?? null : fallback.gateStable,
      ...(verdict ? { verdict } : {}),
      gateFailures: hasCurrentField('gateFailures')
        ? current?.gateFailures ?? []
        : fallback.gateFailures,
      ...(breakdown ? { breakdown } : {}),
      ...(scoringContext ? { scoringContext } : {}),
    },
  };
}

function replaceLandingMessageUltimateStability(msg, ultimateStability) {
  if (!msg || typeof msg !== 'object') return msg;

  return {
    ...msg,
    ultimateStability: normalizeUltimateStability(ultimateStability, { preserveEmpty: true }),
  };
}

function createLandingCardRenderer({
  getLandingStore = () => null,
  getPendingUltimateStability = () => null,
  setLastLandingData = () => {},
  getFlightUpsetCount = () => 0,
  updateDataLandingPreview = () => {},
  renderStabilityBreakdown = () => {},
  renderApproachProfile = () => {},
}) {
  function renderInflightSummary(flightSummary) {
    getLandingStore()?.setInflightSummary?.(flightSummary || null);
  }

  function renderLandingCard(msg, { source = 'live' } = {}) {
    const landingStore = getLandingStore();
    if (!landingStore) return null;

    const pendingUltimateStability = getPendingUltimateStability();
    const cardMsg = mergeLandingMessageUltimateStability(msg, pendingUltimateStability);
    if (cardMsg.final) setLastLandingData(cardMsg);

    updateDataLandingPreview(cardMsg);
    landingStore.applyLandingCardMessage?.(cardMsg, {
      flightUpsetCount: getFlightUpsetCount(),
    });

    emitLandingReceived({
      source,
      final: cardMsg?.final === true,
      grade: cardMsg?.grade || '',
      vsFpm: cardMsg?.vs_fpm ?? null,
    });

    const stabilityDetails = pendingUltimateStability || cardMsg.ultimateStability || {};
    renderStabilityBreakdown(stabilityDetails);

    const profileDetails = pendingUltimateStability?.approachProfile?.length > 0
      ? pendingUltimateStability
      : (cardMsg.approachProfile?.length > 0 ? cardMsg : { approachProfile: [] });
    renderApproachProfile(profileDetails, cardMsg);

    renderInflightSummary(cardMsg.flightSummary || null);
    return cardMsg;
  }

  function clearLandingCard() {
    getLandingStore()?.resetLandingCard?.();
  }

  return {
    renderLandingCard,
    renderInflightSummary,
    clearLandingCard,
  };
}

const STABILITY_METRIC_LABELS = {
  config_ok: 'Config',
  gear_ok: 'Gear',
  flaps_ok: 'Flaps',
  spoilers_ok: 'Spoilers (retired)',
  speed_ok: 'Airspeed',
  speed_trend_ok: 'Speed Trend',
  vs_ok: 'V/S',
  glidepath_ok: 'Path Rate',
  glideslope_ok: 'Glideslope',
  localizer_ok: 'Localizer',
  glidepath_below_ok: 'Path Rate (steep)',
  glidepath_above_ok: 'Path Rate (shallow)',
  thrust_ok: 'Thrust Changes',
  thrust_not_idle_ok: 'Idle thrust (retired)',
  thrust_stable_ok: 'Thrust Changes',
  pitch_ok: 'Pitch',
  bank_ok: 'Bank',
  lateral_offset_ok: 'Lateral Offset',
};

const STABILITY_METRIC_TOOLTIPS = {
  config_ok: 'Gear and flaps both pass. A config problem also caps the approach score.',
  gear_ok: 'Gear down at the 1,000 ft gate and unchanged after that',
  flaps_ok: 'Flaps more than 10% out (or any notch) at the gate and unchanged after that',
  spoilers_ok: 'Retired. Spoilers aren\'t scored',
  speed_ok: 'IAS within \u00b15 kt of your speed at the 1,000 ft gate, down to 50 ft AAL',
  speed_trend_ok: 'IAS changing by 2.5 kt/s or less, down to 50 ft AAL',
  vs_ok: 'Vertical speed between \u22121,000 and +200 fpm below the gate',
  glidepath_ok: 'Average V/S within 200 fpm of what a 3\u00b0 path needs, down to 50 ft AAL',
  glidepath_below_ok: 'Average V/S no more than 200 fpm steeper than the target path. Not your actual glideslope position',
  glidepath_above_ok: 'Average V/S no more than 200 fpm shallower than the target path. Not your actual glideslope position',
  thrust_ok: 'How much the throttles or engine power move',
  thrust_not_idle_ok: 'Retired idle thrust check, kept for CSV exports',
  thrust_stable_ok: 'Throttles or engine power moving 10 percentage points per second or less, from the gate to 50 ft AAL',
  pitch_ok: 'Pitch between \u22125\u00b0 and +15\u00b0 below the gate',
  bank_ok: 'Bank within 25\u00b0 either way below the gate',
  lateral_offset_ok: 'How far off the centerline you touched down. Only scored when the runway position is reliable',
};

const STABILITY_METRIC_DESCRIPTIONS = {
  config_ok: {
    desc: 'Gear and flaps checked together. It scores 100 only when both pass, otherwise 0. Gear or flaps not set at the gate caps your approach score at 60, and changing them after the gate caps it at 70.',
    criteria: 'Gear and flaps both at 100. A config problem caps the final score even if everything else was clean.',
  },
  gear_ok: {
    desc: 'Gear needs to be down at the 1,000 ft gate and stay that way until touchdown. How "down" is detected depends on what the aircraft reports, and some aircraft only report how far the gear is extended. It fails if the gear isn\'t down at the gate, or if the reading changes after the gate, for example a late retraction or a flickering reading.',
    criteria: 'Gear down at the 1,000 ft gate, with the same reading at every sample until touchdown.',
  },
  flaps_ok: {
    desc: 'Flaps need to be set for landing at the 1,000 ft gate and stay that way until touchdown. If the aircraft profile doesn\'t say which setting is for landing, anything more than 10% out, any notch, or no flap data at all counts as OK. Adding more flap on short final, even a normal Flap 30 to Flap Full, still counts as a change and fails this check.',
    criteria: 'Flaps out (more than 10%, any notch, or no data) at the 1,000 ft gate, with the same reading at every sample until touchdown.',
  },
  spoilers_ok: {
    desc: 'Retired. Spoiler data still shows in Systems and recordings, but it isn\'t part of the stability score.',
    criteria: 'Always 100%. Hidden from the debrief.',
  },
  speed_ok: {
    desc: 'Your IAS needs to stay close to your speed at the stability gate. The app uses your gate speed because it doesn\'t know your planned VREF or VAPP. Speed lost in the flare below 50 ft doesn\'t count, and missing IAS samples are skipped.',
    criteria: 'IAS within \u00b15 kt of your gate speed at every sample from the gate down to 50 ft AAL.',
  },
  speed_trend_ok: {
    desc: 'Even if your speed is in range, steadily speeding up or slowing down means the approach hasn\'t settled yet. Speed change is measured over each second so small data jitter doesn\'t look like a real change. Slowing down in the flare below 50 ft AAL doesn\'t count.',
    criteria: 'IAS changing by 2.5 kt/s or less over each second, from the gate down to 50 ft AAL.',
  },
  vs_ok: {
    desc: 'Vertical speed needs to stay in range below the gate. Missing V/S samples are skipped.',
    criteria: 'V/S between \u22121,000 and +200 fpm at every sample below the gate.',
  },
  glidepath_ok: {
    desc: 'Compares your average vertical speed each second with what the target path needs at your current groundspeed. It runs from the gate down to 50 ft AAL, so the flare isn\'t counted, and it\'s skipped below 30 kt groundspeed. It\'s an estimate, not your actual position on the ILS or PAPI.',
    criteria: 'Average V/S within 200 fpm of the target rate (about 5.31 \u00d7 groundspeed for a 3\u00b0 path), from the gate down to 50 ft AAL, at 30 kt groundspeed or more.',
  },
  glidepath_below_ok: {
    desc: 'Flags moments when you were coming down more than 200 fpm steeper than a 3\u00b0 path at your current groundspeed. It only looks at descent rate, so it can\'t tell whether you were actually below the glideslope or close to terrain.',
    criteria: 'Average V/S no more than 200 fpm steeper than the target rate, from the gate down to 50 ft AAL, at 30 kt groundspeed or more.',
  },
  glidepath_above_ok: {
    desc: 'Flags moments when you were coming down more than 200 fpm shallower than a 3\u00b0 path at your current groundspeed. It only looks at descent rate, so it can\'t tell whether you were actually above the glideslope or heading for a long landing.',
    criteria: 'Average V/S no more than 200 fpm shallower than the target rate, from the gate down to 50 ft AAL, at 30 kt groundspeed or more.',
  },
  thrust_ok: {
    desc: 'How much the throttles or engine power move from the gate down to 50 ft AAL. Throttle lever position is used when the aircraft reports it, otherwise engine power such as N1. The old idle thrust check is gone because real idle on many jets sits around 20%, not 0%.',
    criteria: 'Throttles or engine power moving 10 percentage points per second or less between samples, from the gate down to 50 ft AAL.',
  },
  thrust_not_idle_ok: {
    desc: 'Retired. This used to check whether engine power was above idle, but that isn\'t reliable across aircraft.',
    criteria: 'Always 100%. Kept only for CSV and debug data.',
  },
  thrust_stable_ok: {
    desc: 'Throttles or engine power shouldn\'t be hunting up and down on final. Throttle lever position is used when the aircraft reports it, otherwise engine power such as N1. A step or wobble faster than 10 percentage points per second fails. Power coming off below 50 ft AAL doesn\'t count.',
    criteria: 'Throttles or engine power moving 10 percentage points per second or less between samples, from the gate down to 50 ft AAL.',
  },
  pitch_ok: {
    desc: 'Pitch should stay in a normal range for an airliner approach. Unless the aircraft profile sets its own limits, anything below \u22125\u00b0 (diving) or above +15\u00b0 (very nose high, with a risk of a tail strike or stall) fails that sample.',
    criteria: 'Pitch between \u22125\u00b0 and +15\u00b0 at every sample below the gate.',
  },
  bank_ok: {
    desc: 'Wings should be roughly level on short final. The limit is 25\u00b0 either way. That\'s generous on purpose, so it only catches unusual lineup corrections, not a normal decrab or pattern turns near the gate.',
    criteria: 'Bank within 25\u00b0 either way at every sample below the gate.',
  },
  lateral_offset_ok: {
    desc: 'How far off the centerline you touched down, the same figure shown on the landing card. It only appears when the runway position is reliable; otherwise it\'s left out of the approach score.',
    criteria: 'Based on your offset compared with runway width: within 10 ft = 100, within a third of the way to the edge = 95, within two thirds = 85, still on the runway = 70, off the edge = excursion with a lower score. Anything below the pass mark (80% by default) fails.',
  },
};

function firstFiniteNumber(...values) {
  for (const value of values) {
    if (value === null || value === undefined || typeof value === 'boolean') continue;
    if (typeof value === 'string' && value.trim() === '') continue;
    const numeric = Number(value);
    if (Number.isFinite(numeric)) return numeric;
  }
  return null;
}

export function createLandingController({
  flightStore = null,
  landingStore = null,
  tabsStore = null,
} = {}) {
  if (!landingStore) {
    throw new Error('Landing store is required before landing controller');
  }

  // A score packet can precede the final landing packet in preview/history
  // flows. Keep only an unconsumed score eligible for that one landing.
  let pendingUltimateStability = null;
  let lastLandingData = null;
  let liveLandingAwaitingStability = false;
  let showingLiveLanding = false;
  let flightUpsetCount = 0;

  function getLandingStore() {
    return landingStore;
  }

  function resetDataLandingPreview() {
    flightStore?.resetLandingPreview?.();
  }

  function updateDataLandingPreview(rawLanding) {
    if (!rawLanding) return null;
    return flightStore?.updateLandingPreview?.(rawLanding);
  }

  const landingCardRenderer = createLandingCardRenderer({
    getLandingStore,
    getPendingUltimateStability: () => pendingUltimateStability,
    setLastLandingData: (data) => {
      lastLandingData = data;
    },
    getFlightUpsetCount: () => flightUpsetCount,
    updateDataLandingPreview,
    renderStabilityBreakdown,
    renderApproachProfile,
  });
  function showLanding(msg, options) {
    showingLiveLanding = options?.source !== 'history';
    landingCardRenderer.renderLandingCard(msg, options);
  }

  function activateLandingTab() {
    if (typeof tabsStore?.requestTabChange === 'function') {
      return tabsStore.requestTabChange('landing');
    }
    if (typeof tabsStore?.setActiveTab === 'function') {
      tabsStore.setActiveTab('landing');
      return true;
    }
    return false;
  }

  function openTimelineLandingModal({ loading = false } = {}) {
    getLandingStore()?.openLandingModal?.({ loading });
  }

  function showTimelineLandingError(error) {
    const message = typeof error === 'string' && error.trim()
      ? error.trim()
      : 'Could not load landing details';
    getLandingStore()?.setLandingModalError?.(message);
  }

  function renderInflightSummary(flightSummary) {
    landingCardRenderer.renderInflightSummary(flightSummary);
  }

  function showTimelineLanding(event, options = {}) {
    if (!event || event.type !== 'landing') return;
    const openModal = options.openModal === true;
    if (openModal) {
      getLandingStore()?.openLandingModal?.({
        loading: false,
        contextSections: buildLandingDetailSections(event),
      });
    }

    const observedVerticalSpeed = typeof event.vs_fpm === 'number' && Number.isFinite(event.vs_fpm)
      ? event.vs_fpm
      : null;
    const verticalSpeed = observedVerticalSpeed !== null && observedVerticalSpeed < 0
      ? event.vs_fpm
      : null;
    const grade = observedVerticalSpeed !== null && observedVerticalSpeed >= 0
      ? null
      : (event.grade || null);
    const color = gradeHex(gradeSeverity(grade));
    const msg = {
      vs: verticalSpeed,
      grade,
      color,
      iasKts: event.ias_kts != null ? Math.round(event.ias_kts) : null,
      pitchDeg: event.pitch_deg != null ? event.pitch_deg : null,
      icao: event.runway ? event.runway.airport_icao : null,
      runway: event.runway ? event.runway.runway_id : null,
      runwayHdg: firstFiniteNumber(
        event.touchdownDistance?.runwayHeadingTrueDeg,
        event.runway?.heading_true_deg,
        event.runway?.heading,
      ),
      runwayThreshold: event.touchdownDistance?.runwayThresholdLat != null && event.touchdownDistance?.runwayThresholdLon != null
        ? { lat: event.touchdownDistance.runwayThresholdLat, lon: event.touchdownDistance.runwayThresholdLon }
        : (event.runway ? event.runway.threshold : null),
      runwayReferenceElevFt: Number.isFinite(event.runwayReferenceElevFt)
        ? event.runwayReferenceElevFt
        : (Number.isFinite(event.thresholdElevFt) ? event.thresholdElevFt : null),
      thresholdElevFt: Number.isFinite(event.thresholdElevFt)
        ? event.thresholdElevFt
        : (Number.isFinite(event.runwayReferenceElevFt) ? event.runwayReferenceElevFt : null),
      touchdownDistance: event.touchdownDistance
        ? {
            ...event.touchdownDistance,
            runwayLengthFt: event.touchdownDistance.runwayLengthFt
              ?? event.touchdownDistance.runwayPhysicalLengthFt
              ?? (event.runway ? event.runway.length_ft : null),
            runwayWidthFt: event.touchdownDistance.runwayWidthFt
              ?? (event.runway && Number.isFinite(event.runway.width_ft) ? event.runway.width_ft : null),
          }
        : null,
      bounceCount: event.bounceCount ?? null,
      bounceGrade: event.bounceGrade ?? null,
      runwayExcursion: event.runwayExcursion === true,
      shortLanding: event.shortLanding === true,
      rolloutAnalysis: event.rolloutAnalysis || null,
      ultimateStability: event.ultimateStability || null,
      centerlineDev: event.centerlineDev ?? null,
      bankDeg: event.bank_deg != null ? event.bank_deg : null,
      gsKts: event.gs_kts != null ? Math.round(event.gs_kts) : null,
      crosswind: firstFiniteNumber(event.xwind_kts, event.crosswind, event.xwindKts),
      windSpeed: firstFiniteNumber(event.wind_speed_kts, event.windSpeed, event.windSpeedKts),
      windDirectionTrueDeg: firstFiniteNumber(
        event.wind_dir_deg,
        event.windDirectionTrueDeg,
        event.windDirDeg,
      ),
      gforce: event.gforce != null ? event.gforce : null,
      approachType: null,
      aircraftProfileId: event.aircraftProfileId || event.aircraft_profile_id || null,
      final: true,
      flightSummary: event.flightSummary || null,
    };

    let timelineUltimateStability = null;
    if (event.ultimateStability) {
      timelineUltimateStability = {
        ...event.ultimateStability,
        approachProfile: event.approachProfile || [],
        runwayReferenceElevFt: Number.isFinite(event.runwayReferenceElevFt)
          ? event.runwayReferenceElevFt
          : (Number.isFinite(event.thresholdElevFt) ? event.thresholdElevFt : null),
        thresholdElevFt: Number.isFinite(event.thresholdElevFt)
          ? event.thresholdElevFt
          : (Number.isFinite(event.runwayReferenceElevFt) ? event.runwayReferenceElevFt : null),
      };
    } else if (event.approachProfile) {
      timelineUltimateStability = {
        approachProfile: event.approachProfile,
        runwayReferenceElevFt: Number.isFinite(event.runwayReferenceElevFt)
          ? event.runwayReferenceElevFt
          : (Number.isFinite(event.thresholdElevFt) ? event.thresholdElevFt : null),
        thresholdElevFt: Number.isFinite(event.thresholdElevFt)
          ? event.thresholdElevFt
          : (Number.isFinite(event.runwayReferenceElevFt) ? event.runwayReferenceElevFt : null),
      };
    }

    const previousPendingUltimateStability = pendingUltimateStability;
    const previousLastLandingData = lastLandingData;
    const previousLiveLandingAwaitingStability = liveLandingAwaitingStability;
    // Timeline cards are self-contained display state, not live attempt state.
    pendingUltimateStability = timelineUltimateStability;
    try {
      showLanding(timelineUltimateStability
        ? replaceLandingMessageUltimateStability(msg, timelineUltimateStability)
        : msg, { source: 'history' });
    } finally {
      pendingUltimateStability = previousPendingUltimateStability;
      lastLandingData = previousLastLandingData;
      liveLandingAwaitingStability = previousLiveLandingAwaitingStability;
    }
    if (openModal) {
      getLandingStore()?.setLandingModalLoading?.(false);
    } else {
      activateLandingTab();
    }
  }

  function updateStabilityBreakdown(msg) {
    if (liveLandingAwaitingStability && lastLandingData) {
      lastLandingData = replaceLandingMessageUltimateStability(lastLandingData, msg);
      updateDataLandingPreview(lastLandingData);
      getLandingStore()?.applyLandingCardMessage?.(lastLandingData, {
        flightUpsetCount,
      });
      liveLandingAwaitingStability = false;
      pendingUltimateStability = null;
    } else {
      pendingUltimateStability = msg;
    }
    renderStabilityBreakdown(msg);
    if (msg.approachProfile && msg.approachProfile.length > 0) {
      renderApproachProfile(msg, lastLandingData);
      return;
    }

    const landingStore = getLandingStore();
    landingStore?.clearApproachProfile?.();
    landingStore?.clearTopdownProfile?.();
  }

  function renderStabilityBreakdown(msg) {
    const landingStore = getLandingStore();
    if (!landingStore || !msg.breakdown) {
      landingStore?.clearStabilityBreakdown?.();
      return;
    }

    const details = msg.breakdownDetails || {};
    const metrics = [];
    for (const [key, label] of Object.entries(STABILITY_METRIC_LABELS)) {
      if (HIDDEN_STABILITY_METRICS.has(key)) continue;
      const value = msg.breakdown[key];
      if (value == null) continue;

      const valueClass = value >= 80 ? 'text-success' : value >= 60 ? 'text-warning' : 'text-danger';
      const backgroundClass = value >= 80 ? 'bg-success/10' : value >= 60 ? 'bg-warning/10' : 'bg-danger/10';
      const detail = details[key];
      const explanation = detail && detail.message && value < 100 ? String(detail.message) : '';
      const tooltip = STABILITY_METRIC_TOOLTIPS[key] || '';
      const detailMsg = (detail && detail.message) ? String(detail.message) : '';
      const description = STABILITY_METRIC_DESCRIPTIONS[key] || null;
      const presentation = getStabilityMetricPresentation(key, msg.scoringContext, {
        tooltip,
        descriptionText: (description && description.desc) || tooltip || 'No description available.',
        criteriaText: (description && description.criteria) || '--',
      });

      metrics.push({
        key,
        label,
        valueText: `${Math.round(value)}%`,
        valueClass,
        backgroundClass,
        explanation,
        tooltip: presentation.tooltip ? `${presentation.tooltip} - click for details` : 'Click for details',
        modal: {
          key,
          label,
          scoreText: `Score: ${Math.round(value)}%`,
          descriptionText: presentation.descriptionText,
          criteriaText: presentation.criteriaText,
          detailText: detailMsg,
        },
      });
    }

    const contextSummary = getStabilityContextSummary(
      msg.scoringContext,
      lastLandingData?.aircraftProfileId || lastLandingData?.aircraft_profile_id,
    );
    landingStore.setStabilityBreakdown({
      metrics,
      samplesText: msg.samples ? String(msg.samples) : '',
      contextText: contextSummary.label,
      contextDetail: contextSummary.detail,
      contextGeneric: contextSummary.isGeneric,
    });
  }

  function getRenderedApproachProfileLandingData(msg, landingData) {
    return Object.assign({}, landingData || {}, {
      ultimateStability: msg.ultimateStability ?? landingData?.ultimateStability ?? null,
      runwayReferenceElevFt: (landingData && Number.isFinite(landingData.runwayReferenceElevFt))
        ? landingData.runwayReferenceElevFt
        : (Number.isFinite(msg.runwayReferenceElevFt)
          ? msg.runwayReferenceElevFt
          : (Number.isFinite(msg.thresholdElevFt) ? msg.thresholdElevFt : null)),
      thresholdElevFt: (landingData && Number.isFinite(landingData.thresholdElevFt))
        ? landingData.thresholdElevFt
        : (Number.isFinite(msg.thresholdElevFt)
          ? msg.thresholdElevFt
          : (Number.isFinite(msg.runwayReferenceElevFt) ? msg.runwayReferenceElevFt : null)),
    });
  }

  function getApproachProfileGateLabel(msg) {
    const gateAltitude = approachProfileApi.gateHeightOfLanding(msg);
    const runwayReferenceElevFt = Number.isFinite(msg.runwayReferenceElevFt)
      ? msg.runwayReferenceElevFt
      : (Number.isFinite(msg.thresholdElevFt) ? msg.thresholdElevFt : null);
    const heightResolver = approachProfileApi.createProfileHeightResolver(
      msg.approachProfile || [],
      runwayReferenceElevFt,
    );
    const profileAltitudes = (msg.approachProfile || [])
      .map(heightResolver.heightOf)
      .filter(Number.isFinite);
    if (profileAltitudes.length === 0 || Math.max(...profileAltitudes) * 1.12 < gateAltitude) {
      return '';
    }

    const usingRunwayReference = heightResolver.usesRunwayReference;
    return `Scoring starts at ${gateAltitude} ft ${usingRunwayReference ? 'above runway reference' : 'RA'} · Earlier flight is context only`;
  }

  function getTopdownLandingData(msg, landingData) {
    const nextLandingData = Object.assign({}, landingData || {});
    nextLandingData.ultimateStability = msg.ultimateStability ?? nextLandingData.ultimateStability ?? null;
    if (!Number.isFinite(nextLandingData.runwayReferenceElevFt)) {
      nextLandingData.runwayReferenceElevFt = Number.isFinite(msg.runwayReferenceElevFt)
        ? msg.runwayReferenceElevFt
        : (Number.isFinite(msg.thresholdElevFt) ? msg.thresholdElevFt : null);
    }
    if (!Number.isFinite(nextLandingData.thresholdElevFt)) {
      nextLandingData.thresholdElevFt = Number.isFinite(msg.thresholdElevFt)
        ? msg.thresholdElevFt
        : (Number.isFinite(msg.runwayReferenceElevFt) ? msg.runwayReferenceElevFt : null);
    }
    if (!Number.isFinite(nextLandingData.runwayHdg) && Number.isFinite(msg.runwayHdg)) nextLandingData.runwayHdg = msg.runwayHdg;
    if (!nextLandingData.runway && msg.runwayId) nextLandingData.runway = msg.runwayId;
    if (!nextLandingData.runwayThreshold && msg.runwayThreshold) nextLandingData.runwayThreshold = msg.runwayThreshold;
    if (!nextLandingData.touchdownDistance && (Number.isFinite(msg.runwayWidthFt) || Number.isFinite(msg.runwayLengthFt))) {
      nextLandingData.touchdownDistance = {};
    }
    if (nextLandingData.touchdownDistance) {
      if (!Number.isFinite(nextLandingData.touchdownDistance.runwayWidthFt) && Number.isFinite(msg.runwayWidthFt)) {
        nextLandingData.touchdownDistance.runwayWidthFt = msg.runwayWidthFt;
      }
      if (!Number.isFinite(nextLandingData.touchdownDistance.runwayLengthFt) && Number.isFinite(msg.runwayLengthFt)) {
        nextLandingData.touchdownDistance.runwayLengthFt = msg.runwayLengthFt;
      }
    }
    return nextLandingData;
  }

  function renderApproachProfile(msg, landingData) {
    const landingStore = getLandingStore();
    if (!landingStore) return;

    const renderedLandingData = getRenderedApproachProfileLandingData(msg, landingData);
    const svgHtml = approachProfileApi.buildChartHtml(
      msg.approachProfile,
      renderedLandingData,
      { idSuffix: '' },
    );
    const gateLabel = svgHtml ? getApproachProfileGateLabel(msg) : '';

    if (svgHtml) {
      landingStore.setApproachProfile?.({ svgHtml, gateLabel });
    } else {
      landingStore.clearApproachProfile?.();
    }

    renderTopDownProfile(msg, landingData);
  }

  function renderTopDownProfile(msg, landingData) {
    const landingStore = getLandingStore();
    if (!landingStore) return;

    const svgHtml = approachProfileApi.buildChartHtml(
      msg.approachProfile,
      getTopdownLandingData(msg, landingData),
      { idSuffix: 'td', topDown: true },
    );

    if (svgHtml) {
      landingStore.setTopdownProfile?.({ svgHtml });
    } else {
      landingStore.clearTopdownProfile?.();
    }
  }

  function handleLandingMessage(msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.final === false) {
      // The initial touchdown packet is the live attempt boundary. Retire any
      // score already consumed by the previous landing before rollout ends.
      pendingUltimateStability = null;
      liveLandingAwaitingStability = false;
      showingLiveLanding = false;
      return;
    }
    if (msg.final !== true) return;

    const stabilityForLanding = pendingUltimateStability;
    showLanding(stabilityForLanding
      ? replaceLandingMessageUltimateStability(msg, stabilityForLanding)
      : msg);
    pendingUltimateStability = null;
    liveLandingAwaitingStability = !stabilityForLanding;
  }

  function handleFlightSummaryMessage(msg) {
    if (showingLiveLanding) renderInflightSummary(msg);
  }

  function handleUltimateStabilityScoreMessage(msg) {
    updateStabilityBreakdown(msg);
  }

  function handleFlightViolationMessage(msg) {
    if ((msg?.rule_id ?? msg?.ruleId) === VIOLATION_RULE.CONVECTIVE_EXPOSURE) return;
    if (msg?.event === 'start' && msg.counts_as_upset !== false) {
      flightUpsetCount += 1;
      getLandingStore()?.setFlightUpsetCount?.(flightUpsetCount);
    }
  }

  function resetSession() {
    flightUpsetCount = 0;
    pendingUltimateStability = null;
    lastLandingData = null;
    liveLandingAwaitingStability = false;
    showingLiveLanding = false;
    landingCardRenderer.clearLandingCard();
    resetDataLandingPreview();
    getLandingStore()?.setFlightUpsetCount?.(flightUpsetCount);
  }

  return {
    handleFlightSummaryMessage,
    handleFlightViolationMessage,
    handleLandingMessage,
    handleUltimateStabilityScoreMessage,
    resetSession,
    showTimelineLanding,
    openTimelineLandingModal,
    showTimelineLandingError,
  };
}
