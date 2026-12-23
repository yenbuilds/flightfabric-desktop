// Shared by the desktop library, paired-client projection and browser importer.
// A panel is plain data. Only the live catalogue can supply actions or input values.
(function () {
  'use strict';

  const limits = Object.freeze({ panels: 16, controls: 32, name: 40, rows: 64 });
  const screens = Object.freeze({ phone: 4, tablet: 6 });
  const styles = Object.freeze(['simple', 'cockpit']);
  const panelFaces = Object.freeze(['auto', ...styles]);
  const commandId = /^[a-z][A-Za-z0-9]*(\.[a-z][A-Za-z0-9]*)+$/;

  // Both file readers cap bytes before parsing. JSON.parse checks the grammar
  // but collapses duplicate keys before a reviver can see them. Scan the valid
  // source once, consuming whole strings so punctuation inside labels is inert.
  function parsePanelJson(source) {
    const text = typeof source === 'string' ? source : new TextDecoder('utf-8', { fatal: true }).decode(source);
    const value = JSON.parse(text);
    const objects = [];
    for (const [token, quoted, colon] of text.matchAll(/[{}]|("(?:[^"\\]|\\.)*")(\s*:)?/g)) {
      if (token === '{') objects.push(new Set());
      else if (token === '}') objects.pop();
      else if (colon) {
        const keys = objects[objects.length - 1];
        const key = JSON.parse(quoted); // Compare decoded keys, including Unicode escapes.
        if (keys.has(key)) throw new Error('Duplicate JSON key in panel file');
        keys.add(key);
      }
    }
    return value;
  }

  function panelNameKey(name) {
    return name.trim().normalize('NFC').toLowerCase().normalize('NFC');
  }

  // Older libraries can contain canonically equivalent spellings. Leave an
  // unchanged name on its original ID so those panels can still be edited.
  function panelNameConflict(panels, { name, id }, saved = panels) {
    if (id && saved.some(p => p.id === id && p.name === name.trim())) return false;
    const key = panelNameKey(name);
    return panels.some(p => p.id !== id && panelNameKey(p.name) === key);
  }

  // All rectangles use [column, row, width, height] in grid cells.
  function fitsBox(box, screen) {
    if (!Array.isArray(box) || box.length !== 4 || !box.every(Number.isInteger)) return false;
    const [x, y, w, h] = box;
    return x >= 0 && y >= 0 && w >= 1 && w <= 4 && h >= 1 && h <= 2
      && x + w <= screens[screen] && y + h <= limits.rows;
  }

  function intersects([x, y, w, h], [a, b, c, d]) {
    return x < a + c && a < x + w && y < b + d && b < y + h;
  }

  // items[i] carries both placements for commandIds[i]. Rebuild each item
  // from its allowed fields so an import cannot retain arbitrary properties.
  function parseLayout(layout, count) {
    if (!styles.includes(layout?.style) || !Array.isArray(layout.items) || layout.items.length !== count) return null;
    const items = [];
    for (const item of layout.items) {
      if (!panelFaces.includes(item?.face)) return null;
      const tile = { face: item.face };
      if (item.hold !== undefined && typeof item.hold !== 'boolean') return null;
      if (item.hold) tile.hold = true;
      for (const screen of Object.keys(screens)) {
        const box = item[screen];
        if (!fitsBox(box, screen) || items.some(other => intersects(box, other[screen]))) return null;
        tile[screen] = [...box];
      }
      items.push(tile);
    }
    return { style: layout.style, items };
  }

  // IDs, revision and profile ownership belong to the enclosing file or library.
  function parsePanelContents(value) {
    if (!value || typeof value !== 'object') return null;
    const { name, commandIds, layout } = value;
    if (typeof name !== 'string' || !name.trim() || name.length > limits.name || /[\x00-\x1f\x7f]/.test(name)) return null;
    if (!Array.isArray(commandIds) || !commandIds.length || commandIds.length > limits.controls
        || new Set(commandIds).size !== commandIds.length) return null;
    for (const id of commandIds) {
      if (typeof id !== 'string' || id.length > 120 || !commandId.test(id)) return null;
    }
    const panel = { name: name.trim(), commandIds: [...commandIds] };
    if (layout === undefined) return panel;
    const parsed = parseLayout(layout, commandIds.length);
    return parsed ? { ...panel, layout: parsed } : null;
  }

  const api = Object.freeze({ limits, screens, styles, panelFaces, fitsBox, intersects,
    panelNameKey, panelNameConflict, parsePanelJson, parsePanelContents });
  if (typeof module === 'object' && module.exports) module.exports = api;
  globalThis.FlightFabricAircraftPanel = api;
})();
