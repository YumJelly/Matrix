#!/usr/bin/env node
'use strict';
// PermissionRequest hook for Claude Code.
// When an agent needs permission, send the request to the Matrix server and wait for the mayor to approve or deny it on the city screen.
// If Matrix is not running, times out or errors, print nothing and exit with 0; Claude Code then shows its usual permission dialog.

const http = require('http');

const PORT = Number(process.env.MATRIX_PORT) || 4317;
const WAIT_MS = 9.5 * 60 * 1000; // slightly shorter than the hook's 600-second limit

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
