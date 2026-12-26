'use strict';
// OpenAI Codex CLI: ~/.codex/sessions/<year>/<month>/<day>/rollout-<time>-<uuid>.jsonl
// Each line is { timestamp, type, payload }. The format has no official spec and differs between versions,
// so every field is handled conservatively here: anything unreadable is skipped rather than failing the whole scan.

const path = require('path');
const os = require('os');
const { MAX_TEXT, headTail, tailLines, cached, clip, toolSummary, statSafe, listDir } = require('../util');

const ROOT = path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'sessions');
const MAX_FILES = 600;

async function walk(dir, depth, out) {
  for (const d of await listDir(dir)) {
    const full = path.join(dir, d.name);
    if (d.isDirectory()) {
      if (depth < 4) await walk(full, depth + 1, out);
    } else if (/^rollout-.*\.jsonl$/.test(d.name)) out.push(full);
  }
}

function textOf(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((b) => b && typeof b.text === 'string')
    .map((b) => b.text)
    .join('\n');
}

// Codex injects environment info and instructions as user messages; these are not things the user said
function isInjected(text) {
  return /^\s*<(environment_context|user_instructions|system|permissions|turn_aborted)/.test(text);
}

// Convert one record line into { role, text, tool }; returns null if it is not conversation
function toMessage(e) {
  const p = e && e.payload;
  if (!p || typeof p !== 'object') return null;
  if (e.type === 'response_item') {
    if (p.type === 'message' && (p.role === 'user' || p.role === 'assistant')) {
      const text = textOf(p.content).trim();
      if (!text || (p.role === 'user' && isInjected(text))) return null;
      return { role: p.role, text };
    }
    if (p.type === 'function_call' || p.type === 'custom_tool_call') {
      return { role: 'assistant', tool: { name: String(p.name || 'tool'), summary: toolSummary(p.arguments || p.input) } };
    }
    if (p.type === 'local_shell_call') {
      const cmd = p.action && p.action.command;
      return { role: 'assistant', tool: { name: 'shell', summary: clip(Array.isArray(cmd) ? cmd.join(' ') : String(cmd || ''), 160) } };
    }
  } else if (e.type === 'event_msg') {
    if (p.type === 'user_message' && typeof p.message === 'string' && !isInjected(p.message)) return { role: 'user', text: p.message.trim() };
    if (p.type === 'agent_message' && typeof p.message === 'string') return { role: 'assistant', text: p.message.trim() };
  }
  return null;
}

async function readMeta(file, stat) {
  const { head, tail } = await headTail(file, stat.size);
  const meta = { id: null, cwd: null, title: null, model: null, entrypoint: null, activity: null };
  for (const e of head) {
    const p = e && e.payload;
    if (!p) continue;
    if (e.type === 'session_meta') {
      if (typeof p.id === 'string') meta.id = p.id;
      if (typeof p.cwd === 'string') meta.cwd = p.cwd;
      if (typeof p.originator === 'string') meta.entrypoint = p.originator;
    } else if (e.type === 'turn_context' && !meta.cwd && typeof p.cwd === 'string') meta.cwd = p.cwd;
    if (!meta.title) {
      const m = toMessage(e);
      if (m && m.role === 'user' && m.text) meta.title = clip(m.text, 200);
    }
  }
  for (const e of tail) {
    const p = e && e.payload;
    if (!p) continue;
    if (e.type === 'turn_context' && typeof p.model === 'string') meta.model = p.model;
    const m = toMessage(e);
    if (!m) continue;
    if (m.tool) meta.activity = { kind: 'tool', name: m.tool.name, detail: m.tool.summary };
    else meta.activity = { kind: m.role === 'user' ? 'user' : 'text' };
  }
  return meta;
}

async function scan() {
  const files = [];
  await walk(ROOT, 0, files);
  const stats = [];
  for (const file of files) {
    const stat = await statSafe(file);
    if (stat && stat.size > 0) stats.push({ file, stat });
  }
  stats.sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs);
  const sessions = [];
  for (const { file, stat } of stats.slice(0, MAX_FILES)) {
    let meta;
    try {
      meta = await cached(file, stat, () => readMeta(file, stat));
    } catch {
      continue;
    }
    const id = meta.id || path.basename(file, '.jsonl');
    sessions.push({
      provider: 'codex',
      id,
      cwd: meta.cwd,
      group: 'codex:' + (meta.cwd || 'unknown'),
      title: meta.title,
      agentName: null,
      model: meta.model,
      entrypoint: meta.entrypoint,
      activity: meta.activity,
      lastActive: stat.mtimeMs,
      firstSeen: stat.birthtimeMs || stat.mtimeMs,
      bytes: stat.size,
      ref: file,
    });
  }
  return sessions;
}

async function read(file) {
  const stat = await statSafe(file);
  if (!stat) return null;
  const { entries, truncated } = await tailLines(file, stat.size);
  const messages = [];
  for (const e of entries) {
    const m = toMessage(e);
    if (!m) continue;
    const last = messages[messages.length - 1];
    if (m.tool) {
      if (last && last.role === 'assistant' && !last.sealed) last.tools.push(m.tool);
      else messages.push({ role: 'assistant', time: e.timestamp || null, text: '', tools: [m.tool] });
      continue;
    }
    const text = clip(m.text, MAX_TEXT);
    // Old and new versions write the same sentence once in each of two record types; skip the duplicates
    if (messages.slice(-3).some((x) => x.role === m.role && x.text === text)) continue;
    messages.push({ role: m.role, time: e.timestamp || null, text, tools: [] });
  }
  return { lastActive: stat.mtimeMs, truncated, messages };
}

module.exports = { id: 'codex', label: 'Codex CLI', root: ROOT, scan, read };
