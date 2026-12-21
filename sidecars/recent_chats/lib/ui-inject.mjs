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

export function buildInjectScript({ apiBase, token, version = '1.0.0', settings = {}, bundleHash = '', settingsSig = '' }) {
  const configJson = JSON.stringify({
    apiBase: String(apiBase || ''),
    token: String(token || ''),
    version: String(version || '1.0.0'),
    bundleHash: String(bundleHash || ''),
    settingsSig: String(settingsSig || ''),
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
  let currentSettingsSig = String(CFG.settingsSig || '');
  const LOCKED_DEFAULTS = {
    showProjectBadge: true,
    showHoverPreview: true,
    includePinned: true,
    showRelativeTime: true
  };
  let updateState = null;
  let currentSettings = {
    enabled: true,
    position: 'bottom',
    defaultLimit: 10,
    maxExpandedLimit: 50,
    includeScheduled: false,
    defaultCollapsed: false,
    autoRelaunch: true,
    checkUpdates: true,
    language: 'auto',
    ...(CFG.settings || {}),
    ...LOCKED_DEFAULTS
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
  let appliedMetricKeys = [];
  let mountEl = null;
  let sectionRoot = null;
  let reactDisabled = false;
  let rootBoundaryResetKey = 0;
  let activeResizeCancel = null;
  let lastConvListEl = null;
  let lastSampleCid = '';
  let storeUnsub = null;
  let subscribedStore = null;
  let lastRouterRef = null;
  let lastProjectServiceRef = null;
  let renderTimer = null;
  let pollTimer = null;
  let scrollActive = false;
  let scrollSettleTimer = null;
  let pendingScrollRender = false;
  let lastMinuteBucket = Math.floor(Date.now() / 60000);

  // Dynamically discovered Antigravity native components (zero hardcoded minified names).
  const MAX_PROBE_ATTEMPTS = 3;
  const PROBE_RETRY_COOLDOWN_MS = 3000;
  const PROBE_MAX_RETRIES = 3;
  const PROBE_RETRY_DELAY_MS = 25;
  const TRIGGER_WAIT_MS = 25;
  const MAX_ROW_SCANS = 3;
  const MAX_SCAN_NODES = 600;
  const COMP_BLACKLIST_THRESHOLD = 2;
  const DIALOG_SELECTOR = '[role="dialog"],[role="alertdialog"],[aria-modal="true"]';
  const MENU_WATCH_MS = 60;
  const MENU_CLOSE_GRACE_TICKS = 2;
  const MENU_IDLE_CLOSE_TICKS = 6;
  const MENU_OPEN_TIMEOUT_TICKS = 20;
  const brokenNativeComps = new Set();
  const compFailCounts = new Map();
  const nativeKit = {
    probeAttempts: 0,
    lastProbeAt: 0,
    version: 0,
    SectionHeader: null,
    SidebarRow: null,
    StatusComp: null,
    HoverRoot: null,
    HoverTrigger: null,
    HoverContent: null,
    HoverSectionsComp: null,
    hoverDecorations: null,
    scrollSuppression: null,
    TitlebarMenu: null
  };
  let nativeKitProbePromise = null;
  let activeNativeMenu = null;
  let pendingMenuCid = '';
  let nativeMenuReqSeq = 0;

  const resetNativeKit = () => {
    nativeKit.probeAttempts = 0;
    nativeKit.lastProbeAt = 0;
    nativeKit.SectionHeader = null;
    nativeKit.SidebarRow = null;
    nativeKit.StatusComp = null;
    nativeKit.HoverRoot = null;
    nativeKit.HoverTrigger = null;
    nativeKit.HoverContent = null;
    nativeKit.HoverSectionsComp = null;
    nativeKit.hoverDecorations = null;
    nativeKit.scrollSuppression = null;
    nativeKit.TitlebarMenu = null;
    nativeKit.version++;
    brokenNativeComps.clear();
    compFailCounts.clear();
    reactDisabled = false;
    rootBoundaryResetKey++;
  };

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

  const wrapWithProviders = (React, element, providers) => {
    let node = element;
    for (const p of providers) {
      node = React.createElement(p.type, { value: p.value }, node);
    }
    return node;
  };

  const walkFiber = (rootFiber, predicate, maxNodes = 500) => {
    const out = [];
    const queue = rootFiber ? [rootFiber] : [];
    let count = 0;
    while (queue.length && count < maxNodes) {
      const cur = queue.shift();
      count++;
      if (predicate(cur)) out.push(cur);
      if (cur.child) queue.push(cur.child);
      if (cur !== rootFiber && cur.sibling) queue.push(cur.sibling);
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

  const isElementVisible = el => {
    if (!el || !el.isConnected) return false;
    if (el.hidden || el.getAttribute?.('aria-hidden') === 'true') return false;
    if (typeof el.getBoundingClientRect === 'function') {
      const r = el.getBoundingClientRect();
      if (r && (r.width <= 0 || r.height <= 0)) return false;
    }
    return true;
  };

  const getFiberRootContainer = el => {
    for (let f = getFiber(el); f; f = f.return) {
      if (f.tag === 3 && f.stateNode?.containerInfo) return f.stateNode.containerInfo;
    }
    return null;
  };

  const isOwnedByTempRoot = (el, host) => {
    if (!el || !host) return false;
    if (host.contains?.(el)) return true;
    const container = getFiberRootContainer(el);
    if (container) return container === host;
    return null;
  };

  const readContextBundle = sourceEl => {
    const list = getProviders(sourceEl || getPageSource());
    const store = list.map(p => p.value?.store).find(s => s?.getState && s?.dispatch) || null;
    const router = list.map(p => p.value).find(v => typeof v?.navigate === 'function' && typeof v?.buildRouteTree === 'function') || null;
    const projectService = list.find(p => p.value?.core?.projectManagementService)?.value?.core?.projectManagementService || null;
    return { providers: list, store, router, projectService };
  };

  const getStore = sourceEl => readContextBundle(sourceEl).store;
  const getRouter = sourceEl => readContextBundle(sourceEl).router;
  const getProjectService = sourceEl => readContextBundle(sourceEl).projectService;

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

  const isRenderableComp = t => Boolean(t && (typeof t === 'function' || typeof t === 'object'));

  const SVG_ICON_PATHS = {
    chevron: [{ d: 'M6 9l6 6 6-6' }],
    clock: [
      { tag: 'circle', cx: '12', cy: '12', r: '9' },
      { d: 'M12 7.5v4.5l3 1.8' }
    ],
    gear: [
      { tag: 'circle', cx: '12', cy: '12', r: '3' },
      { d: 'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z' }
    ]
  };

  const iconChevron = () => createSvg(13, SVG_ICON_PATHS.chevron, { class: 'agy-rc-chev' });
  const iconClock = (size = 14) => createSvg(size, SVG_ICON_PATHS.clock, { class: 'agy-rc-clock' });

  const createReactSvg = (React, size, defs, className) => React.createElement(
    'svg',
    {
      width: size,
      height: size,
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      strokeWidth: 1.8,
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
      className,
      'aria-hidden': 'true'
    },
    defs.map((def, idx) => {
      const { tag = 'path', ...attrs } = def;
      return React.createElement(tag, { key: idx, ...attrs });
    })
  );

  const reactGearIcon = React => createReactSvg(React, 13, SVG_ICON_PATHS.gear);
  const reactClockIcon = (React, size = 14) => createReactSvg(React, size, SVG_ICON_PATHS.clock, 'agy-rc-clock');
  const reactChevronIcon = React => createReactSvg(React, 13, SVG_ICON_PATHS.chevron, 'agy-rc-chev');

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
      '.agy-rc-head-unread{display:inline-flex;align-items:center;gap:3px;font-size:10px;color:var(--primary,#3b82f6);font-weight:600;margin-left:2px;}',
      '.agy-rc-head-dot{width:6px;height:6px;border-radius:999px;background:var(--primary,#3b82f6);display:inline-block;}',
      '.agy-rc-update-pill{display:inline-flex;align-items:center;border:0;border-radius:999px;padding:1px 6px;margin-left:4px;font-size:10px;font-weight:600;line-height:1.4;color:var(--primary,#3b82f6);background:color-mix(in srgb,var(--primary,#3b82f6) 14%,transparent);cursor:pointer;text-decoration:none;white-space:nowrap;}',
      '.agy-rc-update-pill:hover{background:color-mix(in srgb,var(--primary,#3b82f6) 24%,transparent);}',
      '.agy-rc-gear{display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;border:0;border-radius:6px;background:transparent;color:var(--muted-foreground);cursor:pointer;transition:opacity .14s ease,background-color .14s ease,color .14s ease;}',
      '.agy-rc-head .agy-rc-gear{opacity:0;}',
      '.agy-rc-head:hover .agy-rc-gear,.agy-rc-gear[aria-expanded="true"],.agy-rc-gear:focus-visible{opacity:1;}',
      '.agy-rc-gear:hover{color:var(--foreground);background:var(--sidebar-muted,color-mix(in srgb,var(--secondary) 65%,transparent));}',
      '.agy-rc-list{display:flex;flex-direction:column;gap:1px;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin;}',
      '.agy-rc-section[data-position="bottom"] .agy-rc-list{overflow-y:visible;max-height:none !important;}',
      '.agy-rc-row{position:relative;display:flex;align-items:center;gap:6px;min-height:var(--agy-rc-row-h,32px);padding:5px var(--agy-rc-pad-r,8px) 6px var(--agy-rc-pad-l,10px);border-radius:var(--agy-rc-radius,7px);text-decoration:none;color:var(--agy-rc-title-color,var(--secondary-foreground,var(--foreground)));font-family:var(--agy-rc-title-font,inherit);font-size:var(--agy-rc-title-size,14px);font-weight:var(--agy-rc-title-weight,350);line-height:var(--agy-rc-title-lh,20px);cursor:pointer;transition:background-color .12s ease,color .12s ease;box-sizing:border-box;}',
      '.agy-rc-row:hover,.agy-rc-row:focus-visible,.agy-rc-row[data-menu-open="true"]{background:var(--sidebar-muted,color-mix(in srgb,var(--secondary) 75%,var(--sidebar,#18181b)));color:var(--foreground);outline:none;}',
      '.agy-rc-row[data-active="true"]{background:var(--agy-rc-active-bg,var(--background,var(--sidebar-accent,var(--secondary))));box-shadow:var(--agy-rc-active-shadow,inset 0 0 0 1px var(--border,rgba(127,127,127,.22)),0 1px 2px rgba(0,0,0,.08));color:var(--foreground);font-weight:450;}',
      '.agy-rc-row[data-unread="true"]{color:var(--foreground);font-weight:420;}',
      '.agy-rc-title{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:left;}',
      '.agy-rc-proj{flex:0 0 auto;max-width:68px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:10px;line-height:1.2;padding:1.5px 5px;border-radius:4px;color:var(--muted-foreground);background:color-mix(in srgb,var(--muted-foreground) 12%,transparent);border:1px solid color-mix(in srgb,var(--border,var(--muted-foreground)) 45%,transparent);}',
      '.agy-rc-right{flex-shrink:0;display:inline-flex;align-items:center;justify-content:flex-end;gap:4px;}',
      '.agy-rc-right:empty{display:none;}',
      '.agy-rc-fallback-dot{width:6px;height:6px;border-radius:999px;background:var(--primary,#3b82f6);display:inline-block;}',
      '.agy-rc-fallback-dot[data-state="waiting"]{background:#f59e0b;}',
      '.agy-rc-fallback-dot[data-state="running"]{background:currentColor;opacity:.65;}',
      '.agy-rc-clock{color:var(--muted-foreground);opacity:.82;flex-shrink:0;}',
      '.agy-rc-time{font-size:11px;color:var(--muted-foreground);opacity:.78;font-variant-numeric:tabular-nums;}',
      '.agy-rc-more-btn{display:flex;align-items:center;width:100%;border:0;background:transparent;color:var(--muted-foreground);font-family:var(--agy-rc-title-font,inherit);font-size:12.5px;line-height:1.4;padding:4px var(--agy-rc-pad-l,10px);border-radius:7px;cursor:pointer;text-align:left;transition:background-color .12s ease,color .12s ease;}',
      '.agy-rc-more-btn:hover{color:var(--foreground);background:var(--sidebar-muted,color-mix(in srgb,var(--secondary) 55%,transparent));}',
      '.agy-rc-empty{padding:4px 10px;font-size:12.5px;color:var(--muted-foreground);opacity:.75;}',
      '.agy-rc-resize{height:8px;margin-top:2px;display:flex;align-items:center;justify-content:center;cursor:ns-resize;opacity:.45;transition:opacity .14s ease;}',
      '.agy-rc-resize:hover,.agy-rc-resize[data-dragging="true"]{opacity:1;}',
      '.agy-rc-resize-bar{width:100%;height:1px;background:color-mix(in srgb,var(--border,var(--muted-foreground)) 65%,transparent);border-radius:1px;}',
      '.agy-rc-resize:hover .agy-rc-resize-bar,.agy-rc-resize[data-dragging="true"] .agy-rc-resize-bar{height:2px;background:color-mix(in srgb,var(--primary,#3b82f6) 55%,transparent);}',
      '.agy-rc-divider{height:1px;margin:4px 4px 2px;background:color-mix(in srgb,var(--border,var(--muted-foreground)) 55%,transparent);}',
      '.agy-rc-section[data-position="bottom"] .agy-rc-divider{margin:0 4px 6px;}',
      '.agy-rc-popover{margin:2px 2px 4px;padding:8px 10px;border-radius:10px;border:1px solid var(--border,rgba(127,127,127,.22));background:var(--card,var(--sidebar));display:flex;flex-direction:column;gap:7px;font-size:12px;color:var(--foreground);box-shadow:0 6px 20px rgba(0,0,0,.16);}',
      '.agy-rc-pop-row{display:flex;align-items:center;justify-content:space-between;gap:8px;}',
      '.agy-rc-pop-label{flex:0 0 auto;font-size:11.5px;color:var(--foreground);white-space:nowrap;}',
      '.agy-rc-pop-check{accent-color:var(--primary,#3b82f6);cursor:pointer;width:14px;height:14px;flex-shrink:0;}',
      '.agy-rc-pop-select{min-width:0;max-width:58%;font-size:11.5px;padding:2px 6px;border-radius:6px;border:1px solid var(--border,rgba(127,127,127,.28));background:var(--background,var(--sidebar));color:var(--foreground);cursor:pointer;text-overflow:ellipsis;}',
      '.agy-rc-native-probe{position:fixed;left:-9999px;top:-9999px;width:240px;height:120px;overflow:hidden;opacity:0;pointer-events:none;}',
      '.agy-rc-native-menu-host{position:fixed;z-index:9998;opacity:0;pointer-events:none;box-sizing:border-box;}',
      '.agy-rc-native-menu-host[data-mode="rename"]{opacity:1;pointer-events:auto;background:var(--sidebar,#18181b);border-radius:var(--agy-rc-radius,7px);box-shadow:0 0 0 1px var(--primary,#3b82f6),0 4px 16px rgba(0,0,0,.28);overflow:hidden;}'
    ].join('\\n');
    if (style.textContent !== css) style.textContent = css;
  };

  const syncNativeMetrics = () => {
    try {
      const nativeRows = Array.from(document.querySelectorAll('[data-testid="conversation-row-sidebar"]'))
        .filter(el => !el.closest('[data-agy-recent-root]'));
      const sampleRow = nativeRows.find(el => el.getAttribute('data-selected') !== 'true' && el.getAttribute('aria-current') !== 'page')
        || nativeRows[0]
        || null;
      const activeRow = nativeRows.find(el => el.getAttribute('data-selected') === 'true' || el.getAttribute('aria-current') === 'page')
        || null;
      const sampleHead = Array.from(document.querySelectorAll('[data-testid="section-header"]'))
        .find(el => !el.closest('[data-agy-recent-root]'));
      const headBtn = sampleHead?.querySelector('button') || sampleHead || null;

      const vals = {};
      if (sampleRow) {
        const rs = getComputedStyle(sampleRow);
        const padLeft = parseFloat(rs.paddingLeft);
        const padRight = parseFloat(rs.paddingRight);
        const rowH = Math.round(sampleRow.getBoundingClientRect().height || 0);
        if (Number.isFinite(padLeft) && padLeft >= 4 && padLeft <= 18) vals['--agy-rc-pad-l'] = Math.round(padLeft) + 'px';
        if (Number.isFinite(padRight) && padRight >= 4 && padRight <= 18) vals['--agy-rc-pad-r'] = Math.round(padRight) + 'px';
        if (rowH >= 28 && rowH <= 38) vals['--agy-rc-row-h'] = rowH + 'px';
        if (rs.borderRadius && rs.borderRadius !== '0px') vals['--agy-rc-radius'] = rs.borderRadius;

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
      if (activeRow) {
        const as = getComputedStyle(activeRow);
        if (as.backgroundColor && as.backgroundColor !== 'transparent' && as.backgroundColor !== 'rgba(0, 0, 0, 0)') {
          vals['--agy-rc-active-bg'] = as.backgroundColor;
        }
        if (as.boxShadow) {
          vals['--agy-rc-active-shadow'] = as.boxShadow;
        }
      }
      if (headBtn) {
        const hs = getComputedStyle(headBtn);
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
      const targetStyle = mountEl?.style;
      if (!targetStyle || typeof targetStyle.setProperty !== 'function') return;
      const nextKeys = Object.keys(vals);
      for (const oldKey of appliedMetricKeys) {
        if (!Object.hasOwn(vals, oldKey)) {
          try { targetStyle.removeProperty?.(oldKey); } catch {}
        }
      }
      for (const k of nextKeys) {
        targetStyle.setProperty(k, vals[k]);
      }
      appliedMetricKeys = nextKeys;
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

  // --- Dynamic Native Component Discovery (zero hardcoded minified names) ---

  const captureSectionHeaderFromDom = (rootNode = document) => {
    if (nativeKit.SectionHeader) return nativeKit.SectionHeader;
    const headers = rootNode.querySelectorAll('[data-testid="section-header"]');
    for (const el of headers) {
      if (rootNode === document && el.closest('[data-agy-recent-root]')) continue;
      const start = getFiber(el)?.child;
      const hits = walkFiber(
        start,
        f => (
          f.memoizedProps &&
          'isCollapsible' in f.memoizedProps &&
          'isCollapsed' in f.memoizedProps &&
          isRenderableComp(f.type) &&
          !brokenNativeComps.has(f.type)
        ),
        20
      );
      if (hits[0]?.type) {
        nativeKit.SectionHeader = hits[0].type;
        nativeKit.version++;
        return nativeKit.SectionHeader;
      }
    }
    return null;
  };

  const captureRowKitFromFiber = (rowFiber, targetCid = '') => {
    if (!rowFiber) return false;
    let changed = false;
    const cid = targetCid || rowFiber.memoizedProps?.cascadeId || '';

    if (!nativeKit.SidebarRow && isRenderableComp(rowFiber.type) && !brokenNativeComps.has(rowFiber.type)) {
      nativeKit.SidebarRow = rowFiber.type;
      changed = true;
    }

    if (cid && !nativeKit.StatusComp) {
      const statusHits = walkFiber(
        rowFiber,
        f => (
          f.memoizedProps &&
          f.memoizedProps.cascadeId === cid &&
          typeof f.memoizedProps.timestamp === 'string' &&
          isRenderableComp(f.type) &&
          !brokenNativeComps.has(f.type)
        ),
        MAX_SCAN_NODES
      );
      if (statusHits[0]?.type) {
        nativeKit.StatusComp = statusHits[0].type;
        changed = true;
      }
    }

    if (cid && (!nativeKit.HoverRoot || !nativeKit.HoverTrigger || !nativeKit.HoverContent || !nativeKit.hoverDecorations)) {
      const contentHits = walkFiber(
        rowFiber,
        f => (
          f.memoizedProps &&
          f.memoizedProps.cascadeId === cid &&
          'sections' in f.memoizedProps &&
          isRenderableComp(f.type)
        ),
        MAX_SCAN_NODES
      );
      const hcf = contentHits[0];
      if (hcf?.type) {
        if (!nativeKit.HoverContent && !brokenNativeComps.has(hcf.type)) {
          nativeKit.HoverContent = hcf.type;
          changed = true;
        }
        const sectionsEl = hcf.memoizedProps?.sections;
        if (sectionsEl?.type && !brokenNativeComps.has(sectionsEl.type)) {
          if (!nativeKit.HoverSectionsComp) {
            nativeKit.HoverSectionsComp = sectionsEl.type;
            changed = true;
          }
          if (sectionsEl.props?.decorations && sectionsEl.props.decorations !== nativeKit.hoverDecorations) {
            nativeKit.hoverDecorations = sectionsEl.props.decorations;
            changed = true;
          }
        }
        for (let p = hcf.return; p && p !== rowFiber; p = p.return) {
          if (p.memoizedProps && 'scrollSuppression' in p.memoizedProps && 'disabled' in p.memoizedProps && isRenderableComp(p.type)) {
            if (!nativeKit.HoverRoot && !brokenNativeComps.has(p.type)) {
              nativeKit.HoverRoot = p.type;
              changed = true;
            }
            if (!nativeKit.scrollSuppression && p.memoizedProps.scrollSuppression) {
              nativeKit.scrollSuppression = p.memoizedProps.scrollSuppression;
            }
            if (!nativeKit.HoverTrigger) {
              const trigHits = walkFiber(
                p,
                f => {
                  if (!f.memoizedProps || f.memoizedProps.asChild !== true) return false;
                  if (!isRenderableComp(f.type) || brokenNativeComps.has(f.type)) return false;
                  const tid = String(f.memoizedProps['data-testid'] || '');
                  if (tid.includes('kebab') || tid.includes('menu')) return false;
                  return true;
                },
                35
              );
              if (trigHits[0]?.type) {
                nativeKit.HoverTrigger = trigHits[0].type;
                changed = true;
              }
            }
            break;
          }
        }
      }
    }

    if (changed) nativeKit.version++;
    return changed;
  };

  const hasProbeRowComponents = () => Boolean(
    nativeKit.SidebarRow &&
    nativeKit.StatusComp &&
    nativeKit.HoverRoot &&
    nativeKit.HoverTrigger &&
    nativeKit.HoverContent
  );

  const captureRowKitFromDom = (rootNode = document, targetCid = '') => {
    if (rootNode === document && !targetCid && isNativeKitComplete()) return true;
    const rows = rootNode.querySelectorAll('[data-testid="conversation-row-sidebar"]');
    let scanned = 0;
    for (const el of rows) {
      if (rootNode === document && el.closest('[data-agy-recent-root]')) continue;
      if (++scanned > MAX_ROW_SCANS) break;
      for (let f = getFiber(el), i = 0; i < 16 && f; i++, f = f.return) {
        const p = f.memoizedProps;
        if (
          p &&
          typeof p.cascadeId === 'string' &&
          (!targetCid || p.cascadeId === targetCid) &&
          p.surface === 'sidebar' &&
          isRenderableComp(f.type)
        ) {
          captureRowKitFromFiber(f, p.cascadeId);
          if (isNativeKitComplete() || (rootNode !== document && targetCid && hasProbeRowComponents())) {
            return true;
          }
          break;
        }
      }
    }
    return isNativeKitComplete();
  };

  const captureTitlebarMenuFromDom = () => {
    if (nativeKit.TitlebarMenu) return nativeKit.TitlebarMenu;
    const btn = document.querySelector('[data-testid="titlebar-more-actions"]');
    if (!btn) return null;
    for (let f = getFiber(btn), i = 0; i < 16 && f; i++, f = f.return) {
      const p = f.memoizedProps;
      if (
        p &&
        typeof p.cascadeId === 'string' &&
        isRenderableComp(f.type)
      ) {
        nativeKit.TitlebarMenu = f.type;
        return nativeKit.TitlebarMenu;
      }
    }
    return null;
  };

  const isNativeKitComplete = () => Boolean(
    nativeKit.SectionHeader &&
    nativeKit.SidebarRow &&
    nativeKit.StatusComp &&
    nativeKit.HoverRoot &&
    nativeKit.HoverTrigger &&
    nativeKit.HoverContent
  );

  const canRetryProbe = () => (
    nativeKit.probeAttempts < MAX_PROBE_ATTEMPTS &&
    (nativeKit.probeAttempts === 0 || (Date.now() - nativeKit.lastProbeAt) >= PROBE_RETRY_COOLDOWN_MS)
  );

  const probeNativeKitAsync = async sampleCid => {
    captureSectionHeaderFromDom(document);
    captureRowKitFromDom(document);
    if (isNativeKitComplete() || !sampleCid) return nativeKit;
    if (nativeKitProbePromise) return nativeKitProbePromise;
    if (!canRetryProbe()) return nativeKit;

    const convList = document.querySelector('[data-testid="conversation-list-sidebar"]');
    const React = globalThis.React;
    const ReactDOM = globalThis.ReactDOM;
    if (!convList || !React?.createElement || typeof ReactDOM?.createRoot !== 'function') {
      return nativeKit;
    }

    let listComp = null;
    for (let f = getFiber(convList), i = 0; i < 12 && f; i++, f = f.return) {
      const p = f.memoizedProps;
      if (typeof f.type === 'function' && Array.isArray(p?.items) && p?.surface === 'sidebar') {
        listComp = f.type;
        break;
      }
    }
    if (!listComp) return nativeKit;

    const providers = getProviders(convList);
    if (!providers.length) return nativeKit;

    nativeKit.probeAttempts++;
    nativeKit.lastProbeAt = Date.now();
    const prevVersion = nativeKit.version;

    const probeTask = Promise.resolve().then(async () => {
      let probeHost = null;
      let probeRoot = null;
      try {
        probeHost = document.createElement('div');
        probeHost.className = 'agy-rc-native-probe';
        probeHost.setAttribute('data-agy-recent-root', 'native-probe');
        document.body.appendChild(probeHost);
        probeRoot = ReactDOM.createRoot(probeHost);

        const probeItems = [];
        if (!nativeKit.SectionHeader) {
          probeItems.push({
            type: 'section-header',
            id: 'agy-rc-probe-sec',
            sectionId: 'agy-rc-probe-sec',
            title: 'Recent',
            isCollapsed: false,
            isCollapsible: true,
            collapseId: 'agy-rc-probe-sec'
          });
        }
        probeItems.push({
          type: 'row',
          id: 'agy-rc-probe-row-' + sampleCid,
          cascadeId: sampleCid
        });

        const probeContent = wrapBoundary(
          React,
          'probe-b',
          wrapWithProviders(
            React,
            React.createElement(listComp, { items: probeItems, surface: 'sidebar' }),
            providers
          ),
          null
        );
        const doRender = () => {
          probeRoot.render(probeContent);
        };
        if (typeof ReactDOM.flushSync === 'function') ReactDOM.flushSync(doRender);
        else doRender();

        captureSectionHeaderFromDom(probeHost);
        let foundComplete = captureRowKitFromDom(probeHost, sampleCid);
        for (let attempt = 0; attempt < PROBE_MAX_RETRIES && !foundComplete && !disposed; attempt++) {
          await new Promise(resolve => setTimeout(resolve, PROBE_RETRY_DELAY_MS));
          captureSectionHeaderFromDom(probeHost);
          foundComplete = captureRowKitFromDom(probeHost, sampleCid);
        }
      } catch {} finally {
        unmountTempHost(probeRoot, probeHost);
        if (nativeKitProbePromise === probeTask) nativeKitProbePromise = null;
      }

      if (!disposed && nativeKit.version !== prevVersion) {
        render(true);
      }
      return nativeKit;
    });

    nativeKitProbePromise = probeTask;
    return probeTask;
  };

  // --- Native Right-Click Conversation Menu ---

  const findRowByCid = cid => {
    if (!mountEl) return null;
    const rows = mountEl.querySelectorAll('[data-conversation-id]');
    for (const el of rows) {
      if (el.getAttribute('data-conversation-id') === cid) return el;
    }
    return null;
  };

  const unmountTempHost = (root, host) => {
    try { root?.unmount?.(); } catch {}
    if (host && host.parentNode) {
      host.parentNode.removeChild(host);
    }
  };

  const closeNativeMenu = (skipRender = false) => {
    nativeMenuReqSeq++;
    const hadPending = Boolean(pendingMenuCid);
    pendingMenuCid = '';
    const state = activeNativeMenu;
    activeNativeMenu = null;
    if (state) {
      if (state.watchTimer) {
        clearInterval(state.watchTimer);
        state.watchTimer = null;
      }
      unmountTempHost(state.root, state.host);
    }
    if (!skipRender && !disposed && (state || hadPending)) {
      render(true);
    }
  };

  const openNativeConversationMenu = async (item, rowEl, clientX, clientY) => {
    if (disposed || !item?.id) return;
    if (quickSettingsOpen) {
      quickSettingsOpen = false;
    }
    closeNativeMenu(true);
    const seq = ++nativeMenuReqSeq;
    pendingMenuCid = item.id;
    render(true);
    const isStale = () => disposed || seq !== nativeMenuReqSeq;

    const finishFailed = () => {
      if (seq === nativeMenuReqSeq) {
        pendingMenuCid = '';
        if (!disposed) render(true);
      }
    };

    const React = globalThis.React;
    const ReactDOM = globalThis.ReactDOM;
    if (!React?.createElement || typeof ReactDOM?.createRoot !== 'function') {
      finishFailed();
      return;
    }

    const existingDialogs = new Set(document.querySelectorAll(DIALOG_SELECTOR));
    const existingMenus = new Set(document.querySelectorAll('[role="menu"]'));
    const initialRowRect = rowEl?.getBoundingClientRect?.() || null;

    const mountAndTrigger = async (Comp, props, sourceEl, triggerSelector) => {
      const providers = getProviders(sourceEl);
      if (!providers.length) return null;
      let host = null;
      let root = null;
      try {
        host = document.createElement('div');
        host.className = 'agy-rc-native-menu-host';
        host.setAttribute('data-agy-recent-root', 'native-menu');
        host.setAttribute('data-testid', 'agy-rc-native-menu-host');
        host.setAttribute('data-mode', 'anchor');
        const hostW = Math.max(180, Math.round(initialRowRect?.width || 220));
        const hostH = Math.max(28, Math.round(initialRowRect?.height || 32));
        host.style.width = hostW + 'px';
        host.style.height = hostH + 'px';
        host.style.left = Math.round(clientX) + 'px';
        host.style.top = Math.round(clientY) + 'px';
        document.body.appendChild(host);

        root = ReactDOM.createRoot(host);
        const menuContent = wrapBoundary(
          React,
          'menu-b',
          wrapWithProviders(React, React.createElement(Comp, props), providers),
          null
        );
        const doRender = () => {
          root.render(menuContent);
        };
        if (typeof ReactDOM.flushSync === 'function') ReactDOM.flushSync(doRender);
        else doRender();

        let trigger = host.querySelector(triggerSelector);
        if (!trigger) {
          await new Promise(resolve => setTimeout(resolve, TRIGGER_WAIT_MS));
          if (isStale()) {
            unmountTempHost(root, host);
            return null;
          }
          trigger = host.querySelector(triggerSelector);
        }
        if (!trigger || isStale()) {
          unmountTempHost(root, host);
          return null;
        }

        const hostRect = host.getBoundingClientRect();
        const btnRect = trigger.getBoundingClientRect();
        if (btnRect.width > 0 && btnRect.height > 0) {
          const dx = btnRect.left - hostRect.left;
          const dy = btnRect.bottom - hostRect.top;
          host.style.left = Math.round(clientX - dx) + 'px';
          host.style.top = Math.round(clientY - dy) + 'px';
        }

        trigger.click();
        return { host, root };
      } catch {
        unmountTempHost(root, host);
        return null;
      }
    };

    if (!nativeKit.SidebarRow) {
      await probeNativeKitAsync(item.id);
    }
    if (isStale()) return;

    let mounted = null;
    const convList = document.querySelector('[data-testid="conversation-list-sidebar"]') || getPageSource();
    if (nativeKit.SidebarRow) {
      mounted = await mountAndTrigger(
        nativeKit.SidebarRow,
        { cascadeId: item.id, surface: 'sidebar', isDragActive: true },
        convList,
        '[data-testid="conversation-kebab"]'
      );
    }

    if (!mounted && !isStale()) {
      const titlebarComp = captureTitlebarMenuFromDom();
      const titlebarSource = document.querySelector('[data-testid="titlebar-more-actions"]') || convList;
      if (titlebarComp) {
        mounted = await mountAndTrigger(
          titlebarComp,
          { cascadeId: item.id },
          titlebarSource,
          '[data-testid="titlebar-more-actions"]'
        );
      }
    }

    if (!mounted || isStale()) {
      if (mounted) unmountTempHost(mounted.root, mounted.host);
      finishFailed();
      return;
    }

    pendingMenuCid = '';
    const state = {
      cid: item.id,
      host: mounted.host,
      root: mounted.root,
      seenOpen: false,
      inlineEditing: false,
      trackedDialog: null,
      lastRenameRectSig: '',
      idleTicks: 0,
      watchTimer: null
    };
    activeNativeMenu = state;

    const syncRenameHostRect = () => {
      const targetRow = findRowByCid(state.cid);
      if (!targetRow || !targetRow.isConnected || (mountEl && !mountEl.contains(targetRow))) {
        closeNativeMenu();
        return false;
      }
      const rr = targetRow.getBoundingClientRect?.();
      if (!rr || rr.width <= 0 || rr.height <= 0) {
        closeNativeMenu();
        return false;
      }
      const isTopMode = currentSettings.position === 'top';
      if (isTopMode) {
        const listEl = mountEl?.querySelector('[data-testid="agy-rc-list"]');
        const lr = listEl?.getBoundingClientRect?.();
        if (lr && lr.height > 0 && (rr.bottom <= lr.top || rr.top >= lr.bottom)) {
          state.host.style.visibility = 'hidden';
          state.host.style.pointerEvents = 'none';
          return true;
        }
      }
      state.host.style.visibility = '';
      state.host.style.pointerEvents = '';
      const l = Math.round(rr.left) + 'px';
      const tp = Math.round(rr.top) + 'px';
      const w = Math.round(rr.width) + 'px';
      const h = Math.round(rr.height) + 'px';
      const rSig = l + ',' + tp + ',' + w + ',' + h;
      if (rSig === state.lastRenameRectSig) return true;
      state.lastRenameRectSig = rSig;
      state.host.style.left = l;
      state.host.style.top = tp;
      state.host.style.width = w;
      state.host.style.height = h;
      return true;
    };

    const isRelevantOverlay = (el, preExisting) => {
      if (preExisting.has(el) || !isElementVisible(el)) return false;
      const owned = isOwnedByTempRoot(el, state.host);
      if (owned === true) return true;
      if (owned === false) return false;
      return true;
    };

    state.watchTimer = setInterval(() => {
      if (disposed || activeNativeMenu !== state) {
        clearInterval(state.watchTimer);
        state.watchTimer = null;
        return;
      }

      const renameInput = state.host.querySelector('input, textarea');
      if (renameInput) {
        state.seenOpen = true;
        state.idleTicks = 0;
        if (!syncRenameHostRect()) return;
        if (!state.inlineEditing) {
          state.inlineEditing = true;
          state.host.setAttribute('data-mode', 'rename');
          try {
            if (document.activeElement !== renameInput) {
              renameInput.focus();
              if (typeof renameInput.select === 'function') renameInput.select();
            }
          } catch {}
        }
        return;
      }

      if (state.inlineEditing) {
        state.inlineEditing = false;
        state.lastRenameRectSig = '';
        state.host.style.visibility = '';
        state.host.style.pointerEvents = '';
        state.host.setAttribute('data-mode', 'anchor');
        state.idleTicks = 0;
      }

      const hasMenu = Array.from(document.querySelectorAll('[role="menu"]'))
        .some(el => isRelevantOverlay(el, existingMenus));
      if (hasMenu) {
        state.seenOpen = true;
        state.idleTicks = 0;
        return;
      }

      if (state.trackedDialog) {
        if (isElementVisible(state.trackedDialog)) {
          state.seenOpen = true;
          state.idleTicks = 0;
          return;
        }
        state.trackedDialog = null;
      }

      const dialogCandidates = Array.from(document.querySelectorAll(DIALOG_SELECTOR))
        .filter(el => !existingDialogs.has(el) && isElementVisible(el));
      const matchedDialog = dialogCandidates.find(el => {
        const owned = isOwnedByTempRoot(el, state.host);
        if (owned === true) return true;
        if (owned === false) return false;
        return state.idleTicks < MENU_CLOSE_GRACE_TICKS;
      });
      if (matchedDialog) {
        state.trackedDialog = matchedDialog;
        state.seenOpen = true;
        state.idleTicks = 0;
        return;
      }

      state.idleTicks++;
      const threshold = state.seenOpen ? MENU_IDLE_CLOSE_TICKS : MENU_OPEN_TIMEOUT_TICKS;
      if (state.idleTicks >= threshold) {
        closeNativeMenu();
      }
    }, MENU_WATCH_MS);
  };

  // --- Settings & Navigation ---

  const persistSettingsPatch = async patch => {
    currentSettings = { ...currentSettings, ...patch, ...LOCKED_DEFAULTS };
    currentSettingsSig = '';
    lastRenderSig = '';
    render(true);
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
          currentSettings = { ...currentSettings, ...data.settings, ...LOCKED_DEFAULTS };
          lastRenderSig = '';
          render(true);
        }
      }
    } catch {}
  };

  const applySettingsIfChanged = (next, sig = '') => {
    if (!next || typeof next !== 'object') return false;
    if (sig) currentSettingsSig = String(sig);
    const merged = { ...next, ...LOCKED_DEFAULTS };
    let changed = false;
    for (const [k, v] of Object.entries(merged)) {
      if (currentSettings[k] !== v) {
        changed = true;
        break;
      }
    }
    if (!changed) return false;
    currentSettings = { ...currentSettings, ...merged };
    lastRenderSig = '';
    render(true);
    return true;
  };

  const fetchUpdateState = async () => {
    if (!CFG.apiBase || !CFG.token) return;
    try {
      const res = await fetch(CFG.apiBase + '/api/update?token=' + encodeURIComponent(CFG.token), {
        method: 'GET',
        cache: 'no-store'
      });
      if (res.ok) {
        const data = await res.json();
        if (data?.update && !disposed) {
          applyUpdateState(data.update);
        }
      }
    } catch {}
  };

  const applyUpdateState = next => {
    if (!next || typeof next !== 'object') return;
    const prevKey = updateState ? (updateState.showBanner + ':' + updateState.latestVersion + ':' + updateState.releaseUrl) : '';
    const nextKey = (next.showBanner ? '1' : '0') + ':' + String(next.latestVersion || '') + ':' + String(next.releaseUrl || '');
    updateState = next;
    if (prevKey !== nextKey && !disposed) {
      lastRenderSig = '';
      render(true);
    }
  };

  const safeReleaseUrl = raw => {
    const s = String(raw || '');
    return /^https:\\/\\/github\\.com\\/Zer0liang\\/agy-recent-chats\\/releases(?:\\/|$)/.test(s)
      ? s
      : 'https://github.com/Zer0liang/agy-recent-chats/releases';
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
    closeNativeMenu(true);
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

  const readRecentData = (storeArg, pmsArg) => {
    const st = (storeArg || getStore())?.getState?.();
    const summaries = st?.trajectorySummaries?.summaries;
    if (!summaries || typeof summaries !== 'object') {
      return { items: [], totalCount: 0, cappedCount: 0, hasMore: false, canCollapseMore: false };
    }
    const sidebarProjects = st?.sidebarProjects?.projects || [];
    const pmsProjects = (() => {
      try { return (pmsArg !== undefined ? pmsArg : getProjectService())?.projectsStateProvider?.getState?.() || []; }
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
    if (activeResizeCancel) {
      try { activeResizeCancel(); } catch {}
      activeResizeCancel = null;
    }
    closeNativeMenu(true);
    if (sectionRoot) {
      try { sectionRoot.unmount(); } catch {}
      sectionRoot = null;
    }
    if (mountEl && mountEl.parentNode) {
      mountEl.parentNode.removeChild(mountEl);
    }
    mountEl = null;
    appliedMetricKeys = [];
    lastMetricsSig = '';
    lastRenderSig = '';
    lastSummariesRef = null;
  };

  const startResizeDrag = (ev, handleEl) => {
    if (ev.button !== 0) return;
    ev.preventDefault();
    if (activeResizeCancel) {
      try { activeResizeCancel(); } catch {}
      activeResizeCancel = null;
    }
    const listEl = mountEl?.querySelector('[data-testid="agy-rc-list"]');
    if (!listEl) return;
    handleEl.setAttribute('data-dragging', 'true');
    const startY = ev.clientY;
    const startHeight = listEl.getBoundingClientRect().height || listMaxHeight;
    const cleanup = persist => {
      handleEl.removeAttribute('data-dragging');
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      if (activeResizeCancel === cancelFn) activeResizeCancel = null;
      if (persist) {
        try { globalThis.localStorage?.setItem(HEIGHT_STORAGE_KEY, String(listMaxHeight)); } catch {}
      }
    };
    const onMove = moveEv => {
      const next = Math.max(MIN_LIST_HEIGHT, Math.min(MAX_LIST_HEIGHT, Math.round(startHeight + (moveEv.clientY - startY))));
      hasCustomHeight = true;
      listMaxHeight = next;
      listEl.style.maxHeight = next + 'px';
    };
    const onUp = () => cleanup(true);
    const cancelFn = () => cleanup(false);
    activeResizeCancel = cancelFn;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  // --- Single Persistent React Root Renderer (Native SectionHeader + Status + HoverCard) ---

  const buildReactQuickSettings = React => {
    const addSelectRow = (key, labelText, value, options, onChange) => React.createElement(
      'div',
      { key, className: 'agy-rc-pop-row' },
      React.createElement('span', { className: 'agy-rc-pop-label' }, labelText),
      React.createElement(
        'select',
        {
          className: 'agy-rc-pop-select',
          value: String(value),
          onChange: ev => onChange(ev.target.value)
        },
        options.map(opt => React.createElement('option', { key: String(opt.value), value: String(opt.value) }, opt.label))
      )
    );

    const addCheckRow = (key, labelText, checked, onChange) => React.createElement(
      'label',
      { key, className: 'agy-rc-pop-row', style: { cursor: 'pointer' } },
      React.createElement('span', { className: 'agy-rc-pop-label' }, labelText),
      React.createElement('input', {
        type: 'checkbox',
        className: 'agy-rc-pop-check',
        checked: Boolean(checked),
        onChange: ev => onChange(ev.target.checked)
      })
    );

    return React.createElement(
      'div',
      { key: 'popover', className: 'agy-rc-popover', 'data-testid': 'agy-rc-quick-settings' },
      addSelectRow(
        'position',
        t('settingPosition'),
        currentSettings.position === 'top' ? 'top' : 'bottom',
        [
          { value: 'bottom', label: t('positionBottom') },
          { value: 'top', label: t('positionTop') }
        ],
        val => { void persistSettingsPatch({ position: val }); }
      ),
      addSelectRow(
        'defaultLimit',
        t('settingDefaultLimit'),
        currentSettings.defaultLimit,
        [5, 10, 15, 20, 30].map(n => ({ value: n, label: t('itemsCount', { n }) })),
        val => { void persistSettingsPatch({ defaultLimit: Number(val) }); }
      ),
      addSelectRow(
        'maxExpanded',
        t('settingMaxExpanded'),
        currentSettings.maxExpandedLimit,
        [25, 50, 100].map(n => ({ value: n, label: t('itemsCount', { n }) })),
        val => { void persistSettingsPatch({ maxExpandedLimit: Number(val) }); }
      ),
      addCheckRow('includeScheduled', t('settingIncludeScheduled'), currentSettings.includeScheduled, checked => {
        void persistSettingsPatch({ includeScheduled: checked });
      })
    );
  };

  let cachedBoundaryReact = null;
  let cachedErrorBoundaryClass = null;
  const getErrorBoundary = React => {
    if (!React || typeof React.Component !== 'function') return null;
    if (cachedBoundaryReact === React && cachedErrorBoundaryClass) {
      return cachedErrorBoundaryClass;
    }
    class NativeErrorBoundary extends React.Component {
      constructor(props) {
        super(props);
        this.state = { hasError: false };
      }
      static getDerivedStateFromError() {
        return { hasError: true };
      }
      componentDidCatch() {
        if (typeof this.props.onError === 'function') {
          try { this.props.onError(); } catch {}
        }
      }
      render() {
        if (this.state && this.state.hasError) {
          return this.props.fallback !== undefined ? this.props.fallback : null;
        }
        return this.props.children;
      }
    }
    cachedBoundaryReact = React;
    cachedErrorBoundaryClass = NativeErrorBoundary;
    return NativeErrorBoundary;
  };

  const wrapBoundary = (React, key, element, fallback, onError) => {
    const Boundary = getErrorBoundary(React);
    if (!Boundary) return element;
    return React.createElement(Boundary, { key, fallback, onError }, element);
  };

  const buildFallbackRowStatus = (React, item) => {
    const nodes = [];
    if (item.waiting) {
      nodes.push(React.createElement('span', { key: 'wait', className: 'agy-rc-fallback-dot', 'data-state': 'waiting', 'aria-label': t('waiting') }));
    } else if (item.running) {
      nodes.push(React.createElement('span', { key: 'run', className: 'agy-rc-fallback-dot', 'data-state': 'running', 'aria-label': t('running') }));
    } else {
      if (item.isScheduled) nodes.push(React.createElement('span', { key: 'sched' }, reactClockIcon(React, 14)));
      if (item.unread) {
        nodes.push(React.createElement('span', { key: 'unread', className: 'agy-rc-fallback-dot', 'data-state': 'unread', 'aria-label': t('unread') }));
      } else if (currentSettings.showRelativeTime) {
        const ts = formatRelativeTime(item.updatedAtMs, true);
        if (ts) nodes.push(React.createElement('span', { key: 'time', className: 'agy-rc-time' }, ts));
      }
    }
    return nodes.length ? React.createElement('span', { className: 'agy-rc-right' }, nodes) : null;
  };

  const reportNativeCompFailure = (slot, failedComp) => {
    if (!failedComp) return;
    const count = (compFailCounts.get(failedComp) || 0) + 1;
    compFailCounts.set(failedComp, count);
    if (count >= COMP_BLACKLIST_THRESHOLD) {
      brokenNativeComps.add(failedComp);
      if (slot === 'HoverAll') {
        nativeKit.HoverRoot = null;
        nativeKit.HoverTrigger = null;
        nativeKit.HoverContent = null;
      } else if (nativeKit[slot] === failedComp) {
        nativeKit[slot] = null;
      }
      nativeKit.version++;
    }
  };

  const buildReactRowStatus = (React, item) => {
    const fallbackStatus = buildFallbackRowStatus(React, item);
    const statusComp = nativeKit.StatusComp;
    if (statusComp) {
      const statusKey = 'status-b-' + nativeKit.version;
      if (currentSettings.showRelativeTime) {
        return wrapBoundary(
          React,
          statusKey,
          React.createElement(
            'span',
            { className: 'agy-rc-right', 'data-native-status': 'true' },
            (item.isScheduled && !item.running && !item.waiting) ? reactClockIcon(React, 14) : null,
            React.createElement(statusComp, {
              cascadeId: item.id,
              showScheduled: false,
              timestamp: 'idleOnly'
            })
          ),
          fallbackStatus,
          () => reportNativeCompFailure('StatusComp', statusComp)
        );
      }
      return wrapBoundary(
        React,
        statusKey,
        React.createElement(
          'span',
          { className: 'agy-rc-right', 'data-native-status': 'true' },
          React.createElement(statusComp, {
            cascadeId: item.id,
            showScheduled: Boolean(item.isScheduled),
            timestamp: 'none'
          })
        ),
        fallbackStatus,
        () => reportNativeCompFailure('StatusComp', statusComp)
      );
    }

    return fallbackStatus;
  };

  const buildReactSectionTree = (React, { data, isBottom, effectiveTopHeight, unreadInView }) => {
    const toggleCollapsed = () => {
      collapsed = !collapsed;
      if (collapsed) quickSettingsOpen = false;
      try { globalThis.localStorage?.setItem(COLLAPSE_STORAGE_KEY, collapsed ? '1' : '0'); } catch {}
      render(true);
    };

    const unreadBadgeEl = (collapsed && unreadInView > 0)
      ? React.createElement(
          'span',
          { className: 'agy-rc-head-unread' },
          React.createElement('span', { className: 'agy-rc-head-dot' }),
          React.createElement('span', null, String(unreadInView))
        )
      : null;

    const updateBadgeEl = (updateState?.showBanner && updateState.latestVersion)
      ? React.createElement(
          'a',
          {
            className: 'agy-rc-update-pill',
            'data-testid': 'agy-rc-update-pill',
            href: safeReleaseUrl(updateState.releaseUrl),
            target: '_blank',
            rel: 'noopener noreferrer',
            title: t('updateAvailable', { v: updateState.latestVersion }),
            onClick: ev => {
              ev.stopPropagation();
            }
          },
          '↑ v' + updateState.latestVersion
        )
      : null;

    const titleBadgeEl = (unreadBadgeEl || updateBadgeEl)
      ? React.createElement(React.Fragment, null, unreadBadgeEl, updateBadgeEl)
      : null;

    const gearBtnEl = React.createElement(
      'button',
      {
        type: 'button',
        className: 'agy-rc-gear',
        'data-testid': 'agy-rc-gear',
        'aria-label': t('quickSettings'),
        'aria-expanded': String(quickSettingsOpen),
        title: t('quickSettings'),
        onClick: ev => {
          ev.stopPropagation();
          quickSettingsOpen = !quickSettingsOpen;
          if (quickSettingsOpen && collapsed) {
            collapsed = false;
            try { globalThis.localStorage?.setItem(COLLAPSE_STORAGE_KEY, '0'); } catch {}
          }
          render(true);
        }
      },
      reactGearIcon(React)
    );

    const fallbackHeaderEl = React.createElement(
      'div',
      { key: 'head', className: 'agy-rc-head' },
      React.createElement(
        'button',
        {
          type: 'button',
          className: 'agy-rc-toggle',
          'data-testid': 'agy-rc-toggle',
          'aria-expanded': String(!collapsed),
          onClick: toggleCollapsed
        },
        React.createElement('span', null, t('sectionTitle')),
        reactChevronIcon(React),
        unreadBadgeEl
      ),
      updateBadgeEl,
      gearBtnEl
    );

    const sectionHeaderComp = nativeKit.SectionHeader;
    const headerEl = sectionHeaderComp
      ? wrapBoundary(
          React,
          'head-b-' + nativeKit.version,
          React.createElement(sectionHeaderComp, {
            key: 'head',
            title: t('sectionTitle'),
            titleBadge: titleBadgeEl,
            headerActions: gearBtnEl,
            revealActionsOnHover: !quickSettingsOpen,
            isHovered: quickSettingsOpen,
            surface: 'sidebar',
            isCollapsible: true,
            isCollapsed: collapsed,
            'data-testid': 'agy-rc-section-header',
            onToggle: toggleCollapsed
          }),
          fallbackHeaderEl,
          () => reportNativeCompFailure('SectionHeader', sectionHeaderComp)
        )
      : fallbackHeaderEl;

    const hoverRootComp = nativeKit.HoverRoot;
    const hoverTriggerComp = nativeKit.HoverTrigger;
    const hoverContentComp = nativeKit.HoverContent;
    const canNativeHover = Boolean(
      currentSettings.showHoverPreview &&
      hoverRootComp &&
      hoverTriggerComp &&
      hoverContentComp
    );
    const openMenuCid = activeNativeMenu ? activeNativeMenu.cid : pendingMenuCid;
    const hasMenuOpen = Boolean(openMenuCid);

    const renderRow = item => {
      const rowProps = {
        key: canNativeHover ? undefined : item.id,
        className: 'agy-rc-row',
        role: 'listitem',
        'data-testid': 'agy-rc-item',
        'data-conversation-id': item.id,
        href: '/c/' + encodeURIComponent(item.id),
        'data-active': item.isCurrent ? 'true' : undefined,
        'aria-current': item.isCurrent ? 'page' : undefined,
        'data-unread': (item.unread && !item.running && !item.waiting) ? 'true' : undefined,
        'data-menu-open': (openMenuCid && openMenuCid === item.id) ? 'true' : undefined,
        onClick: ev => {
          if (ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.altKey || ev.button !== 0) return;
          ev.preventDefault();
          void navigateToConversation(item.id, item.projectId);
        },
        onContextMenu: ev => {
          if (ev.shiftKey && ev.altKey) return;
          ev.preventDefault();
          ev.stopPropagation();
          void openNativeConversationMenu(item, ev.currentTarget, ev.clientX, ev.clientY);
        }
      };

      const rowEl = React.createElement(
        'a',
        rowProps,
        React.createElement('span', { className: 'agy-rc-title' }, item.title),
        (currentSettings.showProjectBadge && item.projectName)
          ? React.createElement('span', { className: 'agy-rc-proj', 'data-testid': 'agy-rc-project-badge' }, item.projectName)
          : null,
        buildReactRowStatus(React, item)
      );

      if (!canNativeHover) return rowEl;

      const hoverSections = (
        nativeKit.HoverSectionsComp &&
        Array.isArray(nativeKit.hoverDecorations) &&
        nativeKit.hoverDecorations.length > 0
      )
        ? React.createElement(nativeKit.HoverSectionsComp, {
            cascadeId: item.id,
            decorations: nativeKit.hoverDecorations
          })
        : undefined;

      return wrapBoundary(
        React,
        item.id + '-' + nativeKit.version,
        React.createElement(
          hoverRootComp,
          {
            disabled: hasMenuOpen,
            scrollSuppression: nativeKit.scrollSuppression || undefined
          },
          React.createElement(hoverTriggerComp, { asChild: true }, rowEl),
          !hasMenuOpen
            ? wrapBoundary(
                React,
                'hc-' + item.id + '-' + nativeKit.version,
                React.createElement(hoverContentComp, {
                  cascadeId: item.id,
                  sections: hoverSections
                }),
                null,
                () => reportNativeCompFailure('HoverContent', hoverContentComp)
              )
            : null
        ),
        rowEl,
        () => reportNativeCompFailure('HoverAll', hoverRootComp)
      );
    };

    const listEl = !collapsed
      ? React.createElement(
          'div',
          {
            key: 'list',
            className: 'agy-rc-list',
            role: 'list',
            'data-testid': 'agy-rc-list',
            style: isBottom ? undefined : { maxHeight: effectiveTopHeight + 'px' }
          },
          !data.items.length
            ? React.createElement('div', { className: 'agy-rc-empty' }, t('empty'))
            : data.items.map(renderRow),
          data.hasMore
            ? React.createElement(
                'button',
                {
                  key: 'show-more',
                  type: 'button',
                  className: 'agy-rc-more-btn',
                  'data-testid': 'agy-rc-show-more',
                  onClick: () => {
                    expandedMore = true;
                    render(true);
                  }
                },
                t('showMoreCount', { total: data.cappedCount })
              )
            : data.canCollapseMore
              ? React.createElement(
                  'button',
                  {
                    key: 'show-less',
                    type: 'button',
                    className: 'agy-rc-more-btn',
                    'data-testid': 'agy-rc-show-less',
                    onClick: () => {
                      expandedMore = false;
                      const listNode = mountEl?.querySelector('[data-testid="agy-rc-list"]');
                      if (listNode) listNode.scrollTop = 0;
                      render(true);
                    }
                  },
                  t('showLess')
                )
              : null
        )
      : null;

    const popoverEl = quickSettingsOpen ? buildReactQuickSettings(React) : null;
    const dividerEl = React.createElement('div', { key: 'divider', className: 'agy-rc-divider' });
    const resizeEl = (!isBottom && !collapsed)
      ? React.createElement(
          'div',
          {
            key: 'resize',
            className: 'agy-rc-resize',
            role: 'separator',
            'aria-orientation': 'horizontal',
            'aria-label': t('resizeLabel'),
            'data-testid': 'agy-rc-resize',
            onPointerDown: ev => startResizeDrag(ev, ev.currentTarget)
          },
          React.createElement('div', { className: 'agy-rc-resize-bar' })
        )
      : null;

    if (isBottom) {
      return React.createElement(React.Fragment, null, dividerEl, headerEl, popoverEl, listEl);
    }
    return React.createElement(React.Fragment, null, headerEl, popoverEl, listEl, collapsed ? dividerEl : resizeEl);
  };

  // --- Pure-DOM Fallback (only if React/ReactDOM globals are unavailable) ---

  const renderDomFallback = ({ data, isBottom, effectiveTopHeight, unreadInView }) => {
    const prevList = mountEl.querySelector('[data-testid="agy-rc-list"]');
    const prevScrollTop = prevList ? prevList.scrollTop : 0;
    while (mountEl.firstChild) mountEl.removeChild(mountEl.firstChild);

    const head = document.createElement('div');
    head.className = 'agy-rc-head';
    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'agy-rc-toggle';
    toggleBtn.setAttribute('data-testid', 'agy-rc-toggle');
    toggleBtn.setAttribute('aria-expanded', String(!collapsed));
    toggleBtn.addEventListener('click', () => {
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
      const uh = document.createElement('span');
      uh.className = 'agy-rc-head-unread';
      const d = document.createElement('span');
      d.className = 'agy-rc-head-dot';
      const c = document.createElement('span');
      c.textContent = String(unreadInView);
      uh.appendChild(d);
      uh.appendChild(c);
      toggleBtn.appendChild(uh);
    }
    head.appendChild(toggleBtn);
    if (updateState?.showBanner && updateState.latestVersion) {
      const pill = document.createElement('a');
      pill.className = 'agy-rc-update-pill';
      pill.setAttribute('data-testid', 'agy-rc-update-pill');
      pill.href = safeReleaseUrl(updateState.releaseUrl);
      pill.target = '_blank';
      pill.rel = 'noopener noreferrer';
      pill.title = t('updateAvailable', { v: updateState.latestVersion });
      pill.textContent = '↑ v' + updateState.latestVersion;
      pill.addEventListener('click', ev => ev.stopPropagation());
      head.appendChild(pill);
    }

    const divider = document.createElement('div');
    divider.className = 'agy-rc-divider';
    if (isBottom) mountEl.appendChild(divider);
    mountEl.appendChild(head);

    if (!collapsed) {
      const list = document.createElement('div');
      list.className = 'agy-rc-list';
      list.setAttribute('role', 'list');
      list.setAttribute('data-testid', 'agy-rc-list');
      if (!isBottom) list.style.maxHeight = effectiveTopHeight + 'px';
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
            const badge = document.createElement('span');
            badge.className = 'agy-rc-proj';
            badge.setAttribute('data-testid', 'agy-rc-project-badge');
            badge.textContent = item.projectName;
            row.appendChild(badge);
          }
          const right = document.createElement('span');
          right.className = 'agy-rc-right';
          if (item.waiting) {
            const dot = document.createElement('span');
            dot.className = 'agy-rc-fallback-dot';
            dot.setAttribute('data-state', 'waiting');
            dot.setAttribute('aria-label', t('waiting'));
            right.appendChild(dot);
          } else if (item.running) {
            const dot = document.createElement('span');
            dot.className = 'agy-rc-fallback-dot';
            dot.setAttribute('data-state', 'running');
            dot.setAttribute('aria-label', t('running'));
            right.appendChild(dot);
          } else {
            if (item.isScheduled) right.appendChild(iconClock(14));
            if (item.unread) {
              const dot = document.createElement('span');
              dot.className = 'agy-rc-fallback-dot';
              dot.setAttribute('data-state', 'unread');
              dot.setAttribute('aria-label', t('unread'));
              right.appendChild(dot);
            } else if (currentSettings.showRelativeTime) {
              const ts = formatRelativeTime(item.updatedAtMs, true);
              if (ts) {
                const timeEl = document.createElement('span');
                timeEl.className = 'agy-rc-time';
                timeEl.textContent = ts;
                right.appendChild(timeEl);
              }
            }
          }
          if (right.childNodes.length) row.appendChild(right);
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
          expandedMore = false;
          list.scrollTop = 0;
          render(true);
        });
        list.appendChild(lessBtn);
      }
      if (prevScrollTop > 0) list.scrollTop = prevScrollTop;
      mountEl.appendChild(list);
      if (!isBottom) {
        const resizeHandle = document.createElement('div');
        resizeHandle.className = 'agy-rc-resize';
        resizeHandle.setAttribute('role', 'separator');
        resizeHandle.setAttribute('aria-orientation', 'horizontal');
        resizeHandle.setAttribute('aria-label', t('resizeLabel'));
        resizeHandle.setAttribute('data-testid', 'agy-rc-resize');
        const bar = document.createElement('div');
        bar.className = 'agy-rc-resize-bar';
        resizeHandle.appendChild(bar);
        resizeHandle.addEventListener('pointerdown', ev => startResizeDrag(ev, resizeHandle));
        mountEl.appendChild(resizeHandle);
      }
    } else if (!isBottom) {
      mountEl.appendChild(divider);
    }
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

  const bindStoreSubscription = s => {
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

  const syncContextIdentity = (forceCheck = false) => {
    const convList = document.querySelector('[data-testid="conversation-list-sidebar"]') || getPageSource();
    if (!forceCheck && convList === lastConvListEl && subscribedStore && mountEl?.isConnected) {
      return false;
    }
    const ctx = readContextBundle(convList);
    const changed = Boolean(
      (lastConvListEl && convList && convList !== lastConvListEl) ||
      (subscribedStore && ctx.store && ctx.store !== subscribedStore) ||
      (lastRouterRef && ctx.router && ctx.router !== lastRouterRef) ||
      (lastProjectServiceRef && ctx.projectService && ctx.projectService !== lastProjectServiceRef)
    );
    if (changed) {
      closeNativeMenu(true);
      if (activeResizeCancel) {
        try { activeResizeCancel(); } catch {}
        activeResizeCancel = null;
      }
      if (sectionRoot) {
        try { sectionRoot.unmount(); } catch {}
        sectionRoot = null;
      }
      resetNativeKit();
      lastSummariesRef = null;
      lastSidebarProjectsRef = null;
      lastViewedRef = null;
      lastRenderSig = '';
      lastMetricsSig = '';
    }
    lastConvListEl = convList;
    lastRouterRef = ctx.router;
    lastProjectServiceRef = ctx.projectService;
    if (ctx.store && ctx.store !== subscribedStore) {
      bindStoreSubscription(ctx.store);
    }
    return changed;
  };

  const render = (force = false) => {
    if (disposed) return;
    if (!force && scrollActive) {
      pendingScrollRender = true;
      return;
    }
    if (!subscribedStore || !mountEl || !mountEl.isConnected) {
      syncContextIdentity(true);
    }
    if (!currentSettings.enabled) {
      unmountSection();
      return;
    }

    const activeStore = subscribedStore || getStore();
    if (activeStore && activeStore !== subscribedStore) {
      bindStoreSubscription(activeStore);
    }
    const st = activeStore?.getState?.();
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

    lastConvListEl = target.convList;
    lastSummariesRef = curSummaries;
    lastSidebarProjectsRef = curProjects;
    lastViewedRef = curViewed;
    lastCurCid = curCid;
    lastFocused = curFocused;

    ensureStyle();

    // Opportunistically capture native components directly from live DOM (0ms; skipped once complete).
    if (!isNativeKitComplete()) {
      captureSectionHeaderFromDom(document);
      captureRowKitFromDom(document);
    }

    const pos = currentSettings.position === 'top' ? 'top' : 'bottom';
    const isBottom = pos === 'bottom';

    const ctx = readContextBundle(target.convList);
    const dataStore = ctx.store || activeStore;
    if (ctx.store && ctx.store !== subscribedStore) {
      bindStoreSubscription(ctx.store);
    }
    lastRouterRef = ctx.router;
    lastProjectServiceRef = ctx.projectService;

    const data = readRecentData(dataStore, ctx.projectService);
    lastSampleCid = data.items[0]?.id || '';
    if (!isNativeKitComplete() && canRetryProbe() && lastSampleCid && !reactDisabled) {
      void probeNativeKitAsync(lastSampleCid);
    }

    const lang = detectLanguage();
    const unreadInView = data.items.filter(it => it.unread).length;
    const effectiveTopHeight = isBottom ? 0 : computeEffectiveTopMaxHeight(target.outerParent);
    const useFallbackTime = !nativeKit.StatusComp && currentSettings.showRelativeTime;

    const sig = [
      lang,
      pos,
      reactDisabled ? 'dom' : 'react',
      nativeKit.version,
      activeNativeMenu ? activeNativeMenu.cid : pendingMenuCid,
      useFallbackTime ? lastMinuteBucket : '',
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
      (updateState?.showBanner ? updateState.latestVersion : ''),
      data.totalCount,
      data.cappedCount,
      data.hasMore ? '1' : '0',
      data.canCollapseMore ? '1' : '0',
      data.items.map(it => (
        it.id + ':' + it.title + ':' + it.projectName + ':' + (it.isCurrent ? 1 : 0)
        + ':' + (it.unread ? 1 : 0) + ':' + (it.running ? 1 : 0) + ':' + (it.waiting ? 1 : 0)
        + ':' + (it.isScheduled ? 1 : 0)
        + (useFallbackTime ? (':' + Math.floor((it.updatedAtMs || 0) / 60000)) : '')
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

    if (!mountEl) {
      mountEl = document.createElement('section');
      mountEl.className = 'agy-rc-section';
      mountEl.setAttribute('data-agy-recent-root', 'sidebar');
      mountEl.setAttribute('data-testid', 'agy-rc-section');
    }
    mountEl.setAttribute('data-position', pos);
    mountEl.setAttribute('aria-label', t('sectionTitle'));

    placeSection(target, pos);
    syncNativeMetrics();

    const React = globalThis.React;
    const ReactDOM = globalThis.ReactDOM;
    const providers = ctx.providers;

    if (!reactDisabled && React?.createElement && typeof ReactDOM?.createRoot === 'function' && providers.length > 0) {
      try {
        if (!sectionRoot) {
          while (mountEl.firstChild) mountEl.removeChild(mountEl.firstChild);
          sectionRoot = ReactDOM.createRoot(mountEl);
        }
        const tree = wrapBoundary(
          React,
          'root-b-' + rootBoundaryResetKey,
          wrapWithProviders(
            React,
            buildReactSectionTree(React, { data, isBottom, effectiveTopHeight, unreadInView }),
            providers
          ),
          null,
          () => {
            if (reactDisabled || disposed) return;
            reactDisabled = true;
            setTimeout(() => {
              if (disposed) return;
              if (sectionRoot) {
                try { sectionRoot.unmount(); } catch {}
                sectionRoot = null;
              }
              lastRenderSig = '';
              render(true);
            }, 0);
          }
        );
        sectionRoot.render(tree);
        return;
      } catch {}
    }

    if (sectionRoot) {
      try { sectionRoot.unmount(); } catch {}
      sectionRoot = null;
    }
    renderDomFallback({ data, isBottom, effectiveTopHeight, unreadInView });
  };

  const scheduleRender = (immediate = false) => {
    if (disposed) return;
    if (renderTimer) clearTimeout(renderTimer);
    if (immediate) {
      renderTimer = null;
      render(true);
      return;
    }
    renderTimer = setTimeout(() => {
      renderTimer = null;
      render(false);
    }, 90);
  };

  const onWindowEvent = () => scheduleRender(false);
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
    if (!quickSettingsOpen || !mountEl) return;
    if (mountEl.contains(ev.target)) return;
    quickSettingsOpen = false;
    render(true);
  };
  const passiveCapture = { capture: true, passive: true };
  window.addEventListener('focus', onWindowEvent);
  window.addEventListener('blur', onWindowEvent);
  window.addEventListener('popstate', onWindowEvent);
  document.addEventListener('pointerdown', onDocPointerDown, true);
  document.addEventListener('wheel', onScrollActivity, passiveCapture);
  document.addEventListener('scroll', onScrollActivity, passiveCapture);

  // Lightweight 5s check verifies mount survival, Store/Provider identity, bounded probe recovery, and fallback minute ticks.
  pollTimer = setInterval(() => {
    if (disposed || scrollActive) return;
    if (currentSettings.enabled && (!mountEl || !mountEl.isConnected)) {
      render(true);
      return;
    }
    if (syncContextIdentity(true)) {
      render(true);
      return;
    }
    if (!reactDisabled && !isNativeKitComplete() && mountEl && mountEl.isConnected && lastSampleCid) {
      const beforeVer = nativeKit.version;
      captureSectionHeaderFromDom(document);
      captureRowKitFromDom(document);
      if (nativeKit.version !== beforeVer) {
        render(true);
        return;
      }
      if (canRetryProbe()) {
        void probeNativeKitAsync(lastSampleCid);
      }
    }
    if (!nativeKit.StatusComp && currentSettings.showRelativeTime && mountEl && mountEl.isConnected) {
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
    window.removeEventListener('blur', onWindowEvent);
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
    get settingsSig() {
      return currentSettingsSig;
    },
    apiBase: CFG.apiBase,
    token: CFG.token,
    applySettings(next, sig = '') {
      applySettingsIfChanged(next, sig);
    },
    applyUpdate(next) {
      applyUpdateState(next);
    },
    refresh() {
      render(true);
    },
    dispose
  };

  render(true);
  void fetchLatestSettings();
  void fetchUpdateState();
  return { status: 'mounted', version: CFG.version };
})();`;
}
