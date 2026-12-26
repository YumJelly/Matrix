'use strict';
// Generic ingest: an agent on any platform can send events in over HTTP (POST /api/ingest),
// without Matrix having to know its record format. Events are stored as ~/.matrix/ingest/<source>/<sessionId>.jsonl.

const fs = require('fs');
const path = require('path');
const { HOME, MAX_TEXT, headTail, tailLines, cached, clip, statSafe, listDir } = require('../util');

const ROOT = path.join(HOME, 'ingest');
const NAME = /^[\w][\w .-]{0,39}$/;
const SESSION = /^[\w][\w.-]{0,79}$/;

// Validate and write one event. Returns null on success, an error message on failure.
async function append(body) {
  if (!body || typeof body !== 'object') return 'body must be a JSON object';
  const source = String(body.source || '').trim();
  const sessionId = String(body.sessionId || '').trim();
  if (!NAME.test(source) || source.includes('..')) return 'source: 1-40 letters, digits, space, dot, dash or underscore';
  if (!SESSION.test(sessionId) || sessionId.includes('..')) return 'sessionId: 1-80 letters, digits, dot, dash or underscore';
  if (body.role !== undefined && body.role !== 'user' && body.role !== 'assistant') return 'role must be "user" or "assistant"';
  const line = { t: Date.now() };
  for (const key of ['cwd', 'project', 'title', 'model']) {
    if (typeof body[key] === 'string' && body[key].trim()) line[key] = clip(body[key].trim(), 400);
  }
  if (body.role) line.role = body.role;
  if (typeof body.text === 'string' && body.text) line.text = clip(body.text, 20000);
  if (body.tool && typeof body.tool === 'object' && typeof body.tool.name === 'string') {
    line.tool = { name: clip(body.tool.name, 80), summary: typeof body.tool.summary === 'string' ? clip(body.tool.summary, 160) : '' };
  }
  const dir = path.join(ROOT, source);
  await fs.promises.mkdir(dir, { recursive: true });
  await fs.promises.appendFile(path.join(dir, sessionId + '.jsonl'), JSON.stringify(line) + '\n');
  return null;
}

async function readMeta(file, size) {
  const { head, tail } = await headTail(file, size);
  const meta = { cwd: null, project: null, title: null, model: null, activity: null, firstText: null };
  for (const e of head) {
    if (!meta.firstText && e.role === 'user' && e.text) meta.firstText = clip(e.text, 200);
    if (!meta.cwd && e.cwd) meta.cwd = e.cwd;
    if (!meta.project && e.project) meta.project = e.project;
  }
  for (const e of tail) {
    if (e.cwd) meta.cwd = e.cwd;
    if (e.project) meta.project = e.project;
    if (e.title) meta.title = e.title;
    if (e.model) meta.model = e.model;
    if (e.tool) meta.activity = { kind: 'tool', name: e.tool.name, detail: e.tool.summary };
    else if (e.role) meta.activity = { kind: e.role === 'user' ? 'user' : 'text' };
  }
  return meta;
}

async function scan() {
  const sessions = [];
  for (const d of await listDir(ROOT)) {
    if (!d.isDirectory()) continue;
    for (const f of await listDir(path.join(ROOT, d.name))) {
      if (!f.isFile() || !f.name.endsWith('.jsonl')) continue;
      const file = path.join(ROOT, d.name, f.name);
      const stat = await statSafe(file);
      if (!stat || stat.size === 0) continue;
      const meta = await cached(file, stat, () => readMeta(file, stat.size));
      sessions.push({
        provider: 'ingest',
        source: d.name, // platform name for display
        id: f.name.slice(0, -6),
        cwd: meta.cwd,
        group: 'ingest:' + d.name + ':' + (meta.project || meta.cwd || f.name),
        projectName: meta.project,
        title: meta.title || meta.firstText,
        agentName: null,
        model: meta.model,
        entrypoint: null,
        activity: meta.activity,
        lastActive: stat.mtimeMs,
        firstSeen: stat.birthtimeMs || stat.mtimeMs,
        bytes: stat.size,
        ref: file,
      });
    }
  }
  return sessions;
}

async function read(file) {
  const stat = await statSafe(file);
  if (!stat) return null;
  const { entries, truncated } = await tailLines(file, stat.size);
  const messages = [];
  for (const e of entries) {
    if (!e.role && !e.tool) continue;
    const time = e.t ? new Date(e.t).toISOString() : null;
    const last = messages[messages.length - 1];
    if (e.tool && !e.text && last && last.role === 'assistant') last.tools.push(e.tool);
    else messages.push({ role: e.role || 'assistant', time, text: clip(e.text || '', MAX_TEXT), tools: e.tool ? [e.tool] : [] });
  }
  return { lastActive: stat.mtimeMs, truncated, messages };
}

module.exports = { id: 'ingest', label: 'Custom', root: ROOT, scan, read, append };
