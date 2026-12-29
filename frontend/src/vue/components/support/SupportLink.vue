<script setup>
import { SUPPORT_URL as href } from '../../../support/content.js';
</script>

<template>
  <a class="app-support-link" :href="href" target="_blank" rel="noopener noreferrer"
    aria-label="Support FlightFabric: buy me a coffee" title="Support FlightFabric: buy me a coffee">
    <span class="app-support-link-heart" aria-hidden="true">💗</span>
    <span class="app-support-link-copy"><strong>Support FlightFabric</strong><small>Buy me a coffee</small></span>
  </a>
</template>
