import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isHubTarget, isHubTargetUrl, resolveDevToolsPortFile } from '../sidecars/recent_chats/lib/cdp.mjs';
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
  assert.equal(isHubTarget({ type: 'page', url: 'http://127.0.0.1:49521/c/1', webSocketDebuggerUrl: 'ws://127.0.0.1/1' }), true);
  assert.equal(isHubTarget({ type: 'iframe', url: 'http://127.0.0.1:49521/c/1', webSocketDebuggerUrl: 'ws://127.0.0.1/1' }), false);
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
  assert.ok(script.includes('agy-rc-hover-card'));
  assert.ok(script.includes('/api/preview'));
  assert.ok(script.includes('showHoverPreview'));
  assert.ok(script.includes('contain:layout style'));
  assert.ok(script.includes('applySettingsIfChanged'));
  assert.ok(script.includes('scrollActive'));
  assert.ok(script.includes('agy-rc-state-dots'));
  assert.ok(script.includes('agyRcDotTick'));
  assert.ok(script.includes('agyRcUnreadPing'));
  assert.equal(script.includes('@keyframes agyRcSpin'), false);
  assert.equal(script.includes('data-tucked'), false);
  assert.equal(script.includes('agy-rc-pin'), false);
  assert.equal(script.includes('agy-rc-archive'), false);
  assert.equal(script.includes('MutationObserver'), false);

  const html = renderSidecarHtml({ version: '1.0.0', token: 'tok' });
  assert.equal(/\b(?:innerHTML|outerHTML|insertAdjacentHTML)\b/.test(html), false);
  assert.equal(/\beval\s*\(/.test(html), false);
  assert.ok(html.includes('/preload.js'));
  assert.ok(html.includes('settingPosition'));
  assert.ok(html.includes('settingShowHoverPreview'));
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
