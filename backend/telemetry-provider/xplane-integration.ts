'use strict';

import { normalizeComFrequencyMhz, normalizeNavFrequencyMhz } from '../utils/radio-frequency.js';

// Trusted aircraft-integration routes over the X-Plane Web API. The provider
// supplies the HTTP and session ports; this module owns the transaction rules
// (guards, idempotence, readback confirmation, paced knob movement) and the
// dataref watch that feeds an aircraft page. It mirrors the semantics of the
// MSFS integration executor without its SimConnect transports.

type AnyRecord = Record<string, any>;
type Primitive = string | number | boolean;

export type XPlaneFieldSample = Readonly<{
  observed: Primitive | null;
  /** True only for a successful read of the active profile's field during this control session. */
  fresh: boolean;
}>;

export type XPlaneControlBlock = Readonly<{ code: string; error: string }>;

export type XPlaneIntegrationPorts = Readonly<{
  /** Read and decode a confirmation field directly from X-Plane. */
  readField: (fieldId: string) => Promise<XPlaneFieldSample>;
  /** Press a command; holdMs keeps it held for aircraft that scan buttons once a frame. */
  activate: (command: string, holdMs?: number) => Promise<void>;
  write: (dataref: string, index: number | undefined, value: number) => Promise<void>;
  /** Connection, profile, live-flight and session checks before and after every write. */
  blocked: () => XPlaneControlBlock | null;
  now?: () => number;
  sleep?: (ms: number) => Promise<unknown>;
}>;

export type XPlaneIntegrationLock = Readonly<{
  key: string;
  inFlight: Set<string>;
  lastAttemptAt: Map<string, number>;
}>;

const READBACK_POLL_MS = 60;
const MAX_TARGET_DURATION_MS = 20_000;
const BATCH_STEP_ALLOWANCE_MS = 25;
const DEFAULT_BATCH_STEPS = 1;

function format(value: unknown): string {
  if (value === null || value === undefined) return 'unavailable';
  if (typeof value === 'string') return value.trim() || 'empty';
  return typeof value === 'number' || typeof value === 'boolean' ? String(value) : 'unavailable';
}

function hasExpectedValue(readback: AnyRecord): boolean {
  return Object.prototype.hasOwnProperty.call(readback, 'expectedValue');
}

class TransactionStop extends Error {
  constructor(readonly result: AnyRecord) {
    super(String(result?.error || 'stopped'));
  }
}

/**
 * Thrown by a port when X-Plane could not name the command or dataref, or
 * refused the request before applying it, so nothing reached the cockpit.
 */
export class XPlaneRouteUnavailable extends Error {
  constructor(readonly code: 'unmapped_control' | 'provider_error', readonly name: string, message?: string) {
    super(message ?? (code === 'unmapped_control' ? `X-Plane has no ${name} registered for this aircraft.` : `X-Plane could not look up ${name}.`));
  }
}

/**
 * Run one trusted route. The caller has already resolved the integration,
 * action, route and normalized input against the active profile generation.
 */
export async function executeXplaneIntegrationRoute({
  action, route, value, ports, lock,
}: {
  action: AnyRecord;
  route: AnyRecord;
  value?: number;
  ports: XPlaneIntegrationPorts;
  lock: XPlaneIntegrationLock;
}): Promise<AnyRecord> {
  const now = ports.now ?? Date.now;
  const sleep = ports.sleep ?? ((ms: number) => new Promise(resolve => setTimeout(resolve, ms)));
  const stepping = route.transport === 'xplane-command' && route.mode === 'step-to-target';
  const input = action.input as AnyRecord | undefined;
  const positionCount = stepping && route.circular === true && input
    ? Math.round((input.max - input.min) / input.step) + 1 : null;
  // A circular selector may publish its wrap point either way (X-Plane heading
  // dials read 360 or 0 at north); compare positions, not raw values.
  const normalize = (observed: Primitive | null): Primitive | null => {
    if (positionCount == null || typeof observed !== 'number' || !input) return observed;
    const span = positionCount * input.step;
    return Number((((observed - input.min) % span + span) % span + input.min).toFixed(8));
  };
  const readbacks: AnyRecord[] = (Array.isArray(route.readbacks) ? route.readbacks : (route.readback ? [route.readback] : []))
    .map((readback: AnyRecord) => {
      if (readback.expectedInput !== true) return readback;
      const { expectedInput: _expectedInput, ...rest } = readback;
      return { ...rest, expectedValue: value };
    });
  // A transfer must exchange both channels. Two unrelated changes (for
  // example, a concurrent retune) cannot confirm a flip. Standby tuning
  // must also leave the active receiver alone. Keep the aircraft's fixed
  // commands and unit conversions in its trusted integration.
  const radio = /^radios\.(com[12]|nav[12])\.(setStandby|swap)$/.exec(action.id);
  const frequency = radio?.[1].startsWith('com') ? normalizeComFrequencyMhz : normalizeNavFrequencyMhz;
  if (radio) {
    const active = `radios.${radio[1]}.activeMhz`;
    const standby = `radios.${radio[1]}.standbyMhz`;
    const tune = radio[2] === 'setStandby';
    if (tune && frequency(value) == null) {
      return { ok: false, code: 'invalid_value', error: 'Enter a valid radio channel.' };
    }
    if (tune && route.transport === 'xplane-dataref' && readbacks.length === 1
        && readbacks[0].fieldId === standby && readbacks[0].expectedValue === value) {
      readbacks.unshift({ fieldId: active, timeoutMs: readbacks[0].timeoutMs });
    } else if (tune || route.transport !== 'xplane-command' || readbacks.length !== 2
        || readbacks[0].fieldId !== active || readbacks[1].fieldId !== standby
        || !readbacks.every(r => r.confirmation === 'changed')) {
      return { ok: false, code: 'untrusted_aircraft_integration_route', error: 'The radio control needs both bank readings.' };
    }
  }
  const acknowledged = route.confirmation === 'transport-acknowledged';
  if (readbacks.length === 0 && !acknowledged) {
    return { ok: false, code: 'untrusted_aircraft_integration_route', error: 'The selected aircraft integration route has no confirmation contract.' };
  }

  // Both banks share a single confirmation window. An HTTP request can
  // succeed after that window closes, including the final paired check.
  const radioWindowMs = radio ? Math.min(...readbacks.map(r => r.timeoutMs ?? 1500)) : Infinity;
  let radioDeadline = Infinity;
  let executionStarted = false;
  const started = (result: AnyRecord) => (executionStarted ? { ...result, executionStarted: true } : result);
  const current = () => {
    const block = ports.blocked();
    if (block) throw new TransactionStop({ ok: false, ...block });
    if (radio && now() > radioDeadline) {
      throw new TransactionStop({ ok: false, code: 'aircraft_integration_readback_timeout',
        error: 'X-Plane did not confirm both radio frequencies in time.' });
    }
  };
  // Count a write as started before it is sent: a lost reply cannot prove it
  // missed the cockpit. Only a failed name lookup proves nothing was sent.
  const dispatch = async (send: () => Promise<void>) => {
    current();
    const before = executionStarted;
    executionStarted = true;
    try {
      await send();
    } catch (error) {
      if (error instanceof XPlaneRouteUnavailable) executionStarted = before;
      throw error;
    }
  };
  const read = async (fieldId: string): Promise<XPlaneFieldSample> => {
    current();
    const sample = await ports.readField(fieldId);
    current();
    return sample;
  };
  const checkConditions = async (conditions: readonly AnyRecord[]) => {
    for (const condition of conditions) {
      const sample = await read(condition.fieldId);
      if (!sample.fresh || sample.observed == null) {
        throw new TransactionStop({ ok: false, code: 'aircraft_integration_precondition_unavailable',
          error: `A fresh ${condition.fieldId} readback is required for this control.` });
      }
      const matches = hasExpectedValue(condition)
        ? Object.is(sample.observed, condition.expectedValue)
        : typeof sample.observed === 'number' && sample.observed >= condition.min && sample.observed <= condition.max;
      if (!matches) {
        throw new TransactionStop({ ok: false, code: 'aircraft_integration_precondition_failed',
          error: condition.failureHint || `The current ${condition.fieldId} state does not support this control.` });
      }
    }
  };
  const matches = (readback: AnyRecord, observed: Primitive | null, baseline: Primitive | null) => (
    observed != null && (readback.confirmation === 'changed'
      ? !Object.is(normalize(observed), normalize(baseline))
      : Object.is(normalize(observed), readback.expectedValue))
  );
  const waitFor = async (readback: AnyRecord, baseline: Primitive | null, timeoutMs = Number(readback.timeoutMs)) => {
    const deadline = Math.min(radioDeadline, now() + Math.max(0, Number.isFinite(timeoutMs) ? timeoutMs : 1500));
    let sample = await read(readback.fieldId);
    while (!(sample.fresh && matches(readback, sample.observed, baseline)) && now() < deadline) {
      await sleep(Math.max(1, Math.min(READBACK_POLL_MS, deadline - now())));
      sample = await read(readback.fieldId);
    }
    return { confirmed: sample.fresh && matches(readback, sample.observed, baseline), observed: sample.observed, fresh: sample.fresh };
  };

  // A second request must not overtake the first while HTTP baseline
  // reads or a no-op confirmation are still in progress.
  if (lock.inFlight.has(lock.key)) {
    return { ok: false, code: 'action_in_progress', error: 'This aircraft control action is already waiting for simulator confirmation.' };
  }
  const previousAttemptAt = lock.lastAttemptAt.get(lock.key);
  lock.inFlight.add(lock.key);
  try {
    const requires = [...(action.guard?.requires || [])];
    await checkConditions(requires);
    const baselines: (Primitive | null)[] = [];
    for (const readback of readbacks) {
      const sample = await read(readback.fieldId);
      if (!sample.fresh || sample.observed == null || (radio && frequency(sample.observed) == null)) {
        return { ok: false, code: 'aircraft_integration_readback_unavailable', error: readbacks.length > 1
          ? `A fresh ${readback.fieldId} readback is required before this control can be written.`
          : 'A fresh aircraft control readback is required before this control can be written.' };
      }
      baselines.push(sample.observed);
    }
    if (radio) {
      const swap = radio[2] === 'swap';
      const targets = swap ? [baselines[1], baselines[0]] : [baselines[0], value];
      for (const [i, { fieldId, timeoutMs }] of readbacks.entries()) {
        readbacks[i] = { fieldId, timeoutMs, expectedValue: targets[i] };
      }
    }
    // Separate HTTP reads can straddle a cockpit change. Corroborate the
    // whole pair together, even if the baseline appears to need no write.
    const confirmTogether = () => Promise.all(readbacks.map(async (readback, index) => {
      const sample = await read(readback.fieldId);
      return { confirmed: sample.fresh && matches(readback, sample.observed, baselines[index]), observed: sample.observed };
    }));

    const lastAttemptAt = previousAttemptAt || 0;
    // Laminar leaves overlapping activations of one command undefined, so a held
    // button must be released before it can be pressed again.
    const cooldownMs = Math.max(Number(action.guard?.cooldownMs || 0), Number(route.holdMs || 0));
    if (lastAttemptAt > 0 && now() - lastAttemptAt < cooldownMs) {
      return { ok: false, code: 'action_cooldown', error: 'This aircraft control action was requested too recently. Wait for the current state to settle.' };
    }
    for (const condition of action.guard?.skipWhen || []) {
      const sample = await read(condition.fieldId);
      if (sample.fresh && Object.is(sample.observed, condition.expectedValue)) {
        return { ok: true, code: 'already_satisfied', noOp: true, idempotent: true };
      }
    }
    // A prepared route is satisfied only with its preparation in place too: a
    // dashed heading window or an altimeter in STD can still hold the target.
    const preparation = route.prepare as AnyRecord | undefined;
    const prepared = !preparation || await (async () => {
      const sample = await read(preparation.readback.fieldId);
      return sample.fresh && Object.is(sample.observed, preparation.readback.expectedValue);
    })();
    if (prepared && readbacks.length > 0 && action.guard?.skipIfSatisfied !== false
      && readbacks.every((readback, index) => readback.confirmation !== 'changed' && hasExpectedValue(readback)
        && Object.is(normalize(baselines[index]), readback.expectedValue))) {
      if (radio) {
        radioDeadline = now() + radioWindowMs;
        const pair = await confirmTogether();
        await checkConditions(requires);
        if (pair.some(sample => !sample.confirmed)) {
          return { ok: false, code: 'aircraft_integration_readback_unavailable',
            error: 'X-Plane did not confirm both radio frequencies. No command was sent.' };
        }
      }
      return { ok: true, code: 'executed', idempotent: true, noOp: true,
        ...(readbacks.length === 1 ? { confirmedValue: baselines[0] } : {
          confirmedValues: Object.fromEntries(readbacks.map((readback, index) => [readback.fieldId, baselines[index]])),
        }) };
    }

    lock.lastAttemptAt.set(lock.key, now());
    // A radio panel can be reselected while reading the two frequency banks.
    if (radio && requires.length) await checkConditions(requires);
    if (route.transport === 'xplane-dataref') {
      const raw = route.value !== undefined ? Number(route.value) : (() => {
        const transform = route.inputValue || {};
        let result = Number(value) * (transform.scale ?? 1) + (transform.offset ?? 0);
        if (transform.round === 'nearest') result = Math.round(result);
        return result;
      })();
      if (!Number.isFinite(raw)) return { ok: false, code: 'invalid_value', error: 'The aircraft control value is invalid.' };
      const unprepared = await prepareRoute('written');
      if (unprepared) return started(unprepared);
      await dispatch(() => ports.write(route.dataref, route.index, raw));
    } else if (stepping) {
      const stepResult = await stepToTarget();
      if (stepResult) return started(stepResult);
    } else {
      await dispatch(() => ports.activate(route.command, route.holdMs));
      // The hold began before X-Plane replied, not when the request was queued.
      if (route.holdMs) lock.lastAttemptAt.set(lock.key, now());
      if (acknowledged) {
        current();
        return { ok: true, code: 'executed', transportAcknowledged: true, executionStarted: true };
      }
    }

    if (radio) radioDeadline = now() + radioWindowMs;
    const waited = [];
    for (const [index, readback] of readbacks.entries()) {
      const result = await waitFor(readback, baselines[index]);
      waited.push(result);
      if (radio && !result.confirmed) break;
    }
    // Fields can match at different times; a coordinated result needs all of them now.
    const confirmations = readbacks.length > 1 && waited.every(entry => entry.confirmed)
      ? await confirmTogether()
      : waited;
    await checkConditions(requires);
    const failed = confirmations.findIndex(entry => !entry.confirmed);
    if (failed >= 0) {
      const readback = readbacks[failed];
      const observed = confirmations[failed].observed;
      const detail = readback.confirmation === 'changed'
        ? `${readback.fieldId} remained ${format(observed)}.`
        : `${readback.fieldId} was ${format(observed)} instead of ${format(readback.expectedValue)}.`;
      return started({ ok: false, code: 'aircraft_integration_readback_timeout',
        error: `X-Plane accepted the command, but readback did not confirm it within ${readback.timeoutMs} ms. ${detail}`,
        expectedValue: readback.confirmation === 'changed' ? undefined : readback.expectedValue,
        baselineValue: baselines[failed], observedValue: observed });
    }
    return started({ ok: true, code: 'executed', ...(readbacks.length === 1
      ? { confirmedValue: confirmations[0].observed }
      : { confirmedValues: Object.fromEntries(readbacks.map((readback, index) => [readback.fieldId, confirmations[index].observed])) }) });
  } catch (error) {
    if (error instanceof TransactionStop) return started(error.result);
    if (error instanceof XPlaneRouteUnavailable) {
      // Nothing reached the cockpit, so no press needs time to settle.
      if (!executionStarted) {
        if (previousAttemptAt === undefined) lock.lastAttemptAt.delete(lock.key);
        else lock.lastAttemptAt.set(lock.key, previousAttemptAt);
      }
      // A lookup cancelled by an aircraft or session change reports that change.
      const block = ports.blocked();
      return started(block ? { ok: false, ...block } : { ok: false, code: error.code, error: error.message });
    }
    // A lost reply cannot tell whether a press reached the cockpit; never retry it.
    return started({ ok: false, code: executionStarted ? 'observation_interrupted' : 'provider_error',
      error: executionStarted ? 'X-Plane did not confirm the control request.' : 'X-Plane could not complete the control request.' });
  } finally {
    lock.inFlight.delete(lock.key);
  }

  // Set and confirm the route's fixed preparation switch, if it is not already set.
  async function prepareRoute(outcome: 'moved' | 'written'): Promise<AnyRecord | null> {
    const prepare = route.prepare as AnyRecord | undefined;
    if (!prepare) return null;
    const sample = await read(prepare.readback.fieldId);
    if (!sample.fresh || sample.observed == null) {
      return { ok: false, code: 'aircraft_integration_precondition_unavailable',
        error: `A fresh ${prepare.readback.fieldId} readback is required before the control is ${outcome}.` };
    }
    if (Object.is(sample.observed, prepare.readback.expectedValue)) return null;
    await dispatch(() => (prepare.command
      ? ports.activate(prepare.command)
      : ports.write(prepare.dataref, prepare.index, Number(prepare.value))));
    const ready = await waitFor(prepare.readback, sample.observed);
    return ready.confirmed ? null : { ok: false, code: 'aircraft_integration_precondition_failed',
      error: `${prepare.readback.fieldId} did not confirm ${format(prepare.readback.expectedValue)}; the control was not ${outcome}.` };
  }

  async function stepToTarget(): Promise<AnyRecord | null> {
    const readback = readbacks[0];
    if (!input || readback === undefined || typeof value !== 'number') {
      return { ok: false, code: 'untrusted_aircraft_integration_route', error: 'The selector route has no trusted target.' };
    }
    const unprepared = await prepareRoute('moved');
    if (unprepared) return unprepared;
    const targetPosition = (value - input.min) / input.step;
    const requested = Math.round(targetPosition);
    const batchLimit = Number.isSafeInteger(route.maxBatchSteps) ? Number(route.maxBatchSteps) : DEFAULT_BATCH_STEPS;
    const positionOf = (observed: Primitive | null): number | null => {
      const numeric = Number(normalize(observed));
      const position = (numeric - input.min) / input.step;
      if (typeof observed !== 'number' || !Number.isFinite(numeric) || numeric < input.min || numeric > input.max
        || Math.abs(position - Math.round(position)) > 1e-7) return null;
      return Math.round(position);
    };
    // Positions moved in the commanded direction; a circular selector counts around its wrap.
    const travelled = (from: number, to: number, increasing: boolean) => {
      const distance = increasing ? to - from : from - to;
      return positionCount == null ? distance : (distance + positionCount) % positionCount;
    };
    const resolveMovement = (observed: Primitive | null, limit: number) => {
      const currentPosition = positionOf(observed);
      if (currentPosition == null) return null;
      if (positionCount != null) {
        const up = (requested - currentPosition + positionCount) % positionCount;
        const down = (currentPosition - requested + positionCount) % positionCount;
        const increasing = up <= down;
        const remaining = increasing ? up : down;
        const steps = Math.max(1, Math.min(remaining, limit));
        const next = increasing ? (currentPosition + steps) % positionCount : (currentPosition - steps + positionCount) % positionCount;
        return { increasing, remaining, steps, expectedValue: Number((input.min + next * input.step).toFixed(8)) };
      }
      const signed = requested - currentPosition;
      const steps = Math.max(1, Math.min(Math.abs(signed), limit));
      return { increasing: signed >= 0, remaining: Math.abs(signed), steps,
        expectedValue: Number((input.min + (currentPosition + (signed >= 0 ? steps : -steps)) * input.step).toFixed(8)) };
    };
    let currentSample = await read(readback.fieldId);
    if (!currentSample.fresh) {
      return { ok: false, code: 'aircraft_integration_readback_unavailable', error: 'A fresh selector readback is required before it moves.' };
    }
    const initial = resolveMovement(currentSample.observed, 1);
    if (!initial) {
      return { ok: false, code: 'aircraft_integration_selector_mode_unsupported', error: 'The fresh selector readback is outside the trusted target domain.' };
    }
    if (initial.remaining > route.maxSteps) {
      return { ok: false, code: 'aircraft_integration_selector_mode_unsupported',
        error: `The requested selector movement requires ${initial.remaining} steps, above the trusted ${route.maxSteps}-step limit.` };
    }
    const deadline = now() + MAX_TARGET_DURATION_MS;
    let dispatched = 0;
    for (;;) {
      // Never send more presses in total than the trusted step limit.
      const movement = resolveMovement(currentSample.observed, Math.max(1, Math.min(batchLimit, route.maxSteps - dispatched)));
      if (!movement) {
        return { ok: false, code: 'aircraft_integration_selector_drift', error: 'The selector left its trusted target domain; no further steps were sent.' };
      }
      if (movement.remaining === 0) return null;
      if (dispatched >= route.maxSteps || now() >= deadline) {
        return { ok: false, code: 'aircraft_integration_selector_readback_timeout',
          error: 'The selector did not reach its target within the trusted step and time limits; no further steps were sent.' };
      }
      const command = movement.increasing ? route.increaseCommand : route.decreaseCommand;
      for (let step = 0; step < movement.steps; step += 1) await dispatch(() => ports.activate(command));
      dispatched += movement.steps;
      const progress = await waitFor({ ...readback, expectedValue: movement.expectedValue },
        currentSample.observed, Number(readback.timeoutMs) + (movement.steps - 1) * BATCH_STEP_ALLOWANCE_MS);
      if (!progress.confirmed) {
        // A knob that drops a press under load still moves the right way and
        // never past the batch target; resume from where it settled.
        const from = positionOf(currentSample.observed);
        const reached = progress.observed != null && positionOf(progress.observed);
        const moved = from != null && typeof reached === 'number' ? travelled(from, reached, movement.increasing) : null;
        if (progress.fresh && moved != null && moved > 0 && moved < movement.steps) {
          currentSample = { observed: progress.observed, fresh: true };
          continue;
        }
        const changed = progress.observed != null && !Object.is(normalize(progress.observed), normalize(currentSample.observed));
        return changed
          ? { ok: false, code: 'aircraft_integration_selector_drift',
            error: `${movement.steps} step(s) should have moved the selector to ${format(movement.expectedValue)}, but X-Plane reported ${format(progress.observed)}; no further steps were sent.` }
          : { ok: false, code: 'aircraft_integration_selector_readback_timeout',
            error: `X-Plane did not confirm selector progress from ${format(currentSample.observed)}; no further steps were sent.` };
      }
      currentSample = { observed: progress.observed, fresh: true };
    }
  }
}

type WsInstance = {
  on: (eventName: string, handler: (...args: any[]) => void) => void;
  send: (payload: string) => void;
  close: () => void;
  removeAllListeners: () => void;
};

export type XPlaneWatchedDataref = Readonly<{ key: string; id: number; index?: number }>;

/**
 * One WebSocket subscription for the active integration's page fields, kept
 * apart from the base telemetry socket so a profile change cannot disturb it.
 * X-Plane sends a dataref's full requested value when any element changes.
 */
export class XPlaneDatarefWatch {
  private socket: WsInstance | null = null;
  private planKey = '';
  private profileKey: string | null = null;
  private status: 'disabled' | 'connecting' | 'running' | 'error' = 'disabled';
  private values: Record<string, unknown> = Object.create(null);
  private bindings = new Map<number, { indices: number[] | null; consumers: { key: string; position: number | null }[] }>();
  private additions: typeof this.bindings | null = null;

  constructor(private readonly createSocket: (url: string) => WsInstance) {}

  private bind(datarefs: readonly XPlaneWatchedDataref[]) {
    const bindings: typeof this.bindings = new Map();
    for (const entry of datarefs) {
      const binding = bindings.get(entry.id) ?? { indices: [] as number[] | null, consumers: [] };
      if (entry.index === undefined) binding.indices = null;
      else if (binding.indices && !binding.indices.includes(entry.index)) binding.indices.push(entry.index);
      binding.consumers.push({ key: entry.key, position: entry.index ?? null });
      bindings.set(entry.id, binding);
    }
    // X-Plane returns the requested elements in index order, whatever order they were asked for.
    for (const binding of bindings.values()) binding.indices?.sort((left, right) => left - right);
    return bindings;
  }

  private subscribe(socket: WsInstance, requestId: number, bindings: typeof this.bindings): void {
    socket.send(JSON.stringify({ req_id: requestId, type: 'dataref_subscribe_values', params: {
      datarefs: [...bindings].map(([id, binding]) => (binding.indices ? { id, index: binding.indices } : { id })),
    } }));
  }

  /** One optional second subscription on this socket. Never remap an existing array. */
  add(datarefs: readonly XPlaneWatchedDataref[]): void {
    if (!this.socket || this.status !== 'running' || this.additions) return;
    const extra = this.bind(datarefs.filter(entry => !this.bindings.has(entry.id)));
    if (!extra.size) return;
    this.additions = extra;
    this.subscribe(this.socket, 2, extra);
  }

  /** Subscribe to exactly these datarefs for one profile generation. An unchanged plan is a no-op. */
  update(profileKey: string, generation: string, wsUrl: string, datarefs: readonly XPlaneWatchedDataref[]): void {
    const planKey = `${profileKey}|${generation}|${wsUrl}|${datarefs.map(entry => `${entry.key}=${entry.id}:${entry.index ?? ''}`).join(',')}`;
    if (planKey === this.planKey) return;
    this.close();
    this.planKey = planKey;
    this.profileKey = profileKey;
    if (datarefs.length === 0) return;
    this.bindings = this.bind(datarefs);
    this.status = 'connecting';
    let socket: WsInstance;
    try {
      socket = this.createSocket(wsUrl);
    } catch {
      this.status = 'error';
      return;
    }
    this.socket = socket;
    socket.on('open', () => {
      if (this.socket !== socket) return;
      this.subscribe(socket, 1, this.bindings);
    });
    socket.on('message', (raw: unknown) => {
      if (this.socket !== socket) return;
      let message: AnyRecord;
      try {
        message = JSON.parse(String(raw));
      } catch {
        return;
      }
      if (message?.type === 'result' && message.req_id === 2 && this.additions) {
        if (message.success === true) {
          for (const [id, binding] of this.additions) this.bindings.set(id, binding);
        }
        this.additions = null;
        return;
      }
      if (message?.type === 'result' && message.req_id === 1) {
        if (message.success === true) {
          this.status = 'running';
        } else {
          // One invalid dataref refuses the whole subscription; release it so a retry can ask again.
          fail();
          socket.close();
        }
        return;
      }
      if (message?.type !== 'dataref_update_values' || !message.data || typeof message.data !== 'object') return;
      for (const [idText, rawValue] of Object.entries(message.data as AnyRecord)) {
        const binding = this.bindings.get(Number(idText));
        if (!binding) continue;
        for (const consumer of binding.consumers) {
          if (consumer.position === null) {
            this.values[consumer.key] = rawValue;
          } else if (binding.indices) {
            const slot = binding.indices.indexOf(consumer.position);
            this.values[consumer.key] = Array.isArray(rawValue) ? rawValue[slot] : (binding.indices.length === 1 ? rawValue : undefined);
          } else {
            this.values[consumer.key] = Array.isArray(rawValue) ? rawValue[consumer.position] : undefined;
          }
        }
      }
    });
    const fail = () => {
      if (this.socket !== socket) return;
      this.socket = null;
      this.additions = null;
      this.status = 'error';
      this.values = Object.create(null);
      // Let the next frame re-plan and reconnect.
      this.planKey = '';
    };
    socket.on('error', fail);
    socket.on('close', fail);
  }

  close(): void {
    const socket = this.socket;
    this.socket = null;
    this.additions = null;
    this.planKey = '';
    this.status = 'disabled';
    this.values = Object.create(null);
    this.bindings = new Map();
    if (!socket) return;
    try {
      socket.removeAllListeners();
      socket.on('error', () => {});
      socket.close();
    } catch {
      // A socket that never opened has nothing left to release.
    }
  }

  snapshot(): AnyRecord {
    return { status: this.status, profileId: this.profileKey, values: { ...this.values } };
  }
}
