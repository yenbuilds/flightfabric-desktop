<script setup>
import { nextTick, onMounted, ref, watch } from 'vue';
import { containDialogFocus } from '../../../ui/dialog-focus.js';
import { useBodyClass } from '../../composables/useBodyClass.js';
import { useDocumentEvent } from '../../composables/useDocumentEvent.js';
import { useTabsStore } from '../../stores/shell/tabs.js';
import { useTimelineStore } from '../../stores/logbook/timeline.js';
import HelpTooltip from '../shared/HelpTooltip.vue';

const tabs = useTabsStore();
const timeline = useTimelineStore();
const mounted = ref(false);
const detailsDialog = ref(null);
const detailsClose = ref(null);
let detailsReturnFocus = null;

onMounted(() => {
  mounted.value = true;
});

useBodyClass(() => timeline.flightDetailsModalOpen, 'ff-dialog-open');
useDocumentEvent('keydown', (event) => {
  // The scoring comparison opens above this dialog and handles its own keys.
  if (!timeline.flightDetailsModalOpen || timeline.analysisRescoreModalOpen || event.defaultPrevented) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    timeline.closeFlightDetailsModal();
    return;
  }
  containDialogFocus(event, detailsDialog.value);
});

// The dialog is teleported to <body>, outside the Logbook tab, so it closes
// when that tab is hidden or saved history becomes unavailable.
watch(
  () => tabs.activeTabId === 'timeline' && timeline.listStatus !== 'restricted',
  (available) => {
    if (!available) timeline.closeFlightDetailsModal();
  },
);

watch(
  () => timeline.flightDetailsModalOpen,
  async (isOpen) => {
    if (typeof document === 'undefined') return;
    if (isOpen) {
      detailsReturnFocus = document.activeElement;
      await nextTick();
      if (timeline.flightDetailsModalOpen) detailsClose.value?.focus?.();
      return;
    }
    const target = detailsReturnFocus;
    detailsReturnFocus = null;
    await nextTick();
    if (target?.isConnected) target.focus?.();
  },
);
</script>

<template>
  <div
    v-if="!timeline.timelineLoading && (timeline.summaryVisible || timeline.loadedTimelineFilePath || timeline.loadedTimelineFlightId)"
    class="timeline-summary-container min-w-0 border-b border-surface-200 bg-surface-50"
  >
    <div class="timeline-summary-layout min-w-0">
      <div v-if="timeline.summaryVisible" class="min-w-0 px-3 py-3 sm:px-4">
        <dl class="timeline-summary-stats grid min-w-0 gap-2" :class="{ 'has-fuel-burn': timeline.fuelBurnText && timeline.fuelBurnText !== '--' }">
          <div class="min-w-0 rounded-md border border-surface-200/70 bg-surface-100/50 px-2.5 py-2">
            <dt class="text-[11px] uppercase tracking-wider text-gray-500">Events</dt>
            <dd class="mt-0.5 break-words text-sm font-semibold leading-5 text-gray-200">{{ timeline.eventCountText }}</dd>
          </div>
          <div class="min-w-0 rounded-md border border-surface-200/70 bg-surface-100/50 px-2.5 py-2">
            <dt class="text-[11px] uppercase tracking-wider text-gray-500">Duration</dt>
            <dd class="mt-0.5 break-words text-sm font-semibold leading-5 text-gray-200">{{ timeline.durationText }}</dd>
          </div>
          <div class="min-w-0 rounded-md border border-surface-200/70 bg-surface-100/50 px-2.5 py-2">
            <dt class="text-[11px] uppercase tracking-wider text-gray-500">Distance</dt>
            <dd class="mt-0.5 break-words text-sm font-semibold leading-5 text-gray-200">{{ timeline.distanceText }}</dd>
          </div>
          <div
            v-if="timeline.fuelBurnText && timeline.fuelBurnText !== '--'"
            class="min-w-0 rounded-md border border-surface-200/70 bg-surface-100/50 px-2.5 py-2"
          >
            <dt class="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-gray-500">
              <span class="min-w-0">Est. fuel burn</span>
              <span class="timeline-summary-help">
                <HelpTooltip label="Estimated fuel burn help" placement="top">Based on the simulator's fuel readings. May not be accurate, for example on third-party aircraft.</HelpTooltip>
              </span>
            </dt>
            <dd class="mt-0.5 break-words text-sm font-semibold leading-5 text-gray-400">{{ timeline.fuelBurnText }}</dd>
          </div>
          <div class="timeline-summary-alerts">
            <dt class="text-[11px] uppercase tracking-wider text-gray-500">Alerts</dt>
            <dd class="text-xs font-semibold leading-5">
              <span :class="timeline.cautionCountText === '0' ? 'text-gray-400' : 'text-amber-400'">Cautions: {{ timeline.cautionCountText }}</span>
              <span :class="timeline.violationCountText === '0' ? 'text-gray-400' : 'text-red-400'">Violations: {{ timeline.violationCountText }}</span>
            </dd>
          </div>
        </dl>
      </div>

      <div
        v-if="timeline.loadedTimelineFilePath || timeline.loadedTimelineFlightId"
        class="timeline-flight-details"
      >
        <button id="timeline-open-flight-details-btn" type="button"
          class="ff-button-secondary text-xs"
          aria-haspopup="dialog"
          @click="timeline.openFlightDetailsModal()">Flight details</button>
        <span
          v-if="timeline.analysisRescore.applied"
          id="timeline-analysis-rescore-applied-badge"
          class="text-xs text-accent"
          aria-label="Current scoring is saved"
          title="Current scoring is saved"
        >Scoring saved</span>
      </div>
    </div>
  </div>

  <Teleport to="body" :disabled="!mounted">
    <div
      v-if="timeline.flightDetailsModalOpen"
      ref="detailsDialog"
      tabindex="-1"
      id="timeline-flight-details-modal"
      class="timeline-analysis-modal-backdrop timeline-flight-details-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="timeline-flight-details-title"
      @click.self="timeline.closeFlightDetailsModal()"
    >
      <section class="timeline-analysis-modal-shell">
        <header class="timeline-analysis-modal-header">
          <div class="min-w-0">
            <h2 id="timeline-flight-details-title" class="timeline-analysis-modal-title">Flight details</h2>
            <div class="mt-0.5 truncate text-[11px] text-gray-500">{{ timeline.loadedTimelineFlightLabel }}</div>
          </div>
          <button
            ref="detailsClose"
            id="timeline-flight-details-close"
            type="button"
            class="timeline-analysis-modal-close"
            aria-label="Close flight details"
            @click="timeline.closeFlightDetailsModal()"
          >
            Close
          </button>
        </header>
        <div class="timeline-flight-details-content">
          <slot name="details" />
          <button id="timeline-open-analysis-rescore-btn" type="button"
            class="ff-button-secondary text-xs"
            aria-haspopup="dialog" :aria-expanded="timeline.analysisRescoreModalOpen ? 'true' : 'false'"
            @click="timeline.openAnalysisRescoreModal()">Compare scoring rules…</button>
        </div>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.timeline-summary-container {
  container-type: inline-size;
}

.timeline-summary-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: stretch;
}

.timeline-summary-stats {
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 0.6rem 1rem;
}

/* The help button is taller than the label line; negative margins keep the
   tile the same height as its neighbours. */
.timeline-summary-help {
  display: inline-flex;
  flex: none;
  margin-block: -0.25rem;
}

.timeline-summary-help :deep(.settings-help-trigger) {
  position: relative;
}

/* Larger pointer and touch area than the 18px circle, without moving layout. */
.timeline-summary-help :deep(.settings-help-trigger)::after {
  content: '';
  position: absolute;
  inset: -0.55rem;
}

.timeline-summary-alerts {
  grid-column: 1 / -1;
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0.25rem 0.75rem;
}

.timeline-summary-alerts dd {
  display: flex;
  flex-wrap: wrap;
  gap: 0.15rem 1rem;
}

.timeline-summary-alerts dd span {
  min-width: 0;
  max-width: 100%;
  overflow-wrap: anywhere;
}

@container (min-width: 48rem) {
  .timeline-summary-stats {
    grid-template-columns: repeat(3, minmax(0, 1fr)) minmax(11rem, 1.8fr);
  }

  .timeline-summary-stats.has-fuel-burn {
    grid-template-columns: repeat(4, minmax(0, 1fr)) minmax(11rem, 1.8fr);
  }

  .timeline-summary-alerts {
    grid-column: auto;
    display: block;
  }

  .timeline-summary-alerts dd {
    margin-top: 0.125rem;
    gap: 0.15rem 0.65rem;
  }
}

.timeline-flight-details { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem .75rem; min-width: 0; padding: .5rem 1rem; border: 0 solid rgb(var(--border) / .6); border-left-width: 1px; }
.timeline-flight-details > span { white-space: nowrap; }

/* A small dialog at every size: it sits above the compact review and below
   the scoring comparison it can open, and never takes the whole phone screen. */
.timeline-flight-details-modal { z-index: 235; padding: 1rem; }
.timeline-flight-details-modal .timeline-analysis-modal-shell { width: min(30rem, 100%); height: auto; max-height: min(90dvh, 100%); border: 1px solid rgb(var(--border) / .78); border-radius: 8px; }
.timeline-flight-details-content { display: grid; justify-items: start; gap: 1rem; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 1rem; }

@container (max-width: 40rem) {
  .timeline-summary-layout {
    grid-template-columns: minmax(0, 1fr);
  }

  .timeline-flight-details {
    border-top-width: 1px;
    border-left-width: 0;
  }
}

@container (max-width: 24rem) {
  .timeline-summary-stats {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
