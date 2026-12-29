<script setup>
import { computed, provide } from 'vue';
import { useStudioAircraft } from '../composables/useStudioAircraft.js';
import { usePanelCatalogueStore } from '../stores/aircraft-controls.js';
import { PANEL_STUDIO, usePanelStudioStore } from '../stores/aircraft-panels.js';
import { useTabsStore } from '../stores/tabs.js';
import { openPhoneSettings } from '../settings-navigation.js';
import TabIcon from './TabIcon.vue';
import AircraftCustomPanels from './AircraftCustomPanels.vue';

const props = defineProps({ active: Boolean });
const tabs = useTabsStore();
const library = usePanelStudioStore();
provide(PANEL_STUDIO, { library, controls: usePanelCatalogueStore(), studio: true });

const { profiles, simulators, aircraft, family, selected, choices, choose, chooseSimulator } = useStudioAircraft({
  active: () => props.active, editor: library, load: library.chooseAircraft, preference: 'ff_panel_studio_profile',
  variantAvailable: p => p.hasVariantPanels === true,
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
        <select v-if="family?.variants.length" :value="library.profileKey" data-studio-variant aria-label="Panel library"
          :disabled="saving" @change="choose($event.target.value)">
          <option :value="family.qualifiedId">Family panels</option>
          <option v-for="p in family.variants" :key="p.qualifiedId" :value="p.qualifiedId">{{ p.name }}</option>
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

<style scoped>
.studio-page { color: rgb(var(--foreground)); min-width: 0; }
.studio-header, .studio-pickers, .simulator { display:flex; align-items:center; }
.studio-header { flex-wrap:wrap; justify-content:space-between; gap:.75rem; padding-bottom:.875rem; border-bottom:1px solid rgb(var(--border)); }
.studio-heading { display:flex; align-items:center; flex-wrap:wrap; gap:.875rem; min-width:0; }
.designing .studio-heading { flex:1 1 21rem; flex-wrap:nowrap; }
.studio-heading h2 { flex:none; }
#studio-navigation { display:contents; }
.studio-heading [data-panel-phone] { display:flex; align-items:center; gap:.375rem; padding:0 .5rem; color:rgb(var(--selection)); font-weight:600; }
.studio-heading [data-panel-phone]:hover { text-decoration:underline; }
.studio-heading svg { width:1rem; height:1rem; }
.studio-header.designing { gap:.625rem; padding-bottom:0; border-bottom:0; }
.studio-header h2 { font-size:1.375rem; font-weight:700; }
.studio-message { color:rgb(var(--muted-foreground)); font-size:.875rem; margin-top:.25rem; }
.studio-pickers { flex-wrap:wrap; gap:.75rem; max-width:100%; }
.simulator, select { border:1px solid rgb(var(--border)); border-radius:.5rem; background:rgb(var(--panel)); }
button, select { min-height:44px; padding:0 .875rem; color:inherit; font-size:.875rem; }
.simulator button { font-weight:600; border-radius:.45rem; color:rgb(var(--muted-foreground)); }
.simulator button[aria-pressed=true] { background:rgb(var(--selection) / .14); color:rgb(var(--selection)); }
select { width:clamp(18rem,25vw,26rem); min-width:0; max-width:100%; }
button:disabled, select:disabled { opacity:.6; }
@media (max-width:720px) {
  .studio-pickers, .simulator, select { width:100%; }
  .simulator button { flex:auto; }
  select { font-size:1rem; }
}
</style>
