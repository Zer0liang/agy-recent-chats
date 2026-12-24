import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEBUG_FLAG = '--remote-debugging-port=0';
export const AUTO_RELAUNCH_COOLDOWN_MS = 3 * 60 * 1000;

const SCRUB_ENV_EXACT = new Set([
  'ELECTRON_RUN_AS_NODE',
  'NODE_OPTIONS',
  'NODE_USE_ENV_PROXY',
  'ANTIGRAVITY_LS_ADDRESS',
  'ANTIGRAVITY_CSRF_TOKEN',
  'ANTIGRAVITY_AGENTAPI_EXE'
]);
const SCRUB_ENV_PREFIXES = ['ANTIGRAVITY_SIDECAR_', 'AGY_RECENT_'];

export function buildCleanLaunchEnv(baseEnv = process.env) {
  const env = { ...(baseEnv || {}) };
  for (const key of Object.keys(env)) {
    const upper = key.toUpperCase();
    if (SCRUB_ENV_EXACT.has(upper) || SCRUB_ENV_PREFIXES.some(p => upper.startsWith(p))) {
      delete env[key];
    }
  }
  return env;
}

export function buildWorkerLaunchEnv(
  baseEnv = process.env,
  { app = '', platform = process.platform, execPath = process.execPath } = {}
) {
  const env = {
    ...buildCleanLaunchEnv(baseEnv),
    AGY_RECENT_WORKER_APP: app,
    AGY_RECENT_WORKER_PLATFORM: platform
  };
  if (baseEnv?.ELECTRON_RUN_AS_NODE || /Antigravity|Electron/i.test(String(execPath || ''))) {
    env.ELECTRON_RUN_AS_NODE = String(baseEnv?.ELECTRON_RUN_AS_NODE || '1');
  }
  return env;
}

export function isRemoteSshEnv(env = process.env, platform = process.platform) {
  if (platform === 'win32') return false;
  if (env?.ANTIGRAVITY_VSCODE_HOST === '1') return true;
  if (env?.DISPLAY || env?.WAYLAND_DISPLAY) return false;
  if (platform === 'darwin') return false;
  return Boolean(env?.SSH_CONNECTION || env?.SSH_CLIENT || env?.SSH_TTY);
}

export function resolveAntigravityApp({ platform = process.platform, env = process.env, home = homedir() } = {}) {
  if (platform === 'darwin') {
    const candidates = [
      '/Applications/Antigravity.app',
      join(home, 'Applications', 'Antigravity.app')
    ];
    for (const c of candidates) {
      if (existsSync(c)) return c;
    }
    return '/Applications/Antigravity.app';
  }
  if (platform === 'win32') {
    const localAppData = env?.LOCALAPPDATA || join(home, 'AppData', 'Local');
    const candidates = [
      join(localAppData, 'Programs', 'Antigravity', 'Antigravity.exe'),
      join(localAppData, 'Antigravity', 'Antigravity.exe')
    ];
    for (const c of candidates) {
      if (existsSync(c)) return c;
    }
    return candidates[0];
  }
  return 'antigravity';
}

export function buildManualLaunchCommand({ platform = process.platform, env = process.env, home = homedir() } = {}) {
  const app = resolveAntigravityApp({ platform, env, home });
  if (platform === 'darwin') {
    return `open -a "${app}" --args ${DEBUG_FLAG}`;
  }
  if (platform === 'win32') {
    return `"${app}" ${DEBUG_FLAG}`;
  }
  return `${app} ${DEBUG_FLAG}`;
}

function readRelaunchState(statePath) {
  if (!existsSync(statePath)) return {};
  try {
    const parsed = JSON.parse(readFileSync(statePath, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeRelaunchState(statePath, state) {
  mkdirSync(dirname(statePath), { recursive: true });
  const tmp = `${statePath}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n', 'utf8');
  renameSync(tmp, statePath);
}

export function evaluateAutoRelaunch({
  statePath,
  nowMs = Date.now(),
  cooldownMs = AUTO_RELAUNCH_COOLDOWN_MS,
  currentParentPid = process.ppid,
  autoRelaunchEnabled = true,
  remoteSsh = false
} = {}) {
  if (!autoRelaunchEnabled) return { allowed: false, reason: 'disabled' };
  if (remoteSsh) return { allowed: false, reason: 'remote-ssh' };
  const state = statePath ? readRelaunchState(statePath) : {};
  const lastAt = Number(state.lastAttemptAtMs || 0);
  if (lastAt > 0 && nowMs - lastAt < cooldownMs) {
    return { allowed: false, reason: 'cooldown', retryAfterMs: cooldownMs - (nowMs - lastAt) };
  }
  if (currentParentPid > 1 && Number(state.lastParentPid || 0) === currentParentPid) {
    return { allowed: false, reason: 'same-parent' };
  }
  return { allowed: true, reason: 'ok' };
}

export function recordRelaunchAttempt(statePath, { nowMs = Date.now(), parentPid = process.ppid } = {}) {
  try {
    writeRelaunchState(statePath, { lastAttemptAtMs: nowMs, lastParentPid: parentPid });
  } catch {}
}

export function recordDebugPortReady(statePath, { nowMs = Date.now() } = {}) {
  try {
    const prev = readRelaunchState(statePath);
    writeRelaunchState(statePath, { ...prev, lastReadyAtMs: nowMs, lastAttemptAtMs: 0, lastParentPid: 0 });
  } catch {}
}

export function scheduleRelaunch({
  dataDir,
  platform = process.platform,
  env = process.env,
  home = homedir(),
  manual = false
} = {}) {
  const app = resolveAntigravityApp({ platform, env, home });
  const command = buildManualLaunchCommand({ platform, env, home });
  const statePath = join(dataDir, 'relaunch-state.json');
  if (!manual) {
    recordRelaunchAttempt(statePath);
  }
  const workerPath = fileURLToPath(import.meta.url);
  const workerEnv = buildWorkerLaunchEnv(env, { app, platform, execPath: process.execPath });
  const child = spawn(process.execPath, [workerPath, '--run-worker'], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    env: workerEnv
  });
  child.unref();
  return { ok: true, app, command };
}

const sleep = ms => new Promise(res => setTimeout(res, ms));

export function getMacAntigravityPids(spawnSyncImpl = spawnSync, selfPid = process.pid) {
  const r = spawnSyncImpl('/usr/bin/pgrep', ['-a', '-x', 'Antigravity'], { encoding: 'utf8', timeout: 2000 });
  if (r.status !== 0) return [];
  return String(r.stdout || '')
    .split(/\s+/)
    .map(s => Number(s.trim()))
    .filter(pid => Number.isInteger(pid) && pid > 1 && pid !== selfPid);
}

function isMacAntigravityRunning() {
  return getMacAntigravityPids().length > 0;
}

function isWinAntigravityRunning() {
  const r = spawnSync('tasklist', ['/FI', 'IMAGENAME eq Antigravity.exe', '/NH'], { encoding: 'utf8', timeout: 3000, windowsHide: true });
  return r.status === 0 && /Antigravity\.exe/i.test(r.stdout || '');
}

async function runWorker() {
  const platform = process.env.AGY_RECENT_WORKER_PLATFORM || process.platform;
  const app = process.env.AGY_RECENT_WORKER_APP || resolveAntigravityApp({ platform });
  const cleanEnv = buildCleanLaunchEnv(process.env);

  if (platform === 'darwin') {
    let quitOk = false;
    try {
      const r = spawnSync('/usr/bin/osascript', ['-e', 'tell application "Antigravity" to quit'], {
        stdio: 'ignore',
        timeout: 4000
      });
      quitOk = r.status === 0;
    } catch {}
    if (!quitOk) {
      for (const pid of getMacAntigravityPids()) {
        try { process.kill(pid, 'SIGTERM'); } catch {}
      }
    }
    for (let i = 0; i < 40; i++) {
      if (!isMacAntigravityRunning()) break;
      await sleep(350);
    }
    if (isMacAntigravityRunning()) return;
    await sleep(400);
    spawnSync('/usr/bin/open', ['-a', app, '--args', DEBUG_FLAG], {
      stdio: 'ignore',
      env: cleanEnv,
      timeout: 5000
    });
    return;
  }

  if (platform === 'win32') {
    try {
      spawnSync('taskkill', ['/IM', 'Antigravity.exe'], { stdio: 'ignore', windowsHide: true, timeout: 4000 });
    } catch {}
    for (let i = 0; i < 30; i++) {
      if (!isWinAntigravityRunning()) break;
      await sleep(350);
    }
    await sleep(300);
    const child = spawn(app, [DEBUG_FLAG], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      env: cleanEnv
    });
    child.unref();
    return;
  }

  await sleep(600);
  const child = spawn(app, [DEBUG_FLAG], {
    detached: true,
    stdio: 'ignore',
    env: cleanEnv
  });
  child.unref();
}

const isWorkerRun = (() => {
  if (!process.argv.includes('--run-worker') || !process.argv[1]) return false;
  return resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
})();

if (isWorkerRun) {
  void runWorker().finally(() => process.exit(0));
}
