import { MESSAGES, SUPPORTED_LANGUAGES, matchLocale } from './locales.mjs';
import {
  buildProjectNameMap,
  collectRecentConversations,
  extractWorkspaceUriFromSummary,
  isActiveSummary,
  isAutoCommitTrajectory,
  isScheduledSummary,
  isTerminalTerminationReason,
  toTimestampMs,
  toTimestampSeconds,
  workspaceNameFromUri
} from './recent-data.mjs';

const DATA_HELPERS_SOURCE = [
  toTimestampSeconds,
  toTimestampMs,
  isAutoCommitTrajectory,
  isScheduledSummary,
  extractWorkspaceUriFromSummary,
  workspaceNameFromUri,
  buildProjectNameMap,
  isTerminalTerminationReason,
  isActiveSummary,
  collectRecentConversations,
  matchLocale
].map(fn => fn.toString()).join('\n');

export function buildInjectScript({ apiBase, token, version = '1.0.0', settings = {}, bundleHash = '' }) {
  const configJson = JSON.stringify({
    apiBase: String(apiBase || ''),
    token: String(token || ''),
    version: String(version || '1.0.0'),
    bundleHash: String(bundleHash || ''),
    settings
  });
  const messagesJson = JSON.stringify(MESSAGES);
  const supportedLangsJson = JSON.stringify(SUPPORTED_LANGUAGES);

  return `(() => {
  const CFG = ${configJson};
  const SUPPORTED_LANGUAGES = ${supportedLangsJson};
  const MESSAGES = ${messagesJson};
  const INSTANCE_KEY = '__agyRecentChats';
  const STYLE_ID = 'agy-recent-chats-style';
  const COLLAPSE_STORAGE_KEY = 'agy-recent-chats:collapsed';
  const HEIGHT_STORAGE_KEY = 'agy-recent-chats:height';
  const MIN_LIST_HEIGHT = 96;
  const MAX_LIST_HEIGHT = 600;
  const DEFAULT_TOP_HEIGHT = 204;
  const HOVER_OPEN_DELAY_MS = 220;
  const HOVER_CLOSE_DELAY_MS = 140;

  const existing = globalThis[INSTANCE_KEY];
  if (
    existing &&
    existing.active &&
    existing.version === CFG.version &&
    existing.bundleHash === CFG.bundleHash &&
    existing.apiBase === CFG.apiBase &&
    existing.token === CFG.token
  ) {
    return { status: 'already-mounted', version: CFG.version };
  }
  try { existing?.dispose?.(); } catch {}

  ${DATA_HELPERS_SOURCE}

  let disposed = false;
  let currentSettings = {
    enabled: true,
    position: 'bottom',
    defaultLimit: 10,
    maxExpandedLimit: 50,
    showProjectBadge: true,
    showHoverPreview: true,
    includeScheduled: false,
    includePinned: true,
    showRelativeTime: false,
    defaultCollapsed: false,
    autoRelaunch: true,
    language: 'auto',
    ...(CFG.settings || {})
  };

  let collapsed = (() => {
    try {
      const saved = globalThis.localStorage?.getItem(COLLAPSE_STORAGE_KEY);
      if (saved === '1') return true;
      if (saved === '0') return false;
    } catch {}
    return Boolean(currentSettings.defaultCollapsed);
  })();

  let expandedMore = false;
  let quickSettingsOpen = false;
  let hasCustomHeight = false;
  let listMaxHeight = (() => {
    try {
      const raw = globalThis.localStorage?.getItem(HEIGHT_STORAGE_KEY);
      const n = Number(raw);
      if (raw !== null && Number.isFinite(n) && n >= MIN_LIST_HEIGHT && n <= MAX_LIST_HEIGHT) {
        hasCustomHeight = true;
        return Math.round(n);
      }
    } catch {}
    return DEFAULT_TOP_HEIGHT;
  })();

  // Fast reference-equality guard to prevent any work when main chat scrolls.
  let lastSummariesRef = null;
  let lastSidebarProjectsRef = null;
  let lastViewedRef = null;
  let lastCurCid = '';
  let lastFocused = true;
  let lastRenderSig = '';
  let lastMetricsSig = '';
  let mountEl = null;
  let listContainerEl = null;
  let storeUnsub = null;
  let subscribedStore = null;
  let renderTimer = null;
  let pollTimer = null;
  let scrollActive = false;
  let scrollSettleTimer = null;
  let pendingScrollRender = false;
  let lastMinuteBucket = Math.floor(Date.now() / 60000);

  // Hover preview card state
  const previewCache = new Map();
  const previewInflight = new Map();
  let hoverCardEl = null;
  let hoverOpenTimer = null;
  let hoverCloseTimer = null;
  let hoveredItem = null;
  let hoveredAnchor = null;
  let hoverTurnOffset = 0;

  const currentConversationId = () => {
    const m = String(globalThis.location?.pathname || '').match(/^\\/c\\/([^/?#]+)/);
    return m ? decodeURIComponent(m[1]) : '';
  };

  const getFiber = el => {
    if (!el || typeof el !== 'object') return null;
    const key = Object.keys(el).find(k => k.startsWith('__reactFiber$'));
    return key ? el[key] : null;
  };

  const getProviders = el => {
    const out = [];
    for (let node = getFiber(el); node; node = node.return) {
      if (node.tag === 10 && node.memoizedProps?.value !== undefined) {
        out.push({ type: node.type, value: node.memoizedProps.value });
      }
    }
    return out;
  };

  const getPageSource = () => (
    document.querySelector('[data-testid="conversation-list-sidebar"]')
    || document.querySelector('[data-testid="sidebar-navigation-items"]')
    || document.querySelector('a[href="/customizations"]')
    || document.querySelector('#root')?.firstElementChild
    || document.body?.firstElementChild
  );

  const getStore = () => {
    const list = getProviders(getPageSource());
    return list.map(p => p.value?.store).find(s => s?.getState && s?.dispatch) || null;
  };

  const getRouter = () => {
    const list = getProviders(getPageSource());
    return list.map(p => p.value).find(v => typeof v?.navigate === 'function' && typeof v?.buildRouteTree === 'function') || null;
  };

  const getProjectService = () => {
    const list = getProviders(getPageSource());
    return list.find(p => p.value?.core?.projectManagementService)?.value?.core?.projectManagementService || null;
  };

  const detectLanguage = () => {
    if (currentSettings.language && currentSettings.language !== 'auto') {
      return matchLocale(currentSettings.language);
    }
    const htmlLang = document.documentElement?.getAttribute?.('lang') || '';
    const navText = String(document.querySelector('[data-testid="new-conversation-button"]')?.textContent || '');
    if (/[\\u4e00-\\u9fff]/.test(navText)) {
      if (/[對話專案設定]/.test(navText)) return 'zh-TW';
      return 'zh-CN';
    }
    if (htmlLang) return matchLocale(htmlLang);
    return matchLocale(navigator.language || 'en');
  };

  const t = (key, vars) => {
    const lang = detectLanguage();
    const pack = MESSAGES[lang] || MESSAGES.en;
    let str = pack[key] ?? MESSAGES.en[key] ?? key;
    if (vars && typeof vars === 'object') {
      for (const [k, v] of Object.entries(vars)) {
        str = str.replaceAll('{' + k + '}', String(v));
      }
    }
    return str;
  };

  const pad2 = n => String(n).padStart(2, '0');
  const formatClockDate = ms => {
    if (!ms || !Number.isFinite(ms)) return '';
    const d = new Date(ms);
    if (!Number.isFinite(d.getTime())) return '';
    return pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  };

  const formatRelativeTime = (updatedAtMs, compact = true) => {
    if (!updatedAtMs || !Number.isFinite(updatedAtMs)) return '';
    const diffSec = Math.max(0, Math.floor((Date.now() - updatedAtMs) / 1000));
    if (diffSec < 60) return t('now');
    const mins = Math.floor(diffSec / 60);
    if (mins < 60) return t(compact ? 'shortMin' : 'timeMin', { n: mins });
    const hours = Math.floor(mins / 60);
    if (hours < 24) return t(compact ? 'shortHour' : 'timeHour', { n: hours });
    const days = Math.floor(hours / 24);
    return t(compact ? 'shortDay' : 'timeDay', { n: days });
  };

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const createSvg = (size, paths, extraAttrs = {}) => {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('viewBox', extraAttrs.viewBox || '0 0 24 24');
    svg.setAttribute('fill', extraAttrs.fill || 'none');
    if (extraAttrs.stroke !== 'none') {
      svg.setAttribute('stroke', extraAttrs.stroke || 'currentColor');
      svg.setAttribute('stroke-width', extraAttrs['stroke-width'] || '1.8');
      svg.setAttribute('stroke-linecap', 'round');
      svg.setAttribute('stroke-linejoin', 'round');
    }
    svg.setAttribute('aria-hidden', 'true');
    for (const [k, v] of Object.entries(extraAttrs)) {
      if (['viewBox', 'fill', 'stroke', 'stroke-width'].includes(k)) continue;
      if (v !== undefined && v !== null) svg.setAttribute(k, String(v));
    }
    for (const def of paths) {
      const node = document.createElementNS(SVG_NS, def.tag || 'path');
      for (const [k, v] of Object.entries(def)) {
        if (k === 'tag') continue;
        node.setAttribute(k, String(v));
      }
      svg.appendChild(node);
    }
    return svg;
  };

  const iconChevron = () => createSvg(13, [{ d: 'M6 9l6 6 6-6' }], { class: 'agy-rc-chev' });
  const iconClock = (size = 14) => createSvg(size, [
    { tag: 'circle', cx: '12', cy: '12', r: '9' },
    { d: 'M12 7.5v4.5l3 1.8' }
  ], { class: 'agy-rc-clock' });
  const iconFolder = (size = 13) => createSvg(size, [
    { d: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z' }
  ], { class: 'agy-rc-meta-ico' });
  const iconGear = () => createSvg(13, [
    { tag: 'circle', cx: '12', cy: '12', r: '3' },
    { d: 'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z' }
  ]);

  const ensureStyle = () => {
    let style = document.getElementById(STYLE_ID);
    if (!style) {
      style = document.createElement('style');
      style.id = STYLE_ID;
      document.head.appendChild(style);
    }
    const css = [
      '.agy-rc-section{flex-shrink:0;margin-top:-6px;padding:0 8px 4px;display:flex;flex-direction:column;gap:1px;user-select:none;position:relative;contain:layout style;}',
      '.agy-rc-section[data-position="bottom"]{margin-top:8px;margin-bottom:0;padding:6px 0 10px;}',
      '.agy-rc-head{display:flex;align-items:center;justify-content:space-between;gap:4px;min-height:24px;padding:0 2px;}',
      '.agy-rc-toggle{display:inline-flex;align-items:center;gap:4px;min-width:0;border:0;background:transparent;color:var(--agy-rc-head-color,var(--muted-foreground));font-family:var(--agy-rc-title-font,inherit);font-size:var(--agy-rc-head-size,12px);font-weight:var(--agy-rc-head-weight,450);line-height:1.3;padding:2px 6px;border-radius:6px;cursor:pointer;transition:background-color .14s ease,color .14s ease;}',
      '.agy-rc-toggle:hover{color:var(--foreground);background:var(--sidebar-muted,color-mix(in srgb,var(--secondary) 55%,transparent));}',
      '.agy-rc-chev{flex-shrink:0;opacity:.75;transition:transform .16s ease;}',
      '.agy-rc-toggle[aria-expanded="false"] .agy-rc-chev{transform:rotate(-90deg);}',
      '.agy-rc-head-unread{display:inline-flex;align-items:center;gap:3px;font-size:10px;color:#3b82f6;font-weight:600;margin-left:2px;}',
      '.agy-rc-head-dot{width:6px;height:6px;border-radius:999px;background:#3b82f6;display:inline-block;}',
      '.agy-rc-gear{display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;border:0;border-radius:6px;background:transparent;color:var(--muted-foreground);cursor:pointer;opacity:0;transition:opacity .14s ease,background-color .14s ease,color .14s ease;}',
      '.agy-rc-head:hover .agy-rc-gear,.agy-rc-gear[aria-expanded="true"],.agy-rc-gear:focus-visible{opacity:1;}',
      '.agy-rc-gear:hover{color:var(--foreground);background:var(--sidebar-muted,color-mix(in srgb,var(--secondary) 65%,transparent));}',
      '.agy-rc-list{display:flex;flex-direction:column;gap:1px;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin;}',
      '.agy-rc-section[data-position="bottom"] .agy-rc-list{overflow-y:visible;max-height:none !important;}',
      '.agy-rc-row{position:relative;display:flex;align-items:center;gap:6px;min-height:var(--agy-rc-row-h,32px);padding:5px var(--agy-rc-pad-r,8px) 6px var(--agy-rc-pad-l,10px);border-radius:7px;text-decoration:none;color:var(--agy-rc-title-color,var(--secondary-foreground,var(--foreground)));font-family:var(--agy-rc-title-font,inherit);font-size:var(--agy-rc-title-size,14px);font-weight:var(--agy-rc-title-weight,350);line-height:var(--agy-rc-title-lh,20px);cursor:pointer;transition:background-color .12s ease,color .12s ease;box-sizing:border-box;}',
      '.agy-rc-row:hover,.agy-rc-row:focus-visible{background:var(--sidebar-muted,color-mix(in srgb,var(--secondary) 75%,var(--sidebar,#18181b)));color:var(--foreground);outline:none;}',
      '.agy-rc-row[data-active="true"]{background:var(--sidebar-accent,var(--sidebar-muted,var(--secondary)));color:var(--foreground);font-weight:450;}',
      '.agy-rc-row[data-unread="true"]{color:var(--foreground);font-weight:420;}',
      '.agy-rc-title{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:left;}',
      '.agy-rc-proj{flex:0 0 auto;max-width:68px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:10px;line-height:1.2;padding:1.5px 5px;border-radius:4px;color:var(--muted-foreground);background:color-mix(in srgb,var(--muted-foreground) 12%,transparent);border:1px solid color-mix(in srgb,var(--border,var(--muted-foreground)) 45%,transparent);}',
      '.agy-rc-right{flex-shrink:0;display:inline-flex;align-items:center;justify-content:flex-end;gap:4px;}',
      '.agy-rc-unread-dot{position:relative;width:16px;height:16px;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;}',
      '.agy-rc-unread-halo{position:absolute;width:14px;height:14px;border-radius:999px;background:var(--primary,#3b82f6);opacity:.12;pointer-events:none;}',
      '.agy-rc-unread-ping{position:absolute;width:14px;height:14px;border-radius:999px;background:var(--primary,#3b82f6);opacity:0;pointer-events:none;animation:agyRcUnreadPing 4s cubic-bezier(.22,1,.36,1) infinite;}',
      '.agy-rc-unread-core{position:relative;width:6px;height:6px;border-radius:999px;background:var(--primary,#3b82f6);}',
      '.agy-rc-waiting-dot{position:relative;width:16px;height:16px;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;}',
      '.agy-rc-waiting-ping{position:absolute;width:14px;height:14px;border-radius:999px;background:#f59e0b;opacity:0;pointer-events:none;animation:agyRcUnreadPing 4s cubic-bezier(.22,1,.36,1) infinite;}',
      '.agy-rc-waiting-core{position:relative;width:6px;height:6px;border-radius:999px;background:#f59e0b;}',
      '.agy-rc-state-dots{display:inline-grid;place-content:center;width:16px;height:16px;grid-template-columns:repeat(2,4px);gap:2px;opacity:.75;color:var(--foreground);flex-shrink:0;}',
      '.agy-rc-state-dot{width:4px;height:4px;border-radius:999px;background:currentColor;opacity:.2;}',
      '.agy-rc-state-dot:nth-child(1){animation:agyRcDotTick 1.4s step-end infinite;}',
      '.agy-rc-state-dot:nth-child(2){animation:agyRcDotTickQ3 1.4s step-end infinite;}',
      '.agy-rc-state-dot:nth-child(3){animation:agyRcDotTickQ1 1.4s step-end infinite;}',
      '.agy-rc-state-dot:nth-child(4){animation:agyRcDotTickQ2 1.4s step-end infinite;}',
      '@keyframes agyRcUnreadPing{0%{transform:scale(.375);opacity:.48;}50%{transform:scale(1.25);opacity:0;}100%{transform:scale(.375);opacity:0;}}',
      '@keyframes agyRcDotTick{0%,96.875%,100%{opacity:.2;}3.125%{opacity:.24;}6.25%{opacity:.31;}9.375%{opacity:.42;}12.5%{opacity:.56;}15.625%{opacity:.7;}18.75%{opacity:.83;}21.875%{opacity:.92;}25%{opacity:.98;}28.125%,31.25%{opacity:1;}34.375%{opacity:.99;}37.5%{opacity:.97;}40.625%{opacity:.95;}43.75%{opacity:.92;}46.875%{opacity:.89;}50%{opacity:.84;}53.125%{opacity:.79;}56.25%{opacity:.74;}59.375%{opacity:.68;}62.5%{opacity:.62;}65.625%{opacity:.56;}68.75%{opacity:.5;}71.875%{opacity:.44;}75%{opacity:.39;}78.125%{opacity:.34;}81.25%{opacity:.3;}84.375%{opacity:.27;}87.5%{opacity:.24;}90.625%{opacity:.22;}93.75%{opacity:.21;}}',
      '@keyframes agyRcDotTickQ1{0%{opacity:.98;}3.125%,6.25%{opacity:1;}9.375%{opacity:.99;}12.5%{opacity:.97;}15.625%{opacity:.95;}18.75%{opacity:.92;}21.875%{opacity:.89;}25%{opacity:.84;}28.125%{opacity:.79;}31.25%{opacity:.74;}34.375%{opacity:.68;}37.5%{opacity:.62;}40.625%{opacity:.56;}43.75%{opacity:.5;}46.875%{opacity:.44;}50%{opacity:.39;}53.125%{opacity:.34;}56.25%{opacity:.3;}59.375%{opacity:.27;}62.5%{opacity:.24;}65.625%{opacity:.22;}68.75%{opacity:.21;}71.875%,75%{opacity:.2;}78.125%{opacity:.24;}81.25%{opacity:.31;}84.375%{opacity:.42;}87.5%{opacity:.56;}90.625%{opacity:.7;}93.75%{opacity:.83;}96.875%{opacity:.92;}100%{opacity:.98;}}',
      '@keyframes agyRcDotTickQ2{0%{opacity:.84;}3.125%{opacity:.79;}6.25%{opacity:.74;}9.375%{opacity:.68;}12.5%{opacity:.62;}15.625%{opacity:.56;}18.75%{opacity:.5;}21.875%{opacity:.44;}25%{opacity:.39;}28.125%{opacity:.34;}31.25%{opacity:.3;}34.375%{opacity:.27;}37.5%{opacity:.24;}40.625%{opacity:.22;}43.75%{opacity:.21;}46.875%,50%{opacity:.2;}53.125%{opacity:.24;}56.25%{opacity:.31;}59.375%{opacity:.42;}62.5%{opacity:.56;}65.625%{opacity:.7;}68.75%{opacity:.83;}71.875%{opacity:.92;}75%{opacity:.98;}78.125%,81.25%{opacity:1;}84.375%{opacity:.99;}87.5%{opacity:.97;}90.625%{opacity:.95;}93.75%{opacity:.92;}96.875%{opacity:.89;}100%{opacity:.84;}}',
      '@keyframes agyRcDotTickQ3{0%{opacity:.39;}3.125%{opacity:.34;}6.25%{opacity:.3;}9.375%{opacity:.27;}12.5%{opacity:.24;}15.625%{opacity:.22;}18.75%{opacity:.21;}21.875%,25%{opacity:.2;}28.125%{opacity:.24;}31.25%{opacity:.31;}34.375%{opacity:.42;}37.5%{opacity:.56;}40.625%{opacity:.7;}43.75%{opacity:.83;}46.875%{opacity:.92;}50%{opacity:.98;}53.125%,56.25%{opacity:1;}59.375%{opacity:.99;}62.5%{opacity:.97;}65.625%{opacity:.95;}68.75%{opacity:.92;}71.875%{opacity:.89;}75%{opacity:.84;}78.125%{opacity:.79;}81.25%{opacity:.74;}84.375%{opacity:.68;}87.5%{opacity:.62;}90.625%{opacity:.56;}93.75%{opacity:.5;}96.875%{opacity:.44;}100%{opacity:.39;}}',
      '@media (prefers-reduced-motion:reduce){.agy-rc-state-dot,.agy-rc-unread-ping,.agy-rc-waiting-ping{animation:none !important;}.agy-rc-state-dot{opacity:.65;}}',
      '.agy-rc-clock,.agy-rc-meta-ico{color:var(--muted-foreground);opacity:.82;flex-shrink:0;}',
      '.agy-rc-time{font-size:11px;color:var(--muted-foreground);opacity:.78;font-variant-numeric:tabular-nums;}',
      '.agy-rc-more-btn{display:flex;align-items:center;width:100%;border:0;background:transparent;color:var(--muted-foreground);font-family:var(--agy-rc-title-font,inherit);font-size:12.5px;line-height:1.4;padding:4px var(--agy-rc-pad-l,10px);border-radius:7px;cursor:pointer;text-align:left;transition:background-color .12s ease,color .12s ease;}',
      '.agy-rc-more-btn:hover{color:var(--foreground);background:var(--sidebar-muted,color-mix(in srgb,var(--secondary) 55%,transparent));}',
      '.agy-rc-empty{padding:4px 10px;font-size:12.5px;color:var(--muted-foreground);opacity:.75;}',
      '.agy-rc-resize{height:8px;margin-top:2px;display:flex;align-items:center;justify-content:center;cursor:ns-resize;opacity:.45;transition:opacity .14s ease;}',
      '.agy-rc-resize:hover,.agy-rc-resize[data-dragging="true"]{opacity:1;}',
      '.agy-rc-resize-bar{width:100%;height:1px;background:color-mix(in srgb,var(--border,var(--muted-foreground)) 65%,transparent);border-radius:1px;}',
      '.agy-rc-resize:hover .agy-rc-resize-bar,.agy-rc-resize[data-dragging="true"] .agy-rc-resize-bar{height:2px;background:color-mix(in srgb,var(--primary,#3b82f6) 55%,transparent);}',
      '.agy-rc-divider{height:1px;margin:4px 4px 2px;background:color-mix(in srgb,var(--border,var(--muted-foreground)) 55%,transparent);}',
      '.agy-rc-section[data-position="bottom"] .agy-rc-divider{margin:0 4px 10px;}',
      '.agy-rc-popover{margin:2px 2px 4px;padding:8px 10px;border-radius:10px;border:1px solid var(--border,rgba(127,127,127,.22));background:var(--card,var(--sidebar));display:flex;flex-direction:column;gap:7px;font-size:12px;color:var(--foreground);box-shadow:0 6px 20px rgba(0,0,0,.16);}',
      '.agy-rc-pop-row{display:flex;align-items:center;justify-content:space-between;gap:8px;}',
      '.agy-rc-pop-label{font-size:11.5px;color:var(--foreground);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
      '.agy-rc-pop-check{accent-color:var(--primary,#3b82f6);cursor:pointer;width:14px;height:14px;flex-shrink:0;}',
      '.agy-rc-pop-select{font-size:11.5px;padding:2px 6px;border-radius:6px;border:1px solid var(--border,rgba(127,127,127,.28));background:var(--background,var(--sidebar));color:var(--foreground);cursor:pointer;}',
      '.agy-rc-hover-card{position:fixed;z-index:9999;width:340px;max-width:calc(100vw - 24px);padding:12px 14px;border-radius:12px;border:1px solid var(--border,rgba(127,127,127,.28));background:var(--popover,var(--card,var(--sidebar,#232a2e)));color:var(--foreground);box-shadow:0 12px 32px rgba(0,0,0,.36);display:flex;flex-direction:column;gap:8px;font-family:var(--agy-rc-title-font,inherit);box-sizing:border-box;}',
      '.agy-rc-hc-title{font-size:14px;font-weight:600;line-height:1.35;color:var(--foreground);word-break:break-word;}',
      '.agy-rc-hc-meta{display:flex;flex-direction:column;gap:4px;}',
      '.agy-rc-hc-meta-row{display:flex;align-items:center;gap:6px;font-size:12px;color:var(--muted-foreground);line-height:1.35;}',
      '.agy-rc-hc-sep{height:1px;background:color-mix(in srgb,var(--border,var(--muted-foreground)) 55%,transparent);margin:1px 0;}',
      '.agy-rc-hc-prompt{font-size:13px;font-weight:500;line-height:1.45;color:var(--foreground);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;word-break:break-word;}',
      '.agy-rc-hc-reply{font-size:12.5px;line-height:1.48;color:var(--muted-foreground);display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;white-space:pre-line;word-break:break-word;}',
      '.agy-rc-hc-foot{display:flex;align-items:center;justify-content:space-between;gap:8px;padding-top:2px;font-size:11.5px;color:var(--muted-foreground);font-variant-numeric:tabular-nums;}',
      '.agy-rc-hc-pager{display:inline-flex;align-items:center;gap:4px;}',
      '.agy-rc-hc-nav{border:0;background:transparent;color:var(--muted-foreground);cursor:pointer;width:18px;height:18px;border-radius:4px;display:inline-flex;align-items:center;justify-content:center;padding:0;font-size:12px;}',
      '.agy-rc-hc-nav:hover:not(:disabled){color:var(--foreground);background:color-mix(in srgb,var(--foreground) 10%,transparent);}',
      '.agy-rc-hc-nav:disabled{opacity:.3;cursor:default;}',
      '.agy-rc-hc-muted{font-size:12px;color:var(--muted-foreground);opacity:.8;}'
    ].join('\\n');
    if (style.textContent !== css) style.textContent = css;
  };

  const syncNativeMetrics = () => {
    try {
      const sampleRow = document.querySelector('[data-testid="conversation-row-sidebar"]:not([aria-current="page"])')
        || document.querySelector('[data-testid="conversation-row-sidebar"]');
      const sampleHead = document.querySelector('[data-testid="section-header"] button')
        || document.querySelector('[data-testid="section-header"]');
      const vals = {};
      if (sampleRow) {
        const rs = getComputedStyle(sampleRow);
        const padLeft = parseFloat(rs.paddingLeft);
        const padRight = parseFloat(rs.paddingRight);
        const rowH = Math.round(sampleRow.getBoundingClientRect().height || 0);
        if (Number.isFinite(padLeft) && padLeft >= 4 && padLeft <= 18) vals['--agy-rc-pad-l'] = Math.round(padLeft) + 'px';
        if (Number.isFinite(padRight) && padRight >= 4 && padRight <= 18) vals['--agy-rc-pad-r'] = Math.round(padRight) + 'px';
        if (rowH >= 28 && rowH <= 38) vals['--agy-rc-row-h'] = rowH + 'px';

        const titleSpan = sampleRow.querySelector('span.truncate') || sampleRow;
        const ts = getComputedStyle(titleSpan);
        const fs = parseFloat(ts.fontSize);
        if (Number.isFinite(fs) && fs >= 11 && fs <= 16) vals['--agy-rc-title-size'] = (Math.round(fs * 10) / 10) + 'px';
        if (ts.fontWeight) vals['--agy-rc-title-weight'] = ts.fontWeight;
        if (ts.lineHeight && ts.lineHeight !== 'normal') vals['--agy-rc-title-lh'] = ts.lineHeight;
        if (ts.fontFamily) vals['--agy-rc-title-font'] = ts.fontFamily;
        if (ts.color && ts.color !== 'transparent' && ts.color !== 'rgba(0, 0, 0, 0)') {
          vals['--agy-rc-title-color'] = ts.color;
        }
      }
      if (sampleHead) {
        const hs = getComputedStyle(sampleHead);
        const hfs = parseFloat(hs.fontSize);
        if (Number.isFinite(hfs) && hfs >= 10 && hfs <= 14) vals['--agy-rc-head-size'] = (Math.round(hfs * 10) / 10) + 'px';
        if (hs.fontWeight) vals['--agy-rc-head-weight'] = hs.fontWeight;
        if (hs.color && hs.color !== 'transparent' && hs.color !== 'rgba(0, 0, 0, 0)') {
          vals['--agy-rc-head-color'] = hs.color;
        }
      }
      const sig = JSON.stringify(vals);
      if (sig === lastMetricsSig) return;
      lastMetricsSig = sig;
      for (const [k, v] of Object.entries(vals)) {
        document.documentElement.style.setProperty(k, v);
      }
    } catch {}
  };

  const findMountTarget = () => {
    const convList = document.querySelector('[data-testid="conversation-list-sidebar"]');
    if (!convList) return null;
    const sidebarNav = convList.closest('[role="navigation"][aria-label="Sidebar"],aside,[data-testid="sidebar"]');
    let cursor = convList;
    let outerParent = null;
    let listWrapper = null;
    while (cursor?.parentElement && cursor.parentElement !== sidebarNav && cursor.parentElement !== document.body) {
      const parent = cursor.parentElement;
      const cs = getComputedStyle(parent);
      if (cs.display === 'flex' && cs.flexDirection === 'column' && parent.parentElement === sidebarNav) {
        outerParent = parent;
        listWrapper = cursor;
        break;
      }
      cursor = parent;
    }
    if (!outerParent && convList.parentElement?.parentElement?.parentElement) {
      outerParent = convList.parentElement.parentElement.parentElement;
      listWrapper = convList.parentElement.parentElement;
    }
    return { convList, outerParent, listWrapper };
  };

  const computeEffectiveTopMaxHeight = outerParent => {
    if (hasCustomHeight) return listMaxHeight;
    const availH = outerParent?.getBoundingClientRect?.().height || 0;
    if (availH > 220) {
      return Math.min(DEFAULT_TOP_HEIGHT, Math.max(120, Math.round(availH * 0.40)));
    }
    return DEFAULT_TOP_HEIGHT;
  };

  // Hover Preview Card helpers
  const clearHoverTimers = () => {
    if (hoverOpenTimer) { clearTimeout(hoverOpenTimer); hoverOpenTimer = null; }
    if (hoverCloseTimer) { clearTimeout(hoverCloseTimer); hoverCloseTimer = null; }
  };

  const removeHoverCard = () => {
    clearHoverTimers();
    if (hoverCardEl && hoverCardEl.parentNode) {
      hoverCardEl.parentNode.removeChild(hoverCardEl);
    }
    hoverCardEl = null;
    hoveredItem = null;
    hoveredAnchor = null;
    hoverTurnOffset = 0;
  };

  const scheduleCloseHoverCard = () => {
    if (hoverOpenTimer) { clearTimeout(hoverOpenTimer); hoverOpenTimer = null; }
    if (hoverCloseTimer) clearTimeout(hoverCloseTimer);
    hoverCloseTimer = setTimeout(() => {
      hoverCloseTimer = null;
      removeHoverCard();
    }, HOVER_CLOSE_DELAY_MS);
  };

  const loadPreviewForItem = item => {
    const cacheKey = item.id + ':' + Math.floor((item.updatedAtMs || 0) / 1000);
    if (previewCache.has(cacheKey)) return Promise.resolve(previewCache.get(cacheKey));
    if (previewInflight.has(cacheKey)) return previewInflight.get(cacheKey);
    if (!CFG.apiBase || !CFG.token) return Promise.resolve(null);

    const p = fetch(
      CFG.apiBase + '/api/preview?cid=' + encodeURIComponent(item.id) + '&token=' + encodeURIComponent(CFG.token),
      { method: 'GET', cache: 'no-store' }
    )
      .then(r => (r.ok ? r.json() : null))
      .catch(() => null)
      .then(data => {
        previewInflight.delete(cacheKey);
        if (data) {
          previewCache.set(cacheKey, data);
          if (previewCache.size > 60) {
            const firstKey = previewCache.keys().next().value;
            if (firstKey !== undefined) previewCache.delete(firstKey);
          }
        }
        return data;
      });
    previewInflight.set(cacheKey, p);
    return p;
  };

  const positionHoverCard = (card, anchor) => {
    if (!card || !anchor || !anchor.isConnected) return;
    const rect = anchor.getBoundingClientRect();
    const sidebar = anchor.closest('[role="navigation"][aria-label="Sidebar"],aside,[data-testid="sidebar"]');
    const sidebarRect = sidebar?.getBoundingClientRect?.() || rect;
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    const cardW = card.offsetWidth || 340;
    const cardH = card.offsetHeight || 180;

    let left = Math.round(sidebarRect.right + 8);
    if (left + cardW > vw - 12) {
      left = Math.max(12, Math.round(rect.left - cardW - 8));
    }
    let top = Math.round(rect.top - 6);
    if (top + cardH > vh - 12) {
      top = Math.max(12, vh - cardH - 12);
    }
    if (top < 12) top = 12;
    card.style.left = left + 'px';
    card.style.top = top + 'px';
  };

  const renderHoverCardContent = (item, anchor, previewData, loading = false) => {
    if (disposed || !hoveredItem || hoveredItem.id !== item.id) return;
    if (!hoverCardEl) {
      hoverCardEl = document.createElement('div');
      hoverCardEl.className = 'agy-rc-hover-card';
      hoverCardEl.setAttribute('data-agy-recent-root', 'hover-card');
      hoverCardEl.setAttribute('data-testid', 'agy-rc-hover-card');
      hoverCardEl.addEventListener('pointerenter', () => {
        if (hoverCloseTimer) { clearTimeout(hoverCloseTimer); hoverCloseTimer = null; }
      });
      hoverCardEl.addEventListener('pointerleave', () => scheduleCloseHoverCard());
      document.body.appendChild(hoverCardEl);
    }

    while (hoverCardEl.firstChild) hoverCardEl.removeChild(hoverCardEl.firstChild);

    const titleEl = document.createElement('div');
    titleEl.className = 'agy-rc-hc-title';
    titleEl.textContent = item.title;
    hoverCardEl.appendChild(titleEl);

    const metaWrap = document.createElement('div');
    metaWrap.className = 'agy-rc-hc-meta';

    if (item.projectName) {
      const projRow = document.createElement('div');
      projRow.className = 'agy-rc-hc-meta-row';
      projRow.appendChild(iconFolder(13));
      const span = document.createElement('span');
      span.textContent = item.projectName;
      projRow.appendChild(span);
      metaWrap.appendChild(projRow);
    }

    const updatedText = formatClockDate(item.updatedAtMs);
    if (updatedText) {
      const timeRow = document.createElement('div');
      timeRow.className = 'agy-rc-hc-meta-row';
      timeRow.appendChild(iconClock(13));
      const span = document.createElement('span');
      span.textContent = t('updatedAt') + ' ' + updatedText;
      timeRow.appendChild(span);
      metaWrap.appendChild(timeRow);
    }
    hoverCardEl.appendChild(metaWrap);

    const sep = document.createElement('div');
    sep.className = 'agy-rc-hc-sep';
    hoverCardEl.appendChild(sep);

    if (loading) {
      const ld = document.createElement('div');
      ld.className = 'agy-rc-hc-muted';
      ld.textContent = t('previewLoading');
      hoverCardEl.appendChild(ld);
    } else if (previewData?.available && Array.isArray(previewData.turns) && previewData.turns.length) {
      const turns = previewData.turns;
      const idx = Math.max(0, Math.min(turns.length - 1, turns.length - 1 - hoverTurnOffset));
      const turn = turns[idx];
      if (turn.prompt) {
        const pEl = document.createElement('div');
        pEl.className = 'agy-rc-hc-prompt';
        pEl.textContent = turn.prompt;
        hoverCardEl.appendChild(pEl);
      }
      if (turn.reply) {
        const rEl = document.createElement('div');
        rEl.className = 'agy-rc-hc-reply';
        rEl.textContent = turn.reply;
        hoverCardEl.appendChild(rEl);
      }

      const foot = document.createElement('div');
      foot.className = 'agy-rc-hc-foot';

      const pager = document.createElement('div');
      pager.className = 'agy-rc-hc-pager';
      if (turns.length > 1) {
        const prevBtn = document.createElement('button');
        prevBtn.type = 'button';
        prevBtn.className = 'agy-rc-hc-nav';
        prevBtn.textContent = '‹';
        prevBtn.disabled = idx <= 0;
        prevBtn.addEventListener('click', ev => {
          ev.stopPropagation();
          if (idx > 0) {
            hoverTurnOffset = turns.length - 1 - (idx - 1);
            renderHoverCardContent(item, anchor, previewData, false);
          }
        });
        pager.appendChild(prevBtn);
      }
      const counter = document.createElement('span');
      counter.textContent = turn.index + ' / ' + turn.total;
      pager.appendChild(counter);
      if (turns.length > 1) {
        const nextBtn = document.createElement('button');
        nextBtn.type = 'button';
        nextBtn.className = 'agy-rc-hc-nav';
        nextBtn.textContent = '›';
        nextBtn.disabled = idx >= turns.length - 1;
        nextBtn.addEventListener('click', ev => {
          ev.stopPropagation();
          if (idx < turns.length - 1) {
            hoverTurnOffset = turns.length - 1 - (idx + 1);
            renderHoverCardContent(item, anchor, previewData, false);
          }
        });
        pager.appendChild(nextBtn);
      }
      foot.appendChild(pager);

      const turnTime = document.createElement('span');
      turnTime.textContent = formatClockDate(turn.atMs || item.updatedAtMs);
      foot.appendChild(turnTime);
      hoverCardEl.appendChild(foot);
    } else {
      const empty = document.createElement('div');
      empty.className = 'agy-rc-hc-muted';
      empty.textContent = t('previewEmpty');
      hoverCardEl.appendChild(empty);
    }

    positionHoverCard(hoverCardEl, anchor);
  };

  const scheduleOpenHoverCard = (item, anchor) => {
    if (disposed || !currentSettings.showHoverPreview) return;
    if (hoverCloseTimer) { clearTimeout(hoverCloseTimer); hoverCloseTimer = null; }
    if (hoveredItem && hoveredItem.id === item.id && hoverCardEl && hoverCardEl.isConnected) {
      hoveredAnchor = anchor;
      positionHoverCard(hoverCardEl, anchor);
      return;
    }
    if (hoverOpenTimer) clearTimeout(hoverOpenTimer);
    hoverOpenTimer = setTimeout(() => {
      hoverOpenTimer = null;
      if (disposed || !anchor.isConnected || !currentSettings.showHoverPreview) return;
      hoveredItem = item;
      hoveredAnchor = anchor;
      hoverTurnOffset = 0;
      const cacheKey = item.id + ':' + Math.floor((item.updatedAtMs || 0) / 1000);
      if (previewCache.has(cacheKey)) {
        renderHoverCardContent(item, anchor, previewCache.get(cacheKey), false);
        return;
      }
      renderHoverCardContent(item, anchor, null, true);
      void loadPreviewForItem(item).then(data => {
        if (!disposed && hoveredItem && hoveredItem.id === item.id && hoveredAnchor === anchor) {
          renderHoverCardContent(item, anchor, data, false);
        }
      });
    }, HOVER_OPEN_DELAY_MS);
  };

  const persistSettingsPatch = async patch => {
    currentSettings = { ...currentSettings, ...patch };
    lastRenderSig = '';
    scheduleRender(true);
    if (!CFG.apiBase || !CFG.token) return;
    try {
      const res = await fetch(CFG.apiBase + '/api/settings?token=' + encodeURIComponent(CFG.token), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch)
      });
      if (res.ok) {
        const data = await res.json();
        if (data?.settings) {
          currentSettings = { ...currentSettings, ...data.settings };
          lastRenderSig = '';
          scheduleRender(true);
        }
      }
    } catch {}
  };

  const applySettingsIfChanged = next => {
    if (!next || typeof next !== 'object') return false;
    let changed = false;
    for (const [k, v] of Object.entries(next)) {
      if (currentSettings[k] !== v) {
        changed = true;
        break;
      }
    }
    if (!changed) return false;
    if (next.showHoverPreview === false) removeHoverCard();
    currentSettings = { ...currentSettings, ...next };
    lastRenderSig = '';
    render(true);
    return true;
  };

  const fetchLatestSettings = async () => {
    if (!CFG.apiBase || !CFG.token) return;
    try {
      const res = await fetch(CFG.apiBase + '/api/settings?token=' + encodeURIComponent(CFG.token), {
        method: 'GET',
        cache: 'no-store'
      });
      if (res.ok) {
        const data = await res.json();
        if (data?.settings && !disposed) {
          applySettingsIfChanged(data.settings);
        }
      }
    } catch {}
  };

  const navigateToConversation = async (id, projectId = '') => {
    removeHoverCard();
    const r = getRouter();
    if (typeof r?.navigate === 'function') {
      try {
        const navOpts = {
          to: '/c/$cascadeId',
          params: { cascadeId: id }
        };
        if (projectId && projectId !== 'outside-of-project') {
          navOpts.search = { project: projectId };
        }
        await r.navigate(navOpts);
        return;
      } catch {}
    }
    globalThis.location?.assign?.('/c/' + encodeURIComponent(id));
  };

  const readRecentData = () => {
    const st = getStore()?.getState?.();
    const summaries = st?.trajectorySummaries?.summaries;
    if (!summaries || typeof summaries !== 'object') {
      return { items: [], totalCount: 0, cappedCount: 0, hasMore: false, canCollapseMore: false };
    }
    const sidebarProjects = st?.sidebarProjects?.projects || [];
    const pmsProjects = (() => {
      try { return getProjectService()?.projectsStateProvider?.getState?.() || []; }
      catch { return []; }
    })();
    const storeProjects = st?.projects?.projects || st?.workspaces?.workspaces || {};
    const localLastViewedTimes = st?.conversation?.localLastViewedTimes || {};

    return collectRecentConversations({
      summaries,
      sidebarProjects,
      pmsProjects,
      storeProjects,
      localLastViewedTimes,
      currentConversationId: currentConversationId(),
      windowFocused: typeof document.hasFocus === 'function' ? document.hasFocus() : true,
      settings: {
        ...currentSettings,
        expanded: expandedMore
      }
    });
  };

  const unmountSection = () => {
    removeHoverCard();
    if (mountEl && mountEl.parentNode) {
      mountEl.parentNode.removeChild(mountEl);
    }
    mountEl = null;
    listContainerEl = null;
    lastRenderSig = '';
    lastSummariesRef = null;
  };

  const attachResizeBehavior = (handleEl, listEl) => {
    handleEl.addEventListener('pointerdown', ev => {
      if (ev.button !== 0) return;
      ev.preventDefault();
      removeHoverCard();
      handleEl.setAttribute('data-dragging', 'true');
      const startY = ev.clientY;
      const startHeight = listEl.getBoundingClientRect().height || listMaxHeight;
      const onMove = moveEv => {
        const next = Math.max(MIN_LIST_HEIGHT, Math.min(MAX_LIST_HEIGHT, Math.round(startHeight + (moveEv.clientY - startY))));
        hasCustomHeight = true;
        listMaxHeight = next;
        listEl.style.maxHeight = next + 'px';
      };
      const onUp = () => {
        handleEl.removeAttribute('data-dragging');
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        try { globalThis.localStorage?.setItem(HEIGHT_STORAGE_KEY, String(listMaxHeight)); } catch {}
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    });
  };

  const buildQuickSettingsPopover = () => {
    const pop = document.createElement('div');
    pop.className = 'agy-rc-popover';
    pop.setAttribute('data-testid', 'agy-rc-quick-settings');

    const addSelectRow = (labelText, value, options, onChange) => {
      const row = document.createElement('div');
      row.className = 'agy-rc-pop-row';
      const label = document.createElement('span');
      label.className = 'agy-rc-pop-label';
      label.textContent = labelText;
      const sel = document.createElement('select');
      sel.className = 'agy-rc-pop-select';
      for (const opt of options) {
        const o = document.createElement('option');
        o.value = String(opt.value);
        o.textContent = opt.label;
        if (opt.value === value) o.selected = true;
        sel.appendChild(o);
      }
      sel.addEventListener('change', () => onChange(sel.value));
      row.appendChild(label);
      row.appendChild(sel);
      pop.appendChild(row);
    };

    const addCheckRow = (labelText, checked, onChange) => {
      const row = document.createElement('label');
      row.className = 'agy-rc-pop-row';
      row.style.cursor = 'pointer';
      const label = document.createElement('span');
      label.className = 'agy-rc-pop-label';
      label.textContent = labelText;
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.className = 'agy-rc-pop-check';
      input.checked = Boolean(checked);
      input.addEventListener('change', () => onChange(input.checked));
      row.appendChild(label);
      row.appendChild(input);
      pop.appendChild(row);
    };

    addSelectRow(
      t('settingPosition'),
      currentSettings.position === 'top' ? 'top' : 'bottom',
      [
        { value: 'bottom', label: t('positionBottom') },
        { value: 'top', label: t('positionTop') }
      ],
      val => { void persistSettingsPatch({ position: val }); }
    );
    addSelectRow(
      t('settingDefaultLimit'),
      currentSettings.defaultLimit,
      [5, 10, 15, 20, 30].map(n => ({ value: n, label: t('itemsCount', { n }) })),
      val => { void persistSettingsPatch({ defaultLimit: Number(val) }); }
    );
    addSelectRow(
      t('settingMaxExpanded'),
      currentSettings.maxExpandedLimit,
      [25, 50, 100].map(n => ({ value: n, label: t('itemsCount', { n }) })),
      val => { void persistSettingsPatch({ maxExpandedLimit: Number(val) }); }
    );
    addCheckRow(t('settingShowProjectBadge'), currentSettings.showProjectBadge, checked => {
      void persistSettingsPatch({ showProjectBadge: checked });
    });
    addCheckRow(t('settingShowHoverPreview'), currentSettings.showHoverPreview, checked => {
      if (!checked) removeHoverCard();
      void persistSettingsPatch({ showHoverPreview: checked });
    });
    addCheckRow(t('settingIncludeScheduled'), currentSettings.includeScheduled, checked => {
      void persistSettingsPatch({ includeScheduled: checked });
    });
    addCheckRow(t('settingIncludePinned'), currentSettings.includePinned, checked => {
      void persistSettingsPatch({ includePinned: checked });
    });
    addCheckRow(t('settingShowRelativeTime'), currentSettings.showRelativeTime, checked => {
      void persistSettingsPatch({ showRelativeTime: checked });
    });

    return pop;
  };

  const placeSection = (target, pos) => {
    if (pos === 'bottom') {
      if (mountEl.parentElement !== target.convList || mountEl !== target.convList.lastElementChild) {
        target.convList.appendChild(mountEl);
      }
    } else if (target.outerParent && target.listWrapper) {
      if (mountEl.parentElement !== target.outerParent || mountEl.nextSibling !== target.listWrapper) {
        target.outerParent.insertBefore(mountEl, target.listWrapper);
      }
    }
  };

  const render = (force = false) => {
    if (disposed) return;
    if (!force && scrollActive) {
      pendingScrollRender = true;
      return;
    }
    ensureStoreSubscription();
    if (!currentSettings.enabled) {
      unmountSection();
      return;
    }

    const st = getStore()?.getState?.();
    const curSummaries = st?.trajectorySummaries?.summaries || null;
    const curProjects = st?.sidebarProjects?.projects || null;
    const curViewed = st?.conversation?.localLastViewedTimes || null;
    const curCid = currentConversationId();
    const curFocused = typeof document.hasFocus === 'function' ? document.hasFocus() : true;

    // Zero-work fast path: skip DOM queries/reads completely when relevant Redux slices are unchanged.
    if (
      !force &&
      mountEl &&
      mountEl.isConnected &&
      curSummaries === lastSummariesRef &&
      curProjects === lastSidebarProjectsRef &&
      curViewed === lastViewedRef &&
      curCid === lastCurCid &&
      curFocused === lastFocused
    ) {
      return;
    }

    const target = findMountTarget();
    if (!target || !target.convList) {
      return;
    }

    lastSummariesRef = curSummaries;
    lastSidebarProjectsRef = curProjects;
    lastViewedRef = curViewed;
    lastCurCid = curCid;
    lastFocused = curFocused;

    ensureStyle();
    syncNativeMetrics();

    const pos = currentSettings.position === 'top' ? 'top' : 'bottom';
    const isBottom = pos === 'bottom';

    const data = readRecentData();
    const lang = detectLanguage();
    const unreadInView = data.items.filter(it => it.unread).length;
    const effectiveTopHeight = isBottom ? 0 : computeEffectiveTopMaxHeight(target.outerParent);

    const sig = [
      lang,
      pos,
      effectiveTopHeight,
      collapsed ? '1' : '0',
      expandedMore ? '1' : '0',
      quickSettingsOpen ? '1' : '0',
      currentSettings.defaultLimit,
      currentSettings.maxExpandedLimit,
      currentSettings.showProjectBadge ? '1' : '0',
      currentSettings.showHoverPreview ? '1' : '0',
      currentSettings.includeScheduled ? '1' : '0',
      currentSettings.includePinned ? '1' : '0',
      currentSettings.showRelativeTime ? '1' : '0',
      data.totalCount,
      data.cappedCount,
      data.hasMore ? '1' : '0',
      data.canCollapseMore ? '1' : '0',
      data.items.map(it => (
        it.id + ':' + it.title + ':' + it.projectName + ':' + (it.isCurrent ? 1 : 0)
        + ':' + (it.unread ? 1 : 0) + ':' + (it.running ? 1 : 0) + ':' + (it.waiting ? 1 : 0)
        + ':' + (it.isScheduled ? 1 : 0) + ':' + Math.floor(it.updatedAtMs / 60000)
      )).join('|')
    ].join('##');

    const positionAligned = mountEl && mountEl.isConnected && (
      isBottom
        ? (mountEl.parentElement === target.convList && mountEl === target.convList.lastElementChild)
        : (mountEl.parentElement === target.outerParent && mountEl.nextSibling === target.listWrapper)
    );
    if (!force && positionAligned && sig === lastRenderSig) {
      return;
    }
    lastRenderSig = sig;

    const prevScrollTop = listContainerEl ? listContainerEl.scrollTop : 0;

    if (!mountEl) {
      mountEl = document.createElement('section');
      mountEl.className = 'agy-rc-section';
      mountEl.setAttribute('data-agy-recent-root', 'sidebar');
      mountEl.setAttribute('data-testid', 'agy-rc-section');
    }
    mountEl.setAttribute('data-position', pos);
    mountEl.setAttribute('aria-label', t('sectionTitle'));

    placeSection(target, pos);

    // Clear children via standard DOM API.
    removeHoverCard();
    while (mountEl.firstChild) mountEl.removeChild(mountEl.firstChild);

    const head = document.createElement('div');
    head.className = 'agy-rc-head';

    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'agy-rc-toggle';
    toggleBtn.setAttribute('data-testid', 'agy-rc-toggle');
    toggleBtn.setAttribute('aria-expanded', String(!collapsed));
    toggleBtn.addEventListener('click', () => {
      removeHoverCard();
      collapsed = !collapsed;
      if (collapsed) quickSettingsOpen = false;
      try { globalThis.localStorage?.setItem(COLLAPSE_STORAGE_KEY, collapsed ? '1' : '0'); } catch {}
      render(true);
    });

    const titleSpan = document.createElement('span');
    titleSpan.textContent = t('sectionTitle');
    toggleBtn.appendChild(titleSpan);
    toggleBtn.appendChild(iconChevron());

    if (collapsed && unreadInView > 0) {
      const unreadHint = document.createElement('span');
      unreadHint.className = 'agy-rc-head-unread';
      const dot = document.createElement('span');
      dot.className = 'agy-rc-head-dot';
      unreadHint.appendChild(dot);
      const countTxt = document.createElement('span');
      countTxt.textContent = String(unreadInView);
      unreadHint.appendChild(countTxt);
      toggleBtn.appendChild(unreadHint);
    }

    const gearBtn = document.createElement('button');
    gearBtn.type = 'button';
    gearBtn.className = 'agy-rc-gear';
    gearBtn.setAttribute('data-testid', 'agy-rc-gear');
    gearBtn.setAttribute('aria-label', t('quickSettings'));
    gearBtn.setAttribute('aria-expanded', String(quickSettingsOpen));
    gearBtn.title = t('quickSettings');
    gearBtn.appendChild(iconGear());
    gearBtn.addEventListener('click', ev => {
      ev.stopPropagation();
      removeHoverCard();
      quickSettingsOpen = !quickSettingsOpen;
      if (quickSettingsOpen && collapsed) {
        collapsed = false;
        try { globalThis.localStorage?.setItem(COLLAPSE_STORAGE_KEY, '0'); } catch {}
      }
      render(true);
    });

    head.appendChild(toggleBtn);
    head.appendChild(gearBtn);

    const buildList = () => {
      const list = document.createElement('div');
      list.className = 'agy-rc-list';
      list.setAttribute('role', 'list');
      list.setAttribute('data-testid', 'agy-rc-list');
      if (!isBottom) {
        list.style.maxHeight = effectiveTopHeight + 'px';
      }
      list.addEventListener('scroll', () => removeHoverCard(), { passive: true });

      if (!data.items.length) {
        const empty = document.createElement('div');
        empty.className = 'agy-rc-empty';
        empty.textContent = t('empty');
        list.appendChild(empty);
      } else {
        for (const item of data.items) {
          const row = document.createElement('a');
          row.className = 'agy-rc-row';
          row.setAttribute('role', 'listitem');
          row.setAttribute('data-testid', 'agy-rc-item');
          row.setAttribute('data-conversation-id', item.id);
          row.href = '/c/' + encodeURIComponent(item.id);
          if (item.isCurrent) {
            row.setAttribute('data-active', 'true');
            row.setAttribute('aria-current', 'page');
          }
          if (item.unread && !item.running && !item.waiting) {
            row.setAttribute('data-unread', 'true');
          }

          row.addEventListener('pointerenter', () => scheduleOpenHoverCard(item, row));
          row.addEventListener('pointerleave', () => scheduleCloseHoverCard());
          row.addEventListener('pointerdown', () => removeHoverCard());
          row.addEventListener('click', ev => {
            if (ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.altKey || ev.button !== 0) return;
            ev.preventDefault();
            void navigateToConversation(item.id, item.projectId);
          });

          const nameEl = document.createElement('span');
          nameEl.className = 'agy-rc-title';
          nameEl.textContent = item.title;
          row.appendChild(nameEl);

          if (currentSettings.showProjectBadge && item.projectName) {
            const projBadge = document.createElement('span');
            projBadge.className = 'agy-rc-proj';
            projBadge.setAttribute('data-testid', 'agy-rc-project-badge');
            projBadge.textContent = item.projectName;
            row.appendChild(projBadge);
          }

          const right = document.createElement('span');
          right.className = 'agy-rc-right';

          if (item.waiting) {
            const waitDot = document.createElement('span');
            waitDot.className = 'agy-rc-waiting-dot';
            waitDot.setAttribute('data-testid', 'agy-rc-waiting-dot');
            waitDot.setAttribute('aria-label', t('waiting'));
            const ping = document.createElement('span');
            ping.className = 'agy-rc-waiting-ping';
            const core = document.createElement('span');
            core.className = 'agy-rc-waiting-core';
            waitDot.appendChild(ping);
            waitDot.appendChild(core);
            right.appendChild(waitDot);
          } else if (item.running) {
            const spin = document.createElement('span');
            spin.className = 'agy-rc-state-dots';
            spin.setAttribute('data-testid', 'agy-rc-running-spinner');
            spin.setAttribute('aria-label', t('running'));
            for (let di = 0; di < 4; di++) {
              const d = document.createElement('span');
              d.className = 'agy-rc-state-dot';
              spin.appendChild(d);
            }
            right.appendChild(spin);
          } else {
            if (item.isScheduled) {
              const clk = iconClock(14);
              clk.setAttribute('data-testid', 'agy-rc-scheduled-icon');
              right.appendChild(clk);
            }
            if (item.unread) {
              const dot = document.createElement('span');
              dot.className = 'agy-rc-unread-dot';
              dot.setAttribute('data-testid', 'agy-rc-unread-dot');
              dot.setAttribute('aria-label', t('unread'));
              const halo = document.createElement('span');
              halo.className = 'agy-rc-unread-halo';
              const ping = document.createElement('span');
              ping.className = 'agy-rc-unread-ping';
              const core = document.createElement('span');
              core.className = 'agy-rc-unread-core';
              dot.appendChild(halo);
              dot.appendChild(ping);
              dot.appendChild(core);
              right.appendChild(dot);
            } else if (currentSettings.showRelativeTime) {
              const timeStr = formatRelativeTime(item.updatedAtMs, true);
              if (timeStr) {
                const timeEl = document.createElement('span');
                timeEl.className = 'agy-rc-time';
                timeEl.textContent = timeStr;
                right.appendChild(timeEl);
              }
            }
          }

          if (right.childNodes.length) {
            row.appendChild(right);
          }
          list.appendChild(row);
        }
      }

      if (data.hasMore) {
        const moreBtn = document.createElement('button');
        moreBtn.type = 'button';
        moreBtn.className = 'agy-rc-more-btn';
        moreBtn.setAttribute('data-testid', 'agy-rc-show-more');
        moreBtn.textContent = t('showMoreCount', { total: data.cappedCount });
        moreBtn.addEventListener('click', () => {
          removeHoverCard();
          expandedMore = true;
          render(true);
        });
        list.appendChild(moreBtn);
      } else if (data.canCollapseMore) {
        const lessBtn = document.createElement('button');
        lessBtn.type = 'button';
        lessBtn.className = 'agy-rc-more-btn';
        lessBtn.setAttribute('data-testid', 'agy-rc-show-less');
        lessBtn.textContent = t('showLess');
        lessBtn.addEventListener('click', () => {
          removeHoverCard();
          expandedMore = false;
          if (listContainerEl) listContainerEl.scrollTop = 0;
          render(true);
        });
        list.appendChild(lessBtn);
      }

      return list;
    };

    const buildResizeHandle = listEl => {
      const resizeHandle = document.createElement('div');
      resizeHandle.className = 'agy-rc-resize';
      resizeHandle.setAttribute('role', 'separator');
      resizeHandle.setAttribute('aria-orientation', 'horizontal');
      resizeHandle.setAttribute('aria-label', t('resizeLabel'));
      resizeHandle.setAttribute('data-testid', 'agy-rc-resize');
      const bar = document.createElement('div');
      bar.className = 'agy-rc-resize-bar';
      resizeHandle.appendChild(bar);
      attachResizeBehavior(resizeHandle, listEl);
      return resizeHandle;
    };

    const buildDivider = () => {
      const divider = document.createElement('div');
      divider.className = 'agy-rc-divider';
      return divider;
    };

    const popover = quickSettingsOpen ? buildQuickSettingsPopover() : null;

    if (isBottom) {
      mountEl.appendChild(buildDivider());
      mountEl.appendChild(head);
      if (popover) mountEl.appendChild(popover);
      if (!collapsed) {
        const list = buildList();
        listContainerEl = list;
        mountEl.appendChild(list);
      } else {
        listContainerEl = null;
      }
      return;
    }

    mountEl.appendChild(head);
    if (popover) mountEl.appendChild(popover);
    if (!collapsed) {
      const list = buildList();
      listContainerEl = list;
      mountEl.appendChild(list);
      mountEl.appendChild(buildResizeHandle(list));
      if (prevScrollTop > 0) list.scrollTop = prevScrollTop;
    } else {
      listContainerEl = null;
      mountEl.appendChild(buildDivider());
    }
  };

  const scheduleRender = (immediate = false) => {
    if (disposed) return;
    if (renderTimer) clearTimeout(renderTimer);
    if (immediate) {
      renderTimer = null;
      render(false);
      return;
    }
    renderTimer = setTimeout(() => {
      renderTimer = null;
      render(false);
    }, 90);
  };

  const ensureStoreSubscription = () => {
    const s = getStore();
    if (!s || typeof s.subscribe !== 'function' || s === subscribedStore) return;
    if (storeUnsub) { try { storeUnsub(); } catch {} storeUnsub = null; }
    subscribedStore = s;
    storeUnsub = s.subscribe(() => {
      if (disposed) return;
      const st = s.getState?.();
      if (
        mountEl &&
        mountEl.isConnected &&
        st?.trajectorySummaries?.summaries === lastSummariesRef &&
        st?.sidebarProjects?.projects === lastSidebarProjectsRef &&
        st?.conversation?.localLastViewedTimes === lastViewedRef &&
        currentConversationId() === lastCurCid
      ) {
        return;
      }
      scheduleRender(false);
    });
  };

  const onWindowEvent = () => scheduleRender(false);
  const onWindowBlur = () => {
    removeHoverCard();
    onWindowEvent();
  };
  const onScrollActivity = () => {
    scrollActive = true;
    if (scrollSettleTimer) clearTimeout(scrollSettleTimer);
    scrollSettleTimer = setTimeout(() => {
      scrollSettleTimer = null;
      scrollActive = false;
      if (pendingScrollRender && !disposed) {
        pendingScrollRender = false;
        scheduleRender(false);
      }
    }, 220);
  };
  const onDocPointerDown = ev => {
    if (hoverCardEl && !hoverCardEl.contains(ev.target)) {
      removeHoverCard();
    }
    if (!quickSettingsOpen || !mountEl) return;
    if (mountEl.contains(ev.target)) return;
    quickSettingsOpen = false;
    render(true);
  };
  const passiveCapture = { capture: true, passive: true };
  window.addEventListener('focus', onWindowEvent);
  window.addEventListener('blur', onWindowBlur);
  window.addEventListener('popstate', onWindowEvent);
  document.addEventListener('pointerdown', onDocPointerDown, true);
  document.addEventListener('wheel', onScrollActivity, passiveCapture);
  document.addEventListener('scroll', onScrollActivity, passiveCapture);

  // Lightweight 5s check ONLY verifies mount survival or 1-minute relative time ticks.
  pollTimer = setInterval(() => {
    if (disposed || scrollActive) return;
    if (currentSettings.enabled && (!mountEl || !mountEl.isConnected)) {
      render(true);
    } else if (currentSettings.showRelativeTime && mountEl && mountEl.isConnected) {
      const bucket = Math.floor(Date.now() / 60000);
      if (bucket !== lastMinuteBucket) {
        lastMinuteBucket = bucket;
        lastSummariesRef = null;
        scheduleRender(false);
      }
    }
  }, 5000);

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    if (renderTimer) clearTimeout(renderTimer);
    if (pollTimer) clearInterval(pollTimer);
    if (scrollSettleTimer) clearTimeout(scrollSettleTimer);
    if (storeUnsub) { try { storeUnsub(); } catch {} storeUnsub = null; }
    window.removeEventListener('focus', onWindowEvent);
    window.removeEventListener('blur', onWindowBlur);
    window.removeEventListener('popstate', onWindowEvent);
    document.removeEventListener('pointerdown', onDocPointerDown, true);
    document.removeEventListener('wheel', onScrollActivity, passiveCapture);
    document.removeEventListener('scroll', onScrollActivity, passiveCapture);
    unmountSection();
    const style = document.getElementById(STYLE_ID);
    if (style && style.parentNode) style.parentNode.removeChild(style);
    if (globalThis[INSTANCE_KEY]?.dispose === dispose) {
      delete globalThis[INSTANCE_KEY];
    }
  };

  globalThis[INSTANCE_KEY] = {
    active: true,
    version: CFG.version,
    bundleHash: CFG.bundleHash,
    apiBase: CFG.apiBase,
    token: CFG.token,
    applySettings(next) {
      applySettingsIfChanged(next);
    },
    refresh() {
      render(true);
    },
    dispose
  };

  render(true);
  void fetchLatestSettings();
  return { status: 'mounted', version: CFG.version };
})();`;
}
