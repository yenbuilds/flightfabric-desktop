import { createApp, nextTick } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import '../../frontend/index.css';
import '../../frontend/ui-polish.css';
import TimelineTabShell from '../../frontend/src/vue/components/logbook/TimelineTabShell.vue';
import { useLogbookStore } from '../../frontend/src/vue/stores/logbook/logbook.js';
import { useTimelineStore } from '../../frontend/src/vue/stores/logbook/timeline.js';
import { useTabsStore } from '../../frontend/src/vue/stores/shell/tabs.js';
import { useStatusStore } from '../../frontend/src/vue/stores/system/status.js';
import { createTimelinePageController } from '../../frontend/src/timeline/page-controller.js';
import { buildTimelineEventDetailState } from '../../frontend/src/timeline/events/detail.js';
import { setAppService } from '../../frontend/app-shared.js';

const pinia = createPinia();
setActivePinia(pinia);
setAppService('getAuthorizationScope', () => 'full-control');
setAppService('sendWs', () => false);
const timeline = useTimelineStore();
const status = useStatusStore();
status.setWebsocket('ready');
useTabsStore().setActiveTab('timeline');
createApp(TimelineTabShell).use(pinia).mount('#app');
await nextTick();

const flights = Array.from({ length: 18 }, (_, index) => ({
  filePath: `flight-${index}.csv`, flightId: `RECORDED-${index}`,
  route: index % 2 ? 'EGLL-LFPG' : 'YSSY-YMML', aircraft: index % 2 ? 'Airbus A320' : 'Boeing 737-800',
  simulator: index % 2 ? 'xplane' : 'msfs',
  displayRouteLabel: index % 2 ? 'EGLL → LFPG' : 'YSSY → YMML',
  departureCountry: index % 2 ? 'GB' : 'AU', arrivalCountry: index % 2 ? 'FR' : 'AU',
  recordingStartIso: '2026-09-19T02:35:00Z', timestamp: 1758249300000 - index * 86400000,
  durationMs: 5400000, distanceNm: 384, eventCount: 1200,
  recordingBundleSizeBytes: 1048576,
  latestLandingEvent: index === 0 ? { id: 'landing-0', type: 'landing' } : null,
}));
Object.assign(flights[2], { displayRouteLabel: 'NEAR TA61 → NEAR K90F', departureCountry: 'US', arrivalCountry: 'US', aircraft: '', simulator: null });
Object.assign(flights[3], { displayRouteLabel: 'NEAR A VERY LONG AIRPORT NAME → NEAR ANOTHER LONG AIRPORT', aircraft: 'A very long recorded aircraft variant and livery name' });
const storage = { dir: 'C:/Users/Pilot/Documents/Flight Fabric/Flight Logs', exists: true, fileCount: 18, totalBytes: 18874368 };

// 47 scored airline landings for the history dialog. Grades follow the
// touchdown-rate bands in each aircraft profile; long, unstable and bounced
// results stay together, as one recorded landing would report them.
const LANDING_SAMPLES = [
  { aircraft: 'PMDG 737-800', icao: 'YSSY', country: 'AU', runway: '34L', vsFpm: -132, grade: 'PERFECT', touchdownDistanceFt: 1180, touchdownDistanceGrade: 'Outstanding', stabilityScore: 97, stabilityVerdict: 'stable', gateStable: true, bounceCount: 0 },
  { aircraft: 'Fenix A320', icao: 'YMML', country: 'AU', runway: '16', vsFpm: -214, grade: 'GOOD', touchdownDistanceFt: 1460, touchdownDistanceGrade: 'Good', stabilityScore: 93, stabilityVerdict: 'stable', gateStable: true, bounceCount: 0 },
  { aircraft: 'FlyByWire A32NX', icao: 'EGLL', country: 'GB', runway: '27R', vsFpm: -338, grade: 'FIRM', touchdownDistanceFt: 2210, touchdownDistanceGrade: 'Acceptable', stabilityScore: 88, stabilityVerdict: 'marginal', gateStable: false, stabilityGateFailures: ['thrust_unstable_after_gate'], stabilityBreakdown: { thrust_ok: 74 }, bounceCount: 0 },
  { aircraft: 'PMDG 777-300ER', icao: 'WSSS', country: 'SG', runway: '02L', vsFpm: -186, grade: 'GOOD', touchdownDistanceFt: 1650, touchdownDistanceGrade: 'Good', stabilityScore: 95, stabilityVerdict: 'stable', gateStable: true, bounceCount: 0 },
  { aircraft: 'iniBuilds A350-900', icao: 'RJTT', country: 'JP', runway: '34R', vsFpm: -97, grade: 'PERFECT', touchdownDistanceFt: 1320, touchdownDistanceGrade: 'Outstanding', stabilityScore: 98, stabilityVerdict: 'stable', gateStable: true, bounceCount: 0 },
  { aircraft: 'PMDG 737-800', icao: 'NZAA', country: 'NZ', runway: '23L', vsFpm: -542, grade: 'HARD', touchdownDistanceFt: 3420, touchdownDistanceGrade: 'Long Landing', stabilityScore: 71, stabilityVerdict: 'unstable', gateStable: false, stabilityGateFailures: ['speed_proxy_unstable_after_gate'], stabilityBreakdown: { speed_ok: 41 }, bounceCount: 1, bounceGrade: 'Single Bounce' },
];

function landingTrends(entries, keyOf, labelOf) {
  const groups = new Map();
  for (const entry of entries) groups.set(keyOf(entry), [...(groups.get(keyOf(entry)) || []), entry]);
  const mean = (rows, field) => Math.round(rows.reduce((sum, row) => sum + row[field], 0) / rows.length);
  const pct = (rows, verdict) => Math.round(100 * rows.filter(row => row.stabilityVerdict === verdict).length / rows.length);
  return [...groups.values()].sort((a, b) => b.length - a.length).map(rows => ({
    key: keyOf(rows[0]), label: labelOf(rows[0]), count: rows.length, avgVsFpm: mean(rows, 'vsFpm'),
    avgStabilityScore: mean(rows, 'stabilityScore'), stableRatePct: pct(rows, 'stable'), marginalRatePct: pct(rows, 'marginal'),
  }));
}

function scoredLandingHistory(total = 47) {
  const entries = Array.from({ length: total }, (_, index) => ({
    ...LANDING_SAMPLES[index % LANDING_SAMPLES.length], id: `landing-${index}`,
    timestamp: new Date(Date.UTC(2026, 11, 10, 9, 40) - index * 31 * 3600000).toISOString(),
  }));
  const grades = {};
  for (const entry of entries) grades[entry.grade] = (grades[entry.grade] || 0) + 1;
  return { type: 'logbook', entries, stats: {
    total, grades, longLandingCount: entries.filter(entry => entry.touchdownDistanceGrade === 'Long Landing').length,
    avgVsFpm: Math.round(entries.reduce((sum, entry) => sum + entry.vsFpm, 0) / total),
    bestVsFpm: Math.max(...entries.map(entry => entry.vsFpm)),
    airports: new Set(entries.map(entry => entry.icao)).size, aircraft: new Set(entries.map(entry => entry.aircraft)).size,
    trends: {
      aircraft: landingTrends(entries, entry => entry.aircraft, entry => entry.aircraft),
      airports: landingTrends(entries, entry => entry.icao, entry => entry.icao),
      runways: landingTrends(entries, entry => `${entry.icao}:${entry.runway}`, entry => `${entry.icao} ${entry.runway}`),
    },
  } };
}
useLogbookStore().ingestMessage(scoredLandingHistory());
const actions = { debrief: null, landing: '', deletePrompt: '', deleted: '', storage: '' };
let requests = 0;
let holdResponse = false;
const page = createTimelinePageController({
  timelineStore: timeline,
  timelineMapController: { render: () => [], focusEvent() {}, reset() {} },
  normalizeTimelineForUI: value => value,
  compactTimelineEvents: events => events,
  buildTimelineSummaryState: () => ({ visible: true, eventCountText: '24', cautionCountText: '1', violationCountText: '0', durationText: '1h 30m', distanceText: '384 NM', fuelBurnText: '--' }),
  buildTimelineEventDetailState,
  buildTimelineEventRows: events => events.map((event, index) => ({
    rowKey: `event-${index}`, index, originalIndexStart: index, originalIndexEnd: index,
    event, type: event.type === 'phase_start' ? 'phase' : 'marker',
    title: event.type === 'landing' ? 'Landing at YMML 16' : event.newPhase || 'Flaps extended',
    subtitle: event.type === 'landing' ? 'Recorded touchdown \u00b7 138 kt' : 'Recorded flight phase',
    timeOffsetText: `${index * 4}m`, badges: [],
  })),
});
function loadFlight(flight = flights[0], count = 24) {
  timeline.clearTimelineLoading();
  page.loadTimeline({ ...flight, startTime: flight.recordingStartIso,
    simDateTimeLocal: '2026-09-19T12:35:00', simDateTimeUtc: '2026-09-19T02:35:00Z',
    events: Array.from({ length: count }, (_, index) => ({
      type: index === 22 ? 'landing' : index === 299 ? 'configuration_event' : 'phase_start',
      timestampMs: 1000 + index * 240000,
      newPhase: ['Pushback', 'Taxi', 'Takeoff', 'Climb', 'Cruise', 'Descent'][index % 6],
      previousPhase: index ? ['Pushback', 'Taxi', 'Takeoff', 'Climb', 'Cruise', 'Descent'][(index - 1) % 6] : '',
      context: index === 299 ? { flap_position: 1 } : {},
    })),
  });
}

timeline.bindRequestActions({
  onRequestList: payload => { queueMicrotask(() => timeline.ingestMessage({ type: 'timelineList', flights, requestId: payload.requestId })); return true; },
  onRequestTimeline: payload => { requests++; if (!holdResponse) loadFlight(flights.find(f => f.filePath === payload.filePath) || flights[0]); return true; },
  onDeleteFlight: payload => { actions.deleted = payload.filePath; return true; },
});
timeline.bindPanelActions({
  confirmDeleteFlight: (_prompt, flight) => { actions.deletePrompt = flight.filePath; return false; },
  openStorageFolder: dir => { actions.storage = dir; return true; },
});
timeline.bindDetailActions({
  onOpenSelectedLanding: event => { actions.debrief = event.timestampMs; return true; },
  onOpenFlightLanding: flight => { actions.landing = flight.filePath; return true; },
});
timeline.ingestMessage({ type: 'timelineList', flights, storage });
window.logbookTest = { timeline, actions, tabs: useTabsStore(),
  setIndexStatus(status) {
    const message = { type: 'historyIndexStatus', status };
    useLogbookStore().ingestMessage(message);
    timeline.ingestMessage(message);
  },
  locateMapEvent: index => page.selectTimelineRowByOriginalIndex(index, { focusMap: false, openDetail: matchMedia('(max-width: 1100px)').matches }),
  loadManyEvents: () => loadFlight(flights[0], 320),
  loadFlight, settle: nextTick, requests: () => requests,
  restricted() { timeline.markListRestricted(); },
  restore() { status.setWebsocket('ready'); timeline.ingestMessage({ type: 'timelineList', flights }); },
  holdResponse(value) { holdResponse = value; },
  disconnect() { status.setWebsocket('disconnected'); },
};
