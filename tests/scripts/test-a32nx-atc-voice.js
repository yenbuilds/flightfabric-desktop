const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveBackendRuntimeFile } = require('./backend-runtime-paths');
const { buildAircraftControlCapabilities } = require(resolveBackendRuntimeFile('aircraft/control/aircraft-control-service.js'));
const loader = require(resolveBackendRuntimeFile('aircraft/profiles/aircraft-profile-loader.js'));

test('squawk text and spoken confirmations retain leading zeroes', async () => {
  const { describeAircraftCommandRequest } = await import('../../frontend/src/aircraft/controls/control-ui.js');
  const { formatAviationReadback } = await import('../../frontend/src/voice/language/local-readback.js');
  const request = { commandId: 'surveillance.squawk.set', input: { value: 42 } };
  assert.equal(describeAircraftCommandRequest(request, { label: 'Squawk' }), 'Squawk 0042');
  assert.equal(formatAviationReadback(request), 'Squawk zero zero four two set.');
});

test('real A32NX catalogue parses squawk, IDENT, sided ND/LS and numeric minimums exactly', async () => {
  const { interpretAircraftVoiceCommand: interpret } = await import('../../frontend/src/voice/command-interpreter.js');
  const profile = loader.setActiveProfile('bundled/msfs/fbw-a32nx');
  assert.ok(profile, 'Missing FlyByWire A32NX profile');
  const catalogue = buildAircraftControlCapabilities(profile, {
    capabilities: { actionTypes: ['aircraft-integration', 'key-event'], integrationTransports: ['lvar', 'simconnect-sequence', 'simbridge-mcdu'] },
  }).aircraftCommands;
  for (const [text, commandId, input] of [
    ['squawk zero zero four two', 'surveillance.squawk.set', { value: 42 }],
    ['set squawk 0000', 'surveillance.squawk.set', { value: 0 }],
    ['squawk seven seven seven seven', 'surveillance.squawk.set', { value: 7777 }],
    ['ident', 'surveillance.ident.activate', {}], ['squawk ident', 'surveillance.ident.activate', {}],
    ['captain range ten', 'navigation.captain.range', { value: '10' }],
    ['first officer range one hundred sixty', 'navigation.firstOfficer.range', { value: '160' }],
    ['captain range three two zero', 'navigation.captain.range', { value: '320' }],
    ['captain ls on', 'navigation.captain.ls', { value: true }],
    ['first officer l s off', 'navigation.firstOfficer.ls', { value: false }],
    ['baro minimums four two zero feet', 'approach.minimums.baro', { value: 420 }],
    ['set radio minimums 200 feet', 'approach.minimums.radio', { value: 200 }],
  ]) {
    const result = interpret(text, catalogue);
    assert.equal(result.ok, true, `${text}: ${JSON.stringify(result)}`); assert.equal(result.commandId, commandId); assert.deepEqual(result.input, input);
  }
  for (const text of ['squawk 42', 'squawk four two', 'squawk one two eight nine', 'squawk 1289', 'squawk 12345',
    'squawk one thousand two hundred', 'squawk 12.34', 'do not squawk 1234', 'squawk 1234 and ident',
    'captain range fifteen', 'captain ls maybe', 'radio minimums 5001', 'baro minimums 40000', 'minimums 420']) {
    assert.equal(interpret(text, catalogue).ok, false, text);
  }
});
