type XPlaneStartupGateOptions = {
  explicitEnable?: boolean;
  cliRequested?: boolean;
  simulatorProtocol?: unknown;
};

type XPlaneStartupSelection = {
  requested: boolean;
  enabled: boolean;
  blocked: boolean;
  isXPlane: boolean;
  simulatorProtocol: 'KittyHawk' | 'XPLANE_WEB';
};

/**
 * Select X-Plane for a saved protocol or CLI request unless the environment
 * explicitly disables the experimental provider.
 */
function resolveXPlaneStartupSelection({
  explicitEnable = true,
  cliRequested = false,
  simulatorProtocol = 'KittyHawk',
}: XPlaneStartupGateOptions = {}): XPlaneStartupSelection {
  const protocolRequested = String(simulatorProtocol || '').trim().toUpperCase() === 'XPLANE_WEB';
  const requested = cliRequested === true || protocolRequested;
  const enabled = explicitEnable === true && requested;

  return {
    requested,
    enabled,
    blocked: requested && !enabled,
    isXPlane: enabled,
    simulatorProtocol: enabled ? 'XPLANE_WEB' : 'KittyHawk',
  };
}

module.exports = {
  resolveXPlaneStartupSelection,
};

export {};
