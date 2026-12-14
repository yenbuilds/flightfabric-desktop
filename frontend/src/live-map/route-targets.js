export const MAX_ROUTE_AIRPORT_CODE_LENGTH = 7;

export function normalizeRouteAirportInput(value) {
  return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, MAX_ROUTE_AIRPORT_CODE_LENGTH);
}

export function createRouteTargetsController({
  liveMapStore,
  isValidCoord,
  sendWsMessage = () => false,
  canSyncTargets = () => true,
  getLastPosition = () => null,
  getDistanceNm,
  getInitialBearingDeg,
  renderTargetLine = () => {},
  renderTargetMarker = () => {},
  renderRouteLine = () => {},
  renderOriginMarker = () => {},
} = {}) {
  let targetAirport = null;
  let originAirport = null;
  let targetInitialDistanceNm = null;
  let plannedRunways = null;
  const manualPlanOverrides = new Set();
  const ignoredSyncIcao = { destination: null, origin: null };
  const lookupRequests = { destination: null, origin: null };
  const lookupTimeouts = { destination: null, origin: null };
  const rejectedManualIcao = { destination: null, origin: null };

  function createRequestId(kind) {
    return `${kind}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  }

  function clearLookup(kind) {
    lookupRequests[kind] = null;
    rejectedManualIcao[kind] = null;
    if (lookupTimeouts[kind]) {
      clearTimeout(lookupTimeouts[kind]);
      lookupTimeouts[kind] = null;
    }
  }

  function redrawDestinationState() {
    renderTargetLine();
    renderTargetMarker();
    renderRouteLine();
    updateTargetOverlay();
    updateDestinationProgress();
  }

  function redrawOriginState() {
    renderOriginMarker();
    renderRouteLine();
    updateDestinationProgress();
  }

  function updateTargetStatus(text, isError = false) {
    liveMapStore.setTargetStatus(text, isError ? 'error' : 'neutral');
  }

  function updateOriginStatus(text, isError = false) {
    liveMapStore.setOriginStatus(text, isError ? 'error' : 'neutral');
  }

  function showSettledAirport(kind, statusText, updateInput = true) {
    if (kind === 'origin') {
      if (updateInput) liveMapStore.setOriginInput(originAirport?.icao || '');
      updateOriginStatus(statusText || (originAirport
        ? `From set: ${originAirport.icao} (${originAirport.name})` : 'No origin airport set'));
    } else {
      if (updateInput) liveMapStore.setTargetInput(targetAirport?.icao || '');
      updateTargetStatus(statusText || (targetAirport
        ? `Target set: ${targetAirport.icao} (${targetAirport.name})` : 'No target airport set'));
    }
  }

  function clearDestinationState({
    clearInput = false,
    statusText = 'No target airport set',
    isError = false,
    syncServer = false,
  } = {}) {
    const previousIcao = targetAirport?.icao || liveMapStore.targetInput || '';
    targetAirport = null;
    targetInitialDistanceNm = null;
    clearLookup('destination');
    if (syncServer) {
      manualPlanOverrides.add('destination');
      ignoredSyncIcao.destination = String(previousIcao || '').toUpperCase() || null;
    }
    if (clearInput) {
      liveMapStore.setTargetInput('');
    }
    updateTargetStatus(statusText, isError);
    redrawDestinationState();
    if (syncServer && canSyncTargets()) {
      sendWsMessage({ type: 'clearDestinationTarget' });
    }
  }

  function clearOriginState({
    clearInput = false,
    statusText = 'No origin airport set',
    isError = false,
    syncServer = false,
  } = {}) {
    const previousIcao = originAirport?.icao || liveMapStore.originInput || '';
    originAirport = null;
    clearLookup('origin');
    if (syncServer) {
      manualPlanOverrides.add('origin');
      ignoredSyncIcao.origin = String(previousIcao || '').toUpperCase() || null;
    }
    if (clearInput) {
      liveMapStore.setOriginInput('');
    }
    updateOriginStatus(statusText, isError);
    redrawOriginState();
    if (syncServer && canSyncTargets()) {
      sendWsMessage({ type: 'clearOriginTarget' });
    }
  }

  function applyDestinationTarget(target, statusText) {
    const icao = String(target?.icao || '').toUpperCase();
    const name = String(target?.name || icao || '');
    const lat = Number(target?.lat);
    const lon = Number(target?.lon);
    const initialDistanceNm = Number(target?.initialDistanceNm);
    const lastPosition = getLastPosition();

    if (!icao || !isValidCoord(lat, lon)) {
      clearTargetSelection(false);
      return;
    }

    ignoredSyncIcao.destination = null;
    targetAirport = { icao, name, lat, lon };
    targetInitialDistanceNm = Number.isFinite(initialDistanceNm) && initialDistanceNm > 0
      ? initialDistanceNm
      : (lastPosition ? getDistanceNm(lastPosition.lat, lastPosition.lon, lat, lon) : null);

    showSettledAirport('destination', statusText);
    redrawDestinationState();
  }

  function clearTargetSelection(syncServer = true) {
    clearDestinationState({
      clearInput: true,
      statusText: 'No target airport set',
      isError: false,
      syncServer,
    });
  }

  function applyOriginTarget(target, statusText) {
    const icao = String(target?.icao || '').toUpperCase();
    const name = String(target?.name || icao || '');
    const lat = Number(target?.lat);
    const lon = Number(target?.lon);

    if (!icao || !isValidCoord(lat, lon)) {
      clearOriginSelection(false);
      return;
    }

    ignoredSyncIcao.origin = null;
    originAirport = { icao, name, lat, lon };
    showSettledAirport('origin', statusText);
    redrawOriginState();
  }

  function clearOriginSelection(syncServer = true) {
    clearOriginState({
      clearInput: true,
      statusText: 'No origin airport set',
      isError: false,
      syncServer,
    });
  }

  function rememberManualSelection(kind, icao) {
    if (icao === plannedRunways?.[kind]) manualPlanOverrides.delete(kind);
    else manualPlanOverrides.add(kind);
  }

  function failAirportLookup(kind, lookup, statusText, { sent = true } = {}) {
    if (lookup.fromPlan && sent) {
      const clearState = kind === 'origin' ? clearOriginState : clearDestinationState;
      clearState({ statusText, isError: true });
    } else {
      clearLookup(kind);
      // Keep the last accepted marker and the rejected entry available for editing.
      if (!lookup.fromPlan) rejectedManualIcao[kind] = lookup.icao;
      const updateStatus = kind === 'origin' ? updateOriginStatus : updateTargetStatus;
      updateStatus(statusText, true);
    }
  }

  function updateTargetOverlay() {
    const lastPosition = getLastPosition();
    if (!targetAirport || !lastPosition) {
      liveMapStore.hideOverlay();
      return;
    }

    const distanceNm = getDistanceNm(lastPosition.lat, lastPosition.lon, targetAirport.lat, targetAirport.lon);
    const bearingDeg = getInitialBearingDeg(lastPosition.lat, lastPosition.lon, targetAirport.lat, targetAirport.lon);
    const roundedBearing = Math.round(bearingDeg).toString().padStart(3, '0');
    const distanceText = distanceNm >= 100 ? `${Math.round(distanceNm)} NM` : `${distanceNm.toFixed(1)} NM`;

    liveMapStore.setOverlay({
      visible: true,
      rotationDeg: bearingDeg,
      primary: `${targetAirport.icao} - ${distanceText}`,
      secondary: `BRG ${roundedBearing} deg`,
    });
  }

  function updateDestinationProgress() {
    if (!targetAirport) {
      liveMapStore.hideDestinationProgress();
      return;
    }

    // Runways belong to the imported plan, not to an arbitrary map target.
    const departureRunway = originAirport?.icao === plannedRunways?.origin
      ? plannedRunways?.departure : null;
    const arrivalRunway = targetAirport.icao === plannedRunways?.destination
      ? plannedRunways?.arrival : null;
    const originLabel = `${originAirport?.icao || ''}${departureRunway ? ` RWY ${departureRunway}` : ''}`;
    const targetLabel = `${targetAirport.icao}${arrivalRunway ? ` RWY ${arrivalRunway}` : ''}`;
    const progressLabel = originAirport
      ? `From ${originLabel} -> To ${targetLabel}`
      : `To ${targetLabel}`;
    const progressTitle = departureRunway || arrivalRunway ? 'Planned runways from SimBrief' : '';
    const lastPosition = getLastPosition();

    if (!lastPosition) {
      liveMapStore.setDestinationProgress({
        visible: true,
        label: progressLabel,
        title: progressTitle,
        text: 'Awaiting position',
        percent: 0,
      });
      return;
    }

    const remainingNm = getDistanceNm(lastPosition.lat, lastPosition.lon, targetAirport.lat, targetAirport.lon);
    let baselineDistanceNm = targetInitialDistanceNm;
    if (originAirport) {
      baselineDistanceNm = getDistanceNm(originAirport.lat, originAirport.lon, targetAirport.lat, targetAirport.lon);
    }
    if (!Number.isFinite(baselineDistanceNm) || baselineDistanceNm <= 0) {
      baselineDistanceNm = Math.max(remainingNm, 0.01);
    }
    if (!originAirport) {
      targetInitialDistanceNm = baselineDistanceNm;
    }

    const rawProgress = ((baselineDistanceNm - remainingNm) / baselineDistanceNm) * 100;
    const progressPct = Math.max(0, Math.min(100, rawProgress));
    const remText = remainingNm >= 100 ? `${Math.round(remainingNm)} NM` : `${remainingNm.toFixed(1)} NM`;

    liveMapStore.setDestinationProgress({
      visible: true,
      label: progressLabel,
      title: progressTitle,
      text: `${progressPct.toFixed(0)}% - ${remText} remaining`,
      percent: progressPct,
    });
  }

  function requestAirportLookup(kind, fromPlan = false, syncTargets = canSyncTargets()) {
    clearLookup(kind);
    const isOrigin = kind === 'origin';
    const icao = String(isOrigin ? liveMapStore.originInput : liveMapStore.targetInput).trim().toUpperCase();
    if (!icao) {
      if (isOrigin) {
        clearOriginSelection();
      } else {
        clearTargetSelection();
      }
      return false;
    }

    ignoredSyncIcao[kind] = null;
    const requestId = createRequestId(kind);
    const lookup = { requestId, icao, fromPlan, syncTargets };
    lookupRequests[kind] = lookup;

    if (!sendWsMessage({
      type: 'requestAirportLookup',
      icao,
      requestId,
    })) {
      failAirportLookup(kind, lookup, 'WebSocket not connected', { sent: false });
      return false;
    }

    if (isOrigin) {
      updateOriginStatus(`Looking up ${icao}...`);
    } else {
      updateTargetStatus(`Looking up ${icao}...`);
    }
    lookupTimeouts[kind] = setTimeout(() => {
      if (lookupRequests[kind] !== lookup) return;
      failAirportLookup(kind, lookup, 'Airport lookup timed out. Restart FlightFabric to try again.');
    }, 6000);

    return true;
  }

  function requestSharedTarget(kind, type) {
    // A saved target can fill an idle leg. An airport lookup on that leg
    // owns its eventual selection, including while scenery is loading.
    if (lookupRequests[kind]?.icao) return false;
    const requestId = createRequestId(kind);
    lookupRequests[kind] = { requestId, snapshot: true };
    if (sendWsMessage({ type, requestId })) return true;
    clearLookup(kind);
    return false;
  }

  function acceptSharedTarget(kind, requestId, icao) {
    const pending = lookupRequests[kind];
    if (requestId && (!pending?.snapshot || requestId !== pending.requestId)) return false;
    if (icao && ignoredSyncIcao[kind] === icao) {
      if (pending?.snapshot) clearLookup(kind);
      return false;
    }
    const current = kind === 'origin' ? originAirport : targetAirport;
    // Another panel may echo the existing route while a manual diversion is pending.
    if (pending?.fromPlan === false && icao && icao !== pending.icao
      && (icao === current?.icao || icao === plannedRunways?.[kind])) return false;
    clearLookup(kind);
    return true;
  }

  function restoreSettledAirport(kind) {
    const lookupIcao = lookupRequests[kind]?.icao || rejectedManualIcao[kind];
    if (!lookupIcao) return false;
    clearLookup(kind);
    // Only restore the input if it still belongs to this request. The marker
    // and distance baseline already represent the last settled selection.
    const input = kind === 'origin' ? liveMapStore.originInput : liveMapStore.targetInput;
    showSettledAirport(kind, undefined, String(input).trim().toUpperCase() === lookupIcao);
    return true;
  }

  function applyPlannedAirport(kind, icao, legChanged) {
    const pending = lookupRequests[kind];
    if (pending?.fromPlan === false && !legChanged) return false;
    if (!icao || manualPlanOverrides.has(kind)) return restoreSettledAirport(kind);
    if (icao === ignoredSyncIcao[kind] || icao === pending?.icao) return false;
    const isOrigin = kind === 'origin';
    const current = isOrigin ? originAirport : targetAirport;
    if (current?.icao === icao) return restoreSettledAirport(kind);
    if (isOrigin) liveMapStore.setOriginInput(icao);
    else liveMapStore.setTargetInput(icao);
    requestAirportLookup(kind, true);
    return true;
  }

  function handleFlightPlanMessage(message = {}, { replaceTargets = false } = {}) {
    const generatedAt = Number.isFinite(message.generatedAt) ? message.generatedAt : null;
    const newDispatch = generatedAt !== null && plannedRunways?.generatedAt != null
      && generatedAt !== plannedRunways.generatedAt;
    if (replaceTargets) {
      // A fresh device-local import owns both targets, including pending lookups
      // and any earlier manual clear. Never publish those changes to the PC.
      clearOriginSelection(false);
      clearTargetSelection(false);
    }
    if (replaceTargets || newDispatch) {
      manualPlanOverrides.clear();
      ignoredSyncIcao.origin = null;
      ignoredSyncIcao.destination = null;
    }
    if (message.cleared) {
      plannedRunways = null;
      manualPlanOverrides.clear();
      for (const kind of ['origin', 'destination']) {
        if (lookupRequests[kind]?.fromPlan) restoreSettledAirport(kind);
      }
      updateDestinationProgress();
      return true;
    }

    // The relay provides normalized identifiers; omit placeholders from older
    // clients and retain leading zeroes in the displayed runway.
    const runway = (value) => {
      const ident = typeof value === 'string' ? value.trim().toUpperCase() : '';
      return /^[A-Z0-9-]{1,12}$/.test(ident) && !['0', 'NONE', 'N/A', '--'].includes(ident) ? ident : null;
    };
    const airports = {
      origin: normalizeRouteAirportInput(message.origin),
      destination: normalizeRouteAirportInput(message.destination),
    };
    const previousPlan = plannedRunways;
    plannedRunways = {
      ...airports,
      generatedAt,
      departure: runway(message.departureRunway),
      arrival: runway(message.arrivalRunway),
    };
    // A revised OFP can change runways without changing either airport.
    updateDestinationProgress();

    let handled = false;
    for (const kind of ['origin', 'destination']) {
      const legChanged = newDispatch || airports[kind] !== previousPlan?.[kind];
      if (Array.isArray(message.mapTargetOverrides) && message.mapTargetOverrides.includes(kind)) {
        manualPlanOverrides.add(kind);
      } else if (legChanged) {
        manualPlanOverrides.delete(kind);
      }
      if (applyPlannedAirport(kind, airports[kind], legChanged)) handled = true;
    }
    return handled;
  }

  function handleAirportLookupResult(message = {}) {
    const responseRequestId = String(message.requestId || '');
    let lookupKind = null;
    if (responseRequestId && lookupRequests.destination?.requestId === responseRequestId) lookupKind = 'destination';
    if (responseRequestId && lookupRequests.origin?.requestId === responseRequestId) lookupKind = 'origin';
    if (!lookupKind) return false;

    const isOrigin = lookupKind === 'origin';
    const lookup = lookupRequests[lookupKind];
    if (!lookup.icao) return false;
    if (!message.success && message.retryable === true) {
      clearTimeout(lookupTimeouts[lookupKind]);
      const updateStatus = isOrigin ? updateOriginStatus : updateTargetStatus;
      updateStatus(message.error || 'Waiting for airport scenery');
      lookupTimeouts[lookupKind] = setTimeout(() => {
        if (lookupRequests[lookupKind] !== lookup) return;
        const input = isOrigin ? liveMapStore.originInput : liveMapStore.targetInput;
        if (String(input).trim().toUpperCase() === lookup.icao) requestAirportLookup(lookupKind, lookup.fromPlan, lookup.syncTargets);
        else clearLookup(lookupKind);
      }, 1000);
      return true;
    }
    if (!message.success) {
      failAirportLookup(lookupKind, lookup, message.error || 'Airport lookup failed');
      return true;
    }

    const lat = Number(message.lat);
    const lon = Number(message.lon);
    if (!isValidCoord(lat, lon)) {
      failAirportLookup(lookupKind, lookup, 'Airport has invalid coordinates');
      return true;
    }

    clearLookup(lookupKind);
    const lastPosition = getLastPosition();
    const resolvedAirport = {
      icao: lookup.icao,
      name: message.name || lookup.icao,
      lat,
      lon,
      initialDistanceNm: lastPosition
        ? getDistanceNm(lastPosition.lat, lastPosition.lon, lat, lon)
        : null,
    };

    if (!lookup.fromPlan) rememberManualSelection(lookupKind, resolvedAirport.icao);
    if (isOrigin) {
      applyOriginTarget(resolvedAirport);
    } else {
      applyDestinationTarget(resolvedAirport);
    }
    if (lookup.syncTargets && canSyncTargets()) {
      sendWsMessage({
        type: isOrigin ? 'setOriginTarget' : 'setDestinationTarget',
        target: resolvedAirport,
        ...(lookup.fromPlan && { fromFlightPlan: true }),
      });
    }

    return true;
  }

  function handleDestinationTargetMessage(message = {}) {
    const icao = String(message.target?.icao || '').toUpperCase();
    if (!acceptSharedTarget('destination', message.requestId, icao)) return false;
    if (!message.target) {
      if (targetAirport || !message.requestId) manualPlanOverrides.add('destination');
      clearTargetSelection(false);
    } else {
      rememberManualSelection('destination', icao);
      const isSameTarget = targetAirport?.icao === icao;
      applyDestinationTarget(
        message.target,
        isSameTarget ? undefined : `Target synced: ${icao}`,
      );
    }
    return true;
  }

  function handleDestinationTargetErrorMessage(message = {}) {
    updateTargetStatus(message.error || 'Destination sync failed', true);
    return true;
  }

  function handleOriginTargetMessage(message = {}) {
    const icao = String(message.target?.icao || '').toUpperCase();
    if (!acceptSharedTarget('origin', message.requestId, icao)) return false;
    if (!message.target) {
      if (originAirport || !message.requestId) manualPlanOverrides.add('origin');
      clearOriginSelection(false);
    } else {
      rememberManualSelection('origin', icao);
      const isSameOrigin = originAirport?.icao === icao;
      applyOriginTarget(
        message.target,
        isSameOrigin ? undefined : `From synced: ${icao}`,
      );
    }
    return true;
  }

  function handleOriginTargetErrorMessage(message = {}) {
    updateOriginStatus(message.error || 'Origin sync failed', true);
    return true;
  }

  function cleanup() {
    clearLookup('destination');
    clearLookup('origin');
  }

  return {
    cleanup,
    clearOriginSelection,
    clearTargetSelection,
    getOriginAirport: () => originAirport,
    getTargetAirport: () => targetAirport,
    handleAirportLookupResult,
    handleDestinationTargetErrorMessage,
    handleDestinationTargetMessage,
    handleFlightPlanMessage,
    handleOriginTargetErrorMessage,
    handleOriginTargetMessage,
    requestAirportLookup,
    requestSharedDestinationTarget: () => requestSharedTarget('destination', 'requestDestinationTarget'),
    requestSharedOriginTarget: () => requestSharedTarget('origin', 'requestOriginTarget'),
    updateDestinationProgress,
    updateOriginStatus,
    updateTargetOverlay,
    updateTargetStatus,
  };
}
