import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createSettingsStore,
  DEFAULT_SETTINGS,
  getPluginDataDir,
  normalizeSettings,
  PLUGIN_ID
} from '../sidecars/recent_chats/lib/settings.mjs';

test('normalizeSettings applies defaults including position=bottom and guards invalid values', () => {
  assert.equal(PLUGIN_ID, 'agy-recent-chats');
  assert.equal(DEFAULT_SETTINGS.position, 'bottom');
  assert.equal(DEFAULT_SETTINGS.showHoverPreview, true);
  assert.ok(getPluginDataDir({}, '/Users/demo').endsWith('plugin_data/agy-recent-chats'));

  const clean = normalizeSettings({
    position: 'middle',
    defaultLimit: 999,
    maxExpandedLimit: 25,
    language: 'invalid-lang',
    showProjectBadge: 'yes'
  });
  assert.equal(clean.position, 'bottom');
  assert.equal(clean.defaultLimit, DEFAULT_SETTINGS.defaultLimit);
  assert.equal(clean.maxExpandedLimit, 25);
  assert.equal(clean.language, 'auto');
  assert.equal(clean.showProjectBadge, true);
});

test('createSettingsStore persists top/bottom position, recovers from backup, and rejects bad patches', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-recent-settings-'));
  try {
    const store = createSettingsStore(dir);
    assert.deepEqual(store.get(), DEFAULT_SETTINGS);

    const updated = store.set({
      position: 'top',
      defaultLimit: 20,
      includeScheduled: true,
      showHoverPreview: false,
      showProjectBadge: false,
      includePinned: false,
      showRelativeTime: false,
      language: 'ja'
    });
    assert.equal(updated.position, 'top');
    assert.equal(updated.defaultLimit, 20);
    assert.equal(updated.includeScheduled, true);
    assert.equal(updated.showHoverPreview, true);
    assert.equal(updated.showProjectBadge, true);
    assert.equal(updated.includePinned, true);
    assert.equal(updated.showRelativeTime, true);
    assert.equal(updated.language, 'ja');

    const reloaded = createSettingsStore(dir);
    assert.equal(reloaded.get().position, 'top');
    assert.equal(reloaded.get().defaultLimit, 20);
    assert.equal(reloaded.get().showHoverPreview, true);
    assert.equal(reloaded.get().showRelativeTime, true);
    assert.equal(reloaded.get().language, 'ja');

    // Corrupt primary file and ensure .bak recovery works.
    writeFileSync(store.filePath, '{corrupted json', 'utf8');
    assert.equal(reloaded.get().position, 'top');
    assert.equal(reloaded.get().defaultLimit, 20);

    assert.throws(() => store.set({ unknownKey: true }));
    assert.throws(() => store.set({ position: 'left' }));
    assert.throws(() => store.set({ defaultLimit: 7 }));

    const reset = store.reset();
    assert.deepEqual(reset, DEFAULT_SETTINGS);
    assert.equal(reset.position, 'bottom');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
