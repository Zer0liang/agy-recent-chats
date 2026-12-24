import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  AUTO_RELAUNCH_COOLDOWN_MS,
  buildCleanLaunchEnv,
  buildManualLaunchCommand,
  buildWorkerLaunchEnv,
  DEBUG_FLAG,
  evaluateAutoRelaunch,
  getMacAntigravityPids,
  recordDebugPortReady,
  recordRelaunchAttempt
} from '../sidecars/recent_chats/lib/relaunch.mjs';

test('buildCleanLaunchEnv scrubs Electron/sidecar/node bootstrap vars', () => {
  const cleaned = buildCleanLaunchEnv({
    PATH: '/usr/bin',
    HOME: '/Users/demo',
    ELECTRON_RUN_AS_NODE: '1',
    NODE_OPTIONS: '--inspect',
    ANTIGRAVITY_SIDECAR_WEB_PORT: '12345',
    ANTIGRAVITY_SIDECAR_UI_TOKEN: 'secret',
    AGY_RECENT_WORKER_APP: '/tmp/app'
  });
  assert.equal(cleaned.PATH, '/usr/bin');
  assert.equal(cleaned.HOME, '/Users/demo');
  assert.equal(cleaned.ELECTRON_RUN_AS_NODE, undefined);
  assert.equal(cleaned.NODE_OPTIONS, undefined);
  assert.equal(cleaned.ANTIGRAVITY_SIDECAR_WEB_PORT, undefined);
  assert.equal(cleaned.AGY_RECENT_WORKER_APP, undefined);
});

test('buildWorkerLaunchEnv preserves ELECTRON_RUN_AS_NODE for Electron Helper while scrubbing sidecar vars', () => {
  const helperEnv = buildWorkerLaunchEnv(
    {
      PATH: '/usr/bin',
      ELECTRON_RUN_AS_NODE: '1',
      NODE_OPTIONS: '--inspect',
      ANTIGRAVITY_SIDECAR_WEB_PORT: '12345'
    },
    {
      app: '/Applications/Antigravity.app',
      platform: 'darwin',
      execPath: '/Applications/Antigravity.app/Contents/Frameworks/Antigravity Helper.app/Contents/MacOS/Antigravity Helper'
    }
  );
  assert.equal(helperEnv.ELECTRON_RUN_AS_NODE, '1');
  assert.equal(helperEnv.NODE_OPTIONS, undefined);
  assert.equal(helperEnv.ANTIGRAVITY_SIDECAR_WEB_PORT, undefined);
  assert.equal(helperEnv.AGY_RECENT_WORKER_APP, '/Applications/Antigravity.app');
  assert.equal(helperEnv.AGY_RECENT_WORKER_PLATFORM, 'darwin');

  // Plain node binary without ELECTRON_RUN_AS_NODE stays clean
  const plainNodeEnv = buildWorkerLaunchEnv(
    { PATH: '/usr/bin' },
    { app: '/Applications/Antigravity.app', platform: 'darwin', execPath: '/usr/local/bin/node' }
  );
  assert.equal(plainNodeEnv.ELECTRON_RUN_AS_NODE, undefined);
});

test('getMacAntigravityPids includes ancestor processes via pgrep -a and excludes self PID', () => {
  const calls = [];
  const pids = getMacAntigravityPids((cmd, args) => {
    calls.push([cmd, args]);
    return { status: 0, stdout: '19342\n99999\n' };
  }, 99999);
  assert.deepEqual(calls, [['/usr/bin/pgrep', ['-a', '-x', 'Antigravity']]]);
  assert.deepEqual(pids, [19342]);
});

test('buildManualLaunchCommand formats per-platform commands with debug flag', () => {
  const mac = buildManualLaunchCommand({ platform: 'darwin', home: '/Users/u' });
  assert.ok(mac.startsWith('open -a ') && mac.includes(DEBUG_FLAG));

  const win = buildManualLaunchCommand({ platform: 'win32', env: { LOCALAPPDATA: 'C:\\Local' }, home: 'C:\\Users\\u' });
  assert.ok(win.includes('Antigravity.exe') && win.includes(DEBUG_FLAG));

  const linux = buildManualLaunchCommand({ platform: 'linux', home: '/home/u' });
  assert.equal(linux, `antigravity ${DEBUG_FLAG}`);
});

test('evaluateAutoRelaunch enforces standalone disabled, SSH, and anti-loop circuit breaker', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-recent-relaunch-'));
  const statePath = join(dir, 'relaunch-state.json');
  try {
    assert.equal(evaluateAutoRelaunch({ statePath, autoRelaunchEnabled: false }).reason, 'disabled');
    assert.equal(evaluateAutoRelaunch({ statePath, remoteSsh: true }).reason, 'remote-ssh');

    const t0 = 1_700_000_000_000;
    assert.deepEqual(
      evaluateAutoRelaunch({ statePath, nowMs: t0, currentParentPid: 2222 }),
      { allowed: true, reason: 'ok' }
    );

    recordRelaunchAttempt(statePath, { nowMs: t0, parentPid: 2222 });
    assert.equal(
      evaluateAutoRelaunch({ statePath, nowMs: t0 + 10_000, currentParentPid: 3333 }).reason,
      'cooldown'
    );
    assert.equal(
      evaluateAutoRelaunch({ statePath, nowMs: t0 + AUTO_RELAUNCH_COOLDOWN_MS + 1000, currentParentPid: 2222 }).reason,
      'same-parent'
    );
    assert.equal(
      evaluateAutoRelaunch({ statePath, nowMs: t0 + AUTO_RELAUNCH_COOLDOWN_MS + 1000, currentParentPid: 3333 }).allowed,
      true
    );

    recordDebugPortReady(statePath, { nowMs: t0 + 5000 });
    assert.equal(
      evaluateAutoRelaunch({ statePath, nowMs: t0 + 6000, currentParentPid: 2222 }).allowed,
      true
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
