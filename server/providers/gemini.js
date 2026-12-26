'use strict';
// Gemini CLI: ~/.gemini/tmp/<project id>/chats/session-*.json
// Each session is one JSON file containing a messages array.
// The project id may be a name from ~/.gemini/projects.json, or the SHA-256 of the project path.
// The latter cannot be reversed into a path, so it is matched against paths already known from other providers (see resolveCwd).

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { MAX_TEXT, cached, clip, toolSummary, statSafe, listDir } = require('../util');

const HOME = process.env.GEMINI_HOME || path.join(os.homedir(), '.gemini');
const ROOT = path.join(HOME, 'tmp');
const MAX_BYTES = 16 * 1024 * 1024;

function textOf(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((p) => (typeof p === 'string' ? p : p && typeof p.text === 'string' ? p.text : ''))
      .filter(Boolean)
      .join('\n');
  }
  if (content && typeof content.text === 'string') return content.text;
  return '';
}

async function load(file, stat) {
  if (stat.size > MAX_BYTES) return null;
  return cached(file, stat, async () => {
    try {
      const data = JSON.parse(await fs.promises.readFile(file, 'utf8'));
      const list = Array.isArray(data) ? data : Array.isArray(data.messages) ? data.messages : [];
      const messages = [];
      let model = null;
      for (const m of list) {
        if (!m || typeof m !== 'object') continue;
        const kind = m.type || m.role;
        const role = kind === 'user' ? 'user' : kind === 'gemini' || kind === 'model' || kind === 'assistant' ? 'assistant' : null;
        if (!role) continue;
        if (typeof m.model === 'string') model = m.model;
        const text = textOf(m.content !== undefined ? m.content : m.parts).trim();
        const tools = Array.isArray(m.toolCalls) ? m.toolCalls.map((t) => ({ name: String(t.name || 'tool'), summary: toolSummary(t.args) })) : [];
        if (text || tools.length) messages.push({ role, time: m.timestamp || null, text: clip(text, MAX_TEXT), tools });
      }
      return { sessionId: typeof data.sessionId === 'string' ? data.sessionId : null, model, messages };
    } catch {
      return null;
    }
  });
}

// projects.json maps project paths to ids: { "projects": { "<path>": "<id>" } }
async function slotMap() {
  const map = new Map();
  try {
    const data = JSON.parse(await fs.promises.readFile(path.join(HOME, 'projects.json'), 'utf8'));
    const projects = data && typeof data.projects === 'object' ? data.projects : data;
    for (const [cwd, slot] of Object.entries(projects || {})) if (typeof slot === 'string') map.set(slot, cwd);
  } catch {
    // It is fine if this file does not exist
  }
  return map;
}

async function scan() {
  const slots = await slotMap();
  const sessions = [];
  for (const d of await listDir(ROOT)) {
    if (!d.isDirectory()) continue;
    const chats = path.join(ROOT, d.name, 'chats');
    for (const f of await listDir(chats)) {
      if (!f.isFile() || !/^session-.*\.json$/.test(f.name)) continue;
      const file = path.join(chats, f.name);
      const stat = await statSafe(file);
      if (!stat || stat.size === 0) continue;
      const data = await load(file, stat);
      if (!data || !data.messages.length) continue;
      const firstUser = data.messages.find((m) => m.role === 'user' && m.text);
      const last = data.messages[data.messages.length - 1];
      const tool = last.tools[last.tools.length - 1];
      sessions.push({
        provider: 'gemini',
        id: data.sessionId || f.name.slice(0, -5),
        cwd: slots.get(d.name) || null,
        slot: d.name,
        group: 'gemini:' + d.name,
        title: firstUser ? clip(firstUser.text, 200) : null,
        agentName: null,
        model: data.model,
        entrypoint: null,
        activity: tool ? { kind: 'tool', name: tool.name, detail: tool.summary } : { kind: last.role === 'user' ? 'user' : 'text' },
        lastActive: stat.mtimeMs,
        firstSeen: stat.birthtimeMs || stat.mtimeMs,
        bytes: stat.size,
        ref: file,
      });
    }
  }
  return sessions;
}

// When the id is a path hash, hash the paths known from other providers and compare
function resolveCwd(sessions, knownCwds) {
  const byHash = new Map();
  for (const cwd of knownCwds) byHash.set(crypto.createHash('sha256').update(cwd).digest('hex'), cwd);
  for (const s of sessions) if (!s.cwd && byHash.has(s.slot)) s.cwd = byHash.get(s.slot);
}

async function read(file) {
  const stat = await statSafe(file);
  if (!stat) return null;
  const data = await load(file, stat);
  if (!data) return null;
  return { lastActive: stat.mtimeMs, truncated: false, messages: data.messages };
}

module.exports = { id: 'gemini', label: 'Gemini CLI', root: ROOT, scan, read, resolveCwd };
