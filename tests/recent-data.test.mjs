import test from 'node:test';
import assert from 'node:assert/strict';
import {
  collectRecentConversations,
  isAutoCommitTrajectory,
  isScheduledSummary
} from '../sidecars/recent_chats/lib/recent-data.mjs';

function makeSummary(id, overrides = {}) {
  return {
    summary: `Title ${id}`,
    trajectoryType: 4,
    status: 1,
    lastModifiedTime: { seconds: String(overrides.modSec ?? 1700000000), nanos: 0 },
    annotations: {
      title: overrides.title ?? `Title ${id}`,
      archived: overrides.archived ?? false,
      pinned: overrides.pinned ?? false,
      markedAsUnread: overrides.markedAsUnread ?? false,
      ...(overrides.lastViewedSec ? { lastUserViewTime: { seconds: String(overrides.lastViewedSec), nanos: 0 } } : {}),
      ...(overrides.sideQuestionCascadeIds ? { sideQuestionCascadeIds: overrides.sideQuestionCascadeIds } : {})
    },
    trajectoryMetadata: {
      projectId: overrides.projectId ?? 'proj-a',
      parentConversationId: overrides.parentId ?? '',
      rootConversationId: overrides.rootId ?? id,
      nestingDepth: overrides.nestingDepth ?? 0,
      ...(overrides.subagentSpec ? { subagentSpec: overrides.subagentSpec } : {}),
      ...(overrides.workspaceUri ? { workspaces: [{ workspaceFolderAbsoluteUri: overrides.workspaceUri }] } : {}),
      ...(overrides.sourceMetadata ? { sourceMetadata: overrides.sourceMetadata } : {})
    },
    ...(overrides.waitingSteps ? { waitingSteps: overrides.waitingSteps } : {}),
    ...(overrides.extra || {})
  };
}

test('collectRecentConversations sorts descending, resolves project names, and omits outside-of-project badge', () => {
  const summaries = {
    c1: makeSummary('c1', { modSec: 1700001000, projectId: 'p1', workspaceUri: 'file:///Users/me/wrong-name' }),
    c2: makeSummary('c2', { modSec: 1700003000, projectId: 'p2' }),
    c3: makeSummary('c3', { modSec: 1700002000, projectId: 'outside-of-project' }),
    c4: makeSummary('c4', { modSec: 1700000500, projectId: 'p3', workspaceUri: 'file:///Users/me/repo-fallback' })
  };

  const res = collectRecentConversations({
    summaries,
    sidebarProjects: [
      { id: 'p1', name: 'demo-api' },
      { id: 'outside-of-project', name: 'Outside of Project' }
    ],
    pmsProjects: [{ project: { id: 'p2', name: 'web-app' } }]
  });

  assert.deepEqual(res.items.map(i => i.id), ['c2', 'c3', 'c1', 'c4']);
  assert.equal(res.items[0].projectName, 'web-app');
  assert.equal(res.items[1].projectName, '');
  assert.equal(res.items[2].projectName, 'demo-api');
  assert.equal(res.items[3].projectName, 'repo-fallback');
});

test('excludes archived, auto-commit, hidden, and standalone subagent/side-question entries', () => {
  const summaries = {
    main: makeSummary('main', { modSec: 1700001000, sideQuestionCascadeIds: ['sq1'] }),
    archived: makeSummary('archived', { modSec: 1700009000, archived: true }),
    autocommit: makeSummary('autocommit', { modSec: 1700009500, extra: { trajectoryType: 23 } }),
    hidden: makeSummary('hidden', {
      modSec: 1700009600,
      sourceMetadata: { hideFromConversationList: true }
    }),
    sub1: makeSummary('sub1', {
      modSec: 1700008000,
      parentId: 'main',
      rootId: 'main',
      nestingDepth: 1,
      subagentSpec: { role: 'Researcher' }
    }),
    sq1: makeSummary('sq1', {
      modSec: 1700007000,
      rootId: 'main'
    })
  };

  assert.equal(isAutoCommitTrajectory(summaries.autocommit), true);
  const res = collectRecentConversations({ summaries });
  assert.deepEqual(res.items.map(i => i.id), ['main']);
});

test('rolls up subagent newer timestamp and running state to root conversation', () => {
  const summaries = {
    olderMain: makeSummary('olderMain', { modSec: 1700001000, lastViewedSec: 1700002000 }),
    newerMain: makeSummary('newerMain', { modSec: 1700003000, lastViewedSec: 1700003000 }),
    subOfOlder: makeSummary('subOfOlder', {
      modSec: 1700005000,
      parentId: 'olderMain',
      rootId: 'olderMain',
      nestingDepth: 1,
      subagentSpec: { role: 'Worker' }
    })
  };

  const res = collectRecentConversations({ summaries });
  assert.deepEqual(res.items.map(i => i.id), ['olderMain', 'newerMain']);
  assert.equal(res.items[0].updatedAtMs, 1700005000 * 1000);
  assert.equal(res.items[0].unread, true);

  // Active subagent propagates running flag to root.
  summaries.subOfOlder.status = 2;
  const resRunning = collectRecentConversations({ summaries });
  assert.equal(resRunning.items[0].running, true);
  assert.equal(resRunning.items[0].unread, false);
});

test('detects scheduled tasks and respects includeScheduled and includePinned settings', () => {
  const scheduleMeta = {
    payload: {
      case: 'sidecar',
      value: {
        sidecarId: 'daily-report-job',
        config: { mode: { case: 'builtin', value: 'schedule' } }
      }
    }
  };
  const summaries = {
    sched: makeSummary('sched', { modSec: 1700004000, sourceMetadata: scheduleMeta }),
    pinned: makeSummary('pinned', { modSec: 1700003000, pinned: true }),
    normal: makeSummary('normal', { modSec: 1700002000 })
  };

  assert.equal(isScheduledSummary(summaries.sched), true);
  assert.equal(isScheduledSummary(summaries.normal), false);

  // Default: excludes scheduled tasks, includes pinned.
  const defaultRes = collectRecentConversations({ summaries });
  assert.deepEqual(defaultRes.items.map(i => i.id), ['pinned', 'normal']);
  assert.equal(defaultRes.items[0].pinned, true);

  // Explicitly include scheduled tasks.
  const all = collectRecentConversations({ summaries, settings: { includeScheduled: true } });
  assert.deepEqual(all.items.map(i => i.id), ['sched', 'pinned', 'normal']);
  assert.equal(all.items[0].isScheduled, true);
  assert.equal(all.items[1].pinned, true);

  // Exclude pinned while including scheduled.
  const noPinned = collectRecentConversations({ summaries, settings: { includeScheduled: true, includePinned: false } });
  assert.deepEqual(noPinned.items.map(i => i.id), ['sched', 'normal']);
});

test('unread detection handles manual flag, viewed timestamps, and current focused conversation', () => {
  const summaries = {
    manual: makeSummary('manual', { modSec: 1700005000, markedAsUnread: true }),
    autoUnread: makeSummary('autoUnread', { modSec: 1700004000, lastViewedSec: 1700003000 }),
    viewedNow: makeSummary('viewedNow', { modSec: 1700003500, lastViewedSec: 1700003500 }),
    neverViewedCron: makeSummary('neverViewedCron', { modSec: 1700003200 })
  };

  const res = collectRecentConversations({
    summaries,
    currentConversationId: 'autoUnread',
    windowFocused: true
  });
  const byId = Object.fromEntries(res.items.map(i => [i.id, i]));
  assert.equal(byId.manual.unread, true);
  assert.equal(byId.autoUnread.unread, false);
  assert.equal(byId.viewedNow.unread, false);
  assert.equal(byId.neverViewedCron.unread, false);

  const resUnfocused = collectRecentConversations({
    summaries,
    currentConversationId: 'autoUnread',
    windowFocused: false
  });
  assert.equal(resUnfocused.items.find(i => i.id === 'autoUnread').unread, true);
});

test('slices to default 10 items and expands all at once up to cap of 50', () => {
  const summaries = {};
  for (let i = 1; i <= 65; i++) {
    const id = `c${String(i).padStart(2, '0')}`;
    summaries[id] = makeSummary(id, { modSec: 1700000000 + i * 10 });
  }

  const collapsed = collectRecentConversations({ summaries, settings: { defaultLimit: 10, maxExpandedLimit: 50, expanded: false } });
  assert.equal(collapsed.items.length, 10);
  assert.equal(collapsed.totalCount, 65);
  assert.equal(collapsed.cappedCount, 50);
  assert.equal(collapsed.hasMore, true);
  assert.equal(collapsed.canCollapseMore, false);

  const expanded = collectRecentConversations({ summaries, settings: { defaultLimit: 10, maxExpandedLimit: 50, expanded: true } });
  assert.equal(expanded.items.length, 50);
  assert.equal(expanded.hasMore, false);
  assert.equal(expanded.canCollapseMore, true);
});

test('respects optimistic pin and archive overrides immediately', () => {
  const summaries = {
    a: makeSummary('a', { modSec: 1700002000, pinned: false }),
    b: makeSummary('b', { modSec: 1700001000, pinned: false })
  };
  const res = collectRecentConversations({
    summaries,
    optimisticPinned: { a: true },
    optimisticArchived: { b: true }
  });
  assert.deepEqual(res.items.map(i => i.id), ['a']);
  assert.equal(res.items[0].pinned, true);
});
