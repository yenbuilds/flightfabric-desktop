type HeadingInput = Record<string, unknown> | null | undefined;
export declare function finiteNumberOrNull(value: unknown): number | null;
export declare function firstFiniteNumber(...values: unknown[]): number | null;
export declare function normalizeHeadingDegrees(value: unknown): number | null;
export declare function isValidAttitudeDegrees(pitch: unknown, bank: unknown): boolean;
export declare function normalizeLongitudeDelta(deltaDeg: number): number;
/** Mean of nearby coordinates, including a runway whose ends straddle 180°. */
export declare function meanLongitudeDegrees(longitudes: readonly number[]): number | null;
export declare function deriveTrueBearingFromCoordinates(fromLatDeg: unknown, fromLonDeg: unknown, toLatDeg: unknown, toLonDeg: unknown): number | null;
export declare function deriveTrueHeadingFromMagnetic(magneticHeadingDeg: unknown, magvarDeg: unknown): number | null;
export declare function deriveMagneticHeadingFromTrue(trueHeadingDeg: unknown, magvarDeg: unknown): number | null;
export declare function headingDifferenceDegrees(leftHeadingDeg: unknown, rightHeadingDeg: unknown): number | null;
export declare function roundedHeadingDifferenceDegrees(leftHeadingDeg: unknown, rightHeadingDeg: unknown, precision?: number): number | null;
export declare function getAircraftTrueHeadingDeg(input: HeadingInput): number | null;
export declare function getRunwayTrueHeadingDeg(input: HeadingInput): number | null;
export declare function computeCrosswind(windSpeed: unknown, windDirDeg: unknown, headingDeg: unknown): number | null;
export {};
