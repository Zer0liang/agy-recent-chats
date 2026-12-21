import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  CHECK_INTERVAL_MS,
  compareSemver,
  createUpdateChecker,
  isAllowedReleaseUrl,
  RELEASES_PAGE_URL,
  STARTUP_DELAY_MS,
  summarizeReleaseNotes
} from '../sidecars/recent_chats/lib/updates.mjs';

test('compareSemver compares major.minor.patch accurately with optional v prefix', () => {
  assert.equal(compareSemver('v1.2.0', '1.1.0'), 1);
  assert.equal(compareSemver('1.1.0', '1.1.0'), 0);
  assert.equal(compareSemver('v1.0.9', '1.1.0'), -1);
  assert.equal(compareSemver('v2.0.0', 'v1.99.99'), 1);
  assert.equal(compareSemver('invalid', '1.0.0'), 0);
  assert.equal(compareSemver('1.1.0-beta.1', '1.1.0'), 0);
});

test('isAllowedReleaseUrl only allows official GitHub repository release URLs', () => {
  assert.equal(isAllowedReleaseUrl('https://github.com/Zer0liang/agy-recent-chats/releases/tag/v1.2.0'), true);
  assert.equal(isAllowedReleaseUrl(RELEASES_PAGE_URL), true);
  assert.equal(isAllowedReleaseUrl('https://evil.example.com/releases/tag/v9.9.9'), false);
  assert.equal(isAllowedReleaseUrl('javascript:alert(1)'), false);
  assert.equal(isAllowedReleaseUrl('http://github.com/Zer0liang/agy-recent-chats/releases/tag/v1.2.0'), false);
});

test('summarizeReleaseNotes normalizes whitespace, ignores non-strings, and truncates safely', () => {
  assert.equal(summarizeReleaseNotes(null), '');
  assert.equal(summarizeReleaseNotes('   \r\n  '), '');
  assert.equal(summarizeReleaseNotes('line1\r\n\r\n\r\n\r\nline2'), 'line1\n\nline2');
  const long = '🚀'.repeat(15) + 'a'.repeat(600);
  const out = summarizeReleaseNotes(long, 20);
  assert.equal(Array.from(out).length, 21);
  assert.ok(out.endsWith('…'));
});

test('createUpdateChecker respects cooldown, toggle, dismiss, bad URLs, and network errors', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-rc-upd-'));
  let now = Date.UTC(2026, 11, 21, 12, 0, 0);
  let enabled = true;
  let fetchCalls = 0;
  let nextResp = async () => ({
    ok: true,
    json: async () => ({
      tag_name: 'v1.2.0',
      html_url: 'https://github.com/Zer0liang/agy-recent-chats/releases/tag/v1.2.0',
      body: '## 中文\r\n\r\n\r\n- 新增内嵌更新摘要\n- 修复小问题'
    })
  });
  const notifications = [];

  try {
    const checker = createUpdateChecker({
      dataDir: dir,
      currentVersion: '1.1.0',
      getEnabled: () => enabled,
      now: () => now,
      fetchImpl: (...args) => {
        fetchCalls++;
        return nextResp(...args);
      },
      onUpdateState: st => notifications.push(st)
    });

    // Disabled skips automatic check
    enabled = false;
    const sOff = await checker.check();
    assert.equal(fetchCalls, 0);
    assert.equal(sOff.showBanner, false);

    // Enabled fetches release and detects newer version
    enabled = true;
    const s1 = await checker.check();
    assert.equal(fetchCalls, 1);
    assert.equal(s1.hasUpdate, true);
    assert.equal(s1.showBanner, true);
    assert.equal(s1.latestVersion, '1.2.0');
    assert.equal(s1.releaseUrl, 'https://github.com/Zer0liang/agy-recent-chats/releases/tag/v1.2.0');
    assert.equal(s1.releaseNotes, '## 中文\n\n- 新增内嵌更新摘要\n- 修复小问题');
    assert.ok(notifications.length >= 1);

    // Cooldown prevents repeat request within CHECK_INTERVAL_MS
    now += 60 * 1000;
    await checker.check();
    assert.equal(fetchCalls, 1);

    // Dismiss hides banner while preserving hasUpdate for settings page
    const sDis = checker.dismiss('1.2.0');
    assert.equal(sDis.hasUpdate, true);
    assert.equal(sDis.showBanner, false);

    // Reloading from disk preserves dismissed version and cooldown
    const checker2 = createUpdateChecker({
      dataDir: dir,
      currentVersion: '1.1.0',
      getEnabled: () => true,
      now: () => now,
      fetchImpl: (...args) => {
        fetchCalls++;
        return nextResp(...args);
      }
    });
    assert.equal(checker2.getState().dismissedVersion, '1.2.0');
    assert.equal(checker2.getState().releaseNotes, '## 中文\n\n- 新增内嵌更新摘要\n- 修复小问题');
    assert.equal(checker2.getState().showBanner, false);
    await checker2.check();
    assert.equal(fetchCalls, 1);

    // Untrusted html_url falls back to RELEASES_PAGE_URL; force bypasses cooldown
    now += CHECK_INTERVAL_MS + 1;
    nextResp = async () => ({
      ok: true,
      json: async () => ({
        tag_name: 'v1.3.0',
        html_url: 'https://evil.example.com/fake'
      })
    });
    const s2 = await checker2.check({ force: true });
    assert.equal(fetchCalls, 2);
    assert.equal(s2.latestVersion, '1.3.0');
    assert.equal(s2.showBanner, true);
    assert.equal(s2.releaseUrl, RELEASES_PAGE_URL);
    assert.equal(s2.releaseNotes, '');

    // Network failure fails silently without throwing or losing last known state
    nextResp = async () => { throw new Error('network down'); };
    const sErr = await checker2.check({ force: true });
    assert.equal(sErr.latestVersion, '1.3.0');
    assert.equal(sErr.failed, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('start schedules next check for remaining cooldown instead of full 12h after startup skip', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-rc-upd-sched-'));
  let now = Date.UTC(2026, 11, 21, 12, 0, 0);
  const elevenHoursAgo = now - (11 * 60 * 60 * 1000);
  writeFileSync(join(dir, 'update-check.json'), JSON.stringify({
    lastCheckedAt: elevenHoursAgo,
    latestVersion: '1.2.0',
    releaseUrl: RELEASES_PAGE_URL,
    releaseNotes: '',
    dismissedVersion: ''
  }));

  let fetchCalls = 0;
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const checker = createUpdateChecker({
    dataDir: dir,
    currentVersion: '1.2.0',
    getEnabled: () => true,
    now: () => now,
    fetchImpl: async () => {
      fetchCalls++;
      return {
        ok: true,
        json: async () => ({
          tag_name: 'v1.2.1',
          html_url: 'https://github.com/Zer0liang/agy-recent-chats/releases/tag/v1.2.1',
          body: 'fix'
        })
      };
    }
  });

  try {
    checker.start();
    // Startup check at +30s hits cooldown and must skip network call
    now += STARTUP_DELAY_MS;
    t.mock.timers.tick(STARTUP_DELAY_MS);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(fetchCalls, 0);

    // Remaining cooldown is 1h - 30s; ticking that exact remaining window triggers the check
    const remaining = CHECK_INTERVAL_MS - (now - elevenHoursAgo);
    now += remaining;
    t.mock.timers.tick(remaining);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(fetchCalls, 1);
  } finally {
    checker.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
