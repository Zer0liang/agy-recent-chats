import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const RELEASE_API_URL = 'https://api.github.com/repos/Zer0liang/agy-recent-chats/releases/latest';
export const RELEASES_PAGE_URL = 'https://github.com/Zer0liang/agy-recent-chats/releases';
export const CHECK_INTERVAL_MS = 12 * 60 * 60 * 1000;
export const STARTUP_DELAY_MS = 30 * 1000;
const REQUEST_TIMEOUT_MS = 8000;
const MAX_RELEASE_NOTES_LEN = 600;
const SEMVER_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+][0-9A-Za-z.-]+)?$/;

export function summarizeReleaseNotes(rawBody, maxLen = MAX_RELEASE_NOTES_LEN) {
  if (typeof rawBody !== 'string') return '';
  const cleaned = rawBody.replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!cleaned) return '';
  const chars = Array.from(cleaned);
  if (chars.length <= maxLen) return cleaned;
  return chars.slice(0, maxLen).join('').trimEnd() + '…';
}

function parseSemver(raw) {
  const m = String(raw || '').trim().match(SEMVER_RE);
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

export function normalizeVersion(raw) {
  const parts = parseSemver(raw);
  return parts ? parts.join('.') : '';
}

export function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return 0;
  for (let i = 0; i < 3; i++) {
    if (pa[i] > pb[i]) return 1;
    if (pa[i] < pb[i]) return -1;
  }
  return 0;
}

export function isAllowedReleaseUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || ''));
    if (parsed.protocol !== 'https:') return false;
    if (parsed.hostname.toLowerCase() !== 'github.com') return false;
    return parsed.pathname === '/Zer0liang/agy-recent-chats/releases'
      || parsed.pathname.startsWith('/Zer0liang/agy-recent-chats/releases/');
  } catch {
    return false;
  }
}

function writeJsonAtomic(filePath, data) {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8');
  renameSync(tmp, filePath);
}

export function createUpdateChecker({
  dataDir,
  currentVersion = '1.0.0',
  getEnabled = () => true,
  fetchImpl = fetch,
  now = () => Date.now(),
  onUpdateState
} = {}) {
  const stateFile = dataDir ? join(dataDir, 'update-check.json') : '';
  let timer = null;
  let running = false;
  let checking = null;
  let lastFailed = false;

  let persisted = {
    lastCheckedAt: 0,
    latestVersion: '',
    releaseUrl: RELEASES_PAGE_URL,
    releaseNotes: '',
    dismissedVersion: ''
  };

  if (stateFile && existsSync(stateFile)) {
    try {
      const raw = JSON.parse(readFileSync(stateFile, 'utf8'));
      if (raw && typeof raw === 'object') {
        persisted = {
          lastCheckedAt: Number(raw.lastCheckedAt) || 0,
          latestVersion: normalizeVersion(raw.latestVersion),
          releaseUrl: isAllowedReleaseUrl(raw.releaseUrl) ? String(raw.releaseUrl) : RELEASES_PAGE_URL,
          releaseNotes: summarizeReleaseNotes(raw.releaseNotes),
          dismissedVersion: normalizeVersion(raw.dismissedVersion)
        };
      }
    } catch {}
  }

  const save = () => {
    if (!stateFile) return;
    try { writeJsonAtomic(stateFile, persisted); } catch {}
  };

  const getState = () => {
    const enabled = Boolean(getEnabled());
    const hasUpdate = Boolean(persisted.latestVersion && compareSemver(persisted.latestVersion, currentVersion) > 0);
    return {
      currentVersion: normalizeVersion(currentVersion) || String(currentVersion || ''),
      latestVersion: persisted.latestVersion,
      releaseUrl: isAllowedReleaseUrl(persisted.releaseUrl) ? persisted.releaseUrl : RELEASES_PAGE_URL,
      releaseNotes: persisted.releaseNotes,
      hasUpdate,
      dismissedVersion: persisted.dismissedVersion,
      showBanner: Boolean(enabled && hasUpdate && persisted.latestVersion !== persisted.dismissedVersion),
      lastCheckedAt: persisted.lastCheckedAt,
      failed: lastFailed
    };
  };

  const emit = () => {
    const st = getState();
    try { onUpdateState?.(st); } catch {}
    return st;
  };

  const check = async ({ force = false } = {}) => {
    if (!force && !getEnabled()) return getState();
    const ts = now();
    if (!force && persisted.lastCheckedAt > 0 && (ts - persisted.lastCheckedAt) < CHECK_INTERVAL_MS) {
      return getState();
    }
    if (checking) return checking;

    checking = (async () => {
      try {
        const res = await fetchImpl(RELEASE_API_URL, {
          method: 'GET',
          headers: {
            Accept: 'application/vnd.github+json',
            'User-Agent': `agy-recent-chats/${currentVersion}`
          },
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
        });
        if (!res?.ok) {
          lastFailed = true;
          persisted.lastCheckedAt = now();
          save();
          return emit();
        }
        const data = await res.json();
        const latest = normalizeVersion(data?.tag_name);
        if (!latest) {
          lastFailed = true;
          persisted.lastCheckedAt = now();
          save();
          return emit();
        }
        lastFailed = false;
        persisted = {
          ...persisted,
          lastCheckedAt: now(),
          latestVersion: latest,
          releaseUrl: isAllowedReleaseUrl(data?.html_url) ? String(data.html_url) : RELEASES_PAGE_URL,
          releaseNotes: summarizeReleaseNotes(data?.body)
        };
        save();
        return emit();
      } catch {
        lastFailed = true;
        persisted.lastCheckedAt = now();
        save();
        return emit();
      } finally {
        checking = null;
      }
    })();

    return checking;
  };

  const dismiss = version => {
    const norm = normalizeVersion(version) || persisted.latestVersion;
    if (norm) {
      persisted.dismissedVersion = norm;
      save();
    }
    return emit();
  };

  const nextCheckDelayMs = () => {
    if (!getEnabled() || persisted.lastCheckedAt <= 0) return CHECK_INTERVAL_MS;
    const remaining = CHECK_INTERVAL_MS - (now() - persisted.lastCheckedAt);
    return remaining > 0 ? Math.min(remaining, CHECK_INTERVAL_MS) : CHECK_INTERVAL_MS;
  };

  const scheduleNext = delayMs => {
    if (!running) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      void check().finally(() => {
        scheduleNext(nextCheckDelayMs());
      });
    }, delayMs);
    timer.unref?.();
  };

  const start = () => {
    if (running) return;
    running = true;
    scheduleNext(STARTUP_DELAY_MS);
  };

  const stop = () => {
    running = false;
    if (timer) { clearTimeout(timer); timer = null; }
  };

  return { getState, check, dismiss, start, stop };
}
