const PROFILE_RELIABILITY_LABELS = {
  authoritative: 'Authoritative profile',
  profile: 'Aircraft profile estimate',
  generic: 'Generic estimate',
  unavailable: 'Limited data',
};

export const HIDDEN_STABILITY_METRICS = new Set([
  'spoilers_ok',
  'thrust_not_idle_ok',
  'thrust_stable_ok',
]);

const STABILITY_FAILURE_LABELS = {
  insufficient_data: 'insufficient stability data',
  no_gate_sample: 'no sample at the stability gate',
  gear_not_down_at_gate: 'gear not down at the gate',
  gear_changed_after_gate: 'gear changed after the gate',
  flaps_not_set_at_gate: 'flaps not set at the gate',
  flaps_changed_after_gate: 'flaps changed after the gate',
  speed_proxy_unstable_after_gate: 'speed unstable after the gate',
  speed_trend_unstable_after_gate: 'speed trend unstable after the gate',
  vs_unstable_after_gate: 'vertical speed unstable after the gate',
  glidepath_proxy_unstable_after_gate: 'path rate unstable after the gate',
  glidepath_too_low_after_gate: 'descent rate steeper than target after the gate',
  thrust_unstable_after_gate: 'thrust unstable after the gate',
  pitch_unstable_after_gate: 'pitch unstable after the gate',
  bank_unstable_after_gate: 'bank unstable after the gate',
  lateral_offset_unstable_at_touchdown: 'lateral offset unstable at touchdown',
  incomplete_gate_coverage: 'recording started too far below the approach gate',
  path_rate_steep_after_gate: 'descent rate steeper than target after the gate',
  path_rate_shallow_after_gate: 'descent rate shallower than target after the gate',
  glideslope_unstable_after_gate: 'glideslope deviation after the gate',
  localizer_unstable_after_gate: 'localizer deviation after the gate',
  approach_warning: 'severe or sustained approach violation',
  approach_caution: 'approach caution recorded',
};

export function stabilityFailureLabel(value) {
  const key = String(value || '').trim();
  return STABILITY_FAILURE_LABELS[key]
    || key.replace(/_/g, ' ').replace(/\b\w/g, letter => letter.toUpperCase());
}

function finite(value) {
  if (value === null || value === undefined || value === '') return null;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

function formatNumber(value, maximumFractionDigits = 2) {
  const numeric = finite(value);
  if (numeric == null) return '--';
  const rounded = Number(numeric.toFixed(maximumFractionDigits));
  return String(Object.is(rounded, -0) ? 0 : rounded);
}

function signed(value) {
  const numeric = finite(value);
  if (numeric == null) return '--';
  return `${numeric > 0 ? '+' : ''}${formatNumber(numeric)}`;
}

function profileIdFromFallback(value) {
  const text = String(value || '').trim();
  if (!text) return null;
  const segments = text.split(/[/:]/).filter(Boolean);
  return segments[segments.length - 1] || text;
}

function normalizeStabilityScoringContext(value, fallbackProfileId = null) {
  const raw = value && typeof value === 'object' ? value : null;
  const profile = raw?.profile && typeof raw.profile === 'object' ? raw.profile : null;
  const criteria = raw?.criteria && typeof raw.criteria === 'object' ? raw.criteria : null;
  const reference = raw?.reference && typeof raw.reference === 'object' ? raw.reference : null;
  const policy = raw?.policy && typeof raw.policy === 'object' ? raw.policy : null;
  const coverage = raw?.coverage && typeof raw.coverage === 'object' ? raw.coverage : null;
  const fallbackId = profileIdFromFallback(fallbackProfileId);
  const id = String(profile?.id || fallbackId || '').trim() || null;
  const name = String(profile?.name || '').trim() || (id === 'generic' ? 'Generic Aircraft' : id);
  const reliability = String(profile?.reliability || '').trim()
    || (id === 'generic' ? 'generic' : (raw ? 'profile' : ''));
  return {
    available: Boolean(raw && criteria),
    criteriaSource: String(raw?.criteriaSource || 'recorded'),
    criteria,
    reference,
    policy,
    coverage,
    assessment: raw?.assessment?.version === 4 && raw.assessment.rules && typeof raw.assessment.rules === 'object'
      ? raw.assessment : null,
    profile: { id, name, reliability },
  };
}

export function getStabilityContextSummary(value, fallbackProfileId = null) {
  const context = normalizeStabilityScoringContext(value, fallbackProfileId);
  const { id, name, reliability } = context.profile;
  if (!id && !name) {
    return {
      label: 'Older scoring result',
      detail: 'This flight didn\'t save the aircraft scoring rules.',
      isGeneric: false,
      isLegacy: true,
    };
  }

  const reliabilityLabel = PROFILE_RELIABILITY_LABELS[reliability]
    || (id === 'generic' ? PROFILE_RELIABILITY_LABELS.generic : PROFILE_RELIABILITY_LABELS.profile);
  const reconstructed = context.criteriaSource === 'reconstructed';
  const policyName = String(context.policy?.name || '').trim();
  const policyVersion = finite(context.policy?.version);
  const policyLabel = policyName
    ? `${policyName}${policyVersion == null ? '' : ` v${policyVersion}`}`
    : null;
  const scoredMetrics = finite(context.coverage?.scoredMetrics);
  const totalMetrics = finite(context.coverage?.totalMetrics);
  const coverageNoun = context.assessment ? 'scoring groups' : 'checks';
  // Only limitations and the deductions themselves; the normal case needs no note.
  const coverageDetail = scoredMetrics == null || totalMetrics == null || scoredMetrics === totalMetrics
    ? ''
    : `${scoredMetrics} of ${totalMetrics} ${coverageNoun} counted; the rest had no usable data.`;
  const groupNames = { configuration: 'Configuration', speed: 'Speed', vertical: 'Vertical profile', attitude: 'Attitude', thrust: 'Thrust changes', alignment: 'Alignment' };
  const contributions = Object.entries(context.assessment?.groups || {})
    .filter(([, group]) => typeof group.pointsLost === 'number' && group.pointsLost > 0)
    .map(([key, group]) => `${groupNames[key] || key} −${group.pointsLost.toFixed(1)}`);
  const assessmentDetail = contributions.length ? `Points lost: ${contributions.join('; ')}.` : '';
  return {
    label: `${name || id} - ${reliabilityLabel}${policyLabel ? ` · ${policyLabel}` : ''}`,
    detail: context.available
      ? [reconstructed ? 'This older flight didn\'t save its scoring rules, so it\'s explained with the current ones.' : '',
          coverageDetail, assessmentDetail].filter(Boolean).join(' ')
      : 'This older result didn\'t save its scoring rules, so the aircraft name is just for reference.',
    isGeneric: id === 'generic' || reliability === 'generic',
    isLegacy: !context.available || reconstructed,
  };
}

export function getStabilityMetricPresentation(key, value, fallback = {}) {
  const context = normalizeStabilityScoringContext(value);
  const criteria = context.criteria;
  if (!criteria) return fallback;

  const gate = finite(criteria.gateRaFt);
  const floor = 50;
  const gateText = gate == null ? 'stability gate' : `${gate} ft gate`;
  const speedMinus = finite(criteria.speedMinusKts);
  const speedPlus = finite(criteria.speedPlusKts);
  const speedReference = context.assessment?.speedReferenceSource;
  const gateIas = finite(speedReference === 'selected-speed' ? context.assessment.referenceIasKts : context.reference?.gateIasKts);
  const speedReferenceLabel = speedReference === 'selected-speed' ? 'selected speed at gate' : 'gate IAS';
  const speedBand = speedMinus == null || speedPlus == null
    ? null
    : gateIas == null
      ? `-${formatNumber(speedMinus)}/+${formatNumber(speedPlus)} kt from gate IAS`
      : `${formatNumber(gateIas - speedMinus, 1)}-${formatNumber(gateIas + speedPlus, 1)} kt (${speedReferenceLabel} ${formatNumber(gateIas, 1)} kt; -${formatNumber(speedMinus)}/+${formatNumber(speedPlus)})`;
  const vsMin = finite(criteria.vsMinFpm);
  const vsMax = finite(criteria.vsMaxClimbFpm);
  const pathAngle = finite(criteria.glidepathAngleDeg);
  const pathDelta = finite(criteria.glidepathVsDeltaMaxFpm);
  const speedTrend = finite(criteria.speedTrendMaxKtsPerSec);
  const thrustTrend = finite(criteria.thrustStableMaxPctPerSec);
  // Results saved with this flag were judged on engine N1. Older ones used the
  // throttle levers where reported, so they keep the wording they were scored with.
  const thrustOnN1 = criteria.thrustAssessed === true;
  const pitchMin = finite(criteria.pitchMinDeg);
  const pitchMax = finite(criteria.pitchMaxDeg);
  const bankMax = finite(criteria.bankMaxDeg);
  const passPct = finite(criteria.passPct);

  const presentations = {
    config_ok: {
      desc: `Checks gear and flaps together from the ${gateText} down. Both need to pass.`,
      criteria: 'Gear and flaps both pass. A config problem can cap your approach score.',
    },
    gear_ok: {
      desc: `Gear needs to be down at the ${gateText} and stay that way until touchdown.`,
      criteria: `Gear down at the ${gateText} and unchanged after that.`,
    },
    flaps_ok: {
      desc: `Flaps need to be set for landing at the ${gateText} and stay that way until touchdown.`,
      criteria: `Landing flaps at the ${gateText} and unchanged after that.`,
    },
    speed_ok: {
      desc: `Your IAS is compared with your speed at the ${gateText}. Speed lost in the flare below ${floor} ft doesn't count.`,
      criteria: speedBand ? `IAS ${speedBand}, from the gate to ${floor} ft AAL.` : fallback.criteriaText,
    },
    speed_trend_ok: {
      desc: `How quickly your IAS changes each second, from the gate to ${floor} ft AAL.`,
      criteria: speedTrend == null ? fallback.criteriaText : `Speeding up or slowing down by ${speedTrend} kt/s or less, down to ${floor} ft AAL.`,
    },
    vs_ok: {
      desc: `Checks your vertical speed below the ${gateText}.`,
      criteria: vsMin == null || vsMax == null ? fallback.criteriaText : `V/S between ${signed(vsMin)} and ${signed(vsMax)} fpm below the gate.`,
    },
    glidepath_ok: {
      desc: 'Your path rate is worked out from groundspeed and your average vertical speed each second. It\'s an estimate, not your actual position on the ILS or PAPI.',
      criteria: pathAngle == null || pathDelta == null ? fallback.criteriaText : `Average V/S within ${pathDelta} fpm of what the ${pathAngle}° path needs, down to ${floor} ft AAL.`,
    },
    glidepath_below_ok: {
      desc: 'Shows when you were coming down steeper than the target path. It doesn\'t mean you were below the glideslope.',
      criteria: pathAngle == null || pathDelta == null ? fallback.criteriaText : `No more than ${pathDelta} fpm steeper than the ${pathAngle}° path.`,
    },
    glidepath_above_ok: {
      desc: 'Shows when you were coming down shallower than the target path. It doesn\'t mean you were above the glideslope.',
      criteria: pathAngle == null || pathDelta == null ? fallback.criteriaText : `No more than ${pathDelta} fpm shallower than the ${pathAngle}° path.`,
    },
    thrust_ok: {
      desc: `How much the throttles or engine power move each second, from the gate to ${floor} ft AAL. It doesn't check for idle thrust.`,
      criteria: thrustTrend == null ? fallback.criteriaText : `Throttles or engine power moving ${thrustTrend} percentage points per second or less.`,
    },
    pitch_ok: {
      desc: `Checks your pitch below the ${gateText}.`,
      criteria: pitchMin == null || pitchMax == null ? fallback.criteriaText : `Pitch between ${signed(pitchMin)}° and ${signed(pitchMax)}° below the gate.`,
    },
    bank_ok: {
      desc: `Checks your bank either way below the ${gateText}.`,
      criteria: bankMax == null ? fallback.criteriaText : `Bank within ${bankMax}° either way below the gate.`,
    },
    lateral_offset_ok: {
      desc: 'How far off the centerline you touched down. Only scored when the runway position is reliable.',
      criteria: passPct == null ? fallback.criteriaText : `Passes at ${passPct}% or higher.`,
    },
  };

  const presentation = presentations[key];
  if (context.assessment?.version === 4) {
    const rules = context.assessment.rules;
    const graded = {
      speed_ok: speedReference === 'unavailable'
        ? ['No reliable approach speed was recorded, so IAS isn\'t scored.', 'No target speed. Speed changes are still checked.']
        : [speedReference === 'selected-speed'
          ? 'Your IAS is compared with the speed selected at the gate while autothrottle was on. It doesn\'t check your VREF or VAPP.'
          : 'Your IAS is compared with your speed at the gate. That\'s a best guess, not your actual VAPP.',
          `Full marks at ${speedBand}. Outside that, points come off gradually, maxing out ${rules.speedWarningMarginKts} kt further out.`],
      speed_trend_ok: ['How quickly your speed changes each second. It counts toward Speed along with IAS.', `Full marks at ${speedTrend} kt/s or less. Faster changes cost points gradually.`],
      vs_ok: ['Sink rate and glide path both count toward Vertical profile. If both are off at once, only the bigger deduction counts.', `Full marks between ${signed(vsMin)} and ${signed(vsMax)} fpm, adjusted for steep approaches where the aircraft supports them. Outside that, points come off gradually, maxing out ${rules.sinkWarningMarginFpm} fpm further out.`],
      glidepath_ok: ['Your path rate is worked out from groundspeed and vertical speed. If there\'s a usable glideslope signal, that\'s scored instead.', `Full marks within ${pathDelta} fpm of the ${pathAngle}° path. Beyond that, points come off gradually, and it becomes a caution beyond ${pathDelta + rules.pathCautionMarginFpm} fpm.`],
      glidepath_below_ok: ['Shows when you were coming down steeper than the target path. It\'s part of the path rate check rather than scored on its own, and doesn\'t mean you were below the glideslope.', `Full marks up to ${pathDelta} fpm steeper than the target path.`],
      glidepath_above_ok: ['Shows when you were coming down shallower than the target path. It\'s part of the path rate check rather than scored on its own, and doesn\'t mean you were above the glideslope.', `Full marks up to ${pathDelta} fpm shallower than the target path.`],
      thrust_ok: thrustOnN1
        ? ['How much engine thrust (N1) changes each second, averaged over the running engines. It doesn\'t check for idle thrust.', `Full marks at ${thrustTrend} percentage points of N1 per second or less. Bigger changes cost points gradually.`]
        : ['How much the throttles or engine power move each second. It doesn\'t check for idle thrust.', `Full marks at ${thrustTrend} percentage points per second or less. Bigger movements cost points gradually.`],
      pitch_ok: ['Pitch and bank both count toward Attitude. If both are off at once, only the bigger deduction counts.', `Full marks between ${signed(pitchMin)}° and ${signed(pitchMax)}°. Outside that, points come off gradually, maxing out ${rules.pitchWarningMarginDeg}° further out.`],
      bank_ok: ['Pitch and bank both count toward Attitude. If both are off at once, only the bigger deduction counts.', `Full marks within ${bankMax}°. Beyond that, points come off gradually, maxing out ${rules.bankWarningMarginDeg}° further out.`],
      glideslope_ok: ['Only scored when there\'s a usable glideslope signal. It then replaces the path rate estimate.', `Full marks within ${rules.navigationCautionDots} dot. Points come off gradually, maxing out at ${rules.navigationWarningDots} dots.`],
      localizer_ok: ['Only scored when there\'s a usable localizer signal. It counts toward Alignment along with your sideways offset at touchdown, and the worse of the two applies.', `Full marks within ${rules.navigationCautionDots} dot. Points come off gradually, maxing out at ${rules.navigationWarningDots} dots.`],
    }[key];
    if (graded) {
      const continuesToTouchdown = ['vs_ok', 'pitch_ok', 'bank_ok'].includes(key);
      const heightSource = context.reference?.altitudeSource === 'radio' ? 'radio height (no AAL data)' : 'AAL';
      const window = `Checked from ${gate} ft ${heightSource} to ${continuesToTouchdown ? 'touchdown' : `${rules.flareHeightFt} ft`}.`;
      return { ...fallback, descriptionText: `${graded[0]} ${window} Longer deviations cost more, and time below ${rules.lowHeightFt} ft counts ${rules.lowHeightWeight} times as much.`,
        criteriaText: graded[1], tooltip: graded[1] };
    }
  }
  if (!presentation) return fallback;
  return {
    ...fallback,
    descriptionText: presentation.desc || fallback.descriptionText,
    criteriaText: presentation.criteria || fallback.criteriaText,
    tooltip: presentation.criteria || fallback.tooltip,
  };
}

export function getStabilityMetricShortCriterion(key, value) {
  const context = normalizeStabilityScoringContext(value);
  const criteria = context.criteria;
  if (!criteria) return '';
  const gate = finite(criteria.gateRaFt);
  switch (key) {
    case 'speed_ok':
      return `-${finite(criteria.speedMinusKts)}/+${finite(criteria.speedPlusKts)} kt from gate IAS`;
    case 'speed_trend_ok':
      return `<=${finite(criteria.speedTrendMaxKtsPerSec)} kt/s`;
    case 'vs_ok':
      return `${signed(criteria.vsMinFpm)} to ${signed(criteria.vsMaxClimbFpm)} fpm`;
    case 'glidepath_ok':
    case 'glidepath_below_ok':
    case 'glidepath_above_ok':
      return `${finite(criteria.glidepathAngleDeg)} deg +/-${finite(criteria.glidepathVsDeltaMaxFpm)} fpm`;
    case 'pitch_ok':
      return `${signed(criteria.pitchMinDeg)} to ${signed(criteria.pitchMaxDeg)} deg`;
    case 'bank_ok':
      return `<=${finite(criteria.bankMaxDeg)} deg`;
    case 'gear_ok':
    case 'flaps_ok':
    case 'config_ok':
      return gate == null ? '' : `${gate} ft gate`;
    case 'thrust_ok':
      return `<=${finite(criteria.thrustStableMaxPctPerSec)} %/s ${criteria.thrustAssessed === true ? 'N1' : 'movement'}`;
    default:
      return '';
  }
}
