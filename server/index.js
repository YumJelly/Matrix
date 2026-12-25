'use strict';
// Matrix 本機伺服器：提供城市資料、對話內容與審批佇列。
// 只綁定 127.0.0.1，不對外開放。

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DEMO = process.env.MATRIX_DEMO === '1';
const source = DEMO ? require('./demo') : require('./city');
const PORT = Number(process.env.MATRIX_PORT) || 4317;
const HOST = '127.0.0.1';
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

// ---- 審批佇列 ----
// hook 腳本送進來的請求會掛在這裡，直到市長在畫面上按下批准或駁回。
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

// ---- HTTP 工具 ----
function sendJson(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
  res.end(data);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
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

// 擋掉來自其他網站的請求（DNS rebinding、跨站表單）
function isLocalRequest(req) {
  const host = String(req.headers.host || '');
  if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) return false;
  const origin = req.headers.origin;
  if (origin && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) return false;
  if (req.method === 'POST' && !String(req.headers['content-type'] || '').startsWith('application/json')) return false;
  return true;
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
  if (!isLocalRequest(req)) return sendJson(res, 403, { error: 'forbidden' });
  const url = new URL(req.url, `http://${HOST}:${PORT}`);
  const p = url.pathname;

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

  // hook 腳本呼叫：回應會一直等到市長做出決定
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

  // 幫建築改名（空字串代表恢復自動名稱）
  if (req.method === 'POST' && p === '/api/project/name') {
    const body = await readJson(req);
    const ok = source.rename(String(body.id || ''), body.name);
    return sendJson(res, ok ? 200 : 400, { ok });
  }

  // 拆除（archived: true）或重建（false）一棟建築
  if (req.method === 'POST' && p === '/api/project/archive') {
    const body = await readJson(req);
    const ok = source.archive(String(body.id || ''), body.archived === true);
    return sendJson(res, ok ? 200 : 400, { ok });
  }

  // 通用接入：任何平台的 agent 都能把事件送進來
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

const server = http.createServer((req, res) => {
  handle(req, res).catch((err) => {
    if (!res.headersSent) sendJson(res, 500, { error: String(err && err.message) });
    else res.end();
  });
});

server.listen(PORT, HOST, () => {
  console.log(`Matrix 已啟動：http://${HOST}:${PORT}`);
  for (const line of source.describe()) console.log('  ' + line);
});
