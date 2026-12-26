'use strict';
// Arranges the sessions reported by each provider into a city:
// sessions in the same working folder (whichever platform they come from) live in the same building.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { HOME, clip } = require('./util');

const claude = require('./providers/claude');
const codex = require('./providers/codex');
const gemini = require('./providers/gemini');
const ingest = require('./providers/ingest');
const providers = [claude, codex, gemini, ingest];

const WORKING_MS = 90 * 1000;
const IDLE_MS = 30 * 60 * 1000;
const RESTING_MS = 24 * 60 * 60 * 1000;
const LISTED = 30;
const NAMES_FILE = path.join(HOME, 'names.json'); // building names chosen by the user
const ARCHIVE_FILE = path.join(HOME, 'archived.json'); // demolished buildings: id -> time of demolition
const SENT_HOME_FILE = path.join(HOME, 'sent-home.json'); // residents told to stop waiting: session key -> when
const STALE_ASK_MS = 6 * 60 * 60 * 1000; // a question nobody answered for this long is over: the resident goes home by itself
const LOTS_FILE = path.join(HOME, 'lots.json'); // lot number occupied by each building

let refs = new Map(); // session key -> { provider, ref }
let lastProjects = []; // buildings found by the latest scan, used to look up the folder when handing out a task

function statusOf(lastActive, now) {
  const age = now - lastActive;
  if (age < WORKING_MS) return 'working';
  if (age < IDLE_MS) return 'idle';
  if (age < RESTING_MS) return 'resting';
  return 'asleep';
}

// Building tier is decided by the total amount of history and the number of sessions
function tierOf(bytes, sessions) {
  const score = bytes / (1024 * 1024) + sessions * 0.5;
  if (score < 2) return 'hut';
  if (score < 20) return 'house';
  if (score < 120) return 'office';
  return 'villa';
}

function normCwd(cwd) {
  let s = cwd.replace(/\\/g, '/').replace(/\/+$/, '');
  if (/^[a-z]:/i.test(s)) s = s.toLowerCase(); // Windows paths are case-insensitive
  return s;
}

// Whether the folder name is machine-generated (meaningless to a reader)
function isGenerated(name) {
  return (
    /^scratch-\d{4}-\d{2}-\d{2}/.test(name) ||
    /^te-side-/.test(name) ||
    /^(tmp|temp)([-_.].*)?$/i.test(name) ||
    /^[0-9a-f]{16,}$/i.test(name) ||
    /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(name)
  );
}

function firstLine(s) {
  return clip(String(s).split('\n')[0].trim(), 28);
}

// Building name: the user's own name > a readable folder name > the title of the latest conversation
function nameOf(cwd, sessions, override) {
  if (override) return { name: override, named: 'custom' };
  const base = cwd ? path.basename(cwd.replace(/[\\/]+$/, '')) : '';
  const given = sessions.find((s) => s.projectName);
  if (given) return { name: given.projectName, named: 'folder' };
  if (base && !isGenerated(base)) return { name: base, named: 'folder' };
  const titled = sessions.find((s) => s.title);
  if (titled) return { name: firstLine(titled.title), named: 'title' };
  return { name: base || '?', named: 'folder' };
}

function readJson(file) {
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    return data && typeof data === 'object' ? data : {};
  } catch {
    return {};
  }
}

function writeJson(file, data) {
  fs.mkdirSync(HOME, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
}

const readNames = () => readJson(NAMES_FILE);

function rename(projectId, name) {
  if (!/^p[0-9a-f]{12}$/.test(projectId)) return false;
  const names = readNames();
  name = String(name || '').trim().slice(0, 40);
  if (name) names[projectId] = name;
  else delete names[projectId];
  writeJson(NAMES_FILE, names);
  return true;
}

// Send a waiting resident home. It only stops the waiting; nothing is written to the agent's records,
// and if the agent later asks something new it comes back.
function sendHome(key) {
  if (typeof key !== 'string' || !key || key.length > 200) return false;
  const all = readJson(SENT_HOME_FILE);
  const old = Date.now() - 30 * 24 * 60 * 60 * 1000;
  for (const k of Object.keys(all)) if (all[k] < old) delete all[k];
  all[key] = Date.now();
  writeJson(SENT_HOME_FILE, all);
  return true;
}

// Demolish or rebuild a building. Demolishing only puts it away from the city; the session records are left untouched.
function archive(projectId, flag) {
  if (!/^p[0-9a-f]{12}$/.test(projectId)) return false;
  const archived = readJson(ARCHIVE_FILE);
  if (flag) {
    archived[projectId] = Date.now();
    const lots = readJson(LOTS_FILE);
    if (projectId in lots) {
      delete lots[projectId]; // free the lot for a future new building
      writeJson(LOTS_FILE, lots);
    }
  } else delete archived[projectId];
  writeJson(ARCHIVE_FILE, archived);
  return true;
}

async function scanCity() {
  const now = Date.now();
  const found = await Promise.all(providers.map((p) => p.scan().catch(() => [])));
  const all = found.flat();
  gemini.resolveCwd(
    all.filter((s) => s.provider === 'gemini'),
    new Set(all.map((s) => s.cwd).filter(Boolean))
  );

  const groups = new Map();
  const nextRefs = new Map();
  for (const s of all) {
    s.key = s.provider + ':' + s.id;
    nextRefs.set(s.key, { provider: s.provider, ref: s.ref });
    const groupKey = s.cwd ? 'cwd:' + normCwd(s.cwd) : s.group;
    let g = groups.get(groupKey);
    if (!g) groups.set(groupKey, (g = { key: groupKey, cwd: s.cwd || null, sessions: [] }));
    g.sessions.push(s);
  }
  refs = nextRefs;

  const names = readNames();
  const sentHome = readJson(SENT_HOME_FILE);
  // Still waiting on the user? Not once it was sent home (until it does something new), and not for ever.
  const waitingOf = (s) => (!s.attention || now - s.lastActive > STALE_ASK_MS || (sentHome[s.key] && s.lastActive <= sentHome[s.key]) ? null : s.attention);
  const labelOf = (s) => (s.provider === 'ingest' ? s.source : providers.find((p) => p.id === s.provider).label);
  const projects = [];
  for (const g of groups.values()) {
    g.sessions.sort((a, b) => b.lastActive - a.lastActive);
    const id = 'p' + crypto.createHash('sha1').update(g.key).digest('hex').slice(0, 12);
    const own = g.sessions.filter((s) => !s.parent).length; // subagents do not count toward the session count
    let bytes = 0;
    let firstSeen = Infinity;
    for (const s of g.sessions) {
      bytes += s.bytes;
      firstSeen = Math.min(firstSeen, s.firstSeen);
    }
    const { name, named } = nameOf(g.cwd, g.sessions, names[id]);
    projects.push({
      id,
      name,
      named,
      cwd: g.cwd,
      folderGone: Boolean(g.cwd) && !fs.existsSync(g.cwd), // moved, deleted, or on another computer: tasks cannot be sent there
      remote: g.sessions.some((s) => /^claude:ssh-/.test(s.group || '')), // a session that ran on another machine over SSH: its folder is over there
      sessionCount: own,
      bytes,
      firstSeen,
      lastActive: g.sessions[0].lastActive,
      tier: tierOf(bytes, own),
      agents: [...new Set(g.sessions.map(labelOf))],
      sessions: g.sessions.slice(0, LISTED).map((s) => ({
        key: s.key,
        id: s.id,
        provider: s.provider,
        parent: s.parent ? s.provider + ':' + s.parent : null, // subagent: the main agent's key
        agent: labelOf(s),
        title: s.title || null,
        agentName: s.agentName || null,
        model: s.model || null,
        entrypoint: s.entrypoint || null,
        activity: s.activity || null,
        attention: waitingOf(s), // 'question' | 'error': the agent is waiting on the user
        lastActive: s.lastActive,
        status: statusOf(s.lastActive, now),
      })),
    });
  }
  // For folders with the same name, add the parent folder name to tell them apart
  const seen = new Map();
  for (const p of projects) seen.set(p.name, (seen.get(p.name) || 0) + 1);
  for (const p of projects) {
    if (seen.get(p.name) > 1 && p.named === 'folder' && p.cwd) {
      const parent = path.basename(path.dirname(p.cwd.replace(/[\\/]+$/, '')));
      if (parent) p.name = p.name + ' · ' + parent;
    }
  }
  projects.sort((a, b) => a.firstSeen - b.firstSeen || a.id.localeCompare(b.id));

  // Demolished buildings do not appear in the city. If the project sees new activity after demolition, work has resumed, so it is rebuilt automatically.
  const archived = readJson(ARCHIVE_FILE);
  const visible = [];
  const demolished = [];
  let archiveChanged = false;
  for (const p of projects) {
    const at = archived[p.id];
    if (at && p.lastActive <= at) demolished.push({ id: p.id, name: p.name, tier: p.tier, sessionCount: p.sessionCount, archivedAt: at });
    else {
      if (at) {
        delete archived[p.id];
        archiveChanged = true;
      }
      visible.push(p);
    }
  }
  if (archiveChanged) writeJson(ARCHIVE_FILE, archived);

  // Each building's lot is fixed: demolishing one does not make the others move, and new buildings fill the empty lots first.
  const lots = readJson(LOTS_FILE);
  const used = new Set(Object.values(lots));
  let lotsChanged = false;
  for (const p of visible) {
    if (!(p.id in lots)) {
      let k = 0;
      while (used.has(k)) k++;
      lots[p.id] = k;
      used.add(k);
      lotsChanged = true;
    }
    p.slot = lots[p.id];
  }
  if (lotsChanged) writeJson(LOTS_FILE, lots);

  const agents = [];
  for (const p of visible) {
    for (const s of p.sessions) {
      if (s.status !== 'asleep') agents.push({ ...s, projectId: p.id, projectName: p.name });
    }
  }
  agents.sort((a, b) => b.lastActive - a.lastActive);

  lastProjects = visible;
  return {
    now,
    projects: visible,
    demolished,
    agents: agents.slice(0, 80),
    sources: providers.map((p, i) => ({ id: p.id, label: p.label, sessions: found[i].length })),
  };
}

async function getSession(key, limit = 60) {
  if (!refs.size) await scanCity();
  const hit = refs.get(key);
  if (!hit) return null;
  const data = await providers.find((p) => p.id === hit.provider).read(hit.ref);
  if (!data) return null;
  return { key, lastActive: data.lastActive, truncated: data.truncated, messages: data.messages.slice(-limit) };
}

// Target of a task: a building (starts a new session), or one of its sessions (continues its conversation)
async function target(projectId, sessionKey) {
  if (!lastProjects.length) await scanCity();
  const p = lastProjects.find((x) => x.id === projectId);
  if (!p) return null;
  const base = { projectId: p.id, projectName: p.name, cwd: p.cwd };
  if (!sessionKey) return { ...base, provider: 'claude', sessionId: null, sessionKey: null, status: null };
  const s = p.sessions.find((x) => x.key === sessionKey);
  if (!s) return null;
  if (s.parent) return { ...base, provider: 'subagent', sessionId: s.id, sessionKey: s.key, status: s.status }; // subagents cannot be given tasks directly
  // The status is recomputed from the current time rather than taken from the last scan
  const hit = refs.get(s.key);
  let lastActive = s.lastActive;
  try {
    if (hit && typeof hit.ref === 'string') lastActive = fs.statSync(hit.ref).mtimeMs;
  } catch {}
  return { ...base, provider: s.provider, sessionId: s.id, sessionKey: s.key, status: statusOf(lastActive, Date.now()) };
}

module.exports = { target, scanCity, getSession, rename, archive, sendHome, ingest: ingest.append, describe: () => providers.map((p) => `${p.label}: ${p.root}`) };
