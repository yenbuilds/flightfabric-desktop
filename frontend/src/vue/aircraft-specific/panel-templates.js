// Default for an empty studio with no current aircraft or saved preference.
export const defaultStudioProfileKey = 'bundled/msfs/pmdg-737';

// Presentation only. The active catalogue supplies each action and its input
// contract. Field IDs refer to decoded observations from the aircraft profile.
// Each row gives the command suffix, face legend, optional extra readback,
// then tablet and phone rectangles [column, row, width, height]. A final
// tap/hold selects a direct switch backed by that field on any saved grid.
const boeingWindows = [
  ['course.captain', 'Course L', null, [0, 0, 1, 2], [0, 4, 2, 1]],
  ['speed.set', 'IAS', null, [1, 0, 1, 2], [0, 0, 2, 2]],
  ['heading.set', 'Heading', null, [2, 0, 1, 2], [2, 0, 2, 2]],
  ['altitude.set', 'Altitude', null, [3, 0, 1, 2], [0, 2, 2, 2]],
  ['verticalSpeed.set', 'Vert speed', null, [4, 0, 1, 2], [2, 2, 2, 2]],
  ['course.firstOfficer', 'Course R', null, [5, 0, 1, 2], [2, 4, 2, 1]],
].map(([key, legend, field, tablet, phone]) => instrument(['flightGuidance.' + key, legend, field, tablet, phone]));

const mcp737 = [...boeingWindows, ...[
  ['flightDirectorCaptain.set', 'F/D L', 'afds.flightDirectorCaptain', [0, 2, 1, 2], [0, 5, 1, 1], 'tap'],
  ['n1.engage', 'N1', 'afds.n1', [1, 2, 1, 1], [0, 6, 1, 1]],
  ['headingSelect.engage', 'HDG SEL', 'afds.headingSelect', [2, 2, 1, 1], [0, 7, 1, 1]],
  ['altitudeHold.engage', 'ALT HLD', 'afds.altitudeHold', [3, 2, 1, 1], [0, 8, 1, 1]],
  ['autopilot1.engage', 'CMD A', 'afds.cmdA', [4, 2, 1, 1], [2, 8, 1, 1]],
  ['flightDirectorFirstOfficer.set', 'F/D R', 'afds.flightDirectorFirstOfficer', [5, 2, 1, 2], [3, 5, 1, 1], 'tap'],

  ['speed.engage', 'SPEED', 'afds.speed', [1, 3, 1, 1], [1, 6, 1, 1]],
  ['lnav.engage', 'LNAV', 'afds.lnav', [2, 3, 1, 1], [1, 7, 1, 1]],
  ['verticalSpeed.engage', 'V/S', 'afds.verticalSpeed', [3, 3, 1, 1], [1, 8, 1, 1]],
  ['autopilot2.engage', 'CMD B', 'afds.cmdB', [4, 3, 1, 1], [3, 8, 1, 1]],

  ['autothrottleArm.set', 'A/T ARM', 'afds.autothrottleArm', [0, 4, 1, 1], [1, 5, 1, 1], 'hold'],
  ['mach.set', 'Mach', null, [1, 4, 1, 1], [2, 5, 1, 1]],
  ['flightLevelChange.engage', 'LVL CHG', 'afds.levelChange', [2, 4, 1, 1], [2, 6, 1, 1]],
  ['vnav.engage', 'VNAV', 'afds.vnav', [3, 4, 1, 1], [3, 6, 1, 1]],
  ['localizer.engage', 'VOR/LOC', 'afds.vorLoc', [4, 4, 1, 1], [2, 7, 1, 1]],
  ['approach.engage', 'APP', 'afds.approach', [5, 4, 1, 1], [3, 7, 1, 1]],
].map(([key, legend, field, tablet, phone, toggle]) => ({
  id: 'flightGuidance.' + key, legend, field, tablet, phone, toggle,
}))];

function instrument([id, legend, field, tablet, phone, options]) {
  return { id, legend, field, tablet, phone, ...options };
}

const xplane737 = [
  ['flightDirectorCaptain.set', 'F/D L', 'fdCaptain', [0,2,1,2], [0,5,1,1], 'tap'],
  ['flightDirectorFirstOfficer.set', 'F/D R', 'fdFirstOfficer', [5,2,1,2], [3,5,1,1], 'tap'],
  ['headingSelect.engage', 'HDG SEL', 'mode.headingSelect', [2,2,1,1], [0,7,1,1]],
  ['altitudeHold.engage', 'ALT HLD', 'mode.altitudeHold', [3,2,1,1], [0,8,1,1]],
  ['lnav.engage', 'LNAV', 'mode.lnav', [2,3,1,1], [1,7,1,1]],
  ['verticalSpeed.engage', 'V/S', 'mode.verticalSpeed', [3,3,1,1], [1,8,1,1]],
  ['flightLevelChange.engage', 'LVL CHG', 'mode.flightLevelChange', [2,4,1,1], [2,6,1,1]],
  ['vnav.engage', 'VNAV', 'mode.vnav', [3,4,1,1], [3,6,1,1]],
  ['localizer.engage', 'VOR/LOC', 'mode.localizer', [4,4,1,1], [2,7,1,1]],
  ['approach.engage', 'APP', 'mode.approach', [5,4,1,1], [3,7,1,1]],
];

function xplaneMcp(rows) {
  return [...boeingWindows, ...[...xplane737, ...rows].map(([key, legend, field, tablet, phone, toggle]) => ({
    id: 'flightGuidance.' + key, legend, field: field && 'flightGuidance.' + field, tablet, phone, toggle,
  }))];
}

// The stock aircraft releases both channels together. Keep one guarded
// disconnect, without implying that either channel can be released alone.
const stock737 = xplaneMcp([
  ['autothrottleArm.set', 'A/T ARM', 'autothrottleArmed', [0,4,2,1], [1,5,2,1], 'hold'],
  ['speed.engage', 'SPEED', 'mode.speed', [1,2,1,2], [0,6,2,1]],
  ['autopilot.disconnect', 'AP DISC', null, [4,2,1,2], [2,8,2,1], 'hold'],
]);

const zibo737 = xplaneMcp([
  ['autothrottleArm.set', 'A/T ARM', 'autothrottleArmed', [0,4,1,1], [1,5,1,1], 'hold'],
  ['speed.engage', 'SPEED', 'mode.speed', [1,3,1,1], [1,6,1,1]],
  ['n1.engage', 'N1', 'mode.n1', [1,2,1,1], [0,6,1,1]],
  ['autopilot1.set', 'CMD A', 'cmdA', [4,2,1,1], [2,8,1,1], 'button'],
  ['autopilot2.set', 'CMD B', 'cmdB', [4,3,1,1], [3,8,1,1], 'button'],
  ['autopilot.disconnect', 'AP DISC', null, [1,4,1,1], [2,5,1,1], 'hold'],
]);

// Shared geometry for similar cockpits. Numeric sources, display modes and
// command increments are part of each aircraft's live catalogue.
const airbusWindows = [
  ['flightGuidance.speed.set', 'Speed', null, [1,0,1,2], [0,0,2,2]],
  ['flightGuidance.heading.set', 'Heading', null, [2,0,1,2], [2,0,2,2]],
  ['flightGuidance.altitude.set', 'Altitude', null, [3,0,1,2], [0,2,2,2]],
  ['flightGuidance.verticalSpeed.set', 'V/S', null, [4,0,1,2], [2,2,2,2]],
];

const pilotControls = [
  ['flightGuidance.flightDirectorCaptain.set', 'FD 1', 'flightGuidance.fd1', [0,0,1,1], [0,4,1,1], { toggle: 'button' }],
  ['flightGuidance.autopilot1.set', 'AP 1', 'flightGuidance.ap1', [2,2,1,1], [1,4,1,1], { toggle: 'button' }],
  ['flightGuidance.autopilot2.set', 'AP 2', 'flightGuidance.ap2', [3,2,1,1], [2,4,1,1], { toggle: 'button' }],
  ['flightGuidance.flightDirectorFirstOfficer.set', 'FD 2', 'flightGuidance.fd2', [5,0,1,1], [3,4,1,1], { toggle: 'button' }],
  ['flightGuidance.headingReference.set', 'HDG / TRK', 'fcu.trackMode', [0,2,2,1], [0,5,2,1],
    { states: { false: 'hdg', true: 'trk' }, labels: { hdg: 'HDG V/S', trk: 'TRK FPA' } }],
];

const efis = [
  ['baro.captain.std', 'STD 1', 'baro.captain.std', [2,3,1,1], [1,6,1,1]],
  ['baro.firstOfficer.std', 'STD 2', 'baro.firstOfficer.std', [3,3,1,1], [2,6,1,1]],
  ['baro.captain.qnhHpa', 'QNH 1', null, [0,3,2,1], [0,7,2,1]],
  ['baro.firstOfficer.qnhHpa', 'QNH 2', null, [4,3,2,1], [2,7,2,1]],
  ['navigation.captain.mode', 'ND mode 1', 'navigation.captain.mode', [0,4,3,1], [0,8,2,1], { labels: { ils: 'LS' } }],
  ['navigation.firstOfficer.mode', 'ND mode 2', 'navigation.firstOfficer.mode', [3,4,3,1], [2,8,2,1], { labels: { ils: 'LS' } }],
  ['navigation.captain.range', 'Range 1', 'navigation.captain.range', [0,5,3,1], [0,9,2,1], { suffix: ' NM' }],
  ['navigation.firstOfficer.range', 'Range 2', 'navigation.firstOfficer.range', [3,5,3,1], [2,9,2,1], { suffix: ' NM' }],
];

const fcu320 = [
  ...airbusWindows, ...pilotControls,
  ['flightGuidance.autothrust.toggle', 'A/THR', null, [4,2,1,1], [2,5,1,1]],
  ['flightGuidance.autopilot.disconnect', 'AP DISC', null, [5,2,1,1], [3,5,1,1], { toggle: 'hold' }],
  ['navigation.captain.ls', 'LS 1', 'navigation.captain.ls', [0,1,1,1], [0,6,1,1], { toggle: 'button' }],
  ['navigation.firstOfficer.ls', 'LS 2', 'navigation.firstOfficer.ls', [5,1,1,1], [3,6,1,1], { toggle: 'button' }],
  ...efis,
].map(instrument);

const fcu330 = [
  ...airbusWindows, ...pilotControls,
  ['flightGuidance.autopilot.disconnect', 'AP DISC', null, [4,2,2,1], [2,5,2,1], { toggle: 'hold' }],
  ['flightGuidance.localizer.set', 'LOC', 'flightGuidance.localizer', [0,1,1,1], [0,6,1,1], { toggle: 'button' }],
  ['flightGuidance.approach.set', 'APPR', 'flightGuidance.approach', [5,1,1,1], [3,6,1,1], { toggle: 'button' }],
  ...efis,
].map(instrument);

const a320Controls = [
  ...airbusWindows,
  ['flightGuidance.mach.set', 'Mach', null, [0,1,1,1], [0,4,2,1]],
  ['flightGuidance.flightPathAngle.set', 'FPA', null, [5,1,1,1], [2,4,2,1]],
  ['flightGuidance.localizer.set', 'LOC', 'flightGuidance.localizer', [0,2,1,1], [1,6,1,1], { toggle: 'button' }],
  ['flightGuidance.autopilot1.set', 'AP 1', 'flightGuidance.ap1', [1,2,1,1], [0,5,1,1], { toggle: 'button' }],
  ['flightGuidance.autopilot2.set', 'AP 2', 'flightGuidance.ap2', [2,2,1,1], [1,5,1,1], { toggle: 'button' }],
  ['flightGuidance.autothrust.set', 'A/THR', 'flightGuidance.autothrust', [3,2,1,1], [2,5,1,1], { toggle: 'button' }],
  ['flightGuidance.expedite.set', 'EXPED', 'flightGuidance.expedite', [4,2,1,1], [3,5,1,1], { toggle: 'button' }],
  ['flightGuidance.approach.set', 'APPR', 'flightGuidance.approach', [5,2,1,1], [2,6,1,1], { toggle: 'button' }],
];
const fenixFcu = [
  ...a320Controls,
  ['navigation.captain.ls', 'LS 1', 'navigation.captain.ls', [0,0,1,1], [0,6,1,1], { toggle: 'button' }],
  ['navigation.firstOfficer.ls', 'LS 2', 'navigation.firstOfficer.ls', [5,0,1,1], [3,6,1,1], { toggle: 'button' }],
  ['navigation.captain.range', 'Range 1', 'navigation.captain.range', [0,3,3,1], [0,7,2,1], { suffix: ' NM' }],
  ['navigation.firstOfficer.range', 'Range 2', 'navigation.firstOfficer.range', [3,3,3,1], [2,7,2,1], { suffix: ' NM' }],
].map(instrument);

const fbwFcu = [
  ...a320Controls,
  ['navigation.captain.terrain', 'TERR 1', 'navigation.terrainCaptain', [0,0,1,1], [0,6,1,1], { toggle: 'button' }],
  ['navigation.firstOfficer.terrain', 'TERR 2', 'navigation.terrainFirstOfficer', [5,0,1,1], [3,6,1,1], { toggle: 'button' }],
  ['navigation.captain.range', 'Range 1', 'navigation.ndCaptainRange', [0,3,3,1], [0,7,2,1], { suffix: ' NM' }],
  ['navigation.firstOfficer.range', 'Range 2', 'navigation.ndFirstOfficerRange', [3,3,3,1], [2,7,2,1], { suffix: ' NM' }],
].map(instrument);

const fbw380Fcu = [
  ...airbusWindows,
  ['flightGuidance.mach.set', 'Mach', null, [0,0,1,1], [0,6,2,1]],
  ['flightGuidance.flightPathAngle.set', 'FPA', null, [5,0,1,1], [2,6,2,1]],
  ['flightGuidance.flightDirector.set', 'FD', null, [0,1,1,1], [0,4,1,1], { toggle: 'button' }],
  ['flightGuidance.metricAltitude.set', 'METER', 'flightGuidance.metricAltitude', [5,1,1,1], [3,5,1,1], { toggle: 'button' }],
  ['flightGuidance.localizer.set', 'LOC', 'flightGuidance.localizer', [0,2,1,1], [0,5,1,1], { toggle: 'button' }],
  ['flightGuidance.autopilot1.set', 'AP 1', 'flightGuidance.ap1', [1,2,1,1], [1,4,1,1], { toggle: 'button' }],
  ['flightGuidance.autopilot2.set', 'AP 2', 'flightGuidance.ap2', [2,2,1,1], [2,4,1,1], { toggle: 'button' }],
  ['flightGuidance.autothrust.set', 'A/THR', 'flightGuidance.autothrust', [3,2,1,1], [3,4,1,1], { toggle: 'button' }],
  ['flightGuidance.approach.set', 'APPR', 'flightGuidance.approach', [4,2,2,1], [1,5,2,1], { toggle: 'button' }],
  ['flightGuidance.headingReference.set', 'HDG / TRK', 'flightGuidance.trkFpaMode', [2,3,2,1], [1,7,2,1],
    { states: { false: 'hdg', true: 'trk' }, labels: { hdg: 'HDG V/S', trk: 'TRK FPA' } }],
].map(instrument);

const fcu350 = [
  ...airbusWindows,
  ['navigation.captain.ls', 'LS 1', 'flightGuidance.lsCaptain', [0,0,1,1], [0,4,1,1], { toggle: 'button' }],
  ['navigation.firstOfficer.ls', 'LS 2', 'flightGuidance.lsFirstOfficer', [5,0,1,1], [3,4,1,1], { toggle: 'button' }],
  ['flightGuidance.captain.verticalView', 'V/V 1', 'flightGuidance.verticalViewCaptain', [0,1,1,1], [0,5,1,1], { toggle: 'button' }],
  ['flightGuidance.firstOfficer.verticalView', 'V/V 2', 'flightGuidance.verticalViewFirstOfficer', [5,1,1,1], [3,5,1,1], { toggle: 'button' }],
  ['flightGuidance.autopilot1.set', 'AP 1', 'flightGuidance.ap1', [2,2,1,1], [1,5,1,1], { toggle: 'button' }],
  ['flightGuidance.autopilot2.set', 'AP 2', 'flightGuidance.ap2', [3,2,1,1], [2,5,1,1], { toggle: 'button' }],
  ['flightGuidance.flightDirector.set', 'FD', 'flightGuidance.flightDirector', [0,2,2,1], [1,4,1,1], { toggle: 'button' }],
  ['flightGuidance.metricAltitude.set', 'M ALT', 'flightGuidance.metricAltitude', [4,2,2,1], [2,4,1,1], { toggle: 'button' }],
  ['navigation.captain.range', 'Range 1', 'navigation.captain.range', [0,3,3,1], [0,6,2,1], { suffix: ' NM' }],
  ['navigation.firstOfficer.range', 'Range 2', 'navigation.firstOfficer.range', [3,3,3,1], [2,6,2,1], { suffix: ' NM' }],
].map(instrument);

const fcu380 = [
  ...airbusWindows,
  ['flightGuidance.flightDirector.set', 'FD', 'flightGuidance.flightDirector', [0,3,1,1], [0,4,1,1], { toggle: 'button' }],
  ['flightGuidance.autopilot1.set', 'AP 1', 'flightGuidance.ap1', [1,2,1,1], [1,4,1,1], { toggle: 'button' }],
  ['flightGuidance.autopilot2.set', 'AP 2', 'flightGuidance.ap2', [2,2,1,1], [2,4,1,1], { toggle: 'button' }],
  ['flightGuidance.autothrust.toggle', 'A/THR', 'flightGuidance.autothrust', [3,2,1,1], [3,4,1,1]],
  ['flightGuidance.localizer.set', 'LOC', 'flightGuidance.localizer', [0,2,1,1], [0,5,1,1], { toggle: 'button' }],
  ['flightGuidance.altitudeHold.engage', 'ALT', 'flightGuidance.altitudeHold', [4,2,1,1], [1,5,1,1]],
  ['flightGuidance.approach.set', 'APPR', 'flightGuidance.approach', [5,2,1,1], [2,5,1,1], { toggle: 'button' }],
  ['flightGuidance.metricAltitude.set', 'METER', 'flightGuidance.metricAltitude', [1,3,1,1], [3,5,1,1], { toggle: 'button' }],
  ['flightGuidance.verticalSpeed.reveal', 'Show V/S', null, [4,3,2,1], [1,7,2,1]],
  ['flightGuidance.headingReference.set', 'HDG / TRK', 'flightGuidance.trackFpa', [2,3,2,1], [1,6,2,1],
    { states: { false: 'hdg', true: 'trk' }, labels: { hdg: 'HDG V/S', trk: 'TRK FPA' } }],
  ['navigation.captain.ls', 'LS 1', 'flightGuidance.lsCaptain', [0,0,1,1], [0,6,1,1], { toggle: 'button' }],
  ['navigation.firstOfficer.ls', 'LS 2', 'flightGuidance.lsFirstOfficer', [5,0,1,1], [3,6,1,1], { toggle: 'button' }],
  ['flightGuidance.captain.verticalView', 'V/V 1', 'flightGuidance.verticalViewCaptain', [0,1,1,1], [0,7,1,1], { toggle: 'button' }],
  ['flightGuidance.firstOfficer.verticalView', 'V/V 2', 'flightGuidance.verticalViewFirstOfficer', [5,1,1,1], [3,7,1,1], { toggle: 'button' }],
].map(instrument);

// AUTO FLIGHT is a momentary request. Show the independently observed AP channel.
const md11 = [
  ['flightGuidance.speed.set', 'IAS', null, [0,0,2,2], [0,0,2,2]],
  ['flightGuidance.heading.set', 'Heading', null, [2,0,2,2], [2,0,2,2]],
  ['flightGuidance.altitude.set', 'Altitude', null, [4,0,2,2], [0,2,2,2]],
  ['flightGuidance.autoflight.request', 'AUTO FLIGHT', 'afs.apMaster', [0,2,2,1], [2,2,2,1],
    { statusField: 'afs.apState', labels: { off: 'AP OFF', ap1: 'AP1', ap2: 'AP2', dual: 'AP1+2' } }],
  ['flightGuidance.fmsSpeed.request', 'FMS SPD', null, [2,2,1,1], [2,3,2,1]],
  ['flightGuidance.navigation.request', 'NAV', null, [3,2,1,1], [0,4,1,1]],
  ['flightGuidance.profile.request', 'PROF', null, [4,2,1,1], [1,4,1,1]],
  ['flightGuidance.approach.engage', 'APPR', null, [5,2,1,1], [2,4,2,1]],
].map(instrument);

// The 777 reports separate IAS/Mach and V/S/FPA fields. HDG/TRK SEL
// is a momentary press with no lamp. Each A/T arm has its own observation.
const mcp777 = [
  ['flightGuidance.speed.set', 'IAS', null, [1,0,1,2], [0,0,2,2]],
  ['flightGuidance.heading.set', 'HDG / TRK', null, [2,0,1,2], [2,0,2,2]],
  ['flightGuidance.altitude.set', 'Altitude', null, [3,0,1,2], [0,2,2,2]],
  ['flightGuidance.verticalSpeed.set', 'V/S', null, [4,0,1,2], [2,2,2,2]],
  ['flightGuidance.mach.set', 'Mach', null, [0,2,1,1], [0,4,2,1], { precision: 3 }],
  ['flightGuidance.flightPathAngle.set', 'FPA', null, [5,2,1,1], [2,4,2,1]],
  ['flightGuidance.headingReference.set', 'Heading reference', 'flightGuidance.headingMode', [1,2,2,1], [0,5,2,1],
    { states: { HDG: 'hdg', TRK: 'trk' } }],
  ['flightGuidance.verticalReference.set', 'Vertical reference', 'flightGuidance.verticalMode', [3,2,2,1], [2,5,2,1],
    { states: { VS: 'vs', FPA: 'fpa' }, labels: { vs: 'V/S' } }],

  ['flightGuidance.flightDirectorCaptain.set', 'F/D L', 'flightGuidance.fdLeft', [0,0,1,1], [0,6,1,1], { toggle: 'tap' }],
  ['flightGuidance.flightDirectorFirstOfficer.set', 'F/D R', 'flightGuidance.fdRight', [5,0,1,1], [3,6,1,1], { toggle: 'tap' }],
  ['flightGuidance.autothrottleArmLeft.set', 'A/T ARM L', 'flightGuidance.autothrottleArmedLeft', [0,1,1,1], [1,6,1,1], { toggle: 'hold' }],
  ['flightGuidance.autothrottleArmRight.set', 'A/T ARM R', 'flightGuidance.autothrottleArmedRight', [5,1,1,1], [2,6,1,1], { toggle: 'hold' }],
  ['flightGuidance.autopilot1.engage', 'AP L', 'flightGuidance.apLeft', [0,3,1,1], [0,7,1,1]],
  ['flightGuidance.lnav.engage', 'LNAV', 'flightGuidance.lnav', [1,3,1,1], [1,7,1,1]],
  ['flightGuidance.headingSelect.engage', 'HDG/TRK SEL', null, [2,3,1,1], [0,8,1,1]],
  ['flightGuidance.altitudeHold.engage', 'ALT HLD', 'flightGuidance.altitudeHold', [3,3,1,1], [3,8,1,1]],
  ['flightGuidance.localizer.engage', 'LOC', 'flightGuidance.localizer', [4,3,1,1], [2,9,1,1]],
  ['flightGuidance.autopilot2.engage', 'AP R', 'flightGuidance.apRight', [5,3,1,1], [3,7,1,1]],
  ['flightGuidance.flightLevelChange.engage', 'FLCH', 'flightGuidance.flch', [0,4,1,1], [2,8,1,1]],
  ['flightGuidance.vnav.engage', 'VNAV', 'flightGuidance.vnav', [1,4,1,1], [2,7,1,1]],
  ['flightGuidance.headingHold.engage', 'HDG HOLD', 'flightGuidance.headingHold', [2,4,1,1], [1,8,1,1]],
  ['flightGuidance.verticalSpeed.engage', 'V/S', 'flightGuidance.verticalSpeed', [3,4,1,1], [0,9,2,1]],
  ['flightGuidance.approach.engage', 'APP', 'flightGuidance.approach', [4,4,2,1], [3,9,1,1]],
].map(instrument);

// FlightFabric owns these guidance definitions. Each catalogue resolves them
// into a ready-to-use Default Panel. Saving a copy never edits this table.
const defaultPanelDefinitions = {
  'pmdg-737': { title: '737 MCP', name: 'MCP', description: 'Mode control panel', tiles: mcp737, cdu: 'CDU' },
  'toliss-a320-family': { title: 'A320 FCU', name: 'FCU', description: 'Flight control unit and EFIS', tiles: fcu320 },
  'fenix-a32x': { title: 'Fenix A320 FCU', name: 'FCU', description: 'Flight control unit and EFIS', tiles: fenixFcu, externalCdu: true },
  'fbw-a380x': { title: 'A380X FCU', name: 'FCU', description: 'Targets, autopilots, approach and display controls', tiles: fbw380Fcu },
  'fbw-a32nx': { title: 'A32NX FCU', name: 'FCU', description: 'Flight control unit and EFIS', tiles: fbwFcu, cdu: 'MCDU' },
  'inibuilds-a350': { title: 'A350 FCU', name: 'FCU', description: 'Flight control unit and EFIS', tiles: fcu350 },
  'inibuilds-a380': { title: 'A380 FCU', name: 'FCU', description: 'Targets, autopilots, approach and display controls', tiles: fcu380 },
  'tfdi-md-11': { title: 'MD-11 AFS', name: 'AFS', description: 'Automatic flight system', tiles: md11 },
  'laminar-a330-300': { title: 'A330 FCU', name: 'FCU', description: 'Flight control unit and EFIS', tiles: fcu330 },
  'laminar-737-800': { title: '737-800 MCP', name: 'MCP', description: 'Mode control panel', tiles: stock737 },
  'zibo-737-800': { title: 'Zibo 737 MCP', name: 'MCP', description: 'Mode control panel', tiles: zibo737 },
  'pmdg-777': { title: '777 MCP', name: 'MCP', description: 'Mode control panel', tiles: mcp777, cdu: 'CDU' },
};

// Only integrated units have a live display and keypad. An external link
// belongs on the Controls page and never becomes a panel or startup target.
export function integratedCduName(configurationId) {
  return defaultPanelDefinitions[configurationId]?.cdu;
}
export function hasCduShortcut(templateId) {
  return !!(integratedCduName(templateId) || defaultPanelDefinitions[templateId]?.externalCdu);
}

// The configuration selects a presentation. Each aircraft still advertises
// its own available actions, including on grids built from scratch.
export function createDefaultGuidancePanel({ configurationId, commands }) {
  const definition = defaultPanelDefinitions[configurationId];
  if (!definition?.tiles) return null;
  const available = definition.tiles.filter(tile => commands[tile.id]?.kind === 'action');
  if (!available.length) return null;
  return {
    defaultPanelKey: 'guidance',
    title: definition.title,
    name: definition.name,
    description: definition.description,
    commandIds: available.map(tile => tile.id),
    instruments: Object.fromEntries(available.map(tile => [tile.id, tile])),
    layout: {
      style: 'cockpit',
      items: available.map(({ tablet, phone }) => ({ face: 'auto', tablet: [...tablet], phone: [...phone] })),
    },
  };
}
