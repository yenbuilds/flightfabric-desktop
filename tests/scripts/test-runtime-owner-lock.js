#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const identityFixture = path.join(__dirname, '../fixtures/runtime-owner-test-identity.js');
process.env.FF_RUNTIME_LOCK_TEST_USERNAME = `ff-runtime-lock-test-${require('node:crypto').randomUUID()}`;
require(identityFixture);
const {
  acquireRuntimeOwnerLock,
  getLifecycleRuntimeOwnerPipePath,
  normalizeLockPort,
} = require('../../electron/backend-process/runtime-owner-lock');
const { classifyFlightFabricBackendIdentity } = require('../../electron/backend-process/backend-process-identity');
const { canonicalizeBackendArgs } = require('../../scripts/start-backend-runtime');
const {
  captureCurrentUserWindowsProcessIdentity,
  forceStopVerifiedWindowsProcessTree,
  hasExactCommandLineArgument,
  readCurrentWindowsOwnerSid,
} = require('./windows-process-cleanup');

const SAFE_TEST_NONCE = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

function findFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = address && typeof address === 'object' ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

function waitForExit(child, timeoutMs = 12000) {
  return new Promise((resolve, reject) => {
    if (child.exitCode !== null) {
      resolve({ code: child.exitCode, signal: child.signalCode });
      return;
    }
    const timer = setTimeout(() => reject(new Error('wrapper did not exit in time')), timeoutMs);
    child.once('exit', (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal });
    });
  });
}

function waitForReady(child, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      reject(new Error(`wrapper backend did not become ready\nSTDOUT:\n${stdout}\nSTDERR:\n${stderr}`));
    }, timeoutMs);
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
      if (stdout.includes('[SIMBRIDGE_READY]')) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.once('exit', (code, signal) => {
      clearTimeout(timer);
      reject(new Error(`wrapper exited before ready (code ${code}, signal ${signal || 'none'})\n${stderr}`));
    });
  });
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isPortOpen(port, timeoutMs = 500) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: '127.0.0.1', port });
    let settled = false;
    const finish = (open) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(open);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });
}

async function waitForPortsReleased(ports, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const states = await Promise.all(ports.map((port) => isPortOpen(port)));
    if (states.every((open) => !open)) return;
    await delay(100);
  }
  throw new Error(`backend ports did not close after wrapper death: ${ports.join(', ')}`);
}

async function waitForDefaultLock(timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const lock = await acquireRuntimeOwnerLock({ owner: 'after-wrapper-death-test' });
    if (lock.acquired) return lock;
    await delay(100);
  }
  throw new Error('default runtime owner lock was not released after wrapper death');
}

function isExpectedTestBackendIdentity(identity) {
  return classifyFlightFabricBackendIdentity(identity, {
    backendScript: path.resolve(__dirname, '../../dist/backend/core/simbridge.js'),
    executablePath: process.execPath,
  }) === 'stoppable'
    && hasExactCommandLineArgument(identity.commandLine, '--ff-launch-owner=batch')
    && hasExactCommandLineArgument(
      identity.commandLine,
      `--ff-launch-nonce=${SAFE_TEST_NONCE}`,
    );
}

function forceCleanupPorts(ports) {
  if (process.platform !== 'win32') return;
  try {
    const ownerSid = readCurrentWindowsOwnerSid();
    if (!ownerSid) return;
    const output = execFileSync('netstat.exe', ['-ano', '-p', 'tcp'], { encoding: 'utf8' });
    const wanted = new Set(ports.map(String));
    const pids = new Set();
    for (const line of output.split(/\r?\n/)) {
      const fields = line.trim().split(/\s+/);
      if (fields.length < 5 || fields[0].toUpperCase() !== 'TCP' || fields[3] !== 'LISTENING') continue;
      const localPort = fields[1].match(/:(\d+)$/)?.[1];
      if (localPort && wanted.has(localPort)) pids.add(fields[4]);
    }
    for (const pid of pids) {
      const identity = captureCurrentUserWindowsProcessIdentity(pid, {
        ownerSid,
        predicate: isExpectedTestBackendIdentity,
      });
      if (identity) forceStopVerifiedWindowsProcessTree(identity);
    }
  } catch {}
}

function forceCleanup(child) {
  if (!child || child.exitCode !== null || !child.pid) return;
  try {
    if (process.platform === 'win32') {
      execFileSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    } else {
      child.kill('SIGKILL');
    }
  } catch {}
}

function verifyCanonicalWrapperOwnership() {
  const preservedNonce = 'ABCDEF0123456789ABCDEF0123456789ABCDEF0123456789ABCDEF0123456789';
  const canonical = canonicalizeBackendArgs([
    '--mock',
    '--ff-launch-owner=electron',
    '--ff-launch-owner', 'spoofed-owner',
    '--FF-LAUNCH-OWNER=electron',
    '--ff-launch-nonce=not-safe',
    '--ff-launch-nonce', preservedNonce,
    '--ff-launch-nonce=ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff',
    '--FF-LAUNCH-NONCE=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  ], () => 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee');

  assert.deepEqual(
    canonical.args.filter((arg) => arg.startsWith('--ff-launch-owner')),
    ['--ff-launch-owner=batch'],
    'wrapper should replace every caller-supplied owner with one canonical batch owner',
  );
  assert.deepEqual(
    canonical.args.filter((arg) => arg.startsWith('--ff-launch-nonce')),
    [`--ff-launch-nonce=${preservedNonce.toLowerCase()}`],
    'wrapper should preserve only the first safe nonce and remove all duplicates',
  );

  const generated = canonicalizeBackendArgs(
    ['--ff-launch-nonce=unsafe', '--ff-launch-owner=electron'],
    () => 'dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd',
  );
  assert.equal(
    generated.launchNonce,
    'dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd',
    'wrapper should generate a safe nonce when callers do not provide one',
  );
}

async function main() {
  assert.throws(() => getLifecycleRuntimeOwnerPipePath(''), /valid smoke-test nonce/);
  assert.throws(() => getLifecycleRuntimeOwnerPipePath('../another-pipe'), /valid smoke-test nonce/);
  if (process.platform === 'win32') {
    const regular = await acquireRuntimeOwnerLock({ owner: 'active-desktop-test' });
    const probePath = getLifecycleRuntimeOwnerPipePath('a'.repeat(32));
    const probe = await acquireRuntimeOwnerLock({ owner: 'lifecycle-test', path: probePath });
    try {
      assert.equal(regular.acquired, true);
      assert.equal(probe.acquired, true, 'lifecycle lock can coexist with an active desktop');
      for (const lockOptions of [{}, { path: probePath }]) {
        const contender = await acquireRuntimeOwnerLock({ owner: 'contender', ...lockOptions });
        if (contender.acquired) await contender.release();
        assert.equal(contender.acquired, false, 'both locks still reject competing owners');
      }
    } finally {
      if (probe.acquired) await probe.release();
      if (regular.acquired) await regular.release();
    }
  }
  const root = path.resolve(__dirname, '..', '..');
  verifyCanonicalWrapperOwnership();

  const port = await findFreePort();
  assert.ok(port > 0, 'test port should be allocated');
  assert.equal(normalizeLockPort(port), port);

  const electronLock = await acquireRuntimeOwnerLock({ owner: 'electron-test', port });
  assert.equal(electronLock.acquired, true, 'first launch mode should acquire the lock');

  const standaloneLock = await acquireRuntimeOwnerLock({ owner: 'standalone-test', port });
  assert.equal(standaloneLock.acquired, false, 'second launch mode should fail closed');

  await electronLock.release();
  await electronLock.release();

  const replacementLock = await acquireRuntimeOwnerLock({ owner: 'replacement-test', port });
  assert.equal(replacementLock.acquired, true, 'lock should be reusable after owner shutdown');
  await replacementLock.release();

  const wrapper = path.join(root, 'scripts', 'start-backend-runtime.js');
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-runtime-owner-lock-'));
  const wsPort = await findFreePort();
  let httpPort = await findFreePort();
  while (httpPort === wsPort) httpPort = await findFreePort();
  const env = {
    ...process.env,
    NODE_OPTIONS: [process.env.NODE_OPTIONS, `--require ${JSON.stringify(identityFixture)}`].filter(Boolean).join(' '),
    APPDATA: path.join(tempRoot, 'AppData', 'Roaming'),
    LOCALAPPDATA: path.join(tempRoot, 'AppData', 'Local'),
    USERPROFILE: tempRoot,
  };
  const args = [
    wrapper,
    '--mock',
    '--ws-port', String(wsPort),
    '--http-port', String(httpPort),
    '--ff-launch-owner=batch',
    `--ff-launch-nonce=${SAFE_TEST_NONCE}`,
  ];
  const firstWrapper = spawn(process.execPath, args, {
    cwd: root,
    env,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let hardDeathWrapper = null;

  try {
    await waitForReady(firstWrapper);

    // The lock is per Windows user, not per mutable USERPROFILE value. The
    // wrapper deliberately runs with a temporary home while this parent keeps
    // its normal environment, so both processes must still contend on one lock.
    const crossEnvironmentLock = await acquireRuntimeOwnerLock({ owner: 'parent-cross-env-check' });
    if (crossEnvironmentLock.acquired) await crossEnvironmentLock.release();
    assert.equal(crossEnvironmentLock.acquired, false, 'same-user launches with different USERPROFILE values should share the default lock');

    const blockedWrapper = spawn(process.execPath, args, {
      cwd: root,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const blockedExit = await waitForExit(blockedWrapper, 5000);
    assert.equal(blockedExit.code, 2, 'second standalone wrapper should fail before spawning');

    firstWrapper.stdin.end(`${JSON.stringify({ type: 'shutdown', reason: 'runtime_owner_lock_test' })}\n`);
    const firstExit = await waitForExit(firstWrapper);
    assert.equal(firstExit.code, 0, 'owning wrapper should release its lock after graceful backend exit');

    const afterWrapperLock = await acquireRuntimeOwnerLock({ owner: 'after-wrapper-test' });
    assert.equal(afterWrapperLock.acquired, true, 'standalone wrapper should release the shared default lock');
    await afterWrapperLock.release();

    if (process.platform === 'win32') {
      hardDeathWrapper = spawn(process.execPath, args, {
        cwd: root,
        env,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      await waitForReady(hardDeathWrapper);

      // Redirected wrapper input ending must not masquerade as wrapper death.
      hardDeathWrapper.stdin.end();
      await delay(300);
      assert.equal(hardDeathWrapper.exitCode, null, 'wrapper should remain alive after redirected stdin EOF');
      const openStates = await Promise.all([wsPort, httpPort].map((value) => isPortOpen(value)));
      assert.deepEqual(openStates, [true, true], 'backend should remain available while its wrapper is alive');

      // SIGKILL maps to TerminateProcess on Windows and targets this direct
      // child only (there is deliberately no process-tree termination). The
      // dedicated stdin pipe must close and make the backend exit on its own.
      assert.equal(hardDeathWrapper.kill('SIGKILL'), true, 'wrapper hard kill should be delivered');
      await waitForExit(hardDeathWrapper, 5000);
      await waitForPortsReleased([wsPort, httpPort]);

      const afterDeathLock = await waitForDefaultLock();
      await afterDeathLock.release();
    }
  } finally {
    forceCleanup(firstWrapper);
    forceCleanup(hardDeathWrapper);
    forceCleanupPorts([wsPort, httpPort]);
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }

  console.log('Runtime owner lock test passed');
}

main().catch((error) => {
  console.error(error && error.stack ? error.stack : String(error));
  process.exit(1);
});
