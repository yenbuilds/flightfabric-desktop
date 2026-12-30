<script setup>
import { computed, provide } from 'vue';
import { useStudioAircraft } from '../../composables/useStudioAircraft.js';
import { usePanelCatalogueStore } from '../../stores/aircraft/aircraft-controls.js';
import { PANEL_STUDIO, usePanelStudioStore } from '../../stores/aircraft/aircraft-panels.js';
import { useTabsStore } from '../../stores/shell/tabs.js';
import { openPhoneSettings } from '../../settings-navigation.js';
import TabIcon from '../shell/TabIcon.vue';
import AircraftCustomPanels from './AircraftCustomPanels.vue';

const props = defineProps({ active: Boolean });
const tabs = useTabsStore();
const library = usePanelStudioStore();
provide(PANEL_STUDIO, { library, controls: usePanelCatalogueStore(), studio: true });

const { profiles, simulators, aircraft, family, selected, choices, choose, chooseSimulator } = useStudioAircraft({
  active: () => props.active, editor: library, preference: 'ff_panel_studio_profile',
  includeVariant: p => p.hasVariantPanels === true,
  load: p => library.chooseAircraft(p.qualifiedId, p.hasVariantPanels ? p.qualifiedId : p.studioProfileKey),
});
const saving = computed(() => library.busy && library.revision !== null);
</script>

<template>
  <section class="studio-page" aria-labelledby="studio-heading">
    <div class="studio-header" :class="{ designing: library.editing }">
      <div class="studio-heading">
        <h2 id="studio-heading">Panel Studio</h2>
        <div id="studio-navigation"></div>
        <button v-if="library.canEdit && !library.editing" type="button" data-panel-phone @click="openPhoneSettings(tabs)">
          <TabIcon kind="phone" /> Use on phone
        </button>
      </div>
      <div v-if="library.canEdit && aircraft.length" class="studio-pickers">
        <div class="simulator" role="group" aria-label="Panel simulator">
          <button v-for="(name, id) in simulators" :key="id" type="button"
            :disabled="saving || !aircraft.some(p => p.simulator === id)" :data-studio-simulator="id"
            :aria-pressed="selected?.simulator === id" @click="chooseSimulator(id)">{{ name }}</button>
        </div>
        <select :value="family?.qualifiedId" data-studio-aircraft aria-label="Panel aircraft"
          :disabled="saving" @change="choose($event.target.value)">
          <option v-for="p in choices" :key="p.qualifiedId" :value="p.qualifiedId">{{ p.name }}</option>
        </select>
        <select v-if="family?.variants.length" :value="library.profileKey" data-studio-variant aria-label="Panel model and library"
          :disabled="saving" @change="choose($event.target.value)">
          <option :value="family.qualifiedId">Family panels</option>
          <option v-for="p in family.variants" :key="p.qualifiedId" :value="p.qualifiedId">
            {{ p.name }} · {{ p.hasVariantPanels ? 'Own panels' : 'Family panels' }}
          </option>
        </select>
      </div>
    </div>
    <p v-if="!library.canEdit" class="studio-message" role="status">Panel Studio needs a connection to the FlightFabric desktop app.</p>
    <div v-else-if="!aircraft.length" class="studio-message" role="status">
      Waiting for installed aircraft…
      <button type="button" class="ff-button-secondary" @click="profiles.requestProfiles()">Reload aircraft</button>
    </div>
    <AircraftCustomPanels v-if="library.profileKey" v-show="library.canEdit && selected"
      :active="active && !!selected && library.canEdit" :aircraft-name="selected?.name" />
  </section>
</template>

<style src="../../../styles/studio-workspace.css"></style>
<style scoped>
#studio-navigation { display:contents; }
[data-panel-phone] { display:flex; align-items:center; gap:.375rem; padding:0 .5rem; min-height:44px; color:rgb(var(--selection)); font-size:.875rem; font-weight:600; }
[data-panel-phone]:hover { text-decoration:underline; }
[data-panel-phone] svg { width:1rem; height:1rem; }
</style>
