#!/usr/bin/env node
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.resolve(__dirname, '../..');
const OUTPUT = path.join(ROOT, '.tmp/map-3d-ground-browser');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function browser() {
  const { app, BrowserWindow } = require('electron');
  app.setPath('userData', path.join(OUTPUT, `user-data-${process.pid}`));
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch('force-device-scale-factor', '1');
  app.commandLine.appendSwitch('disable-gpu');
  app.commandLine.appendSwitch('disable-gpu-compositing');
  app.commandLine.appendSwitch('disable-gpu-sandbox');
  await app.whenReady();
  const win = new BrowserWindow({ show: false, width: 800, height: 650,
    webPreferences: { contextIsolation: true, sandbox: false, nodeIntegration: false, backgroundThrottling: false } });
  const evaluate = async body => {
    const result = await win.webContents.executeJavaScript(`(() => { try { return eval(${JSON.stringify(body)}); } catch (error) { return { __error: error.stack }; } })()`);
    if (result?.__error) throw new Error(result.__error);
    return result;
  };
  const errors = [];
  win.webContents.on('console-message', event => { if (event.level === 'error') errors.push(event.message); });
  const expectColor = (sample, channel, message) => assert(sample.pixel[channel] > 2 * Math.max(...sample.pixel.slice(0, 3).filter((_value, index) => index !== channel)), `${message}: ${JSON.stringify(sample)}`);
  try {
    await win.loadURL(process.env.FF_GROUND_TEST_URL);
    for (let attempt = 0; attempt < 200; attempt += 1) {
      if (await evaluate('Boolean(window.groundTest)')) break;
      await wait(50);
    }
    assert(await evaluate('Boolean(window.groundTest)'), `fixture initialized: ${errors.join('\n')}`);
    await evaluate("groundTest.setup(); groundTest.finish('horizon');");
    expectColor(await evaluate('groundTest.sample()'), 2, 'coarse imagery remains while finer images load');
    await evaluate("groundTest.finish('base'); groundTest.finish('detail');");
    expectColor(await evaluate('groundTest.sample()'), 1, 'the detail imagery shows over the coarser layers');
    expectColor(await evaluate('groundTest.sample(2300, 0)'), 0, 'base imagery remains outside the detail footprint');
    fs.writeFileSync(path.join(OUTPUT, 'ground.png'), (await win.webContents.capturePage()).toPNG());
    await evaluate('groundTest.setTiles(false);');
    expectColor(await evaluate('groundTest.sample()'), 0, 'removing detail restores the base imagery');
    win.setContentSize(390, 700);
    await wait(100);
    await evaluate("groundTest.resize(); groundTest.setup(); groundTest.finish('horizon'); groundTest.finish('base'); groundTest.finish('detail');");
    expectColor(await evaluate('groundTest.sample()'), 1, 'phone renderer retains the detail imagery');
    fs.writeFileSync(path.join(OUTPUT, 'ground-phone.png'), (await win.webContents.capturePage()).toPNG());
    assert.deepEqual(errors, [], 'ground shaders compile without renderer errors');
    console.log('3D ground rendering passed: delayed detail, layered fallback, geographic coverage, removal and phone width.');
    app.exit(0);
  } catch (error) {
    console.error(error);
    fs.writeFileSync(path.join(OUTPUT, 'failure.png'), (await win.webContents.capturePage()).toPNG());
    app.exit(1);
  }
}

async function main() {
  fs.mkdirSync(OUTPUT, { recursive: true });
  const { createViteTestServer } = require('./vite-test-server');
  const server = await createViteTestServer({ configFile: false, root: ROOT, logLevel: 'error', cacheDir: path.join(OUTPUT, 'vite-cache'),
    optimizeDeps: { noDiscovery: true, exclude: ['three'] },
    plugins: [{ name: 'ground-fixture', configureServer(vite) {
      vite.middlewares.use('/ground-test', (_req, res) => {
        res.setHeader('Content-Type', 'text/html');
        res.end('<!doctype html><html><body style="margin:0;background:#182331"><div id="map" style="width:100vw;height:100vh"></div><script type="module" src="/tests/fixtures/map-3d-ground-browser.js"></script></body></html>');
      });
    } }], server: { host: '127.0.0.1', watch: null } });
  await server.listen();
  try {
    const env = { ...process.env, FF_GROUND_TEST_URL: `http://127.0.0.1:${server.httpServer.address().port}/ground-test` };
    delete env.ELECTRON_RUN_AS_NODE;
    const child = require('node:child_process').spawn(require('../../electron/node_modules/electron'), [__filename], { env, cwd: ROOT, windowsHide: true, stdio: 'inherit' });
    const timer = setTimeout(() => child.kill(), 90000);
    const code = await new Promise((resolve, reject) => { child.on('error', reject); child.on('exit', resolve); });
    clearTimeout(timer);
    assert.equal(code, 0, 'ground renderer checks');
  } finally { await server.close(); }
}
(process.versions.electron ? browser() : main()).catch(error => { console.error(error); process.exit(1); });
