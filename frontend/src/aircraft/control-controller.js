import {
  describeAircraftCommandRequest,
  describeAircraftControlAction,
  describeAircraftControlRequest,
  getAircraftControlRequestPendingKey,
} from './controls/control-ui.js';
import { comRadioResultText } from './avionics/com-radio.js';
import { baroResultText } from './avionics/baro.js';
import {
  flapResultText,
  gearResultText,
  spoilerObservationFailureText,
  flightGuidanceObservationFailureText,
  commandObservationFailureText,
} from './controls/command-result-presentation.js';

export function createAircraftControlController({
  WebSocketRef = WebSocket,
  getWs,
  getWsSend,
  getAuthorizationScope = () => 'read-only',
  getSimconnectConnected,
  aircraftControlsStore = null,
  showToast,
  now = () => Date.now(),
  setTimeoutRef = (callback, delayMs) => setTimeout(callback, delayMs),
  clearTimeoutRef = (timerId) => clearTimeout(timerId),
} = {}) {
  if (!aircraftControlsStore) {
    throw new Error('Aircraft controls store is required before aircraft control controller');
  }
  const controlsStore = aircraftControlsStore;
  let nextRequestId = 1;
  const pendingRequests = new Map();
  const pendingClearTimers = new Map();
  let activeProfileToken = null;
  let simStateBlocker = '';

  function getSimStateBlocker(state = {}) {
    if (state?.simconnectConnected === false) {
      return 'Simulator not connected.';
    }
    if (state?.inReplay === true) return 'Simulator replay is active.';
    if (state?.inMenu === true || state?.blocked === true) {
      return 'Simulator is in a menu or loading state.';
    }
    const lifecycleState = typeof state?.lifecycleState === 'string'
      ? state.lifecycleState.trim().toLowerCase()
      : '';
    if (['blocked', 'crashed', 'in_menu', 'loading', 'shutting_down', 'shutting-down'].includes(lifecycleState)) {
      return 'Simulator lifecycle state is not safe for aircraft control writes.';
    }
    return '';
  }

  function applySimState(state = {}) {
    simStateBlocker = getSimStateBlocker(state);
    return {
      blocked: Boolean(simStateBlocker),
      reason: simStateBlocker,
    };
  }

  function createRequestId() {
    const id = `ctrl-${Date.now()}-${nextRequestId}`;
    nextRequestId += 1;
    return id;
  }

  function setFeedback(feedback = {}) {
    controlsStore?.setFeedback?.(feedback);
  }

  function isActiveProfile(profileKey, profileRevision) {
    return activeProfileToken !== null && activeProfileToken.profileKey === profileKey
      && activeProfileToken.profileRevision === profileRevision;
  }

  function applyControlCapabilities(capabilities = {}, expectedProfileToken = null) {
    if (expectedProfileToken && typeof expectedProfileToken === 'object') {
      const expectedProfileKey = typeof expectedProfileToken.profileKey === 'string'
        ? expectedProfileToken.profileKey.trim()
        : '';
      const expectedProfileRevision = Number(expectedProfileToken.profileRevision);
      if (
        !expectedProfileKey
        || !Number.isSafeInteger(expectedProfileRevision)
        || expectedProfileRevision < 0
        || !isActiveProfile(expectedProfileKey, expectedProfileRevision)
      ) {
        return false;
      }
    }
    controlsStore?.applyControlCapabilities?.(capabilities);
    return true;
  }

  function setActiveProfileToken(profile = {}) {
    const profileKey = typeof profile?._profileKey === 'string' && profile._profileKey.trim()
      ? profile._profileKey.trim()
      : (typeof profile?._qualifiedId === 'string' && profile._qualifiedId.trim()
          ? profile._qualifiedId.trim()
          : (profile?.namespace && profile?.simulator && profile?.id
              ? `${profile.namespace}/${profile.simulator}/${profile.id}`
              : ''));
    const profileRevision = Number(profile?.profileRevision);
    activeProfileToken = profileKey && Number.isSafeInteger(profileRevision) && profileRevision >= 0
      ? { profileKey, profileRevision }
      : null;
  }

  function clearProfileToken() {
    activeProfileToken = null;
  }

  function resetProfileState(reason) {
    // A profile transition invalidates both the native request and ownership of
    // its UI pending key. Cancel delayed clears before the store accepts
    // commands for the next aircraft, otherwise an old timer/result could clear
    // a new command that happens to reuse the same physical-control key.
    clearPendingRequests();
    clearProfileToken();
    controlsStore?.prepareForAircraftChange?.(reason);
  }

  const noToast = () => {};
  const defaultToast = typeof showToast === 'function' ? showToast : noToast;

  function getAvailability() {
    const ws = typeof getWs === 'function' ? getWs() : null;
    const wsSend = typeof getWsSend === 'function' ? getWsSend() : null;
    if (!ws || ws.readyState !== WebSocketRef.OPEN || typeof wsSend !== 'function') {
      return {
        enabled: false,
        reason: 'Not connected to FlightFabric.',
        toast: 'Reconnect to FlightFabric, then try again.',
      };
    }

    const authorizationScope = typeof getAuthorizationScope === 'function'
      ? getAuthorizationScope()
      : 'read-only';
    if (authorizationScope !== 'full-control' && authorizationScope !== 'aircraft-control') {
      return {
        enabled: false,
        reason: 'This browser can only view.',
        toast: 'Enable aircraft controls in Settings → Devices on your PC. Request controls here and approve the matching code on the PC.',
      };
    }

    if (typeof getSimconnectConnected === 'function' && getSimconnectConnected() !== true) {
      return {
        enabled: false,
        reason: 'Simulator not connected.',
        toast: 'Connect the simulator, then try again.',
      };
    }

    if (simStateBlocker) {
      return {
        enabled: false,
        reason: simStateBlocker,
        toast: 'Return to the active flight before sending control commands.',
      };
    }

    if (!activeProfileToken) {
      return {
        enabled: false,
        reason: 'Loading aircraft.',
        toast: 'Wait for the aircraft to finish loading.',
      };
    }

    return {
      enabled: true,
      reason: 'Controls ready.',
      toast: '',
    };
  }

  function updateAvailability() {
    const availability = getAvailability();
    controlsStore?.setAvailability?.(availability);
    return availability;
  }

  function clearPendingRequests(reason) {
    const abandonedRequests = [...pendingRequests.values()];
    for (const pending of abandonedRequests) {
      for (const key of pending.pendingKeys) controlsStore?.clearCommandPending?.(key);
    }
    pendingRequests.clear();
    for (const [pendingKey, timerEntry] of pendingClearTimers) {
      clearTimeoutRef(timerEntry?.timerId);
      controlsStore?.clearCommandPending?.(pendingKey);
    }
    pendingClearTimers.clear();
    // Retire the old session before notifying callers. A display timer can
    // outlive an accepted reply, so only unanswered requests are uncertain.
    if (typeof reason === 'string' && reason.trim()) {
      controlsStore.resetFeedback?.();
      if (abandonedRequests.length) setFeedback({
        actionText: 'Connection lost. Command not confirmed.',
        routeText: reason.trim(),
        status: 'unconfirmed',
        commandKey: '',
      });
    }
    for (const pending of abandonedRequests) {
      notifyResult(pending, {
        ok: false,
        cancelled: true,
        error: typeof reason === 'string' && reason.trim()
          ? reason.trim()
          : 'Aircraft control request was cancelled.',
      });
    }
  }

  function send(request, {
    pendingKey = '',
    minimumPendingMs = 0,
    messageType = 'executeAircraftControl',
    onResult = null,
    showResultToast = true,
  } = {}) {
    // Keep the caller's presentation choice with the request through its reply.
    // Panel controls announce results without covering the next touch target.
    const emitToast = showResultToast ? defaultToast : noToast;
    const requestedPendingKey = (typeof pendingKey === 'string' && pendingKey.trim())
      || (messageType === 'executeAircraftCommand'
        ? `aircraft-command:${request?.commandId || 'unknown'}`
        : getAircraftControlRequestPendingKey(request));
    const availability = updateAvailability();
    if (!availability.enabled) {
      const description = messageType === 'executeAircraftCommand'
        ? describeAircraftCommandRequest(request, controlsStore?.getAircraftCommand?.(request?.commandId))
        : describeAircraftControlRequest(request);
      setFeedback({
        actionText: `${description} unavailable`,
        routeText: availability.reason,
        status: 'failed',
        commandKey: requestedPendingKey,
      });
      emitToast('error', 'Aircraft control unavailable', availability.toast, { durationMs: 4800 });
      return false;
    }

    const wsSend = getWsSend();
    const requestId = createRequestId();
    const description = messageType === 'executeAircraftCommand'
      ? describeAircraftCommandRequest(request, controlsStore?.getAircraftCommand?.(request?.commandId))
      : describeAircraftControlRequest(request);
    const resolvedPendingKey = requestedPendingKey;
    const canStorePending = Boolean(
      resolvedPendingKey
      && typeof controlsStore?.setCommandPending === 'function'
      && typeof controlsStore?.clearCommandPending === 'function'
    );
    // A page can supply its physical-control key, but that must not replace
    // ownership of the canonical command shared with voice and other panels.
    const pendingKeys = [];
    if (canStorePending) {
      const keys = new Set([resolvedPendingKey, ...(messageType === 'executeAircraftCommand'
        ? [`aircraft-command:${request.commandId}`] : [])]);
      for (const key of keys) {
        if (controlsStore.setCommandPending(key) === false) {
          for (const acquired of pendingKeys) controlsStore.clearCommandPending(acquired);
          return false;
        }
        pendingKeys.push(key);
      }
    }
    const startedAtMs = Number(now());
    const boundedMinimumPendingMs = Number.isFinite(minimumPendingMs)
      ? Math.max(0, Math.min(5000, Number(minimumPendingMs)))
      : 0;
    pendingRequests.set(requestId, {
      pendingKey: canStorePending ? resolvedPendingKey : '',
      pendingKeys,
      description,
      minimumPendingMs: boundedMinimumPendingMs,
      emitToast,
      onResult: typeof onResult === 'function' ? onResult : null,
      startedAtMs: Number.isFinite(startedAtMs) ? startedAtMs : 0,
    });
    setFeedback({
      actionText: description,
      routeText: 'Sending control request\u2026',
      profileText: 'Resolving against active profile\u2026',
      status: 'sending',
      commandKey: resolvedPendingKey,
    });
    let sent = false;
    try {
      sent = wsSend({
        ...request,
        type: messageType,
        requestId,
        profileKey: activeProfileToken.profileKey,
        profileRevision: activeProfileToken.profileRevision,
      }) !== false;
    } catch {
      // A failed transport cannot produce the result that normally clears busy state.
    }
    if (!sent) {
      pendingRequests.delete(requestId);
      for (const key of pendingKeys) controlsStore.clearCommandPending(key);
      const error = 'Command not sent. Check the connection to FlightFabric.';
      setFeedback({ actionText: `${description} not sent`, routeText: error, status: 'failed', commandKey: resolvedPendingKey });
      emitToast('error', 'Aircraft control failed', error, { durationMs: 4800 });
      return false;
    }
    return true;
  }

  function sendCommand(commandId, input = {}, options = {}) {
    if (typeof commandId !== 'string' || !commandId.trim()) return false;
    const normalizedCommandId = commandId.trim();
    if (controlsStore?.isAircraftCommandSupported?.(normalizedCommandId) === false) {
      const description = describeAircraftCommandRequest(
        { commandId: normalizedCommandId, input },
        controlsStore?.getAircraftCommand?.(normalizedCommandId),
      );
      setFeedback({
        actionText: `${description} unavailable`,
        routeText: 'This aircraft doesn’t support this command.',
        status: 'failed',
        commandKey: options.pendingKey || `aircraft-command:${normalizedCommandId}`,
      });
      return false;
    }
    // A phone app voice command names its finished recording, which the
    // backend authorizes once and rechecks before each simulator write.
    return send({ commandId: normalizedCommandId, input,
      ...(options.phoneVoiceSessionId ? { phoneVoiceSessionId: options.phoneVoiceSessionId } : {}),
    }, {
      ...options,
      messageType: 'executeAircraftCommand',
    });
  }

  function notifyResult(pending, result) {
    if (typeof pending?.onResult !== 'function') return;
    try {
      pending.onResult(result);
    } catch {
      // A result observer must not interrupt the shared feedback/toast path.
    }
  }

  function handleResult(msg) {
    const requestId = msg?.requestId || msg?.request?.requestId || null;
    // Correlated responses are owned only while their request is present in
    // this controller's pending map. A profile reset clears that ownership,
    // and the first accepted response consumes it. Ignore late, unknown, and
    // duplicate IDs before they can mutate feedback, toasts, or pending state.
    // Keep the request-id-less compatibility path for legacy/local callers.
    if (requestId && !pendingRequests.has(requestId)) return;
    const pending = requestId ? pendingRequests.get(requestId) : null;
    const emitToast = pending?.emitToast ?? defaultToast;
    if (requestId) pendingRequests.delete(requestId);
    for (const pendingKey of pending?.pendingKeys || []) {
      const elapsedMs = Number(now()) - pending.startedAtMs;
      const remainingMs = Number.isFinite(elapsedMs)
        ? Math.max(0, pending.minimumPendingMs - elapsedMs)
        : 0;
      if (remainingMs > 0) {
        const timerEntry = { timerId: null };
        pendingClearTimers.set(pendingKey, timerEntry);
        timerEntry.timerId = setTimeoutRef(() => {
          if (pendingClearTimers.get(pendingKey) !== timerEntry) return;
          pendingClearTimers.delete(pendingKey);
          controlsStore?.clearCommandPending?.(pendingKey);
        }, remainingMs);
      } else {
        controlsStore?.clearCommandPending?.(pendingKey);
      }
    }

    const description = pending?.description
      || (msg?.commandId
        ? describeAircraftCommandRequest(msg?.request || msg?.command, { label: msg?.commandLabel })
        : describeAircraftControlRequest(msg?.request));
    const profileKey = typeof msg?.profileKey === 'string' && msg.profileKey.trim()
      ? msg.profileKey.trim()
      : 'generic';
    const completedStepCount = Number(msg?.completedStepCount);
    const stepCount = Number(msg?.stepCount);
    const stepSummary = Number.isSafeInteger(completedStepCount)
      && completedStepCount >= 0
      && Number.isSafeInteger(stepCount)
      && stepCount > 1
      && completedStepCount <= stepCount
      ? `${completedStepCount} of ${stepCount} steps`
      : '';

    // The paired projection retains the code but hides provider error text.
    // A later step of a partially applied preset still needs its progress.
    if (msg?.code === 'action_in_progress' && !msg.ok && !msg.executionStarted && !completedStepCount) {
      const actionText = 'Control busy. Command not sent.';
      const routeText = 'Wait for the current command to finish.';
      setFeedback({ actionText, routeText, profileText: profileKey, status: 'failed',
        commandKey: pending?.pendingKey || getAircraftControlRequestPendingKey(msg.request) });
      emitToast('warning', actionText, routeText, { durationMs: 4200 });
      notifyResult(pending, msg);
      return;
    }
    const spoilerUnconfirmed = spoilerObservationFailureText(msg);
    if (spoilerUnconfirmed) {
      const routeText = [msg.error, 'Check the spoiler lever in the cockpit.'].filter(Boolean).join(' \u00b7 ');
      setFeedback({ actionText: spoilerUnconfirmed, routeText, profileText: profileKey,
        status: 'unconfirmed', commandKey: pending?.pendingKey || getAircraftControlRequestPendingKey(msg?.request) });
      emitToast('warning', spoilerUnconfirmed, routeText, { durationMs: 6000 });
      notifyResult(pending, msg);
      return;
    }
    const gear = gearResultText(msg);
    if (gear) {
      const needsAttention = gear.outcome === 'failed' || gear.outcome === 'unconfirmed';
      const incompleteProgress = needsAttention && Number.isSafeInteger(completedStepCount)
        && completedStepCount >= 0 && Number.isSafeInteger(stepCount) && stepCount > 0
        && completedStepCount < stepCount && (completedStepCount > 0 || msg.executionStarted === true)
        ? `${completedStepCount} of ${stepCount} ${stepCount === 1 ? 'step' : 'steps'} confirmed${gear.outcome === 'failed' ? ' before failure' : ''}`
        : '';
      const routeText = [
        incompleteProgress,
        msg.error || (gear.outcome === 'confirmed'
          ? 'Gear handle selection confirmed. Gear may still be moving.' : 'Check the gear handle in the cockpit.'),
        needsAttention && (incompleteProgress || msg.executionStarted === true) ? 'Verify aircraft state.' : '',
      ].filter(Boolean).join(' \u00b7 ');
      setFeedback({ actionText: gear.text, routeText, profileText: profileKey,
        status: gear.outcome === 'unconfirmed' ? 'unconfirmed' : gear.outcome === 'failed' ? 'failed' : 'sent',
        commandKey: pending?.pendingKey || getAircraftControlRequestPendingKey(msg?.request) });
      emitToast(gear.outcome === 'confirmed' ? 'success' : gear.outcome === 'failed' ? 'error' : 'warning',
        gear.text, routeText, { durationMs: 6000 });
      notifyResult(pending, msg);
      return;
    }
    const flap = flapResultText(msg);
    if (flap) {
      const routeText = msg.error || (flap.outcome === 'confirmed'
        ? 'Flap lever selection confirmed. Surfaces may still be moving.' : 'Check the flap lever in the cockpit.');
      setFeedback({ actionText: flap.text, routeText, profileText: profileKey,
        status: flap.outcome === 'unconfirmed' ? 'unconfirmed' : flap.outcome === 'failed' ? 'failed' : 'sent', commandKey: pending?.pendingKey });
      emitToast(flap.outcome === 'confirmed' ? 'success' : flap.outcome === 'failed' ? 'error' : 'warning',
        flap.text, routeText, { durationMs: 6000 });
      notifyResult(pending, msg);
      return;
    }
    if (/^baro\.(captain|firstOfficer|both)\./.test(msg.commandId || '')) {
      const result = baroResultText(msg);
      const routeText = result.confirmed ? 'Aircraft altimeter readbacks confirmed.' : 'Check the aircraft altimeters.';
      setFeedback({ actionText: result.text, routeText, profileText: profileKey, status: result.confirmed ? 'sent' : 'failed', commandKey: pending?.pendingKey });
      emitToast(result.confirmed ? 'success' : 'warning', result.text, routeText, { durationMs: 6000 });
      notifyResult(pending, msg);
      return;
    }
    const observationFailure = flightGuidanceObservationFailureText(msg) || commandObservationFailureText(msg);
    if (observationFailure) {
      const routeText = msg.error || '';
      setFeedback({ actionText: observationFailure, routeText, profileText: profileKey,
        status: 'unconfirmed', commandKey: pending?.pendingKey || getAircraftControlRequestPendingKey(msg?.request) });
      emitToast('warning', observationFailure, routeText, { durationMs: 6000 });
      notifyResult(pending, msg);
      return;
    }
    if (msg?.ok) {
      if (/^radios\.com[12]\./.test(msg.commandId || '')) {
        const actionText = comRadioResultText(msg) || `${description} sent; radio response unconfirmed`;
        const confirmed = Boolean(comRadioResultText(msg));
        const routeText = confirmed ? 'Radio confirmed.' : 'Check the aircraft radio.';
        setFeedback({ actionText, routeText, profileText: profileKey, status: 'sent', commandKey: pending?.pendingKey });
        emitToast(confirmed ? 'success' : 'warning', actionText, routeText, { durationMs: 4200 });
        notifyResult(pending, msg);
        return;
      }
      const apuStart = msg.commandId === 'configuration.apu.start';
      if ((msg.transportAcknowledged === true && msg.code !== 'sent_unconfirmed') || (apuStart && msg.code === 'already_satisfied')) {
        const alreadyActive = apuStart && msg.code === 'already_satisfied';
        const actionText = alreadyActive ? 'APU already starting or running'
          : (apuStart ? 'APU start requested' : `${description} requested`);
        const routeText = alreadyActive ? 'No additional START was sent.'
          : 'Control request accepted. Aircraft outcome is not yet confirmed.';
        setFeedback({ actionText, routeText, profileText: profileKey, status: 'sent',
          commandKey: pending?.pendingKey || getAircraftControlRequestPendingKey(msg?.request) });
        emitToast('success', actionText, routeText, { durationMs: 3600 });
        notifyResult(pending, msg);
        return;
      }
      const unconfirmed = msg.code === 'sent_unconfirmed';
      const observationText = unconfirmed
        ? (stepCount > 1
            ? 'One or more aircraft responses are unconfirmed; check the simulator.'
            : msg.diagnostics?.readback?.status === 'changed_to_requested'
              ? 'Light state changed. Check the cockpit switch.'
              : 'Aircraft response unconfirmed; check the simulator.')
        : '';
      const transportLabel = msg.transportMode === 'direct-lvar'
        ? 'Direct LVAR fallback'
        : '';
      const routeParts = [
        msg.commandId?.startsWith('user.preset.') ? 'Personal preset'
          : msg.resolvedBy === 'profile' ? 'Profile override' : 'Generic fallback',
        stepSummary,
        describeAircraftControlAction(msg.action),
        transportLabel,
        msg.backendSource || '',
        observationText,
      ].filter(Boolean);

      const routeText = routeParts.join(' \u00b7 ');
      setFeedback({
        actionText: unconfirmed ? 'Command sent. Response not confirmed.' : description,
        routeText,
        profileText: profileKey,
        status: 'sent',
        commandKey: pending?.pendingKey || getAircraftControlRequestPendingKey(msg?.request),
      });
      emitToast(unconfirmed ? 'warning' : 'success', 'Aircraft control sent',
        `${description} \u00b7 ${routeText}`, { durationMs: unconfirmed ? 6000 : 3600 });
      notifyResult(pending, msg);
      return;
    }

    const executionStarted = msg?.executionStarted === true;
    const hasIncompleteStepProgress = Number.isSafeInteger(completedStepCount)
      && completedStepCount >= 0
      && Number.isSafeInteger(stepCount)
      && stepCount > 0
      && completedStepCount < stepCount
      && (completedStepCount > 0 || executionStarted);
    const missingReadback = hasIncompleteStepProgress && Number.isSafeInteger(msg.unconfirmedStepCount)
      && msg.unconfirmedStepCount > 0 && msg.unconfirmedStepCount <= completedStepCount;
    let partialStepSummary = '';
    if (missingReadback) {
      partialStepSummary = `${completedStepCount} of ${stepCount} steps ran before failure, ${msg.unconfirmedStepCount} unconfirmed`;
    } else if (hasIncompleteStepProgress) {
      partialStepSummary = completedStepCount > 0
        ? `${completedStepCount} of ${stepCount} steps ${Array.isArray(msg.acceptedStepLabels) ? 'accepted' : 'completed'} before failure`
        : `0 of ${stepCount} ${stepCount === 1 ? 'step' : 'steps'} confirmed before failure`;
    }
    const partialFailureAdvice = partialStepSummary || executionStarted
      ? 'Verify aircraft state.'
      : '';
    // The desktop error repeats this warning and the paired error omits it.
    // Use the same structured progress and failed step on both screens.
    const failureMessage = [
      !missingReadback && Array.isArray(msg.acceptedStepLabels) && msg.acceptedStepLabels.length
        ? `Accepted: ${msg.acceptedStepLabels.join(', ')}` : partialStepSummary,
      msg.failedStepLabel ? `Failed step: ${msg.failedStepLabel}` : '',
      missingReadback ? '' : msg?.error || 'Request failed.',
      partialFailureAdvice,
    ].filter(Boolean).join(' \u00b7 ');
    const routeParts = [
      msg?.resolvedBy === 'profile' ? 'Profile override' : (msg?.resolvedBy === 'generic' ? 'Generic fallback' : ''),
      partialStepSummary,
      describeAircraftControlAction(msg?.action),
      msg?.code || '',
    ].filter(Boolean);

    setFeedback({
      actionText: partialFailureAdvice ? 'Command failed. Verify aircraft state.' : 'Command failed.',
      routeText: routeParts.length > 0 && !missingReadback
        ? [routeParts.join(' \u00b7 '), msg?.error || 'Request failed.', partialFailureAdvice]
          .filter(Boolean)
          .join(' \u00b7 ')
        : failureMessage,
      profileText: profileKey,
      status: 'failed',
      commandKey: pending?.pendingKey || getAircraftControlRequestPendingKey(msg?.request),
    });
    emitToast('error', 'Aircraft control failed', failureMessage, { durationMs: 5200 });
    notifyResult(pending, msg);
  }

  return {
    applyNavRadios: (data) => controlsStore.applyNavRadios?.(data),
    applyControlCapabilities,
    applySimState,
    clearProfileToken,
    clearPendingRequests,
    handleResult,
    isActiveProfile,
    resetProfileState,
    send,
    sendCommand,
    setActiveProfileToken,
    setFeedback,
    updateAvailability,
  };
}
