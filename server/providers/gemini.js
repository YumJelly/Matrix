'use strict';
// Gemini CLI：~/.gemini/tmp/<專案代號>/chats/session-*.json
// 每個 session 是一個 JSON 檔，裡面有 messages 陣列。
// 專案代號可能是 ~/.gemini/projects.json 裡的名稱，也可能是專案路徑的 SHA-256。
// 後者無法反推路徑，所以用其他 provider 已知的路徑去比對（見 resolveCwd）。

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

// projects.json 把專案路徑對應到代號：{ "projects": { "<路徑>": "<代號>" } }
async function slotMap() {
  const map = new Map();
  try {
    const data = JSON.parse(await fs.promises.readFile(path.join(HOME, 'projects.json'), 'utf8'));
    const projects = data && typeof data.projects === 'object' ? data.projects : data;
    for (const [cwd, slot] of Object.entries(projects || {})) if (typeof slot === 'string') map.set(slot, cwd);
  } catch {
    // 沒有這個檔案也沒關係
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

// 代號是路徑雜湊時，拿其他 provider 已知的路徑算雜湊來比對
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
