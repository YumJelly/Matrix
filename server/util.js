'use strict';
// Small helpers shared by the providers.

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');

const HEAD_BYTES = 256 * 1024;
const TAIL_BYTES = 768 * 1024;
const DETAIL_TAIL_BYTES = 3 * 1024 * 1024;
const MAX_TEXT = 6000;

// Matrix's own data (building names, generic ingest records) lives here
const HOME = process.env.MATRIX_HOME || path.join(os.homedir(), '.matrix');

async function readChunk(file, start, length) {
  const fh = await fsp.open(file, 'r');
  try {
    const buf = Buffer.alloc(length);
    const { bytesRead } = await fh.read(buf, 0, length, start);
    return buf.subarray(0, bytesRead).toString('utf8');
  } finally {
    await fh.close();
  }
}

function parseLines(text) {
  const out = [];
  for (const line of text.split('\n')) {
    if (line.length < 2) continue;
    try {
      out.push(JSON.parse(line));
    } catch {
      // A line cut in half at a chunk boundary: skip it
    }
  }
  return out;
}

// Read the start and end of a file (large files are not read in full)
async function headTail(file, size) {
  if (size <= HEAD_BYTES + TAIL_BYTES) {
    const all = parseLines(await readChunk(file, 0, size));
    return { head: all, tail: all };
  }
  return {
    head: parseLines(await readChunk(file, 0, HEAD_BYTES)),
    tail: parseLines(await readChunk(file, size - TAIL_BYTES, TAIL_BYTES)),
  };
}

async function tailLines(file, size) {
  const len = Math.min(size, DETAIL_TAIL_BYTES);
  return { entries: parseLines(await readChunk(file, size - len, len)), truncated: size > len };
}

// Cache parsed results by the file's modification time and size
const caches = new Map();
async function cached(file, stat, compute) {
  const hit = caches.get(file);
  if (hit && hit.mtimeMs === stat.mtimeMs && hit.size === stat.size) return hit.value;
  const value = await compute();
  caches.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, value });
  return value;
}

function clip(s, n) {
  s = String(s);
  return s.length > n ? s.slice(0, n) + '…' : s;
}

function toolSummary(input) {
  if (typeof input === 'string') {
    try {
      input = JSON.parse(input);
    } catch {
      return clip(input, 160);
    }
  }
  if (!input || typeof input !== 'object') return '';
  let pick = input.description || input.command || input.file_path || input.path || input.pattern || input.query || input.url || input.prompt;
  if (Array.isArray(pick)) pick = pick.join(' ');
  let s = typeof pick === 'string' ? pick : '';
  if (!s) s = Object.values(input).find((v) => typeof v === 'string') || '';
  return clip(s, 160);
}

async function statSafe(file) {
  try {
    return await fsp.stat(file);
  } catch {
    return null;
  }
}

async function listDir(dir) {
  try {
    return await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

module.exports = { HOME, MAX_TEXT, readChunk, parseLines, headTail, tailLines, cached, clip, toolSummary, statSafe, listDir };
