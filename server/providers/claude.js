'use strict';
// Claude Code: ~/.claude/projects/<project>/<sessionId>.jsonl

const fsp = require('fs/promises');
const path = require('path');
const os = require('os');
const { MAX_TEXT, headTail, tailLines, cached, clip, toolSummary, statSafe, listDir } = require('../util');

const ROOT = process.env.MATRIX_CLAUDE_DIR || path.join(os.homedir(), '.claude', 'projects');
const META_PER_PROJECT = 30; // only the most recent this many sessions per project have their contents parsed
// Subagent records are in <project>/<sessionId>/subagents/agent-<id>.jsonl
const SUB_PARENTS = 8; // only the most recent this many sessions per project are checked for subagents
const SUB_PARENT_MS = 24 * 60 * 60 * 1000;
const SUB_WINDOW_MS = 30 * 60 * 1000; // a subagent that has been stopped for longer than this is no longer shown
const isSubFile = (file) => /[\\/]subagents[\\/]/.test(file);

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

// sub: this is a subagent record, where every line is marked as sidechain
// Does this assistant message leave the agent waiting on the user?
// 'question': it asked something (AskUserQuestion, or its last words end in a question mark).
// 'error': the turn ended in an API error. null: nothing is waiting.
function attentionOf(e, blocks) {
  if (e.isApiErrorMessage) return 'error';
  const tools = blocks.filter((b) => b.type === 'tool_use');
  if (tools.some((b) => b.name === 'AskUserQuestion')) return 'question';
  if (tools.length) return null;
  const said = blocks.map((b) => (b.type === 'text' && typeof b.text === 'string' ? b.text : '')).join('\n');
  if (/```matrix-question/.test(said)) return 'question'; // choices offered to someone using Matrix
  const text = blocks
    .filter((b) => b.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text)
    .join('\n')
    .replace(/[\s*_`"'」』）)\]]+$/, '');
  return /[?？]$/.test(text) ? 'question' : null;
}

async function readMeta(file, stat, sub = false) {
  const { head, tail } = await headTail(file, stat.size);
  const meta = { cwd: null, firstPrompt: null, title: null, agentName: null, lastPrompt: null, model: null, entrypoint: null, activity: null, attention: null };
  for (const e of head) {
    if (!meta.cwd && typeof e.cwd === 'string') meta.cwd = e.cwd;
    if (!meta.entrypoint && typeof e.entrypoint === 'string') meta.entrypoint = e.entrypoint;
    if (!meta.firstPrompt && e.type === 'user' && !e.isMeta && (sub || !e.isSidechain) && !e.isCompactSummary) {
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
    else if (e.type === 'assistant' && e.message && (sub || !e.isSidechain)) {
      if (typeof e.message.model === 'string' && !e.message.model.startsWith('<')) meta.model = e.message.model;
      const blocks = Array.isArray(e.message.content) ? e.message.content : [];
      const tool = blocks.filter((b) => b.type === 'tool_use').pop();
      if (tool) meta.activity = { kind: 'tool', name: tool.name, detail: toolSummary(tool.input) };
      else if (blocks.some((b) => b.type === 'text')) meta.activity = { kind: 'text' };
      if (!sub) meta.attention = attentionOf(e, blocks);
    } else if (e.type === 'user' && !e.isMeta && (sub || !e.isSidechain)) {
      meta.attention = null; // the user answered, or a tool result came back
      if (userText(e)) meta.activity = { kind: 'user' };
    }
  }
  return meta;
}

async function scanSubagents(dir, parent, now) {
  const subDir = path.join(dir, parent.id, 'subagents');
  const out = [];
  for (const d of await listDir(subDir)) {
    if (!d.isFile() || !/^agent-.+\.jsonl$/.test(d.name)) continue;
    const file = path.join(subDir, d.name);
    const stat = await statSafe(file);
    if (!stat || !stat.size || now - stat.mtimeMs > SUB_WINDOW_MS) continue;
    let info = {};
    try {
      info = JSON.parse(await fsp.readFile(file.slice(0, -6) + '.meta.json', 'utf8')) || {};
    } catch {}
    let meta = {};
    try {
      meta = await cached(file, stat, () => readMeta(file, stat, true));
    } catch {}
    out.push({
      provider: 'claude',
      id: parent.id + '.' + d.name.slice(6, -6),
      parent: parent.id,
      group: parent.group,
      title: (typeof info.description === 'string' && info.description) || meta.firstPrompt || null,
      agentName: typeof info.agentType === 'string' ? info.agentType : null,
      model: meta.model || (typeof info.model === 'string' ? info.model : null),
      entrypoint: null,
      activity: meta.activity || null,
      lastActive: stat.mtimeMs,
      firstSeen: stat.birthtimeMs || stat.mtimeMs,
      bytes: stat.size,
      ref: file,
    });
  }
  return out;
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
      attention: meta.attention || null,
      lastActive: f.stat.mtimeMs,
      firstSeen: f.stat.birthtimeMs || f.stat.mtimeMs,
      bytes: f.stat.size,
      ref: f.file,
    });
  }
  const now = Date.now();
  const parents = sessions.slice(0, SUB_PARENTS).filter((s) => now - s.lastActive < SUB_PARENT_MS);
  for (const subs of await Promise.all(parents.map((s) => scanSubagents(dir, s, now)))) sessions.push(...subs);
  for (const s of sessions) s.cwd = cwd; // sessions in the same folder belong to the same project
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
  const sub = isSubFile(file);
  const messages = [];
  for (const e of entries) {
    if ((e.isSidechain && !sub) || e.isMeta || e.isCompactSummary) continue;
    if (e.type === 'user') {
      const text = userText(e);
      // Background-task notices are written by the harness, not typed by anyone: leave them out of the conversation
      const c = e.message && e.message.content;
      const images = Array.isArray(c) ? c.filter((b) => b.type === 'image').length : 0; // pictures the user attached
      if ((text || images) && !/^<task-notification>/.test(text)) messages.push({ role: 'user', time: e.timestamp || null, text: clip(text, MAX_TEXT), tools: [], images });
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
