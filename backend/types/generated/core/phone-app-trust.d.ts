export declare const PHONE_APP_MAX_DEVICES = 8;
export type PhoneAppIdentity = {
    id: string;
    cert: string;
    key: string;
    fingerprint: string;
};
export type PhoneAppPlatform = 'android' | 'ios' | 'other';
export type PhoneAppDevice = {
    id: string;
    name: string;
    platform: PhoneAppPlatform;
    pairedAt: number;
    lastSeenAt: number;
};
export declare function loadPhoneAppIdentity(directory: string, options?: {
    signal?: AbortSignal;
    windowsSystemRoot?: string;
}): Promise<PhoneAppIdentity>;
export declare function resetPhoneAppTrust(directory: string): void;
export declare function createPhoneAppDeviceStore(directory: string, pcId: string): {
    list(): PhoneAppDevice[];
    has: (id: string) => boolean;
    add(name: string, platform: PhoneAppPlatform, replaceId?: string): {
        id: string;
        secret: string;
    } | null;
    authenticate(id: unknown, secret: unknown): boolean;
    touch(id: string): void;
    remove(id: string): boolean;
};
