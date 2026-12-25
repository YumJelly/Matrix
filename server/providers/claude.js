'use strict';
// Claude Code：~/.claude/projects/<專案>/<sessionId>.jsonl

const path = require('path');
const os = require('os');
const { MAX_TEXT, headTail, tailLines, cached, clip, toolSummary, statSafe, listDir } = require('../util');

const ROOT = process.env.MATRIX_CLAUDE_DIR || path.join(os.homedir(), '.claude', 'projects');
const META_PER_PROJECT = 30; // 每個專案只解析最近這麼多個 session 的內容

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

async function readMeta(file, stat) {
  const { head, tail } = await headTail(file, stat.size);
  const meta = { cwd: null, firstPrompt: null, title: null, agentName: null, lastPrompt: null, model: null, entrypoint: null, activity: null };
  for (const e of head) {
    if (!meta.cwd && typeof e.cwd === 'string') meta.cwd = e.cwd;
    if (!meta.entrypoint && typeof e.entrypoint === 'string') meta.entrypoint = e.entrypoint;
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
  return meta;
}

async function scanDir(dirName) {
  const dir = path.join(ROOT, dirName);
  const files = [];
  for (const d of await listDir(dir)) {
    if (!d.isFile() || !d.name.endsWith('.jsonl')) continue;
    const file = path.join(dir, d.name);
    const stat = await statSafe(file);
    if (stat && stat.size > 0) files.push({ id: d.name.slice(0, -6), file, stat });
  }
  files.sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs);

  const sessions = [];
  let cwd = null;
  for (let k = 0; k < files.length; k++) {
    const f = files[k];
    let meta = {};
    if (k < META_PER_PROJECT) {
      try {
        meta = await cached(f.file, f.stat, () => readMeta(f.file, f.stat));
      } catch {
        meta = {};
      }
    }
    if (!cwd && meta.cwd) cwd = meta.cwd;
    sessions.push({
      provider: 'claude',
      id: f.id,
      group: 'claude:' + dirName,
      title: meta.title || meta.firstPrompt || meta.lastPrompt || null,
      agentName: meta.agentName || null,
      model: meta.model || null,
      entrypoint: meta.entrypoint || null,
      activity: meta.activity || null,
      lastActive: f.stat.mtimeMs,
      firstSeen: f.stat.birthtimeMs || f.stat.mtimeMs,
      bytes: f.stat.size,
      ref: f.file,
    });
  }
  for (const s of sessions) s.cwd = cwd; // 同一個資料夾的 session 屬於同一個專案
  return sessions;
}

async function scan() {
  const dirs = (await listDir(ROOT)).filter((d) => d.isDirectory());
  return (await Promise.all(dirs.map((d) => scanDir(d.name)))).flat();
}

async function read(file) {
  const stat = await statSafe(file);
  if (!stat) return null;
  const { entries, truncated } = await tailLines(file, stat.size);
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
      const tools = blocks.filter((b) => b.type === 'tool_use').map((b) => ({ name: String(b.name), summary: toolSummary(b.input) }));
      if (text || tools.length) messages.push({ role: 'assistant', time: e.timestamp || null, text: clip(text, MAX_TEXT), tools });
    }
  }
  return { lastActive: stat.mtimeMs, truncated, messages };
}

module.exports = { id: 'claude', label: 'Claude Code', root: ROOT, scan, read };
