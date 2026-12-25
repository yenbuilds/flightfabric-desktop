type SidecarRole = 'lvar' | 'sdk-clientdata' | 'simvars';
type ProcessMetadata = {
    pid: number;
    parentPid: number | null;
    startToken: string | null;
    startedAtMs: number | null;
    commandLine: string | null;
    userSid: string | null;
};
type BackendOwnerIdentity = {
    pid: number;
    token: string;
    startToken: string | null;
    startedAtMs: number;
    userSid: string | null;
};
type SidecarPidRecord = {
    version: number;
    pid: number;
    ownerPid: number | null;
    ownerToken: string | null;
    ownerStartToken: string | null;
    ownerStartedAtMs: number | null;
};
declare function readProcessMetadata(pidValue: unknown): ProcessMetadata | null;
declare function isProcessAlive(pidValue: unknown): boolean;
declare function getBackendOwnerIdentity(): BackendOwnerIdentity;
declare function isProcessOwnedByCurrentWindowsUser(candidate: ProcessMetadata | null, identity?: Pick<BackendOwnerIdentity, 'userSid'>, platform?: NodeJS.Platform): boolean;
declare function isSameProcessInstance(initial: ProcessMetadata | null, confirmed: ProcessMetadata | null, platform?: NodeJS.Platform): boolean;
declare function getSidecarOwnerArgs(identity?: BackendOwnerIdentity): string[];
declare function buildOwnedPidFilePath(basePath: string, identity?: BackendOwnerIdentity): string;
declare function listOwnedPidFilePaths(ownedPath: string, identity?: BackendOwnerIdentity): string[];
declare function writeSidecarPidRecord(pidFilePath: string, childPidValue: unknown, identity?: BackendOwnerIdentity): void;
declare function readSidecarPidRecord(pidFilePath: string): SidecarPidRecord | null;
declare function clearSidecarPidFile(pidFilePath: string, expectedPid?: number): void;
declare function commandLineMatchesOwnerRecord(commandLine: string | null | undefined, record: SidecarPidRecord): boolean;
declare function isRecordedOwnerDemonstrablyGone(record: SidecarPidRecord, metadataReader?: (pid: number) => ProcessMetadata | null): boolean;
declare function isLegacySidecarDemonstrablyOrphaned(child: ProcessMetadata | null, metadataReader?: (pid: number) => ProcessMetadata | null): boolean;
declare function buildParentSafeWindowsCleanupScript(cleanupToken: string, role: SidecarRole): string | null;
export declare class SidecarProcessOwnership {
    private readonly role;
    identity: BackendOwnerIdentity;
    pidFilePath: string;
    readProcessMetadata: (pid: number) => ProcessMetadata | null;
    constructor(role: SidecarRole, basePath: string);
    writePidFile(pid: number | undefined): void;
    clearPidFile(expectedPid?: number): void;
    cleanupStaleProcesses(cleanupToken: string): void;
    cleanupFromPidFile(cleanupToken: string): void;
    private commandLineMatchesRole;
    private commandLineMatchesCleanupToken;
    readProcessCommandLine(pid: number): string | null;
    buildCleanupScanScript(cleanupToken: string): string | null;
    private cleanupByCommandLineScan;
}
export { buildOwnedPidFilePath, buildParentSafeWindowsCleanupScript, clearSidecarPidFile, commandLineMatchesOwnerRecord, getBackendOwnerIdentity, getSidecarOwnerArgs, isLegacySidecarDemonstrablyOrphaned, isProcessAlive, isProcessOwnedByCurrentWindowsUser, isSameProcessInstance, isRecordedOwnerDemonstrablyGone, listOwnedPidFilePaths, readProcessMetadata, readSidecarPidRecord, writeSidecarPidRecord, };
