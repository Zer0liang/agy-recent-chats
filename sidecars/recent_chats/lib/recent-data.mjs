export function toTimestampSeconds(ts) {
  if (ts === null || ts === undefined) return 0;
  if (typeof ts === 'bigint') {
    const n = Number(ts);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }
  if (typeof ts === 'number') {
    if (!Number.isFinite(ts) || ts <= 0) return 0;
    return ts > 1e12 ? Math.floor(ts / 1000) : Math.floor(ts);
  }
  if (typeof ts === 'string') {
    const n = Number(ts.trim());
    if (!Number.isFinite(n) || n <= 0) return 0;
    return n > 1e12 ? Math.floor(n / 1000) : Math.floor(n);
  }
  if (typeof ts === 'object') {
    const sec = toTimestampSeconds(ts.seconds);
    if (sec > 0) return sec;
  }
  return 0;
}

export function toTimestampMs(ts) {
  if (ts === null || ts === undefined) return 0;
  if (typeof ts === 'object' && ts !== null && Object.hasOwn(ts, 'seconds')) {
    const sec = toTimestampSeconds(ts.seconds);
    if (sec <= 0) return 0;
    const nanos = Number(ts.nanos || 0);
    return sec * 1000 + (Number.isFinite(nanos) && nanos > 0 ? Math.floor(nanos / 1e6) : 0);
  }
  if (typeof ts === 'number' && Number.isFinite(ts) && ts > 1e12) {
    return Math.floor(ts);
  }
  const sec = toTimestampSeconds(ts);
  return sec > 0 ? sec * 1000 : 0;
}

export function isAutoCommitTrajectory(entry) {
  return (
    entry?.trajectoryType === 23 ||
    entry?.trajectoryMetadata?.trajectoryType === 23 ||
    entry?.metadata?.trajectoryType === 23
  );
}

export function isScheduledSummary(summary) {
  const payload = summary?.trajectoryMetadata?.sourceMetadata?.payload;
  if (!payload || typeof payload !== 'object') return false;
  const caseName = String(payload.case || '').trim().toLowerCase();
  if (caseName === 'sidecar') {
    const modeVal = String(payload.value?.config?.mode?.value || '').trim().toLowerCase();
    const modeCase = String(payload.value?.config?.mode?.case || '').trim().toLowerCase();
    return modeVal === 'schedule' || modeVal === 'cron' || modeCase === 'schedule';
  }
  return /(?:schedul|cron|automat)/i.test(caseName);
}

export function extractWorkspaceUriFromSummary(summary) {
  const meta = summary?.trajectoryMetadata || summary || {};
  const ws = Array.isArray(meta.workspaces) ? meta.workspaces[0] : (Array.isArray(summary?.workspaces) ? summary.workspaces[0] : null);
  const candidates = [
    ws?.workspaceFolderAbsoluteUri,
    ws?.gitRootAbsoluteUri,
    ws?.absoluteUri,
    Array.isArray(meta.workspaceUris) ? meta.workspaceUris[0] : '',
    meta.workspaceFolderAbsoluteUri,
    meta.cwdUri,
    meta.workingDirectoryUri,
    summary?.workspaceFolderAbsoluteUri
  ];
  for (const item of candidates) {
    if (typeof item === 'string' && item.trim().startsWith('file://')) return item.trim();
  }
  return '';
}

export function workspaceNameFromUri(uri) {
  if (!uri) return '';
  try {
    const clean = decodeURIComponent(String(uri).split('#')[0].split('?')[0]).replace(/[\\/]+$/, '');
    return clean.split(/[\\/]/).filter(Boolean).pop() || '';
  } catch {
    return '';
  }
}

export function buildProjectNameMap({ sidebarProjects = [], pmsProjects = [], storeProjects = {} } = {}) {
  const map = new Map();
  if (storeProjects && typeof storeProjects === 'object') {
    for (const [id, proj] of Object.entries(storeProjects)) {
      const name = String(proj?.name || proj?.title || '').trim();
      if (id && name) map.set(String(id).trim(), name);
    }
  }
  if (Array.isArray(pmsProjects)) {
    for (const entry of pmsProjects) {
      const proj = entry?.project || entry;
      const id = String(proj?.id || '').trim();
      const name = String(proj?.name || proj?.title || '').trim();
      if (id && name) map.set(id, name);
    }
  }
  if (Array.isArray(sidebarProjects)) {
    for (const proj of sidebarProjects) {
      const id = String(proj?.id || '').trim();
      const name = String(proj?.name || proj?.title || '').trim();
      if (id && name) map.set(id, name);
    }
  }
  return map;
}

export function isTerminalTerminationReason(reason) {
  return reason === 2 || reason === 1 || reason === 3 || reason === 6 || reason === 11;
}

export function isActiveSummary(entry) {
  if (!entry || entry.killed) return false;
  const st = Number(entry.status || 0);
  const waiting = Array.isArray(entry.waitingSteps) && entry.waitingSteps.length > 0;
  if (st === 2 || st === 3 || st === 4 || waiting) return true;
  const termReason = entry.latestExecutorTerminationReason ?? entry.terminationReason;
  return st === 1 && !isTerminalTerminationReason(termReason) && Boolean(entry.notFullyIdle);
}

export function collectRecentConversations({
  summaries = {},
  sidebarProjects = [],
  pmsProjects = [],
  storeProjects = {},
  localLastViewedTimes = {},
  currentConversationId = '',
  windowFocused = true,
  activeIds = [],
  optimisticPinned = {},
  optimisticArchived = {},
  settings = {}
} = {}) {
  if (!summaries || typeof summaries !== 'object') {
    return { items: [], totalCount: 0, cappedCount: 0, hasMore: false };
  }

  const defaultLimit = Number.isInteger(settings.defaultLimit) && settings.defaultLimit > 0 ? settings.defaultLimit : 10;
  const maxExpandedLimit = Number.isInteger(settings.maxExpandedLimit) && settings.maxExpandedLimit >= defaultLimit
    ? settings.maxExpandedLimit
    : Math.max(50, defaultLimit);
  const includeScheduled = settings.includeScheduled === true;
  const includePinned = settings.includePinned !== false;
  const expanded = settings.expanded === true;

  const projectMap = buildProjectNameMap({ sidebarProjects, pmsProjects, storeProjects });
  const activeIdSet = new Set(Array.isArray(activeIds) ? activeIds : []);
  const entries = Object.entries(summaries);

  // Build explicit side-question -> parent index from parent annotations.
  const sideQuestionParentMap = new Map();
  for (const [id, s] of entries) {
    const sqIds = s?.annotations?.sideQuestionCascadeIds;
    if (Array.isArray(sqIds)) {
      for (const sqId of sqIds) {
        if (typeof sqId === 'string' && sqId.trim() && sqId !== id) {
          sideQuestionParentMap.set(sqId.trim(), id);
        }
      }
    }
  }

  const parentIdOf = (id, entry) => {
    const meta = entry?.trajectoryMetadata || {};
    const direct = String(
      entry?.parentConversationId ||
      meta.parentConversationId ||
      sideQuestionParentMap.get(id) ||
      ''
    ).trim();
    return direct && direct !== id ? direct : '';
  };

  const isChildEntry = (id, entry) => {
    if (!entry) return false;
    const meta = entry.trajectoryMetadata || {};
    if (parentIdOf(id, entry)) return true;
    if (Number(entry.nestingDepth || meta.nestingDepth || 0) > 0) return true;
    if (meta.subagentSpec) return true;
    const rootId = String(meta.rootConversationId || entry.rootConversationId || '').trim();
    if (rootId && rootId !== id) return true;
    if (meta.sourceMetadata?.payload?.case === 'sideQuestion') return true;
    return false;
  };

  const rootOf = id => {
    let cur = id;
    for (let depth = 0; depth < 8 && cur; depth++) {
      const entry = summaries[cur];
      const meta = entry?.trajectoryMetadata || {};
      const root = String(meta.rootConversationId || entry?.rootConversationId || '').trim();
      if (root && root !== cur && summaries[root]) return root;
      const parent = parentIdOf(cur, entry);
      if (!parent || parent === cur) return cur;
      cur = parent;
    }
    return cur;
  };

  // Pass 1: Roll up subagent/child updated timestamps and active state to their root conversation.
  const rolledUpdatedAtMs = new Map();
  const activeRootIds = new Set();
  const waitingRootIds = new Set();

  for (const [id, entry] of entries) {
    if (!entry || isAutoCommitTrajectory(entry)) continue;
    if (!isChildEntry(id, entry)) continue;
    const rootId = rootOf(id);
    if (!rootId || rootId === id) continue;
    const meta = entry.trajectoryMetadata || {};
    const childMs = toTimestampMs(entry.lastModifiedTime) || toTimestampMs(meta.createdAt) || toTimestampMs(entry.createdTime);
    if (childMs > (rolledUpdatedAtMs.get(rootId) || 0)) {
      rolledUpdatedAtMs.set(rootId, childMs);
    }
    if (isActiveSummary(entry)) {
      activeRootIds.add(rootId);
      if (Array.isArray(entry.waitingSteps) && entry.waitingSteps.length > 0) {
        waitingRootIds.add(rootId);
      }
    }
  }

  // Pass 2: Collect top-level conversations.
  const collected = [];
  for (const [id, summary] of entries) {
    if (!summary || typeof summary !== 'object') continue;
    if (isAutoCommitTrajectory(summary)) continue;
    if (isChildEntry(id, summary)) continue;
    const meta = summary.trajectoryMetadata || {};
    if (meta.sourceMetadata?.hideFromConversationList === true) continue;

    const archived = Object.hasOwn(optimisticArchived, id)
      ? Boolean(optimisticArchived[id])
      : Boolean(summary.annotations?.archived);
    if (archived) continue;

    const pinned = Object.hasOwn(optimisticPinned, id)
      ? Boolean(optimisticPinned[id])
      : Boolean(summary.annotations?.pinned);
    if (!includePinned && pinned) continue;

    const isScheduled = isScheduledSummary(summary);
    if (!includeScheduled && isScheduled) continue;

    const ownMs = toTimestampMs(summary.lastModifiedTime) || toTimestampMs(meta.createdAt) || toTimestampMs(summary.createdTime);
    const updatedAtMs = Math.max(ownMs, rolledUpdatedAtMs.get(id) || 0);

    const projectId = String(meta.projectId || summary.projectId || '').trim();
    const rawProjectName = (projectId ? projectMap.get(projectId) : '') || workspaceNameFromUri(extractWorkspaceUriFromSummary(summary));
    const isStandaloneProject = !projectId || projectId === 'outside-of-project' || rawProjectName.toLowerCase() === 'outside of project';
    const projectName = isStandaloneProject ? '' : rawProjectName;

    const waiting = (Array.isArray(summary.waitingSteps) && summary.waitingSteps.length > 0) || waitingRootIds.has(id);
    const running = waiting || isActiveSummary(summary) || Boolean(summary.hasRunningSubagents) || Boolean(summary.hasActiveChildren) || activeRootIds.has(id) || activeIdSet.has(id);

    let unread = false;
    if (!running) {
      if (summary.annotations?.markedAsUnread) {
        unread = true;
      } else if (!(id === currentConversationId && windowFocused)) {
        const modSec = Math.floor(updatedAtMs / 1000);
        const viewedSec = Math.max(
          toTimestampSeconds(summary.annotations?.lastUserViewTime),
          toTimestampSeconds(localLastViewedTimes?.[id])
        );
        unread = modSec > 0 && viewedSec > 0 && modSec > viewedSec;
      }
    }

    const title = String(summary.annotations?.title || summary.summary || '').trim() || id;

    collected.push({
      id,
      title,
      projectId,
      projectName,
      updatedAtMs,
      pinned,
      archived: false,
      isScheduled,
      running,
      waiting,
      unread,
      isCurrent: Boolean(currentConversationId && id === currentConversationId)
    });
  }

  collected.sort((a, b) => (b.updatedAtMs - a.updatedAtMs) || a.id.localeCompare(b.id));

  const cappedCount = Math.min(collected.length, maxExpandedLimit);
  const visibleLimit = expanded ? cappedCount : Math.min(defaultLimit, cappedCount);
  const items = collected.slice(0, visibleLimit);

  return {
    items,
    totalCount: collected.length,
    cappedCount,
    hasMore: !expanded && cappedCount > defaultLimit,
    canCollapseMore: expanded && cappedCount > defaultLimit
  };
}
