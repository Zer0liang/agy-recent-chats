import { randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, unlinkSync, watch, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCdpInjector, readDebugPort } from './lib/cdp.mjs';
import {
  buildManualLaunchCommand,
  evaluateAutoRelaunch,
  isRemoteSshEnv,
  recordDebugPortReady,
  scheduleRelaunch
} from './lib/relaunch.mjs';
import { createSettingsStore, getPluginDataDir } from './lib/settings.mjs';
import { startSidecarWebUi } from './lib/sidecar-ui.mjs';
import { createUpdateChecker } from './lib/updates.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = getPluginDataDir();
const PID_FILE = join(DATA_DIR, 'sidecar.pid');
const IS_MANAGED_SIDECAR = Boolean(process.env.ANTIGRAVITY_SIDECAR_WEB_PORT);
const VERSION = (() => {
  try {
    return JSON.parse(readFileSync(new URL('../../plugin.json', import.meta.url), 'utf8')).version || '1.0.0';
  } catch {
    return '1.0.0';
  }
})();
const API_TOKEN = randomBytes(24).toString('hex');

const IS_DIRECT_RUN = (() => {
  if (!process.argv[1]) return false;
  const norm = p => {
    let target = resolve(p);
    try { target = realpathSync(target); } catch {}
    return process.platform === 'win32' ? target.toLowerCase() : target;
  };
  return norm(fileURLToPath(import.meta.url)) === norm(process.argv[1]);
})();

function isValidToken(provided, expected = API_TOKEN) {
  const a = Buffer.from(String(provided || ''), 'utf8');
  const b = Buffer.from(String(expected || ''), 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function isAllowedOrigin(origin) {
  if (!origin) return true;
  return /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(origin);
}

function sendJson(res, status, data, origin = '') {
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  };
  if (origin && isAllowedOrigin(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
  }
  res.writeHead(status, headers);
  res.end(JSON.stringify(data));
}

function readJsonBody(req, maxBytes = 8192) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', chunk => {
      raw += chunk;
      if (raw.length > maxBytes) {
        reject(new Error('Body too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw.trim()) { resolve({}); return; }
      try { resolve(JSON.parse(raw)); }
      catch { reject(new Error('Invalid JSON')); }
    });
    req.on('error', reject);
  });
}

export function startLocalApiServer({ settingsStore, updateChecker, getCdp, token = API_TOKEN } = {}) {
  return new Promise((resolve, reject) => {
    const server = createServer(async (req, res) => {
      const origin = String(req.headers.origin || '');
      if (origin && !isAllowedOrigin(origin)) {
        sendJson(res, 403, { ok: false, error: 'Forbidden origin' });
        return;
      }
      if (req.method === 'OPTIONS') {
        const headers = {
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type'
        };
        if (origin && isAllowedOrigin(origin)) {
          headers['Access-Control-Allow-Origin'] = origin;
        }
        res.writeHead(204, headers);
        res.end();
        return;
      }

      const url = new URL(req.url || '/', 'http://127.0.0.1');
      if (url.pathname === '/healthz') {
        sendJson(res, 200, { ok: true, version: VERSION, managed: IS_MANAGED_SIDECAR }, origin);
        return;
      }

      if (!isValidToken(url.searchParams.get('token'), token)) {
        sendJson(res, 401, { ok: false, error: 'Unauthorized' }, origin);
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/update') {
        const update = updateChecker ? updateChecker.getState() : { showBanner: false, hasUpdate: false };
        sendJson(res, 200, { ok: true, update }, origin);
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/settings') {
        sendJson(res, 200, { ok: true, settings: settingsStore.get() }, origin);
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/settings') {
        try {
          const patch = await readJsonBody(req);
          const next = settingsStore.set(patch);
          void getCdp?.()?.pushSettings?.(next);
          sendJson(res, 200, { ok: true, settings: next }, origin);
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err?.message || 'Invalid settings' }, origin);
        }
        return;
      }

      sendJson(res, 404, { ok: false, error: 'Not found' }, origin);
    });

    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: addr.port });
    });
  });
}

if (IS_DIRECT_RUN) {
  try {
    mkdirSync(DATA_DIR, { recursive: true });
    if (existsSync(PID_FILE)) {
      const oldPid = Number(readFileSync(PID_FILE, 'utf8').trim());
      if (Number.isInteger(oldPid) && oldPid > 0 && oldPid !== process.pid) {
        try { process.kill(oldPid, 'SIGTERM'); } catch {}
      }
    }
    writeFileSync(PID_FILE, String(process.pid), 'utf8');
  } catch {}

  const settingsStore = createSettingsStore(DATA_DIR);
  let cdpInjector = null;
  const updateChecker = createUpdateChecker({
    dataDir: DATA_DIR,
    currentVersion: VERSION,
    getEnabled: () => settingsStore.get().checkUpdates !== false,
    onUpdateState: next => {
      void cdpInjector?.pushUpdate?.(next);
    }
  });

  const { server: apiServer, port: apiPort } = await startLocalApiServer({
    settingsStore,
    updateChecker,
    getCdp: () => cdpInjector,
    token: API_TOKEN
  });
  const apiBase = `http://127.0.0.1:${apiPort}`;

  cdpInjector = createCdpInjector({
    apiBase,
    token: API_TOKEN,
    version: VERSION,
    getSettings: () => settingsStore.get()
  });
  cdpInjector.start();
  updateChecker.start();

  const relaunchStatePath = join(DATA_DIR, 'relaunch-state.json');
  const remoteSsh = isRemoteSshEnv();
  const manualCommand = buildManualLaunchCommand();

  const closeSidecarUi = await startSidecarWebUi({
    version: VERSION,
    getStatus: () => ({
      settings: settingsStore.get(),
      cdp: cdpInjector.getStatus(),
      update: updateChecker.getState(),
      manualCommand
    }),
    onSetSettings: async patch => {
      const next = settingsStore.set(patch);
      await cdpInjector.pushSettings(next);
      void cdpInjector.pushUpdate(updateChecker.getState());
      return next;
    },
    onResetSettings: async () => {
      const next = settingsStore.reset();
      await cdpInjector.pushSettings(next);
      void cdpInjector.pushUpdate(updateChecker.getState());
      return next;
    },
    onCheckUpdate: async () => updateChecker.check({ force: true }),
    onDismissUpdate: async version => updateChecker.dismiss(version),
    onRelaunch: async () => scheduleRelaunch({ dataDir: DATA_DIR, manual: true })
  });

  // Cold-start auto-relaunch: if Antigravity started without a debug port after the
  // startup grace window, relaunch once with --remote-debugging-port=0 (loop-protected).
  if (IS_MANAGED_SIDECAR) {
    const checkColdStart = setTimeout(() => {
      if (cdpInjector.isConnected() || readDebugPort() > 0) {
        recordDebugPortReady(relaunchStatePath);
        return;
      }
      const current = settingsStore.get();
      if (!current.enabled) return;
      const decision = evaluateAutoRelaunch({
        statePath: relaunchStatePath,
        autoRelaunchEnabled: current.autoRelaunch,
        remoteSsh
      });
      if (decision.allowed) {
        scheduleRelaunch({ dataDir: DATA_DIR, manual: false });
      }
    }, 8000);
    checkColdStart.unref?.();
  }

  const cleanupPid = () => {
    try {
      if (existsSync(PID_FILE) && Number(readFileSync(PID_FILE, 'utf8').trim()) === process.pid) {
        unlinkSync(PID_FILE);
      }
    } catch {}
  };

  let shuttingDown = false;
  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    updateChecker?.stop?.();
    cdpInjector?.stop();
    void Promise.resolve(cdpInjector?.disposeInjected?.()).finally(() => {
      try { apiServer.close(); } catch {}
      void Promise.resolve(closeSidecarUi?.()).finally(() => {
        cleanupPid();
        setTimeout(() => process.exit(0), 80);
      });
    });
  };

  if (IS_MANAGED_SIDECAR) {
    let reloadTimer = null;
    try {
      const watcher = watch(HERE, { recursive: true }, (_ev, filename) => {
        if (!filename || !/\.(?:mjs|js|json)$/i.test(String(filename))) return;
        clearTimeout(reloadTimer);
        reloadTimer = setTimeout(shutdown, 350);
      });
      watcher.unref?.();
    } catch {}
  } else {
    let missedTicks = 0;
    const orphanGuard = setInterval(() => {
      if (cdpInjector?.isConnected() || readDebugPort() > 0) {
        missedTicks = 0;
      } else if (++missedTicks >= 3) {
        shutdown();
      }
    }, 5000);
    orphanGuard.unref?.();
  }

  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  setInterval(() => {}, 1 << 30);
}
