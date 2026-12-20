import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  cleanAssistantReply,
  cleanUserPrompt,
  createPreviewReader,
  isValidConversationId,
  parseTranscriptPreview
} from '../sidecars/recent_chats/lib/preview.mjs';

test('isValidConversationId allows safe ids and rejects path traversal', () => {
  assert.equal(isValidConversationId('11111111-2222-4333-8444-555555555555'), true);
  assert.equal(isValidConversationId('abc_123'), true);
  assert.equal(isValidConversationId('../etc/passwd'), false);
  assert.equal(isValidConversationId('foo/bar'), false);
  assert.equal(isValidConversationId(''), false);
});

test('cleanUserPrompt extracts USER_REQUEST and strips metadata/code blocks', () => {
  const raw = `<ADDITIONAL_METADATA>secret</ADDITIONAL_METADATA>
<USER_REQUEST>
请执行每日 11:00 的 [Build Pipeline](https://example.com) \`巡检任务\`
\`\`\`js
console.log('ignored');
\`\`\`
</USER_REQUEST>`;
  assert.equal(cleanUserPrompt(raw), '请执行每日 11:00 的 Build Pipeline 巡检任务 [code]');

  const fallback = '<SYSTEM_MESSAGE>sys</SYSTEM_MESSAGE>直接发问内容';
  assert.equal(cleanUserPrompt(fallback), '直接发问内容');
});

test('cleanAssistantReply strips markdown syntax while keeping readable lines', () => {
  const raw = `## 巡检结果
> **报告路径**：\`report.html\`
- 共检查 [6 个任务](file:///tmp/a.html)
\`\`\`bash
echo 1
\`\`\`
完成`;
  assert.equal(cleanAssistantReply(raw), '巡检结果\n报告路径：report.html\n- 共检查 6 个任务\n完成');
});

test('parseTranscriptPreview prefers final non-tool PLANNER_RESPONSE and counts turns', () => {
  const lines = [
    JSON.stringify({
      type: 'USER_INPUT',
      content: '<USER_REQUEST>第一轮提问</USER_REQUEST>',
      created_at: '2026-12-16T03:00:00Z'
    }),
    JSON.stringify({
      type: 'PLANNER_RESPONSE',
      content: '正在调工具...',
      tool_calls: [{ name: 'run_command' }],
      created_at: '2026-12-16T03:00:05Z'
    }),
    JSON.stringify({
      type: 'PLANNER_RESPONSE',
      content: '第一轮最终回复',
      tool_calls: [],
      created_at: '2026-12-16T03:01:00Z'
    }),
    JSON.stringify({
      type: 'USER_INPUT',
      content: '<USER_REQUEST>第二轮提问</USER_REQUEST>',
      created_at: '2026-12-16T03:05:00Z'
    }),
    JSON.stringify({
      type: 'PLANNER_RESPONSE',
      content: '第二轮仅中间态回复',
      tool_calls: [{ name: 'read_file' }],
      created_at: '2026-12-16T03:06:00Z'
    })
  ].join('\n');

  const parsed = parseTranscriptPreview(lines);
  assert.equal(parsed.available, true);
  assert.equal(parsed.totalTurns, 2);
  assert.equal(parsed.turns.length, 2);
  assert.equal(parsed.turns[0].index, 1);
  assert.equal(parsed.turns[0].total, 2);
  assert.equal(parsed.turns[0].reply, '第一轮最终回复');
  assert.equal(parsed.latest.index, 2);
  assert.equal(parsed.latest.prompt, '第二轮提问');
  assert.equal(parsed.latest.reply, '第二轮仅中间态回复');
});

test('createPreviewReader reads local transcript, caches by mtime:size, and handles missing/invalid ids', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-preview-test-'));
  try {
    const cid = 'conv-1234-abcd';
    const logsDir = join(dir, 'brain', cid, '.system_generated', 'logs');
    mkdirSync(logsDir, { recursive: true });
    const file = join(logsDir, 'transcript.jsonl');
    writeFileSync(
      file,
      [
        JSON.stringify({ type: 'USER_INPUT', content: '<USER_REQUEST>你好</USER_REQUEST>', created_at: '2026-12-16T03:07:00Z' }),
        JSON.stringify({ type: 'PLANNER_RESPONSE', content: '你好！有什么可以帮你？', created_at: '2026-12-16T03:07:05Z' })
      ].join('\n'),
      'utf8'
    );

    const reader = createPreviewReader({ appDataDir: dir });
    const first = reader.read(cid);
    assert.equal(first.ok, true);
    assert.equal(first.available, true);
    assert.equal(first.totalTurns, 1);
    assert.equal(first.latest.prompt, '你好');
    assert.equal(first.latest.reply, '你好！有什么可以帮你？');

    // Cache hit returns identical object reference.
    const second = reader.read(cid);
    assert.equal(second, first);

    // Updating file invalidates cache.
    writeFileSync(
      file,
      [
        JSON.stringify({ type: 'USER_INPUT', content: '<USER_REQUEST>你好</USER_REQUEST>', created_at: '2026-12-16T03:07:00Z' }),
        JSON.stringify({ type: 'PLANNER_RESPONSE', content: '更新后的回复内容', created_at: '2026-12-16T03:08:00Z' })
      ].join('\n'),
      'utf8'
    );
    const third = reader.read(cid);
    assert.notEqual(third, first);
    assert.equal(third.latest.reply, '更新后的回复内容');

    // Missing transcript returns available=false cleanly.
    const missing = reader.read('non-existent-id');
    assert.equal(missing.ok, true);
    assert.equal(missing.available, false);

    // Invalid cid is rejected.
    const bad = reader.read('../evil');
    assert.equal(bad.ok, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
