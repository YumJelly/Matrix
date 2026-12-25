'use strict';
// 讀取 Claude Code 存在本機的 session 紀錄（~/.claude/projects/<專案>/<sessionId>.jsonl），
// 整理成「城市」需要的資料。只讀不寫，資料不離開這台電腦。

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');

const ROOT = process.env.MATRIX_CLAUDE_DIR || path.join(os.homedir(), '.claude', 'projects');
const HEAD_BYTES = 256 * 1024;
const TAIL_BYTES = 768 * 1024;
const DETAIL_TAIL_BYTES = 3 * 1024 * 1024;
const MAX_TEXT = 6000;

const WORKING_MS = 90 * 1000;
const IDLE_MS = 30 * 60 * 1000;
const RESTING_MS = 24 * 60 * 60 * 1000;

const metaCache = new Map(); // 檔案路徑 -> { mtimeMs, size, meta }

async function readChunk(file, start, length) {
  const fh = await fsp.open(file, 'r');
  try {
    const buf = Buffer.alloc(length);
    const { bytesRead } = await fh.read(buf, 0, length, start);
    return buf.subarray(0, bytesRead).toString('utf8');
  } finally {
    await fh.close();
  }
}

function parseLines(text) {
  const out = [];
  for (const line of text.split('\n')) {
    if (line.length < 2) continue;
    try {
      out.push(JSON.parse(line));
    } catch {
      // 區塊邊界切到一半的行，略過
    }
  }
  return out;
}

function stripReminders(s) {
  return s.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim();
}

function userText(entry) {
  const c = entry.message && entry.message.content;
  if (typeof c === 'string') return stripReminders(c);
  if (Array.isArray(c)) {
    return stripReminders(
      c
        .filter((b) => b.type === 'text' && typeof b.text === 'string')
        .map((b) => b.text)
        .join('\n')
    );
  }
  return '';
}

function toolSummary(input) {
  if (!input || typeof input !== 'object') return '';
  const pick =
    input.description || input.command || input.file_path || input.pattern || input.query || input.url || input.prompt;
  let s = typeof pick === 'string' ? pick : '';
  if (!s) {
    const first = Object.values(input).find((v) => typeof v === 'string');
    s = first || '';
  }
  return s.length > 160 ? s.slice(0, 160) + '…' : s;
}

function clip(s, n) {
  return s.length > n ? s.slice(0, n) + '…' : s;
}

async function readMeta(file, stat) {
  const hit = metaCache.get(file);
  if (hit && hit.mtimeMs === stat.mtimeMs && hit.size === stat.size) return hit.meta;

  let head;
  let tail;
  if (stat.size <= HEAD_BYTES + TAIL_BYTES) {
    head = parseLines(await readChunk(file, 0, stat.size));
    tail = head;
  } else {
    head = parseLines(await readChunk(file, 0, HEAD_BYTES));
    tail = parseLines(await readChunk(file, stat.size - TAIL_BYTES, TAIL_BYTES));
  }

  const meta = {
    cwd: null,
    firstPrompt: null,
    title: null,
    agentName: null,
    lastPrompt: null,
    model: null,
    entrypoint: null,
    version: null,
    activity: null,
  };

  for (const e of head) {
    if (!meta.cwd && typeof e.cwd === 'string') meta.cwd = e.cwd;
    if (!meta.entrypoint && typeof e.entrypoint === 'string') meta.entrypoint = e.entrypoint;
    if (!meta.version && typeof e.version === 'string') meta.version = e.version;
    if (!meta.firstPrompt && e.type === 'user' && !e.isMeta && !e.isSidechain && !e.isCompactSummary) {
      const t = userText(e);
      if (t) meta.firstPrompt = clip(t, 200);
    }
    if (meta.cwd && meta.firstPrompt && meta.entrypoint) break;
  }

  for (const e of tail) {
    if (!meta.cwd && typeof e.cwd === 'string') meta.cwd = e.cwd;
    if (e.type === 'custom-title' && e.customTitle) meta.title = String(e.customTitle);
    else if (e.type === 'agent-name' && e.agentName) meta.agentName = String(e.agentName);
    else if (e.type === 'last-prompt' && e.lastPrompt) meta.lastPrompt = clip(stripReminders(String(e.lastPrompt)), 200);
    else if (e.type === 'assistant' && e.message && !e.isSidechain) {
      if (typeof e.message.model === 'string' && !e.message.model.startsWith('<')) meta.model = e.message.model;
      const blocks = Array.isArray(e.message.content) ? e.message.content : [];
      const tool = blocks.filter((b) => b.type === 'tool_use').pop();
      if (tool) meta.activity = { kind: 'tool', name: tool.name, detail: toolSummary(tool.input) };
      else if (blocks.some((b) => b.type === 'text')) meta.activity = { kind: 'text' };
    } else if (e.type === 'user' && !e.isMeta && !e.isSidechain && userText(e)) {
      meta.activity = { kind: 'user' };
    }
  }

  metaCache.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, meta });
  return meta;
}

function statusOf(mtimeMs, now) {
  const age = now - mtimeMs;
  if (age < WORKING_MS) return 'working';
  if (age < IDLE_MS) return 'idle';
  if (age < RESTING_MS) return 'resting';
  return 'asleep';
}

// 依紀錄總量與 session 數量決定建築等級
function tierOf(bytes, sessions) {
  const score = bytes / (1024 * 1024) + sessions * 0.5;
  if (score < 2) return 'hut';
  if (score < 20) return 'house';
  if (score < 120) return 'office';
  return 'villa';
}

async function scanProject(dirName, now) {
  const dir = path.join(ROOT, dirName);
  let names;
  try {
    names = await fsp.readdir(dir);
  } catch {
    return null;
  }
  const sessions = [];
  for (const name of names) {
    if (!name.endsWith('.jsonl')) continue;
    const file = path.join(dir, name);
    let stat;
    try {
      stat = await fsp.stat(file);
    } catch {
      continue;
    }
    if (!stat.isFile() || stat.size === 0) continue;
    sessions.push({ id: name.slice(0, -6), file, stat });
  }
  if (!sessions.length) return null;
  sessions.sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs);

  let bytes = 0;
  let firstSeen = Infinity;
  for (const s of sessions) {
    bytes += s.stat.size;
    firstSeen = Math.min(firstSeen, s.stat.birthtimeMs || s.stat.mtimeMs);
  }

  const listed = [];
  for (const s of sessions.slice(0, 30)) {
    let meta;
    try {
      meta = await readMeta(s.file, s.stat);
    } catch {
      continue;
    }
    listed.push({
      id: s.id,
      title: meta.title || meta.firstPrompt || meta.lastPrompt || '（沒有標題）',
      agentName: meta.agentName,
      model: meta.model,
      entrypoint: meta.entrypoint,
      version: meta.version,
      activity: meta.activity,
      lastPrompt: meta.lastPrompt,
      cwd: meta.cwd,
      lastActive: s.stat.mtimeMs,
      status: statusOf(s.stat.mtimeMs, now),
    });
  }

  const cwd = (listed.find((s) => s.cwd) || {}).cwd || null;
  const name = cwd ? path.basename(cwd.replace(/[\\/]+$/, '')) || cwd : dirName;
  return {
    id: dirName,
    name,
    cwd,
    sessionCount: sessions.length,
    bytes,
    firstSeen,
    lastActive: sessions[0].stat.mtimeMs,
    tier: tierOf(bytes, sessions.length),
    sessions: listed,
  };
}

async function scanCity() {
  const now = Date.now();
  let dirs = [];
  try {
    dirs = (await fsp.readdir(ROOT, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name);
  } catch {
    return { root: ROOT, now, projects: [], agents: [], missing: true };
  }
  const projects = (await Promise.all(dirs.map((d) => scanProject(d, now)))).filter(Boolean);
  projects.sort((a, b) => a.firstSeen - b.firstSeen || a.id.localeCompare(b.id));

  const agents = [];
  for (const p of projects) {
    for (const s of p.sessions) {
      if (s.status === 'asleep') continue;
      agents.push({ ...s, projectId: p.id, projectName: p.name });
    }
  }
  agents.sort((a, b) => b.lastActive - a.lastActive);
  return { root: ROOT, now, projects, agents: agents.slice(0, 80) };
}

async function getSession(projectId, sessionId, limit = 60) {
  if (!/^[\w.-]+$/.test(projectId) || projectId.includes('..') || !/^[\w-]+$/.test(sessionId)) return null;
  const file = path.join(ROOT, projectId, sessionId + '.jsonl');
  let stat;
  try {
    stat = await fsp.stat(file);
  } catch {
    return null;
  }
  const len = Math.min(stat.size, DETAIL_TAIL_BYTES);
  const entries = parseLines(await readChunk(file, stat.size - len, len));
  const messages = [];
  for (const e of entries) {
    if (e.isSidechain || e.isMeta || e.isCompactSummary) continue;
    if (e.type === 'user') {
      const text = userText(e);
      if (text) messages.push({ role: 'user', time: e.timestamp || null, text: clip(text, MAX_TEXT), tools: [] });
    } else if (e.type === 'assistant' && e.message) {
      const blocks = Array.isArray(e.message.content) ? e.message.content : [];
      const text = blocks
        .filter((b) => b.type === 'text' && typeof b.text === 'string')
        .map((b) => b.text)
        .join('\n')
        .trim();
      const tools = blocks
        .filter((b) => b.type === 'tool_use')
        .map((b) => ({ name: String(b.name), summary: toolSummary(b.input) }));
      if (text || tools.length) {
        messages.push({ role: 'assistant', time: e.timestamp || null, text: clip(text, MAX_TEXT), tools });
      }
    }
  }
  return { projectId, sessionId, lastActive: stat.mtimeMs, truncated: stat.size > len, messages: messages.slice(-limit) };
}

module.exports = { scanCity, getSession, ROOT };
