type Face = 'simple' | 'cockpit';
type Box = [number, number, number, number];
type Layout = {
    style: Face;
    items: {
        face: Face | 'auto';
        phone: Box;
        tablet: Box;
        hold?: boolean;
    }[];
};
type Panel = {
    id: string;
    name: string;
    commandIds: string[];
    layout?: Layout;
};
declare const LIBRARY_VERSION = 2;
type Library = {
    version: typeof LIBRARY_VERSION;
    profileKey: string;
    revision: number;
    panels: Panel[];
};
export declare function parseAircraftPanels(value: unknown): Panel[] | null;
export declare function panelLibraryKey(key: string): string;
export declare function aircraftPanelLibrary(profileKey: string, edit?: {
    revision: unknown;
    panels: unknown;
}): {
    library: Library;
    error?: undefined;
} | {
    library: Library;
    error: string;
} | {
    error: string;
    library?: undefined;
};
export {};
