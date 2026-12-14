/**
 * Airport Geometry Service
 *
 * Selects runway geometry for the live simulator or a recorded flight.
 * MSFS can fall back to OurAirports. X-Plane uses its own scenery index.
 */
type AirportGeometrySource = 'msfs-facilities' | 'ourairports' | 'xplane-airports' | 'recorded-snapshot' | 'legacy-derived';
type AnyRecord = Record<string, any>;
type RunwayGeometry = AnyRecord & {
    source: AirportGeometrySource;
    headingTrueDeg?: number | null;
};
type AirportGeometryProvider = {
    id: AirportGeometrySource;
    simulator: 'msfs' | 'xplane' | 'generic';
    isAvailable: () => boolean;
    ensureLoaded?: (recheckSources?: boolean) => Promise<void>;
    getAirport?: (icao: string) => AnyRecord | null;
    getDatabaseStats?: () => AnyRecord;
    getRunway: (icao: string, runway: string) => RunwayGeometry | null;
    findRunwayByPosition: (lat: number | null | undefined, lon: number | null | undefined, maxDistanceNm?: number, aircraftTrueHeadingDeg?: number | null) => RunwayGeometry | null;
    findNearbyAirport?: (lat: number, lon: number, radiusNm?: number) => AnyRecord | null;
    prefetchAirport?: (icao: string) => void;
    getDiagnosticSnapshot?: () => AnyRecord;
};
export declare function prepareXplaneAirportGeometry(offline?: boolean): AirportGeometryProvider;
export {};
