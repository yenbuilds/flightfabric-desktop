/**
 * X-Plane airport geometry provider (apt.dat)
 *
 * Reads runway geometry from the scenery installed for X-Plane 12.
 *
 * Source precedence follows X-Plane: `Custom Scenery/scenery_packs.ini` is read
 * top to bottom, the first scenery pack whose apt.dat contains an airport wins,
 * `*GLOBAL_AIRPORTS*` stands for the bundled Global Airports package, and
 * disabled packs are skipped. The Global Airports file is several hundred
 * megabytes, so the parsed index is cached as JSON keyed by the source files'
 * sizes and modification times.
 *
 * Specification: APT.DAT 1200 (X-Plane 12), row codes 1/16/17 (airport header),
 * 100 (land runway), 1302 (metadata) and 99 (end of file).
 */
type Coordinate = {
    lat: number;
    lon: number;
};
type Logger = {
    log?: (...args: unknown[]) => void;
    warn?: (...args: unknown[]) => void;
};
type IndexedRunway = {
    icao: string;
    runway: string;
    airportName: string;
    source: 'xplane-airports';
    threshold: Coordinate;
    physicalThreshold: Coordinate;
    headingTrueDeg: number;
    lengthFt: number;
    physicalLengthFt: number;
    widthFt: number;
    displacedThresholdFt: number;
    blastpadFt: number;
    elevation_ft: number | null;
    elevationReference: 'airport';
    surface: string;
    surfaceCode: number;
    oppositeRunway: string;
};
type IndexedAirport = {
    icao: string;
    ident: string;
    aliases?: string[];
    name: string;
    elevation_ft: number | null;
    lat: number;
    lon: number;
    pack: string;
    runways: Record<string, IndexedRunway>;
};
type RunwayGeometry = IndexedRunway & {
    heading_true_deg: number;
    heading: number;
    length_ft: number;
    physical_length_ft: number;
    width_ft: number;
    displaced_threshold_ft: number;
};
type AirportGeometry = Omit<IndexedAirport, 'ident' | 'runways'> & {
    source: 'xplane-airports';
    runways: Record<string, RunwayGeometry>;
};
type RunwayMatch = RunwayGeometry & {
    distanceFromThreshold: number;
    alongTrackFt?: number;
    crossTrackFt?: number;
};
type NearbyAirport = Pick<IndexedAirport, 'icao' | 'name' | 'elevation_ft'> & {
    source: 'xplane-airports';
    distanceNm: number;
};
type ProviderOptions = {
    root?: string | null;
    installListPath?: string | null;
    cacheDir?: string | null;
    logger?: Logger | null;
    maxIndexBytes?: number;
};
type ProviderState = 'idle' | 'loading' | 'ready' | 'error';
type IndexStatus = {
    state: ProviderState;
    loadedFrom: 'cache' | 'parse' | null;
    loadError: string | null;
    parseMs: number | null;
    generatedAt: string | null;
    statusMessage: string | null;
    airportCount: number;
    runwayCount: number;
    sourceFileCount: number;
};
export declare function createXplaneAptDatGeometryProvider(options?: ProviderOptions): {
    id: "xplane-airports";
    simulator: "xplane";
    isAvailable: () => boolean;
    ensureLoaded: (recheckSources?: boolean) => Promise<void>;
    ensureLoadedSync: () => void;
    dispose: () => void;
    getDiagnosticSnapshot: () => IndexStatus;
    getDatabaseStats: () => {
        coverage: string;
        dataQuality: string;
        lastUpdated: string;
        state: ProviderState;
        loadedFrom: "cache" | "parse" | null;
        loadError: string | null;
        parseMs: number | null;
        generatedAt: string | null;
        statusMessage: string | null;
        airportCount: number;
        runwayCount: number;
        sourceFileCount: number;
    };
    getAirport: (icao: string) => AirportGeometry | null;
    getRunway: (icao: string, runway: string) => RunwayGeometry | null;
    findRunwayByPosition: (lat: number | null | undefined, lon: number | null | undefined, maxDistanceNm?: number, aircraftTrueHeadingDeg?: number | null) => RunwayMatch | null;
    findNearbyAirport: (lat: number, lon: number, radiusNm?: number) => NearbyAirport | null;
};
export {};
