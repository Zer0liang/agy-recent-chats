import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import http from 'node:http';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { buildInjectScript } from './ui-inject.mjs';

const AUTH_SCREEN_RE = /^\/(?:onboarding|login|signin|welcome)(?:\/|$)/i;

export function resolveDevToolsPortFile(env = process.env, home = homedir(), platform = process.platform) {
  if (env?.AGY_DEVTOOLS_PORT_FILE) return env.AGY_DEVTOOLS_PORT_FILE;
  if (platform === 'win32') {
    return join(env?.APPDATA || join(home, 'AppData', 'Roaming'), 'Antigravity', 'DevToolsActivePort');
  }
  if (platform === 'darwin') {
    return join(home, 'Library', 'Application Support', 'Antigravity', 'DevToolsActivePort');
  }
  return join(env?.XDG_CONFIG_HOME || join(home, '.config'), 'Antigravity', 'DevToolsActivePort');
}

export function readDebugPort(env = process.env, home = homedir(), platform = process.platform) {
  const portFile = resolveDevToolsPortFile(env, home, platform);
  if (!existsSync(portFile)) return 0;
  try {
    const lines = readFileSync(portFile, 'utf8').trim().split(/\r?\n/);
    const port = Number(lines[0]);
    return Number.isInteger(port) && port > 0 && port <= 65535 ? port : 0;
  } catch {
    return 0;
  }
}

export function isHubTargetUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || ''));
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
  const host = parsed.hostname.toLowerCase();
  if (host !== '127.0.0.1' && host !== 'localhost' && host !== '[::1]') return false;
  if (!parsed.port) return false;
  if (AUTH_SCREEN_RE.test(parsed.pathname)) return false;
  return true;
}

export function isHubWebSocketUrl(rawWsUrl, expectedPort = 0) {
  let parsed;
  try {
    parsed = new URL(String(rawWsUrl || ''));
  } catch {
    return false;
  }
  if (parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') return false;
  const host = parsed.hostname.toLowerCase();
  if (host !== '127.0.0.1' && host !== 'localhost' && host !== '[::1]') return false;
  const port = Number(parsed.port);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) return false;
  if (expectedPort > 0 && port !== expectedPort) return false;
  if (!/^\/devtools\/page\/[^/?#]+/.test(parsed.pathname)) return false;
  return true;
}

export function isHubTarget(target, expectedPort = 0) {
  if (!target || target.type !== 'page' || !target.webSocketDebuggerUrl) return false;
  return isHubTargetUrl(target.url) && isHubWebSocketUrl(target.webSocketDebuggerUrl, expectedPort);
}

function fetchJson(url, timeoutMs = 2500) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { agent: false, timeout: timeoutMs }, res => {
      let raw = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { raw += chunk; });
      res.on('end', () => {
        try { resolve(JSON.parse(raw)); }
        catch (err) { reject(err); }
      });
    });
    req.on('timeout', () => { req.destroy(new Error('timeout')); });
    req.on('error', reject);
  });
}

function evalOnTarget(wsUrl, expression, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const ws = new WebSocket(wsUrl);
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { ws.close(); } catch {}
      reject(new Error('cdp eval timeout'));
    }, timeoutMs);

    ws.addEventListener('open', () => {
      ws.send(JSON.stringify({
        id: 1,
        method: 'Runtime.evaluate',
        params: { expression, returnByValue: true, awaitPromise: false }
      }));
    });
    ws.addEventListener('message', event => {
      if (settled) return;
      try {
        const msg = JSON.parse(String(event.data || '{}'));
        if (msg.id === 1) {
          settled = true;
          clearTimeout(timer);
          try { ws.close(); } catch {}
          resolve(msg.result?.result?.value);
        }
      } catch {}
    });
    ws.addEventListener('error', err => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
  });
}

export function createCdpInjector({ apiBase, token, version = '1.0.0', getSettings }) {
  let timer = null;
  let running = false;
  let inFlight = false;
  let connected = false;
  let lastPort = 0;
  let lastTargetCount = 0;
  let lastWsUrls = [];

  let cachedSettingsKey = '';
  let cachedSettingsSig = '';
  let cachedBundleHash = '';
  let cachedExpr = '';

  const canonicalSettingsKey = settings => {
    const src = settings && typeof settings === 'object' ? settings : {};
    const sorted = {};
    for (const k of Object.keys(src).sort()) sorted[k] = src[k];
    return JSON.stringify(sorted);
  };

  const hashSettings = settingsKey => createHash('sha256').update(settingsKey).digest('hex').slice(0, 12);

  const getBundle = settings => {
    const settingsKey = canonicalSettingsKey(settings);
    if (cachedExpr && settingsKey === cachedSettingsKey) {
      return { bundleHash: cachedBundleHash, settingsSig: cachedSettingsSig, expr: cachedExpr };
    }
    if (!cachedBundleHash) {
      const template = buildInjectScript({ apiBase, token, version, settings: {}, bundleHash: '', settingsSig: '' });
      cachedBundleHash = createHash('sha256').update(template).digest('hex').slice(0, 16);
    }
    const settingsSig = hashSettings(settingsKey);
    const expr = buildInjectScript({ apiBase, token, version, settings, bundleHash: cachedBundleHash, settingsSig });
    cachedSettingsKey = settingsKey;
    cachedSettingsSig = settingsSig;
    cachedExpr = expr;
    return { bundleHash: cachedBundleHash, settingsSig, expr };
  };

  const tick = async () => {
    if (!running || inFlight) return;
    inFlight = true;
    try {
      const port = readDebugPort();
      lastPort = port;
      if (!port) {
        connected = false;
        lastTargetCount = 0;
        lastWsUrls = [];
        return;
      }
      const targets = await fetchJson(`http://127.0.0.1:${port}/json/list`);
      if (!Array.isArray(targets)) return;
      const hubPages = targets.filter(t => isHubTarget(t, port));
      connected = true;
      lastTargetCount = hubPages.length;
      lastWsUrls = hubPages.map(p => p.webSocketDebuggerUrl);
      if (!hubPages.length) return;

      const settings = typeof getSettings === 'function' ? getSettings() : {};
      const { bundleHash, settingsSig, expr } = getBundle(settings);
      const probeExpr = `globalThis.__agyRecentChats?.active&&globalThis.__agyRecentChats.bundleHash===${JSON.stringify(bundleHash)}&&globalThis.__agyRecentChats.token===${JSON.stringify(token)}?{upToDate:true,settingsSynced:globalThis.__agyRecentChats.settingsSig===${JSON.stringify(settingsSig)}}:{upToDate:false}`;
      const applyExpr = `globalThis.__agyRecentChats?.applySettings?.(${JSON.stringify(settings)},${JSON.stringify(settingsSig)})`;
      for (const page of hubPages) {
        try {
          const probe = await evalOnTarget(page.webSocketDebuggerUrl, probeExpr, 2000);
          if (probe && typeof probe === 'object' && probe.upToDate === true) {
            if (probe.settingsSynced !== true) {
              await evalOnTarget(page.webSocketDebuggerUrl, applyExpr, 2500);
            }
            continue;
          }
          await evalOnTarget(page.webSocketDebuggerUrl, expr);
        } catch {}
      }
    } catch {
      connected = false;
      lastTargetCount = 0;
      lastWsUrls = [];
    } finally {
      inFlight = false;
    }
  };

  const pushSettings = async nextSettings => {
    const settingsKey = canonicalSettingsKey(nextSettings);
    const settingsSig = hashSettings(settingsKey);
    cachedSettingsKey = settingsKey;
    cachedSettingsSig = settingsSig;
    cachedExpr = '';
    if (!lastWsUrls.length) {
      await tick();
      return;
    }
    const expr = `globalThis.__agyRecentChats?.applySettings?.(${JSON.stringify(nextSettings)},${JSON.stringify(settingsSig)})`;
    await Promise.allSettled(lastWsUrls.map(wsUrl => evalOnTarget(wsUrl, expr, 2500)));
  };

  const pushUpdate = async updateState => {
    if (!lastWsUrls.length) return;
    const expr = `globalThis.__agyRecentChats?.applyUpdate?.(${JSON.stringify(updateState || null)})`;
    await Promise.allSettled(lastWsUrls.map(wsUrl => evalOnTarget(wsUrl, expr, 2000)));
  };

  const disposeInjected = async () => {
    if (!lastWsUrls.length) return;
    const expr = `if(globalThis.__agyRecentChats?.token===${JSON.stringify(token)})globalThis.__agyRecentChats.dispose()`;
    await Promise.allSettled(lastWsUrls.map(wsUrl => evalOnTarget(wsUrl, expr, 1500)));
  };

  return {
    start(intervalMs = 8000) {
      if (running) return;
      running = true;
      void tick();
      timer = setInterval(() => { void tick(); }, intervalMs);
      timer.unref?.();
    },
    stop() {
      running = false;
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
    },
    tick,
    pushSettings,
    pushUpdate,
    disposeInjected,
    isConnected() {
      return connected;
    },
    getStatus() {
      return {
        connected,
        debugPort: lastPort,
        targetCount: lastTargetCount
      };
    }
  };
}
