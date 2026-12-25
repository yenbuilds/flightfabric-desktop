import type { IncomingMessage, ServerResponse, Server } from 'node:http';
import { type PhoneAppIdentity, type PhoneAppPlatform } from './phone-app-trust';
type Availability = {
    available: boolean;
    message: string;
};
export type PhoneAppAdvertisement = {
    name: string;
    host: string;
    port: number;
    txt: Record<string, string>;
};
export type PhoneAppAdvertiser = (advertisement: PhoneAppAdvertisement) => {
    stop: () => Promise<void> | void;
};
export declare function createPhoneAppService({ httpServer, port, getIps, directory, token, desktopOrigin, identityLoader, advertise, initiallyEnabled, saveEnabled, pcName, bindHost, }: {
    httpServer: Server;
    port: number;
    getIps: () => string[];
    directory: string;
    token: string;
    desktopOrigin?: string;
    identityLoader?: (directory: string, options: {
        signal?: AbortSignal;
    }) => Promise<PhoneAppIdentity>;
    advertise?: PhoneAppAdvertiser;
    initiallyEnabled?: boolean;
    saveEnabled?: (enabled: boolean) => void;
    pcName?: string;
    bindHost?: string;
}): {
    handleHttp: (req: IncomingMessage, res: ServerResponse) => boolean;
    status: () => {
        enabled: boolean;
        preparing: boolean;
        error: string;
        port: number;
        pcName: string;
        addresses: string[];
        hostConnected: boolean;
        voice: Availability;
        devices: {
            connected: boolean;
            id: string;
            name: string;
            platform: PhoneAppPlatform;
            pairedAt: number;
            lastSeenAt: number;
        }[];
        maxDevices: number;
        pairing: {
            link: string;
            expiresAt: number;
        };
    };
    ready: Promise<void>;
    authorizeDispatch(id: unknown): (() => boolean) | null;
    dispose(): Promise<void>;
};
export {};
