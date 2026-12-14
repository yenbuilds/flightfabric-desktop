type AnyRecord = Record<string, unknown>;
declare const routeLegs: readonly ["origin", "destination"];
type RouteLeg = typeof routeLegs[number];
export declare function createFlightPlanRelay(initialPlan: AnyRecord): {
    snapshot: () => AnyRecord;
    update: (next: AnyRecord) => AnyRecord;
    selectTarget: (leg: RouteLeg, icao: string | null) => void;
};
export declare function normalizeRouteAirportCode(value: unknown): string | null;
/**
 * Copy the recognised flight-plan fields out of `source`, bounding every
 * value. Fields the source does not carry are omitted; fields it carries
 * with an unusable value become null so a stale value never survives.
 */
export declare function sanitizeFlightPlanFields(source: unknown): AnyRecord;
export {};
