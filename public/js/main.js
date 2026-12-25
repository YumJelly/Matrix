import { buildLayout, iso } from './city.js';
import { Npc } from './npc.js';
import { render, pointInPoly } from './render.js';

const canvas = document.getElementById('city');
const ctx = canvas.getContext('2d');
const $ = (id) => document.getElementById(id);

const TIER = { hut: '店屋', house: '公寓', office: '辦公大樓', villa: '摩天樓' };
const STATUS = { working: '工作中', idle: '閒置', resting: '休息中', asleep: '睡著了' };

const state = {
  projects: [],
  layout: buildLayout([]),
  npcs: [],
  cam: { x: 0, y: 0 },
  zoom: 1,
  night: 0,
  time: 0,
  width: 0,
  height: 0,
  dpr: 1,
  hoverBuilding: null,
  selectedBuilding: null,
  selectedNpc: null,
  pending: 0,
};
const npcMap = new Map();
let agents = [];
let approvals = [];
let petitioners = new Set();
let hits = { buildings: [], npcs: [] };
let nightMode = 'auto';
let layoutKey = '';
let centered = false;
let openSession = null; // { projectId, id, lastActive }

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v);
  }
  for (const c of children) if (c != null) node.append(c);
  return node;
}

function ago(ms) {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 60) return '剛剛';
  if (s < 3600) return `${Math.floor(s / 60)} 分鐘前`;
  if (s < 86400) return `${Math.floor(s / 3600)} 小時前`;
  return `${Math.floor(s / 86400)} 天前`;
}

function size(bytes) {
  return bytes > 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`;
}

// ---- 資料同步 ----
async function getJson(url, options) {
  const res = await fetch(url, options);
  if (!res.ok) throw new Error(res.status);
  return res.json();
}

async function pollCity() {
  try {
    const city = await getJson('/api/city');
    const key = city.projects.map((p) => p.id).join('|');
    if (key !== layoutKey) {
      layoutKey = key;
      state.layout = buildLayout(city.projects);
    }
    agents = city.agents;
    state.projects = city.projects.map((p) => ({
      ...p,
      lot: state.layout.lots.get(p.id),
      workingCount: p.sessions.filter((s) => s.status === 'working').length,
      sleepers: 0,
    }));

    const alive = new Set();
    for (const a of agents) {
      const lot = state.layout.lots.get(a.projectId);
      if (!lot) continue;
      alive.add(a.id);
      let npc = npcMap.get(a.id);
      if (!npc) npcMap.set(a.id, (npc = new Npc(a, lot)));
      npc.agent = a;
      npc.lot = lot;
    }
    for (const id of [...npcMap.keys()]) if (!alive.has(id)) npcMap.delete(id);
    state.npcs = [...npcMap.values()];

    const working = agents.filter((a) => a.status === 'working').length;
    $('stats').replaceChildren(
      '專案 ', el('b', { text: city.projects.length }),
      '　居民 ', el('b', { text: agents.length }),
      '　工作中 ', el('b', { text: working }),
      city.demo ? '　（示範資料）' : ''
    );
    if (!centered) {
      centered = true;
      // 一開始讓整座城市剛好放進畫面
      const span = (state.layout.max - state.layout.min + 1) * 64;
      state.zoom = Math.max(0.5, Math.min(1.8, Math.min(state.width / span, (state.height - 120) / (span / 2 + 200))));
      state.cam.x = state.width / 2;
      state.cam.y = state.height / 2 - 16 * state.zoom;
    }
    updatePetitioners();
  } catch {
    $('stats').textContent = '連不上伺服器';
  }
}

async function pollApprovals() {
  try {
    approvals = (await getJson('/api/approvals')).approvals;
  } catch {
    return;
  }
  updatePetitioners();
  renderDesk();
}

function updatePetitioners() {
  petitioners = new Set(approvals.map((a) => a.sessionId).filter((id) => npcMap.has(id)));
  state.pending = approvals.length;
}

function findAgent(sessionId) {
  return agents.find((a) => a.id === sessionId) || null;
}

// ---- 市長辦公桌 ----
let deskKey = null;
function renderDesk() {
  const key = approvals.map((a) => a.id).join('|');
  if (key === deskKey) return;
  deskKey = key;
  const badge = $('pending-count');
  badge.hidden = approvals.length === 0;
  badge.textContent = approvals.length;
  const box = $('approvals');
  if (!approvals.length) {
    box.replaceChildren(
      el('div', { class: 'muted', text: '目前沒有待審批的任務。' }),
      el(
        'details',
        {},
        el('summary', { text: '任務沒有送到這裡？' }),
        el('div', {
          class: 'muted',
          text: '需要先在 Claude Code 設定裡加入 Matrix 的 hook，agent 要求權限時才會送來這裡。設定方式寫在 README 的「啟用市長審批」。',
        })
      )
    );
    return;
  }
  box.replaceChildren(
    ...approvals.map((a) => {
      const agent = findAgent(a.sessionId);
      const send = (decision) =>
        getJson('/api/approvals/' + a.id, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ decision }),
        })
          .catch(() => {})
          .then(pollApprovals);
      return el(
        'div',
        { class: 'card' },
        el('div', {}, el('b', { text: agent ? agent.projectName : a.cwd || '未知專案' })),
        agent ? el('div', { class: 'muted', text: agent.title }) : null,
        el('div', { class: 'row' }, el('span', { class: 'chip', text: '想使用 ' + a.toolName }), el('span', { class: 'muted', text: ago(a.createdAt) })),
        a.input && a.input !== '{}' ? el('pre', { text: a.input }) : null,
        el(
          'div',
          { class: 'actions' },
          el('button', { class: 'allow', type: 'button', text: '批准', onclick: () => send('allow') }),
          el('button', { class: 'deny', type: 'button', text: '駁回', onclick: () => send('deny') })
        ),
        agent
          ? el('button', { class: 'session', type: 'button', style: 'margin:8px 0 0', text: '查看這位居民', onclick: () => showSession(agent.projectId, agent) })
          : null
      );
    })
  );
}

// ---- 檢視面板 ----
function openInspector(...nodes) {
  $('inspector-body').replaceChildren(...nodes.filter(Boolean));
  $('inspector').hidden = false;
}

function closeInspector() {
  $('inspector').hidden = true;
  state.selectedBuilding = null;
  state.selectedNpc = null;
  openSession = null;
}

function sessionButton(projectId, s) {
  return el(
    'button',
    { class: 'session', type: 'button', onclick: () => showSession(projectId, s) },
    el('span', { class: 'title', text: s.title }),
    el('span', { class: 'muted', text: `${STATUS[s.status]} · ${ago(s.lastActive)}` })
  );
}

function showProject(p) {
  openSession = null;
  state.selectedBuilding = p.id;
  state.selectedNpc = null;
  openInspector(
    el('h3', { text: p.name }),
    el('div', { class: 'muted', text: p.cwd || p.id }),
    el(
      'div',
      { class: 'row' },
      el('span', { class: 'chip', text: TIER[p.tier] }),
      el('span', { class: 'chip', text: `${p.sessionCount} 個 session` }),
      el('span', { class: 'chip', text: size(p.bytes) }),
      p.workingCount ? el('span', { class: 'chip working', text: `${p.workingCount} 位工作中` }) : null
    ),
    el('div', { class: 'muted', text: `最後活動：${ago(p.lastActive)}` }),
    el('h2', { style: 'margin-top:14px', text: '住在這裡的 agent' }),
    el('div', {}, ...p.sessions.map((s) => sessionButton(p.id, s))),
    p.sessionCount > p.sessions.length
      ? el('div', { class: 'muted', text: `只列出最近 ${p.sessions.length} 個。` })
      : null
  );
}

function showPalace() {
  openSession = null;
  state.selectedBuilding = '__palace__';
  state.selectedNpc = null;
  const working = agents.filter((a) => a.status === 'working');
  openInspector(
    el('h3', { text: '總統府' }),
    el('div', { class: 'muted', text: '你是這座城市的市長。需要你批准的任務會出現在左邊的辦公桌，提出請求的居民會走到這裡等你。' }),
    el(
      'div',
      { class: 'row' },
      el('span', { class: 'chip', text: `${state.projects.length} 棟建築` }),
      el('span', { class: 'chip', text: `${agents.length} 位居民` }),
      el('span', { class: 'chip', text: `${approvals.length} 件待審批` })
    ),
    el('h2', { style: 'margin-top:14px', text: '正在工作的居民' }),
    working.length
      ? el('div', {}, ...working.map((a) => sessionButton(a.projectId, { ...a, title: `${a.projectName}｜${a.title}` })))
      : el('div', { class: 'muted', text: '現在沒有人在工作。' })
  );
}

function agentKind(s) {
  const via = { cli: '終端機', 'claude-desktop': '桌面 app', 'claude-vscode': 'VS Code' }[s.entrypoint] || s.entrypoint;
  return ['Claude Code', s.model, via].filter(Boolean).join(' · ');
}

async function showSession(projectId, s) {
  const project = state.projects.find((p) => p.id === projectId);
  state.selectedBuilding = projectId;
  state.selectedNpc = s.id;
  openSession = { projectId, id: s.id, lastActive: 0 };
  const npc = npcMap.get(s.id);
  const act = s.activity && s.activity.kind === 'tool' ? `最近使用 ${s.activity.name}${s.activity.detail ? '：' + s.activity.detail : ''}` : null;
  openInspector(
    el('h3', { text: s.title }),
    el('div', { class: 'muted', text: agentKind(s) }),
    el(
      'div',
      { class: 'row' },
      el('span', { class: 'chip ' + s.status, text: npc ? npc.statusText() : STATUS[s.status] }),
      el('span', { class: 'chip', text: ago(s.lastActive) }),
      project ? el('button', { type: 'button', text: '← ' + project.name, onclick: () => showProject(project) }) : null
    ),
    act ? el('div', { class: 'muted', text: act }) : null,
    el('div', { id: 'chat' }, el('div', { class: 'muted', text: '讀取對話中…' }))
  );
  await refreshChat(true);
}

async function refreshChat(first) {
  if (!openSession) return;
  const want = openSession;
  let data;
  try {
    data = await getJson(`/api/session?project=${encodeURIComponent(want.projectId)}&id=${encodeURIComponent(want.id)}`);
  } catch {
    return;
  }
  const chat = $('chat');
  if (openSession !== want || !chat) return;
  if (!first && data.lastActive === want.lastActive) return;
  want.lastActive = data.lastActive;
  const atBottom = first || chat.scrollHeight - chat.scrollTop - chat.clientHeight < 40;
  chat.replaceChildren(
    ...(data.truncated ? [el('div', { class: 'muted', text: '（只顯示最近的對話）' })] : []),
    ...data.messages.map((m) =>
      el(
        'div',
        { class: 'msg ' + m.role },
        el('div', { class: 'who', text: (m.role === 'user' ? '你' : 'Agent') + (m.time ? ' · ' + new Date(m.time).toLocaleTimeString() : '') }),
        m.text ? el('div', { class: 'bubble', text: m.text }) : null,
        ...m.tools.map((t) => el('div', { class: 'tool', text: `▸ ${t.name}${t.summary ? '  ' + t.summary : ''}` }))
      )
    )
  );
  if (!data.messages.length) chat.append(el('div', { class: 'muted', text: '這個 session 還沒有對話。' }));
  if (atBottom) chat.scrollTop = chat.scrollHeight;
}

// ---- 輸入 ----
function toWorld(e) {
  const r = canvas.getBoundingClientRect();
  return [(e.clientX - r.left - state.cam.x) / state.zoom, (e.clientY - r.top - state.cam.y) / state.zoom];
}

function pick(e) {
  const pt = toWorld(e);
  for (let i = hits.npcs.length - 1; i >= 0; i--) {
    const n = hits.npcs[i];
    if (Math.hypot(pt[0] - n.x, pt[1] - n.y) < 11) return { npc: n.id };
  }
  for (let i = hits.buildings.length - 1; i >= 0; i--) {
    if (pointInPoly(pt, hits.buildings[i].hull)) return { building: hits.buildings[i].id };
  }
  return null;
}

let drag = null;
canvas.addEventListener('pointerdown', (e) => {
  drag = { x: e.clientX, y: e.clientY, cx: state.cam.x, cy: state.cam.y, moved: false };
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointermove', (e) => {
  if (drag) {
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (Math.hypot(dx, dy) > 4) drag.moved = true;
    if (drag.moved) {
      state.cam.x = drag.cx + dx;
      state.cam.y = drag.cy + dy;
      canvas.classList.add('dragging');
    }
    return;
  }
  const hit = pick(e);
  state.hoverBuilding = hit && hit.building ? hit.building : null;
  canvas.classList.toggle('pointing', !!hit);
});
canvas.addEventListener('pointerup', (e) => {
  const wasDrag = drag && drag.moved;
  drag = null;
  canvas.classList.remove('dragging');
  if (wasDrag) return;
  const hit = pick(e);
  if (!hit) return closeInspector();
  if (hit.npc) {
    const npc = npcMap.get(hit.npc);
    if (npc) showSession(npc.agent.projectId, npc.agent);
  } else if (hit.building === '__palace__') showPalace();
  else {
    const p = state.projects.find((x) => x.id === hit.building);
    if (p) showProject(p);
  }
});
canvas.addEventListener('pointercancel', () => {
  drag = null;
  canvas.classList.remove('dragging');
});
canvas.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    const r = canvas.getBoundingClientRect();
    const mx = e.clientX - r.left;
    const my = e.clientY - r.top;
    const z = Math.max(0.35, Math.min(3, state.zoom * Math.exp(-e.deltaY * 0.0012)));
    state.cam.x = mx - ((mx - state.cam.x) / state.zoom) * z;
    state.cam.y = my - ((my - state.cam.y) / state.zoom) * z;
    state.zoom = z;
  },
  { passive: false }
);

$('close-inspector').addEventListener('click', closeInspector);
$('daynight').addEventListener('click', () => {
  nightMode = { auto: 'day', day: 'night', night: 'auto' }[nightMode];
  $('daynight').textContent = '時間：' + { auto: '自動', day: '白天', night: '夜晚' }[nightMode];
});

function nightFactor() {
  if (nightMode === 'day') return 0;
  if (nightMode === 'night') return 1;
  const d = new Date();
  const h = d.getHours() + d.getMinutes() / 60;
  if (h >= 7 && h < 17) return 0;
  if (h >= 17 && h < 20) return (h - 17) / 3;
  if (h >= 5 && h < 7) return 1 - (h - 5) / 2;
  return 1;
}

function resize() {
  state.dpr = window.devicePixelRatio || 1;
  state.width = window.innerWidth;
  state.height = window.innerHeight;
  canvas.width = Math.round(state.width * state.dpr);
  canvas.height = Math.round(state.height * state.dpr);
}
window.addEventListener('resize', resize);
resize();

// ---- 主迴圈 ----
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  state.time = now;
  state.night = nightFactor();
  const env = {
    night: state.night > 0.6,
    petitioners,
    palace: state.layout.palace,
    min: state.layout.min,
    max: state.layout.max,
  };
  for (const p of state.projects) p.sleepers = 0;
  for (const npc of state.npcs) {
    npc.update(dt, now, npc.lot, env);
    if (npc.hidden) {
      const p = state.projects.find((x) => x.id === npc.agent.projectId);
      if (p) p.sleepers++;
    }
  }
  hits = render(ctx, state);
  requestAnimationFrame(frame);
}

// 給測試與除錯用：目前畫面上各元素的螢幕座標
window.__matrix = {
  state,
  screenOf(wx, wy) {
    const p = iso(wx, wy);
    return [p.x * state.zoom + state.cam.x, p.y * state.zoom + state.cam.y];
  },
  hits: () => hits,
};

pollCity();
pollApprovals();
setInterval(pollCity, 3000);
setInterval(pollApprovals, 1500);
setInterval(() => refreshChat(false), 3000);
requestAnimationFrame(frame);
