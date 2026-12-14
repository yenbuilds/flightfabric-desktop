/** Read-only MSFS ground observation shared by taxi guidance and pushback. Nothing here writes to the aircraft. */
import { type TaxiObservation } from '../autotaxi/session.js';
import { type TaxiAircraftConfigResult } from '../autotaxi/aircraft-config.js';
import { type TaxiRoutePlanning } from '../autotaxi/route.js';
type RecordValue = Record<string, any>;
export type TaxiGroundOptions = {
    resolveModel?: (aircraftCfgPath: string) => TaxiAircraftConfigResult;
};
export declare function createTaxiGround(provider: RecordValue, profiles: RecordValue, now: () => number, options?: TaxiGroundOptions): {
    capture: () => TaxiObservation;
    parked: () => boolean | null;
    tug: () => {
        state: any;
        forwardSpeedFps: any;
    };
    airport: (icao: string, runway: string | null) => Promise<any>;
    dimensions: () => {
        wheelbaseM: number;
        lengthM: number;
    };
    planning: () => TaxiRoutePlanning | null;
};
/** One independent route-guidance session per viewer. It has no control dependencies. */
export declare function createTaxiGuidance(provider: RecordValue, profiles: RecordValue, now: () => number, options?: TaxiGroundOptions): {
    request: (message: Record<string, any>, client: unknown, connected?: () => boolean) => Promise<{
        scene?: import("../autotaxi/scene.js").TaxiScene;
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
        standOptions: import("../autotaxi/route.js").TaxiParkingOption[];
        scene?: import("../autotaxi/scene.js").TaxiScene;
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
        preview: import("../autotaxi/route.js").TaxiRoute;
        reason: string;
        scene?: import("../autotaxi/scene.js").TaxiScene;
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
        scene?: import("../autotaxi/scene.js").TaxiScene;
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
