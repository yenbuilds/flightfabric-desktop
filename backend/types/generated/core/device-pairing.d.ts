type PairingRequest = {
    allowControls: boolean;
    terminal: boolean;
    confirmationCode: string;
    createdAt: number;
    expiresAt: number;
    id: string;
    remoteAddress: string;
    status: 'pending' | 'approved';
};
export declare function parseCookieHeader(value: string | string[] | undefined): Record<string, string>;
export declare function createDevicePairingManager({ now, requestTtlMs, sessionTtlMs, }?: {
    now?: () => number;
    requestTtlMs?: number;
    sessionTtlMs?: number;
}): {
    approveRequest: (id: unknown, confirmationCode: unknown, allowControls?: boolean) => boolean;
    approveTerminalRequest: (code: string) => boolean;
    claimApprovedRequest: (id: unknown, remoteAddress: string | null | undefined) => string | null;
    createRequest: (remoteAddress: string | null | undefined, terminal?: boolean) => {
        ok: true;
        request: PairingRequest;
    } | {
        ok: false;
        error: "too_many_requests";
    };
    getRequestStatus: (id: unknown, remoteAddress: string | null | undefined) => {
        status: "pending";
        expiresAt: number;
    } | {
        status: "approved";
        expiresAt: number;
    } | {
        status: "expired";
    };
    remainingSessionMs: (sessionId: unknown, remoteAddress: string | null | undefined) => number;
    sessionScope: (sessionId: string, remoteAddress: string | null | undefined) => "full-control" | "aircraft-control" | "read-only" | null;
    listPendingRequests: () => Array<Pick<PairingRequest, "confirmationCode" | "createdAt" | "expiresAt" | "id" | "remoteAddress">>;
};
export {};
