export type SdkLaunchSpec = {
    provider: 'rust';
    source: string;
    command: string;
    args: string[];
    cleanupToken: string;
};
export type SdkLaunchResolution = {
    launchSpec: SdkLaunchSpec | null;
    error: string | null;
};
