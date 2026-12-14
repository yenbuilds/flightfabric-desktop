/** The two aircraft-size settings route planning consumes. */
export type TaxiRoutePlanning = Readonly<{
  /** Minimum authored scenery-link width; scenery is not a clearance survey. */
  minPathWidthM: number;
  /** Distance from reference point to the hold line, including nose clearance. */
  holdShortOffsetM: number;
}>;
export const DEFAULT_TAXI_ROUTE_PLANNING: TaxiRoutePlanning = Object.freeze({ minPathWidthM: 10, holdShortOffsetM: 30 });
const PLANNING_BOUNDS = { minPathWidthM: [2, 60], holdShortOffsetM: [3, 80] } as const;

/** Validate and copy so caller mutation cannot change a plan already in use. */
export function validateTaxiRoutePlanning(value: TaxiRoutePlanning): TaxiRoutePlanning {
  for (const [key, [min, max]] of Object.entries(PLANNING_BOUNDS)) {
    const n = value?.[key as keyof typeof PLANNING_BOUNDS];
    if (!Number.isFinite(n) || n < min || n > max) throw new Error(`Invalid taxi route setting: ${key}.`);
  }
  return Object.freeze({ minPathWidthM: value.minPathWidthM, holdShortOffsetM: value.holdShortOffsetM });
}

/** Taxiway graph routing in metres east/north of the airport reference. */
export type Point = { x: number; z: number };
export type TaxiPoint = Point & { id: number; type: number; orientation: number };
export type TaxiPath = { id: number; type: number; widthM: number; start: number; end: number; runway: string | null };
/** SDK TAXI_PARKING record. name and suffix are SDK enums: 1-9 ramp areas, 10 GATE, 11 DOCK, 12-37 GATE_A..GATE_Z (suffix likewise A..Z). */
export type TaxiParking = { id: number; type: number; name: number; suffix: number; number: number; headingDeg: number; radiusM: number; x: number; z: number };
export type TaxiParkingOption = { label: string; typeLabel: string };
export type TaxiGraph = { complete: boolean; points: TaxiPoint[]; paths: TaxiPath[]; parkings?: TaxiParking[] };
export type TaxiStand = Point & { headingDeg: number; radiusM: number; label: string };
export type TaxiRoute = { points: Point[]; kind: 'hold' | 'stand'; label: string; runway: string; lengthM: number; runwayTravelM: number; joinM: number; holdShort: Point;
  /** Where the hold's taxiway joins the runway, metres from the runway's start in 10 m steps; 0 for a stand. */
  entryM: number;
  /** The hold is at the start of the runway; always true for a stand. */
  departureEnd: boolean;
  /** The scenery has a hold at the start of the runway at all; always true for a stand. */
  startFound: boolean;
  stand?: TaxiStand };
export const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.z - b.z);
export const bearing = (a: Point, b: Point): number => Math.atan2(b.x - a.x, b.z - a.z) * 180 / Math.PI;
export const angle = (degrees: number): number => ((degrees + 540) % 360 + 360) % 360 - 180;
export function project(p: Point, a: Point, b: Point): { point: Point; t: number; distance: number } {
  const length2 = (b.x - a.x) ** 2 + (b.z - a.z) ** 2;
  const t = length2 ? Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.z - a.z) * (b.z - a.z)) / length2)) : 0;
  const point = { x: a.x + t * (b.x - a.x), z: a.z + t * (b.z - a.z) };
  return { point, t, distance: distance(p, point) };
}
export function normalizeRunway(value: unknown): string {
  if (typeof value !== 'string' || !/^(0?[1-9]|[12][0-9]|3[0-6])[LRC]?$/.test(value.trim().toUpperCase())) throw new Error('Enter a runway such as 16L or 27.');
  return value.trim().toUpperCase().padStart(/[LRC]$/i.test(value.trim()) ? 3 : 2, '0');
}
export function localPosition(lat: number, lon: number, origin: { lat: number; lon: number }): Point {
  return { x: angle(lon - origin.lon) * Math.PI / 180 * 6371000 * Math.cos(origin.lat * Math.PI / 180),
    z: (lat - origin.lat) * Math.PI / 180 * 6371000 };
}
const isPoint = (p: Point): boolean => Number.isFinite(p?.x) && Number.isFinite(p?.z) && Math.abs(p.x) < 100000 && Math.abs(p.z) < 100000;
const hold = (p: TaxiPoint): boolean => [2, 4, 5, 6].includes(p.type);
// SDK TAXI_PATH types: 1 TAXI, 2 RUNWAY, 3 PARKING, 4 PATH. Default scenery
// (e.g. YMML) builds nearly its whole network from PATH links, so treat
// TAXI and PATH alike. Vehicle, road and painted-line paths stay excluded.
const taxiway = (p: TaxiPath): boolean => p.type === 1 || p.type === 4;
// Scenery widths are authored, not surveyed (YMAV declares 13 m for 23 m
// taxiways). The aircraft-specific minimum filters links; it cannot establish
// obstacle or wingtip clearance by itself.
// Off-network join limits. A 737 at full tiller turns in about 7 m and the
// centreline follower allows 6 m over the first 20 m from rest. In the lagged
// vehicle models a 40° first turn with a reversed axis and 3 s of tiller lag
// peaks at 6.1 m and 35° at 6.0 m; 30° stays under 6 m in every case tried.
const JOIN_RADIUS_M = 150;
const JOIN_TURN_DEG = 30;
// Under 90 so a perpendicular approach takes the shallow join ahead rather
// than a right-angle dash to the nearest point, which lagged models cut wide.
const JOIN_CORNER_DEG = 80;
const MAX_TURN_DEG = 110;
// Runway holds: a hold belongs to the start of the runway when its taxiway
// joins the runway within START_BAND_M of the earliest hold's junction. The
// junction, not the hold line, is measured, as intersection take-off distances
// are; an angled entry can put the hold line 110 m away from its junction.
// Recorded YMML (MSFS 2024 default scenery) has start junctions 9-21 m from
// each runway end and the nearest separate intersection 319 m in. Before
// 13 December 2026 the cheapest hold won, so most routes to 16, 27 and 34 from
// the terminals ended at an intersection. Too small a band costs a longer taxi
// or a visible caution; too large a band silently costs runway.
export const START_BAND_M = 60;
// A hold's access is its hold-free taxiway branch to the runway, at most this long.
const ACCESS_M = 300;
// Branches within this much of the shortest are averaged: a Y-shaped entry
// with no straight stub has two near-equal legs.
const ENTRY_TIE_M = 30;
// Holds are discovered on links at least as wide as the narrowest planning
// setting, so a start hold behind a narrow link still marks the start.
const MIN_ACCESS_WIDTH_M = 2;
type AccessEdge = { to: number; length: number; widthM: number };

/** Shortest hold-free access from one runway node to each hold within ACCESS_M, over links at least minWidthM wide. */
function holdAccess(links: Map<number, AccessEdge[]>, root: number, minWidthM: number,
  nodes: Map<number, TaxiPoint>, runwayNodes: Set<number>): Map<number, number> {
  const best = new Map<number, number>([[root, 0]]), holds = new Map<number, number>();
  const open = [{ id: root, length: 0 }];
  while (open.length) {
    // Searches stay within ACCESS_M, so a linear minimum is enough.
    let k = 0;
    for (let i = 1; i < open.length; i++) if (open[i].length < open[k].length) k = i;
    const item = open[k];
    open[k] = open[open.length - 1]; open.pop();
    if (item.length > best.get(item.id)!) continue;
    for (const edge of links.get(item.id) || []) {
      const length = item.length + edge.length;
      if (edge.widthM < minWidthM || runwayNodes.has(edge.to) || length > ACCESS_M || length >= (best.get(edge.to) ?? Infinity)) continue;
      best.set(edge.to, length);
      // A hold ends its branch.
      if (hold(nodes.get(edge.to)!)) holds.set(edge.to, length);
      else open.push({ id: edge.to, length });
    }
  }
  return holds;
}
// Stands live in their own SDK index space; they join the node map above this.
const STAND_ID_BASE = 1 << 24;
type Edge = { to: number; length: number; runway: boolean; protected: boolean };

function segmentDistance(a: Point, b: Point, c: Point, d: Point): number {
  const cross = (p: Point, q: Point, r: Point) => (q.x - p.x) * (r.z - p.z) - (q.z - p.z) * (r.x - p.x);
  if (cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0) return 0;
  return Math.min(project(a, c, d).distance, project(b, c, d).distance, project(c, a, b).distance, project(d, a, b).distance);
}

const PARKING_NAMES = ['', 'Parking', 'N Parking', 'NE Parking', 'E Parking', 'SE Parking', 'S Parking', 'SW Parking', 'W Parking', 'NW Parking', 'Gate', 'Dock'];
// SimConnect TAXI_PARKING.TYPE, independent of the stand's NAME enum.
// https://docs.flightsimulator.com/msfs2024/html/6_Programming_APIs/SimConnect/API_Reference/Facilities/SimConnect_AddToFacilityDefinition.htm
const PARKING_TYPES = ['Unspecified type', 'GA ramp', 'Small GA ramp', 'Medium GA ramp', 'Large GA ramp',
  'Cargo ramp', 'Military cargo ramp', 'Military combat ramp', 'Small gate', 'Medium gate', 'Heavy gate',
  'GA dock', 'Fuel', 'Vehicle', 'Extra GA ramp', 'Extra gate'];
const enumLetter = (value: number): string => (value >= 12 && value <= 37 ? String.fromCharCode(65 + value - 12) : '');
/** Human label for a stand, e.g. "Gate D 12", "Parking 3A", "Dock 7". */
export function parkingLabel(p: TaxiParking): string {
  const base = p.name >= 12 ? `Gate ${enumLetter(p.name)}` : PARKING_NAMES[p.name] || 'Stand';
  const tail = `${p.number > 0 ? p.number : ''}${enumLetter(p.suffix)}`;
  return tail ? `${base} ${tail}` : base;
}
const parkingKey = (text: string): string => text.toUpperCase().replace(/\b(GATE|STAND|PARKING|RAMP|DOCK|BAY)\b/g, '').replace(/[^A-Z0-9]/g, '');
/** Stand names and scenery types for a picker, in natural order. */
export function listParkingOptions(graph: TaxiGraph): TaxiParkingOption[] {
  const options = new Map<string, TaxiParkingOption>();
  for (const parking of graph.parkings || []) {
    const label = parkingLabel(parking);
    // Match findParking's first exact match when scenery repeats a name.
    if (!options.has(label)) options.set(label, { label, typeLabel: PARKING_TYPES[parking.type] || 'Unknown type' });
  }
  return [...options.values()].sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
}
/** Resolve "D12", "Gate D 12" or "12" to one stand, or explain what is close. */
export function findParking(graph: TaxiGraph, query: unknown): TaxiParking {
  const wanted = typeof query === 'string' ? parkingKey(query) : '';
  if (!wanted) throw new Error('Enter a gate or stand, such as D12.');
  const labelled = (graph.parkings || []).map(p => ({ p, key: parkingKey(parkingLabel(p)) }));
  const exact = labelled.filter(item => item.key === wanted);
  if (exact.length) return exact[0].p;
  // A bare number is the stand number whatever its area name, if that is unique.
  if (/^\d+$/.test(wanted)) {
    const numbered = labelled.filter(item => item.p.number === Number(wanted));
    if (numbered.length === 1) return numbered[0].p;
    if (numbered.length > 1) throw new Error(`Stand number ${wanted} is used ${numbered.length} times here: ${numbered.slice(0, 8).map(item => parkingLabel(item.p)).join(', ')}.`);
  }
  // "Parking 3B" for "S Parking 3B": accept a unique partial match, else list them.
  const near = labelled.filter(item => item.key.endsWith(wanted) || item.key.startsWith(wanted));
  if (near.length === 1) return near[0].p;
  const close = near.slice(0, 8).map(item => parkingLabel(item.p));
  throw new Error(`No stand "${String(query).trim()}" in the simulator data for this airport.${close.length ? ` Close: ${close.join(', ')}.` : ''}`);
}

type Destination = { kind: 'hold'; runway: string; reciprocal: string; threshold: Point } | { kind: 'stand'; parking: TaxiParking };

/** Hold short of a runway: real scenery hold-short nodes only. Runway thresholds alone cannot authorize a route. */
export function planTaxiRoute(graph: TaxiGraph, start: Point, heading: number,
  runway: string, reciprocal: string, threshold: Point, planning: TaxiRoutePlanning = DEFAULT_TAXI_ROUTE_PLANNING): TaxiRoute {
  if (!isPoint(threshold)) throw new Error('Full simulator taxiway and holding point data are needed.');
  return plan(graph, start, heading, { kind: 'hold', runway, reciprocal, threshold }, validateTaxiRoutePlanning(planning));
}
/** Taxi to a named stand, typically after landing: along the landing runway to an exit, then the taxiway network, then the stand's own lead-in link. */
export function planTaxiToStand(graph: TaxiGraph, start: Point, heading: number, query: unknown, planning: TaxiRoutePlanning = DEFAULT_TAXI_ROUTE_PLANNING): TaxiRoute {
  if (!graph?.complete || !Array.isArray(graph.parkings)) throw new Error('Complete simulator taxiway and stand data are required.');
  return plan(graph, start, heading, { kind: 'stand', parking: findParking(graph, query) }, validateTaxiRoutePlanning(planning));
}

function plan(graph: TaxiGraph, start: Point, heading: number, destination: Destination, handling: TaxiRoutePlanning): TaxiRoute {
  if (!graph?.complete || !Array.isArray(graph.points) || !Array.isArray(graph.paths)
      || graph.points.length > 20000 || graph.paths.length > 20000 || (graph.parkings?.length ?? 0) > 20000
      || !isPoint(start) || !Number.isFinite(heading)) {
    throw new Error('Full simulator taxiway and holding point data are needed.');
  }
  const nodes = new Map<number, TaxiPoint>();
  for (const p of graph.points) {
    if (!isPoint(p) || !Number.isSafeInteger(p.id) || p.id < 0 || nodes.has(p.id)) throw new Error('Invalid taxiway point data.');
    nodes.set(p.id, p);
  }
  const stands = new Map<number, TaxiParking>();
  for (const p of graph.parkings || []) {
    if (!isPoint(p) || !Number.isSafeInteger(p.id) || p.id < 0 || stands.has(p.id)) throw new Error('Invalid stand data.');
    stands.set(p.id, p);
    nodes.set(STAND_ID_BASE + p.id, { id: STAND_ID_BASE + p.id, type: 1, orientation: 0, x: p.x, z: p.z });
  }
  const adjacent = new Map<number, Edge[]>();
  const targetNodes = new Set<number>();
  const targetPaths = destination.kind === 'hold' ? graph.paths.filter(p => p.type === 2 && [destination.runway, destination.reciprocal].includes(p.runway || '')) : [];
  const protectedPath = (a: Point, b: Point) => targetPaths.some(p => {
    const c = nodes.get(p.start), d = nodes.get(p.end);
    return c && d && segmentDistance(a, b, c, d) < p.widthM / 2 + 20;
  });
  const runwayPaths = graph.paths.filter(p => p.type === 2 && nodes.has(p.start) && nodes.has(p.end) && Number.isFinite(p.widthM));
  const runwayHalfWidth = (p: TaxiPath) => p.widthM / 2;
  // After landing the aircraft is on runway pavement; that runway is not an obstacle to leaving it.
  const underAircraft = new Set(runwayPaths.filter(p => segmentDistance(start, start, nodes.get(p.start)!, nodes.get(p.end)!) < runwayHalfWidth(p)));
  const crossesRunway = (a: Point, b: Point) => runwayPaths.some(p => !underAircraft.has(p) && segmentDistance(a, b, nodes.get(p.start)!, nodes.get(p.end)!) < runwayHalfWidth(p));
  const usable: TaxiPath[] = [];
  // Taxiway links of every width, for finding holds and where they join the runway.
  const accessLinks = new Map<number, AccessEdge[]>();
  let narrow = 0;
  for (const path of graph.paths) {
    if (path.type === 3) {
      // A stand's lead-in link: one way, into the stand, never a shortcut through it.
      if (destination.kind !== 'stand') continue;
      const [pointId, standId] = stands.has(path.end) && nodes.has(path.start) ? [path.start, path.end]
        : stands.has(path.start) && nodes.has(path.end) ? [path.end, path.start] : [null, null];
      if (pointId == null || standId == null) continue;
      const a = nodes.get(pointId)!, b = nodes.get(STAND_ID_BASE + standId)!;
      if (distance(a, b) < 0.1) continue;
      const edges = adjacent.get(a.id) || [];
      edges.push({ to: b.id, length: distance(a, b), runway: false, protected: false });
      adjacent.set(a.id, edges);
      continue;
    }
    if (!taxiway(path) && path.type !== 2) continue;
    const a = nodes.get(path.start), b = nodes.get(path.end);
    if (!a || !b || !Number.isFinite(path.widthM)) throw new Error('Incomplete taxiway connections.');
    if (path.type === 2 && destination.kind === 'hold' && [destination.runway, destination.reciprocal].includes(path.runway || '')) {
      targetNodes.add(a.id); targetNodes.add(b.id);
    }
    if (destination.kind === 'hold' && taxiway(path) && distance(a, b) >= 0.1) {
      for (const [from, to] of [[a, b], [b, a]]) {
        const edges = accessLinks.get(from.id) || [];
        edges.push({ to: to.id, length: distance(a, b), widthM: path.widthM });
        accessLinks.set(from.id, edges);
      }
    }
    if (path.widthM < handling.minPathWidthM) { if (taxiway(path)) narrow++; continue; }
    if (distance(a, b) < 0.1) continue;
    usable.push(path);
    for (const [from, to] of [[a, b], [b, a]]) {
      const edges = adjacent.get(from.id) || [];
      edges.push({ to: to.id, length: distance(a, b), runway: path.type === 2, protected: protectedPath(a, b) });
      adjacent.set(from.id, edges);
    }
  }
  // Destination set: real holding points on access branches of the requested
  // runway, or the one stand. Never infer a hold from a threshold distance.
  // Each goal records where its taxiway joins the runway, metres from the start.
  const goals = new Map<number, number>();
  // Goals at the start of the runway; the others are intersections, used only
  // when no start hold can be reached.
  const preferred = new Set<number>();
  let startFound = true;
  if (destination.kind === 'hold') {
    if (!targetNodes.size) throw new Error('The selected runway is not identified in the simulator taxiway graph.');
    const threshold = destination.threshold;
    const far = [...targetNodes].map(id => nodes.get(id)!).reduce((a, b) => distance(a, threshold) >= distance(b, threshold) ? a : b);
    const runwayLength = distance(far, threshold);
    // Clamped at zero: pavement behind the threshold is still the start of the runway.
    const along = (p: Point) => runwayLength < 1 ? 0
      : Math.max(0, ((p.x - threshold.x) * (far.x - threshold.x) + (p.z - threshold.z) * (far.z - threshold.z)) / runwayLength);
    // Every hold's access from every runway node, at any width and at the aircraft's width.
    const junctions = new Map<number, { alongM: number; accessM: number }[]>();
    const reachable = new Set<number>();
    for (const root of targetNodes) {
      const alongM = along(nodes.get(root)!);
      for (const [id, accessM] of holdAccess(accessLinks, root, MIN_ACCESS_WIDTH_M, nodes, targetNodes)) {
        const list = junctions.get(id) || [];
        list.push({ alongM, accessM });
        junctions.set(id, list);
      }
      for (const id of holdAccess(accessLinks, root, handling.minPathWidthM, nodes, targetNodes).keys()) reachable.add(id);
    }
    const entries = new Map<number, number>();
    for (const [id, list] of junctions) {
      const node = nodes.get(id)!;
      // Departure end only; don't select a short route to the far end of the runway.
      if (distance(node, threshold) > 800) continue;
      // No "nearer another runway" filter: where runways cross near a start,
      // one hold often protects both.
      const shortest = Math.min(...list.map(j => j.accessM));
      const near = list.filter(j => j.accessM <= shortest + ENTRY_TIE_M);
      entries.set(id, near.reduce((sum, j) => sum + j.alongM, 0) / near.length);
    }
    for (const [id, entryM] of entries) if (reachable.has(id)) goals.set(id, entryM);
    if (!goals.size) {
      throw new Error(`No simulator hold-short point found near the selected runway end.${narrow
        ? ` ${narrow} taxiway links narrower than ${handling.minPathWidthM} m in this scenery were ignored.` : ''}`);
    }
    // The start is judged from every hold in the scenery, not only those this aircraft can use.
    const earliest = Math.min(...entries.values());
    startFound = earliest <= START_BAND_M;
    for (const [id, entryM] of goals) if (entryM <= earliest + START_BAND_M) preferred.add(id);
  } else {
    goals.set(STAND_ID_BASE + destination.parking.id, 0);
    preferred.add(STAND_ID_BASE + destination.parking.id);
    if (![...adjacent.values()].some(edges => edges.some(e => e.to === STAND_ID_BASE + destination.parking.id))) {
      throw new Error(`${parkingLabel(destination.parking)} isn't connected to the taxiway network in this scenery.`);
    }
  }
  // Join the network from wherever the aircraft is. A centreline beneath the
  // aircraft is used directly. Otherwise the nearest usable taxiway within
  // JOIN_RADIUS_M is reached over a straight connector, chosen so the aircraft
  // turns at most JOIN_TURN_DEG onto the connector and JOIN_CORNER_DEG onto the
  // centreline. The connector crosses whatever lies between (apron, grass);
  // the map shows it and joinM reports it so the pilot can check.
  type Join = { legs: Point[]; to: number; behind: number; cost: number; joinM: number; runway: boolean };
  // Best candidate per onward node, so a cheap join onto a stub that cannot
  // reach the goal is tried and rejected before a dearer one that can.
  const candidates = new Map<string, Join>();
  for (const path of usable) {
    // A landing roll-out may join the runway itself; a departure never does.
    if (!(taxiway(path) || (destination.kind === 'stand' && path.type === 2)) || targetNodes.has(path.start) || targetNodes.has(path.end)) continue;
    const a = nodes.get(path.start)!, b = nodes.get(path.end)!;
    if (protectedPath(a, b)) continue;
    const projected = project(start, a, b);
    if (projected.distance > JOIN_RADIUS_M) continue;
    for (const [to, other] of [[a, b], [b, a]]) {
      const remaining = distance(projected.point, to);
      if (remaining < 1) continue;
      const u = { x: (to.x - projected.point.x) / remaining, z: (to.z - projected.point.z) / remaining };
      // Candidate join points from the projection to the shallowest approach.
      for (const ahead of [0, 1, 2, 4, 8].map(k => Math.min(k * projected.distance, remaining - 1))) {
        const point = { x: projected.point.x + u.x * ahead, z: projected.point.z + u.z * ahead };
        const joinM = distance(start, point);
        const first = joinM >= 1 ? bearing(start, point) : heading;
        const turn = Math.abs(angle(first - heading));
        const corner = Math.abs(angle(bearing(point, to) - first));
        // A short connector cannot absorb its own turn, so the two turns share
        // a budget that grows with the connector until it is long enough to
        // straighten on before the corner.
        const cornerBudget = joinM < 10 ? JOIN_TURN_DEG - turn : joinM < 30 ? JOIN_CORNER_DEG - turn : JOIN_CORNER_DEG;
        if (turn > JOIN_TURN_DEG || corner > cornerBudget) continue;
        // The connector is invented, so it must not cross any runway pavement
        // or the destination runway's protected strip.
        if (joinM >= 1 && (protectedPath(start, point) || crossesRunway(start, point))) continue;
        const cost = joinM + (turn + corner) * 0.5;
        const key = `${to.id}:${other.id}`;
        if (cost < (candidates.get(key)?.cost ?? Infinity)) candidates.set(key, { legs: joinM >= 1 ? [{ ...start }, point] : [point], to: to.id, behind: other.id, cost, joinM: joinM >= 1 ? joinM : 0, runway: path.type === 2 });
      }
    }
  }
  if (!candidates.size) throw new Error(`No taxiway within ${JOIN_RADIUS_M} m that the aircraft can turn onto. Face within ${JOIN_TURN_DEG}° of the taxi direction.`);
  const joins = [...candidates.values()].sort((a, b) => a.cost - b.cost);
  // An onward turn depends on how the junction was reached. Keep each
  // incoming direction as a separate search state: a cheaper arrival may
  // face away from the exit that a longer approach can use.
  type Arrival = { id: number; from: number | null; key: string; cost: number };
  const costs = new Map<string, number>();
  const previous = new Map<string, { from: Arrival; edge: Edge }>();
  // Binary min heap keeps large scenery graphs from blocking the telemetry loop.
  const heap: Arrival[] = [];
  function push(item: Arrival) {
    let i = heap.length; heap.push(item);
    while (i > 0) { const parent = (i - 1) >> 1; if (heap[parent].cost <= item.cost) break; heap[i] = heap[parent]; i = parent; }
    heap[i] = item;
  }
  function pop(): Arrival {
    const result = heap[0], tail = heap.pop()!;
    if (heap.length) { let i = 0; while (i * 2 + 1 < heap.length) { let child = i * 2 + 1;
      if (child + 1 < heap.length && heap[child + 1].cost < heap[child].cost) child++;
      if (heap[child].cost >= tail.cost) break; heap[i] = heap[child]; i = child; } heap[i] = tail; }
    return result;
  }
  type Found = { join: Join; ids: number[]; runwayTravelM: number; cost: number };
  // Read the path back before the next search clears `previous`.
  function trace(join: Join, end: Arrival): Found {
    const ids = [end.id];
    // The roll-out from the join point to the first node is runway travel too.
    let runwayTravelM = join.runway ? distance(join.legs.at(-1)!, nodes.get(join.to)!) : 0;
    let arrival = end;
    while (previous.has(arrival.key)) {
      const step = previous.get(arrival.key)!;
      if (step.edge.runway) runwayTravelM += step.edge.length;
      arrival = step.from; ids.unshift(arrival.id);
    }
    return { join, ids, runwayTravelM, cost: join.cost + end.cost };
  }
  let found: Found | null = null;
  // Cheapest arrival at each intersection hold, in case no start hold can be reached.
  const intersections = new Map<number, Found>();
  // A stand route may need the landing runway to reach an exit, so along-runway
  // travel is allowed at once (still at 50 times its length, so the nearest
  // usable exit wins). A hold-short route only falls back to it.
  const passes = destination.kind === 'stand' ? [true] : [false, true];
  for (const join of joins) {
    for (const allowRunwayTravel of passes) {
      costs.clear(); previous.clear(); heap.length = 0;
      const initial: Arrival = { id: join.to, from: null, key: 'join', cost: distance(join.legs.at(-1)!, nodes.get(join.to)!) };
      costs.set(initial.key, initial.cost);
      push(initial);
      const reached = new Set<number>();
      while (heap.length) {
        const current = pop();
        if (current.cost !== costs.get(current.key)) continue;
        if (preferred.has(current.id)) { found = trace(join, current); break; }
        // Remember the intersection hold, but keep searching for the start.
        if (goals.has(current.id) && !reached.has(current.id)) {
          reached.add(current.id);
          const arrival = trace(join, current);
          if (arrival.cost < (intersections.get(current.id)?.cost ?? Infinity)) intersections.set(current.id, arrival);
        }
        const incoming = current.from != null ? nodes.get(current.from)! : join.legs.at(-1)!;
        for (const edge of adjacent.get(current.id) || []) {
          if (targetNodes.has(edge.to) || edge.protected || (edge.runway && !allowRunwayTravel)) continue;
          // The initial join is already committed forwards; reversing along it
          // would otherwise look like an inexpensive graph route behind the jet.
          if (current.from == null && edge.to === join.behind) continue;
          // No corner the follower cannot take, such as a high-speed exit
          // entered backwards or a reversal at a runway node.
          const here = nodes.get(current.id)!, next = nodes.get(edge.to)!;
          if (Math.abs(angle(bearing(here, next) - bearing(incoming, here))) > MAX_TURN_DEG) continue;
          // Crossings through shared nodes remain allowed in both searches.
          const cost = current.cost + edge.length * (edge.runway ? 50 : 1);
          const key = `${current.id}:${edge.to}`;
          if (cost >= (costs.get(key) ?? Infinity)) continue;
          costs.set(key, cost); previous.set(key, { from: current, edge });
          push({ id: edge.to, from: current.id, key, cost });
        }
      }
      if (found) break;
    }
    if (found) break;
  }
  if (!found && intersections.size) {
    // Once the start is out of reach, more runway is worth more than less taxi.
    const options = [...intersections.entries()];
    const earliest = Math.min(...options.map(([id]) => goals.get(id)!));
    found = options.filter(([id]) => goals.get(id)! <= earliest + START_BAND_M)
      .reduce((best, option) => option[1].cost < best[1].cost ? option : best)[1];
  }
  if (!found) throw new Error(destination.kind === 'hold' ? 'No forward taxi route to this runway holding point.' : `No forward taxi route to ${parkingLabel(destination.parking)}.`);
  const { join, ids, runwayTravelM } = found;
  const goal = ids[ids.length - 1];
  const entryM = Math.round(goals.get(goal)! / 10) * 10;
  const departureEnd = preferred.has(goal);
  const points: Point[] = [...join.legs, ...ids.map(id => ({ x: nodes.get(id)!.x, z: nodes.get(id)!.z }))];
  const holdShort = { ...points[points.length - 1] };
  for (let i = 1; i < points.length - 1; i++) {
    if (Math.abs(angle(bearing(points[i], points[i + 1]) - bearing(points[i - 1], points[i]))) > MAX_TURN_DEG) {
      throw new Error('Route contains a turn too tight to plan. Reposition on the onward taxiway.');
    }
  }
  // Position telemetry is at the aircraft reference, not its nose. Keep the
  // aircraft behind a holding line using its configured reference-point
  // clearance. A stand's position is where the reference sits when parked.
  let trim = destination.kind === 'hold' ? handling.holdShortOffsetM : 0;
  while (points.length > 1 && trim > 0) {
    const end = points[points.length - 1], before = points[points.length - 2];
    const length = distance(before, end);
    if (length <= trim) { points.pop(); trim -= length; }
    else { points[points.length - 1] = { x: end.x + (before.x - end.x) * trim / length, z: end.z + (before.z - end.z) * trim / length }; trim = 0; }
  }
  const lengthM = points.reduce((sum, p, i) => sum + (i ? distance(points[i - 1], p) : 0), 0);
  if (points.length < 2 || lengthM < 5) throw new Error(destination.kind === 'hold' ? 'Already at the holding point.' : 'Already at the stand.');
  if (destination.kind === 'hold') {
    return { points, kind: 'hold', label: `hold short of runway ${destination.runway}`, runway: destination.runway, lengthM, runwayTravelM, joinM: join.joinM, holdShort,
      entryM, departureEnd, startFound };
  }
  const p = destination.parking;
  return { points, kind: 'stand', label: parkingLabel(p), runway: '', lengthM, runwayTravelM, joinM: join.joinM, holdShort, entryM: 0, departureEnd: true, startFound: true,
    stand: { x: p.x, z: p.z, headingDeg: p.headingDeg, radiusM: Number.isFinite(p.radiusM) ? Math.max(5, Math.min(60, p.radiusM)) : 20, label: parkingLabel(p) } };
}
