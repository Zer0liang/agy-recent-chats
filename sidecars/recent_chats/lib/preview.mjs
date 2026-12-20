import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { getAppDataDir } from './settings.mjs';

const VALID_CID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/;
const MAX_TRANSCRIPT_BYTES = 16 * 1024 * 1024;
const MAX_CACHE_ENTRIES = 80;
const MAX_TURNS_RETURNED = 20;

export function isValidConversationId(cid) {
  return typeof cid === 'string' && VALID_CID_RE.test(cid);
}

export function cleanUserPrompt(raw = '') {
  let text = String(raw || '');
  const reqMatch = text.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i);
  if (reqMatch) {
    text = reqMatch[1];
  } else {
    text = text
      .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, '')
      .replace(/<SYSTEM_MESSAGE>[\s\S]*?<\/SYSTEM_MESSAGE>/gi, '')
      .replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/gi, '');
  }
  text = text
    .replace(/\r\n?/g, '\n')
    .replace(/```[\s\S]*?```/g, ' [code] ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > 260 ? text.slice(0, 259).trimEnd() + '…' : text;
}

export function cleanAssistantReply(raw = '') {
  let text = String(raw || '')
    .replace(/\r\n?/g, '\n')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]+\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\n{2,}/g, '\n')
    .trim();
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
  const compact = lines.join('\n');
  return compact.length > 360 ? compact.slice(0, 359).trimEnd() + '…' : compact;
}

export function parseTranscriptPreview(jsonlText = '') {
  const lines = String(jsonlText || '').split('\n');
  const turns = [];
  let currentTurn = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line[0] !== '{') continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (!entry || typeof entry !== 'object') continue;

    if (entry.type === 'USER_INPUT') {
      const prompt = cleanUserPrompt(entry.content || '');
      if (!prompt) continue;
      const atMs = Date.parse(entry.created_at || '') || 0;
      currentTurn = {
        index: turns.length + 1,
        prompt,
        reply: '',
        finalReply: '',
        atMs
      };
      turns.push(currentTurn);
      continue;
    }

    if (entry.type === 'PLANNER_RESPONSE' && currentTurn) {
      const replyText = cleanAssistantReply(entry.content || entry.response || entry.modified_response || '');
      if (!replyText) continue;
      const atMs = Date.parse(entry.created_at || '') || 0;
      const hasTools = Array.isArray(entry.tool_calls) && entry.tool_calls.length > 0;
      currentTurn.reply = replyText;
      if (!hasTools) currentTurn.finalReply = replyText;
      if (atMs > currentTurn.atMs) currentTurn.atMs = atMs;
    }
  }

  const totalTurns = turns.length;
  const trimmedTurns = turns.slice(-MAX_TURNS_RETURNED).map(t => ({
    index: t.index,
    total: totalTurns,
    prompt: t.prompt,
    reply: t.finalReply || t.reply || '',
    atMs: t.atMs
  }));

  return {
    available: totalTurns > 0,
    totalTurns,
    turns: trimmedTurns,
    latest: trimmedTurns[trimmedTurns.length - 1] || null
  };
}

export function createPreviewReader({ appDataDir = getAppDataDir() } = {}) {
  const cache = new Map();

  const touchCache = (key, value) => {
    if (cache.has(key)) cache.delete(key);
    cache.set(key, value);
    if (cache.size > MAX_CACHE_ENTRIES) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
  };

  return {
    read(cid) {
      if (!isValidConversationId(cid)) {
        return { ok: false, error: 'Invalid conversation id' };
      }
      const transcriptPath = join(appDataDir, 'brain', cid, '.system_generated', 'logs', 'transcript.jsonl');
      if (!existsSync(transcriptPath)) {
        return { ok: true, cid, available: false, totalTurns: 0, turns: [], latest: null };
      }
      let st;
      try {
        st = statSync(transcriptPath);
      } catch {
        return { ok: true, cid, available: false, totalTurns: 0, turns: [], latest: null };
      }
      if (!st.isFile() || st.size === 0 || st.size > MAX_TRANSCRIPT_BYTES) {
        return { ok: true, cid, available: false, totalTurns: 0, turns: [], latest: null };
      }
      const stamp = `${st.mtimeMs}:${st.size}`;
      const cached = cache.get(cid);
      if (cached && cached.stamp === stamp) {
        touchCache(cid, cached);
        return cached.result;
      }
      try {
        const raw = readFileSync(transcriptPath, 'utf8');
        const parsed = parseTranscriptPreview(raw);
        const result = { ok: true, cid, ...parsed };
        touchCache(cid, { stamp, result });
        return result;
      } catch {
        return { ok: true, cid, available: false, totalTurns: 0, turns: [], latest: null };
      }
    },
    clear() {
      cache.clear();
    }
  };
}
