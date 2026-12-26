import { buildLayout, iso, rotate, wealthOf, decayOf, lookOf } from './city.js';
import { Npc } from './npc.js';
import { render, pointInPoly } from './render.js';
import { t, has, lang, toggleLang } from './i18n.js';
import { markdown } from './markdown.js';
import { drawInterior, interiorHeight, roomAt } from './interior.js';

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
  backdrop: localStorage.getItem('matrix.backdrop') === 'sky' ? 'sky' : 'rain', // what is behind the city: code rain or the sky
  night: 0,
  time: 0,
  width: 0,
  height: 0,
  dpr: 1,
  hoverBuilding: null,
  selectedBuilding: null,
  selectedNpc: null,
  pending: 0,
  airport: false, // shown while a LAN device has control
  planes: [], // commands from a LAN device that arrive by air: rename, demolish, approval
  trains: [], // commands that arrive by rail: new tasks, stopping a task
  demolitions: [], // buildings being pulled down: { id, project, from, start }
};
const npcMap = new Map();
let agents = [];
let sources = [];
let demolished = [];
let approvals = [];
let jobs = [];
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

// ---- Data sync ----
async function getJson(url, options) {
  const res = await fetch(url, options);
  if (res.status === 401) location.reload(); // the LAN mode login has expired
  if (!res.ok) throw new Error(res.status);
  return res.json();
}

function postJson(url, body) {
  return getJson(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch((e) => {
    // Devices connected over the LAN can only watch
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
    const before = new Map(state.projects.map((p) => [p.id, p]));
    agents = city.agents;
    sources = city.sources || [];
    demolished = city.demolished || [];
    state.projects = city.projects.map((p) => ({
      ...p,
      lot: state.layout.lots.get(p.id),
      workingCount: p.sessions.filter((s) => s.status === 'working').length,
      sleepers: 0,
    }));

    // A building that was just demolished stays on screen until a crew has pulled it down
    state.demolitions = state.demolitions.filter((d) => !state.layout.lots.has(d.id));
    const gone = demolished.filter((d) => before.has(d.id) && !state.layout.lots.has(d.id) && !state.demolitions.some((x) => x.id === d.id));
    if (gone.length) {
      await pollRemote(); // a remote command has a plane on its way: the crew sets off when it has landed
      for (const d of gone) {
        const plane = state.airport ? state.planes.find((p) => p.kind === 'demolish' && !p.used && state.time - p.t0 < 8000) : null;
        if (plane) plane.used = true;
        state.demolitions.push({ id: d.id, project: before.get(d.id), from: plane ? 'airport' : 'hall', start: plane ? plane.t0 + 6200 : state.time });
      }
    }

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
      // Start with the whole city fitted exactly into the view
      const span = (state.layout.max - state.layout.min + 1) * 64;
      state.zoom = Math.max(0.5, Math.min(1.8, Math.min(state.width / span, (state.height - 120) / (span / 2 + 200))));
      state.cam.x = state.width / 2;
      state.cam.y = state.height / 2 - 16 * state.zoom;
    }
    updatePetitioners();
    renderChiefs();
    renderJobs();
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

// Why a resident is waiting at City Hall, strongest reason first:
// a pending approval, a task from the mayor that failed, an error, or a question it asked.
function updatePetitioners() {
  const reasons = new Map();
  const add = (key, reason) => {
    if (key && npcMap.has(key) && !reasons.has(key)) reasons.set(key, reason);
  };
  for (const a of approvals) {
    const agent = findAgent(a.sessionId);
    if (agent) add(agent.key, 'approval');
  }
  // Only the newest task of a conversation counts: once a later one is running or done, the old failure is over
  const newest = new Map();
  for (const j of jobs) if (j.sessionKey && (!newest.has(j.sessionKey) || newest.get(j.sessionKey).startedAt < j.startedAt)) newest.set(j.sessionKey, j);
  const busy = new Set();
  for (const j of newest.values()) {
    if (j.status === 'failed' && !j.dismissed && Date.now() - j.endedAt < 30 * 60 * 1000) add(j.sessionKey, 'error');
    else if (j.status === 'running') busy.add(j.sessionKey);
  }
  for (const a of agents) if (a.attention && !a.parent && !busy.has(a.key)) add(a.key, a.attention);
  petitioners = new Set(reasons.keys());
  for (const [key, npc] of npcMap) npc.reason = reasons.get(key) || null;
  state.pending = approvals.length;
  refreshSessionHead();
}

// Tell a resident that is waiting at City Hall to go home. It comes back if the agent asks something new.
function homeButton(key) {
  return el('button', {
    class: 'go-home',
    type: 'button',
    text: t('home.send'),
    title: t('home.tip'),
    onclick: async (e) => {
      e.stopPropagation();
      const button = e.currentTarget;
      button.disabled = true;
      try {
        await postJson('/api/agent/home', { key });
      } catch {
        button.disabled = false;
        return;
      }
      await Promise.all([pollCity(), pollJobs()]);
      if (state.selectedBuilding === '__palace__') showPalace();
    },
  });
}

// The status line of the open conversation is redrawn as things change, so it never shows an old error
function refreshSessionHead() {
  const head = $('session-head');
  if (!head || !openSession) return;
  let project = null;
  let s = null;
  for (const p of state.projects) {
    const hit = p.sessions.find((x) => x.key === openSession.key);
    if (hit) [project, s] = [p, hit];
  }
  if (!s) return;
  const npc = npcMap.get(s.key);
  const status = npc ? npc.statusText() : t('status.' + s.status);
  const act = s.activity && s.activity.kind === 'tool' ? t('session.lastTool', s.activity.name) + (s.activity.detail ? '：' + s.activity.detail : '') : null;
  const reason = npc && npc.reason && npc.reason !== 'approval' ? npc.reason : null;
  const key = [s.status, status, ago(s.lastActive), act, reason, project.name].join('|');
  if (head.dataset.key === key) return;
  head.dataset.key = key;
  head.replaceChildren(
    ...[
      el(
        'div',
        { class: 'row' },
        el('span', { class: 'chip ' + s.status, text: status }),
        el('span', { class: 'chip', text: ago(s.lastActive) }),
        el('button', { type: 'button', text: '← ' + project.name, onclick: () => showProject(project) })
      ),
      act ? el('div', { class: 'muted', text: act }) : null,
      reason ? el('div', { class: 'notice ' + reason }, t('attention.' + reason), homeButton(s.key)) : null,
    ].filter(Boolean)
  );
}

// ---- Chiefs ----
// Under the mayor there is one chief per platform. Each has a default face in the platform's colour;
// the mayor can replace it with a picture, which is shrunk in the browser and kept by the server, so every device shows the same faces.
const CHIEF_COLORS = { claude: '#d9825b', codex: '#2fa58a', gemini: '#4f8fe8', ingest: '#8a93a6' };
let chiefsKey = null;
let chiefFaces = {}; // platform id -> version of its picture on the server
const chiefPicture = (id) => (chiefFaces[id] ? '/api/chief/' + id + '.jpg?v=' + chiefFaces[id] : null);

async function pollChiefs() {
  try {
    chiefFaces = (await getJson('/api/chiefs')).chiefs || {};
  } catch {
    return;
  }
  renderChiefs();
}

// image: a File to use, or null to go back to the default face
async function setChiefPicture(id, file) {
  let image = null;
  if (file) {
    try {
      const bmp = await createImageBitmap(file);
      const side = Math.min(bmp.width, bmp.height);
      const c = document.createElement('canvas');
      c.width = c.height = 128;
      c.getContext('2d').drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, 128, 128);
      image = c.toDataURL('image/jpeg', 0.85);
    } catch {
      return; // not an image
    }
  }
  await postJson('/api/chief', { id, image }).catch(() => {});
  pollChiefs();
}

function renderChiefs() {
  const count = (id, working) => agents.filter((a) => a.provider === id && (!working || a.status === 'working')).length;
  const key = sources.map((s) => s.id + ':' + count(s.id, true) + ':' + count(s.id)).join('|') + '|' + JSON.stringify(chiefFaces);
  if (key === chiefsKey) return;
  chiefsKey = key;
  $('chiefs').replaceChildren(
    ...sources.map((s) => {
      const picture = chiefPicture(s.id);
      const input = el('input', { type: 'file', accept: 'image/*', hidden: '' });
      input.addEventListener('change', () => input.files[0] && setChiefPicture(s.id, input.files[0]));
      const face = el('button', { class: 'face', type: 'button', title: t('chiefs.upload', s.label), 'aria-label': t('chiefs.upload', s.label), onclick: () => input.click() });
      face.style.background = CHIEF_COLORS[s.id] || '#8a93a6';
      if (picture) face.append(el('img', { src: picture, alt: '' }));
      else face.textContent = s.label.slice(0, 1).toUpperCase();
      return el(
        'div',
        { class: 'chief' + (count(s.id, true) ? ' busy' : '') },
        face,
        input,
        picture
          ? el('button', {
              class: 'reset',
              type: 'button',
              title: t('chiefs.reset'),
              'aria-label': t('chiefs.reset'),
              text: '×',
              onclick: () => setChiefPicture(s.id, null),
            })
          : null,
        el('b', { text: s.label }),
        t('chiefs.count', count(s.id, true), count(s.id))
      );
    })
  );
}

// ---- Remote control ----
// A LAN device asks for control; the person at the host allows it on the mayor's desk. While any device
// has control the city has an airport, and every command it sends arrives there by plane.
let remote = { you: { local: true, control: 'local' }, active: 0, devices: [], events: [] };
let lastEvent = -1;
let remoteKey = null;
async function pollRemote() {
  try {
    remote = await getJson('/api/remote');
  } catch {
    return;
  }
  state.airport = remote.active > 0;
  const newest = remote.events.reduce((m, e) => Math.max(m, e.id), 0);
  if (lastEvent < 0) lastEvent = newest; // commands from before this page was opened do not replay
  state.planes = state.planes.filter((p) => state.time - p.t0 < 13000);
  state.trains = state.trains.filter((p) => state.time - p.t0 < 12000);
  for (const e of remote.events) {
    if (e.id <= lastEvent) continue;
    const byRail = e.kind === 'send' || e.kind === 'stop';
    const list = byRail ? state.trains : state.planes;
    const after = list.reduce((m, p) => Math.max(m, p.t0 + (byRail ? 9000 : 2600)), state.time);
    list.push({ id: e.id, kind: e.kind, label: t('remote.kind.' + e.kind), t0: after });
  }
  lastEvent = Math.max(lastEvent, newest);
  renderRemote();
}

function renderRemote() {
  const key = remote.you.control + '|' + remote.devices.map((d) => d.id + d.status + d.commands).join(',');
  if (key === remoteKey) return;
  remoteKey = key;
  const button = $('remote-btn');
  button.hidden = remote.you.local;
  button.className = remote.you.control;
  button.textContent = t(remote.you.control === 'granted' ? 'remote.granted' : remote.you.control === 'pending' ? 'remote.pending' : 'remote.ask');
  const wrap = $('remote-wrap');
  wrap.hidden = !remote.devices.length;
  $('remote-title').textContent = t('remote.title');
  const decide = (id, decision) =>
    postJson('/api/remote/decide', { id, decision })
      .catch(() => {})
      .then(pollRemote);
  $('remote-devices').replaceChildren(
    ...remote.devices.map((d) =>
      el(
        'div',
        { class: 'card' },
        el('div', {}, el('b', { text: d.ip }), el('span', { class: 'muted', text: ' · ' + d.label })),
        el('div', { class: 'muted', text: d.status === 'pending' ? t('remote.wants') : t('remote.controls', d.commands) }),
        d.status === 'pending'
          ? el(
              'div',
              { class: 'actions' },
              el('button', { class: 'allow', type: 'button', text: t('remote.allow'), onclick: () => decide(d.id, 'allow') }),
              el('button', { class: 'deny', type: 'button', text: t('remote.deny'), onclick: () => decide(d.id, 'deny') })
            )
          : el('button', { class: 'deny', type: 'button', text: t('remote.revoke'), onclick: () => decide(d.id, 'revoke') })
      )
    )
  );
}
$('remote-btn').addEventListener('click', () => {
  if (remote.you.control !== 'none') return;
  getJson('/api/remote/request', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
    .catch(() => {})
    .then(pollRemote);
});

// ---- Mayor's desk ----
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

// ---- Tasks handed out ----
async function pollJobs() {
  try {
    const data = await getJson('/api/jobs');
    jobs = data.jobs;
    taskMode = data.mode || 'ask';
    slashCommands = data.commands || [];
    taskModels = data.models || [];
  } catch {
    return;
  }
  for (const j of jobs) {
    if (handedOut.has(j.id)) continue;
    const npc = j.sessionKey ? npcMap.get(j.sessionKey) : null;
    if (!jobsPrimed || j.status !== 'running') handedOut.add(j.id); // tasks from before this page opened are not replayed
    else if (npc && state.layout) {
      handedOut.add(j.id);
      npc.assign(state.layout.palace);
    }
  }
  jobsPrimed = true;
  updatePetitioners();
  renderJobs();
  // The task just sent from the open panel: say right there why it failed, so nobody has to look for it on the desk
  if (sentJob && sentJob.note.isConnected) {
    const j = jobs.find((x) => x.id === sentJob.id);
    if (j && j.status === 'failed') {
      sentJob.note.textContent = jobError(j);
      sentJob.note.className = 'notice error';
    }
    if (!j || j.status !== 'running') sentJob = null;
  } else sentJob = null;
}

let sentJob = null; // { id, note }
let slashCommands = []; // slash commands the agent can run from here, as it last reported them
let taskModels = []; // models a task may ask for
const chosenModel = () => {
  const m = localStorage.getItem('matrix.model') || '';
  return taskModels.includes(m) ? m : '';
};
let taskMode = 'ask'; // how much a task may do without asking; chosen on the host
const handedOut = new Set(); // tasks whose paper has been handed to a resident
let jobsPrimed = false;
const jobError = (j) => t(has('job.err.' + j.error) ? 'job.err.' + j.error : 'job.err.exit');

function jobSession(j) {
  const project = state.projects.find((p) => p.id === j.projectId);
  const session = project && j.sessionKey ? project.sessions.find((s) => s.key === j.sessionKey) : null;
  return session ? { project, session } : null;
}

let jobsKey = null;
function renderJobs() {
  const shown = jobs.slice(0, 8);
  const key = shown.map((j) => [j.id, j.status, j.activity, j.reply, j.denied, jobSession(j) ? 1 : 0].join(':')).join('|');
  if (key === jobsKey) return;
  jobsKey = key;
  $('jobs-wrap').hidden = shown.length === 0;
  $('jobs').replaceChildren(
    ...shown.map((j) => {
      const hit = jobSession(j);
      const tone = j.status === 'running' ? ' working' : j.status === 'failed' ? ' failed' : '';
      return el(
        'div',
        { class: 'card' },
        el('div', {}, el('b', { text: j.projectName })),
        el('div', { class: 'muted', text: j.prompt }),
        el(
          'div',
          { class: 'row' },
          el('span', { class: 'chip' + tone, text: t('job.' + j.status) }),
          j.status === 'running' && j.activity ? el('span', { class: 'chip', text: j.activity }) : null,
          el('span', { class: 'muted', text: new Date(j.startedAt).toLocaleTimeString() })
        ),
        j.status === 'failed' && j.error && has('job.err.' + j.error) ? el('div', { class: 'muted', text: t('job.err.' + j.error) }) : null,
        j.denied ? el('div', { class: 'muted', text: t('job.denied', j.denied) }) : null,
        j.reply && j.status !== 'running' ? el('pre', { text: j.reply }) : null,
        el(
          'div',
          { class: 'actions' },
          j.status === 'running'
            ? el('button', {
                class: 'deny',
                type: 'button',
                text: t('job.stop'),
                onclick: () =>
                  postJson('/api/jobs/' + j.id + '/stop', {})
                    .catch(() => {})
                    .then(pollJobs),
              })
            : null,
          hit ? el('button', { type: 'button', text: t('desk.view'), onclick: () => showSession(hit.project.id, hit.session) }) : null
        )
      );
    })
  );
}

// A picture for a task: shrunk in the browser so it is quick to send and cheap for the agent to read
async function shrinkPicture(file) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, 1568 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(bmp.width * k));
  c.height = Math.max(1, Math.round(bmp.height * k));
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.85);
}

// Input box for handing out a task. s is the session to continue; without s a new resident is sent to this building.
function composer(projectId, s) {
  if (s && s.parent) return el('div', { class: 'compose muted', text: t('sub.noSend') });
  if (s && s.provider !== 'claude') return el('div', { class: 'compose muted', text: t('send.unsupported', s.agent) });
  const home = state.projects.find((x) => x.id === projectId);
  if (home && home.folderGone) return el('div', { class: 'compose notice', text: t(home.remote ? 'send.folderRemote' : 'send.folderGone') });
  const input = el('textarea', { rows: '2', maxlength: '8000', placeholder: t(s ? 'send.placeholderReply' : 'send.placeholderNew'), title: t('send.keys') });
  const note = el('div', { class: 'muted', text: t('send.keys') });
  // The claude command was not signed in the last time a task was sent: every task fails until that is fixed, so say so before the next one
  const last = jobs.find((j) => j.status !== 'running');
  if (last && last.status === 'failed' && last.error === 'login') {
    note.textContent = jobError(last);
    note.className = 'notice error';
  }
  const button = el('button', { class: 'allow', type: 'button', text: t(s ? 'send.reply' : 'send.new') });
  // Pictures: paste one, or pick files
  let pictures = [];
  const thumbs = el('div', { class: 'thumbs' });
  const drawThumbs = () =>
    thumbs.replaceChildren(
      ...pictures.map((src, i) =>
        el('span', { class: 'thumb' }, el('img', { src, alt: '' }), el('button', { type: 'button', text: '×', title: t('send.removePicture'), onclick: () => (pictures.splice(i, 1), drawThumbs()) }))
      )
    );
  const addPictures = async (files) => {
    for (const f of files) {
      if (pictures.length >= 4) break;
      try {
        pictures.push(await shrinkPicture(f));
      } catch {}
    }
    drawThumbs();
  };
  const picker = el('input', { type: 'file', accept: 'image/*', multiple: '', hidden: '' });
  picker.addEventListener('change', () => {
    addPictures([...picker.files]);
    picker.value = '';
  });
  const attach = el('button', { class: 'attach', type: 'button', text: t('send.picture'), title: t('send.pictureTip'), onclick: () => picker.click() });
  input.addEventListener('paste', (e) => {
    const files = [...(e.clipboardData ? e.clipboardData.files : [])].filter((f) => f.type.startsWith('image/'));
    if (!files.length) return;
    e.preventDefault();
    addPictures(files);
  });
  // Model: the agent's own default, or one picked here (remembered in this browser)
  const model = el('select', { class: 'model', title: t('model.tip') }, el('option', { value: '', text: t('model.default') }), ...taskModels.map((m) => el('option', { value: m, text: m })));
  model.value = chosenModel();
  model.addEventListener('change', () => localStorage.setItem('matrix.model', model.value));
  // Slash commands: offer the ones the agent can run from here
  const hints = el('div', { class: 'hints' });
  input.addEventListener('input', () => {
    const m = input.value.match(/^\/([\w:-]*)$/);
    const typed = m ? m[1].toLowerCase() : '';
    // names that start with what was typed come first
    const found = m
      ? slashCommands
          .filter((c) => c.toLowerCase().includes(typed))
          .sort((a, b) => b.toLowerCase().startsWith(typed) - a.toLowerCase().startsWith(typed))
          .slice(0, 8)
      : [];
    hints.replaceChildren(
      ...found.map((c) =>
        el('button', { type: 'button', text: '/' + c, onclick: () => ((input.value = '/' + c + ' '), hints.replaceChildren(), input.focus()) })
      )
    );
  });
  const submit = async () => {
    if (button.disabled) return;
    button.disabled = true;
    try {
      const res = await fetch('/api/agent/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId, sessionKey: s ? s.key : null, prompt: input.value, images: pictures, model: model.value || null }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 403) note.textContent = t('readonly');
      else if (!res.ok) note.textContent = t(has('send.err.' + data.error) ? 'send.err.' + data.error : 'send.err.unknown');
      else {
        input.value = '';
        pictures = [];
        drawThumbs();
        hints.replaceChildren();
        note.className = 'muted';
        note.textContent = t('send.sent');
        if (data.job) sentJob = { id: data.job.id, note };
        pollJobs();
      }
    } catch {
      note.textContent = t('send.err.offline');
    }
    button.disabled = false;
  };
  button.addEventListener('click', submit);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) submit();
  });
  return el('div', { class: 'compose' }, hints, thumbs, input, picker, el('div', { class: 'compose-row' }, note, model, attach, button), el('div', { class: 'muted mode', text: t('mode.' + taskMode) }));
}

// ---- Inspector panel ----
function openInspector(...nodes) {
  $('inspector-body').replaceChildren(...nodes.filter(Boolean));
  $('inspector').hidden = false;
  restoreInspector(); // its width is only known once it is shown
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
    { class: 'session' + (s.parent ? ' sub' : ''), type: 'button', onclick: () => showSession(projectId, s) },
    el('span', { class: 'title', text: prefix + titleOf(s) }),
    el('span', { class: 'muted', text: `${s.parent ? t('sub.kind') + (s.agentName ? ' ' + s.agentName : '') : s.agent} · ${t('status.' + s.status)} · ${ago(s.lastActive)}` })
  );
}

// ---- Inside a building ----
// The cutaway at the top of a building's panel: one room per resident, subagents beside the agent that sent them.
let interior = null; // { canvas, projectId }
const FALLBACK_LOOK = { shirt: '#8a93a6', hair: '#3a2f28', skin: '#e0ac69' };
function roomsOf(p) {
  const room = (s) => {
    const npc = npcMap.get(s.key) || FALLBACK_LOOK;
    return {
      key: s.key,
      title: titleOf(s),
      status: s.status,
      tool: s.status === 'working' && s.activity && s.activity.kind === 'tool' ? s.activity.name : null,
      shirt: npc.shirt,
      hair: npc.hair,
      skin: npc.skin,
    };
  };
  const subs = p.sessions.filter((s) => s.parent);
  return p.sessions
    .filter((s) => !s.parent)
    .slice(0, 6)
    .map((s) => ({ ...room(s), children: subs.filter((x) => x.parent === s.key).map(room) }));
}

function interiorView(p) {
  const canvas = el('canvas', { class: 'interior' });
  canvas.style.height = interiorHeight(roomsOf(p), 0) + 'px';
  canvas.addEventListener('click', (e) => {
    const now = state.projects.find((x) => x.id === p.id);
    if (!now) return;
    const r = canvas.getBoundingClientRect();
    const key = roomAt(canvas, roomsOf(now), e.clientX - r.left, e.clientY - r.top);
    const s = key && now.sessions.find((x) => x.key === key);
    if (s) showSession(now.id, s);
  });
  interior = { canvas, projectId: p.id };
  return canvas;
}

function drawInteriorView() {
  if (!interior) return;
  if (!interior.canvas.isConnected) return void (interior = null);
  const p = state.projects.find((x) => x.id === interior.projectId);
  if (!p) return;
  const rooms = roomsOf(p);
  const h = interiorHeight(rooms, interior.canvas.clientWidth) + 'px';
  if (interior.canvas.style.height !== h) interior.canvas.style.height = h;
  drawInterior(interior.canvas, rooms, state.time, state.night);
}

// Subagents are listed under the main agent that dispatched them
function familyOrder(sessions) {
  const out = [];
  const subs = sessions.filter((s) => s.parent);
  for (const s of sessions) {
    if (s.parent) continue;
    out.push(s, ...subs.filter((x) => x.parent === s.key));
  }
  out.push(...subs.filter((x) => !out.includes(x)));
  return out;
}

function pencilIcon() {
  const span = document.createElement('span');
  span.innerHTML =
    '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11.2 2.3l2.5 2.5-8 8-3.2.7.7-3.2z"/><path d="M9.6 3.9l2.5 2.5"/></svg>';
  return span.firstChild;
}

// Building name with a pencil beside it: click to rename in place, Enter saves, Esc cancels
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

// Overly long paths show only the head and tail; click to expand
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

// Demolishing takes two clicks: the first only asks, the second actually demolishes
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
      el('span', { class: 'chip', text: t('tier.' + lookOf(p)) }),
      el('span', { class: 'chip wealth', text: t('project.wealth', wealthOf(p).toLocaleString()) }),
      el('span', { class: 'chip', text: t('project.sessions', p.sessionCount) }),
      el('span', { class: 'chip', text: size(p.bytes) }),
      p.workingCount ? el('span', { class: 'chip working', text: t('project.working', p.workingCount) }) : null
    ),
    el('div', { class: 'row' }, ...p.agents.map((a) => el('span', { class: 'chip', text: a }))),
    el('div', { class: 'muted', text: t('project.last', ago(p.lastActive)) }),
    decayOf(p) ? el('div', { class: 'notice decay', text: t('decay.' + decayOf(p), Math.floor((Date.now() - p.lastActive) / 864e5)) }) : null,
    el('h2', { style: 'margin-top:14px', text: t('interior.title') }),
    interiorView(p),
    el('h2', { style: 'margin-top:14px', text: t('project.residents') }),
    el('div', {}, ...familyOrder(p.sessions).map((s) => sessionButton(p.id, s))),
    p.sessionCount > p.sessions.length ? el('div', { class: 'muted', text: t('project.more', p.sessions.length) }) : null,
    p.cwd ? el('h2', { style: 'margin-top:14px', text: t('send.newTitle') }) : null,
    p.cwd ? (p.folderGone ? el('div', { class: 'notice', text: t(p.remote ? 'send.folderRemote' : 'send.folderGone') }) : composer(p.id, null)) : null,
    demolishZone(p)
  );
}

function showPalace() {
  openSession = null;
  state.selectedBuilding = '__palace__';
  state.selectedNpc = null;
  const working = agents.filter((a) => a.status === 'working');
  const waiting = agents.filter((a) => petitioners.has(a.key));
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
    waiting.length ? el('h2', { style: 'margin-top:14px', text: t('hall.waiting') }) : null,
    waiting.length
      ? el(
          'div',
          {},
          ...waiting.map((a) =>
            el(
              'div',
              { class: 'waiting' },
              sessionButton(a.projectId, a, (npcMap.get(a.key).reason === 'question' ? '？ ' : '！ ') + a.projectName + '｜'),
              npcMap.get(a.key).reason === 'approval' ? null : homeButton(a.key)
            )
          )
        )
      : null,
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
  if (s.parent) return [t('sub.kind'), s.agentName, s.model].filter(Boolean).join(' · ');
  const via = s.entrypoint ? (has('via.' + s.entrypoint) ? t('via.' + s.entrypoint) : s.entrypoint) : null;
  return [s.agent, s.model, via].filter(Boolean).join(' · ');
}

async function showSession(projectId, s) {
  const project = state.projects.find((p) => p.id === projectId);
  state.selectedBuilding = projectId;
  state.selectedNpc = s.key;
  openSession = { key: s.key, lastActive: 0 };
  const npc = npcMap.get(s.key);
  const parentSession = s.parent && project ? project.sessions.find((x) => x.key === s.parent) : null;
  openInspector(
    el('h3', { text: titleOf(s) }),
    el('div', { class: 'muted', text: agentKind(s) }),
    el('div', { id: 'session-head' }),
    parentSession ? el('button', { class: 'session', type: 'button', onclick: () => showSession(projectId, parentSession) }, el('span', { class: 'title', text: t('sub.of', titleOf(parentSession)) })) : null,
    el('div', { id: 'chat' }, el('div', { class: 'muted', text: t('session.loading') })),
    composer(projectId, s)
  );
  refreshSessionHead();
  await refreshChat(true);
}

// What one message shows: its text, the pictures that came with it, and the choices the agent offered (as buttons)
function bubbleOf(m, last, key) {
  let text = m.text || '';
  let ask = null;
  const hit = m.role !== 'user' && text.match(/```matrix-question\s*\n([\s\S]*?)```/);
  if (hit) {
    try {
      const q = JSON.parse(hit[1]);
      if (q && Array.isArray(q.options) && q.options.length) ask = { question: String(q.question || ''), options: q.options.slice(0, 6).map(String) };
    } catch {}
    if (ask) text = text.replace(hit[0], '').trim();
  }
  const out = [];
  if (text) out.push(el('div', { class: 'bubble md' }, markdown(text)));
  if (m.images) out.push(el('div', { class: 'tool', text: t('chat.pictures', m.images) }));
  if (ask) {
    const note = el('div', { class: 'muted' });
    const buttons = ask.options.map((o) => el('button', { type: 'button', text: o }));
    const answer = async (o) => {
      let project = null;
      for (const p of state.projects) if (p.sessions.some((x) => x.key === key)) project = p;
      if (!project) return;
      for (const b of buttons) b.disabled = true;
      try {
        const res = await fetch('/api/agent/send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ projectId: project.id, sessionKey: key, prompt: o, model: chosenModel() || null }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok) {
          note.textContent = t('ask.sent', o);
          pollJobs();
          return;
        }
        note.textContent = res.status === 403 ? t('readonly') : t(has('send.err.' + data.error) ? 'send.err.' + data.error : 'send.err.unknown');
      } catch {
        note.textContent = t('send.err.offline');
      }
      for (const b of buttons) b.disabled = false;
    };
    buttons.forEach((b, i) => {
      if (last) b.addEventListener('click', () => answer(ask.options[i]));
      else b.disabled = true; // an old question: already answered or moved on
    });
    out.push(el('div', { class: 'ask' }, ask.question ? el('div', { class: 'ask-q', text: ask.question }) : null, el('div', { class: 'ask-options' }, ...buttons), note));
  }
  return out;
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
    ...data.messages.map((m, i) =>
      el(
        'div',
        { class: 'msg ' + m.role },
        el('div', { class: 'who', text: (m.role === 'user' ? t('session.you') : t('session.agent')) + (m.time ? ' · ' + new Date(m.time).toLocaleTimeString() : '') }),
        ...bubbleOf(m, i === data.messages.length - 1, want.key),
        ...m.tools.map((x) => el('div', { class: 'tool', text: `▸ ${x.name}${x.summary ? '  ' + x.summary : ''}` }))
      )
    )
  );
  if (!data.messages.length) chat.append(el('div', { class: 'muted', text: t('session.empty') }));
  if (atBottom) chat.scrollTop = chat.scrollHeight;
}

// ---- Input ----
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

// Rotate the map: turn 90 degrees around City Hall, keeping the spot seen at the centre of the view in place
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

// Expand the panel to nearly full screen; click again to shrink it back
const EXPAND_ICON =
  '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.5 2.5h4v4M13.5 2.5L9 7M6.5 13.5h-4v-4M2.5 13.5L7 9"/></svg>';
const SHRINK_ICON =
  '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13 7H9V3M9 7l4.5-4.5M3 9h4v4M7 9l-4.5 4.5"/></svg>';
function setWide(wide) {
  $('inspector').classList.toggle('wide', wide);
  const button = $('expand-inspector');
  button.innerHTML = wide ? SHRINK_ICON : EXPAND_ICON;
  button.title = t(wide ? 'panel.shrink' : 'panel.expand');
  button.setAttribute('aria-label', button.title);
  button.setAttribute('aria-pressed', String(wide));
  const chat = $('chat');
  if (chat) chat.scrollTop = chat.scrollHeight;
}
// Panels can be dragged anywhere on screen by the strip at their top. The position is remembered per panel.
let topLayer = 2;
function makeDraggable(panel) {
  const grip = panel.querySelector('.grip');
  const sizer = panel.querySelector('.sizer');
  const store = 'matrix.panel.' + panel.id;
  const tall = panel.id === 'inspector'; // the inspector fills the height it is given; the desk only grows with its content
  grip.title = t('panel.drag');
  sizer.title = t('panel.resize');
  let box = null; // { left, top, w?, h? }: null while the panel sits in its default place
  try {
    const p = JSON.parse(localStorage.getItem(store));
    if (p && Number.isFinite(p.left) && Number.isFinite(p.top)) box = p;
  } catch {}
  // Put the panel where box says, kept on screen
  const apply = () => {
    if (!box) return;
    const W = window.innerWidth;
    const H = window.innerHeight;
    if (box.w) box.w = Math.max(220, Math.min(W, box.w));
    if (box.w) panel.style.width = box.w + 'px';
    const w = panel.offsetWidth || box.w || 300;
    box.left = Math.max(0, Math.min(W - w, box.left));
    box.top = Math.max(0, Math.min(H - 48, box.top));
    panel.style.left = box.left + 'px';
    panel.style.top = box.top + 'px';
    panel.style.right = 'auto';
    panel.style.bottom = 'auto';
    const room = H - box.top - 12;
    if (box.h) panel.style.height = Math.max(90, Math.min(room, box.h)) + 'px';
    else if (tall) panel.style.height = Math.min(H - 76, room) + 'px';
    panel.style.maxHeight = room + 'px';
  };
  const reset = () => {
    box = null;
    for (const k of ['left', 'top', 'right', 'bottom', 'width', 'height', 'maxHeight']) panel.style[k] = '';
    localStorage.removeItem(store);
  };
  const drag = (handle, move) => {
    let from = null;
    handle.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const r = panel.getBoundingClientRect();
      if (!box) box = { left: r.left, top: r.top };
      from = { x: e.clientX, y: e.clientY, left: r.left, top: r.top, w: r.width, h: r.height };
      handle.setPointerCapture(e.pointerId);
      panel.classList.add('dragging');
      panel.style.zIndex = String(++topLayer); // the panel being moved comes to the front
      e.preventDefault();
    });
    handle.addEventListener('pointermove', (e) => {
      if (!from) return;
      move(from, e.clientX - from.x, e.clientY - from.y);
      apply();
    });
    const end = () => {
      if (!from) return;
      from = null;
      panel.classList.remove('dragging');
      localStorage.setItem(store, JSON.stringify(box));
    };
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  };
  drag(grip, (from, dx, dy) => {
    box.left = from.left + dx;
    box.top = from.top + dy;
  });
  drag(sizer, (from, dx, dy) => {
    box.w = Math.min(window.innerWidth - box.left, from.w + dx);
    box.h = from.h + dy;
  });
  grip.addEventListener('dblclick', reset);
  window.addEventListener('resize', apply);
  apply();
  return apply;
}
makeDraggable($('desk'));
const restoreInspector = makeDraggable($('inspector'));

$('expand-inspector').addEventListener('click', () => setWide(!$('inspector').classList.contains('wide')));
setWide(false);
$('daynight').addEventListener('click', () => {
  nightMode = { auto: 'day', day: 'night', night: 'auto' }[nightMode];
  updateTimeButton();
});

const updateBackdropButton = () => ($('backdrop').textContent = t('backdrop.label', t('backdrop.' + state.backdrop)));
$('backdrop').addEventListener('click', () => {
  state.backdrop = state.backdrop === 'rain' ? 'sky' : 'rain';
  localStorage.setItem('matrix.backdrop', state.backdrop);
  updateBackdropButton();
});
updateBackdropButton();
$('backdrop').title = t('backdrop.tip');

// Static text
document.documentElement.lang = lang === 'zh' ? 'zh-Hant' : 'en';
$('desk-title').textContent = t('desk.title');
$('jobs-title').textContent = t('jobs.title');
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

// ---- Main loop ----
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
  state.demolitions = state.demolitions.filter((d) => !d.done && now - d.start < 120000);
  for (const p of state.projects) p.sleepers = 0;
  for (const npc of state.npcs) {
    npc.update(dt, now, npc.lot, env);
    if (npc.hidden && npc.mode === 'sleep') {
      const p = state.projects.find((x) => x.id === npc.agent.projectId);
      if (p) p.sleepers++;
    }
  }
  hits = render(ctx, state);
  drawInteriorView();
  requestAnimationFrame(frame);
}

// For testing and debugging
window.__matrix = { state, hits: () => hits, rotateMap };

pollCity();
pollApprovals();
setInterval(pollCity, 3000);
setInterval(pollApprovals, 1500);
pollJobs();
setInterval(pollJobs, 2000);
pollRemote();
setInterval(pollRemote, 2000);
pollChiefs();
setInterval(pollChiefs, 5000);
setInterval(() => refreshChat(false), 3000);
requestAnimationFrame(frame);
