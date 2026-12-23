// Execute QNH and STD routes from aircraft YAML and confirm each selected side.
// The provider owns the connection, command lock and cooldown.
import type {
  AircraftIntegrationActionRoute, AircraftIntegrationNumberInput, BarometerControl, SimConnectSequenceActionRoute,
} from '../integration-engine/integration-types.js';

type Ack = { ok?: boolean; sendId?: number; sendIds?: readonly number[] };
type ExecutionRequest = {
  value?: number;
  isCurrent: () => boolean;
  capture: () => {
    raw: (id: string) => { value: unknown; updatedAt: unknown };
    decoded: (id: string) => { observed: unknown; fresh: boolean; updatedAtMs: number };
  } | null;
  sendEvent: (name: string, value: number) => Promise<Ack>;
  setNamedVar: (input: { name: string; unit: string; value: number }) => Promise<Ack>;
  executeCode: (code: string) => Promise<Ack>;
  findException?: (ids: number[], since: number) => unknown;
  now?: () => number;
  sleep?: (ms: number) => Promise<unknown>;
};

type Panel = {
  mode: number | boolean; modeAt: number; displayReady: boolean;
  inches: boolean; unitsAt: number; pressure: number | null; pressureAt: number;
};
type Panels = Record<string, Panel>;
type BarometerRoute = Extract<AircraftIntegrationActionRoute, { baro?: unknown }>;
type BarometerResult = {
  ok: boolean; code: string; error?: string; executionStarted?: boolean; noOp?: boolean; idempotent?: boolean;
  baro: { target: BarometerControl['target']; confirmedSides: string[] } & (
    { mode: 'std' } | { mode: 'qnh'; unit: 'hPa' | 'inHg'; value: number }
  );
};
class BarometerError extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

function readPanels(control: BarometerControl, sides: string[], sources: ReturnType<ExecutionRequest['capture']>,
  now: number): Panels | null {
  if (!sources) return null;
  const read = (id: string) => {
    const raw = control.adjustment === 'absolute' ? sources.raw(id) : null;
    const decoded = control.adjustment === 'detents' ? sources.decoded(id) : null;
    const time = raw && typeof raw.updatedAt === 'string' ? Date.parse(raw.updatedAt)
      : decoded?.fresh ? decoded.updatedAtMs : NaN;
    if (!Number.isFinite(time) || time > now || now - time > control.freshnessMs) return null;
    return { value: raw ? raw.value : decoded?.observed, time };
  };
  const health = read('baro.healthy')?.value;
  if (health !== true && !(control.adjustment === 'absolute' && health === 1)) return null;
  const panels: Panels = {};
  for (const side of sides) {
    const units = read(`flightGuidance.baroUnit${side === 'captain' ? 'Captain' : 'FirstOfficer'}`);
    const prefix = `baro.${side}.`;
    if (!units) return null;
    if (control.adjustment === 'detents') {
      const qnh = read(prefix + 'qnh');
      if (typeof qnh?.value !== 'boolean' || (units.value !== 'hpa' && units.value !== 'inhg')) return null;
      // A powered display may be blank until the knob leaves STD.
      const pressure = read(prefix + (control.operation === 'qnhInHg' ? 'inhg' : 'hpa'));
      panels[side] = { mode: qnh.value, modeAt: qnh.time, displayReady: true,
        inches: units.value === 'inhg', unitsAt: units.time, pressureAt: pressure?.time ?? 0,
        pressure: typeof pressure?.value === 'number' && Number.isFinite(pressure.value) ? pressure.value : null };
    } else {
      const mode = read(prefix + 'mode'), display = read(prefix + 'valueMode'), pressure = read(prefix + 'value');
      if (typeof mode?.value !== 'number' || !Object.values(control.modes).includes(mode.value)
        || typeof display?.value !== 'number' || !Object.values(control.display).includes(display.value)
        || (typeof units.value !== 'boolean' && units.value !== 0 && units.value !== 1)
        || typeof pressure?.value !== 'number' || !Number.isFinite(pressure.value)) return null;
      const scale = units.value ? 100 : 1;
      const expected = control.operation === 'std' ? control.display.std
        : control.operation === 'qnhInHg' ? control.display.inhg : control.display.hpa;
      panels[side] = { mode: mode.value, modeAt: mode.time, displayReady: display.value === expected,
        inches: Boolean(units.value), unitsAt: units.time, pressureAt: pressure.time,
        pressure: Math.round(pressure.value * scale) / scale };
    }
  }
  return panels;
}

async function setBarometer(route: BarometerRoute, control: BarometerControl,
  input: AircraftIntegrationNumberInput | undefined, request: ExecutionRequest): Promise<BarometerResult> {
  const { value, now = Date.now, sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms)) } = request;
  const { target, operation } = control;
  const sides = target === 'both' ? ['captain', 'firstOfficer'] : [target];
  const std = operation === 'std', inches = operation === 'qnhInHg', scale = inches ? 100 : 1;
  const mode = control.adjustment === 'detents' ? !std : std ? control.modes.std : control.modes.qnh;
  const started = now(), timeout = route.readbacks[0].timeoutMs;
  const deadline = control.adjustment === 'detents' ? started + control.totalTimeoutMs : Infinity;
  const sendIds: number[] = [];
  let executionStarted = false, unitsLocked = false, modeLocked = false;
  const result = (confirmedSides: string[]): BarometerResult['baro'] => std
    ? { target, mode: 'std', confirmedSides }
    : { target, mode: 'qnh', unit: inches ? 'inHg' : 'hPa', value, confirmedSides };
  const fail = (code: string, message: string): never => { throw new BarometerError(code, message); };
  const timeLimit = 'Barometer adjustment reached its time limit. No automatic retry was sent.';
  const staleContext = 'Aircraft or simulator connection changed. No further barometer writes were sent.';
  const capture = () => readPanels(control, sides, request.capture(), now());
  const checkContext = () => {
    if (!request.isCurrent()) fail('stale_baro_context', staleContext);
    if (now() >= deadline) fail('baro_readback_timeout', timeLimit);
    if (request.findException?.(sendIds, started)) fail('baro_write_rejected', control.adjustment === 'detents'
      ? 'The simulator rejected the barometer control.' : 'SimConnect rejected the barometer control.');
  };
  const current = () => {
    checkContext();
    const panels = capture();
    if (!panels) fail('baro_unavailable', control.adjustment === 'detents'
      ? 'Fresh barometer data and a powered FCU are required.' : 'Fresh barometer data and a healthy FCU are required.');
    if (unitsLocked && sides.some(id => panels[id].inches !== inches)) fail('baro_changed', 'Barometer units changed during the request.');
    if (modeLocked && sides.some(id => panels[id].mode !== mode)) fail('baro_changed', 'Barometer mode changed during the request.');
    return panels;
  };
  const wait = async (phase: string, ready: (panels: Panels) => boolean) => {
    const until = Math.min(now() + timeout, deadline);
    while (true) {
      const panels = current();
      if (now() <= until && ready(panels)) return panels;
      if (now() >= until) fail('baro_readback_timeout', `Barometer ${phase} was not confirmed. No automatic retry was sent.`);
      await sleep(Math.min(50, until - now()));
    }
  };

  // Each side has one mode write for STD. QNH writes are ordered as units, mode,
  // then either an absolute setter or the decrease/increase pair.
  const write = async (side: string, knob: 'units' | 'mode' | 'pressure' | 'decrease' | 'increase') => {
    checkContext();
    const index = sides.indexOf(side);
    let ack: Ack;
    if (route.transport === 'mobiflight-calculator') {
      if (knob === 'pressure') throw new Error('A stepped barometer needs a knob direction.');
      const code = route.codes[std ? index : index * 4 + { units: 0, mode: 1, decrease: 2, increase: 3 }[knob]];
      let timer: ReturnType<typeof setTimeout>;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new BarometerError('baro_readback_timeout', timeLimit)), Math.max(1, deadline - now()));
      });
      try {
        executionStarted = true;
        ack = await Promise.race([request.executeCode(code), timeout]);
      } finally { clearTimeout(timer); }
    } else {
      if (knob === 'decrease' || knob === 'increase') throw new Error('An absolute barometer needs a pressure value.');
      const op = route.operations[std ? index : index * 3 + { units: 0, mode: 1, pressure: 2 }[knob]];
      executionStarted = true;
      if (op.type === 'lvar') ack = await request.setNamedVar({ name: op.name, unit: op.unit, value: Number(op.value) });
      else if (op.type === 'event') {
        const spec = op.inputValue;
        const amount = spec ? value * (spec.scale ?? 1) + (spec.offset ?? 0) : op.value;
        ack = await request.sendEvent(op.name, spec?.round === 'nearest' ? Math.round(amount) : amount);
      } else throw new Error('Unreviewed barometer input.');
    }
    for (const id of [...(Array.isArray(ack?.sendIds) ? ack.sendIds : []), ack?.sendId]) {
      if (Number.isSafeInteger(id) && id >= 0 && !sendIds.includes(id)) sendIds.push(id);
    }
    checkContext();
    if (ack?.ok !== true) fail('baro_write_rejected', control.adjustment === 'detents'
      ? 'The sidecar did not accept the barometer input.' : 'The sidecar did not accept the barometer write.');
  };

  // A change of mode or units invalidates even matching digits on a linked peer.
  const pressureAfter: Record<string, number> = {}, modeAfter: Record<string, number> = {}, unitsAfter: Record<string, number> = {};
  const pressureFresh = (id: string, p: Panel) => p.pressureAt > (pressureAfter[id] ?? -Infinity);
  const modeReady = (id: string, p: Panel) => p.mode === mode && p.displayReady && p.modeAt > (modeAfter[id] ?? -Infinity);
  const ticks = (p: Panel) => p.pressure === null ? NaN : Math.round(p.pressure * scale);
  const desired = typeof value === 'number' ? Math.round(value * scale) : NaN;
  const confirmed = (id: string, p: Panel) => modeReady(id, p) && (std || (p.inches === inches
    && p.unitsAt > (unitsAfter[id] ?? -Infinity) && pressureFresh(id, p) && ticks(p) === desired));

  async function selectUnits() {
    const initial = current();
    for (const id of sides) if (initial[id].inches !== inches) {
      unitsAfter[id] = initial[id].unitsAt;
      pressureAfter[id] = initial[id].pressureAt;
    }
    for (const id of sides) {
      const p = current()[id];
      if (p.inches === inches) continue;
      unitsAfter[id] = p.unitsAt;
      pressureAfter[id] = p.pressureAt;
      await write(id, 'units');
    }
    await wait('units', panels => sides.every(id => panels[id].inches === inches
      && panels[id].unitsAt > (unitsAfter[id] ?? -Infinity)));
    unitsLocked = true;
  }

  async function selectMode() {
    const push = !std && control.adjustment === 'absolute';
    const phase = std ? (control.adjustment === 'absolute' ? 'STD mode' : 'mode') : 'QNH mode';
    const attempts = push ? control.maxPushes : 1;
    for (let pass = 0; pass < attempts; pass++) {
      const initial = current();
      if (sides.every(id => initial[id].mode === mode && (push || initial[id].displayReady))) break;
      let latest = Math.max(...sides.map(id => initial[id].modeAt));
      for (const id of sides) if (initial[id].mode !== mode || (std && !initial[id].displayReady)) {
        modeAfter[id] = initial[id].modeAt;
        if (!std) pressureAfter[id] = initial[id].pressureAt;
      }
      for (const id of sides) {
        // A push can restore QFE before QNH. Wait for both panels to catch up
        // before deciding whether the other knob still needs a push.
        if (push) await wait(phase, panels => panels[id].modeAt >= latest);
        const p = current()[id];
        if (p.mode === mode && (!std || p.displayReady)) continue;
        modeAfter[id] = p.modeAt;
        if (!std) pressureAfter[id] = p.pressureAt;
        await write(id, 'mode');
        if (push) {
          const next = await wait(phase, panels => panels[id].modeAt > p.modeAt && panels[id].mode !== p.mode);
          latest = next[id].modeAt;
        }
      }
    }
    await wait(phase, panels => sides.every(id => modeReady(id, panels[id])));
    modeLocked = true;
  }

  async function turnKnobs(maxSteps: number) {
    const inRange = (p: Panel) => ticks(p) >= Math.round(input.min * scale) && ticks(p) <= Math.round(input.max * scale);
    const initial = await wait('pressure', panels => sides.every(id => inRange(panels[id]) && pressureFresh(id, panels[id])));
    if (sides.every(id => confirmed(id, initial[id]))) return;
    const latest = Math.max(...sides.map(id => initial[id].pressureAt));
    await wait('pressure', panels => sides.every(id => panels[id].pressureAt >= latest));
    for (let step = 0; step < maxSteps; step++) {
      const before = current();
      if (sides.every(id => confirmed(id, before[id]))) return;
      let lastTurn = 0;
      const expected: Record<string, number> = {};
      for (const id of sides) {
        const start = ticks(before[id]);
        if (!inRange(before[id])) fail('baro_unavailable', 'The selected pressure readback is unavailable or outside the supported range.');
        expected[id] = start + Math.sign(desired - start);
        if (start !== desired) pressureAfter[id] = before[id].pressureAt;
      }
      const observed = (id: string, p: Panel) => {
        if (!pressureFresh(id, p)) return false;
        if (ticks(p) === expected[id]) return true;
        if (ticks(p) !== ticks(before[id])) fail('baro_changed', 'Pressure moved by an unexpected amount. Check altimeter linking or knob acceleration.');
        return false;
      };
      for (const id of sides) {
        await wait('pressure', state => state[id].pressureAt >= lastTurn);
        const p = current()[id];
        if (observed(id, p)) continue;
        if (ticks(p) !== ticks(before[id])) fail('baro_changed', 'Pressure changed during the request.');
        pressureAfter[id] = p.pressureAt;
        await write(id, ticks(p) < desired ? 'increase' : 'decrease');
        const next = await wait('pressure', state => observed(id, state[id]));
        lastTurn = next[id].pressureAt;
      }
      await wait('pressure', panels => sides.every(id => observed(id, panels[id])));
    }
  }

  try {
    if (!std && (!input || !Number.isFinite(value) || value < input.min || value > input.max
      || Math.abs(value * scale - desired) > 1e-7)) fail('invalid_baro_value', 'Enter a valid pressure in the selected units.');
    if (!std) await selectUnits();
    await selectMode();
    if (!std && control.adjustment === 'detents') await turnKnobs(control.maxSteps);
    if (!std && control.adjustment === 'absolute') {
      // A linked setter can change the peer's digits before its timestamp advances.
      const initial = current();
      for (const id of sides) if (!confirmed(id, initial[id])) pressureAfter[id] = initial[id].pressureAt;
      for (const id of sides) {
        const p = current()[id];
        if (confirmed(id, p)) continue;
        pressureAfter[id] = p.pressureAt;
        await write(id, 'pressure');
      }
      await wait('pressure', panels => sides.every(id => confirmed(id, panels[id])));
    }
    const final = current();
    if (!sides.every(id => confirmed(id, final[id]))) fail('baro_changed', 'Barometer changed before final confirmation.');
    return { ok: true, code: 'executed', ...(!executionStarted && { noOp: true, idempotent: true }), baro: result(sides) };
  } catch (error: unknown) {
    const active = request.isCurrent();
    const panels = active && now() < deadline ? capture() : null;
    const confirmedSides = panels ? sides.filter(id => confirmed(id, panels[id])) : [];
    return { ok: false, code: !active ? 'stale_baro_context' : error instanceof BarometerError ? error.code : 'baro_write_failed', executionStarted,
      error: !active ? staleContext
        : error instanceof Error ? error.message : 'Barometer control failed.', baro: result(confirmedSides) };
  }
}

// The FlyByWire A380X selects STD with a push on each active EFIS panel.
// Linked panels can change together, so recheck the selected sides before each push.
type StdPanels = Record<string, { ready: boolean; satisfied: boolean; updatedAt: number }>;

function readStdPanels(route: SimConnectSequenceActionRoute, sources: ReturnType<ExecutionRequest['capture']>,
  now: number): StdPanels | null {
  if (!sources) return null;
  const { efisStdSelection, readbacks } = route;
  const state: StdPanels = {};
  for (const target of efisStdSelection.targets) {
    const fields = [...target.prerequisiteFieldIds, target.readbackFieldId];
    const entries = fields.map(fieldId => {
      const readback = readbacks.find(candidate => candidate.fieldId === fieldId);
      const entry = sources.decoded(fieldId);
      if (!entry?.fresh || !('expectedValue' in readback)
        || typeof entry.observed !== typeof readback.expectedValue
        || (typeof entry.observed === 'number' && !Number.isFinite(entry.observed))
        || !Number.isFinite(entry.updatedAtMs) || entry.updatedAtMs > now
        || now - entry.updatedAtMs > efisStdSelection.freshnessMs) return null;
      return { matches: entry.observed === readback.expectedValue, updatedAt: entry.updatedAtMs };
    });
    if (entries.some(entry => !entry)) return null;
    const observation = entries[entries.length - 1];
    state[target.id] = {
      ready: entries.slice(0, -1).every(entry => entry.matches),
      satisfied: observation.matches,
      updatedAt: observation.updatedAt,
    };
  }
  return state;
}

async function selectEfisStd(route: SimConnectSequenceActionRoute, request: ExecutionRequest) {
  const { isCurrent, sendEvent, findException = () => null, now = Date.now,
    sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms)) } = request;
  const capture = () => readStdPanels(route, request.capture(), now());
  const targets = route.efisStdSelection.targets, ids: number[] = [], startedAt = now();
  const baselines = new Map<string, number>();
  let executionStarted = false;
  const fail = (code: string, text: string): never => { throw Object.assign(new Error(text), { code }); };
  const current = () => {
    if (!isCurrent()) fail('stale_context', 'The control context changed. No further writes were sent.');
    if (findException(ids, startedAt)) fail('transport_rejected', 'The transport rejected the control.');
    const state = capture();
    if (!state || targets.some(target => !state[target.id]?.ready)) fail('unavailable', 'Fresh control prerequisites are required.');
    return state;
  };
  const matches = (state: StdPanels, id: string) => state[id]?.ready && state[id]?.satisfied
    && (!baselines.has(id) || state[id].updatedAt > baselines.get(id));
  try {
    current();
    for (const target of targets) {
      const before = current()[target.id];
      if (before.satisfied) continue;
      baselines.set(target.id, before.updatedAt);
      const operation = route.operations[target.operationIndex];
      // Registry validation restricts this operation to fixed numeric events.
      if (operation.type !== 'event' || typeof operation.value !== 'number') {
        throw new Error('Invalid EFIS STD operation.');
      }
      executionStarted = true;
      const ack = await sendEvent(operation.name, operation.value);
      for (const id of [...(Array.isArray(ack?.sendIds) ? ack.sendIds : []), ack?.sendId]) {
        if (Number.isSafeInteger(id) && id >= 0 && !ids.includes(id)) ids.push(id);
      }
      if (ack?.ok !== true) fail('write_rejected', 'The transport did not accept the write.');
    }
    // Confirmation windows begin after the ordered dispatch.
    const dispatchedAt = now();
    const deadlines = new Map(targets.map(target => [target.id, dispatchedAt
      + route.readbacks.find(readback => readback.fieldId === target.readbackFieldId).timeoutMs]));
    while (true) {
      const state = current();
      const pending = targets.filter(target => !matches(state, target.id));
      if (!pending.length) break;
      const remaining = Math.min(...pending.map(target => deadlines.get(target.id) - now()));
      if (remaining <= 0) fail('readback_timeout', 'The setting was not confirmed. No automatic retry was sent.');
      await sleep(Math.min(50, remaining));
    }
    return { ok: true, code: 'executed', executionStarted, noOp: !executionStarted,
      confirmedTargets: targets.map(target => target.id) };
  } catch (error) {
    // Retired contexts and correlated transport failures cannot confirm current settings.
    const state = isCurrent() && !findException(ids, startedAt) ? capture() : null;
    return { ok: false, code: error.code || 'failed', error: error.message, executionStarted,
      confirmedTargets: state ? targets.filter(target => matches(state, target.id)).map(target => target.id) : [] };
  }
}

export function resolveBarometerExecution(input: AircraftIntegrationNumberInput | undefined, route: AircraftIntegrationActionRoute): {
  requiresCalculatorTransport: boolean;
  execute: (request: ExecutionRequest) => Promise<BarometerResult>;
} | null {
  if (!('baro' in route) || !route.baro) return null;
  const baro = route.baro;
  if ('adjustment' in baro) {
    return {
      requiresCalculatorTransport: route.transport === 'mobiflight-calculator',
      execute: (request: ExecutionRequest) => setBarometer(route, baro, input, request),
    };
  }
  if (route.transport !== 'simconnect-sequence') return null;
  if (route.efisStdSelection) {
    return {
      requiresCalculatorTransport: false,
      execute: async (request: ExecutionRequest) => {
        const { confirmedTargets, ...result } = await selectEfisStd(route, request);
        const failures = {
          stale_context: ['stale_baro_context', 'Aircraft or simulator connection changed. No further barometer writes were sent.'],
          transport_rejected: ['baro_write_rejected', 'SimConnect rejected the barometer control.'],
          write_rejected: ['baro_write_rejected', 'The sidecar did not accept the barometer write.'],
          unavailable: ['baro_unavailable', 'Fresh, active EFIS panels are required.'],
          readback_timeout: ['baro_readback_timeout', 'STD was not confirmed. No automatic retry was sent.'],
        };
        const failure = failures[result.code];
        return {
          ...result,
          ...(result.ok ? {} : { code: failure?.[0] || (result.code === 'failed' ? 'baro_failed' : result.code), error: failure?.[1] || result.error }),
          baro: { target: baro.target, mode: 'std', confirmedSides: confirmedTargets },
        };
      },
    };
  }
  return null;
}
