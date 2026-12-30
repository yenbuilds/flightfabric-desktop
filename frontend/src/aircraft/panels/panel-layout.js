import '../../../../shared/aircraft-panel.js';
import { presetGroups } from './preset-presentation.js';

const { parsePanelJson, parsePanelContents } = globalThis.FlightFabricAircraftPanel;
export const { limits, screens, styles, panelFaces, fitsBox, intersects,
  panelNameKey, panelNameConflict } = globalThis.FlightFabricAircraftPanel;

// Drafts and undo entries own their geometry, independent of the saved library.
export function copyLayout(layout) {
  if (!layout) return null;
  const items = layout.items.map(({ face, phone, tablet, hold }) => ({
    face, phone: [...phone], tablet: [...tablet], ...(hold ? { hold: true } : {}),
  }));
  return { style: layout.style, items };
}

export function isPanelButton(id, kind) {
  return kind === 'none' || /^flightGuidance\.(autopilot[12]|approach|localizer)\.set$/.test(id);
}

// Panels refer to catalogue commands by ID. Neither inputs nor preset steps
// come from the file, even for a personal button on a shared layout.
export function isGridCommand(command) {
  if (command?.kind !== 'preset') return command?.kind === 'action';
  const input = command.input;
  if (input?.kind === 'none') return true;
  return input?.kind === 'number' && !command.id.startsWith('user.')
    && Number.isFinite(input.min) && Number.isFinite(input.max) && input.min <= input.max
    && Number.isFinite(input.step) && input.step > 0;
}

export function requiresPanelHold(id) {
  return id === 'configuration.apu.start' || /^user\.preset\./.test(id)
    || /^systems\.(apuMaster|autoStart|engineMode|engineMaster[12]|engineStart[12]|engineManualStart[12]|fuelControl[12])\.set$/.test(id);
}

export function canHoldToActivate(command) {
  return isGridCommand(command) && command.input.kind !== 'number' && command.id !== 'surfaces.flaps.set';
}

export function sizesFor(id, kind) {
  if (kind === 'number' && (/^configuration\.lighting\./.test(id)
    || id === 'flightGuidance.course.setBoth' || id === 'radios.nav.setBothActive')) {
    return [[2, 2], [3, 2], [4, 2]];
  }
  if (kind === 'number' || id === 'surfaces.flaps.set') {
    const sizes = [[2, 2], [2, 1], [3, 2], [4, 2]];
    if (kind === 'number' && String(id).startsWith('flightGuidance.')) sizes.push([1, 2], [1, 1]);
    return sizes;
  }
  if (isPanelButton(id, kind)) {
    if (/^(user\.preset|configuration\.(lights|cockpit))\./.test(id)) return [[2, 1], [2, 2], [1, 2], [1, 1]];
    if (/^radios\.(nav|com)[12]\.swap$/.test(id)) return [[2, 2], [2, 1], [1, 2], [1, 1]];
    return [[1, 1], [2, 1], [1, 2], [2, 2]];
  }
  if (kind === 'boolean' || id === 'surfaces.gear.set') return [[1, 2], [2, 1], [2, 2], [1, 1]];
  if (kind === 'enum' && /^navigation\.(captain|firstOfficer)\.(mode|range)$/.test(id)) {
    return [[2, 1], [3, 1], [2, 2], [3, 2], [4, 2]];
  }
  if (kind === 'enum' && /^(lights|systems|surfaces|cabin)\./.test(id)) {
    return [[2, 1], [1, 2], [2, 2], [3, 2], [4, 2]];
  }
  return [[2, 1], [2, 2], [3, 2], [4, 2]];
}
export function fitsSize(box, sizes) {
  return sizes.some(([w, h]) => box[2] === w && box[3] === h);
}

function available(items, screen, box, exclude) {
  return fitsBox(box, screen) && !items.some(item => item !== exclude && intersects(box, item[screen]));
}

export function resizedBox(items, screen, index, w, h) {
  const item = items[index];
  const [x, y, oldW, oldH] = item[screen];
  // Keep an existing corner fixed so edge tiles can grow left or up.
  for (const left of [x, x + oldW - w]) {
    for (const top of [y, y + oldH - h]) {
      const box = [left, top, w, h];
      if (available(items, screen, box, item)) return box;
    }
  }
  return null;
}

// Try the preferred size first, then supported alternatives. A tap and
// the drag preview must both cover the chosen cell or reject the drop.
export function boxAtCell(items, screen, sizes, [x, y]) {
  for (const [w, h] of sizes) {
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        const box = [x - dx, y - dy, w, h];
        if (available(items, screen, box)) return box;
      }
    }
  }
  return null;
}

function firstSpace(items, screen, [w, h]) {
  for (let y = 0; y <= limits.rows - h; y++) {
    for (let x = 0; x <= screens[screen] - w; x++) {
      const box = [x, y, w, h];
      if (available(items, screen, box)) return box;
    }
  }
  return null;
}

export function nextTile(items, sizes, screen, target) {
  const tile = { face: 'auto' };
  for (const key of Object.keys(screens)) {
    tile[key] = key === screen && target
      ? boxAtCell(items, key, sizes, target) : firstSpace(items, key, sizes[0]);
    if (!tile[key]) return null;
  }
  return tile;
}

// Keep LOC next to APP, with the same autopilot action as the MCP or FCU.
export function createDefaultApproachPanel(findAction, guidance) {
  const mode = key => {
    const base = 'flightGuidance.' + key;
    return findAction(base + '.set') ? base + '.set' : base + '.engage';
  };
  const disconnect = 'flightGuidance.autopilot.disconnect';
  const ap = mode('autopilot1');
  const disconnectOnly = guidance?.commandIds.includes(disconnect) && !guidance.commandIds.includes(ap);
  const buttons = [disconnectOnly ? disconnect : ap, mode('localizer'), mode('approach')].filter(findAction);
  const dials = ['flightGuidance.speed.set', 'flightGuidance.heading.set', 'flightGuidance.altitude.set'].filter(findAction);
  const flaps = 'surfaces.flaps.set';
  const switches = ['lights.landing.set', 'surfaces.spoilersArmed.set', 'surfaces.gear.set'].filter(findAction);
  const hasFlaps = !!findAction(flaps);
  const commandIds = [...dials, ...buttons, ...switches];
  if (hasFlaps) commandIds.push(flaps);
  if (!commandIds.length) return null;
  const layout = arrange(commandIds, findAction);
  const panel = { defaultPanelKey: 'approach', name: 'Approach', commandIds, layout };
  // Partial catalogues still get the ordinary auto-arranged layout.
  if (dials.length !== 3) return panel;
  for (const [screen, columns] of Object.entries(screens)) {
    const place = (id, box) => { layout.items[commandIds.indexOf(id)][screen] = box; };
    // The fourth phone window belongs to flaps. On tablets it sits beside gear.
    const phone = screen === 'phone';
    if (phone && hasFlaps) place(flaps, [2, 2, 2, 2]);
    else if (phone) place(dials[2], [0, 2, 4, 2]);
    let y = phone ? 4 : 2;
    const lower = [...switches];
    if (!phone && hasFlaps) lower.splice(Math.max(0, lower.length - 1), 0, flaps);
    if (buttons.length > 1) {
      const space = Math.min(columns, buttons.length * 2);
      const width = Math.floor(space / buttons.length);
      let x = (columns - space) / 2;
      for (const [i, id] of buttons.entries()) {
        const w = i === 0 ? space - width * (buttons.length - 1) : width;
        place(id, [x, y, w, 1]);
        x += w;
      }
      y++;
    } else lower.unshift(...buttons);
    const row = switchLayout(lower, findAction);
    lower.forEach((id, i) => {
      const [x, top, w, h] = row.items[i][screen];
      place(id, [x, y + top, w, h]);
    });
  }
  return panel;
}

export function arrange(ids, findCommand, style = 'cockpit') {
  const items = [];
  for (const id of ids) items.push(nextTile(items, sizesFor(id, findCommand(id)?.input.kind)));
  return { style, items };
}

// Keep the physical switches aligned, and give spare width to selectors
// first. The result is ordinary editable geometry, never a live layout rule.
function switchLayout(ids, find) {
  const items = ids.map(() => ({ face: 'auto' }));
  // Numbered engine controls and packs travel as a unit. A later single
  // switch can fill a space too small for the next pair.
  const groups = [];
  ids.forEach((id, i) => {
    const family = /^(systems\.\w+)[1-4]\.set$/.exec(id)?.[1];
    if (family && groups.at(-1)?.family === family) groups.at(-1).indices.push(i);
    else groups.push({ family, indices: [i] });
  });
  for (const [screen, columns] of Object.entries(screens)) {
    const width = ids.map(id => id === 'surfaces.flaps.set' ? 2 : 1);
    const pending = groups.map(({ indices }) => ({ indices, size: indices.reduce((n, i) => n + width[i], 0) }));
    for (let row = 0; pending.length; row++) {
      const remaining = pending.reduce((sum, group) => sum + group.size, 0);
      const target = remaining > columns + 1 && groups.length < ids.length
        ? columns : Math.ceil(remaining / Math.ceil(remaining / columns));
      const line = [];
      let used = 0;
      while (used < target && pending.length) {
        const index = pending.findIndex(group => group.size + used <= columns);
        if (index < 0) break;
        const [group] = pending.splice(index, 1);
        line.push(group);
        used += group.size;
      }
      let space = columns - used;
      const priority = group => find(ids[group.indices[0]]).input.values?.length || 0;
      for (const { indices } of [...line].sort((a, b) => priority(b) - priority(a))) {
        if (space < indices.length || width[indices[0]] > 1) continue;
        for (const i of indices) width[i]++;
        space -= indices.length;
      }
      let x = Math.floor(space / 2);
      for (const i of line.flatMap(group => group.indices)) {
        items[i][screen] = [x, row * 2, width[i], 2];
        x += width[i];
      }
    }
  }
  return { style: 'cockpit', items };
}

// Stack complete sections in both orientations, preserving the relative
// positions of the aircraft's own instruments. A saved copy is just a grid.
function stackPanel(defaultPanelKey, name, sections) {
  const commandIds = [], items = [];
  const offset = { phone: 0, tablet: 0 };
  for (const section of sections) {
    if (!section || !section.commandIds.length) continue;
    const next = { ...offset };
    for (const item of copyLayout(section.layout).items) {
      for (const screen of Object.keys(screens)) {
        const box = item[screen];
        box[1] += offset[screen];
        next[screen] = Math.max(next[screen], box[1] + box[3]);
      }
      items.push(item);
    }
    Object.assign(offset, next);
    commandIds.push(...section.commandIds);
  }
  return { defaultPanelKey, name, commandIds, layout: { style: 'cockpit', items } };
}

// Keep phases, lighting scenes and adjustable groups together. These are
// ordinary editable boxes, including on a four-column phone.
function presetPanel(defaultPanelKey, name, groups) {
  const commands = groups.flat();
  const items = commands.map(() => ({ face: 'auto' }));
  for (const [screen, columns] of Object.entries(screens)) {
    let y = 0, index = 0;
    for (const group of groups) {
      if (!group.length) continue;
      const numeric = group[0].input.kind === 'number';
      const height = numeric ? 2 : 1;
      // The longer "after" labels get the extra columns on a tablet.
      const phases = screen === 'tablet' && group.length === 4 && group[0].id.startsWith('configuration.lights.');
      const perRow = phases ? 4 : group.length === 4 ? 2 : columns / 2;
      for (let i = 0; i < group.length; i += perRow) {
        const count = Math.min(perRow, group.length - i);
        const width = numeric && count === 2 ? columns / 2 : 2;
        let x = phases ? 0 : (columns - count * width) / 2;
        for (let slot = 0; slot < count; slot++) {
          const w = phases ? 1 + slot % 2 : width;
          items[index++][screen] = [x, y, w, height];
          x += w;
        }
        y += height;
      }
    }
  }
  return { defaultPanelKey, name, commandIds: commands.map(command => command.id), layout: { style: 'cockpit', items } };
}

// Keys keep device pins and layout preferences stable across label changes.
// They belong to built-ins only and never enter a saved panel or export.
export function createDefaultSystemPanels(find, guidance, catalogue = {}) {
  const systems = [], tablet = [];
  function switches(ids) {
    const commandIds = ids.filter(id => id && isGridCommand(find(id)));
    return { commandIds, layout: switchLayout(commandIds, find) };
  }
  function add(defaultPanelKey, name, ids) {
    const group = switches(ids);
    if (group.commandIds.length >= 2) systems.push({ defaultPanelKey, name, ...group });
  }
  // Prefer one physical selector to two conflicting switches. A position
  // selector can include strobe, while a NAV/LOGO selector owns both lights.
  const light = (...names) => names.map(name => 'lights.' + name + '.set').find(find);
  const position = light('positionMode');
  const navLogo = light('navLogoMode');
  const lights = [
    light('noseMode', 'taxi'), light('runwayTurnoff'), light('landing'), light('beacon'),
    position || navLogo || light('navMode', 'nav'), !position && light('strobeMode', 'strobe'),
    !navLogo && light('logoMode', 'logo'), light('wing'), light('wheelWell'),
  ].filter(Boolean);
  add('exterior-lights', 'Exterior lights', lights);
  // Keep the transfer button and tuning controls for one receiver on one
  // row in both orientations, even when tuning uses separate knob steps.
  const radios = { defaultPanelKey: 'radios', name: 'Radios', commandIds: [], layout: { style: 'cockpit', items: [] } };
  let row = 0, tabletRow = 0, tabletColumn = 0;
  let vhf;
  for (const receiver of ['com1', 'com2', 'nav1', 'nav2']) {
    const key = 'radios.' + receiver + '.';
    if (!find(key + 'swap')) continue;
    const tuning = find(key + 'setStandby') ? ['setStandby'] : ['mhzDown', 'mhzUp', 'khzDown', 'khzUp'];
    if (!tuning.every(op => find(key + op))) continue;
    radios.commandIds.push(key + 'swap', ...tuning.map(op => key + op));
    const numeric = tuning.length === 1;
    if (!numeric && tabletColumn) { tabletRow += 2; tabletColumn = 0; }
    radios.layout.items.push({ face: 'auto', tablet: [tabletColumn, tabletRow, numeric ? 1 : 2, 2], phone: [0, row, 2, 2] });
    tuning.forEach((_, i) => {
      const y = row + Math.floor(i / 2);
      radios.layout.items.push(numeric
        ? { face: 'auto', tablet: [tabletColumn + 1, tabletRow, 2, 2], phone: [2, y, 2, 2] }
        : { face: 'auto', tablet: [2 + 2 * (i % 2), tabletRow + Math.floor(i / 2), 2, 1], phone: [2 + i % 2, y, 1, 1] });
    });
    row += 2;
    if (numeric && !tabletColumn) tabletColumn = 3;
    else { tabletColumn = 0; tabletRow += 2; }
    if (receiver === 'com2' && numeric && radios.commandIds.length === 4) {
      vhf = { commandIds: [...radios.commandIds], layout: copyLayout(radios.layout) };
    }
  }
  if (row) systems.push(radios);
  add('gear-flaps', 'Gear & flaps', [
    'surfaces.gear.set', 'surfaces.flaps.set', 'surfaces.spoilersArmed.set', 'surfaces.spoilers.set',
    'surfaces.autobrake.set', 'surfaces.autobrakeArmed.set', 'surfaces.parkingBrake.set', 'systems.brakeFan.set',
  ]);
  const apu = ['systems.apuMaster.set', 'configuration.apu.start', 'systems.apuGenerator.set'];
  const engine = ['systems.engineMode.set', 'systems.autoStart.set', 'systems.engineStart1.set', 'systems.engineStart2.set',
    'systems.engineMaster1.set', 'systems.engineMaster2.set', 'systems.engineManualStart1.set', 'systems.engineManualStart2.set',
    'systems.fuelControl1.set', 'systems.fuelControl2.set'];
  const air = ['systems.apuBleed.set', 'systems.crossBleed.set', 'systems.engineBleed1.set', 'systems.engineBleed2.set',
    'systems.engineBleed3.set', 'systems.engineBleed4.set', 'systems.pack1.set', 'systems.pack2.set', 'systems.packFlow.set',
    'systems.wingAntiIce.set', 'systems.engineAntiIce1.set', 'systems.engineAntiIce2.set'];
  if (engine.some(find)) {
    add('engines-apu', 'Engines & APU', [...apu, 'systems.apuBleed.set', ...engine]);
    add('air-ice', 'Air & ice', air);
  } else {
    add('apu-air', apu.some(find) ? 'APU & air' : 'Bleed air & ice', [...apu, ...air]);
  }
  if (guidance) {
    // Keep both VHF receivers together on the pedestal. With more than
    // four rows of guidance above them, move just the working lights
    // beside the levers so the deck stays within ten tablet rows.
    const inlineLights = vhf && guidance.layout.items.some(({ tablet: [, y, , h] }) => y + h > 4);
    const brakes = ['surfaces.autobrake.set', 'surfaces.autobrakeArmed.set'].find(find);
    const levers = ['surfaces.spoilers.set', 'surfaces.spoilersArmed.set'].filter(find);
    const landing = switches([
      ...levers, (!inlineLights || levers.length < 2) && brakes,
      inlineLights && light('landing'), inlineLights && !levers.length && light('noseMode', 'taxi'),
      'surfaces.flaps.set', 'surfaces.gear.set',
    ]);
    // Keep the shipped Flight deck at its original density as personal panels grow.
    const room = 32 - guidance.commandIds.length - landing.commandIds.length - (vhf?.commandIds.length || 0);
    const overhead = !inlineLights && switches([
      light('landing'), light('noseMode', 'taxi'), light('runwayTurnoff'),
      position || light('strobeMode', 'strobe'), light('beacon'), !position && (navLogo || light('navMode', 'nav')),
    ].filter(Boolean).slice(0, Math.max(0, room)));
    const deck = stackPanel('flight-deck', 'Flight deck', [overhead, guidance, landing, vhf]);
    if (deck.commandIds.length <= limits.controls) tablet.push(deck);

    const signs = ['cabin.seatBelts.set', 'cabin.noSmoking.set', 'cabin.noMobile.set'];
    const systemsAndSigns = switches([...apu, ...engine, ...air, ...signs]);
    const upper = stackPanel('overhead', 'Overhead', [systemsAndSigns, switches(lights)]);
    if (systemsAndSigns.commandIds.length && upper.commandIds.length <= limits.controls) tablet.push(upper);
  }
  const presets = Object.values(catalogue).filter(command =>
    command.kind === 'preset' && command.mapped !== false && isGridCommand(command));
  const personal = presets.filter(command => command.id.startsWith('user.preset.'));
  const { cards, lights: phases, brightness } = presetGroups(presets.filter(command => !command.id.startsWith('user.')));
  const buttons = cards.filter(c => c.input.kind === 'none');
  const scenes = c => c.id.startsWith('configuration.cockpit.');
  const included = [phases, [...buttons.filter(scenes), ...buttons.filter(c => !scenes(c))],
    brightness, cards.filter(c => c.input.kind === 'number')];
  if (included.some(group => group.length)) systems.push(presetPanel('presets', 'Presets', included));
  if (personal.length) systems.push(presetPanel('my-presets', 'My presets', [personal]));
  return { systems, tablet };
}

// The portable format has a separate version from the PC's library.
const format = 'flightfabric.panel';
const version = 1;

export function writePanelFile({ name, commandIds, layout }, profileKey) {
  return JSON.stringify({ format, version, profileKey, name, commandIds, layout }, null, 2);
}

export function readPanelFile(source) {
  const file = parsePanelJson(source);
  const panel = parsePanelContents(file);
  if (!panel || file.format !== format || file.version !== version
      || typeof file.profileKey !== 'string' || !file.profileKey || file.profileKey.length > 256) {
    throw new Error('Invalid FlightFabric panel');
  }
  return { ...panel, profileKey: file.profileKey };
}
