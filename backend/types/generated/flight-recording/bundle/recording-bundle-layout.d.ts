declare const BUNDLE_LAYOUT_VERSION = 2;
declare const BUNDLE_FILES: Readonly<{
    csv: "telemetry.csv";
    automation: "automation.jsonl";
    aircraftSpecific: "aircraft-specific.jsonl";
    status: "manifest.json";
    summary: "summary.json";
    timeline: "timeline.json";
    analysisRescore: "analysis-rescore.json";
    legacyLandingGradeRescore: "landing-grade-rescore.json";
}>;
type BundleArtifactRole = keyof typeof BUNDLE_FILES;
declare function comparablePath(value: string): string;
declare function getBundleDir(outputDir: string, bundleName: string): string;
declare function getBundlePaths(outputDir: string, bundleName: string): Record<BundleArtifactRole | 'dir', string>;
declare function getBundleFromCsvPath(csvPath: unknown): {
    outputDir: string;
    bundleName: string;
    paths: ReturnType<typeof getBundlePaths>;
} | null;
declare function getArtifactPathForCsv(csvPath: unknown, role: BundleArtifactRole): string | null;
declare function listBundleCsvPaths(outputDir: string): string[];
declare function buildBundleName(recordingStartClock: unknown, recordingSessionId: unknown): string;
export { BUNDLE_FILES, BUNDLE_LAYOUT_VERSION, buildBundleName, comparablePath, getArtifactPathForCsv, getBundleDir, getBundleFromCsvPath, getBundlePaths, listBundleCsvPaths, };
