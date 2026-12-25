'use strict';
// 把各個 provider 回報的 session 整理成一座城市：
// 同一個工作資料夾的 session（不管來自哪個平台）住在同一棟建築裡。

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
const NAMES_FILE = path.join(HOME, 'names.json'); // 使用者取的建築名稱
const ARCHIVE_FILE = path.join(HOME, 'archived.json'); // 已拆除的建築：id -> 拆除時間
const LOTS_FILE = path.join(HOME, 'lots.json'); // 每棟建築佔用的地塊編號

let refs = new Map(); // session key -> { provider, ref }

function statusOf(lastActive, now) {
  const age = now - lastActive;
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

function normCwd(cwd) {
  let s = cwd.replace(/\\/g, '/').replace(/\/+$/, '');
  if (/^[a-z]:/i.test(s)) s = s.toLowerCase(); // Windows 路徑不分大小寫
  return s;
}

// 資料夾名稱是不是機器產生的（看了也不知道是什麼）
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

// 建築名稱：使用者改的名字 > 看得懂的資料夾名稱 > 最近一次對話的標題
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

// 拆除或重建一棟建築。拆除只是把它從城市裡收起來，session 紀錄完全不動。
function archive(projectId, flag) {
  if (!/^p[0-9a-f]{12}$/.test(projectId)) return false;
  const archived = readJson(ARCHIVE_FILE);
  if (flag) {
    archived[projectId] = Date.now();
    const lots = readJson(LOTS_FILE);
    if (projectId in lots) {
      delete lots[projectId]; // 把地讓出來給之後的新建築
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
  const labelOf = (s) => (s.provider === 'ingest' ? s.source : providers.find((p) => p.id === s.provider).label);
  const projects = [];
  for (const g of groups.values()) {
    g.sessions.sort((a, b) => b.lastActive - a.lastActive);
    const id = 'p' + crypto.createHash('sha1').update(g.key).digest('hex').slice(0, 12);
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
      sessionCount: g.sessions.length,
      bytes,
      firstSeen,
      lastActive: g.sessions[0].lastActive,
      tier: tierOf(bytes, g.sessions.length),
      agents: [...new Set(g.sessions.map(labelOf))],
      sessions: g.sessions.slice(0, LISTED).map((s) => ({
        key: s.key,
        id: s.id,
        provider: s.provider,
        agent: labelOf(s),
        title: s.title || null,
        agentName: s.agentName || null,
        model: s.model || null,
        entrypoint: s.entrypoint || null,
        activity: s.activity || null,
        lastActive: s.lastActive,
        status: statusOf(s.lastActive, now),
      })),
    });
  }
  // 名稱相同的資料夾，補上上一層資料夾的名稱來區分
  const seen = new Map();
  for (const p of projects) seen.set(p.name, (seen.get(p.name) || 0) + 1);
  for (const p of projects) {
    if (seen.get(p.name) > 1 && p.named === 'folder' && p.cwd) {
      const parent = path.basename(path.dirname(p.cwd.replace(/[\\/]+$/, '')));
      if (parent) p.name = p.name + ' · ' + parent;
    }
  }
  projects.sort((a, b) => a.firstSeen - b.firstSeen || a.id.localeCompare(b.id));

  // 已拆除的建築不出現在城市裡。拆除之後如果那個專案又有新的活動，代表它又開工了，自動蓋回來。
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

  // 每棟建築的地塊固定下來：拆掉一棟不會讓其他建築搬家，新建築會先補進空地。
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

module.exports = { scanCity, getSession, rename, archive, ingest: ingest.append, describe: () => providers.map((p) => `${p.label}: ${p.root}`) };
