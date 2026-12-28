'use strict';

const assert = require('node:assert/strict');

// CSS pixels and expected automatic layout in portrait. All six viewports
// have room for the six-column layout when turned sideways.
const sizes = [
  [320,720,'phone'], [375,667,'phone'], [390,844,'phone'],
  [768,1024,'tablet'], [820,1180,'tablet'], [1024,1366,'tablet'],
];

// Check against the complete layout expected for each fixture, even if a
// catalogue regression has already dropped a command from the saved design.
const expectedControls = {
  MCP: { tiles:22, tabletRotors:6, modeButtons:0 },
  FCU: { tiles:21, tabletRotors:4, modeButtons:8 },
  'Fenix A320 FCU': { tiles:16, tabletRotors:4, modeButtons:6 },
  '777 MCP': { tiles:23, tabletRotors:4, modeButtons:0 },
  'A32NX FCU': { tiles:16, tabletRotors:4, modeButtons:6 },
  'A350 FCU': { tiles:14, tabletRotors:4, modeButtons:0 },
  'A380 FCU': { tiles:18, tabletRotors:4, modeButtons:0 },
  'A380X FCU': { tiles:14, tabletRotors:4, modeButtons:0 },
  'MD-11 AFS': { tiles:8, tabletRotors:3, phoneRotors:3, modeButtons:0 },
  '737-800 MCP': { tiles:19, tabletRotors:6, modeButtons:0 },
  'Zibo 737 MCP': { tiles:22, tabletRotors:6, modeButtons:0 },
  'A330 FCU': { tiles:20, tabletRotors:4, modeButtons:8 },
};

// Executed in the renderer. Studio exposes the draft through its editable
// tiles. The live panel also exposes the original saved design in the fixture.
function panelState(editing) {
  if (!editing) return JSON.stringify(layoutTest.panels.selected);
  const editor = document.querySelector('#tab-panel-studio [data-panel-editor]');
  return JSON.stringify({
    name:editor.querySelector('[data-panel-name]').value,
    screen:editor.querySelector('[data-design-screen][aria-pressed=true]').dataset.designScreen,
    selected:editor.querySelector('[data-tile][aria-pressed=true]')?.dataset.instrument,
    tiles:[...editor.querySelectorAll('[data-tile]')].map(t=>[t.dataset.instrument,t.style.gridColumn,t.style.gridRow]),
  });
}

// Measure rendered geometry, including the transform in Fit exactly.
// Scroll only where the user can scroll, then hit-test the actual targets.
function checkPanel({ width, height, layout, fit, expected, mcp }) {
  const editing = !fit;
  const root = document.querySelector(editing ? '#tab-panel-studio [data-panel-editor]' : '.custom-panels.immersive');
  const canvas = root?.querySelector('.panel-canvas');
  if (innerWidth!==width || innerHeight!==height) return ['viewport '+innerWidth+'×'+innerHeight];
  if (!canvas?.classList.contains(layout) || canvas.dataset.fit!==fit) return ['wrong layout or fit'];
  const grid = canvas.querySelector('.layout-grid');
  const tiles = [...grid.querySelectorAll('[data-instrument]')];
  const problems = new Set();
  const bounds = el => el.getBoundingClientRect();
  const inside = (r, box) => r.top>=box.top-1 && r.left>=box.left-1 && r.bottom<=box.bottom+1 && r.right<=box.right+1;
  const overlaps = (a,b) => a.left<b.right-1 && b.left<a.right-1 && a.top<b.bottom-1 && b.top<a.bottom-1;
  const rect = bounds(grid), frame = bounds(canvas);
  const fitted = fit==='exact';
  const scale = fitted ? Math.min(1, canvas.clientWidth/grid.offsetWidth,
    canvas.clientHeight/Math.max(grid.offsetHeight,grid.scrollHeight)) : 1;
  if (tiles.length!==expected.tiles || !rect.height || !rect.width) problems.add('missing tiles or grid');
  if (root.scrollWidth>root.clientWidth+1 || document.getElementById('vue-main-root').scrollWidth>innerWidth) problems.add('page overflow');
  if (Math.abs(rect.width-grid.offsetWidth*scale)>1 || Math.abs(rect.height-grid.offsetHeight*scale)>1) problems.add('stale scale');
  if (fitted && !inside(rect,frame)) problems.add('grid outside frame');
  if (!editing) {
    if (canvas.scrollWidth>canvas.clientWidth+1) problems.add('unexpected horizontal scrolling');
    // The 737 MCP fits these phone sizes without shrinking its controls.
    // A shorter landscape viewport still needs vertical scrolling.
    const mcpFits = mcp && height >= (layout==='phone' ? 568 : 308);
    if (fit==='auto' && (height>=768 || mcpFits) && canvas.scrollHeight>canvas.clientHeight) problems.add('unnecessary vertical scrolling');
    if (mcp && fit==='auto' && width>=768 && height>width && rect.height<frame.height*.9) problems.add('unused tablet height');
    const grip = bounds(root.querySelector('[data-panel-handle]'));
    const exit = bounds(root.querySelector('[data-panel-close]'));
    const status = bounds(root.querySelector('.panel-result'));
    if (grip.top<0 || grip.height<44 || grip.width<96 || grip.bottom+2>frame.top) problems.add('grip clearance');
    if (exit.top<0 || exit.width<44 || exit.height<44 || exit.bottom>frame.top || overlaps(exit,grip)) problems.add('exit clearance');
    for (const [x,y] of [[8,8],[innerWidth-8,8],[innerWidth/2,innerHeight-8]]) {
      if (!root.contains(document.elementFromPoint(x,y))) problems.add('app navigation covers panel');
    }
    for (const button of root.querySelectorAll('[data-panel-handle], [data-panel-close]')) {
      const r=bounds(button);
      if (!button.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))) problems.add('viewer action covered');
    }
    if (root.scrollHeight>root.clientHeight+1 || status.bottom>frame.top+1) problems.add('panel overflow or status below controls');
  }

  const targets = [];
  const saved = editing ? null : layoutTest.panels.selected;
  const tileRects = [];
  for (const [index,tile] of tiles.entries()) {
    const id = tile.dataset.instrument;
    const r = bounds(tile);
    if (saved) {
      const [x,y,w,h] = saved.layout.items[index][layout];
      if (id!==saved.commandIds[index] || tile.style.gridColumn!==(x+1)+' / span '+w || tile.style.gridRow!==(y+1)+' / span '+h) {
        problems.add(id+' placement differs from saved '+layout+' layout');
      }
    }
    if (!inside(r,fitted ? frame : rect) || tileRects.some(other=>overlaps(other,r))) problems.add(id+' overlaps or leaves panel');
    tileRects.push(r);
    const buttons = [...tile.querySelectorAll('.face button')].filter(b=>b.checkVisibility());
    if (!buttons.length) problems.add(id+' has no visible control');
    const buttonRects = [];
    for (const button of buttons) {
      const b = bounds(button);
      if (!inside(b,r) || buttonRects.some(other=>overlaps(other,b))) problems.add(id+' clipped or overlapping '+button.className);
      buttonRects.push(b);
    }
    if (editing) targets.push(tile);
    else targets.push(...buttons);
  }
  const visible = selector => [...grid.querySelectorAll(selector)].filter(b=>b.checkVisibility()).length;
  if (visible('.push-pull .modebar button')!==expected.modeButtons) problems.add('incorrect push/pull buttons');
  if (visible('.rotor')!==(layout==='tablet' ? expected.tabletRotors : expected.phoneRotors ?? 4)) problems.add('missing dial');
  if (editing) {
    targets.push(...root.querySelectorAll('.grid-bar button, .grid-bar input, .inspector button, '+
      '.panel-filters input, .panel-filters select, .panel-list li:first-child button, .panel-list li:last-child button'));
  }
  const hit = el => {
    const r = bounds(el);
    return el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
  };
  for (const el of targets) {
    const name = el.closest('[data-instrument]')?.dataset.instrument || el.ariaLabel || el.textContent.trim();
    const r = bounds(el);
    // Fitting scales targets as well as faces. Judge the
    // original target size and test its actual on-screen center below.
    if (r.width<44*scale-.5 || r.height<44*scale-.5) problems.add(name+' small '+Math.round(r.width)+'×'+Math.round(r.height));
    if (!hit(el) && !fitted) el.scrollIntoView({block:'center',inline:'center',behavior:'instant'});
    if (!hit(el)) problems.add(name+' unreachable');
  }
  return [...problems];
}

async function checkPanelRotations(win, evaluate, { panel, fit, layout }) {
  const editing = !fit;
  const state = () => evaluate(`return (${panelState})(${editing});`);
  const original = await state();
  const previous = win.getContentSize();
  const touch = await evaluate('return navigator.maxTouchPoints;');
  const emulate = max => win.webContents.debugger.sendCommand('Emulation.setTouchEmulationEnabled',
    { enabled:max>0, maxTouchPoints:max || 1 });
  const errors = [];
  const label = panel+' '+(fit || 'Studio '+layout);
  // Exercise the usable height after mobile browser and system bars.
  const mcp = panel==='MCP' && !editing;
  const a320 = ['FCU','Fenix A320 FCU','A32NX FCU'].includes(panel) && !editing;
  const views = mcp || a320 ? [...sizes,
    [320,568,'phone',667,288], [390,698,'phone',844,326], [390,754,'phone',778,338],
  ] : sizes;
  if (mcp) views.push([360,659,'phone',739,256], [360,639,'phone',728,308]);
  await emulate(5);
  try {
    for (const [short,long,portrait,wide=long,low=short] of views) {
      for (const [width,height] of [[short,long],[wide,low],[short,long]]) {
        win.setContentSize(width,height);
        const sample = { width, height, expected:expectedControls[panel], fit, mcp,
          layout:layout || (width===short ? portrait : 'tablet') };
        const inspect = `return (${checkPanel})(${JSON.stringify(sample)});`;
        // Hidden Electron windows need a frame to run the resize observer.
        let issues;
        for (let frame=0; frame<5; frame++) {
          await win.webContents.capturePage();
          await new Promise(resolve=>setTimeout(resolve,45));
          issues = await evaluate(inspect);
          if (!issues.length) break;
        }
        if (issues.length) errors.push(width+'×'+height+' '+issues.join(', '));
        assert.equal(await state(),original,label+' changed the design at '+width+'×'+height);
      }
    }
  } finally {
    await emulate(touch);
    win.setContentSize(...previous);
    await win.webContents.capturePage();
  }
  assert.deepEqual(errors,[],label+' rotation checks');
  console.log(label+' passed '+views.length+' portrait / landscape / portrait cycles.');
}

module.exports = { checkPanelRotations };
