'use strict';
// Matrix local server: serves the city data, conversation contents and the approval queue.
// Binds to 127.0.0.1 only by default. Set MATRIX_LAN=1 to open it to the local network;
// other devices then have to enter a password first, and can only watch: no approving, renaming or demolishing.
// Binds only to private-range addresses (192.168.x.x etc.), never 0.0.0.0, so it is not reachable from outside when the computer also has a public IP.

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');

const DEMO = process.env.MATRIX_DEMO === '1';
const source = DEMO ? require('./demo') : require('./city');
const dispatch = require('./dispatch');
const PORT = Number(process.env.MATRIX_PORT) || 4317;
const LAN = process.env.MATRIX_LAN === '1';
// LAN mode password: set it with MATRIX_PASSWORD, otherwise a random one is generated on every start
const PASSWORD = LAN ? process.env.MATRIX_PASSWORD || crypto.randomBytes(9).toString('base64url') : null;
const SESSION_MS = 12 * 60 * 60 * 1000;
// Lifetime of the "remember this device" cookie. Browsers accept about 400 days at most, so it is renewed every time the page is opened.
const DEVICE_MAX_AGE = 400 * 24 * 60 * 60;
const DEVICES_FILE = path.join(require('./util').HOME, 'devices.json');
const MAX_FAILS = 5;
const LOCK_MS = 5 * 60 * 1000;
const PUBLIC = path.join(__dirname, '..', 'public');
const APPROVAL_TIMEOUT_MS = 10 * 60 * 1000;
const MAX_BODY = 1024 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
};

// ---- Chiefs' pictures ----
// One small JPEG per platform, kept in Matrix's own folder so every device sees the same faces.
// The browser shrinks the picture before sending it; only a real, small JPEG is accepted.
const CHIEFS_DIR = path.join(require('./util').HOME, 'chiefs');
const CHIEF_ID = /^[a-z0-9_-]{1,32}$/;
const MAX_PICTURE = 96 * 1024;
const chiefFile = (id) => path.join(CHIEFS_DIR, id + '.jpg');

function listChiefs() {
  const out = {};
  try {
    for (const name of fs.readdirSync(CHIEFS_DIR)) {
      const m = name.match(/^([a-z0-9_-]{1,32})\.jpg$/);
      if (m) out[m[1]] = Math.round(fs.statSync(path.join(CHIEFS_DIR, name)).mtimeMs);
    }
  } catch {}
  return out;
}

// image: a JPEG data URL, or null to go back to the default face
function saveChief(id, image) {
  if (!CHIEF_ID.test(id)) return 'bad id';
  if (image === null) {
    try {
      fs.unlinkSync(chiefFile(id));
    } catch {}
    return null;
  }
  const m = typeof image === 'string' && image.match(/^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/);
  if (!m) return 'bad image';
  const data = Buffer.from(m[1], 'base64');
  if (data.length > MAX_PICTURE || data.length < 4 || data[0] !== 0xff || data[1] !== 0xd8 || data[2] !== 0xff) return 'bad image';
  fs.mkdirSync(CHIEFS_DIR, { recursive: true });
  fs.writeFileSync(chiefFile(id), data);
  return null;
}

// ---- Pictures attached to a task ----
// The page shrinks them first. Only a few real, small JPEG or PNG pictures are accepted; anything else refuses the whole task.
const MAX_SEND_BODY = 8 * 1024 * 1024;
function parseImages(list) {
  if (list == null) return [];
  if (!Array.isArray(list) || list.length > 4) return null;
  const out = [];
  for (const x of list) {
    const m = typeof x === 'string' && x.length < 2.5 * 1024 * 1024 && x.match(/^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/);
    if (!m) return null;
    const head = Buffer.from(m[2].slice(0, 16), 'base64');
    const real = m[1] === 'jpeg' ? head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff : head[0] === 0x89 && head.toString('latin1', 1, 4) === 'PNG';
    if (!real) return null;
    out.push({ media_type: 'image/' + m[1], data: m[2] });
  }
  return out;
}

// ---- Approval queue ----
// Requests sent in by the hook script wait here until the mayor approves or denies them on screen.
const approvals = new Map(); // id -> { info, finish }

function listApprovals() {
  return [...approvals.values()].map((a) => a.info);
}

function addApproval(payload, finish) {
  const id = crypto.randomUUID();
  const input = payload.tool_input && typeof payload.tool_input === 'object' ? payload.tool_input : {};
  let inputText = '';
  try {
    inputText = JSON.stringify(input, null, 2);
  } catch {
    inputText = '';
  }
  const info = {
    id,
    sessionId: typeof payload.session_id === 'string' ? payload.session_id : null,
    cwd: typeof payload.cwd === 'string' ? payload.cwd : null,
    toolName: typeof payload.tool_name === 'string' ? payload.tool_name : '(未知工具)',
    input: inputText.length > 4000 ? inputText.slice(0, 4000) + '\n…' : inputText,
    createdAt: Date.now(),
  };
  const timer = setTimeout(() => resolveApproval(id, { decision: 'pass' }), APPROVAL_TIMEOUT_MS);
  approvals.set(id, {
    info,
    finish: (result) => {
      clearTimeout(timer);
      finish(result);
    },
  });
  return id;
}

function resolveApproval(id, result) {
  const a = approvals.get(id);
  if (!a) return false;
  approvals.delete(id);
  a.finish(result);
  return true;
}

// ---- HTTP helpers ----
function sendJson(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
  res.end(data);
}

function readJson(req, max = MAX_BODY) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > max) {
        reject(new Error('too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

// Block requests coming from other websites (DNS rebinding, cross-site forms)
function isLocalRequest(req) {
  const host = String(req.headers.host || '');
  if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) return false;
  const origin = req.headers.origin;
  if (origin && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) return false;
  if (req.method === 'POST' && !String(req.headers['content-type'] || '').startsWith('application/json')) return false;
  return true;
}

// ---- LAN mode ----
function isLoopback(req) {
  const a = req.socket.remoteAddress || '';
  return a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';
}

// This computer's addresses in private ranges (10.x, 172.16–31.x, 192.168.x); public IPs and 169.254 do not count
function findLanAddresses() {
  const isPrivate = (a) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a);
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const i of list || []) if (i.family === 'IPv4' && !i.internal && isPrivate(i.address)) out.push(i.address);
  }
  return out;
}
const LAN_ADDRESSES = LAN ? findLanAddresses() : [];

// The Host of a remote request must be this computer's own IP (blocks DNS rebinding), and Origin must match Host
function isValidLanRequest(req) {
  const host = String(req.headers.host || '');
  const m = host.match(/^(\d+\.\d+\.\d+\.\d+)(:\d+)?$/);
  if (!m || !LAN_ADDRESSES.includes(m[1])) return false;
  const origin = req.headers.origin;
  if (origin && origin !== 'http://' + host) return false;
  if (req.method === 'POST' && !String(req.headers['content-type'] || '').startsWith('application/json')) return false;
  return true;
}

const sessions = new Map(); // token -> expiry time
const fails = new Map(); // ip -> { count, last, until }

// Remembered devices: only the hash of the token is stored, and it stays valid after a server restart or a password change. Delete devices.json and restart to revoke them all.
let devices = [];
try {
  const data = JSON.parse(fs.readFileSync(DEVICES_FILE, 'utf8'));
  if (Array.isArray(data)) devices = data.filter((d) => d && typeof d.hash === 'string');
} catch {}

const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');
const deviceCookie = (token) => `matrix_device=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${DEVICE_MAX_AGE}`;

function rememberDevice(req) {
  const token = crypto.randomBytes(32).toString('base64url');
  devices.push({
    hash: hashToken(token),
    ip: req.socket.remoteAddress || '',
    userAgent: String(req.headers['user-agent'] || '').slice(0, 200),
    addedAt: new Date().toISOString(),
  });
  fs.mkdirSync(path.dirname(DEVICES_FILE), { recursive: true });
  fs.writeFileSync(DEVICES_FILE, JSON.stringify(devices, null, 2));
  return token;
}

function deviceToken(req) {
  const m = String(req.headers.cookie || '').match(/(?:^|;\s*)matrix_device=([\w-]+)/);
  if (!m) return null;
  const hash = hashToken(m[1]);
  return devices.some((d) => d.hash === hash) ? m[1] : null;
}

// The valid session token of this request, or null
function sessionToken(req) {
  const m = String(req.headers.cookie || '').match(/(?:^|;\s*)matrix_session=([\w-]+)/);
  if (!m) return null;
  const exp = sessions.get(m[1]);
  if (!exp) return null;
  if (exp < Date.now()) {
    sessions.delete(m[1]);
    return null;
  }
  return m[1];
}

// ---- Remote control ----
// A LAN device is view-only until it asks for control and the person at this computer allows it.
// Grants live in memory only: a restart of the server withdraws them all.
const control = new Map(); // device id -> { id, ip, label, status: 'pending' | 'granted', askedAt, grantedAt, commands }
const remoteEvents = []; // commands that arrived from LAN devices, newest last
let remoteSeq = 0;
const MAX_PENDING = 8;

// What a device with control may do, and the name of each command. Everything else stays local-only:
// the hook endpoint, ingest, and deciding who gets control.
const REMOTE_COMMANDS = [
  [/^\/api\/agent\/send$/, 'send'],
  [/^\/api\/jobs\/[\w-]+\/stop$/, 'stop'],
  [/^\/api\/project\/name$/, 'rename'],
  [/^\/api\/project\/archive$/, 'demolish'],
  [/^\/api\/approvals\/[\w-]+$/, 'approve'],
  [/^\/api\/chief$/, 'picture'],
  [/^\/api\/agent\/home$/, 'home'],
];

function deviceLabel(req) {
  const ua = String(req.headers['user-agent'] || '');
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
  const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : '';
  return [os, browser].filter(Boolean).join(' ') || 'device';
}

function remoteState(req) {
  const local = isLoopback(req);
  const mine = local ? null : control.get(req.matrixDevice);
  const list = [...control.values()];
  return {
    you: { local, control: local ? 'local' : mine ? mine.status : 'none' },
    active: list.filter((d) => d.status === 'granted').length,
    // only this computer sees who the devices are
    devices: local ? list.map((d) => ({ id: d.id, ip: d.ip, label: d.label, status: d.status, askedAt: d.askedAt, commands: d.commands })) : [],
    events: remoteEvents.slice(-20).map((e) => (local ? e : { id: e.id, at: e.at, kind: e.kind })),
  };
}

function requestControl(req) {
  const id = req.matrixDevice;
  const has = control.get(id);
  if (has) return has.status;
  if ([...control.values()].filter((d) => d.status === 'pending').length >= MAX_PENDING) return null;
  const ip = (req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  control.set(id, { id, ip, label: deviceLabel(req), status: 'pending', askedAt: Date.now(), grantedAt: 0, commands: 0 });
  console.log(`  區網裝置 ${ip} 申請操控，請在這台電腦的畫面上決定。`);
  return 'pending';
}

function decideControl(id, decision) {
  const d = control.get(id);
  if (!d) return false;
  if (decision === 'allow') {
    d.status = 'granted';
    d.grantedAt = Date.now();
    console.log(`  已允許區網裝置 ${d.ip} 操控。`);
  } else {
    control.delete(id);
    console.log(`  已${decision === 'revoke' ? '收回' : '拒絕'}區網裝置 ${d.ip} 的操控。`);
  }
  return true;
}

function samePassword(input) {
  const h = (v) => crypto.createHash('sha256').update(String(v)).digest();
  return crypto.timingSafeEqual(h(input), h(PASSWORD));
}

async function login(req, res) {
  const ip = req.socket.remoteAddress || '';
  const f = fails.get(ip);
  if (f && f.until > Date.now()) return sendJson(res, 429, { error: 'locked' });
  const body = await readJson(req);
  if (typeof body.password !== 'string' || !samePassword(body.password)) {
    const now = Date.now();
    const count = (f && f.last > now - LOCK_MS ? f.count : 0) + 1;
    fails.set(ip, { count, last: now, until: count >= MAX_FAILS ? now + LOCK_MS : 0 });
    return sendJson(res, 401, { error: 'wrong password' });
  }
  fails.delete(ip);
  const token = crypto.randomBytes(24).toString('base64url');
  sessions.set(token, Date.now() + SESSION_MS);
  const cookies = [`matrix_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_MS / 1000}`];
  if (body.remember === true) cookies.push(deviceCookie(rememberDevice(req)));
  res.writeHead(200, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store', 'Set-Cookie': cookies });
  res.end('{"ok":true}');
}

const LOGIN_PAGE = `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Matrix</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#141a2b;color:#e8ecf5;font-family:system-ui,sans-serif}
form{display:grid;gap:12px;width:min(300px,84vw)}h1{font-size:20px;letter-spacing:.2em;color:#f2b632;margin:0}
input,button{font:inherit;padding:10px 12px;border-radius:8px;border:1px solid #3a4563;background:#1e2740;color:inherit}
button{background:#f2b632;color:#141a2b;border:0;font-weight:600}label{display:flex;gap:8px;align-items:center;font-size:14px}label input{width:18px;height:18px;padding:0}p{margin:0;font-size:13px;color:#9aa5c0;min-height:1.3em}</style></head>
<body><form id="f"><h1>MATRIX</h1><input id="p" type="password" placeholder="密碼 Password" autofocus autocomplete="current-password">
<label><input id="r" type="checkbox" checked>記住這台裝置 Remember this device</label>
<button>進入 Enter</button><p id="m"></p></form>
<script>document.getElementById('f').onsubmit=async(e)=>{e.preventDefault();
const r=await fetch('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:document.getElementById('p').value,remember:document.getElementById('r').checked})});
if(r.ok)location.reload();else document.getElementById('m').textContent=r.status===429?'嘗試太多次，請稍後再試。Too many attempts.':'密碼錯誤。Wrong password.';};</script></body></html>`;

// Returns true when the request has been fully handled (rejected, logged in, or shown the login page)
async function gateRemote(req, res, p) {
  if (!LAN || !isValidLanRequest(req)) {
    sendJson(res, 403, { error: 'forbidden' });
    return true;
  }
  if (req.method === 'POST' && p === '/api/login') {
    await login(req, res);
    return true;
  }
  const device = deviceToken(req);
  // Remembered devices get their cookie renewed every time the page is opened
  if (device && req.method === 'GET' && p === '/') res.setHeader('Set-Cookie', deviceCookie(device));
  const session = sessionToken(req);
  if (!device && !session) {
    if (req.method === 'GET' && !p.startsWith('/api/')) {
      res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-store' });
      res.end(LOGIN_PAGE);
    } else sendJson(res, 401, { error: 'login required' });
    return true;
  }
  // One id per device: the remembered-device token if it has one, else its login session
  req.matrixDevice = hashToken(device ? 'd:' + device : 's:' + session).slice(0, 20);
  if (req.method === 'GET') return false;
  if (req.method === 'POST' && p === '/api/remote/request') return false;
  // Remote devices are read-only until this computer has allowed them to control it, and then only for the listed commands
  const d = control.get(req.matrixDevice);
  const command = REMOTE_COMMANDS.find(([re]) => re.test(p));
  if (req.method !== 'POST' || !d || d.status !== 'granted' || !command) {
    sendJson(res, 403, { error: 'read only' });
    return true;
  }
  d.commands++;
  remoteEvents.push({ id: ++remoteSeq, at: Date.now(), kind: command[1], ip: d.ip, label: d.label });
  if (remoteEvents.length > 50) remoteEvents.shift();
  return false;
}

function serveStatic(req, res, pathname) {
  const rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
  const file = path.normalize(path.join(PUBLIC, rel));
  if (file !== PUBLIC && !file.startsWith(PUBLIC + path.sep)) {
    res.writeHead(403);
    return res.end();
  }
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Not found');
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    res.end(data);
  });
}

async function handle(req, res) {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const p = url.pathname;
  if (!isLoopback(req)) {
    if (await gateRemote(req, res, p)) return;
  } else if (!isLocalRequest(req)) return sendJson(res, 403, { error: 'forbidden' });

  if (req.method === 'GET' && p === '/api/city') {
    return sendJson(res, 200, await source.scanCity());
  }

  if (req.method === 'GET' && p === '/api/session') {
    const data = await source.getSession(url.searchParams.get('key') || '');
    return data ? sendJson(res, 200, data) : sendJson(res, 404, { error: 'not found' });
  }

  if (req.method === 'GET' && p === '/api/approvals') {
    return sendJson(res, 200, { approvals: listApprovals() });
  }

  // Called by the hook script: the response waits until the mayor makes a decision
  if (req.method === 'POST' && p === '/api/hook/permission') {
    const payload = await readJson(req);
    const id = addApproval(payload, (result) => {
      if (!res.writableEnded) sendJson(res, 200, result);
    });
    res.on('close', () => {
      if (!res.writableEnded) approvals.delete(id);
    });
    return;
  }

  // Chiefs' pictures: which platforms have one (with a version for the browser cache), the picture itself, and changing it
  if (req.method === 'GET' && p === '/api/chiefs') {
    return sendJson(res, 200, { chiefs: listChiefs() });
  }
  const face = req.method === 'GET' && p.match(/^\/api\/chief\/([a-z0-9_-]{1,32})\.jpg$/);
  if (face) {
    return fs.readFile(chiefFile(face[1]), (err, data) => {
      if (err) return sendJson(res, 404, { error: 'not found' });
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      res.end(data);
    });
  }
  if (req.method === 'POST' && p === '/api/chief') {
    const body = await readJson(req);
    const error = saveChief(String(body.id || ''), body.image === null ? null : body.image);
    return error ? sendJson(res, 400, { error }) : sendJson(res, 200, { ok: true });
  }

  // Remote control: who is asking, who has it, and the commands that came in
  if (req.method === 'GET' && p === '/api/remote') {
    return sendJson(res, 200, remoteState(req));
  }
  if (req.method === 'POST' && p === '/api/remote/request') {
    if (isLoopback(req)) return sendJson(res, 400, { error: 'local' });
    const status = requestControl(req);
    return status ? sendJson(res, 200, { ok: true, status }) : sendJson(res, 429, { error: 'too many' });
  }
  // Only the person at this computer decides who may control it
  if (req.method === 'POST' && p === '/api/remote/decide') {
    if (!isLoopback(req)) return sendJson(res, 403, { error: 'forbidden' });
    const body = await readJson(req);
    if (!['allow', 'deny', 'revoke'].includes(body.decision)) return sendJson(res, 400, { error: 'bad decision' });
    const ok = decideControl(String(body.id || ''), body.decision);
    return sendJson(res, ok ? 200 : 404, { ok });
  }

  // Tasks handed out by the mayor
  if (req.method === 'GET' && p === '/api/jobs') {
    return sendJson(res, 200, { jobs: dispatch.list(), mode: dispatch.mode, commands: dispatch.commands(), models: dispatch.models });
  }

  // Hand out a task: with a sessionKey it continues that session, without one it starts a new one in that building
  if (req.method === 'POST' && p === '/api/agent/send') {
    const body = await readJson(req, MAX_SEND_BODY);
    const images = parseImages(body.images);
    if (!images) return sendJson(res, 400, { error: 'bad image' });
    const target = await source.target(String(body.projectId || ''), body.sessionKey ? String(body.sessionKey) : null);
    const result = dispatch.start(target, body.prompt, DEMO, images, body.model);
    return result.error ? sendJson(res, 400, { error: result.error }) : sendJson(res, 200, { ok: true, job: result.job });
  }

  // Send a waiting resident home
  if (req.method === 'POST' && p === '/api/agent/home') {
    const body = await readJson(req);
    const ok = source.sendHome(body.key);
    if (ok) dispatch.dismiss(body.key);
    return sendJson(res, ok ? 200 : 400, { ok });
  }

  const stopMatch = req.method === 'POST' && p.match(/^\/api\/jobs\/([\w-]+)\/stop$/);
  if (stopMatch) {
    const ok = dispatch.stop(stopMatch[1]);
    return sendJson(res, ok ? 200 : 404, { ok });
  }

  // Rename a building (an empty string restores the automatic name)
  if (req.method === 'POST' && p === '/api/project/name') {
    const body = await readJson(req);
    const ok = source.rename(String(body.id || ''), body.name);
    return sendJson(res, ok ? 200 : 400, { ok });
  }

  // Demolish (archived: true) or rebuild (false) a building
  if (req.method === 'POST' && p === '/api/project/archive') {
    const body = await readJson(req);
    const ok = source.archive(String(body.id || ''), body.archived === true);
    return sendJson(res, ok ? 200 : 400, { ok });
  }

  // Generic ingest: an agent on any platform can send events in
  if (req.method === 'POST' && p === '/api/ingest') {
    const error = await source.ingest(await readJson(req));
    return error ? sendJson(res, 400, { error }) : sendJson(res, 200, { ok: true });
  }

  const m = req.method === 'POST' && p.match(/^\/api\/approvals\/([\w-]+)$/);
  if (m) {
    const body = await readJson(req);
    if (body.decision !== 'allow' && body.decision !== 'deny') return sendJson(res, 400, { error: 'bad decision' });
    const message = typeof body.message === 'string' ? body.message.slice(0, 500) : '';
    const ok = resolveApproval(m[1], { decision: body.decision, message });
    return sendJson(res, ok ? 200 : 404, { ok });
  }

  if (req.method === 'GET' && !p.startsWith('/api/')) return serveStatic(req, res, p);
  sendJson(res, 404, { error: 'not found' });
}

function onRequest(req, res) {
  handle(req, res).catch((err) => {
    if (!res.headersSent) sendJson(res, 500, { error: String(err && err.message) });
    else res.end();
  });
}

// When the server exits, stop the agents it started as well
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    dispatch.stopAll();
    process.exit(0);
  });
}

http.createServer(onRequest).listen(PORT, '127.0.0.1', () => {
  console.log(`Matrix 已啟動：http://127.0.0.1:${PORT}`);
  if (dispatch.modeRejected) console.log(`  MATRIX_PERMISSION_MODE=${dispatch.modeRejected} 不被接受（只能是 ask、acceptEdits、auto），已改用 ask。`);
  if (dispatch.mode === 'auto') console.log('  交辦任務的權限模式：auto（由 Claude Code 的安全判斷決定，不會每個動作都問你）');
  else if (dispatch.mode === 'acceptEdits') console.log('  交辦任務的權限模式：acceptEdits（改檔案不問，其他動作照樣送到市長辦公桌）');
  for (const line of source.describe()) console.log('  ' + line);
  if (!LAN) return;
  if (!LAN_ADDRESSES.length) return console.log('  區域網路模式：找不到私有網段的位址，沒有對外開放。');
  console.log('  區域網路模式已開啟（其他裝置預設唯讀，要操控必須先在這台電腦上同意；連線沒有加密，只在信任的網路使用）：');
  for (const a of LAN_ADDRESSES) {
    http
      .createServer(onRequest)
      .on('error', (e) => console.log(`    無法綁定 ${a}：${e.message}`))
      .listen(PORT, a, () => console.log(`    http://${a}:${PORT}`));
  }
  console.log(`  密碼：${PASSWORD}`);
  if (devices.length) console.log(`  已記住 ${devices.length} 台裝置，不用再輸入密碼（要全部作廢：刪除 ${DEVICES_FILE} 後重新啟動）`);
});
