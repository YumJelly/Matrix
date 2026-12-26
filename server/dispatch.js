'use strict';
// Mayor's tasks: runs the agent's own CLI once, headless, in the project folder.
// Matrix writes no session records; the agent writes them itself.
// The permission mode is the agent's own default and is not loosened here. A headless run cannot show a permission prompt,
// so each run is given the mayor approval hook for that run only (--settings): every action that needs permission waits on
// the mayor's desk for a click, and is denied if nobody answers. Nothing is allowed without that click.

const { spawn, execFile } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const CLAUDE_BIN = process.env.MATRIX_CLAUDE_BIN || 'claude';
const MAX_RUNNING = 3;
const MAX_PROMPT = 8000;
const KEEP = 30;
const TIMEOUT_MS = 30 * 60 * 1000;
// If the server was started from inside a Claude Code session, do not let child processes think they are part of that session
const NESTED_ENV = [
  'CLAUDECODE',
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_CODE_SESSION_ID',
  'CLAUDE_CODE_HOST_SESSION_ID',
  'CLAUDE_CODE_CHILD_SESSION',
  'CLAUDE_CODE_MESSAGING_SOCKET',
  'CLAUDE_CODE_MESSAGING_TOKEN',
  'CLAUDE_CODE_SESSION_ATTENDED',
  'CLAUDE_CODE_SIMPLE',
  'CLAUDE_PID',
];

// The approval hook, passed to each run. Left out when the user already installed it in their own settings,
// so one request never lands on the desk twice.
const HOOK = path.join(__dirname, '..', 'hooks', 'matrix-approve.js').replace(/\\/g, '/');
function hookSettings() {
  try {
    if (fs.readFileSync(path.join(os.homedir(), '.claude', 'settings.json'), 'utf8').includes('matrix-approve')) return null;
  } catch {}
  return JSON.stringify({
    hooks: { PermissionRequest: [{ matcher: '*', hooks: [{ type: 'command', command: `node "${HOOK}"`, timeout: 600 }] }] },
  });
}

// How much a task may do without asking. Chosen on the host when Matrix starts (MATRIX_PERMISSION_MODE) and by nobody else:
//   ask         (default) every action that needs permission waits for the mayor
//   acceptEdits file edits go ahead; everything else still asks
//   auto        Claude Code's own safety check decides; what it does not clear still asks or is refused
// Modes that skip checks altogether are never accepted.
const MODES = { ask: null, acceptedits: 'acceptEdits', auto: 'auto' };
const wanted = String(process.env.MATRIX_PERMISSION_MODE || 'ask').toLowerCase();
const MODE_OK = Object.prototype.hasOwnProperty.call(MODES, wanted);
const MODE = MODE_OK ? MODES[wanted] || 'ask' : 'ask';

// Told to every agent started from here, so it knows nobody is sitting at a terminal.
// It also gives the agent a way to offer choices: the built-in question tool does not exist in a headless run,
// so the agent writes the options in a small block and the page turns them into buttons.
const GUIDE = [
  'This conversation is driven from Matrix, a web page. The user is not at a terminal.',
  'They cannot type slash commands such as /permissions or /login, so never ask them to.',
  'Permission requests are shown to the user on that page automatically; if an action is denied, say what was denied and stop.',
  'When you need the user to choose between options, end your reply with a fenced code block whose language is matrix-question,',
  'containing one JSON object of the form {"question": "...", "options": ["...", "..."]} with 2 to 4 short options, then stop.',
  "The user's choice arrives as the next message. Do not use that block for anything else.",
].join(' ');

// Slash commands. The agent reports the ones it can run headless (skills, custom commands, /compact ...) when it starts;
// those are passed on as they are. These few only make sense at a terminal, or are done another way here:
const TERMINAL_ONLY = new Set(['permissions', 'login', 'logout', 'config', 'theme', 'model', 'clear', 'resume', 'exit', 'quit', 'terminal-setup', 'vim', 'ide']);
let commands = []; // as last reported by an agent

// Models a task may ask for. The short names are Claude Code's own aliases; more can be added with MATRIX_MODELS (comma separated).
const MODELS = ['opus', 'sonnet', 'haiku', ...String(process.env.MATRIX_MODELS || '').split(',').map((x) => x.trim()).filter((x) => /^[\w.\-[\]]{1,60}$/.test(x))];

const jobs = new Map(); // id -> { info, child, timer }

const clip = (s, n) => (s.length > n ? s.slice(0, n) + '…' : s);

function list() {
  return [...jobs.values()].map((j) => j.info).sort((a, b) => b.startedAt - a.startedAt);
}

function running() {
  return [...jobs.values()].filter((j) => j.info.status === 'running');
}

function prune() {
  const done = [...jobs.values()].filter((j) => j.info.status !== 'running').sort((a, b) => b.info.startedAt - a.info.startedAt);
  for (const j of done.slice(KEEP)) jobs.delete(j.info.id);
}

function finish(job, status, error) {
  if (job.info.status !== 'running') return;
  clearTimeout(job.timer);
  job.info.status = job.stopping ? 'stopped' : status;
  job.info.endedAt = Date.now();
  job.info.activity = null;
  if (error && !job.stopping && !job.info.error) job.info.error = error;
  job.child = null;
  prune();
}

// Reads Claude Code's stream-json output, one event per line
function onEvent(job, e) {
  if (!e || typeof e !== 'object') return;
  if (e.type === 'system' && e.subtype === 'init' && Array.isArray(e.slash_commands)) {
    commands = e.slash_commands.filter((c) => typeof c === 'string' && c.length < 80 && !TERMINAL_ONLY.has(c)).slice(0, 400);
  }
  if (typeof e.session_id === 'string' && !job.info.sessionId) {
    job.info.sessionId = e.session_id;
    job.info.sessionKey = 'claude:' + e.session_id;
  }
  if (e.type === 'assistant' && e.message && Array.isArray(e.message.content)) {
    for (const b of e.message.content) {
      if (b.type === 'text' && typeof b.text === 'string' && b.text.trim()) job.info.reply = clip(b.text.trim(), 2000);
      else if (b.type === 'tool_use') job.info.activity = String(b.name);
    }
  } else if (e.type === 'result') {
    job.sawResult = true;
    job.failed = e.is_error === true;
    if (typeof e.result === 'string' && e.result.trim()) job.info.reply = clip(e.result.trim(), 2000);
    if (Array.isArray(e.permission_denials) && e.permission_denials.length) job.info.denied = e.permission_denials.length;
  }
}

function runClaude(job, target, prompt, images, model) {
  const args = ['-p', '--output-format', 'stream-json', '--verbose', '--append-system-prompt', GUIDE];
  if (model) args.push('--model', model);
  if (images.length) args.push('--input-format', 'stream-json'); // pictures can only go in as a structured message
  if (target.sessionId) args.push('--resume', target.sessionId);
  if (MODE !== 'ask') args.push('--permission-mode', MODE);
  const settings = hookSettings();
  if (settings) args.push('--settings', settings);
  const env = { ...process.env };
  for (const k of NESTED_ENV) delete env[k];
  let child;
  try {
    child = spawn(CLAUDE_BIN, args, { cwd: target.cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  } catch (e) {
    return finish(job, 'failed', 'spawn');
  }
  job.child = child;
  let buf = '';
  let errText = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      try {
        onEvent(job, JSON.parse(line));
      } catch {}
    }
  });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => {
    if (errText.length < 2000) errText += chunk;
  });
  child.on('error', (e) => finish(job, 'failed', e.code === 'ENOENT' ? 'not installed' : 'spawn'));
  child.on('close', (code) => {
    if (job.sawResult && !job.failed && code === 0) return finish(job, 'done');
    if (!job.info.reply && errText.trim()) job.info.reply = clip(errText.trim(), 2000);
    // Most common cause: the claude command is not logged in (the desktop app's login does not carry over to the command)
    const login = /failed to authenticate|not logged in|\/login|oauth/i.test(job.info.reply || '');
    finish(job, 'failed', login ? 'login' : 'exit');
  });
  child.stdin.on('error', () => {});
  if (images.length) {
    const content = [{ type: 'text', text: prompt }, ...images.map((i) => ({ type: 'image', source: { type: 'base64', media_type: i.media_type, data: i.data } }))];
    child.stdin.end(JSON.stringify({ type: 'user', message: { role: 'user', content } }) + '\n');
  } else child.stdin.end(prompt);
  job.timer = setTimeout(() => stop(job.info.id, 'timeout'), TIMEOUT_MS);
}

// Demo mode: starts nothing and plays out some fake progress
function runDemo(job) {
  const steps = [
    [1500, () => (job.info.activity = 'Read')],
    [3500, () => (job.info.activity = 'Edit')],
    [5500, () => (job.info.activity = 'Bash')],
    [7500, () => {
      job.info.reply = 'Done. (This is the demo mode: no agent was started.)';
      finish(job, 'done');
    }],
  ];
  job.timers = steps.map(([ms, fn]) => setTimeout(() => job.info.status === 'running' && fn(), ms));
}

// target: { projectId, projectName, cwd, provider, sessionId, sessionKey, status }; returns { job } or { error }
function start(target, prompt, demo, images = [], model = null) {
  model = typeof model === 'string' && model ? model : null;
  if (model && !MODELS.includes(model)) return { error: 'bad model' };
  prompt = typeof prompt === 'string' ? prompt.trim() : '';
  if (!prompt) return { error: 'empty' };
  if (prompt.length > MAX_PROMPT) return { error: 'too long' };
  const slash = prompt.match(/^\/([a-z][\w:-]*)(\s|$)/i);
  if (slash && TERMINAL_ONLY.has(slash[1].toLowerCase())) return { error: 'slash' };
  if (!target) return { error: 'not found' };
  if (target.provider !== 'claude') return { error: 'unsupported' };
  // "Working" is judged from how recently the record was written. Right after one of our own tasks ends it still looks
  // busy for a while, although we know the agent has stopped: do not make the user wait to answer it.
  const ours = [...jobs.values()].filter((j) => j.info.sessionId && j.info.sessionId === target.sessionId).sort((a, b) => b.info.startedAt - a.info.startedAt)[0];
  const justEnded = ours && ours.info.status !== 'running' && Date.now() - ours.info.endedAt < 3 * 60 * 1000;
  if (target.sessionId && target.status === 'working' && !justEnded) return { error: 'busy' };
  const active = running();
  if (target.sessionId && active.some((j) => j.info.sessionId === target.sessionId)) return { error: 'busy' };
  if (active.length >= MAX_RUNNING) return { error: 'too many' };
  if (!demo && (!target.cwd || !fs.existsSync(target.cwd))) return { error: 'no folder' };

  const job = {
    info: {
      id: crypto.randomUUID(),
      projectId: target.projectId,
      projectName: target.projectName,
      sessionId: target.sessionId || null,
      sessionKey: target.sessionKey || null,
      isNew: !target.sessionId,
      prompt: clip(prompt, 300),
      status: 'running',
      startedAt: Date.now(),
      endedAt: null,
      activity: null,
      reply: null,
      error: null,
      denied: 0,
      model,
    },
    child: null,
  };
  jobs.set(job.info.id, job);
  if (demo) runDemo(job);
  else runClaude(job, target, prompt, images, model);
  return { job: job.info };
}

// The user sent this resident home: its failed tasks stop counting as something to look at
function dismiss(sessionKey) {
  for (const j of jobs.values()) if (j.info.sessionKey === sessionKey && j.info.status !== 'running') j.info.dismissed = true;
}

function stop(id, reason) {
  const job = jobs.get(id);
  if (!job || job.info.status !== 'running') return false;
  job.stopping = reason !== 'timeout';
  if (job.timers) job.timers.forEach(clearTimeout);
  const child = job.child;
  if (!child) {
    finish(job, 'failed', reason || null);
    return true;
  }
  // On Windows, end the child processes started by the agent as well
  if (process.platform === 'win32' && child.pid) execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], () => {});
  else child.kill();
  if (reason === 'timeout') job.info.error = 'timeout';
  return true;
}

function stopAll() {
  for (const j of running()) stop(j.info.id);
}

module.exports = { start, stop, stopAll, list, dismiss, models: MODELS, commands: () => commands, mode: MODE, modeRejected: MODE_OK ? null : wanted };
