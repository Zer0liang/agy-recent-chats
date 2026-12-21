import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCdpInjector, isHubTarget, isHubTargetUrl, resolveDevToolsPortFile } from '../sidecars/recent_chats/lib/cdp.mjs';
import { renderSidecarHtml } from '../sidecars/recent_chats/lib/sidecar-ui.mjs';
import { buildInjectScript } from '../sidecars/recent_chats/lib/ui-inject.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

function collectRepoFiles(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (['.git', 'node_modules', 'dist'].includes(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) collectRepoFiles(full, out);
    else out.push(full);
  }
  return out;
}

test('resolveDevToolsPortFile handles darwin, win32, linux, and env override', () => {
  assert.equal(
    resolveDevToolsPortFile({ AGY_DEVTOOLS_PORT_FILE: '/custom/port' }, '/home/u', 'linux'),
    '/custom/port'
  );
  assert.ok(resolveDevToolsPortFile({}, '/Users/u', 'darwin').endsWith('Library/Application Support/Antigravity/DevToolsActivePort'));
  assert.ok(resolveDevToolsPortFile({ APPDATA: 'C:\\AppData' }, 'C:\\Users\\u', 'win32').includes('Antigravity'));
  assert.ok(resolveDevToolsPortFile({ XDG_CONFIG_HOME: '/home/u/.cfg' }, '/home/u', 'linux').endsWith('.cfg/Antigravity/DevToolsActivePort'));
});

test('isHubTarget accepts Antigravity loopback hub routes and rejects auth/remote URLs', () => {
  assert.equal(isHubTargetUrl('http://127.0.0.1:49521/c/abc-123'), true);
  assert.equal(isHubTargetUrl('http://127.0.0.1:49521/'), true);
  assert.equal(isHubTargetUrl('http://localhost:49521/customizations'), true);
  assert.equal(isHubTargetUrl('http://127.0.0.1:49521/automations'), true);
  assert.equal(isHubTargetUrl('http://127.0.0.1:49521/login'), false);
  assert.equal(isHubTargetUrl('http://127.0.0.1:49521/onboarding'), false);
  assert.equal(isHubTargetUrl('https://example.com/c/abc'), false);
  assert.equal(isHubTarget({ type: 'page', url: 'http://127.0.0.1:49521/c/1', webSocketDebuggerUrl: 'ws://127.0.0.1:49521/devtools/page/1' }, 49521), true);
  assert.equal(isHubTarget({ type: 'page', url: 'http://127.0.0.1:49521/c/1', webSocketDebuggerUrl: 'ws://evil.example.com:49521/devtools/page/1' }, 49521), false);
  assert.equal(isHubTarget({ type: 'page', url: 'http://127.0.0.1:49521/c/1', webSocketDebuggerUrl: 'ws://127.0.0.1:9999/devtools/page/1' }, 49521), false);
  assert.equal(isHubTarget({ type: 'page', url: 'http://127.0.0.1:49521/c/1', webSocketDebuggerUrl: 'http://127.0.0.1:49521/devtools/page/1' }, 49521), false);
  assert.equal(isHubTarget({ type: 'page', url: 'http://127.0.0.1:49521/c/1', webSocketDebuggerUrl: 'ws://127.0.0.1:49521/not-devtools' }, 49521), false);
  assert.equal(isHubTarget({ type: 'iframe', url: 'http://127.0.0.1:49521/c/1', webSocketDebuggerUrl: 'ws://127.0.0.1:49521/devtools/page/1' }, 49521), false);
});

test('buildInjectScript and renderSidecarHtml obey security invariants and support position setting', () => {
  const script = buildInjectScript({
    apiBase: 'http://127.0.0.1:54321',
    token: 'testtoken',
    version: '1.0.0',
    settings: { enabled: true, position: 'bottom', defaultLimit: 10 },
    bundleHash: 'abc123'
  });

  assert.doesNotThrow(() => new Function(script));
  assert.equal(/\b(?:innerHTML|outerHTML|insertAdjacentHTML)\b/.test(script), false);
  assert.equal(/\beval\s*\(/.test(script), false);
  assert.ok(script.includes('data-position'));
  assert.ok(script.includes('positionBottom'));
  assert.ok(script.includes('showHoverPreview'));
  assert.ok(script.includes('contain:layout style'));
  assert.ok(script.includes('applySettingsIfChanged'));
  assert.ok(script.includes('scrollActive'));
  assert.ok(script.includes('nativeKit'));
  assert.ok(script.includes('captureSectionHeaderFromDom'));
  assert.ok(script.includes('captureRowKitFromFiber'));
  assert.ok(script.includes('probeNativeKitAsync'));
  assert.ok(script.includes('openNativeConversationMenu'));
  assert.ok(script.includes('agy-rc-native-menu-host'));
  assert.ok(script.includes('onContextMenu'));
  assert.equal(script.includes('/api/preview'), false);
  assert.equal(script.includes('agyRcDotTick'), false);
  assert.equal(script.includes('@keyframes agyRcSpin'), false);
  assert.equal(script.includes('data-tucked'), false);
  assert.equal(script.includes('agy-rc-pin'), false);
  assert.equal(script.includes('agy-rc-archive'), false);
  assert.equal(script.includes('MutationObserver'), false);

  const html = renderSidecarHtml({ version: '1.0.0', token: 'tok' });
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch, 'Expected inline script block in Sidecar HTML');
  assert.doesNotThrow(() => new Function(scriptMatch[1]), 'Inline Sidecar script must parse cleanly');
  assert.equal(/\b(?:innerHTML|outerHTML|insertAdjacentHTML)\b/.test(html), false);
  assert.equal(/\beval\s*\(/.test(html), false);
  assert.ok(html.includes('/preload.js'));
  assert.ok(html.includes('settingPosition'));
  assert.ok(html.includes('settingIncludeScheduled'));
  assert.ok(html.includes('settingCheckUpdates'));
  assert.ok(html.includes('/api/update/check'));
  assert.ok(html.includes('data-testid\', \'update-notes\''));
  assert.ok(html.includes('notesEl.textContent = String(state.update.releaseNotes)'));
  assert.ok(html.includes('if (getStateSig() === lastStateSig) return;'));
  assert.equal(html.includes("makeSwitchRow('showProjectBadge'"), false);
  assert.equal(html.includes("makeSwitchRow('showHoverPreview'"), false);
  assert.equal(html.includes("makeSwitchRow('includePinned'"), false);
  assert.equal(html.includes("makeSwitchRow('showRelativeTime'"), false);
});

test('plugin.json and sidecar.json are valid standalone manifests', () => {
  const pluginPath = join(ROOT, 'plugin.json');
  assert.ok(statSync(pluginPath).size <= 32 * 1024);
  const manifest = JSON.parse(readFileSync(pluginPath, 'utf8'));
  assert.equal(manifest.name, 'agy-recent-chats');
  assert.ok(manifest.version);
  assert.ok(manifest.displayName);

  const sidecarPath = join(ROOT, 'sidecars/recent_chats/sidecar.json');
  const sidecar = JSON.parse(readFileSync(sidecarPath, 'utf8'));
  assert.equal(sidecar.command, 'node');
  assert.deepEqual(sidecar.args, ['main.mjs']);
  assert.equal(sidecar.has_web_ui, true);
});

test('createCdpInjector does not re-inject when only settings change', async () => {
  const tempDir = mkdtempSync(join(tmpdir(), 'agy-rc-cdp-'));
  const portFile = join(tempDir, 'DevToolsActivePort');
  const prevEnv = process.env.AGY_DEVTOOLS_PORT_FILE;
  const evals = [];
  let mountedHash = '';
  let mountedToken = '';
  let mountedSettings = null;
  let mountedSettingsSig = '';
  let applyCalls = 0;

  const encodeWsText = text => {
    const payload = Buffer.from(text, 'utf8');
    if (payload.length < 126) {
      return Buffer.concat([Buffer.from([0x81, payload.length]), payload]);
    }
    const header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(payload.length, 2);
    return Buffer.concat([header, payload]);
  };

  const server = http.createServer((req, res) => {
    if (req.url === '/json/list') {
      const addr = server.address();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify([{
        type: 'page',
        url: `http://127.0.0.1:${addr.port}/c/test-1`,
        webSocketDebuggerUrl: `ws://127.0.0.1:${addr.port}/devtools/page/1`
      }]));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  server.on('upgrade', (req, socket) => {
    const key = req.headers['sec-websocket-key'];
    const accept = createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n'
      + 'Upgrade: websocket\r\n'
      + 'Connection: Upgrade\r\n'
      + `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
    );
    let buf = Buffer.alloc(0);
    socket.on('data', chunk => {
      buf = Buffer.concat([buf, chunk]);
      while (buf.length >= 2) {
        const opcode = buf[0] & 0x0f;
        let len = buf[1] & 0x7f;
        let offset = 2;
        if (len === 126) {
          if (buf.length < 4) return;
          len = buf.readUInt16BE(2);
          offset = 4;
        } else if (len === 127) {
          if (buf.length < 10) return;
          len = Number(buf.readBigUInt64BE(2));
          offset = 10;
        }
        const masked = Boolean(buf[1] & 0x80);
        const maskLen = masked ? 4 : 0;
        if (buf.length < offset + maskLen + len) return;
        const mask = masked ? buf.subarray(offset, offset + 4) : null;
        const raw = Buffer.from(buf.subarray(offset + maskLen, offset + maskLen + len));
        if (masked) {
          for (let i = 0; i < raw.length; i++) raw[i] ^= mask[i & 3];
        }
        buf = buf.subarray(offset + maskLen + len);
        if (opcode !== 1) {
          if (opcode === 8) socket.end();
          continue;
        }
        const text = raw.toString('utf8');
        const msg = JSON.parse(text);
        const expr = String(msg.params?.expression || '');
        evals.push(expr);
        let value = null;
        if (expr.includes('globalThis.__agyRecentChats?.active')) {
          const hm = expr.match(/bundleHash==="([^"]+)"/);
          const tm = expr.match(/token==="([^"]+)"/);
          const sm = expr.match(/settingsSig==="([^"]+)"/);
          const upToDate = Boolean(mountedHash && hm?.[1] === mountedHash && tm?.[1] === mountedToken);
          value = upToDate ? { upToDate: true, settingsSynced: Boolean(sm && mountedSettingsSig === sm[1]) } : { upToDate: false };
        } else if (expr.includes('applySettings?.(')) {
          applyCalls++;
          const m = expr.match(/applySettings\?\.\((\{.*?\})(?:,\s*"([^"]*)")?\)/);
          if (m) {
            mountedSettings = JSON.parse(m[1]);
            mountedSettingsSig = m[2] || '';
          }
          value = true;
        } else if (expr.includes('const CFG =')) {
          const cfgMatch = expr.match(/const CFG = (\{.*?\});\n/);
          if (cfgMatch) {
            const cfg = JSON.parse(cfgMatch[1]);
            mountedHash = cfg.bundleHash;
            mountedToken = cfg.token;
            mountedSettings = cfg.settings;
            mountedSettingsSig = cfg.settingsSig || '';
          }
          value = { status: 'mounted' };
        }
        socket.write(encodeWsText(JSON.stringify({ id: msg.id, result: { result: { value } } })));
      }
    });
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  writeFileSync(portFile, `${port}\n/devtools/browser/test`, 'utf8');
  process.env.AGY_DEVTOOLS_PORT_FILE = portFile;

  try {
    let settings = { enabled: true, position: 'bottom', defaultLimit: 10 };
    const injector = createCdpInjector({
      apiBase: 'http://127.0.0.1:54321',
      token: 'tok-test',
      version: '1.0.0',
      getSettings: () => settings
    });
    injector.start(60000);
    const waitUntil = async (fn, ms = 1500) => {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        if (fn()) return;
        await new Promise(r => setTimeout(r, 15));
      }
    };
    await waitUntil(() => evals.some(e => e.includes('const CFG =')) && mountedHash !== '');
    assert.equal(evals.filter(e => e.includes('const CFG =')).length, 1);
    const evalsBefore = evals.length;

    settings = { enabled: true, position: 'top', defaultLimit: 20 };
    await injector.tick();
    await waitUntil(() => applyCalls >= 1 && evals.length > evalsBefore);
    const injectionsAfterSettingsChange = evals.filter(e => e.includes('const CFG =')).length;
    injector.stop();
    assert.equal(injectionsAfterSettingsChange, 1, 'Expected settings change not to trigger full re-injection');
    assert.equal(applyCalls, 1, 'Expected tick() to self-heal drifted settings via applySettings');
    assert.equal(mountedSettings?.position, 'top');
    assert.equal(mountedSettings?.defaultLimit, 20);
  } finally {
    if (prevEnv === undefined) delete process.env.AGY_DEVTOOLS_PORT_FILE;
    else process.env.AGY_DEVTOOLS_PORT_FILE = prevEnv;
    await new Promise(resolve => server.close(resolve));
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('entire repository contains zero references to powertools or ptmod', () => {
  const files = collectRepoFiles(ROOT);
  const selfPath = fileURLToPath(import.meta.url);
  for (const file of files) {
    if (file === selfPath || file.endsWith('locales.test.mjs')) continue;
    const text = readFileSync(file, 'utf8');
    assert.equal(
      /power\s*tools|ptmod|__agyNativeAdapter/i.test(text),
      false,
      `Found unwanted third-party plugin reference in ${file}`
    );
  }
});
