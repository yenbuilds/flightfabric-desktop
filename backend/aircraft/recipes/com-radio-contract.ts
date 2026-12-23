// Define COM1 and COM2 tuning limits and SimConnect events. Only integrations
// that opt in through YAML receive the standard MSFS radio banks.
import type { AircraftIntegrationAction, AircraftIntegrationDefinition, AircraftIntegrationField } from '../integration-engine/integration-types.js';

export const COM_RADIO_INPUT = Object.freeze({ type: 'number', min: 118, max: 136.99, step: 0.005 } as const);
export const COM_RADIO_PROPERTIES = ['installed', 'status', 'spacingMode', 'activeMhz', 'standbyMhz'] as const;

export function comRadioOperations(index: 1 | 2, operation: string) {
  return [
    ...(operation !== 'swap' ? [{ type: 'event' as const,
      name: index === 1 ? 'COM_STBY_RADIO_SET_HZ' : 'COM2_STBY_RADIO_SET_HZ',
      inputValue: { source: 'input' as const, scale: 1000000, round: 'nearest' as const } }] : []),
    ...(operation !== 'setStandby' ? [{ type: 'event' as const, name: `COM${index}_RADIO_SWAP`, value: 0 }] : []),
  ];
}

// Only the trusted registry can expand this fixed contract. No event names,
// decoder settings or write parameters come from a profile or a panel.
export function withMsfsComBanks(definition: AircraftIntegrationDefinition): AircraftIntegrationDefinition {
  const fields: Record<string, AircraftIntegrationField> = { ...definition.fields };
  const actions: Record<string, AircraftIntegrationAction> = { ...definition.actions };
  for (const index of [1, 2] as const) {
    const bank = `radios.com${index}`;
    for (const [property, name, unit] of [
      ['installed', 'COM AVAILABLE', 'Bool'], ['status', 'COM STATUS', 'Number'],
      ['spacingMode', 'COM SPACING MODE', 'Number'], ['activeMhz', 'COM ACTIVE FREQUENCY', 'MHz'],
      ['standbyMhz', 'COM STANDBY FREQUENCY', 'MHz'],
    ] as const) {
      const id = `${bank}.${property}`;
      if (fields[id]) throw new TypeError(`Duplicate MSFS radio field ${id}`);
      fields[id] = { id, sources: [{
        route: { type: 'simvar', name: `${name}:${index}`, unit },
        decode: unit === 'Bool' ? { type: 'boolean', trueValues: [true, 1], falseValues: [false, 0] }
          : { type: 'number', precision: unit === 'MHz' ? 3 : 0 },
      }] };
    }
    for (const operation of ['setStandby', 'swap'] as const) {
      const id = `${bank}.${operation}`;
      if (actions[id]) throw new TypeError(`Duplicate MSFS radio action ${id}`);
      const tune = operation === 'setStandby';
      actions[id] = {
        id, verification: 'untested', guard: { groupId: `msfs.${bank}`, cooldownMs: 750, retry: 'never' },
        ...(tune ? { input: COM_RADIO_INPUT } : {}),
        routes: [{
          id: `msfs.${id}.simconnectSequence`, transport: 'simconnect-sequence', comRadio: { index, operation },
          operations: comRadioOperations(index, operation),
          readback: tune ? { fieldId: `${bank}.standbyMhz`, expectedInput: true, timeoutMs: 2500 }
            : { fieldId: `${bank}.activeMhz`, confirmation: 'changed', timeoutMs: 2500 },
        }],
      };
    }
  }
  return { ...definition, fields, actions };
}
