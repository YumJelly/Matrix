'use strict';
// 示範資料：MATRIX_DEMO=1 時使用，不讀取任何真實 session。

const NAMES = [
  ['web-shop', 'office', 14],
  ['notes-app', 'house', 5],
  ['data-pipeline', 'villa', 41],
  ['blog', 'hut', 1],
  ['mobile-game', 'office', 22],
  ['cli-tools', 'house', 6],
  ['landing-page', 'hut', 2],
  ['api-gateway', 'office', 18],
  ['ml-experiments', 'villa', 55],
  ['docs-site', 'house', 4],
  ['dotfiles', 'hut', 1],
  ['chat-bot', 'house', 7],
  ['scraper', 'hut', 2],
  ['design-system', 'office', 12],
];
const TOOLS = ['Bash', 'Edit', 'Read', 'Grep', 'Write'];
const start = Date.now();

function scanCity() {
  const now = Date.now();
  const projects = NAMES.map(([name, tier, count], i) => {
    const sessions = [];
    const n = Math.min(count, 3);
    for (let k = 0; k < n; k++) {
      const seed = i * 7 + k * 3;
      const status = k > 0 ? 'asleep' : ['working', 'idle', 'resting', 'working', 'asleep'][seed % 5];
      const age = { working: 5e3, idle: 6e5, resting: 4e6, asleep: 2e8 }[status];
      sessions.push({
        id: `demo-${i}-${k}`,
        title: ['修正登入錯誤', '新增深色模式', '重構資料層', '寫單元測試', '更新相依套件'][seed % 5],
        agentName: null,
        model: 'claude-opus-5-6',
        entrypoint: 'cli',
        version: 'demo',
        activity: status === 'working' ? { kind: 'tool', name: TOOLS[seed % 5], detail: 'npm test' } : { kind: 'text' },
        lastPrompt: null,
        cwd: `/home/demo/${name}`,
        lastActive: now - age,
        status,
      });
    }
    return {
      id: `demo-${name}`,
      name,
      cwd: `/home/demo/${name}`,
      sessionCount: count,
      bytes: count * 3e6,
      firstSeen: start - (NAMES.length - i) * 864e5,
      lastActive: sessions[0].lastActive,
      tier,
      sessions,
    };
  });
  const agents = [];
  for (const p of projects) {
    for (const s of p.sessions) if (s.status !== 'asleep') agents.push({ ...s, projectId: p.id, projectName: p.name });
  }
  return { root: '(示範資料)', now, projects, agents, demo: true };
}

function getSession(projectId, sessionId) {
  const t = new Date().toISOString();
  return {
    projectId,
    sessionId,
    lastActive: Date.now(),
    truncated: false,
    messages: [
      { role: 'user', time: t, text: '登入頁在手機上按鈕會跑版，幫我修一下。', tools: [] },
      { role: 'assistant', time: t, text: '我先看一下登入頁的樣式。', tools: [{ name: 'Read', summary: 'src/pages/login.css' }] },
      { role: 'assistant', time: t, text: '', tools: [{ name: 'Edit', summary: 'src/pages/login.css' }] },
      { role: 'assistant', time: t, text: '按鈕的寬度寫死了 320px，我改成跟著容器寬度走，並跑過測試。', tools: [{ name: 'Bash', summary: 'npm test' }] },
    ],
  };
}

module.exports = { scanCity, getSession, ROOT: '(示範資料)' };
