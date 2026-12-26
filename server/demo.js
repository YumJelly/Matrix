'use strict';
// Demo data: used when MATRIX_DEMO=1, without reading any real sessions.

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
const sentHome = new Set(); // residents told to stop waiting

function scanCity() {
  const now = Date.now();
  const projects = NAMES.map(([name, tier, count, provider], i) => {
    const sessions = [];
    for (let k = 0; k < Math.min(count, 3); k++) {
      const seed = i * 7 + k * 3;
      const status = k > 0 ? 'asleep' : ['working', 'idle', 'resting', 'working', 'asleep'][seed % 5];
      // some projects have been left alone for a month or more, so their buildings show neglect
      const age = { working: 5e3, idle: 6e5, resting: 4e6, asleep: k ? 2e8 : i % 2 ? 9e9 : 2.6e9 }[status];
      sessions.push({
        key: `${provider}:demo-${i}-${k}`,
        id: `demo-${i}-${k}`,
        provider,
        parent: null,
        agent: AGENT[provider],
        title: TITLES[seed % 5],
        agentName: null,
        model: MODEL[provider],
        entrypoint: null,
        activity: status === 'working' ? { kind: 'tool', name: TOOLS[seed % 5], detail: 'npm test' } : { kind: 'text' },
        lastActive: now - age,
        attention: k === 0 && status === 'idle' && !sentHome.has(`${provider}:demo-${i}-${k}`) ? (i % 3 === 1 ? 'error' : 'question') : null,
        status,
      });
    }
    // A working Claude Code session with two subagents
    if (provider === 'claude' && sessions[0].status === 'working' && i % 2 === 0) {
      [['Explore', 'Find where sessions are stored'], ['general-purpose', 'Run the test suite']].forEach(([type, title], k) => {
        sessions.push({
          ...sessions[0],
          key: `claude:demo-${i}-0.sub${k}`,
          id: `demo-${i}-0.sub${k}`,
          parent: sessions[0].key,
          title,
          agentName: type,
          model: 'claude-haiku-5-5',
          activity: { kind: 'tool', name: k ? 'Bash' : 'Grep', detail: k ? 'npm test' : 'sessions' },
          attention: null,
          status: k ? 'working' : 'idle',
          lastActive: now - (k ? 3e3 : 2e5),
        });
      });
    }
    const id = 'p' + String(i).padStart(12, '0');
    return {
      id,
      name: renamed[id] || name,
      named: renamed[id] ? 'custom' : 'folder',
      cwd: `/home/demo/${name}`,
      sessionCount: count,
      bytes: name === 'dotfiles' ? 5e4 : name === 'scraper' ? 3e5 : count * 3e6, // one project with almost no work: a shack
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
      { role: 'assistant', time: t, text: 'Fixed. **The button had a fixed width**, so it overflowed on narrow screens.\n\n- `login.css`: `width: 320px` is now `max-width: 320px; width: 100%`\n- Checked at 320, 375 and 768 px\n\n```css\n.login button {\n  width: 100%;\n  max-width: 320px;\n}\n```\n\nAll 42 tests pass.', tools: [{ name: 'Bash', summary: 'npm test' }] },
    ],
  };
}

function rename(id, name) {
  name = String(name || '').trim().slice(0, 40);
  if (name) renamed[id] = name;
  else delete renamed[id];
  return true;
}

function sendHome(key) {
  if (typeof key !== 'string' || !key) return false;
  sentHome.add(key);
  return true;
}

function archive(id, flag) {
  if (flag) archived[id] = Date.now();
  else delete archived[id];
  return true;
}

function target(projectId, sessionKey) {
  const p = scanCity().projects.find((x) => x.id === projectId);
  if (!p) return null;
  const base = { projectId: p.id, projectName: p.name, cwd: p.cwd };
  if (!sessionKey) return { ...base, provider: 'claude', sessionId: null, sessionKey: null, status: null };
  const s = p.sessions.find((x) => x.key === sessionKey);
  return s ? { ...base, provider: s.parent ? 'subagent' : s.provider, sessionId: s.id, sessionKey: s.key, status: s.status } : null;
}

module.exports = { target, scanCity, getSession, rename, archive, sendHome, ingest: async () => 'demo mode does not accept events', describe: () => ['demo data'] };
