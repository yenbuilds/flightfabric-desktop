import { type Point, type TaxiGraph, type TaxiRoutePlanning } from './route.js';
import { type TaxiRunwayRecord, type TaxiScene } from './scene.js';
type Position = {
    lat: number;
    lon: number;
};
export type TaxiAirport = {
    origin: Position;
    graph: TaxiGraph;
    threshold: Position | null;
    reciprocal: string | null;
    runways?: TaxiRunwayRecord[];
};
/** Read-only ground observation shared by route guidance and pushback. */
export type TaxiObservation = Point & Position & {
    timeMs: number;
    headingDeg: number;
    speedKts: number;
    /** Route guidance needs a fresh position on the ground, not engine or control readiness. */
    guidanceReady: boolean;
    guidanceReason?: string;
    profileKey: string;
    profileRevision: number;
    generation: unknown;
};
export type TaxiGuidanceDependencies = {
    now: () => number;
    capture: () => TaxiObservation;
    /** Airport geometry; runway is null for a stand destination. */
    airport: (icao: string, runway: string | null) => Promise<TaxiAirport>;
    /** Route width and holding-point offset for the current aircraft, or null for the defaults. */
    planning?: () => TaxiRoutePlanning | null;
};
/** Manual taxi guidance: plans and displays a route; it never controls the aircraft. */
export declare function createTaxiGuidanceSession(deps: TaxiGuidanceDependencies): {
    request: (message: Record<string, any>, client: unknown, connected?: () => boolean) => Promise<{
        scene?: TaxiScene;
        canGuide: boolean;
        guidanceUnavailableReason: string;
        currentProfileKey: string;
        currentProfileRevision: number;
        aircraft: {
            headingDeg: number;
            speedKts: number;
            x: number;
            z: number;
        };
        sceneKey: number;
    } | {
        stands: string[];
        standOptions: import("./route.js").TaxiParkingOption[];
        scene?: TaxiScene;
        canGuide: boolean;
        guidanceUnavailableReason: string;
        currentProfileKey: string;
        currentProfileRevision: number;
        aircraft: {
            headingDeg: number;
            speedKts: number;
            x: number;
            z: number;
        };
        sceneKey: number;
    } | {
        preview: import("./route.js").TaxiRoute;
        reason: string;
        scene?: TaxiScene;
        canGuide: boolean;
        guidanceUnavailableReason: string;
        currentProfileKey: string;
        currentProfileRevision: number;
        aircraft: {
            headingDeg: number;
            speedKts: number;
            x: number;
            z: number;
        };
        sceneKey: number;
    }>;
    state: (includeScene?: boolean) => {
        scene?: TaxiScene;
        canGuide: boolean;
        guidanceUnavailableReason: string;
        currentProfileKey: string;
        currentProfileRevision: number;
        aircraft: {
            headingDeg: number;
            speedKts: number;
            x: number;
            z: number;
        };
        sceneKey: number;
    };
};
export {};
