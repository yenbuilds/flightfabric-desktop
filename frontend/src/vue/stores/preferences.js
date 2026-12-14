import { ref } from 'vue';
import { defineStore } from 'pinia';

export const usePreferencesStore = defineStore('preferences', () => {
  const fuelUnit = ref('gal');

  let cycleFuelUnitHandler = null;

  function hydrate(nextState = {}) {
    if (typeof nextState.fuelUnit === 'string' && nextState.fuelUnit) {
      fuelUnit.value = nextState.fuelUnit;
    }
  }

  function registerRuntimeActions(actions = {}) {
    cycleFuelUnitHandler = typeof actions.cycleFuelUnit === 'function'
      ? actions.cycleFuelUnit
      : null;
  }

  function requestFuelUnitCycle() {
    if (typeof cycleFuelUnitHandler !== 'function') {
      return false;
    }
    cycleFuelUnitHandler();
    return true;
  }

  return {
    fuelUnit,
    hydrate,
    registerRuntimeActions,
    requestFuelUnitCycle,
  };
});
