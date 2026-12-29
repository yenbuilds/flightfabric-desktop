#!/usr/bin/env node
'use strict';

// MSFS 2024 toolbar package: compiled definition, assembled package,
// desktop installer, packaging declarations and the served panel page.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { execFileSync } = require('node:child_process');
const { resolveBackendRuntimeFile } = require('./backend-runtime-paths');
const { page, aircraftProfile } = require('./test-msfs-toolbar-panel-runtime');

const ROOT = path.resolve(__dirname, '..', '..');
const spb = require(path.join(ROOT, 'msfs-toolbar-panel', 'tools', 'spb.js'));
const buildPackage = require(path.join(ROOT, 'msfs-toolbar-panel', 'tools', 'build-package.js'));
const contract = require(path.join(ROOT, 'electron', 'msfs', 'msfs-toolbar-panel-package.js'));
const installerModule = require(path.join(ROOT, 'electron', 'msfs', 'msfs-toolbar-panel-installer.js'));
const { STATUS, createToolbarPanelInstaller } = installerModule;
const { detectMsfsInstalls } = require('../../electron/msfs/msfs-detect');

const PACKAGE_DIR = path.join(ROOT, 'msfs-toolbar-panel', 'package');
const TOOLBAR_PAGE_DIR = path.join(ROOT, 'frontend', 'toolbar');
const { packageVersion: PACKAGE_VERSION, minimumVersion, needsUpdate } = require('../../shared/msfs-toolbar-version');

for (const mode of ['hidden-through-touchdown', 'hidden-before-final-result', 'opened-after-touchdown']) {
  test(`toolbar recovers latest landing and cautions: ${mode}`, () => {
    const { createSimbridgeRuntimeState, rememberReplayMessage, getReplayMessages } = require(resolveBackendRuntimeFile('core/runtime/simbridge-runtime-state.js'));
    const backend = createSimbridgeRuntimeState();
    const runtime = page(); runtime.api.boot();
    runtime.requests.find(request => request.url.startsWith('/api/toolbar/bootstrap')).succeed(); runtime.sockets[0].onopen();
    const broadcast = message => {
      rememberReplayMessage(backend, message);
      if (!runtime.sockets.at(-1).closed) runtime.api.receive(message);
    };
    broadcast(aircraftProfile());
    // Live flightTime carries startedAt, without active/flightId fields.
    broadcast({ type: 'flightTime', startedAt: '2026-09-21T01:00:00Z', elapsedHms: '01:12:34' });
    if (mode === 'hidden-before-final-result') broadcast({ type: 'landing', final: false, grade: 'GOOD' });
    runtime.api.setVisible(false); runtime.timer.advance(20001);
    assert.equal(runtime.sockets[0].closed, true);
    broadcast({ type: 'landing', final: true, vs: -650, grade: 'HARD', runwayExcursion: true });
    broadcast({ type: 'ultimateStabilityScore', score: 45, verdict: 'unstable' });
    broadcast({ type: 'flightViolation', event: 'start', label: 'Stall', severity: 'critical', timestamp_ms: 1234 });
    const target = mode === 'opened-after-touchdown' ? page() : runtime;
    if (target !== runtime) target.api.boot(); else target.api.setVisible(true);
    target.requests.findLast(request => request.url.startsWith('/api/toolbar/bootstrap')).succeed(); target.sockets.at(-1).onopen();
    const subscriptions = new Set(new URL(target.sockets.at(-1).url).searchParams.get('subscribe').split(','));
    for (let repeat = 0; repeat < 2; repeat++) {
      for (const message of getReplayMessages(backend, subscriptions)) target.api.receive(message);
      assert.equal(target.api.state.landing?.final, true);
      assert.equal(target.api.state.landing?.grade, 'HARD');
      assert.equal(target.api.state.landing?.ultimateStability.score, 45);
      assert.equal(target.api.state.cautions.length, 1);
      const rendered = target.document.getElementById('tab-flight').text();
      for (const text of ['HARD', 'Runway excursion', '45%', 'Stall']) assert.ok(rendered.includes(text), text);
    }
  });
}

function read(relativePath) {
  return fs.readFileSync(path.join(ROOT, relativePath), 'utf8');
}

test('toolbar refreshes voice commands on matching capability updates, including SDK loss and recovery', () => {
  const vm = require('node:vm');
  // Run the shipped message handler; rendering is outside this protocol test.
  const source = read('frontend/toolbar/toolbar.js').replace(/\}\)\(\);\s*$/, `
    renderFlight = renderVoice = renderTabs = function () {};
    globalThis.panel = { receive: handleMessage, state: state, subscriptions: SUBSCRIPTION };
  })();`);
  const context = { window: { localStorage: null }, document: { readyState: 'loading', addEventListener() {} },
    FlightFabricToolbarTaxi: { createTaxiPanel() { return { update() {}, reset() {} }; } },
    setTimeout() {}, clearTimeout() {}, FlightFabricToolbarPresets: { createPresetPanel() { return { update() {}, reset() {} }; } } };
  vm.runInNewContext(source, context);
  const { panel } = context;
  const profile = { _profileKey: 'bundled/msfs/pmdg-737', profileRevision: 4 };
  const empty = { aircraftCommands: { commands: [] } };
  const ready = { aircraftCommands: { commands: [{ id: 'systems.apu.start', speech: { patterns: ['start apu'] } }] } };
  panel.receive({ type: 'aircraftProfile', profile, controlCapabilities: empty });
  const update = { type: 'dataSources', profileKey: profile._profileKey, profileRevision: 4, controlCapabilities: ready };
  panel.receive(update);
  assert.equal(panel.state.commands.length, 1, 'SDK becomes ready without a profile replay');
  assert.ok(panel.subscriptions.includes('dataSources'));
  for (const stale of [{ profileKey: 'another-aircraft' }, { profileRevision: 3 }, { profileRevision: undefined }]) {
    panel.receive({ ...update, ...stale, controlCapabilities: empty });
    assert.equal(panel.state.commands.length, 1, 'stale or unidentified source updates are ignored');
  }
  panel.receive({ ...update, controlCapabilities: empty });
  assert.equal(panel.state.commands.length, 0, 'SDK loss clears commands');
  panel.receive(update);
  assert.equal(panel.state.commands.length, 1, 'SDK recovery restores commands');
});

// ---------------------------------------------------------------- SPB format

test('SPB keystream and string obfuscation match the recovered format', () => {
  assert.deepEqual([...spb.keystream(10)], [42, 7, 43, 49, 50, 92, 99, 142, 191, 241]);
  assert.equal(spb.encodeString('InGamePanels').toString('hex'), '63696c505f3933efd1943ec648');
  assert.equal(spb.decodeString(Buffer.from('63696c505f3933efd1943ec648', 'hex')), 'InGamePanels');
  assert.throws(() => spb.encodeString('caf\u00e9'), /printable ASCII/);
});

test('SPB encoder round-trips the toolbar definition and preserves attribute order', () => {
  const definition = buildPackage.panelDefinition();
  const compiled = spb.encodeInGamePanelsDocument(definition);
  const decoded = spb.decodeInGamePanelsDocument(compiled);
  assert.equal(decoded.filename, definition.filename);
  assert.deepEqual(decoded.version, [1, 0]);
  assert.deepEqual(decoded.panel, definition.panel);
  assert.deepEqual(decoded.attributeOrder, spb.PANEL_ATTRIBUTE_ORDER);
  assert.equal(decoded.panel.id, contract.PANEL_ID);
  assert.equal(decoded.panel.url, contract.PANEL_URL);
  assert.equal(decoded.panel.icon, contract.PANEL_ICON_ID);

  const reordered = spb.encodeInGamePanelsDocument({
    ...definition,
    attributeOrder: ['id', 'name', 'url', 'icon', 'resizeDirections', 'minWidth', 'minHeight', 'defaultWidth', 'defaultHeight', 'defaultTop', 'defaultRight', 'buttonVisible'],
  });
  assert.notEqual(reordered.toString('hex'), compiled.toString('hex'));
  assert.deepEqual(spb.decodeInGamePanelsDocument(reordered).panel, definition.panel);
});

test('SPB decoder rejects truncated and foreign documents', () => {
  const compiled = spb.encodeInGamePanelsDocument(buildPackage.panelDefinition());
  assert.throws(() => spb.decodeInGamePanelsDocument(compiled.subarray(0, compiled.length - 3)), /overruns|truncated|terminator/);
  assert.throws(() => spb.decodeInGamePanelsDocument(Buffer.from('not an spb file')), /not an SPB/);
});

// ---------------------------------------------------------------- assembled package

test('committed toolbar matches its independent release and verified payload', () => {
  assert.deepEqual(buildPackage.check(), []);
  assert.equal(needsUpdate(PACKAGE_VERSION), false);
  const digest = require('node:crypto').createHash('sha256');
  for (const file of contract.PACKAGE_PAYLOAD_FILES) digest.update(file).update(fs.readFileSync(path.join(PACKAGE_DIR, file)));
  assert.equal(digest.digest('hex'), contract.PACKAGE_PAYLOAD_SHA256, 'review package changes and loader compatibility before updating the fingerprint');
});

test('toolbar layout sizes survive fresh checkouts with Windows and Unix line-ending settings', (t) => {
  const root = makeTempRoot(t);
  const source = path.join(root, 'source');
  const packagePath = 'msfs-toolbar-panel/package';
  fs.mkdirSync(source);
  fs.copyFileSync(path.join(ROOT, '.gitattributes'), path.join(source, '.gitattributes'));
  fs.cpSync(PACKAGE_DIR, path.join(source, packagePath), { recursive: true });
  fs.writeFileSync(path.join(source, 'line-endings.txt'), 'probe\n');
  const git = (...args) => execFileSync('git', args, {
    cwd: source, stdio: 'pipe', windowsHide: true,
  });
  git('init');
  git('config', 'core.autocrlf', 'false');
  git('add', '.');
  git('-c', 'user.name=FlightFabric test', '-c', 'user.email=fixture@example.invalid',
    '-c', 'commit.gpgSign=false', 'commit', '-m', 'Toolbar fixture');
  for (const autocrlf of ['true', 'false']) {
    const checkout = path.join(root, `checkout-${autocrlf}`);
    git('clone', '--no-hardlinks', '--config', `core.autocrlf=${autocrlf}`, source, checkout);
    assert.equal(fs.readFileSync(path.join(checkout, 'line-endings.txt'), 'utf8'),
      autocrlf === 'true' ? 'probe\r\n' : 'probe\n', 'fixture actually applies the requested checkout conversion');
    const layout = JSON.parse(fs.readFileSync(path.join(checkout, packagePath, 'layout.json'), 'utf8'));
    for (const entry of layout.content) {
      const file = path.join(checkout, packagePath, ...entry.path.split('/'));
      assert.equal(fs.statSync(file).size, entry.size, `autocrlf=${autocrlf}: ${entry.path}`);
    }
  }
});

test('assembled package carries exactly the contract payload with matching layout sizes', () => {
  const layout = JSON.parse(fs.readFileSync(path.join(PACKAGE_DIR, 'layout.json'), 'utf8'));
  assert.deepEqual(layout.content.map((entry) => entry.path), [...contract.PACKAGE_PAYLOAD_FILES]);
  for (const entry of layout.content) {
    const stat = fs.statSync(path.join(PACKAGE_DIR, ...entry.path.split('/')));
    assert.equal(stat.size, entry.size, `${entry.path} size`);
    assert.equal(typeof entry.date, 'number');
  }
  const layoutText = fs.readFileSync(path.join(PACKAGE_DIR, 'layout.json'), 'utf8');
  assert.match(layoutText, /"date": \d{18}\n/, 'FILETIME dates are emitted as exact integers');

  const manifest = JSON.parse(fs.readFileSync(path.join(PACKAGE_DIR, 'manifest.json'), 'utf8'));
  assert.equal(manifest.title, 'FlightFabric Toolbar');
  assert.equal(manifest.creator, 'FlightFabric');
  assert.equal(manifest.manufacturer, 'FlightFabric');
  assert.equal(manifest.content_type, 'MISC');
  assert.equal(manifest.package_order_hint, 'CUSTOM_INSTRUMENT');
  assert.equal(manifest.package_version, PACKAGE_VERSION);
  assert.equal(manifest.total_package_size, String(layout.content.reduce((sum, entry) => sum + entry.size, 0)).padStart(20, '0'));
  assert.ok(contract.isOwnedManifest(manifest));
});

test('assembled package loader is simulator-safe and references its own files', () => {
  const html = fs.readFileSync(path.join(PACKAGE_DIR, 'html_ui', 'InGamePanels', 'FlightFabric', 'FlightFabric.html'), 'utf8');
  const js = fs.readFileSync(path.join(PACKAGE_DIR, 'html_ui', 'InGamePanels', 'FlightFabric', 'FlightFabric.js'), 'utf8');
  const config = fs.readFileSync(path.join(PACKAGE_DIR, ...contract.CONFIG_FILE.split('/')), 'utf8');
  assert.match(html, new RegExp(`panel-id="${contract.PANEL_ID}"`));
  assert.match(html, /src="FlightFabric\.config\.js"/);
  assert.match(html, /src="FlightFabric\.js"/);
  assert.match(html, /<link\s+rel="import"\s+href="\/templates\/NewPushButton\/NewPushButton\.html"\s*\/>/, 'native header actions require the icon-button component');
  assert.match(html, /\/templates\/ingameUi\/ingameUi\.html/);
  assert.match(js, /customElements\.define\("flightfabric-panel"/);
  assert.match(js, /checkAutoload\(\);/);
  assert.match(js, /"\/toolbar\/\?wsPort="/);
  assert.match(js, /event\.origin !== this\.origin/, 'loader accepts page messages only from the exact loopback origin');
  assert.match(js, /event\.source !== this\.iframe\.contentWindow/, 'loader accepts page messages only from its own iframe');
  for (const source of [html, js, config]) {
    assert.doesNotMatch(source, /[^\x09\x0a\x0d\x20-\x7e]/, 'simulator files stay ASCII');
    assert.doesNotMatch(source, /\?\.[a-zA-Z(\[]|\?\?/, 'no optional chaining or nullish coalescing for Coherent GT');
  }
  assert.ok(config.includes(contract.HTTP_PORT_PLACEHOLDER) && config.includes(contract.WS_PORT_PLACEHOLDER));
  const icon2024 = fs.readFileSync(path.join(PACKAGE_DIR, 'html_ui', 'icons', 'toolbar', `${contract.PANEL_ICON_ID}.svg`));
  const iconLegacy = fs.readFileSync(path.join(PACKAGE_DIR, 'html_ui', 'Textures', 'Menu', 'toolbar', `${contract.PANEL_ICON_ID}.svg`));
  assert.ok(icon2024.equals(iconLegacy), 'both toolbar icon lookups ship the same file');
});

test('native toolbar brand mark uses closed filled contours that tolerate forced fills', () => {
  const { renderToolbarIcon } = require('../../msfs-toolbar-panel/tools/toolbar-icon');
  const svg = renderToolbarIcon();
  assert.doesNotMatch(svg, /\b(?:stroke|transform|style|fill-rule)=|<(?:g|defs|mask|clipPath|image|use|text)\b|NaN|Infinity/);
  const paths = [...svg.matchAll(/<path d="([^"]+)" fill="#ffffff" \/>/g)];
  assert.ok(paths.length > 1, 'brand silhouette includes the orbits and flight trail');
  for (const [, data] of paths) {
    assert.match(data, /^M[\d. -]+(?:L[\d. -]+)+Z$/, 'each part is a single solid contour, without holes or open arcs');
    const coordinates = data.match(/-?\d+(?:\.\d+)?/g).map(Number);
    assert.ok(coordinates.every(value => value >= 0 && value <= 64), 'all contours remain inside the native viewBox');
    assert.equal(coordinates.length % 2, 0);
  }
});

test('toolbar HTML minimum dimensions use the compiled panel geometry units', () => {
  const html = read('msfs-toolbar-panel/package/html_ui/InGamePanels/FlightFabric/FlightFabric.html');
  const { panel } = buildPackage.panelDefinition();
  // Native ingame-ui multiplies both attributes by virtualHeight / 100.
  // Pixel-like values here briefly create an oversized frame before setup
  // replaces them with the compiled definition's dimensions.
  assert.equal(Number(/\bmin-width="([\d.]+)"/.exec(html)?.[1]), panel.minWidth);
  assert.equal(Number(/\bmin-height="([\d.]+)"/.exec(html)?.[1]), panel.minHeight);
});

test('package contract config rendering substitutes and parses ports', () => {
  const template = contract.renderConfigTemplate(PACKAGE_VERSION);
  const configured = contract.substituteConfigPorts(template, { httpPort: 8101, wsPort: 8100 });
  assert.doesNotMatch(configured, /__FF_/);
  assert.deepEqual(contract.parseConfigSource(configured), { httpPort: 8101, wsPort: 8100, packageVersion: PACKAGE_VERSION });
  assert.equal(contract.parseConfigSource(template), null);
  assert.equal(contract.parseConfigSource('window.SOMETHING_ELSE = {}'), null);
  assert.throws(() => contract.substituteConfigPorts(template, { httpPort: 80, wsPort: 8100 }), /1024 through 65535/);
  assert.throws(() => contract.substituteConfigPorts(template, { httpPort: 8100, wsPort: 8100 }), /must differ/);
  assert.throws(() => contract.substituteConfigPorts('no placeholders', { httpPort: 8101, wsPort: 8100 }), /placeholders/);
  assert.throws(() => contract.buildLayout([{ path: 'evil.exe', size: 1, mtimeMs: 0 }]), /Unexpected/);
  assert.equal(contract.toFileTime(0), '116444736000000000');
});

// ---------------------------------------------------------------- installer

function makeTempRoot(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-toolbar-installer-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function makeInstaller(t, overrides = {}) {
  const root = makeTempRoot(t);
  const community = path.join(root, 'Packages', 'Community');
  const community2024 = path.join(root, 'Packages', 'Community2024');
  fs.mkdirSync(community, { recursive: true });
  fs.mkdirSync(community2024, { recursive: true });
  const ports = { httpPort: 8101, wsPort: 8100 };
  const entry = {
    id: 'msfs2024-steam',
    label: 'MSFS 2024 - Steam',
    found: true,
    localCache: root,
    packagesFolder: path.join(root, 'Packages'),
    communityFolder: community,
    community2024Folder: community2024,
    preferredCommunityFolder: community2024,
    officialFolder: null,
  };
  const installer = createToolbarPanelInstaller({
    detectInstalls: () => [entry, { id: 'msfs2020-steam', label: 'MSFS 2020 - Steam', found: true, communityFolder: community }],
    resolveSourceDir: () => PACKAGE_DIR,
    getPorts: () => ports,
    ...overrides,
  });
  return { installer, community, community2024, ports, entry, target: path.join(community, contract.PACKAGE_DIRECTORY_NAME) };
}

function statusFor(installer, installId = 'msfs2024-steam') {
  const status = installer.getStatus();
  assert.equal(status.ok, true, status.error);
  return status.installs.find((install) => install.installId === installId);
}

test('installer reports not_installed, installs a configured copy, then reports installed', (t) => {
  const { installer, target, ports } = makeInstaller(t);
  const before = statusFor(installer);
  assert.equal(before.status, STATUS.NOT_INSTALLED);
  assert.equal(before.canInstall, true);
  assert.equal(installer.getStatus().installs.some((install) => install.installId === 'msfs2020-steam'), false, 'MSFS 2020 is never offered');

  const result = installer.install('msfs2024-steam');
  assert.equal(result.ok, true, result.error);
  assert.equal(result.status, STATUS.INSTALLED);
  assert.equal(result.restartRequired, true);

  const config = contract.parseConfigSource(fs.readFileSync(path.join(target, ...contract.CONFIG_FILE.split('/')), 'utf8'));
  assert.deepEqual(config, { httpPort: ports.httpPort, wsPort: ports.wsPort, packageVersion: PACKAGE_VERSION });
  const layout = JSON.parse(fs.readFileSync(path.join(target, 'layout.json'), 'utf8'));
  for (const entry of layout.content) {
    assert.equal(fs.statSync(path.join(target, ...entry.path.split('/'))).size, entry.size, `installed ${entry.path} size`);
  }
  const after = statusFor(installer);
  assert.equal(after.status, STATUS.INSTALLED);
  assert.equal(after.installedVersion, PACKAGE_VERSION);
  assert.deepEqual(after.installedPorts, ports);
  assert.equal(fs.readdirSync(path.dirname(target)).filter((name) => name.startsWith('.flightfabric-toolbar-staging-')).length, 0, 'staging directory removed');
});

test('installer refuses unsupported ids and unknown installs without touching disk', (t) => {
  const { installer, community } = makeInstaller(t);
  for (const id of ['msfs2020-steam', '../evil', '', null, 'msfs2024-other']) {
    const result = installer.install(id);
    assert.equal(result.ok, false);
    assert.equal(result.code, 'unsupported_install', String(id));
    const removal = installer.uninstall(id);
    assert.equal(removal.ok, false);
    assert.equal(removal.code, 'unsupported_install', String(id));
  }
  assert.deepEqual(fs.readdirSync(community), []);
});

test('installer classifies port changes, version changes and damaged copies', (t) => {
  const state = { ports: { httpPort: 8101, wsPort: 8100 } };
  const { installer, target } = makeInstaller(t, { getPorts: () => state.ports });
  assert.equal(installer.install('msfs2024-steam').ok, true);

  state.ports = { httpPort: 9001, wsPort: 9000 };
  assert.equal(statusFor(installer).status, STATUS.CONFIGURATION_UPDATE_REQUIRED);
  assert.equal(installer.install('msfs2024-steam').ok, true);
  assert.equal(statusFor(installer).status, STATUS.INSTALLED);

  const manifestPath = path.join(target, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  fs.writeFileSync(manifestPath, JSON.stringify({ ...manifest, package_version: '0.0.1' }));
  assert.equal(statusFor(installer).status, STATUS.REPAIR_REQUIRED, 'mixed manifest and loader versions need repair');

  fs.unlinkSync(path.join(target, ...contract.SPB_FILE.split('/')));
  const damaged = statusFor(installer);
  assert.equal(damaged.status, STATUS.REPAIR_REQUIRED);
  assert.ok(damaged.problems.some((problem) => problem.includes(contract.SPB_FILE)));
  assert.equal(installer.install('msfs2024-steam').ok, true, 'repair reinstalls a damaged owned copy');
  assert.equal(statusFor(installer).status, STATUS.INSTALLED);
});

test('only incompatible loaders request an update and discovery never replaces a package', (t) => {
  const { installer, target, ports, entry } = makeInstaller(t);
  assert.equal(installer.install(entry.id).ok, true);
  const manifest = path.join(target, contract.MANIFEST_FILE);
  const config = path.join(target, contract.CONFIG_FILE);
  const layout = path.join(target, contract.LAYOUT_FILE);
  for (const [version, expected] of [
    ['0.10.2', STATUS.UPDATE_AVAILABLE], [minimumVersion, STATUS.INSTALLED],
    ['0.13.3', STATUS.INSTALLED], [PACKAGE_VERSION, STATUS.INSTALLED], ['1.0.0', STATUS.INSTALLED],
  ]) {
    fs.writeFileSync(manifest, JSON.stringify({ ...JSON.parse(fs.readFileSync(manifest)), package_version: version }));
    const text = contract.substituteConfigPorts(contract.renderConfigTemplate(version), ports);
    fs.writeFileSync(config, text);
    const listing = JSON.parse(fs.readFileSync(layout));
    listing.content.find(file => file.path === contract.CONFIG_FILE).size = Buffer.byteLength(text);
    fs.writeFileSync(layout, JSON.stringify(listing));
    assert.equal(statusFor(installer).status, expected, version);
    assert.equal(fs.readFileSync(config, 'utf8'), text, 'the check was read-only');
  }
  assert.equal(installer.uninstall(entry.id).removed, true);
  assert.equal(statusFor(installer).status, STATUS.NOT_INSTALLED);
  assert.equal(fs.existsSync(target), false, 'a removed toolbar stays removed');
});

test('unexpected files in either folder block replacement and removal before changing the other copy', (t) => {
  const { installer, entry, target, community2024, ports } = makeInstaller(t);
  assert.equal(installer.install(entry.id).ok, true);
  const secondary = path.join(community2024, contract.PACKAGE_DIRECTORY_NAME);
  fs.cpSync(target, secondary, { recursive: true });
  const before = fs.readFileSync(path.join(target, contract.CONFIG_FILE));
  ports.wsPort = 9100;
  for (const folder of [target, secondary]) {
    const extra = path.join(folder, 'html_ui', 'notes.txt');
    fs.writeFileSync(extra, 'my notes');
    const status = statusFor(installer);
    assert.equal(status.status, STATUS.BLOCKED);
    assert.equal(status.canInstall, false);
    assert.match(status.problems.join(' '), /notes.txt/);
    assert.equal(installer.install(entry.id).code, 'unsafe_package');
    assert.equal(installer.uninstall(entry.id).code, 'unsafe_package');
    assert.equal(fs.readFileSync(extra, 'utf8'), 'my notes');
    for (const dir of [target, secondary]) assert.deepEqual(fs.readFileSync(path.join(dir, contract.CONFIG_FILE)), before);
    fs.unlinkSync(extra);
  }
  assert.equal(installer.install(entry.id).ok, true, 'manual retry succeeds after moving the files');
  assert.equal(fs.existsSync(secondary), false);
});

test('a changed bundled loader never replaces a working toolbar', (t) => {
  const source = path.join(makeTempRoot(t), 'toolbar');
  fs.cpSync(PACKAGE_DIR, source, { recursive: true });
  const { installer, target, entry, community } = makeInstaller(t, { resolveSourceDir: () => source });
  assert.equal(installer.install(entry.id).ok, true);
  const loader = contract.PACKAGE_PAYLOAD_FILES.find(file => file.endsWith('FlightFabric.js'));
  const original = fs.readFileSync(path.join(target, loader));
  const altered = Buffer.from(original);
  altered[0] ^= 1;
  fs.writeFileSync(path.join(source, loader), altered);
  assert.equal(installer.install(entry.id).code, 'source_invalid');
  assert.deepEqual(fs.readFileSync(path.join(target, loader)), original);
  assert.deepEqual(fs.readdirSync(community), [contract.PACKAGE_DIRECTORY_NAME]);
});

test('layout entries never supply filesystem paths and malformed metadata can be repaired', (t) => {
  const { installer, target, entry, community } = makeInstaller(t);
  assert.equal(installer.install(entry.id).ok, true);
  const layout = path.join(target, contract.LAYOUT_FILE);
  const listing = JSON.parse(fs.readFileSync(layout));
  listing.content[0].path = '../fixture.txt';
  fs.writeFileSync(layout, JSON.stringify(listing));
  const sibling = path.join(community, 'fixture.txt');
  fs.writeFileSync(sibling, 'keep');
  const stat = fs.lstatSync;
  let checkedSibling = false;
  const probe = t.mock.method(fs, 'lstatSync', (file, ...args) => {
    if (file === sibling) checkedSibling = true;
    return stat(file, ...args);
  });
  assert.equal(statusFor(installer).status, STATUS.REPAIR_REQUIRED);
  assert.equal(checkedSibling, false);
  probe.mock.restore();
  assert.equal(installer.install(entry.id).ok, true);
  assert.equal(fs.readFileSync(sibling, 'utf8'), 'keep');
  assert.equal(statusFor(installer).status, STATUS.INSTALLED);
});

test('installer never replaces or removes a same-name folder it does not own', (t) => {
  const { installer, target } = makeInstaller(t);
  fs.mkdirSync(target, { recursive: true });
  fs.writeFileSync(path.join(target, 'manifest.json'), JSON.stringify({ title: 'Somebody Else Toolbar', creator: 'Other' }));
  fs.writeFileSync(path.join(target, 'keep.txt'), 'keep');

  const status = statusFor(installer);
  assert.equal(status.status, STATUS.FOREIGN_PACKAGE);
  assert.equal(status.canInstall, false);
  const install = installer.install('msfs2024-steam');
  assert.equal(install.ok, false);
  assert.equal(install.code, 'foreign_package');
  const uninstall = installer.uninstall('msfs2024-steam');
  assert.equal(uninstall.ok, false);
  assert.equal(uninstall.code, 'foreign_package');
  assert.equal(fs.readFileSync(path.join(target, 'keep.txt'), 'utf8'), 'keep');
});

test('installer refuses a linked target directory', (t) => {
  const { installer, target, community } = makeInstaller(t);
  const elsewhere = path.join(community, '..', 'elsewhere');
  fs.mkdirSync(elsewhere, { recursive: true });
  fs.writeFileSync(path.join(elsewhere, 'manifest.json'), JSON.stringify({ title: 'FlightFabric Toolbar', creator: 'FlightFabric' }));
  try {
    fs.symlinkSync(elsewhere, target, 'junction');
  } catch {
    t.skip('directory links are not available on this machine');
    return;
  }
  assert.equal(statusFor(installer).status, STATUS.FOREIGN_PACKAGE);
  const install = installer.install('msfs2024-steam');
  assert.equal(install.ok, false);
  assert.equal(install.code, 'foreign_package');
  const uninstall = installer.uninstall('msfs2024-steam');
  assert.equal(uninstall.ok, false);
  assert.ok(fs.existsSync(path.join(elsewhere, 'manifest.json')), 'link target untouched');
});

test('uninstall preserves a same-name folder with a missing or invalid manifest', (t) => {
  const { installer, target } = makeInstaller(t);
  fs.mkdirSync(target);
  const preserved = path.join(target, 'keep.txt');
  fs.writeFileSync(preserved, 'unrelated files');
  for (const manifest of [null, '{invalid json']) {
    if (manifest !== null) fs.writeFileSync(path.join(target, 'manifest.json'), manifest);
    const result = installer.uninstall('msfs2024-steam');
    assert.equal(result.ok, false);
    assert.equal(result.code, 'foreign_package');
    assert.equal(fs.readFileSync(preserved, 'utf8'), 'unrelated files');
  }
});

test('uninstall refuses a junction nested in an owned package without touching the other add-on', (t) => {
  const { installer, target, community } = makeInstaller(t);
  assert.equal(installer.install('msfs2024-steam').ok, true);
  const otherAddon = path.join(community, 'another-addon');
  fs.mkdirSync(otherAddon);
  fs.writeFileSync(path.join(otherAddon, 'keep.txt'), 'other add-on');
  fs.symlinkSync(otherAddon, path.join(target, 'redirected'), process.platform === 'win32' ? 'junction' : 'dir');

  const result = installer.uninstall('msfs2024-steam');
  assert.equal(result.ok, false);
  assert.equal(result.code, 'unsafe_package');
  assert.equal(fs.readFileSync(path.join(otherAddon, 'keep.txt'), 'utf8'), 'other add-on');
  assert.ok(fs.existsSync(path.join(target, 'manifest.json')), 'refuses the package before deleting its files');
});

test('without a trusted confirmation handler a redirected Community root stays blocked', (t) => {
  const { installer, target, community, entry } = makeInstaller(t);
  assert.equal(installer.install('msfs2024-steam').ok, true);
  const redirected = path.join(path.dirname(community), 'LinkedCommunity');
  fs.symlinkSync(community, redirected, process.platform === 'win32' ? 'junction' : 'dir');
  entry.communityFolder = redirected;

  assert.equal(statusFor(installer).status, STATUS.BLOCKED);
  const result = installer.uninstall('msfs2024-steam');
  assert.equal(result.ok, false);
  assert.equal(result.code, 'unsafe_directory');
  assert.ok(fs.existsSync(path.join(target, 'manifest.json')), 'the redirected package remains untouched');
});

const directoryLink = process.platform === 'win32' ? 'junction' : 'dir';

function makeDetectedSteamInstaller(t, overrides = {}) {
  const roaming = makeTempRoot(t);
  const cache = path.join(roaming, 'Microsoft Flight Simulator 2024');
  fs.mkdirSync(cache);
  const fixture = makeInstaller(t, {
    detectInstalls: () => detectMsfsInstalls({ APPDATA: roaming }),
    ...overrides,
  });
  fs.writeFileSync(path.join(cache, 'UserCfg.opt'), 'InstalledPackagesPath "' + fixture.entry.packagesFolder + '"');
  return fixture;
}

for (const edition of ['steam', 'store']) {
  test('an offline configured drive never redirects toolbar changes to the default ' + edition + ' folder', async (t) => {
    const local = makeTempRoot(t);
    const cache = edition === 'store'
      ? path.join(local, 'Packages', 'Microsoft.Limitless_8wekyb3d8bbwe', 'LocalCache')
      : path.join(local, 'Microsoft Flight Simulator 2024');
    const env = edition === 'store' ? { LOCALAPPDATA: local } : { APPDATA: local };
    const { installer, entry, target, ports } = makeInstaller(t, { detectInstalls: () => detectMsfsInstalls(env) });
    const id = 'msfs2024-' + edition;
    const fallback = path.join(cache, 'Packages', 'Community');
    fs.mkdirSync(fallback, { recursive: true });
    // A previous installation left a perfectly valid copy in the old location.
    const old = await installer.install(id);
    assert.equal(old.installedPath, path.join(fallback, contract.PACKAGE_DIRECTORY_NAME));
    const previous = fs.readFileSync(path.join(old.installedPath, contract.CONFIG_FILE));
    const cfg = path.join(cache, 'UserCfg.opt');
    const prefix = edition === 'store' ? '\uFEFF  ' : '';
    fs.writeFileSync(cfg, prefix + 'InstalledPackagesPath "' + entry.packagesFolder + '"\r\n');
    ports.httpPort++;
    assert.equal((await installer.install(id)).installedPath, target);
    assert.equal(statusFor(installer, id).status, STATUS.INSTALLED);
    const offline = entry.packagesFolder + '-disconnected';
    fs.renameSync(entry.packagesFolder, offline);
    // Simulate disconnect between the last successful status and a button press.
    for (const action of ['install', 'uninstall']) {
      const result = await installer[action](id);
      assert.equal(result.code, 'packages_unavailable');
      assert.match(result.error, /reconnect/i);
    }
    const blocked = statusFor(installer, id);
    assert.equal(blocked.status, STATUS.BLOCKED);
    assert.equal(blocked.canInstall, false);
    assert.equal(blocked.communityFolder, null);
    assert.match(blocked.problems[0], /Check again/);
    assert.deepEqual(fs.readFileSync(path.join(old.installedPath, contract.CONFIG_FILE)), previous);
    fs.renameSync(offline, entry.packagesFolder);
    assert.equal(statusFor(installer, id).communityFolder, entry.communityFolder);
    assert.equal((await installer.uninstall(id)).removed, true);
    assert.ok(!fs.existsSync(target));
    assert.deepEqual(fs.readFileSync(path.join(old.installedPath, contract.CONFIG_FILE)), previous);
  });
}

test('only an absent packages setting permits default discovery when UserCfg.opt exists', (t) => {
  const roaming = makeTempRoot(t);
  const cache = path.join(roaming, 'Microsoft Flight Simulator 2024');
  const cfg = path.join(cache, 'UserCfg.opt');
  const fallback = path.join(cache, 'Packages', 'Community');
  fs.mkdirSync(fallback, { recursive: true });
  const { installer, entry } = makeInstaller(t, { detectInstalls: () => detectMsfsInstalls({ APPDATA: roaming }) });
  fs.writeFileSync(cfg, 'Version 1\r\n');
  assert.equal(statusFor(installer).communityFolder, fallback);
  for (const content of ['InstalledPackagesPath "relative"', 'InstalledPackagesPath "incomplete',
    ' '.repeat(65536) + '\nInstalledPackagesPath "' + entry.packagesFolder + '"']) {
    fs.writeFileSync(cfg, content);
    assert.equal(statusFor(installer).status, STATUS.BLOCKED);
    assert.equal(installer.install(entry.id).ok, false);
  }
  fs.unlinkSync(cfg);
  fs.mkdirSync(cfg);
  assert.equal(statusFor(installer).status, STATUS.BLOCKED);
  assert.equal(installer.uninstall(entry.id).ok, false);
  assert.deepEqual(fs.readdirSync(fallback), []);
});

test('Windows manifest capitalization still requires the same single owned file', (t) => {
  const { installer, entry, target } = makeInstaller(t);
  assert.ok(installer.install(entry.id).ok);
  const manifest = path.join(target, 'manifest.json');
  const capitalized = path.join(target, 'Manifest.json');
  fs.renameSync(manifest, capitalized);
  if (!fs.existsSync(manifest)) {
    // On a case-sensitive volume the names can identify two different files.
    fs.copyFileSync(capitalized, manifest);
    assert.equal(installer.uninstall(entry.id).code, 'unsafe_package');
    assert.ok(fs.existsSync(capitalized));
    return;
  }
  assert.equal(statusFor(installer).status, STATUS.INSTALLED);
  fs.unlinkSync(path.join(target, 'layout.json'));
  assert.equal(installer.install(entry.id).ok, true);
  fs.renameSync(manifest, capitalized);
  const other = path.join(path.dirname(target), 'shared-manifest.json');
  fs.linkSync(capitalized, other);
  assert.equal(installer.uninstall(entry.id).code, 'unsafe_package');
  fs.unlinkSync(other);
  fs.writeFileSync(capitalized, '{}');
  assert.equal(installer.install(entry.id).code, 'foreign_package');
  assert.equal(installer.uninstall(entry.id).code, 'foreign_package');
  fs.writeFileSync(capitalized, JSON.stringify(contract.PACKAGE_IDENTITY));
  assert.equal(installer.uninstall(entry.id).removed, true);
});

test('desktop.ini is saved as inactive data on repair, duplicate cleanup and removal', (t) => {
  const { installer, entry, target, community, community2024 } = makeInstaller(t);
  assert.ok(installer.install(entry.id).ok);
  const secondary = path.join(community2024, contract.PACKAGE_DIRECTORY_NAME);
  fs.cpSync(target, secondary, { recursive: true });
  const metadata = path.join(target, 'desktop.ini');
  fs.writeFileSync(metadata, 'primary settings');
  fs.writeFileSync(path.join(target, 'html_ui', 'Desktop.ini'), 'nested settings');
  fs.writeFileSync(path.join(secondary, 'desktop.ini'), 'secondary settings');
  assert.equal(statusFor(installer).status, STATUS.DUPLICATE);
  fs.unlinkSync(path.join(target, 'layout.json'));
  assert.equal(statusFor(installer).status, STATUS.REPAIR_REQUIRED);
  const repair = installer.install(entry.id);
  assert.ok(repair.ok, repair.error);
  assert.equal(statusFor(installer).status, STATUS.INSTALLED);
  assert.ok(!fs.existsSync(metadata) && !fs.existsSync(secondary));
  assert.deepEqual(repair.metadataBackups.map(dir => path.dirname(dir)), [community, community2024]);
  const saved = result => result.metadataBackups.flatMap(dir => fs.readdirSync(dir).map(name => {
    assert.match(name, /\.bak$/);
    return fs.readFileSync(path.join(dir, name), 'utf8');
  })).sort();
  assert.deepEqual(saved(repair), ['nested settings', 'primary settings', 'secondary settings']);
  fs.writeFileSync(metadata, 'remove settings');
  const removal = installer.uninstall(entry.id);
  assert.equal(removal.removed, true);
  assert.deepEqual(saved(removal), ['remove settings']);
  assert.ok(!fs.existsSync(target));
  assert.ok(installer.install(entry.id).ok);
  assert.deepEqual(saved(removal), ['remove settings']);
});

test('desktop.ini cannot authorize links, unknown content, or a folder without an owned manifest', (t) => {
  const { installer, entry, target, community } = makeInstaller(t);
  fs.mkdirSync(target);
  const file = path.join(target, 'desktop.ini');
  fs.writeFileSync(file, 'preserve');
  assert.equal(installer.install(entry.id).code, 'foreign_package');
  fs.writeFileSync(path.join(target, 'manifest.json'), JSON.stringify(contract.PACKAGE_IDENTITY));
  const neighbor = path.join(community, 'other-addon');
  fs.mkdirSync(neighbor);
  const original = path.join(neighbor, 'settings');
  fs.linkSync(file, original);
  const blocked = () => {
    assert.equal(installer.install(entry.id).code, 'unsafe_package');
    assert.equal(installer.uninstall(entry.id).code, 'unsafe_package');
    assert.equal(fs.readFileSync(original, 'utf8'), 'preserve');
    assert.equal(fs.readdirSync(community).length, 2);
  };
  blocked();
  fs.unlinkSync(file);
  fs.symlinkSync(neighbor, file, directoryLink);
  blocked();
  fs.unlinkSync(file);
  fs.writeFileSync(file, 'keep');
  fs.writeFileSync(file + '.txt', 'extra');
  blocked();
  assert.equal(fs.readFileSync(file, 'utf8'), 'keep');
});

test('a locked desktop.ini stops removal and leaves the previous settings recoverable after a repair', (t) => {
  const { installer, entry, target, community } = makeInstaller(t);
  assert.ok(installer.install(entry.id).ok);
  const file = path.join(target, 'desktop.ini');
  fs.writeFileSync(file, 'my settings');
  const rename = fs.renameSync;
  const lock = t.mock.method(fs, 'renameSync', (from, to) => {
    if (path.basename(from) === 'desktop.ini') throw Object.assign(new Error('file locked'), { code: 'EBUSY' });
    return rename(from, to);
  });
  const removal = installer.uninstall(entry.id);
  assert.equal(removal.ok, false);
  assert.equal(statusFor(installer).status, STATUS.INSTALLED);
  assert.equal(fs.readFileSync(file, 'utf8'), 'my settings');
  fs.unlinkSync(path.join(target, 'layout.json'));
  const repair = installer.install(entry.id);
  assert.equal(repair.code, 'cleanup_incomplete');
  assert.equal(statusFor(installer).status, STATUS.INSTALLED);
  const staging = fs.readdirSync(community).find(name => name.startsWith('.flightfabric-toolbar-staging-'));
  const previous = path.join(community, staging, 'rollback');
  assert.equal(fs.readFileSync(path.join(previous, 'desktop.ini'), 'utf8'), 'my settings');
  assert.ok(repair.error.includes(previous));
  assert.doesNotMatch(repair.error, /removing that temporary folder/);
  lock.mock.restore();
  assert.equal(installer.uninstall(entry.id).removed, true);
  assert.equal(fs.readFileSync(path.join(previous, 'desktop.ini'), 'utf8'), 'my settings');
});

test('an unavailable secondary Community2024 never redirects or blocks primary changes', async (t) => {
  const { installer, entry, community2024, target } = makeInstaller(t);
  const offline = community2024 + '-offline';
  fs.rmdirSync(community2024);
  fs.symlinkSync(offline, community2024, directoryLink);
  assert.equal(statusFor(installer).secondaryUnavailable, true);
  const result = await installer.install(entry.id);
  assert.equal(result.ok, true, result.error);
  assert.equal(statusFor(installer).status, STATUS.INSTALLED);
  assert.ok(fs.existsSync(target));
  assert.ok(!fs.existsSync(offline));
  assert.equal((await installer.uninstall(entry.id)).removed, true);
  assert.ok(fs.lstatSync(community2024).isSymbolicLink());
  fs.mkdirSync(offline);
  assert.equal(statusFor(installer).secondaryUnavailable, false);
});

test('reconnecting an owned Community2024 copy after removal offers cleanup without reinstalling', async (t) => {
  const confirmations = [];
  const { installer, community2024, target, entry } = makeDetectedSteamInstaller(t, {
    confirmRedirect: async change => { confirmations.push(change); return true; },
  });
  const drive = community2024 + '-storage';
  const secondary = path.join(drive, contract.PACKAGE_DIRECTORY_NAME);
  assert.ok((await installer.install(entry.id)).ok);
  fs.renameSync(community2024, drive);
  fs.cpSync(target, secondary, { recursive: true });
  fs.symlinkSync(drive, community2024, directoryLink);
  fs.renameSync(drive, drive + '-offline');
  const removal = await installer.uninstall(entry.id);
  assert.ok(removal.removed && removal.secondaryUnavailable);
  assert.equal(statusFor(installer).status, STATUS.NOT_INSTALLED);
  fs.renameSync(drive + '-offline', drive);
  assert.equal(statusFor(installer).status, 'secondary_only');
  assert.deepEqual(confirmations, []);
  fs.writeFileSync(path.join(secondary, 'notes.txt'), 'keep');
  assert.equal(statusFor(installer).status, STATUS.BLOCKED);
  assert.equal((await installer.uninstall(entry.id)).code, 'unsafe_package');
  assert.deepEqual(confirmations, []);
  fs.renameSync(path.join(secondary, 'notes.txt'), path.join(drive, 'notes.txt'));
  assert.equal((await installer.uninstall(entry.id)).removed, true);
  assert.deepEqual(confirmations, [{ install: null, remove: [secondary] }]);
  assert.ok(!fs.existsSync(target) && !fs.existsSync(secondary));
  assert.equal(fs.readFileSync(path.join(drive, 'notes.txt'), 'utf8'), 'keep');
  assert.equal(statusFor(installer).status, STATUS.NOT_INSTALLED);
});

test('access denial skips only the secondary root and never falls back from an inaccessible primary', (t) => {
  const { installer, entry, community, community2024, target } = makeDetectedSteamInstaller(t);
  const stray = path.join(community2024, contract.PACKAGE_DIRECTORY_NAME);
  fs.mkdirSync(stray);
  fs.writeFileSync(path.join(stray, 'manifest.json'), JSON.stringify(contract.PACKAGE_IDENTITY));
  let denied = community2024;
  const lstat = fs.lstatSync;
  t.mock.method(fs, 'lstatSync', (file, options) => {
    if (file === denied) throw Object.assign(new Error('access denied'), { code: 'EACCES' });
    return lstat(file, options);
  });
  const result = installer.install(entry.id);
  assert.ok(result.ok && result.secondaryUnavailable);
  assert.ok(fs.existsSync(stray));
  denied = community;
  assert.equal(statusFor(installer).status, STATUS.BLOCKED);
  assert.equal(installer.uninstall(entry.id).ok, false);
  assert.ok(fs.existsSync(target) && fs.existsSync(stray));
});

test('an unused secondary link needs no prompt, even when it aliases the primary', async (t) => {
  let prompts = 0;
  const { installer, entry, community, community2024, target } = makeInstaller(t, {
    confirmRedirect: async () => { prompts++; return false; },
  });
  const other = community2024 + '-real';
  fs.renameSync(community2024, other);
  for (const location of [other, community]) {
    fs.symlinkSync(location, community2024, directoryLink);
    assert.equal((await installer.install(entry.id)).ok, true);
    assert.equal((await installer.uninstall(entry.id)).removed, true);
    assert.equal(prompts, 0);
    fs.unlinkSync(community2024);
  }
  assert.equal((await installer.install(entry.id)).ok, true);
  fs.cpSync(target, path.join(other, contract.PACKAGE_DIRECTORY_NAME), { recursive: true });
  fs.symlinkSync(other, community2024, directoryLink);
  assert.equal((await installer.uninstall(entry.id)).code, 'cancelled');
  assert.equal(prompts, 1);
  assert.ok(fs.existsSync(target));
});

test('Store Packages junction supports discovery, installation, repair and removal at the confirmed destination', async (t) => {
  const local = makeTempRoot(t);
  const cache = path.join(local, 'Packages', 'Microsoft.Limitless_8wekyb3d8bbwe', 'LocalCache');
  fs.mkdirSync(cache, { recursive: true });
  const confirmations = [];
  const { installer, community, target, ports } = makeInstaller(t, {
    detectInstalls: () => detectMsfsInstalls({ LOCALAPPDATA: local }),
    confirmRedirect: async request => { confirmations.push(request); return true; },
  });
  const packages = path.join(cache, 'Packages');
  fs.symlinkSync(path.dirname(community), packages, directoryLink);
  fs.writeFileSync(path.join(community, 'other-addon.txt'), 'keep');
  const id = 'msfs2024-store';
  assert.equal(statusFor(installer, id).status, STATUS.NOT_INSTALLED);
  assert.deepEqual(confirmations, [], 'discovery never asks or writes');
  assert.equal((await installer.install(id)).installedPath, target);
  assert.equal(statusFor(installer, id).status, STATUS.INSTALLED);
  fs.unlinkSync(path.join(target, 'layout.json'));
  assert.equal(statusFor(installer, id).status, STATUS.REPAIR_REQUIRED);
  ports.httpPort++;
  assert.equal((await installer.install(id)).ok, true);
  assert.deepEqual(statusFor(installer, id).installedPorts, ports);
  assert.equal((await installer.uninstall(id)).removed, true);
  assert.deepEqual(confirmations, [
    { install: target, remove: [] }, { install: target, remove: [] }, { install: null, remove: [target] },
  ]);
  assert.deepEqual(fs.readdirSync(community), ['other-addon.txt']);
  assert.ok(fs.lstatSync(packages).isSymbolicLink());
});

test('Community and Community2024 pointing at the same directory never remove the newly installed copy', async (t) => {
  const { installer, entry, community, community2024 } = makeInstaller(t, { confirmRedirect: async () => true });
  fs.rmdirSync(community);
  fs.symlinkSync(community2024, community, directoryLink);
  const actual = path.join(community2024, contract.PACKAGE_DIRECTORY_NAME);
  assert.equal((await installer.install(entry.id)).installedPath, actual);
  assert.equal(statusFor(installer).status, STATUS.INSTALLED);
  assert.deepEqual(statusFor(installer).strayCopies, []);
  assert.equal((await installer.install(entry.id)).ok, true);
  assert.ok(fs.existsSync(path.join(actual, 'manifest.json')));
  assert.equal((await installer.uninstall(entry.id)).removed, true);
  assert.ok(fs.lstatSync(community).isSymbolicLink());
  assert.deepEqual(fs.readdirSync(community2024), []);
});

test('a linked secondary copy requires explicit consent, serializes changes and rechecks both destinations', async (t) => {
  const requests = [];
  const { installer, entry, community, community2024, target } = makeInstaller(t, {
    confirmRedirect: request => new Promise((resolve, reject) => requests.push({ request, resolve, reject })),
  });
  const other = path.join(path.dirname(community), 'Other add-ons');
  fs.mkdirSync(other);
  const stray = path.join(other, contract.PACKAGE_DIRECTORY_NAME);
  fs.mkdirSync(stray);
  fs.writeFileSync(path.join(stray, 'manifest.json'), JSON.stringify(contract.PACKAGE_IDENTITY));
  fs.rmdirSync(community2024);
  fs.symlinkSync(other, community2024, directoryLink);
  const first = installer.install(entry.id);
  assert.deepEqual(requests[0].request, { install: target, remove: [stray] });
  assert.equal((await installer.uninstall(entry.id)).code, 'busy');
  assert.equal((await installer.install(entry.id)).code, 'busy');
  assert.equal(requests.length, 1);
  requests[0].resolve(false);
  assert.equal((await first).code, 'cancelled');
  const retry = installer.install(entry.id);
  requests[1].reject(new Error('Dialog unavailable'));
  assert.equal((await retry).ok, false);
  assert.deepEqual(fs.readdirSync(community), []);
  assert.ok(fs.existsSync(stray));
  const changed = installer.install(entry.id);
  fs.unlinkSync(community2024);
  fs.symlinkSync(community, community2024, directoryLink);
  requests[2].resolve(true);
  assert.equal((await changed).code, 'community_changed');
  assert.deepEqual(fs.readdirSync(community), []);
  assert.ok(fs.existsSync(stray));
  fs.unlinkSync(community2024);
  fs.symlinkSync(other, community2024, directoryLink);
  const approved = installer.install(entry.id);
  requests[3].resolve(true);
  assert.equal((await approved).ok, true);
  assert.ok(fs.existsSync(target));
  assert.equal(fs.existsSync(stray), false);
});

test('replacing a linked destination at the same path during confirmation cannot remove either package', async (t) => {
  let approve;
  const { installer, entry, community, target } = makeInstaller(t, {
    confirmRedirect: () => new Promise(resolve => { approve = resolve; }),
  });
  assert.equal((await installer.install(entry.id)).ok, true);
  const real = path.join(path.dirname(community), 'Simulator add-ons');
  fs.renameSync(community, real);
  fs.symlinkSync(real, community, directoryLink);
  const removal = installer.uninstall(entry.id);
  const backup = real + '-backup';
  fs.renameSync(real, backup);
  fs.cpSync(backup, real, { recursive: true });
  approve(true);
  assert.equal((await removal).code, 'community_changed');
  assert.ok(fs.existsSync(path.join(target, 'manifest.json')));
  assert.ok(fs.existsSync(path.join(backup, contract.PACKAGE_DIRECTORY_NAME, 'manifest.json')));
});

test('a redirected root never authorizes package or descendant links, extra files or foreign packages', async (t) => {
  let prompts = 0;
  const { installer, entry, community, target } = makeInstaller(t, {
    confirmRedirect: async () => { prompts++; return true; },
  });
  const real = path.join(path.dirname(community), 'Addons');
  fs.renameSync(community, real);
  fs.symlinkSync(real, community, directoryLink);
  const neighbor = path.join(real, 'neighbor');
  fs.mkdirSync(neighbor);
  fs.writeFileSync(path.join(neighbor, 'manifest.json'), JSON.stringify(contract.PACKAGE_IDENTITY));
  const checkBlocked = async () => {
    assert.equal(statusFor(installer).canInstall, false);
    assert.equal((await installer.install(entry.id)).ok, false);
    assert.equal((await installer.uninstall(entry.id)).ok, false);
    assert.ok(fs.existsSync(path.join(neighbor, 'manifest.json')));
    assert.equal(prompts, 0);
  };
  fs.symlinkSync(neighbor, target, directoryLink);
  await checkBlocked();
  fs.unlinkSync(target);
  fs.mkdirSync(target);
  fs.writeFileSync(path.join(target, 'manifest.json'), '{}');
  await checkBlocked();
  fs.writeFileSync(path.join(target, 'manifest.json'), JSON.stringify(contract.PACKAGE_IDENTITY));
  fs.symlinkSync(neighbor, path.join(target, 'html_ui'), directoryLink);
  await checkBlocked();
  fs.unlinkSync(path.join(target, 'html_ui'));
  fs.writeFileSync(path.join(target, 'notes.txt'), 'keep');
  await checkBlocked();
  assert.equal(fs.readFileSync(path.join(target, 'notes.txt'), 'utf8'), 'keep');
});

test('broken, cyclic and network redirects never offer a change or fall through to the second folder', async (t) => {
  let prompts = 0;
  const { installer, entry, community, community2024 } = makeDetectedSteamInstaller(t, {
    confirmRedirect: async () => { prompts++; return true; },
  });
  const checkBlocked = async () => {
    assert.equal(statusFor(installer).status, STATUS.BLOCKED);
    assert.equal((await installer.install(entry.id)).ok, false);
    assert.equal((await installer.uninstall(entry.id)).ok, false);
    assert.equal(prompts, 0);
    assert.deepEqual(fs.readdirSync(community2024), []);
  };
  fs.rmdirSync(community);
  assert.equal(statusFor(installer).communityFolder, community2024, 'a truly absent Community still allows fallback');
  fs.symlinkSync(path.join(path.dirname(community), 'Missing'), community, directoryLink);
  await checkBlocked();
  fs.unlinkSync(community);
  fs.symlinkSync(community, community, directoryLink);
  await checkBlocked();
  // Synthetic readlink response: never contact a share during the test.
  t.mock.method(fs, 'readlinkSync', () => '//server/share/Community');
  assert.equal((await installer.install(entry.id)).code, 'unsafe_directory');
  await checkBlocked();
});

test('an alias cannot make a toolbar package itself a second Community root', async (t) => {
  const { installer, entry, community2024, target } = makeInstaller(t, { confirmRedirect: async () => true });
  assert.equal((await installer.install(entry.id)).ok, true);
  fs.rmdirSync(community2024);
  fs.symlinkSync(target, community2024, directoryLink);
  assert.equal(statusFor(installer).status, STATUS.BLOCKED);
  assert.equal((await installer.uninstall(entry.id)).code, 'unsafe_directory');
  assert.ok(fs.existsSync(path.join(target, 'manifest.json')));
});

test('cleanup preserves a different owned copy that arrived after confirmation', async (t) => {
  const { installer, entry, community, community2024, target } = makeInstaller(t, {
    confirmRedirect: async () => true,
    rename(from, to) {
      fs.renameSync(from, to);
      if (to === target) {
        fs.renameSync(stray, stray + '-old');
        fs.cpSync(stray + '-old', stray, { recursive: true });
      }
    },
  });
  const other = path.join(path.dirname(community), 'Other');
  fs.renameSync(community2024, other);
  fs.symlinkSync(other, community2024, directoryLink);
  const stray = path.join(other, contract.PACKAGE_DIRECTORY_NAME);
  fs.mkdirSync(stray);
  fs.writeFileSync(path.join(stray, 'manifest.json'), JSON.stringify(contract.PACKAGE_IDENTITY));
  const result = await installer.install(entry.id);
  assert.equal(result.code, 'cleanup_incomplete');
  assert.ok(fs.existsSync(path.join(target, 'manifest.json')));
  assert.ok(fs.existsSync(path.join(stray, 'manifest.json')));
});

for (const persistent of [false, true]) {
  test(`a ${persistent ? 'persistent' : 'temporary'} Windows file lock during manual update has a bounded retry`, (t) => {
    let locked = false;
    let attempts = 0;
    const { installer, entry, target, community, ports } = makeInstaller(t, {
      rename(from, to) {
        if (locked && path.basename(from) === 'package') {
          attempts++;
          if (persistent || attempts === 1) throw Object.assign(new Error('file locked'), { code: 'EPERM' });
        }
        fs.renameSync(from, to);
      },
    });
    assert.equal(installer.install(entry.id).ok, true);
    const previousPort = ports.httpPort;
    ports.httpPort = 9010;
    locked = true;
    const updated = installer.install(entry.id);
    assert.equal(updated.ok, !persistent);
    assert.equal(attempts, 2);
    assert.equal(statusFor(installer).installedPorts.httpPort, persistent ? previousPort : 9010);
    assert.deepEqual(fs.readdirSync(community), [path.basename(target)]);
    locked = false;
    assert.equal(installer.install(entry.id).ok, true);
  });
}

test('an unexpected file arriving during staging is restored with the previous toolbar', (t) => {
  const { installer, entry, target } = makeInstaller(t, {
    rename(from, to) {
      if (from === target) fs.writeFileSync(path.join(from, 'keep.txt'), 'preserved');
      fs.renameSync(from, to);
    },
  });
  assert.equal(installer.install(entry.id).ok, true);
  assert.equal(installer.install(entry.id).code, 'unsafe_package');
  assert.equal(fs.readFileSync(path.join(target, 'keep.txt'), 'utf8'), 'preserved');
});

test('installer restores the previous copy when the commit rename fails', (t) => {
  let renames = 0;
  let failAt = -1;
  const { installer, target, ports } = makeInstaller(t, {
    rename: (from, to) => {
      renames += 1;
      if (renames === failAt) throw new Error('simulated rename failure');
      fs.renameSync(from, to);
    },
  });
  assert.equal(installer.install('msfs2024-steam').ok, true);
  const marker = path.join(target, contract.CONFIG_FILE);
  const original = fs.readFileSync(marker, 'utf8');
  ports.httpPort = 9101;

  // Second install: rename #1 moves the old copy aside, rename #2 commits.
  failAt = renames + 2;
  const result = installer.install('msfs2024-steam');
  assert.equal(result.ok, false);
  assert.match(result.error, /simulated rename failure/);
  assert.equal(fs.readFileSync(marker, 'utf8'), original, 'previous copy restored in place');
  assert.equal(fs.readdirSync(path.dirname(target)).filter((name) => name.startsWith('.flightfabric-toolbar-staging-')).length, 0, 'staging cleaned up after rollback');
  assert.equal(statusFor(installer).status, STATUS.CONFIGURATION_UPDATE_REQUIRED, 'restored the old ports');
});

test('installer cleans up an owned stray copy in Community2024 and uninstall removes both', (t) => {
  const { installer, community, community2024, target } = makeInstaller(t);
  const stray = path.join(community2024, contract.PACKAGE_DIRECTORY_NAME);
  const preserved = [];
  for (const folder of [community, community2024]) {
    const sibling = path.join(folder, 'another-addon');
    fs.mkdirSync(sibling);
    for (const file of [path.join(sibling, 'keep.txt'), path.join(folder, 'keep.txt')]) {
      fs.writeFileSync(file, 'unrelated content');
      preserved.push(file);
    }
  }
  fs.mkdirSync(stray, { recursive: true });
  fs.writeFileSync(path.join(stray, 'manifest.json'), JSON.stringify({ ...contract.PACKAGE_IDENTITY, package_version: '0.1.0' }));
  assert.equal(statusFor(installer).status, STATUS.SECONDARY_ONLY);
  assert.equal(statusFor(installer).strayCopies.length, 1);

  assert.equal(installer.install('msfs2024-steam').ok, true);
  assert.equal(fs.existsSync(stray), false, 'stray copy removed after commit');
  assert.equal(statusFor(installer).status, STATUS.INSTALLED);

  fs.mkdirSync(stray);
  fs.writeFileSync(path.join(stray, 'manifest.json'), JSON.stringify(contract.PACKAGE_IDENTITY));
  const uninstall = installer.uninstall('msfs2024-steam');
  assert.equal(uninstall.ok, true);
  assert.equal(uninstall.removed, true);
  assert.equal(uninstall.restartRequired, true);
  assert.equal(fs.existsSync(target), false);
  assert.equal(fs.existsSync(stray), false);
  for (const file of preserved) assert.equal(fs.readFileSync(file, 'utf8'), 'unrelated content', file);
  const again = installer.uninstall('msfs2024-steam');
  assert.equal(again.removed, false);
  assert.equal(again.restartRequired, false);
});

test('installer reports incomplete cleanup instead of success and can retry without losing the installed copy', (t) => {
  const { installer, community2024, target } = makeInstaller(t);
  const stray = path.join(community2024, contract.PACKAGE_DIRECTORY_NAME);
  fs.mkdirSync(stray, { recursive: true });
  fs.writeFileSync(path.join(stray, 'manifest.json'), JSON.stringify({ ...contract.PACKAGE_IDENTITY, package_version: '0.1.0' }));
  const remove = fs.unlinkSync;
  const blocked = t.mock.method(fs, 'unlinkSync', (candidate) => {
    if (path.resolve(candidate) === path.join(stray, 'manifest.json')) throw Object.assign(new Error('fixture: old toolbar files are locked'), { code: 'EBUSY' });
    return remove(candidate);
  });
  const result = installer.install('msfs2024-steam');
  assert.equal(result.ok, false, 'partial cleanup is not a completed installation');
  assert.equal(result.code, 'cleanup_incomplete');
  assert.match(result.error, /installed.*cleanup/i);
  assert.match(result.error, /Close MSFS and retry/);
  assert.equal(result.installedPath, target);
  assert.equal(result.restartRequired, true);
  assert.equal(fs.existsSync(path.join(target, 'manifest.json')), true, 'the committed current copy stays in place');
  assert.equal(fs.existsSync(stray), true, 'the failed removal leaves the old copy available');
  assert.equal(statusFor(installer).status, STATUS.DUPLICATE, 'a duplicate is not an outdated loader');
  blocked.mock.restore();
  assert.equal(installer.install('msfs2024-steam').ok, true);
  assert.equal(fs.existsSync(stray), false);
  assert.equal(statusFor(installer).status, STATUS.INSTALLED);
});

test('installer reports leftover staging data after a committed install', (t) => {
  const { installer, community, target } = makeInstaller(t);
  const remove = fs.rmdirSync;
  t.mock.method(fs, 'rmdirSync', (candidate, options) => {
    if (path.dirname(path.resolve(candidate)) === community && path.basename(candidate).startsWith('.flightfabric-toolbar-staging-')) {
      throw Object.assign(new Error('fixture: staging cleanup is locked'), { code: 'EBUSY' });
    }
    return remove(candidate, options);
  });
  const result = installer.install('msfs2024-steam');
  assert.equal(result.ok, false);
  assert.equal(result.code, 'cleanup_incomplete');
  assert.equal(result.installedPath, target);
  assert.equal(fs.existsSync(path.join(target, 'manifest.json')), true);
  const remaining = fs.readdirSync(community).find((name) => name.startsWith('.flightfabric-toolbar-staging-'));
  assert.ok(remaining);
  assert.ok(result.error.includes(path.join(community, remaining)), 'identify the exact leftover temporary folder');
  assert.match(result.error, /Close MSFS before removing that temporary folder/);
  assert.doesNotMatch(result.error, /retry the installation/, 'a new install cannot remove an earlier staging directory');
});

test('installer surfaces a missing bundled source without throwing', (t) => {
  const { installer } = makeInstaller(t, { resolveSourceDir: () => path.join(os.tmpdir(), 'ff-missing-toolbar-source') });
  const status = installer.getStatus();
  assert.equal(status.ok, false);
  assert.match(status.error, /source/i);
  const install = installer.install('msfs2024-steam');
  assert.equal(install.ok, false);
  assert.equal(install.code, 'missing_directory');
});

// ---------------------------------------------------------------- packaging and bridge

test('Electron packaging and bridge declare the toolbar installer', () => {
  const electronPkg = JSON.parse(read('electron/package.json'));
  for (const file of ['msfs/msfs-toolbar-panel-installer.js', 'msfs/msfs-toolbar-panel-package.js', 'safe-directory-removal.js', 'msfs/msfs-detect.js']) {
    assert.ok(electronPkg.build.files.includes(file), `${file} packaged`);
  }
  const resource = electronPkg.build.extraResources.find((entry) => entry && entry.to === 'msfs-toolbar-panel');
  assert.ok(resource, 'toolbar package is an extraResources entry');
  assert.equal(resource.from, '../msfs-toolbar-panel/package');
  const shared = electronPkg.build.extraResources.find(entry => entry.to === 'shared');
  assert.equal(shared.from, '../dist/shared');
  assert.deepEqual(fs.readFileSync(path.join(ROOT, 'dist/shared/msfs-toolbar-version.js')),
    fs.readFileSync(path.join(ROOT, 'shared/msfs-toolbar-version.js')), 'deliver the same compatibility decision to Electron and MSFS');

  const preload = read('electron/preload.js');
  assert.match(preload, /toolbarPanel: Object\.freeze\(\{/);
  assert.match(preload, /requireInstallId\(installId\)/);
  const main = read('electron/main.js');
  for (const channel of ['toolbar-panel-status', 'toolbar-panel-install', 'toolbar-panel-uninstall']) {
    assert.match(main, new RegExp(`registerTrustedIpcHandler\\('${channel}'`));
  }
  assert.match(main, /path\.join\(process\.resourcesPath, 'msfs-toolbar-panel'\)/);
});

// ---------------------------------------------------------------- served page

test('toolbar page subscribes only to subscribable low-rate message types', () => {
  const { SUBSCRIBABLE_MESSAGE_TYPES } = require(resolveBackendRuntimeFile('core', 'connections', 'ws-bootstrap.js'));
  const { TOOLBAR_SUBSCRIBABLE_MESSAGE_TYPES } = require(resolveBackendRuntimeFile('core', 'messages', 'server-message-projection.js'));
  const pageSource = fs.readFileSync(path.join(TOOLBAR_PAGE_DIR, 'toolbar.js'), 'utf8');
  const match = /var SUBSCRIPTION = \[([\s\S]*?)\];/.exec(pageSource);
  assert.ok(match, 'toolbar.js declares its subscription list');
  const types = [...match[1].matchAll(/'([a-zA-Z]+)'/g)].map((entry) => entry[1]);
  for (const [, type] of pageSource.matchAll(/SUBSCRIPTION\.push\('([a-zA-Z]+)'\)/g)) types.push(type);
  assert.deepEqual(new Set(TOOLBAR_SUBSCRIBABLE_MESSAGE_TYPES), new Set(types),
    'toolbar permissions match the page including optional messages');
  assert.ok(types.length >= 8);
  for (const type of types) {
    assert.ok(SUBSCRIBABLE_MESSAGE_TYPES.includes(type), `${type} is subscribable`);
  }
  for (const streamed of ['ias', 'vs', 'altitude', 'attitude', 'position', 'aircraftSpecificState']) {
    assert.ok(!types.includes(streamed), `${streamed} is never subscribed`);
    assert.ok(!SUBSCRIBABLE_MESSAGE_TYPES.includes(streamed), `${streamed} is not subscribable`);
  }
});

test('toolbar page files are Coherent-safe and complete', () => {
  for (const name of ['index.html', 'toolbar.js', 'presets.js', 'taxi.js', 'toolbar.css', 'ping.svg']) {
    assert.ok(fs.existsSync(path.join(TOOLBAR_PAGE_DIR, name)), `${name} exists`);
  }
  const js = fs.readFileSync(path.join(TOOLBAR_PAGE_DIR, 'toolbar.js'), 'utf8');
  assert.doesNotMatch(js, /\?\.[a-zA-Z(\[]|\?\?|\.flat\(|Object\.fromEntries|\.matchAll\(|\.replaceAll\(/, 'ES2017 only');
  assert.equal(js.includes('.innerHTML'), false, 'renders with textContent only');
  assert.match(js, /new WebSocket\(url\)/);
  assert.match(js, /\/api\/toolbar\/bootstrap/);
  assert.doesNotMatch(js, /\/api\/bootstrap['"?]/, 'the panel never requests the privileged session bootstrap');
  assert.doesNotMatch(js, /token=/, 'the panel never sends a desktop session token');
  const html = fs.readFileSync(path.join(TOOLBAR_PAGE_DIR, 'index.html'), 'utf8');
  assert.doesNotMatch(html, /<script>[^<]/, 'no inline scripts under the strict CSP');
  assert.doesNotMatch(html, / on[a-z]+="/, 'no inline event handlers');
  const buildSource = read('frontend/build.js');
  assert.match(buildSource, /'toolbar',/, 'frontend build copies the toolbar page');
  assert.match(buildSource, /assertBundledToolbarPage\(\)/);
});

test('flight plan relay bounds every field and keeps nested groups', () => {
  const { sanitizeFlightPlanFields } = require(resolveBackendRuntimeFile('core', 'flight-plan', 'flight-plan-relay.js'));
  const sanitized = sanitizeFlightPlanFields({
    origin: 'yssy', destination: 'ymml!', alternate: 'YS', departureRunway: '34l', arrivalRunway: 'rwy 16',
    route: 'X'.repeat(5000), weightUnit: 'stone', costIndex: '42', eteSeconds: 'soon',
    procedures: { sid: 'deenA1', sidTransition: null, star: 'bad-ident' },
    fuel: { trip: '1234.5', taxi: null, bogus: 1 },
    weights: { passengers: 150 },
    weather: { originMetar: 'YSSY 010000Z', originTaf: 42 },
    navlog: [{ ident: 'DEENA', altitude: '5000', windDirection: 250 }, { altitude: 1 }, 'junk'],
    username: 'pilot', extra: 'ignored',
  });
  assert.equal(sanitized.origin, 'YSSY');
  assert.equal(sanitized.destination, 'YMML');
  assert.equal(sanitized.alternate, null);
  assert.equal(sanitized.departureRunway, '34L');
  assert.equal(sanitized.arrivalRunway, null);
  assert.equal(sanitized.route.length, 2000);
  assert.equal(sanitized.weightUnit, null);
  assert.equal(sanitized.costIndex, 42);
  assert.equal(sanitized.eteSeconds, null);
  assert.deepEqual(sanitized.procedures, { sid: 'DEENA1', sidTransition: null, star: null });
  assert.deepEqual(sanitized.fuel, { trip: 1234.5, taxi: null });
  assert.deepEqual(sanitized.weights, { passengers: 150 });
  assert.deepEqual(sanitized.weather, { originMetar: 'YSSY 010000Z', originTaf: null });
  assert.deepEqual(sanitized.navlog, [{ ident: 'DEENA', altitude: 5000, windDirection: 250 }]);
  assert.equal('username' in sanitized, false);
  assert.equal('extra' in sanitized, false);
});

test('voice status strips speech before caching and on every outgoing connection', async () => {
  const { sanitizeVoiceStatusFields, VOICE_STATUS_VALUES } = require(resolveBackendRuntimeFile('core', 'messages', 'voice-status-relay.js'));
  const { projectServerMessageForClient, projectSerializedServerMessageForClient } =
    require(resolveBackendRuntimeFile('core', 'messages', 'server-message-projection.js'));
  const { voiceStatusSnapshot } = await import(pathToFileURL(path.join(ROOT, 'frontend/src/voice/remote/voice-status-relay.js')).href);
  assert.equal(sanitizeVoiceStatusFields({}), null);
  for (const status of VOICE_STATUS_VALUES) {
    assert.equal(voiceStatusSnapshot({ status }).status, status, 'the relay supports each fixed voice state');
  }
  const config = { shortcut: 'Ctrl+Shift+Space', enabled: true, available: true, profileKey: 'bundled/msfs/pmdg-737' };
  const publicStatus = { type: 'voiceStatus', updatedAt: 123, status: 'sent' };
  const legacy = {
    ...publicStatus, ...config, statusText: 'Sent heading 270.', transcript: 'set heading two seven zero',
    lastCommand: 'Heading 270', joystick: 'T.16000M button 5', extra: 'private detail',
  };
  assert.deepEqual(sanitizeVoiceStatusFields(legacy), { status: 'sent', ...config });
  assert.equal(sanitizeVoiceStatusFields({ ...legacy, enabled: 'yes' }).enabled, false);
  assert.equal(sanitizeVoiceStatusFields({ status: 'made-up' }).status, 'unknown');

  for (const client of [{}, { __ffAircraftControlClient: true }, { __ffLoopbackClient: true },
    { __ffPrivilegedClient: true, __ffLoopbackClient: false }]) {
    assert.deepEqual(projectServerMessageForClient(client, legacy), publicStatus);
    assert.deepEqual(projectServerMessageForClient(client, { ...legacy, status: legacy.transcript }),
      { ...publicStatus, status: 'unknown' });
  }
  for (const client of [{ __ffToolbarPresetClient: true, __ffLoopbackClient: true },
    { __ffPrivilegedClient: true, __ffLoopbackClient: true }]) {
    const expected = { ...publicStatus, ...config };
    assert.deepEqual(projectServerMessageForClient(client, legacy), expected);
    for (const payload of [JSON.stringify(legacy), JSON.stringify({ status: 'sent', ...legacy }, null, 2)]) {
      assert.deepEqual(JSON.parse(projectSerializedServerMessageForClient(client, payload)), expected);
    }
  }
});


test('toolbar bundles match the shared app rules and DOM views', async () => {
  const { buildToolbarPresets, buildToolbarTaxi } = await import(pathToFileURL(path.join(ROOT, 'scripts/build-toolbar-presets.mjs')).href);
  assert.equal(read('frontend/toolbar/presets.js').replace(/\r\n/g, '\n'), await buildToolbarPresets());
  const taxi = read('frontend/toolbar/taxi.js').replace(/\r\n/g, '\n');
  assert.equal(taxi, await buildToolbarTaxi());
  assert.doesNotMatch(taxi, /\.at\(|\.flatMap\(|\.flat\(|Object\.fromEntries|\.replaceAll\(/, 'Coherent runtime has no modern array polyfills');
});
