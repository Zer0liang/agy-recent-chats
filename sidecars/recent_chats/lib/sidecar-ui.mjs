import { timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { LANGUAGE_LABELS, MESSAGES, SUPPORTED_LANGUAGES, matchLocale } from './locales.mjs';
import { DEFAULT_LIMIT_OPTIONS, MAX_EXPANDED_OPTIONS, POSITION_OPTIONS } from './settings.mjs';

function findPreloadJs(env = process.env) {
  const candidates = [
    env.ANTIGRAVITY_APP_DATA_DIR && join(env.ANTIGRAVITY_APP_DATA_DIR, 'lib', 'node_modules', 'sidecar_sdk', 'preload.js'),
    join(homedir(), '.gemini', 'antigravity', 'lib', 'node_modules', 'sidecar_sdk', 'preload.js')
  ].filter(Boolean);
  for (const p of candidates) {
    if (existsSync(p)) {
      try { return readFileSync(p, 'utf8'); } catch {}
    }
  }
  return '';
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

export function renderSidecarHtml({ version = '1.0.0', token = '' } = {}) {
  const bootstrapJson = JSON.stringify({
    version,
    token,
    messages: MESSAGES,
    languageLabels: LANGUAGE_LABELS,
    supportedLanguages: SUPPORTED_LANGUAGES,
    positionOptions: POSITION_OPTIONS,
    defaultLimitOptions: DEFAULT_LIMIT_OPTIONS,
    maxExpandedOptions: MAX_EXPANDED_OPTIONS
  });

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Recent Chats</title>
  <script src="/preload.js"></script>
  <style>
    :root { color-scheme: light dark; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 16px;
      background: var(--background, #18181b);
      color: var(--foreground, #f4f4f5);
      font: 13px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }
    .wrap { max-width: 520px; margin: 0 auto; display: flex; flex-direction: column; gap: 12px; }
    .header { display: flex; flex-direction: column; gap: 4px; }
    .title-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .title { font-size: 15px; font-weight: 600; margin: 0; }
    .ver { font-size: 11px; color: var(--muted-foreground, #a1a1aa); padding: 2px 7px; border-radius: 999px; border: 1px solid var(--border, rgba(127,127,127,.24)); }
    .subtitle { margin: 0; font-size: 12px; color: var(--muted-foreground, #a1a1aa); }
    .status {
      display: flex; flex-direction: column; gap: 4px;
      padding: 10px 12px; border-radius: 10px;
      border: 1px solid var(--border, rgba(127,127,127,.22));
      background: var(--card, rgba(127,127,127,.06));
    }
    .status-line { display: flex; align-items: center; gap: 8px; font-weight: 500; font-size: 12.5px; }
    .dot { width: 8px; height: 8px; border-radius: 999px; flex-shrink: 0; }
    .dot.ok { background: #22c55e; }
    .dot.warn { background: #f59e0b; }
    .dot.off { background: #71717a; }
    .status-hint { font-size: 11.5px; color: var(--muted-foreground, #a1a1aa); margin: 0; }
    .update-notes {
      margin: 4px 0 2px; padding: 8px 10px; border-radius: 8px;
      border: 1px solid var(--border, rgba(127,127,127,.16));
      background: var(--background, rgba(0,0,0,.14));
      color: var(--muted-foreground, #a1a1aa);
      font-size: 11.5px; line-height: 1.5;
      white-space: pre-wrap; word-break: break-word;
      max-height: 140px; overflow-y: auto;
    }
    .status-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 6px; }
    .btn-primary { background: var(--primary, #3b82f6); border-color: transparent; color: #fff; }
    .card {
      border: 1px solid var(--border, rgba(127,127,127,.22));
      background: var(--card, rgba(127,127,127,.05));
      border-radius: 12px;
      overflow: hidden;
    }
    .row {
      display: flex; align-items: center; justify-content: space-between; gap: 14px;
      padding: 11px 14px;
      border-top: 1px solid var(--border, rgba(127,127,127,.16));
    }
    .row:first-child { border-top: 0; }
    .row-info { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
    .row-label { font-size: 13px; font-weight: 500; }
    .row-desc { font-size: 11.5px; color: var(--muted-foreground, #a1a1aa); }
    .switch {
      position: relative; width: 38px; height: 22px; flex-shrink: 0;
      display: inline-block; cursor: pointer;
    }
    .switch input { opacity: 0; width: 0; height: 0; position: absolute; }
    .slider {
      position: absolute; inset: 0; border-radius: 999px;
      background: color-mix(in srgb, var(--muted-foreground, #71717a) 35%, transparent);
      transition: background-color .16s ease;
    }
    .slider::before {
      content: ""; position: absolute; left: 3px; top: 3px; width: 16px; height: 16px;
      border-radius: 999px; background: #fff; transition: transform .16s ease;
      box-shadow: 0 1px 3px rgba(0,0,0,.28);
    }
    .switch input:checked + .slider { background: var(--primary, #3b82f6); }
    .switch input:checked + .slider::before { transform: translateX(16px); }
    select {
      min-width: 126px; padding: 5px 8px; border-radius: 8px;
      border: 1px solid var(--border, rgba(127,127,127,.28));
      background: var(--background, #18181b); color: var(--foreground, #f4f4f5);
      font-size: 12.5px; cursor: pointer; flex-shrink: 0;
    }
    .footer { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding-top: 2px; }
    .btn {
      padding: 6px 12px; border-radius: 8px; cursor: pointer; font-size: 12px; font-weight: 500;
      border: 1px solid var(--border, rgba(127,127,127,.28));
      background: var(--secondary, rgba(127,127,127,.12));
      color: var(--foreground, #f4f4f5);
    }
    .btn:hover { filter: brightness(1.08); }
    .toast { font-size: 12px; color: #22c55e; opacity: 0; transition: opacity .2s ease; }
    .toast.show { opacity: 1; }
  </style>
</head>
<body>
  <div class="wrap" id="app"></div>
  <script>
    const BOOT = ${bootstrapJson};
    const matchLocale = ${matchLocale.toString()};
    const SUPPORTED_LANGUAGES = BOOT.supportedLanguages;

    let state = { settings: {}, cdp: { connected: false, debugPort: 0, targetCount: 0 }, update: { hasUpdate: false, showBanner: false }, manualCommand: '' };
    let relaunchBusy = false;
    let checkUpdateBusy = false;
    let lastStateSig = '';
    let toastTimer = null;

    function getStateSig() {
      return JSON.stringify({
        settings: state.settings,
        cdp: state.cdp,
        update: state.update,
        manualCommand: state.manualCommand,
        relaunchBusy,
        checkUpdateBusy
      });
    }

    function resolveLang() {
      const configured = state.settings?.language;
      if (configured && configured !== 'auto') return matchLocale(configured);
      return matchLocale(navigator.language || 'zh-CN');
    }

    function t(key, vars) {
      const lang = resolveLang();
      const pack = BOOT.messages[lang] || BOOT.messages.en;
      let s = pack[key] ?? BOOT.messages.en[key] ?? key;
      if (vars) {
        for (const [k, v] of Object.entries(vars)) s = s.replaceAll('{' + k + '}', String(v));
      }
      return s;
    }

    function showSavedToast(customText) {
      const el = document.getElementById('saved-toast');
      if (!el) return;
      el.textContent = customText || t('saved');
      el.classList.add('show');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => el.classList.remove('show'), 1600);
    }

    async function apiFetch(path, opts = {}) {
      const headers = { ...(opts.headers || {}) };
      if (BOOT.token) headers['x-sidecar-token'] = BOOT.token;
      const res = await fetch(path, { ...opts, headers, cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    }

    async function patchSettings(patch) {
      const data = await apiFetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch)
      });
      if (data?.settings) {
        state.settings = data.settings;
        render();
        showSavedToast();
      }
    }

    async function resetSettings() {
      const data = await apiFetch('/api/reset', { method: 'POST' });
      if (data?.settings) {
        state.settings = data.settings;
        render();
        showSavedToast();
      }
    }

    async function triggerRelaunch() {
      if (relaunchBusy) return;
      relaunchBusy = true;
      render();
      try {
        await apiFetch('/api/relaunch', { method: 'POST' });
        showSavedToast(t('relaunching'));
      } catch {
        relaunchBusy = false;
        render();
      }
    }

    async function copyLaunchCommand() {
      if (!state.manualCommand) return;
      try {
        await navigator.clipboard.writeText(state.manualCommand);
        showSavedToast(t('copiedLaunchCmd'));
      } catch {}
    }

    async function loadState() {
      try {
        const data = await apiFetch('/api/status');
        if (data?.settings) state.settings = data.settings;
        if (data?.cdp) state.cdp = data.cdp;
        if (data?.update) state.update = data.update;
        if (typeof data?.manualCommand === 'string') state.manualCommand = data.manualCommand;
        if (state.cdp?.connected) relaunchBusy = false;
        if (getStateSig() === lastStateSig) return;
        render();
      } catch {}
    }

    async function checkUpdateNow() {
      if (checkUpdateBusy) return;
      checkUpdateBusy = true;
      render();
      let toastMsg = '';
      try {
        const data = await apiFetch('/api/update/check', { method: 'POST' });
        if (data?.update) state.update = data.update;
        if (data?.update?.failed) toastMsg = t('updateCheckFailed');
        else if (data?.update?.hasUpdate) toastMsg = t('updateAvailable', { v: data.update.latestVersion });
        else toastMsg = t('upToDate');
      } catch {
        toastMsg = t('updateCheckFailed');
      } finally {
        checkUpdateBusy = false;
        render();
        if (toastMsg) showSavedToast(toastMsg);
      }
    }

    async function dismissUpdate(version) {
      try {
        const data = await apiFetch('/api/update/dismiss', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ version })
        });
        if (data?.update) state.update = data.update;
        render();
      } catch {}
    }

    function makeSwitchRow(key, labelKey, descKey) {
      const row = document.createElement('div');
      row.className = 'row';
      const info = document.createElement('div');
      info.className = 'row-info';
      const label = document.createElement('div');
      label.className = 'row-label';
      label.textContent = t(labelKey);
      const desc = document.createElement('div');
      desc.className = 'row-desc';
      desc.textContent = t(descKey);
      info.appendChild(label);
      info.appendChild(desc);

      const sw = document.createElement('label');
      sw.className = 'switch';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.checked = Boolean(state.settings[key]);
      input.addEventListener('change', () => { void patchSettings({ [key]: input.checked }); });
      const slider = document.createElement('span');
      slider.className = 'slider';
      sw.appendChild(input);
      sw.appendChild(slider);

      row.appendChild(info);
      row.appendChild(sw);
      return row;
    }

    function makeSelectRow(key, labelKey, descKey, options, parseVal = v => v) {
      const row = document.createElement('div');
      row.className = 'row';
      const info = document.createElement('div');
      info.className = 'row-info';
      const label = document.createElement('div');
      label.className = 'row-label';
      label.textContent = t(labelKey);
      const desc = document.createElement('div');
      desc.className = 'row-desc';
      desc.textContent = t(descKey);
      info.appendChild(label);
      info.appendChild(desc);

      const sel = document.createElement('select');
      for (const opt of options) {
        const o = document.createElement('option');
        o.value = String(opt.value);
        o.textContent = opt.label;
        if (opt.value === state.settings[key]) o.selected = true;
        sel.appendChild(o);
      }
      sel.addEventListener('change', () => { void patchSettings({ [key]: parseVal(sel.value) }); });

      row.appendChild(info);
      row.appendChild(sel);
      return row;
    }

    function render() {
      const app = document.getElementById('app');
      if (!app) return;
      lastStateSig = getStateSig();
      document.documentElement.lang = resolveLang();
      while (app.firstChild) app.removeChild(app.firstChild);

      const header = document.createElement('div');
      header.className = 'header';
      const titleRow = document.createElement('div');
      titleRow.className = 'title-row';
      const h1 = document.createElement('h1');
      h1.className = 'title';
      h1.textContent = t('panelTitle');
      const ver = document.createElement('span');
      ver.className = 'ver';
      ver.textContent = 'v' + BOOT.version;
      titleRow.appendChild(h1);
      titleRow.appendChild(ver);
      const sub = document.createElement('p');
      sub.className = 'subtitle';
      sub.textContent = t('panelSubtitle');
      header.appendChild(titleRow);
      header.appendChild(sub);
      app.appendChild(header);

      const statusCard = document.createElement('div');
      statusCard.className = 'status';
      const statusLine = document.createElement('div');
      statusLine.className = 'status-line';
      const dot = document.createElement('span');
      const statusText = document.createElement('span');
      if (!state.settings.enabled) {
        dot.className = 'dot off';
        statusText.textContent = t('statusDisabled');
      } else if (state.cdp?.connected) {
        dot.className = 'dot ok';
        statusText.textContent = t('statusConnected') + (state.cdp.debugPort ? ' (:' + state.cdp.debugPort + ')' : '');
      } else {
        dot.className = 'dot warn';
        statusText.textContent = t('statusDisconnected');
      }
      statusLine.appendChild(dot);
      statusLine.appendChild(statusText);
      statusCard.appendChild(statusLine);
      if (state.settings.enabled && !state.cdp?.connected) {
        const hint = document.createElement('p');
        hint.className = 'status-hint';
        hint.textContent = t('statusHintPort');
        statusCard.appendChild(hint);
        const actions = document.createElement('div');
        actions.className = 'status-actions';
        const relaunchBtn = document.createElement('button');
        relaunchBtn.type = 'button';
        relaunchBtn.className = 'btn btn-primary';
        relaunchBtn.disabled = relaunchBusy;
        relaunchBtn.textContent = relaunchBusy ? t('relaunching') : t('relaunchNow');
        relaunchBtn.addEventListener('click', () => { void triggerRelaunch(); });
        actions.appendChild(relaunchBtn);
        if (state.manualCommand) {
          const copyBtn = document.createElement('button');
          copyBtn.type = 'button';
          copyBtn.className = 'btn';
          copyBtn.textContent = t('copyLaunchCmd');
          copyBtn.addEventListener('click', () => { void copyLaunchCommand(); });
          actions.appendChild(copyBtn);
        }
        statusCard.appendChild(actions);
      }
      app.appendChild(statusCard);

      if (state.update?.hasUpdate && state.update.latestVersion) {
        const updCard = document.createElement('div');
        updCard.className = 'status';
        updCard.setAttribute('data-testid', 'update-banner');
        const updLine = document.createElement('div');
        updLine.className = 'status-line';
        const uDot = document.createElement('span');
        uDot.className = 'dot ok';
        const uText = document.createElement('span');
        uText.textContent = t('updateAvailable', { v: state.update.latestVersion });
        updLine.appendChild(uDot);
        updLine.appendChild(uText);
        updCard.appendChild(updLine);

        if (state.update.releaseNotes) {
          const notesEl = document.createElement('div');
          notesEl.className = 'update-notes';
          notesEl.setAttribute('data-testid', 'update-notes');
          notesEl.textContent = String(state.update.releaseNotes);
          updCard.appendChild(notesEl);
        }

        const updActions = document.createElement('div');
        updActions.className = 'status-actions';
        const viewBtn = document.createElement('a');
        viewBtn.className = 'btn btn-primary';
        viewBtn.style.textDecoration = 'none';
        const rawUrl = String(state.update.releaseUrl || '');
        viewBtn.href = /^https:\\/\\/github\\.com\\/Zer0liang\\/agy-recent-chats\\/releases(?:\\/|$)/.test(rawUrl)
          ? rawUrl
          : 'https://github.com/Zer0liang/agy-recent-chats/releases';
        viewBtn.target = '_blank';
        viewBtn.rel = 'noopener noreferrer';
        viewBtn.textContent = t('updateView');
        updActions.appendChild(viewBtn);

        if (state.update.showBanner) {
          const disBtn = document.createElement('button');
          disBtn.type = 'button';
          disBtn.className = 'btn';
          disBtn.textContent = t('updateDismiss');
          disBtn.addEventListener('click', () => { void dismissUpdate(state.update.latestVersion); });
          updActions.appendChild(disBtn);
        }
        updCard.appendChild(updActions);
        app.appendChild(updCard);
      }

      const card = document.createElement('div');
      card.className = 'card';
      card.appendChild(makeSwitchRow('enabled', 'settingEnabled', 'settingEnabledDesc'));
      card.appendChild(makeSelectRow(
        'position',
        'settingPosition',
        'settingPositionDesc',
        [
          { value: 'bottom', label: t('positionBottom') },
          { value: 'top', label: t('positionTop') }
        ]
      ));
      card.appendChild(makeSelectRow(
        'defaultLimit',
        'settingDefaultLimit',
        'settingDefaultLimitDesc',
        BOOT.defaultLimitOptions.map(n => ({ value: n, label: t('itemsCount', { n }) })),
        Number
      ));
      card.appendChild(makeSelectRow(
        'maxExpandedLimit',
        'settingMaxExpanded',
        'settingMaxExpandedDesc',
        BOOT.maxExpandedOptions.map(n => ({ value: n, label: t('itemsCount', { n }) })),
        Number
      ));
      card.appendChild(makeSwitchRow('includeScheduled', 'settingIncludeScheduled', 'settingIncludeScheduledDesc'));
      card.appendChild(makeSwitchRow('defaultCollapsed', 'settingDefaultCollapsed', 'settingDefaultCollapsedDesc'));
      card.appendChild(makeSwitchRow('autoRelaunch', 'settingAutoRelaunch', 'settingAutoRelaunchDesc'));
      card.appendChild(makeSwitchRow('checkUpdates', 'settingCheckUpdates', 'settingCheckUpdatesDesc'));
      card.appendChild(makeSelectRow(
        'language',
        'settingLanguage',
        'settingLanguageDesc',
        [
          { value: 'auto', label: t('langAuto') },
          ...BOOT.supportedLanguages.map(code => ({ value: code, label: BOOT.languageLabels[code] || code }))
        ]
      ));
      app.appendChild(card);

      const footer = document.createElement('div');
      footer.className = 'footer';
      const footerLeft = document.createElement('div');
      footerLeft.style.display = 'flex';
      footerLeft.style.gap = '8px';
      const resetBtn = document.createElement('button');
      resetBtn.type = 'button';
      resetBtn.className = 'btn';
      resetBtn.textContent = t('resetDefaults');
      resetBtn.addEventListener('click', () => { void resetSettings(); });
      const checkBtn = document.createElement('button');
      checkBtn.type = 'button';
      checkBtn.className = 'btn';
      checkBtn.disabled = checkUpdateBusy;
      checkBtn.textContent = t('checkUpdateNow');
      checkBtn.addEventListener('click', () => { void checkUpdateNow(); });
      footerLeft.appendChild(resetBtn);
      footerLeft.appendChild(checkBtn);
      const toast = document.createElement('span');
      toast.id = 'saved-toast';
      toast.className = 'toast';
      footer.appendChild(footerLeft);
      footer.appendChild(toast);
      app.appendChild(footer);
    }

    void loadState();
    setInterval(() => { void loadState(); }, 4000);
  </script>
</body>
</html>`;
}

export function startSidecarWebUi({
  port = Number(process.env.ANTIGRAVITY_SIDECAR_WEB_PORT || 0),
  token = process.env.ANTIGRAVITY_SIDECAR_UI_TOKEN || '',
  version = '1.0.0',
  getStatus,
  onSetSettings,
  onResetSettings,
  onCheckUpdate,
  onDismissUpdate,
  onRelaunch,
  env = process.env
} = {}) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return Promise.resolve(async () => {});
  }

  const preloadJs = findPreloadJs(env);
  const cleanToken = typeof token === 'string' ? token.trim() : '';

  const isAuthorized = (req, url) => {
    if (!cleanToken) return true;
    const rawHeader = req.headers['x-sidecar-token'];
    const provided = String((Array.isArray(rawHeader) ? rawHeader[0] : rawHeader) || url.searchParams.get('token') || '');
    const a = Buffer.from(provided, 'utf8');
    const b = Buffer.from(cleanToken, 'utf8');
    if (a.length !== b.length) return false;
    return timingSafeEqual(a, b);
  };

  const server = createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://127.0.0.1:${port}`);
    if (req.method === 'GET' && url.pathname === '/preload.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(preloadJs);
      return;
    }
    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(renderSidecarHtml({ version, token: cleanToken }));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/status') {
      const data = (await getStatus?.()) || {};
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: true, ...data }));
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/settings') {
      if (!isAuthorized(req, url)) {
        res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Unauthorized' }));
        return;
      }
      try {
        const body = await readJsonBody(req);
        const settings = await onSetSettings?.(body);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: true, settings }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: err?.message || 'Invalid settings' }));
      }
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/reset') {
      if (!isAuthorized(req, url)) {
        res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Unauthorized' }));
        return;
      }
      try {
        const settings = await onResetSettings?.();
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: true, settings }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: err?.message || 'Reset failed' }));
      }
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/update/check') {
      if (!isAuthorized(req, url)) {
        res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Unauthorized' }));
        return;
      }
      try {
        const update = await onCheckUpdate?.();
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: true, update }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: err?.message || 'Check failed' }));
      }
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/update/dismiss') {
      if (!isAuthorized(req, url)) {
        res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Unauthorized' }));
        return;
      }
      try {
        const body = await readJsonBody(req);
        const update = await onDismissUpdate?.(String(body?.version || ''));
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: true, update }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: err?.message || 'Dismiss failed' }));
      }
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/relaunch') {
      if (!isAuthorized(req, url)) {
        res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Unauthorized' }));
        return;
      }
      try {
        const result = (await onRelaunch?.()) || { ok: true };
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: true, ...result }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: err?.message || 'Relaunch failed' }));
      }
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      resolve(() => new Promise(done => server.close(() => done())));
    });
  });
}
