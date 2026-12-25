#!/usr/bin/env node
'use strict';
// Claude Code 的 PermissionRequest hook。
// 當 agent 需要權限時，把請求送到 Matrix 伺服器，等市長在城市畫面上批准或駁回。
// Matrix 沒開、逾時或出錯時，不輸出任何東西並以 0 結束，Claude Code 會照常顯示原本的權限對話框。

const http = require('http');

const PORT = Number(process.env.MATRIX_PORT) || 4317;
const WAIT_MS = 9.5 * 60 * 1000; // 略短於 hook 的 600 秒上限

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => (raw += c));
process.stdin.on('end', () => {
  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    return process.exit(0);
  }
  const body = JSON.stringify(payload);
  const req = http.request(
    {
      host: '127.0.0.1',
      port: PORT,
      path: '/api/hook/permission',
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
      timeout: WAIT_MS,
    },
    (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (data += c));
      res.on('end', () => {
        let result;
        try {
          result = JSON.parse(data);
        } catch {
          return process.exit(0);
        }
        let decision = null;
        if (result.decision === 'allow') decision = { behavior: 'allow' };
        else if (result.decision === 'deny') {
          decision = { behavior: 'deny', message: result.message || '市長駁回了這個請求。' };
        }
        if (decision) {
          process.stdout.write(
            JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision } })
          );
        }
        process.exit(0);
      });
    }
  );
  req.on('timeout', () => req.destroy());
  req.on('error', () => process.exit(0));
  req.end(body);
});
