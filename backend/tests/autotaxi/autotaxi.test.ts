import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { planTaxiRoute, planTaxiToStand, findParking, listParkingOptions, localPosition, distance, validateTaxiRoutePlanning,
  DEFAULT_TAXI_ROUTE_PLANNING, type TaxiGraph, type TaxiRoutePlanning } from '../../autotaxi/route.js';
import { createTaxiGuidanceSession, type TaxiAirport, type TaxiObservation } from '../../autotaxi/session.js';
import { buildTaxiScene } from '../../autotaxi/scene.js';
import { isClientMessageAuthorized } from '../../core/messages/client-message-authorization.js';

function graph(): TaxiGraph {
  return { complete: true,
    points: [[0, 0, 0, 1], [1, 0, 100, 1], [2, 0, 200, 2], [3, 0, 260, 1], [4, 1000, 260, 1]].map(([id, x, z, type]) => ({ id, x, z, type, orientation: 0 })),
    paths: [[0, 1], [1, 2], [2, 3], [3, 4]].map(([start, end], id) => ({ id, start, end, type: id === 3 ? 2 : 1, runway: id === 3 ? '09' : null, widthM: 45 })),
  };
}
const plan = (g = graph()) => planTaxiRoute(g, { x: 0, z: 10 }, 0, '09', '27', { x: 0, z: 260 });

test('route uses real holding point and leaves 30 metres of nose clearance', () => {
  const route = plan();
  assert.deepEqual(route.holdShort, { x: 0, z: 200 });
  assert.deepEqual(route.points.at(-1), { x: 0, z: 170 });
  assert.equal(route.lengthM, 160);
  assert.equal(route.runwayTravelM, 0);
});

test('route planning settings change hold clearance and scenery width eligibility without changing the holding point', () => {
  const g = graph();
  for (const path of g.paths) if (path.type === 1) path.widthM = 15;
  const small: TaxiRoutePlanning = { holdShortOffsetM: 8, minPathWidthM: 6 };
  const wide: TaxiRoutePlanning = { holdShortOffsetM: 45, minPathWidthM: 20 };
  const make = (planning: TaxiRoutePlanning) => planTaxiRoute(g, { x: 0, z: 10 }, 0, '09', '27', { x: 0, z: 260 }, planning);
  const smallRoute = make(small);
  assert.deepEqual(smallRoute.holdShort, { x: 0, z: 200 });
  assert.deepEqual(smallRoute.points.at(-1), { x: 0, z: 192 });
  assert.throws(() => make(wide), /narrower than 20 m/);
  for (const path of g.paths) if (path.type === 1) path.widthM = 23;
  const wideRoute = make(wide);
  assert.deepEqual(wideRoute.points.at(-1), { x: 0, z: 155 });
  assert.deepEqual(wideRoute.holdShort, smallRoute.holdShort);
});

test('invalid route planning settings cannot enter route planning and validated values are immutable', () => {
  for (const changed of [{ minPathWidthM: -1 }, { minPathWidthM: 61 }, { minPathWidthM: NaN }, { holdShortOffsetM: 2 }, { holdShortOffsetM: Infinity }]) {
    const invalid = { ...DEFAULT_TAXI_ROUTE_PLANNING, ...changed };
    assert.throws(() => planTaxiRoute(graph(), { x: 0, z: 10 }, 0, '09', '27', { x: 0, z: 260 }, invalid), /Invalid taxi route setting/);
    assert.throws(() => planTaxiToStand(standGraph(), { x: -300, z: 0 }, 90, 'D12', invalid), /Invalid taxi route setting/);
  }
  const original: { minPathWidthM: number; holdShortOffsetM: number } = { ...DEFAULT_TAXI_ROUTE_PLANNING };
  const validated = validateTaxiRoutePlanning(original);
  original.holdShortOffsetM = 50;
  assert.equal(validated.holdShortOffsetM, 30);
  assert(Object.isFrozen(validated));
});

test('route retains a longer junction approach when the cheapest arrival cannot take the onward turn', () => {
  // Northbound 1 -> 2 is cheaper but cannot make the 129-degree turn to 5.
  // Arriving via 3 -> 4 -> 2 faces east and permits the same onward link.
  const g: TaxiGraph = { complete: true,
    points: [[0, 0, 0], [1, 0, 500], [2, 0, 1000], [3, -500, 750], [4, -500, 1000], [5, 500, 600]]
      .map(([id, x, z]) => ({ id, x, z, type: 1, orientation: 0 })),
    paths: [[0, 1], [1, 2], [1, 3], [3, 4], [4, 2], [2, 5]]
      .map(([start, end], id) => ({ id, start, end, type: 1, runway: null, widthM: 30 })),
    parkings: [{ id: 100, type: 9, name: 10, suffix: 0, number: 1, headingDeg: 130, radiusM: 25, x: 600, z: 500 }],
  };
  g.paths.push({ id: 6, start: 5, end: 100, type: 3, runway: null, widthM: 30 });
  const route = planTaxiToStand(g, { x: 0, z: 10 }, 0, 'Gate 1');
  const withoutShortcut = planTaxiToStand({ ...g, paths: g.paths.filter(p => p.id !== 1) }, { x: 0, z: 10 }, 0, 'Gate 1');
  assert.deepEqual(route.points, withoutShortcut.points, 'an unusable shortcut cannot suppress the valid approach');
  assert.deepEqual(route.points, [{ x: 0, z: 10 }, ...[1, 3, 4, 2, 5].map(id => {
    const { x, z } = g.points.find(point => point.id === id)!;
    return { x, z };
  }), { x: 600, z: 500 }]);
  assert.equal(route.runwayTravelM, 0);
});

test('SDK PATH links route like TAXI links; parking, vehicle and closed links do not', () => {
  // Default scenery such as YMML builds nearly its whole network from type 4 PATH links.
  const paths = graph(); for (const p of paths.paths) if (p.type === 1) p.type = 4;
  assert.equal(plan(paths).lengthM, 160);
  for (const type of [3, 5, 6, 7, 8]) {
    const g = graph(); g.paths[2].type = type;
    assert.throws(() => plan(g), /hold-short/);
  }
});

test('links narrower than 10 m are ignored and reported when no hold can be reached', () => {
  const ok = graph(); for (const p of ok.paths) if (p.type !== 2) p.widthM = 10;
  assert.equal(plan(ok).lengthM, 160);
  const narrow = graph(); narrow.paths[2].widthM = 9.9;
  assert.throws(() => plan(narrow), /hold-short point.*1 taxiway links narrower than 10 m/);
  const missing = graph(); missing.points[2].type = 1;
  assert.throws(() => plan(missing), (err: Error) => /hold-short point/.test(err.message) && !/narrower/.test(err.message));
});

test('runway crossings through shared taxiway nodes are allowed', () => {
  const g = graph();
  g.points.push({ id: 5, x: -500, z: 100, type: 1, orientation: 0 });
  g.paths.push({ id: 5, start: 5, end: 1, type: 2, runway: '18', widthM: 45 });
  assert.equal(plan(g).lengthM, 160);
  assert.equal(plan(g).runwayTravelM, 0);
});

test('prefers a taxiway detour to travelling along an intervening runway; permits necessary runway travel', () => {
  const g = graph();
  g.paths[1] = { ...g.paths[1], type: 2, runway: '18' };
  assert.equal(plan(g).runwayTravelM, 100);
  g.points.push({ id: 5, x: 100, z: 100, type: 1, orientation: 0 }, { id: 6, x: 100, z: 200, type: 1, orientation: 0 });
  for (const [start, end] of [[1, 5], [5, 6], [6, 2]]) g.paths.push({ id: g.paths.length, start, end, type: 1, runway: null, widthM: 23 });
  assert.equal(plan(g).runwayTravelM, 0);
  assert(plan(g).lengthM > 160);
});

// Synthetic layouts below use plausible geometry: holds 60-80 m off a 30 m
// runway, a parallel taxiway 160 m off, and entries 220-700 m apart.
const layout = (points: number[][], paths: number[][], runway = '09'): TaxiGraph => ({ complete: true,
  points: points.map(([id, x, z, type]) => ({ id, x, z, type, orientation: 0 })),
  paths: paths.map(([start, end, type], id) => ({ id, start, end, type, runway: type === 2 ? runway : null, widthM: 30 })),
});

test('the start-of-runway hold beats nearer intersections; without it the route takes the most runway, not the cheapest taxi', () => {
  // Synthetic. Runway 09 from x 0 to 1000; holds at the start (2), 400 m in (6) and 700 m in (10).
  const points = [[1, 0, 100, 1], [2, 0, 200, 2], [3, 0, 260, 1], [4, 1000, 260, 1], [5, 400, 100, 1], [6, 400, 200, 2],
    [7, 400, 260, 1], [9, 700, 260, 1], [10, 700, 200, 2], [11, 700, 100, 1], [12, 700, 0, 1]];
  const paths = [[1, 2, 1], [2, 3, 1], [3, 7, 2], [7, 9, 2], [9, 4, 2], [1, 5, 1], [5, 6, 1], [6, 7, 1], [5, 11, 1], [11, 10, 1], [10, 9, 1], [12, 11, 1]];
  const route = planTaxiRoute(layout(points, paths), { x: 700, z: 10 }, 0, '09', '27', { x: 0, z: 260 });
  assert.deepEqual(route.holdShort, { x: 0, z: 200 });
  assert.deepEqual([route.entryM, route.departureEnd, route.startFound], [0, true, true]);
  // The start hold's taxiway is missing: 400 m in beats the cheaper 700 m.
  const fallback = planTaxiRoute(layout(points, paths.filter(([a, b]) => !(a === 1 && b === 2))), { x: 700, z: 10 }, 0, '09', '27', { x: 0, z: 260 });
  assert.deepEqual(fallback.holdShort, { x: 400, z: 200 });
  assert.deepEqual([fallback.entryM, fallback.departureEnd, fallback.startFound], [400, false, true]);
});

test('an angled start entry is judged where it joins the runway, so a cheaper intersection 220 m in does not win', () => {
  // Synthetic. The start entry leaves the runway end at about 39 degrees; its
  // hold line projects 100 m along the runway but its taxiway joins at 0 m.
  const points = [[3, 0, 260, 1], [7, 220, 260, 1], [4, 1000, 260, 1], [20, 100, 180, 2], [21, 180, 100, 1],
    [22, 220, 200, 2], [23, 220, 100, 1], [24, 400, 100, 1], [25, 400, 0, 1]];
  const paths = [[3, 7, 2], [7, 4, 2], [3, 20, 1], [20, 21, 1], [22, 7, 1], [22, 23, 1], [21, 23, 1], [23, 24, 1], [25, 24, 1]];
  const route = planTaxiRoute(layout(points, paths), { x: 400, z: 10 }, 0, '09', '27', { x: 0, z: 260 });
  assert.deepEqual(route.holdShort, { x: 100, z: 180 });
  assert.deepEqual([route.entryM, route.departureEnd], [0, true]);
});

test('recorded YMML: a start north of runway 27 gets the intersection, reported as not the start', () => {
  // Real MSFS 2024 default scenery (25 October 2026). Both start holds for 27
  // are south of the runway and routes never cross the runway they serve.
  const recorded = JSON.parse(readFileSync(join(process.cwd(), 'tests/fixtures/pushback-ymml-g41a.json'), 'utf8'));
  const airport = recorded.airport, threshold = localPosition(airport.threshold.lat, airport.threshold.lon, airport.origin);
  const route = planTaxiRoute(airport.graph, { x: -376.6, z: 2183.3 }, 155.2, '27', '09', threshold, { minPathWidthM: 10, holdShortOffsetM: 25 });
  assert.deepEqual([route.entryM, route.departureEnd, route.startFound], [650, false, true]);
  // The hold choice does not depend on the order of the scenery data.
  const reversed = { ...airport.graph, points: [...airport.graph.points].reverse(), paths: [...airport.graph.paths].reverse() };
  const again = planTaxiRoute(reversed, { x: -376.6, z: 2183.3 }, 155.2, '27', '09', threshold, { minPathWidthM: 10, holdShortOffsetM: 25 });
  assert.deepEqual([again.holdShort, again.entryM, again.departureEnd], [route.holdShort, route.entryM, route.departureEnd]);
});

test('incomplete graphs, missing holding points, invalid edges and off-taxiway starts fail closed', () => {
  assert.throws(() => plan({ ...graph(), complete: false }), /Full simulator taxiway/);
  const missing = graph(); missing.points[2].type = 1;
  assert.throws(() => plan(missing), /hold-short/);
  const invalid = graph(); invalid.paths[0].end = 999;
  assert.throws(() => plan(invalid), /Incomplete/);
  // On the centreline but facing across it: no connector can absorb a 90° turn.
  assert.throws(() => planTaxiRoute(graph(), { x: 0, z: 10 }, 90, '09', '27', { x: 0, z: 260 }), /turn onto/);
  assert.throws(() => planTaxiRoute(graph(), { x: 200, z: 10 }, 0, '09', '27', { x: 0, z: 260 }), /No taxiway within 150 m/);
  // Facing away from the only onward taxiway.
  assert.throws(() => planTaxiRoute(graph(), { x: 20, z: 10 }, 180, '09', '27', { x: 0, z: 260 }), /No forward|turn onto/);
  // A connector that would cross a runway is never planned.
  const crossing = graph();
  crossing.points.push({ id: 5, x: 30, z: -200, type: 1, orientation: 0 }, { id: 6, x: 30, z: 400, type: 1, orientation: 0 });
  crossing.paths.push({ id: 5, start: 5, end: 6, type: 2, runway: '18', widthM: 45 });
  assert.throws(() => planTaxiRoute(crossing, { x: 80, z: 40 }, 300, '09', '27', { x: 0, z: 260 }), /turn onto/);
  assert(planTaxiRoute(graph(), { x: 80, z: 40 }, 300, '09', '27', { x: 0, z: 260 }).joinM > 50, 'the same start plans without the runway');
});

test('planner joins the network from an apron position over a straight connector and reports it', () => {
  // 20 m east of the taxiway, facing north: a shallow connector ahead, never a
  // right-angle dash to the nearest point.
  const route = planTaxiRoute(graph(), { x: 20, z: 10 }, 0, '09', '27', { x: 0, z: 260 });
  assert.deepEqual(route.points[0], { x: 20, z: 10 });
  const joined = route.points[1];
  assert(Math.abs(joined.x) < 0.001 && joined.z > 30, JSON.stringify(joined));
  assert(Math.abs(route.joinM - distance(route.points[0], joined)) < 0.001);
  assert(route.joinM > 20 && route.joinM < 90);
  const first = Math.abs(Math.atan2(joined.x - 20, joined.z - 10) * 180 / Math.PI);
  assert(first <= 45, `first turn ${first}`);
  assert.deepEqual(route.points.at(-1), { x: 0, z: 170 });
  // The connector counts in the route length; a start on the line reports no join.
  assert(route.lengthM > 160);
  assert.equal(plan().joinM, 0);
  // Facing the taxiway from across the apron also plans a join.
  const across = planTaxiRoute(graph(), { x: 60, z: 40 }, 300, '09', '27', { x: 0, z: 260 });
  assert(across.joinM > 40);
});

// Runway 09/27 along z = 0 with an exit at x = 200, a taxiway north then west,
// and Gate D 12 on its own lead-in link north of the last taxi node.
function standGraph(): TaxiGraph {
  return { complete: true,
    points: [[10, -1000, 0], [11, 1000, 0], [12, 200, 0], [13, 200, 150], [14, 0, 150], [15, 400, 0], [16, 300, 100]]
      .map(([id, x, z]) => ({ id, x, z, type: 1, orientation: 0 })),
    paths: [
      { id: 0, start: 10, end: 12, type: 2, runway: '09', widthM: 45 }, { id: 1, start: 12, end: 15, type: 2, runway: '09', widthM: 45 },
      { id: 2, start: 15, end: 11, type: 2, runway: '09', widthM: 45 },
      { id: 3, start: 12, end: 13, type: 1, runway: null, widthM: 23 }, { id: 4, start: 13, end: 14, type: 1, runway: null, widthM: 23 },
      // A high-speed exit angled back towards the west: usable only for 27 arrivals.
      { id: 5, start: 15, end: 16, type: 1, runway: null, widthM: 23 }, { id: 6, start: 16, end: 13, type: 1, runway: null, widthM: 23 },
      { id: 7, start: 14, end: 0, type: 3, runway: null, widthM: 6 },
    ],
    parkings: [{ id: 0, type: 9, name: 15, suffix: 0, number: 12, headingDeg: 0, radiusM: 18, x: 0, z: 200 },
      { id: 1, type: 1, name: 6, suffix: 13, number: 3, headingDeg: 90, radiusM: 12, x: 600, z: 300 }],
  };
}

test('stands are named from the SDK enums and matched loosely', () => {
  const g = standGraph();
  assert.deepEqual(listParkingOptions(g), [
    { label: 'Gate D 12', typeLabel: 'Medium gate' }, { label: 'S Parking 3B', typeLabel: 'GA ramp' },
  ]);
  const types = standGraph();
  types.parkings = [
    { ...g.parkings![0], type: 10, number: 10 }, { ...g.parkings![0], type: 8, number: 2 },
    { ...g.parkings![0], type: 5, number: 3 }, { ...g.parkings![0], type: 0, number: 4 },
    { ...g.parkings![0], type: 99, number: 5 }, { ...g.parkings![0], type: 10, number: 2 },
  ];
  assert.deepEqual(listParkingOptions(types), [
    { label: 'Gate D 2', typeLabel: 'Small gate' }, { label: 'Gate D 3', typeLabel: 'Cargo ramp' },
    { label: 'Gate D 4', typeLabel: 'Unspecified type' }, { label: 'Gate D 5', typeLabel: 'Unknown type' },
    { label: 'Gate D 10', typeLabel: 'Heavy gate' },
  ], 'use scenery type, natural order, and the same first duplicate as routing');
  for (const query of ['D12', 'd 12', 'Gate D 12', 'GATE D12', '12']) assert.equal(findParking(g, query).id, 0, query);
  assert.equal(findParking(g, 'Parking 3B').id, 1);
  assert.throws(() => findParking(g, 'E3'), /No stand "E3"/);
  assert.equal(findParking(g, '3').id, 1, 'a bare number matches the stand number');
  const twin = standGraph(); twin.parkings!.push({ ...twin.parkings![1], id: 2, name: 2 });
  assert.throws(() => findParking(twin, '3'), /used 2 times here: S Parking 3B, N Parking 3B/);
  assert.throws(() => findParking(g, ''), /Enter a gate/);
});

test('after landing the planner rolls to a usable exit, follows taxiways and ends on the stand', () => {
  const g = standGraph();
  const route = planTaxiToStand(g, { x: -300, z: 0 }, 90, 'D12');
  assert.equal(route.kind, 'stand');
  assert.equal(route.label, 'Gate D 12');
  assert.equal(route.joinM, 0);
  assert.deepEqual(route.points.at(-1), { x: 0, z: 200 }, 'no hold-short trim before a stand');
  assert.deepEqual(route.stand && { x: route.stand.x, z: route.stand.z, radiusM: route.stand.radiusM }, { x: 0, z: 200, radiusM: 18 });
  assert(Math.abs(route.runwayTravelM - 500) < 0.01, 'roll-out to the exit counts as runway travel');
  assert(!route.points.some(p => p.x === 300 && p.z === 100), 'the backward-angled exit is not used');
  assert(Math.abs(route.lengthM - 900) < 0.01);
  // Past the last forward exit, the only remaining exit needs a 135° turn: refused rather than driven.
  assert.throws(() => planTaxiToStand(g, { x: 300, z: 0 }, 90, 'D12'), /No forward taxi route to Gate D 12/);
  // A stand with no lead-in link, and a departure plan never enters a stand link.
  const orphan = standGraph(); orphan.paths = orphan.paths.filter(p => p.type !== 3);
  assert.throws(() => planTaxiToStand(orphan, { x: -300, z: 0 }, 90, 'D12'), /isn't connected to the taxiway network/);
});

test('guidance lists stands and plans a stand route while rolling out after landing', async () => {
  const now = 1000;
  const profileKey = 'bundled/msfs/pmdg-737';
  const asked: (string | null)[] = [];
  // Rolling out on runway 09 at 25 kt, 500 m before the exit.
  const sample = (): TaxiObservation => ({ x: 0, z: 0, lat: 0, lon: -300 / 6371000 * 180 / Math.PI,
    headingDeg: 90, speedKts: 25, timeMs: now, guidanceReady: true, profileKey, profileRevision: 1, generation: 1 });
  const session = createTaxiGuidanceSession({ now: () => now, capture: sample,
    airport: async (_icao, runway) => { asked.push(runway); return { origin: { lat: 0, lon: 0 }, graph: standGraph(), threshold: null, reciprocal: null }; } });
  const client = {};
  const listed: any = await session.request({ operation: 'parkings', icao: 'TEST' }, client);
  assert.deepEqual(listed.stands, ['Gate D 12', 'S Parking 3B']);
  assert.deepEqual(listed.standOptions, [
    { label: 'Gate D 12', typeLabel: 'Medium gate' }, { label: 'S Parking 3B', typeLabel: 'GA ramp' },
  ]);
  assert.deepEqual(asked, [null]);
  const preview: any = await session.request({ operation: 'preview', icao: 'TEST', runway: '', parking: 'd 12', profileKey, profileRevision: 1 }, client);
  assert.match(preview.reason, /900 m to Gate D 12/);
  assert.equal(preview.preview.kind, 'stand');
  assert.equal(preview.preview.label, 'Gate D 12');
  assert.equal(preview.scene?.stands.length, 1, 'only the stand near the route is drawn');
  assert.equal(preview.scene?.stands[0].label, 'Gate D 12');
  assert.deepEqual(asked, [null, null], 'a stand route loads the airport without a runway');
});

test('planner rejects an immediate reversal and a taxi link crossing the destination runway without a shared node', () => {
  const reverse = graph();
  reverse.points.push({ id: 5, x: 0, z: -100, type: 1, orientation: 0 });
  reverse.paths = reverse.paths.filter(p => p.id !== 1);
  reverse.paths.push({ id: 10, start: 0, end: 2, type: 1, widthM: 45, runway: null });
  // The join onto the stub ending at node 1 can only double back, so the
  // planner falls through to the join that continues to node 2 instead.
  const around = plan(reverse);
  assert.equal(around.lengthM, 160);
  assert(!around.points.some(p => p.x === 0 && p.z === 100), 'never routes through the dead-end stub');
  // With the only other way round starting behind the aircraft (and the
  // parallel taxiway beyond join range), the reversal is refused, not driven.
  reverse.paths = reverse.paths.filter(p => p.id !== 10);
  reverse.points.push({ id: 6, x: -200, z: 0, type: 1, orientation: 0 }, { id: 7, x: -200, z: 200, type: 1, orientation: 0 });
  for (const [id, start, end] of [[11, 0, 6], [12, 6, 7], [13, 7, 2]]) reverse.paths.push({ id, start, end, type: 1, widthM: 45, runway: null });
  assert.throws(() => plan(reverse), /No forward/);
  const crossing = graph();
  crossing.points[1] = { ...crossing.points[1], x: 100, z: 350 };
  crossing.points[0] = { ...crossing.points[0], x: 100, z: 450 };
  assert.throws(() => planTaxiRoute(crossing, { x: 100, z: 440 }, 180, '09', '27', { x: 0, z: 260 }), /No forward/);
});

test('airport projection uses true east/north metres including southern latitudes', () => {
  const origin = { lat: -34, lon: 151 };
  const delta = 100 / 6371000 * 180 / Math.PI;
  const p = localPosition(origin.lat + delta, origin.lon + delta / Math.cos(origin.lat * Math.PI / 180), origin);
  assert(Math.abs(p.x - 100) < 0.001 && Math.abs(p.z - 100) < 0.001);
});

test('pushback commands require aircraft-control authorization and the retired Autotaxi message is refused', () => {
  assert.equal(isClientMessageAuthorized({}, 'pushback'), false);
  assert.equal(isClientMessageAuthorized({ __ffAircraftControlClient: true }, 'pushback'), true);
  for (const client of [{}, { __ffAircraftControlClient: true }, { __ffPrivilegedClient: true }]) {
    assert.equal(isClientMessageAuthorized(client, 'autotaxi'), false);
  }
});

test('route planning keeps its original owner lease and publishes nothing after disconnect or heartbeat expiry', async () => {
  for (const interruption of ['disconnect', 'expiry', 'late-heartbeat', 'live-heartbeats']) {
    let now = 1000, connected = true;
    let finish!: (value: TaxiAirport) => void;
    const sample = (): TaxiObservation => ({ x: 0, z: 10, lat: 10 / 6371000 * 180 / Math.PI, lon: 0,
      headingDeg: 0, speedKts: 0, timeMs: now, guidanceReady: true, profileKey: 'test', profileRevision: 1, generation: 1 });
    const session = createTaxiGuidanceSession({ now: () => now, capture: sample,
      airport: () => new Promise(resolve => { finish = resolve; }) });
    const client = {};
    const preview = session.request({ operation: 'preview', icao: 'TEST', runway: '09', profileKey: 'test', profileRevision: 1 }, client, () => connected);
    const result = preview.then(value => ({ value, error: null }), error => ({ value: null, error }));
    if (interruption === 'disconnect') connected = false;
    for (let i = 0; i < 5; i++) {
      now += 1000;
      // Another viewer's polls never keep this request alive, and a lapsed lease is not renewed.
      await session.request({ operation: 'status' }, interruption === 'expiry' || interruption === 'late-heartbeat' && i < 4 ? {} : client);
    }
    finish({ origin: { lat: 0, lon: 0 }, graph: graph(), threshold: { lat: 260 / 6371000 * 180 / Math.PI, lon: 0 }, reciprocal: '27' });
    const completed = await result;
    if (interruption === 'live-heartbeats') {
      assert.equal(completed.error, null, interruption);
      assert.ok(completed.value?.sceneKey, interruption);
    } else {
      assert.match(completed.error?.message || '', /Connection lost or status updates stopped/, interruption);
      assert.equal(session.state().sceneKey, null, interruption);
    }
    assert.equal(session.state().canGuide, true, `${interruption}: the planning slot is released`);
  }
});

test('diagram scene clips pavement around the route, builds runway slabs once per pair, and follows the aircraft', async () => {
  const g = graph();
  g.points.push({ id: 9, x: 5000, z: 5000, type: 1, orientation: 0 }, { id: 10, x: 5100, z: 5000, type: 1, orientation: 0 });
  g.paths.push({ id: 9, start: 9, end: 10, type: 4, runway: null, widthM: 23 }, { id: 10, start: 0, end: 1, type: 6, runway: null, widthM: 8 });
  const origin = { lat: 0, lon: 0 };
  const runways = [{ id: '09', reciprocal: '27', threshold: origin, headingDeg: 90, lengthM: 1000, widthM: 45 },
    { id: '27', reciprocal: '09', threshold: { lat: 0, lon: 1000 / 6371000 * 180 / Math.PI }, headingDeg: 270, lengthM: 1000, widthM: 45 }];
  const scene = buildTaxiScene(g, plan(g), origin, runways);
  assert.equal(scene.links.length, 4, 'distant pavement and vehicle links are excluded');
  assert.equal(scene.runways.length, 1);
  assert.equal(scene.runways[0].corners.length, 4);
  assert.ok(Math.abs(scene.runways[0].corners[1].x - 1000) < 1 && Math.abs(Math.abs(scene.runways[0].corners[1].z) - 22.5) < 1);
  const now = 1000;
  const sample = (): TaxiObservation => ({ x: 0, z: 0, lat: 10 / 6371000 * 180 / Math.PI, lon: 0, headingDeg: 0, speedKts: 0, timeMs: now,
    guidanceReady: true, profileKey: 'p', profileRevision: 1, generation: 1 });
  const session = createTaxiGuidanceSession({ now: () => now, capture: sample,
    airport: async () => ({ origin, graph: graph(), threshold: { lat: 260 / 6371000 * 180 / Math.PI, lon: 0 }, reciprocal: '27', runways }) });
  const client = {};
  const request = { operation: 'preview', icao: 'TEST', runway: '09', profileKey: 'p', profileRevision: 1 };
  const before = await session.request({ operation: 'status' }, client);
  assert.equal(before.aircraft, null); assert.equal(before.sceneKey, null);
  assert.deepEqual([before.canGuide, before.currentProfileKey, before.currentProfileRevision], [true, 'p', 1]);
  await assert.rejects(session.request({ ...request, profileRevision: 2 }, client), /Aircraft changed/);
  const preview: any = await session.request(request, client);
  assert.ok(preview.scene && preview.scene.runways.length === 1 && preview.sceneKey === preview.scene.key);
  assert.ok(Math.abs(preview.aircraft.z - 10) < 0.01 && preview.aircraft.headingDeg === 0, 'preview places the aircraft on the diagram');
  assert.equal(preview.preview.points.length, 3); assert.deepEqual(preview.preview.holdShort, { x: 0, z: 200 });
  const status: any = await session.request({ operation: 'status' }, client);
  assert.equal(status.scene, undefined, 'scene is only sent when asked for');
  assert.equal(status.sceneKey, preview.sceneKey);
  assert.ok((await session.request({ operation: 'status', scene: true }, client) as any).scene);
});
