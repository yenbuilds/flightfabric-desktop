import { normalizeNavFrequencyMhz } from '../utils/radio-frequency';

export const NAV_RADIO_FIELDS = new Set([
  'nav1Available', 'nav1ActiveMhz', 'nav1StandbyMhz',
  'nav2Available', 'nav2ActiveMhz', 'nav2StandbyMhz',
]);

export type NavRadioSample = { value: unknown; updatedAt: string | null };

export function captureNavRadios(
  samples: Record<string, NavRadioSample>, status: unknown, nowMs = Date.now(), notBeforeMs = 0,
) {
  const sampleValue = (name: string) => {
    const sample = samples[name];
    const time = typeof sample?.updatedAt === 'string' ? Date.parse(sample.updatedAt) : NaN;
    return ['running', 'connected'].includes(String(status)) && Number.isFinite(time)
      && time >= notBeforeMs && nowMs >= time && nowMs - time <= 2000 ? sample.value : null;
  };
  return Object.fromEntries(['nav1', 'nav2'].map((id) => {
    const availability = sampleValue(`${id}Available`);
    const installed = typeof availability === 'boolean' ? availability : null;
    return [id, {
      installed,
      activeMhz: installed === true ? normalizeNavFrequencyMhz(sampleValue(`${id}ActiveMhz`)) : null,
      standbyMhz: installed === true ? normalizeNavFrequencyMhz(sampleValue(`${id}StandbyMhz`)) : null,
    }];
  }));
}

type NavRadios = ReturnType<typeof captureNavRadios>;

const NAV_RECEIVERS = ['nav1', 'nav2'] as const;
const NAV_KNOB_STEPS = { mhzDown: -20, mhzUp: 20, khzDown: -1, khzUp: 1 } as const;
type NavOperation = keyof typeof NAV_KNOB_STEPS | 'swap' | 'setBothActive';

/** Resolve direct actions and command requests from the same trusted profile bindings. */
export function integrationNavIntent(bindings: Readonly<Record<string, unknown>> | undefined, actionId: unknown) {
  if (!bindings || typeof actionId !== 'string') return null;
  if (bindings['radios.nav.setBothActive'] === actionId) {
    return { targets: NAV_RECEIVERS, operation: 'setBothActive' as const };
  }
  for (const target of NAV_RECEIVERS) {
    for (const operation of ['swap', ...Object.keys(NAV_KNOB_STEPS)]) {
      if (bindings[`radios.${target}.${operation}`] === actionId) {
        return { targets: [target], operation: operation as NavOperation };
      }
    }
  }
  return null;
}

/** A split NAV knob changes one digit group. Count 50 kHz channels to avoid floating-point drift. */
function stepStandby(mhz: number, operation: keyof typeof NAV_KNOB_STEPS) {
  const channels = Math.round(mhz * 20);
  const step = NAV_KNOB_STEPS[operation];
  const span = Math.abs(step) === 20 ? 200 : 20;
  const offset = Math.abs(step) === 20 ? 108 * 20 : channels - channels % 20;
  return (offset + (channels - offset + step + span) % span) / 20;
}

/** Replace a single-field "changed" test with the expected receiver state.
 * Keep the route's primary field for command results and diagnostics. */
export function planIntegrationNavReadback(
  target: string, operation: NavOperation, value: unknown, before: NavRadios,
) {
  const radio = before[target];
  if (radio?.installed !== true || radio.activeMhz == null || radio.standbyMhz == null) return null;
  const active = operation === 'swap' || operation === 'setBothActive';
  const expectedValue = operation === 'setBothActive' ? normalizeNavFrequencyMhz(value)
    : operation === 'swap' ? radio.standbyMhz : stepStandby(radio.standbyMhz, operation);
  if (expectedValue == null) return null;
  const other = operation === 'swap' ? radio.activeMhz : active ? radio.standbyMhz : radio.activeMhz;
  return {
    fieldId: `radios.${target}${active ? 'Active' : 'Standby'}Mhz`,
    expectedValue,
    capture(radios: NavRadios, samples: Record<string, NavRadioSample>) {
      const current = radios[target];
      const updatedAtMs = Math.min(
        Date.parse(samples[`${target}ActiveMhz`]?.updatedAt ?? ''),
        Date.parse(samples[`${target}StandbyMhz`]?.updatedAt ?? ''),
      );
      return {
        fresh: current?.activeMhz != null && current?.standbyMhz != null,
        observed: active ? current?.activeMhz : current?.standbyMhz,
        companionMatches: (active ? current?.standbyMhz : current?.activeMhz) === other,
        sequence: updatedAtMs, updatedAtMs,
      };
    },
  };
}

/** Both banks must be observed in the same receiver, even for a standby-only change. */
export function planNavRadioChange(
  { target, operation, value }: { target: string; operation: string; value?: unknown },
  before: NavRadios,
) {
  const radio = before[target];
  if (radio?.installed !== true || radio.activeMhz == null || radio.standbyMhz == null) {
    return { ok: false as const, code: 'radio_unavailable',
      error: radio?.installed === false ? 'This NAV radio is not installed.' : 'Fresh active and standby NAV frequencies are required.' };
  }
  const swap = operation === 'swap';
  const active = swap ? radio.standbyMhz : radio.activeMhz;
  const standby = swap ? radio.activeMhz : normalizeNavFrequencyMhz(value);
  if ((!swap && operation !== 'setStandby') || standby == null) {
    return { ok: false as const, code: 'invalid_value', error: 'Invalid NAV radio request.' };
  }
  const frequencyMhz = swap ? active : standby;
  const noOp = radio.activeMhz === active && radio.standbyMhz === standby;
  return {
    ok: true as const,
    result: { ok: true, code: 'executed', confirmedValue: frequencyMhz,
      ...(noOp ? { noOp: true, idempotent: true } : {}) },
    matches(after: NavRadios, samples: Record<string, NavRadioSample>, dispatchedAtMs: number, deadlineMs = Infinity) {
      // Snapshot timestamps also advance for unrelated fields. Check each bank's own sample.
      const activeAt = Date.parse(samples[`${target}ActiveMhz`]?.updatedAt ?? '');
      const standbyAt = Date.parse(samples[`${target}StandbyMhz`]?.updatedAt ?? '');
      return after[target]?.activeMhz === active && after[target]?.standbyMhz === standby
        && Math.min(activeAt, standbyAt) > dispatchedAtMs && Math.max(activeAt, standbyAt) <= deadlineMs;
    },
  };
}
