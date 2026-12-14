import { createApp, h, nextTick } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import TimelineInspectorShell from '../../frontend/src/vue/components/TimelineInspectorShell.vue';
import TimelineSummaryBar from '../../frontend/src/vue/components/TimelineSummaryBar.vue';
import { useTimelineStore } from '../../frontend/src/vue/stores/timeline.js';
import { buildTimelineEventRows } from '../../frontend/src/timeline/events.js';
import { buildTimelineSummaryState } from '../../frontend/src/timeline/model.js';
import '../../frontend/index.css';

const pinia = createPinia(); setActivePinia(pinia);
const timeline = useTimelineStore();
const context = { assessment_version: 4, start_height_ft: 998, end_height_ft: 680,
  altitude_source: 'plane', duration_ms: 3000, threshold_exceedance_duration_ms: 3000,
  peak_sink_rate_fpm: -1171, reasons: ['high_sink_rate', 'steep_path_rate'], end_reason: 'recovered' };
const events = [
  { type: 'configuration_event', timestampMs: 0, eventType: 'flaps_changed', label: 'Flaps extended to 30' },
  { type: 'violation_start', timestampMs: 1000, ruleId: 'approach_vertical_profile', severity: 'caution', context },
  { type: 'violation_end', timestampMs: 4000, ruleId: 'approach_vertical_profile', severity: 'caution', context },
  { type: 'violation_start', timestampMs: 6000, ruleId: 'approach_airspeed', severity: 'caution', context: { ...context, reasons: ['airspeed_deviation'], start_height_ft: 380, peak_value: 155 } },
  { type: 'violation_end', timestampMs: 9000, ruleId: 'approach_airspeed', severity: 'caution', context },
  { type: 'violation_start', timestampMs: 14000, ruleId: 'approach_bank', severity: 'warning', context: { ...context, reasons: ['excessive_bank'], start_height_ft: 250, peak_value: 40 } },
  { type: 'violation_end', timestampMs: 17000, ruleId: 'approach_bank', severity: 'warning', context },
  { type: 'automation_event', timestampMs: 18000, label: 'Autopilot disengaged' },
  { type: 'flight_guidance_event', timestampMs: 19000, label: 'Selected altitude changed' },
];
timeline.inspectorFlightIdText = 'Approach assessment preview';
timeline.inspectorRouteText = 'YMML → YBSU'; timeline.inspectorRouteVisible = true;
timeline.setInspectorState({ flightIdText: timeline.inspectorFlightIdText, routeText: timeline.inspectorRouteText, routeVisible: true,
  rows: buildTimelineEventRows(events, { startMs: 0, rowOptions: { formatTimeOffset: ms => `${Math.round(ms / 1000)}s` } }), emptyVisible: false });
timeline.setSummary(buildTimelineSummaryState({ events, distanceNm: 874, durationMs: 7956000 }, events));
createApp({ render: () => h('main', { style: 'max-width:680px;margin:auto' }, [
  h('div', { class: 'rounded-lg overflow-hidden bg-surface-50' }, [h(TimelineInspectorShell), h(TimelineSummaryBar)]),
]) }).use(pinia).mount('#app');
window.timelinePresentationTest = { timeline, settle: nextTick };
await nextTick(); window.approachTestReady = true;
