'use strict';
// 示範資料：MATRIX_DEMO=1 時使用，不讀取任何真實 session。

const NAMES = [
  ['web-shop', 'office', 14, 'claude'],
  ['notes-app', 'house', 5, 'codex'],
  ['data-pipeline', 'villa', 41, 'claude'],
  ['blog', 'hut', 1, 'gemini'],
  ['mobile-game', 'office', 22, 'claude'],
  ['cli-tools', 'house', 6, 'codex'],
  ['landing-page', 'hut', 2, 'claude'],
  ['api-gateway', 'office', 18, 'gemini'],
  ['ml-experiments', 'villa', 55, 'claude'],
  ['docs-site', 'house', 4, 'ingest'],
  ['dotfiles', 'hut', 1, 'claude'],
  ['chat-bot', 'house', 7, 'codex'],
  ['scraper', 'hut', 2, 'claude'],
  ['design-system', 'office', 12, 'claude'],
];
const AGENT = { claude: 'Claude Code', codex: 'Codex CLI', gemini: 'Gemini CLI', ingest: 'my-agent' };
const MODEL = { claude: 'claude-opus-5-6', codex: 'gpt-5-codex', gemini: 'gemini-3-pro', ingest: 'local-llm' };
const TITLES = ['Fix login bug', 'Add dark mode', 'Refactor data layer', 'Write unit tests', 'Update dependencies'];
const TOOLS = ['Bash', 'Edit', 'Read', 'Grep', 'Write'];
const start = Date.now();
const renamed = {};
const archived = {};

function scanCity() {
  const now = Date.now();
  const projects = NAMES.map(([name, tier, count, provider], i) => {
    const sessions = [];
    for (let k = 0; k < Math.min(count, 3); k++) {
      const seed = i * 7 + k * 3;
      const status = k > 0 ? 'asleep' : ['working', 'idle', 'resting', 'working', 'asleep'][seed % 5];
      const age = { working: 5e3, idle: 6e5, resting: 4e6, asleep: 2e8 }[status];
      sessions.push({
        key: `${provider}:demo-${i}-${k}`,
        id: `demo-${i}-${k}`,
        provider,
        agent: AGENT[provider],
        title: TITLES[seed % 5],
        agentName: null,
        model: MODEL[provider],
        entrypoint: null,
        activity: status === 'working' ? { kind: 'tool', name: TOOLS[seed % 5], detail: 'npm test' } : { kind: 'text' },
        lastActive: now - age,
        status,
      });
    }
    const id = 'p' + String(i).padStart(12, '0');
    return {
      id,
      name: renamed[id] || name,
      named: renamed[id] ? 'custom' : 'folder',
      cwd: `/home/demo/${name}`,
      sessionCount: count,
      bytes: count * 3e6,
      firstSeen: start - (NAMES.length - i) * 864e5,
      lastActive: sessions[0].lastActive,
      tier,
      slot: i,
      agents: [AGENT[provider]],
      sessions,
    };
  });
  const visible = projects.filter((p) => !archived[p.id]);
  const demolished = projects.filter((p) => archived[p.id]).map((p) => ({ id: p.id, name: p.name, tier: p.tier, sessionCount: p.sessionCount, archivedAt: archived[p.id] }));
  const agents = [];
  for (const p of visible) {
    for (const s of p.sessions) if (s.status !== 'asleep') agents.push({ ...s, projectId: p.id, projectName: p.name });
  }
  return { now, projects: visible, demolished, agents, demo: true, sources: Object.entries(AGENT).map(([id, label]) => ({ id, label, sessions: 1 })) };
}

function getSession(key) {
  const t = new Date().toISOString();
  return {
    key,
    lastActive: Date.now(),
    truncated: false,
    messages: [
      { role: 'user', time: t, text: 'The login button overflows on mobile. Can you fix it?', tools: [] },
      { role: 'assistant', time: t, text: 'Let me look at the login page styles first.', tools: [{ name: 'Read', summary: 'src/pages/login.css' }] },
      { role: 'assistant', time: t, text: '', tools: [{ name: 'Edit', summary: 'src/pages/login.css' }] },
      { role: 'assistant', time: t, text: 'The button had a fixed 320px width. It now follows its container, and the tests pass.', tools: [{ name: 'Bash', summary: 'npm test' }] },
    ],
  };
}

function rename(id, name) {
  name = String(name || '').trim().slice(0, 40);
  if (name) renamed[id] = name;
  else delete renamed[id];
  return true;
}

function archive(id, flag) {
  if (flag) archived[id] = Date.now();
  else delete archived[id];
  return true;
}

module.exports = { scanCity, getSession, rename, archive, ingest: async () => 'demo mode does not accept events', describe: () => ['demo data'] };
