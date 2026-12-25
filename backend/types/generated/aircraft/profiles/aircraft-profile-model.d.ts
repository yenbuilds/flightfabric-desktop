type GenericRecord = Record<string, any>;
type NormalizeProfileOptions = {
    defaultNamespace?: unknown;
    defaultSimulator?: unknown;
};
declare const PROFILE_SCHEMA_VERSION = 2;
declare function normalizeProfileDocument(rawProfile: GenericRecord, options?: NormalizeProfileOptions): GenericRecord;
type EngineCountProfile = {
    aircraft?: {
        engines?: {
            count?: unknown;
        } | null;
    } | null;
    engines?: {
        count?: unknown;
    } | null;
} | null | undefined;
declare function normalizeEngineCount(value: unknown): number | null;
declare function getProfileEngineCount(profile: EngineCountProfile): number | null;
declare const LIGHT_LVAR_KEY_MAP: Readonly<{
    beacon: "light_beacon";
    nav: "light_nav";
    strobe: "light_strobe";
    landing: "light_landing";
    landing_left: "light_landing_left";
    landing_right: "light_landing_right";
    taxi: "light_taxi";
    turnoff: "light_turnoff";
    turnoff_left: "light_turnoff_left";
    turnoff_right: "light_turnoff_right";
    logo: "light_logo";
    wing: "light_wing";
    recognition: "light_recognition";
    cabin: "light_cabin";
}>;
declare function buildLegacyLights(profile: GenericRecord): GenericRecord;
declare function buildLegacyDataSource(profile: GenericRecord): GenericRecord;
declare function attachLegacyCompatibilityAliases(profile: GenericRecord): GenericRecord;
declare function finalizeLoadedProfile(profile: GenericRecord): GenericRecord;
export { type EngineCountProfile, getProfileEngineCount, normalizeEngineCount, LIGHT_LVAR_KEY_MAP, PROFILE_SCHEMA_VERSION, attachLegacyCompatibilityAliases, buildLegacyDataSource, buildLegacyLights, finalizeLoadedProfile, normalizeProfileDocument, };
