import { buildLayout, iso, rotate } from './city.js';
import { Npc } from './npc.js';
import { render, pointInPoly } from './render.js';
import { t, has, lang, toggleLang } from './i18n.js';

const canvas = document.getElementById('city');
const ctx = canvas.getContext('2d');
const $ = (id) => document.getElementById(id);

const state = {
  projects: [],
  layout: buildLayout([]),
  npcs: [],
  cam: { x: 0, y: 0 },
  zoom: 1,
  rot: 0,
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
let sources = [];
let demolished = [];
let approvals = [];
let petitioners = new Set();
let hits = { buildings: [], npcs: [] };
let nightMode = 'auto';
let layoutKey = '';
let centered = false;
let openSession = null; // { key, lastActive }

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
  if (s < 60) return t('ago.now');
  if (s < 3600) return t('ago.min', Math.floor(s / 60));
  if (s < 86400) return t('ago.hour', Math.floor(s / 3600));
  return t('ago.day', Math.floor(s / 86400));
}

function size(bytes) {
  return bytes > 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`;
}

function titleOf(s) {
  return s.title || t('session.untitled');
}

// ---- 資料同步 ----
async function getJson(url, options) {
  const res = await fetch(url, options);
  if (res.status === 401) location.reload(); // 區域網路模式的登入過期了
  if (!res.ok) throw new Error(res.status);
  return res.json();
}

function postJson(url, body) {
  return getJson(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch((e) => {
    // 從區域網路連進來的裝置只能看
    if (e.message === '403') alert(t('readonly'));
    throw e;
  });
}

async function pollCity() {
  try {
    const city = await getJson('/api/city');
    const key = city.projects.map((p) => p.id + ':' + p.slot).join('|');
    if (key !== layoutKey) {
      layoutKey = key;
      state.layout = buildLayout(city.projects);
    }
    agents = city.agents;
    sources = city.sources || [];
    demolished = city.demolished || [];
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
      alive.add(a.key);
      let npc = npcMap.get(a.key);
      if (!npc) npcMap.set(a.key, (npc = new Npc(a, lot)));
      npc.agent = a;
      npc.lot = lot;
    }
    for (const id of [...npcMap.keys()]) if (!alive.has(id)) npcMap.delete(id);
    state.npcs = [...npcMap.values()];

    const working = agents.filter((a) => a.status === 'working').length;
    $('stats').replaceChildren(
      t('stats.projects') + ' ', el('b', { text: city.projects.length }),
      '　' + t('stats.residents') + ' ', el('b', { text: agents.length }),
      '　' + t('stats.working') + ' ', el('b', { text: working }),
      city.demo ? '　' + t('stats.demo') : ''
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
    $('stats').textContent = t('stats.offline');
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

function findAgent(sessionId) {
  return agents.find((a) => a.id === sessionId) || null;
}

function updatePetitioners() {
  petitioners = new Set();
  for (const a of approvals) {
    const agent = findAgent(a.sessionId);
    if (agent && npcMap.has(agent.key)) petitioners.add(agent.key);
  }
  state.pending = approvals.length;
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
      el('div', { class: 'muted', text: t('desk.empty') }),
      el('details', {}, el('summary', { text: t('desk.helpQ') }), el('div', { class: 'muted', text: t('desk.helpA') }))
    );
    return;
  }
  box.replaceChildren(
    ...approvals.map((a) => {
      const agent = findAgent(a.sessionId);
      const send = (decision) =>
        postJson('/api/approvals/' + a.id, { decision })
          .catch(() => {})
          .then(pollApprovals);
      return el(
        'div',
        { class: 'card' },
        el('div', {}, el('b', { text: agent ? agent.projectName : a.cwd || t('desk.unknown') })),
        agent ? el('div', { class: 'muted', text: titleOf(agent) }) : null,
        el('div', { class: 'row' }, el('span', { class: 'chip', text: t('desk.wants', a.toolName) }), el('span', { class: 'muted', text: ago(a.createdAt) })),
        a.input && a.input !== '{}' ? el('pre', { text: a.input }) : null,
        el(
          'div',
          { class: 'actions' },
          el('button', { class: 'allow', type: 'button', text: t('desk.allow'), onclick: () => send('allow') }),
          el('button', { class: 'deny', type: 'button', text: t('desk.deny'), onclick: () => send('deny') })
        ),
        agent ? el('button', { class: 'session', type: 'button', style: 'margin:8px 0 0', text: t('desk.view'), onclick: () => showSession(agent.projectId, agent) }) : null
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

function sessionButton(projectId, s, prefix = '') {
  return el(
    'button',
    { class: 'session', type: 'button', onclick: () => showSession(projectId, s) },
    el('span', { class: 'title', text: prefix + titleOf(s) }),
    el('span', { class: 'muted', text: `${s.agent} · ${t('status.' + s.status)} · ${ago(s.lastActive)}` })
  );
}

function pencilIcon() {
  const span = document.createElement('span');
  span.innerHTML =
    '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11.2 2.3l2.5 2.5-8 8-3.2.7.7-3.2z"/><path d="M9.6 3.9l2.5 2.5"/></svg>';
  return span.firstChild;
}

// 建築名稱加上旁邊的筆：按下去直接在原地改名，Enter 儲存、Esc 取消
function titleRow(p) {
  const row = el('div', { class: 'title-row' });
  const show = () =>
    row.replaceChildren(
      el('h3', { text: p.name }),
      el('button', { class: 'icon', type: 'button', title: t('project.rename'), 'aria-label': t('project.rename'), onclick: edit }, pencilIcon())
    );
  const edit = () => {
    const input = el('input', {
      class: 'rename',
      type: 'text',
      maxlength: '40',
      value: p.named === 'custom' ? p.name : '',
      placeholder: p.name,
      title: t('project.renameKeys'),
      'aria-label': t('project.rename'),
    });
    let done = false;
    const finish = async (save) => {
      if (done) return;
      done = true;
      if (!save) return show();
      try {
        await postJson('/api/project/name', { id: p.id, name: input.value });
      } catch {
        return show();
      }
      await pollCity();
      const fresh = state.projects.find((x) => x.id === p.id);
      if (fresh) showProject(fresh);
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') finish(true);
      else if (e.key === 'Escape') {
        e.stopPropagation();
        finish(false);
      }
    });
    input.addEventListener('blur', () => finish(false));
    row.replaceChildren(input, el('span', { class: 'muted', text: t('project.renameKeys') }));
    input.focus();
  };
  show();
  return row;
}

// 太長的路徑只顯示頭尾，點一下展開
function shortPath(p) {
  if (p.length <= 40) return p;
  const sep = p.includes('\\') ? '\\' : '/';
  const parts = p.split(/[\\/]/).filter(Boolean);
  if (parts.length < 3) return p.slice(0, 18) + '…' + p.slice(-18);
  let tail = parts.slice(-2).join(sep);
  if (tail.length > 30) tail = parts[parts.length - 1];
  if (tail.length > 30) tail = '…' + tail.slice(-28);
  return (p.startsWith('/') ? '/' : '') + parts[0] + sep + '…' + sep + tail;
}

function pathLine(p) {
  if (!p) return null;
  const short = shortPath(p);
  if (short === p) return el('div', { class: 'muted', text: p });
  let open = false;
  const node = el('button', { class: 'path', type: 'button' });
  const draw = () => {
    node.textContent = open ? p : short;
    node.title = t(open ? 'path.collapse' : 'path.expand');
    node.setAttribute('aria-expanded', String(open));
  };
  node.addEventListener('click', () => {
    open = !open;
    draw();
  });
  draw();
  return node;
}

// 拆除要按兩次：第一次只是問，第二次才真的拆
function demolishZone(p) {
  const wrap = el('div', { class: 'danger-zone' });
  const idle = () =>
    wrap.replaceChildren(
      el('button', { class: 'demolish', type: 'button', text: t('demolish.button'), onclick: ask }),
      el('div', { class: 'muted', text: t('demolish.note') })
    );
  const ask = () =>
    wrap.replaceChildren(
      el('div', { text: t('demolish.confirm', p.name) }),
      el(
        'div',
        { class: 'actions' },
        el('button', {
          class: 'deny',
          type: 'button',
          text: t('demolish.yes'),
          onclick: async () => {
            await postJson('/api/project/archive', { id: p.id, archived: true }).catch(() => {});
            closeInspector();
            await pollCity();
          },
        }),
        el('button', { type: 'button', text: t('demolish.no'), onclick: idle })
      )
    );
  idle();
  return wrap;
}

function showProject(p) {
  openSession = null;
  state.selectedBuilding = p.id;
  state.selectedNpc = null;
  openInspector(
    titleRow(p),
    pathLine(p.cwd),
    p.named === 'title' ? el('div', { class: 'muted', text: t('project.autoNamed') }) : null,
    el(
      'div',
      { class: 'row' },
      el('span', { class: 'chip', text: t('tier.' + p.tier) }),
      el('span', { class: 'chip', text: t('project.sessions', p.sessionCount) }),
      el('span', { class: 'chip', text: size(p.bytes) }),
      p.workingCount ? el('span', { class: 'chip working', text: t('project.working', p.workingCount) }) : null
    ),
    el('div', { class: 'row' }, ...p.agents.map((a) => el('span', { class: 'chip', text: a }))),
    el('div', { class: 'muted', text: t('project.last', ago(p.lastActive)) }),
    el('h2', { style: 'margin-top:14px', text: t('project.residents') }),
    el('div', {}, ...p.sessions.map((s) => sessionButton(p.id, s))),
    p.sessionCount > p.sessions.length ? el('div', { class: 'muted', text: t('project.more', p.sessions.length) }) : null,
    demolishZone(p)
  );
}

function showPalace() {
  openSession = null;
  state.selectedBuilding = '__palace__';
  state.selectedNpc = null;
  const working = agents.filter((a) => a.status === 'working');
  const active = sources.filter((s) => s.sessions > 0);
  openInspector(
    el('h3', { text: t('hall.name') }),
    el('div', { class: 'muted', text: t('hall.desc') }),
    el(
      'div',
      { class: 'row' },
      el('span', { class: 'chip', text: t('hall.buildings', state.projects.length) }),
      el('span', { class: 'chip', text: t('hall.residents', agents.length) }),
      el('span', { class: 'chip', text: t('hall.pending', approvals.length) })
    ),
    el('h2', { style: 'margin-top:14px', text: t('hall.sources') }),
    el('div', { class: 'row' }, ...active.map((s) => el('span', { class: 'chip', text: t('hall.sourceCount', s.label, s.sessions) }))),
    el('h2', { style: 'margin-top:14px', text: t('hall.working') }),
    working.length
      ? el('div', {}, ...working.map((a) => sessionButton(a.projectId, a, a.projectName + '｜')))
      : el('div', { class: 'muted', text: t('hall.none') }),
    demolished.length ? el('h2', { style: 'margin-top:14px', text: t('hall.demolished') }) : null,
    ...demolished.map((d) =>
      el(
        'div',
        { class: 'rebuild' },
        el('div', {}, el('div', { class: 'title', text: d.name }), el('div', { class: 'muted', text: t('tier.' + d.tier) + ' · ' + ago(d.archivedAt) })),
        el('button', {
          type: 'button',
          text: t('hall.rebuild'),
          onclick: async () => {
            await postJson('/api/project/archive', { id: d.id, archived: false }).catch(() => {});
            await pollCity();
            showPalace();
          },
        })
      )
    )
  );
}

function agentKind(s) {
  const via = s.entrypoint ? (has('via.' + s.entrypoint) ? t('via.' + s.entrypoint) : s.entrypoint) : null;
  return [s.agent, s.model, via].filter(Boolean).join(' · ');
}

async function showSession(projectId, s) {
  const project = state.projects.find((p) => p.id === projectId);
  state.selectedBuilding = projectId;
  state.selectedNpc = s.key;
  openSession = { key: s.key, lastActive: 0 };
  const npc = npcMap.get(s.key);
  const act = s.activity && s.activity.kind === 'tool' ? t('session.lastTool', s.activity.name) + (s.activity.detail ? '：' + s.activity.detail : '') : null;
  openInspector(
    el('h3', { text: titleOf(s) }),
    el('div', { class: 'muted', text: agentKind(s) }),
    el(
      'div',
      { class: 'row' },
      el('span', { class: 'chip ' + s.status, text: npc ? npc.statusText() : t('status.' + s.status) }),
      el('span', { class: 'chip', text: ago(s.lastActive) }),
      project ? el('button', { type: 'button', text: '← ' + project.name, onclick: () => showProject(project) }) : null
    ),
    act ? el('div', { class: 'muted', text: act }) : null,
    el('div', { id: 'chat' }, el('div', { class: 'muted', text: t('session.loading') }))
  );
  await refreshChat(true);
}

async function refreshChat(first) {
  if (!openSession) return;
  const want = openSession;
  let data;
  try {
    data = await getJson('/api/session?key=' + encodeURIComponent(want.key));
  } catch {
    return;
  }
  const chat = $('chat');
  if (openSession !== want || !chat) return;
  if (!first && data.lastActive === want.lastActive) return;
  want.lastActive = data.lastActive;
  const atBottom = first || chat.scrollHeight - chat.scrollTop - chat.clientHeight < 40;
  chat.replaceChildren(
    ...(data.truncated ? [el('div', { class: 'muted', text: t('session.recent') })] : []),
    ...data.messages.map((m) =>
      el(
        'div',
        { class: 'msg ' + m.role },
        el('div', { class: 'who', text: (m.role === 'user' ? t('session.you') : t('session.agent')) + (m.time ? ' · ' + new Date(m.time).toLocaleTimeString() : '') }),
        m.text ? el('div', { class: 'bubble', text: m.text }) : null,
        ...m.tools.map((x) => el('div', { class: 'tool', text: `▸ ${x.name}${x.summary ? '  ' + x.summary : ''}` }))
      )
    )
  );
  if (!data.messages.length) chat.append(el('div', { class: 'muted', text: t('session.empty') }));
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

// 旋轉地圖：以市政府為軸轉 90 度，畫面中央看到的地方保持不動
function rotateMap(dir) {
  const cx = (state.width / 2 - state.cam.x) / state.zoom;
  const cy = (state.height / 2 - state.cam.y) / state.zoom;
  const a = cx / 32;
  const b = cy / 16;
  const view = rotate((a + b) / 2, (b - a) / 2, dir);
  state.rot = (state.rot + dir + 4) % 4;
  const p = iso(view.x, view.y);
  state.cam.x = state.width / 2 - p.x * state.zoom;
  state.cam.y = state.height / 2 - p.y * state.zoom;
}

window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === 'q' || e.key === 'Q') rotateMap(-1);
  else if (e.key === 'e' || e.key === 'E') rotateMap(1);
  else if (e.key === 'Escape') closeInspector();
});

function updateTimeButton() {
  $('daynight').textContent = t('time.label', t('time.' + nightMode));
}

$('rotate-left').addEventListener('click', () => rotateMap(-1));
$('rotate-right').addEventListener('click', () => rotateMap(1));
$('lang').addEventListener('click', toggleLang);
$('close-inspector').addEventListener('click', closeInspector);
$('daynight').addEventListener('click', () => {
  nightMode = { auto: 'day', day: 'night', night: 'auto' }[nightMode];
  updateTimeButton();
});

// 靜態文字
document.documentElement.lang = lang === 'zh' ? 'zh-Hant' : 'en';
$('desk-title').textContent = t('desk.title');
$('hint').textContent = t('hint');
$('lang').textContent = t('lang.switch');
$('rotate-left').title = t('rotate.left');
$('rotate-right').title = t('rotate.right');
$('rotate-left').setAttribute('aria-label', t('rotate.left'));
$('rotate-right').setAttribute('aria-label', t('rotate.right'));
$('daynight').title = t('time.tip');
$('close-inspector').setAttribute('aria-label', t('close'));
updateTimeButton();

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

// 給測試與除錯用
window.__matrix = { state, hits: () => hits, rotateMap };

pollCity();
pollApprovals();
setInterval(pollCity, 3000);
setInterval(pollApprovals, 1500);
setInterval(() => refreshChat(false), 3000);
requestAnimationFrame(frame);
