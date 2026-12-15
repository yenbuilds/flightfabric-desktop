/** The only boundary that sees provider internals and trusted aircraft profiles. */
export declare function createProviderCdu(provider: Record<string, any>, profiles: Record<string, any>): {
    request(message: import("./types.js").CduRequest, canWrite?: () => boolean): Promise<Omit<import("./types.js").CduState, "type" | "requestId" | "ok">>;
    dispose: () => Promise<void>;
    stop: () => Promise<void>;
};
