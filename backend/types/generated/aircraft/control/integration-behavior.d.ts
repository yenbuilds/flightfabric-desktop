import type { LightingOverlayRecipe } from '../integration-engine/schemas/behavior-schema.js';
/** Compatibility policy for already-validated profile key-event requests. */
export declare function resolveProfileKeyEventPolicy(profileKey: string, eventName: string): {
    groupId: any;
    cooldownMs: any;
    inFlightError: any;
    cooldownError: any;
};
/** Aircraft advice supplements a failed readback; it never authorizes a write. */
export declare function getAircraftReadbackFailureHint(adapterId: string, actionId: string): string;
export declare function getLightingOverlayRecipe(adapterId: string): LightingOverlayRecipe | null;
/** Project a manual lever with evenly spaced detents. An absent recipe keeps
 * the simulator source. A declared but unreadable lever must stay unknown. */
export declare function resolveSpoilerLever(config: {
    integrationId: string | null;
    profileKey: string;
    fields: {
        id: string;
        source: Record<string, unknown>;
        decode: Record<string, unknown>;
    }[];
} | undefined, snapshot: {
    enabled: boolean;
    profileId: string;
    status: string;
    error?: unknown;
    values: Record<string, unknown>;
    valueUpdatedAt: Record<string, string>;
}, now?: number): {
    available: boolean;
    _source: string;
    armed: any;
    state: any;
    percent: any;
    fraction: any;
};
/** The engagement strip must agree with the aircraft's decoded AP and A/T fields.
 * Only canonical profile subscriptions can supply these two observation keys. */
export declare function resolveEngagementLvars(profile: Record<string, any>, snapshot: Record<string, any> | null, now?: number): {
    autopilot: boolean;
    autothrottle: boolean;
};
/** Stable selections from declared, independently timestamped snapshot inputs. */
export declare function resolveLightingOverlay(snapshot: any, adapterId: string, now?: number): Record<string, boolean> | null;
