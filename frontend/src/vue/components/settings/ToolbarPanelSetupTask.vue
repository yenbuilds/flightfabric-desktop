<script setup>
import { computed, nextTick } from 'vue';
import { useToolbarPanelStore } from '../../stores/settings/toolbar-panel.js';
import { useTabsStore } from '../../stores/shell/tabs.js';
import { focusToolbarPanelSettings } from '../../settings-navigation.js';

const toolbarPanel = useToolbarPanelStore();
const tabs = useTabsStore();
const setupLabel = computed(() => {
  const task = toolbarPanel.setupTask;
  return task ? `MSFS 2024. ${task.title}. ${task.action}.` : '';
});

async function openSetup() {
  if (!tabs.requestTabChange('settings')) return;
  await focusToolbarPanelSettings(tabs);
}

async function dismiss(event) {
  const nextTarget = event.currentTarget.closest('nav, [role="dialog"]')?.querySelector('[data-tab="settings"]');
  toolbarPanel.dismissSetup();
  await nextTick();
  nextTarget?.focus({ preventScroll: true });
}
</script>

<template>
  <section v-if="toolbarPanel.setupTask" class="toolbar-setup-task" :class="{ 'toolbar-maintenance': toolbarPanel.setupTask.kind !== 'not_installed' }" aria-label="Things to do">
    <button type="button" class="toolbar-setup-open" :aria-label="setupLabel" :title="setupLabel" @click="openSetup">
      <svg v-if="toolbarPanel.setupTask.kind !== 'not_installed'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3 1.5 21h21Z M12 9v5m0 3.5v.1"/></svg>
      <svg v-else viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M3 9h18m-9 3v5m-2-2 2 2 2-2"/></svg>
      <span class="toolbar-setup-copy"><strong>{{ toolbarPanel.setupTask.title }}</strong><span>{{ toolbarPanel.setupTask.detail }}</span><b>{{ toolbarPanel.setupTask.action }} <span aria-hidden="true">→</span></b></span>
    </button>
    <div v-if="toolbarPanel.setupTask.kind === 'not_installed'" class="toolbar-setup-copy toolbar-setup-meta">
      <span>Optional</span>
      <button type="button" title="Hide this suggestion. Toolbar setup stays in Settings and Go to." @click="dismiss">Not now</button>
    </div>
  </section>
</template>
