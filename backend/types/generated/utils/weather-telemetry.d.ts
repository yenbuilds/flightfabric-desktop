declare function sanitizePrecipRateMm(value: unknown): number | null;
declare function sanitizePrecipState(value: unknown): number | null;
type SurfaceConditionInputs = {
    surfaceCondition?: number | null;
    xplaneRunwayFriction?: number | null;
    precipState?: number | null;
    precipRateMm?: number | null;
    oatC?: number | null;
};
export type ResolvedSurfaceCondition = {
    surface: 'dry' | 'wet' | 'ice' | 'snow' | null;
    source: 'simconnect' | 'xplane' | 'inferred' | 'unavailable';
    confident: boolean;
};
declare function inferSurfaceCondition(inputs?: SurfaceConditionInputs): ResolvedSurfaceCondition;
export { inferSurfaceCondition, sanitizePrecipRateMm, sanitizePrecipState, };
