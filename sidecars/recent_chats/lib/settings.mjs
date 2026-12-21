import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { SUPPORTED_LANGUAGES } from './locales.mjs';

export const PLUGIN_ID = 'agy-recent-chats';
export const POSITION_OPTIONS = Object.freeze(['bottom', 'top']);
export const DEFAULT_LIMIT_OPTIONS = Object.freeze([5, 10, 15, 20, 30]);
export const MAX_EXPANDED_OPTIONS = Object.freeze([25, 50, 100]);
export const LANGUAGE_OPTIONS = Object.freeze(['auto', ...SUPPORTED_LANGUAGES]);

export const LOCKED_SETTINGS = Object.freeze({
  showProjectBadge: true,
  showHoverPreview: true,
  includePinned: true,
  showRelativeTime: true
});

export const DEFAULT_SETTINGS = Object.freeze({
  enabled: true,
  position: 'bottom',
  defaultLimit: 10,
  maxExpandedLimit: 50,
  ...LOCKED_SETTINGS,
  includeScheduled: false,
  defaultCollapsed: false,
  autoRelaunch: true,
  checkUpdates: true,
  language: 'auto'
});

export function getAppDataDir(env = process.env, home = homedir()) {
  if (env?.ANTIGRAVITY_APP_DATA_DIR) return env.ANTIGRAVITY_APP_DATA_DIR;
  return join(home, '.gemini', 'antigravity');
}

export function getPluginDataDir(env = process.env, home = homedir()) {
  return join(getAppDataDir(env, home), 'plugin_data', PLUGIN_ID);
}

export function isValidSetting(key, value) {
  if (!Object.hasOwn(DEFAULT_SETTINGS, key)) return false;
  if (key === 'position') return POSITION_OPTIONS.includes(value);
  if (key === 'defaultLimit') return DEFAULT_LIMIT_OPTIONS.includes(value);
  if (key === 'maxExpandedLimit') return MAX_EXPANDED_OPTIONS.includes(value);
  if (key === 'language') return LANGUAGE_OPTIONS.includes(value);
  return typeof value === 'boolean';
}

export function normalizeSettings(raw = {}) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const next = {};
  for (const [key, fallback] of Object.entries(DEFAULT_SETTINGS)) {
    next[key] = Object.hasOwn(LOCKED_SETTINGS, key)
      ? LOCKED_SETTINGS[key]
      : (isValidSetting(key, src[key]) ? src[key] : fallback);
  }
  if (next.maxExpandedLimit < next.defaultLimit) {
    next.maxExpandedLimit = Math.max(next.defaultLimit, DEFAULT_SETTINGS.maxExpandedLimit);
  }
  return next;
}

function atomicWriteJson(filePath, data) {
  const dir = dirname(filePath);
  mkdirSync(dir, { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8');
  renameSync(tmp, filePath);
}

export function createSettingsStore(dataDir = getPluginDataDir()) {
  const filePath = join(dataDir, 'settings.json');
  const backupPath = `${filePath}.bak`;
  let current = { ...DEFAULT_SETTINGS };

  const readJson = target => {
    if (!existsSync(target)) return null;
    try {
      const parsed = JSON.parse(readFileSync(target, 'utf8').replace(/^\uFEFF/, ''));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch {}
    return null;
  };

  const load = () => {
    const primary = readJson(filePath);
    if (primary) {
      current = normalizeSettings(primary);
    } else {
      const backup = readJson(backupPath);
      current = normalizeSettings(backup || {});
    }
    return { ...current };
  };

  load();

  return {
    filePath,
    peek() {
      return { ...current };
    },
    get() {
      return load();
    },
    set(patch) {
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
        throw new Error('Invalid settings payload');
      }
      for (const [key, value] of Object.entries(patch)) {
        if (!isValidSetting(key, value)) {
          throw new Error(`Invalid setting value for "${key}"`);
        }
      }
      const existing = load();
      const next = normalizeSettings({ ...existing, ...patch });
      atomicWriteJson(filePath, next);
      try { atomicWriteJson(backupPath, next); } catch {}
      current = next;
      return { ...current };
    },
    reset() {
      return this.set({ ...DEFAULT_SETTINGS });
    }
  };
}
