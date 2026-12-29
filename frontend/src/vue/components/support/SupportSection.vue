<script setup>
import { useSupportStore } from '../../stores/shell/support.js';

const support = useSupportStore();
</script>

<template>
  <div id="about-support-preferences" class="space-y-2 px-4 py-4">
    <div v-if="support.supported" id="about-support-supporter" class="flex flex-wrap items-center justify-between gap-2 text-xs">
      <span class="text-gray-200">
        <span class="text-primary" aria-hidden="true">&#9829;</span>
        You're a supporter. Thank you.
      </span>
      <button
        id="about-support-undo"
        type="button"
        class="ff-button-ghost px-2 py-1 text-[11px]"
        @click="support.setSupported(false)"
      >
        Undo
      </button>
    </div>
    <div v-else class="flex flex-wrap items-center justify-between gap-2 text-xs">
      <span class="text-gray-400">Already bought a coffee?</span>
      <button
        id="about-support-mark"
        type="button"
        class="ff-button-secondary px-3 py-1 text-[11px]"
        @click="support.setSupported(true)"
      >
        I've supported
      </button>
    </div>

    <div class="flex items-start gap-3">
      <input
        id="about-support-prompts"
        type="checkbox"
        class="mt-0.5 h-4 w-4 rounded border-surface-300 bg-surface-100 text-cyan-400 focus:ring-cyan-500/30"
        :checked="support.promptsEnabled"
        :disabled="support.supported"
        aria-describedby="about-support-prompts-help"
        @change="support.setMuted(!$event.target.checked)"
      />
      <div class="min-w-0 flex-1">
        <label for="about-support-prompts" class="block cursor-pointer text-xs font-medium text-gray-200">Occasionally ask me to support</label>
        <p id="about-support-prompts-help" class="mt-0.5 text-[11px] leading-relaxed text-gray-500">
          At most five times ever, after a landing at 10, 50, 100, 250 and 500 recorded flights; never in your first week, never within 30 days of the last ask, and the card fades by itself. Off automatically once you've supported.
        </p>
      </div>
    </div>
  </div>
</template>
