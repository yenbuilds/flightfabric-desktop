'use strict';

type ProviderType = 'simconnect' | 'xplane' | 'mock' | 'unknown';

type SecondaryDataSource = {
  type: string;
  name: string;
  connected: boolean;
  status?: string;
  error?: string | null;
  librarySpec?: string | null;
  description?: string;
  categories?: string[];
  adapterId?: string;
  preview?: any[];
  mode?: string;
  subscriptionCount?: number;
  liveValueCount?: number;
  profileSubscriptionCount?: number;
};

type PrimaryDataSource = {
  type: ProviderType | string;
  name: string;
  connected: boolean;
  status?: string;
  error?: string | null;
  librarySpec?: string | null;
  description?: string;
  categories?: string[];
  mode?: string;
  subscriptionCount?: number;
  liveValueCount?: number;
};

type ProviderLike = {
  isConnected?: () => boolean;
  getPrimaryDataSource?: () => PrimaryDataSource | null | undefined;
  getSecondaryDataSources?: () => SecondaryDataSource[] | null | undefined;
};

type ProviderFactoryOptions = {
  isMock?: boolean;
  isXPlane?: boolean;
  simulatorProtocol?: string | null;
};

// The simulator this backend process serves. It is fixed at startup, so a
// saved switch is only reflected here after restart.
type SimulatorKind = 'msfs' | 'xplane';

type DataSourceInfo = {
  simulator: SimulatorKind | null;
  primary: PrimaryDataSource;
  secondary: SecondaryDataSource[];
  sources: Array<PrimaryDataSource | SecondaryDataSource>;
};

let activeProvider: ProviderLike | null = null;
let activeProviderType: ProviderType | null = null;
let activeSimulator: SimulatorKind | null = null;

function shouldUseXPlaneProvider({ isXPlane, simulatorProtocol }: ProviderFactoryOptions = {}): boolean {
  if (isXPlane) return true;
  return String(simulatorProtocol || '').trim().toUpperCase() === 'XPLANE_WEB';
}

function createProvider(options: ProviderFactoryOptions = {}): ProviderLike {
  let provider: ProviderLike;
  const useXPlaneProvider = shouldUseXPlaneProvider(options);
  // Mock data stands in for the selected simulator, like profile matching does.
  activeSimulator = useXPlaneProvider ? 'xplane' : 'msfs';

  if (options.isMock) {
    const { MockProvider } = require('./mock-provider.js') as {
      MockProvider: new () => ProviderLike;
    };
    provider = new MockProvider();
    activeProviderType = 'mock';
  } else if (useXPlaneProvider) {
    console.log('[Provider] Using X-Plane Web API provider');
    const { XPlaneTelemetryProvider } = require('./xplane-telemetry-provider.js') as {
      XPlaneTelemetryProvider: new () => ProviderLike;
    };
    provider = new XPlaneTelemetryProvider();
    activeProviderType = 'xplane';
  } else {
    console.log('[Provider] Using SimConnect-only provider (V1 default)');
    const { SimConnectTelemetryProvider } = require('./simconnect-telemetry-provider.js') as {
      SimConnectTelemetryProvider: new () => ProviderLike;
    };
    provider = new SimConnectTelemetryProvider();
    activeProviderType = 'simconnect';
  }

  activeProvider = provider;
  return provider;
}

function getDataSourceInfo(): DataSourceInfo {
  const provider = activeProvider;
  const type: ProviderType = activeProviderType || 'unknown';

  const primaryNames: Record<ProviderType, string> = {
    simconnect: 'SimConnect',
    xplane: 'X-Plane Web API',
    mock: 'Mock Data',
    unknown: 'Unknown',
  };

  const providerPrimary = typeof provider?.getPrimaryDataSource === 'function'
    ? provider.getPrimaryDataSource() || null
    : null;

  const primary = providerPrimary || {
    type,
    name: primaryNames[type] || type,
    connected: provider?.isConnected?.() ?? false,
  };

  const secondary = typeof provider?.getSecondaryDataSources === 'function'
    ? provider.getSecondaryDataSources() || []
    : [];

  return { simulator: activeSimulator, primary, secondary, sources: [primary, ...secondary] };
}

function getActiveSimulator(): SimulatorKind | null {
  return activeSimulator;
}

const telemetryProviderApi = {
  createProvider,
  getActiveSimulator,
  getDataSourceInfo,
};

module.exports = telemetryProviderApi;

export {};
