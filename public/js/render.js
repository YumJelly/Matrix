// Rendering: the isometric city, buildings and residents. Everything is drawn with Canvas 2D; no image files are needed.

import { iso, hash, rand01, rotate, viewLot, PITCH, workScore, decayOf, lookOf } from './city.js';
import { t } from './i18n.js';

const NIGHT_RGB = [14, 18, 48];
const shadeCache = new Map();

function rgbOf(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function hexOf(c) {
  return '#' + c.map((x) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, '0')).join('');
}

// Darken a colour toward deep blue according to how far into night it is
function shade(hex, night, k = 0.62) {
  const key = hex + Math.round(night * 20) + '_' + k;
  let v = shadeCache.get(key);
  if (!v) {
    const t = (Math.round(night * 20) / 20) * k;
    const c = rgbOf(hex).map((x, i) => Math.round(x + (NIGHT_RGB[i] - x) * t));
    v = `rgb(${c[0]},${c[1]},${c[2]})`;
    shadeCache.set(key, v);
  }
  return v;
}

const tintCache = new Map();
function darker(hex, f) {
  const key = hex + 'd' + f;
  let v = tintCache.get(key);
  if (!v) tintCache.set(key, (v = hexOf(rgbOf(hex).map((x) => x * f))));
  return v;
}

function lighter(hex, f) {
  const key = hex + 'l' + f;
  let v = tintCache.get(key);
  if (!v) tintCache.set(key, (v = hexOf(rgbOf(hex).map((x) => x + (255 - x) * f))));
  return v;
}

function P(wx, wy, z = 0) {
  const p = iso(wx, wy);
  return [p.x, p.y - z];
}

function trace(ctx, pts) {
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
}

function poly(ctx, pts, fill, stroke) {
  ctx.beginPath();
  trace(ctx, pts);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

// A box. Tall wall faces darken slightly from top to bottom, which gives them more volume.
function box(ctx, b, z0, z1, color, night) {
  const { x0, y0, x1, y1 } = b;
  const L = [P(x0, y1, z0), P(x1, y1, z0), P(x1, y1, z1), P(x0, y1, z1)];
  const R = [P(x1, y1, z0), P(x1, y0, z0), P(x1, y0, z1), P(x1, y1, z1)];
  poly(ctx, L, shade(darker(color, 0.9), night));
  poly(ctx, R, shade(darker(color, 0.62), night));
  const tall = z1 - z0 > 14;
  if (tall) {
    // The top edge of the wall catches a little sky reflection; it gets darker toward the ground
    const top = Math.min(L[3][1], R[2][1]);
    const bottom = L[1][1];
    const g = ctx.createLinearGradient(0, top, 0, bottom);
    g.addColorStop(0, `rgba(255,255,255,${0.07 * (1 - night)})`);
    g.addColorStop(0.45, 'rgba(8,12,30,0.05)');
    g.addColorStop(1, 'rgba(8,12,30,0.36)');
    ctx.fillStyle = g;
    ctx.beginPath();
    trace(ctx, L);
    trace(ctx, R);
    ctx.fill();
  }
  poly(ctx, [P(x0, y0, z1), P(x1, y0, z1), P(x1, y1, z1), P(x0, y1, z1)], shade(lighter(color, 0.05), night));
  if (tall) {
    // Dark line at the corner and a lit bright line along the roof edge
    ctx.lineWidth = 0.8;
    ctx.strokeStyle = 'rgba(8,12,30,0.22)';
    ctx.beginPath();
    ctx.moveTo(L[1][0], L[1][1]);
    ctx.lineTo(L[2][0], L[2][1]);
    ctx.stroke();
    ctx.strokeStyle = `rgba(255,255,255,${0.38 - night * 0.3})`;
    ctx.beginPath();
    ctx.moveTo(L[3][0], L[3][1]);
    ctx.lineTo(L[2][0], L[2][1]);
    ctx.lineTo(R[2][0], R[2][1]);
    ctx.stroke();
  }
}

function pyramid(ctx, b, z, rise, color, night) {
  const A = P((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, z + rise);
  poly(ctx, [P(b.x0, b.y0, z), P(b.x1, b.y0, z), A], shade(darker(color, 0.55), night));
  poly(ctx, [P(b.x0, b.y0, z), P(b.x0, b.y1, z), A], shade(darker(color, 0.75), night));
  poly(ctx, [P(b.x1, b.y1, z), P(b.x1, b.y0, z), A], shade(darker(color, 0.62), night));
  poly(ctx, [P(b.x0, b.y1, z), P(b.x1, b.y1, z), A], shade(color, night));
  return A;
}

// A whole face of windows. style 'glass' is a curtain wall (almost full coverage, with diagonal sky reflections by day),
// 'punched' is individual window openings (apartments, shophouses). Windows of the same colour are merged into one fill.
function facade(ctx, b, face, z0, z1, o, state) {
  const { night } = state;
  const rows = Math.max(1, Math.round((z1 - z0) / o.floorH));
  const fh = (z1 - z0) / rows;
  const glass = o.style === 'glass';
  const mu = glass ? 0.07 : 0.2;
  const za = glass ? 0.14 : 0.3;
  const zb = glass ? 0.9 : 0.8;
  const at = (u, z) => (face === 'L' ? P(b.x0 + (b.x1 - b.x0) * u, b.y1, z) : P(b.x1, b.y1 - (b.y1 - b.y0) * u, z));
  const side = (((face === 'L' ? 0 : 1) + (state.rot || 0)) % 4) * 977; // the windows also light up differently when a different face is turned toward the viewer
  const dark = night > 0.35;
  const buckets = new Map();
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < o.cols; c++) {
      const idx = c * 31 + r * 17 + side;
      const on = rand01(o.seed + idx + (o.tick ? Math.floor(o.tick + idx * 0.37) * 13 : 0)) < o.lit;
      let key;
      if (dark) key = on ? (rand01(o.seed + idx * 7) < o.cool ? 'cool' : 'warm') : 'off';
      else if (glass) {
        // Clouds and neighbouring buildings reflected in the glass: patches of light and dark
        const v = rand01(o.seed + Math.floor(c / 2) * 131 + Math.floor((r + (face === 'L' ? 0 : 3)) / 3) * 71 + side);
        key = v < 0.14 ? 'glint' : v < 0.42 ? 'bright' : 'pane';
      } else key = on ? 'bright' : 'pane';
      if (o.decay) {
        // a neglected building: some windows are broken, some boarded up
        const d = rand01(o.seed + idx * 3 + 99);
        if (d < (o.decay === 2 ? 0.5 : 0.16)) key = d < (o.decay === 2 ? 0.22 : 0.05) && !glass ? 'board' : 'broken';
      }
      const quad = [
        at((c + mu) / o.cols, z0 + (r + za) * fh),
        at((c + 1 - mu) / o.cols, z0 + (r + za) * fh),
        at((c + 1 - mu) / o.cols, z0 + (r + zb) * fh),
        at((c + mu) / o.cols, z0 + (r + zb) * fh),
      ];
      let list = buckets.get(key);
      if (!list) buckets.set(key, (list = []));
      list.push(quad);
    }
  }
  const dim = face === 'L' ? 1 : 0.82;
  const colors = {
    pane: shade(darker(o.glass, dim), night),
    bright: shade(darker(lighter(o.glass, 0.22), dim), night),
    glint: shade(darker(lighter(o.glass, 0.5), dim), night),
    off: shade(darker(o.glass, 0.5 * dim), night, 0.7),
    board: shade(darker('#7a6248', dim), night),
    broken: shade('#191b21', night, 0.4),
    warm: face === 'L' ? '#ffd98a' : '#e9c170',
    cool: face === 'L' ? '#d9eeff' : '#b9d3ea',
  };
  for (const [key, list] of buckets) {
    ctx.beginPath();
    for (const q of list) trace(ctx, q);
    ctx.fillStyle = colors[key];
    ctx.fill();
  }
  if (glass && !dark) {
    // The whole glass face from top to bottom: bright sky reflected above, the street reflected below
    const a = at(0, z1);
    const d = at(0, z0);
    const g = ctx.createLinearGradient(0, a[1], 0, d[1]);
    g.addColorStop(0, 'rgba(214,236,255,0.30)');
    g.addColorStop(0.5, 'rgba(214,236,255,0.04)');
    g.addColorStop(1, 'rgba(10,16,36,0.30)');
    ctx.fillStyle = g;
    ctx.beginPath();
    trace(ctx, [at(0, z0), at(1, z0), at(1, z1), at(0, z1)]);
    ctx.fill();
  }
  if (o.balcony) {
    ctx.beginPath();
    for (let r = 1; r < rows; r++) {
      const a = at(0, z0 + r * fh);
      const c = at(1, z0 + r * fh);
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(c[0], c[1]);
    }
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = shade(darker(o.wall, face === 'L' ? 0.72 : 0.55), night);
    ctx.stroke();
  }
}

// d is measured on a full two-tile lot and scales down with a smaller footprint
function inset(lot, d) {
  d *= (lot.x1 - lot.x0) / 2;
  return { x0: lot.x0 + d, y0: lot.y0 + d, x1: lot.x1 - d, y1: lot.y1 - d };
}

function grow(b, d) {
  return { x0: b.x0 - d, y0: b.y0 - d, x1: b.x1 + d, y1: b.y1 + d };
}

const GLASS = ['#4f8fc0', '#3f9aa0', '#5f86b8', '#4fa08a', '#6f8fc8', '#3f78a8'];
const FRAME = ['#e6dcc6', '#d9c9a8', '#cfd6dd', '#b9c4cf', '#e0d0b8'];
const BRICK = ['#c0664a', '#b9553f', '#d9c7a3', '#c9a57a', '#8fa7b8', '#d98f5c', '#e3d6bd'];
const WALLS = ['#f1e3c6', '#e9d2b0', '#f4ead8', '#d9e2d0', '#f2d7a8', '#e6c3b0', '#cfe0ea', '#c96f52', '#f0c9a0'];
const SHOPS = ['#e8b86a', '#d9785c', '#7fb7a6', '#e9d08a', '#8fb5d9', '#d98fa6', '#f0e0c0'];
const ROOFS = ['#c8553d', '#b5452f', '#3f6f9f', '#4a8f8a', '#d98b3a', '#7a4f3a', '#586a7a', '#a23f52'];
const AWNING = ['#c0392b', '#2a7f62', '#d68910', '#2e6f95', '#8e44ad'];

function grime(hex, k) {
  const a = rgbOf(hex);
  const b = [98, 90, 80];
  return hexOf(a.map((v, i) => v + (b[i] - v) * k));
}

// A rectangle given relative to the lot's corner, in absolute coordinates
const sub = (lot, r) => ({ x0: lot.x0 + r[0], y0: lot.y0 + r[1], x1: lot.x0 + r[2], y1: lot.y0 + r[3] });

// What stands on a lot is decided entirely by the project data, so the same project always looks the same.
// A lot holds a small group of buildings, listed back to front. How much work the project has seen decides
// what they are: a shack, a cottage, a few houses, a street of shops, an apartment block, a tower.
const specCache = new Map();
function specOf(p) {
  const score = workScore(p);
  const decay = decayOf(p);
  const look = lookOf(p);
  const key = p.id + '|' + look + '|' + Math.round(score) + '|' + decay;
  let s = specCache.get(key);
  if (s) return s;
  const seed = hash(p.id);
  const pick = (arr, n) => arr[Math.floor(rand01(seed + n * 101) * arr.length) % arr.length];
  const house = (r, n, floors) => ({ kind: 'house', r, h: floors * 9 + 2, wall: pick(WALLS, n), roof: pick(ROOFS, n + 1), seed: seed + n * 17 });
  const shop = (r, n, floors) => ({ kind: 'shop', r, h: floors * 11, wall: pick(SHOPS, n), awning: pick(AWNING, n + 1), seed: seed + n * 17 });
  const flats = (r, n, floors) => ({ kind: 'apartment', r, h: floors * 10, wall: pick(BRICK, n), garden: rand01(seed + n) < 0.5, seed: seed + n * 17 });
  const trees = (n, ...at) => ({ kind: 'trees', at, n });
  const tower = (r, h, landmark) => ({
    kind: 'tower',
    r,
    h,
    landmark,
    glass: pick(GLASS, 2),
    frame: pick(FRAME, 3),
    roof: pick(ROOFS, 4),
    tiers: landmark ? [[0.14, 0.5], [0.28, 0.8], [0.42, 1]] : (seed >>> 9) % 3 ? [[0.22, 0.68], [0.38, 1]] : [[0.24, 1]],
    crown: landmark ? 'spire' : ['antenna', 'step', 'mech'][(seed >>> 12) % 3],
    seed,
  });
  let parts;
  let lawn = true;
  if (look === 'shack') {
    parts = [
      trees(1, [0.4, 0.45], [1.55, 0.5]),
      { kind: 'shack', r: [0.62, 0.7, 1.32, 1.35], h: 10, wall: pick(['#a9865c', '#9a7a58', '#b08f66'], 1), roof: pick(['#7f4f3c', '#5f6a72', '#6d5a48'], 2), seed },
      trees(2, [1.62, 1.5], [0.35, 1.6]),
    ];
  } else if (look === 'cottage') {
    parts = [trees(1, [1.6, 0.4], [0.3, 0.3]), house([0.35, 0.45, 1.3, 1.15], 1, 1), trees(2, [1.6, 1.45], [0.4, 1.65])];
  } else if (look === 'village') {
    parts = [house([0.12, 0.15, 0.9, 0.8], 1, 1), house([1.1, 0.15, 1.88, 0.8], 2, 1 + (seed % 2)), trees(1, [1.0, 0.95]), house([0.15, 1.1, 0.95, 1.75], 3, 1)];
    parts.push(score > 5 ? house([1.12, 1.1, 1.88, 1.78], 4, 2) : trees(2, [1.4, 1.3], [1.72, 1.62]));
  } else if (look === 'town') {
    const up = score > 14 ? 1 : 0;
    parts = [house([0.08, 0.08, 0.95, 0.9], 1, 2 + up), shop([1.05, 0.08, 1.92, 0.9], 2, 3 + up), shop([0.08, 1.05, 0.95, 1.9], 3, 2), house([1.05, 1.05, 1.92, 1.9], 4, 2)];
    lawn = false;
  } else if (look === 'midrise') {
    const t = Math.min(1, (score - 20) / 40);
    parts = [flats([0.08, 0.08, 1.92, 0.95], 1, 5 + Math.round(t * 5)), shop([0.08, 1.1, 0.92, 1.9], 2, 2), house([1.08, 1.12, 1.92, 1.9], 3, 2)];
    lawn = false;
  } else if (look === 'tower') {
    const t = Math.min(1, (score - 60) / 90);
    parts = [tower([0.08, 0.08, 1.3, 1.3], 84 + t * 52 + (seed % 3) * 5, false), flats([1.42, 0.12, 1.92, 1.28], 1, 3), shop([0.1, 1.42, 0.92, 1.93], 2, 2), shop([1.02, 1.42, 1.9, 1.93], 3, 1)];
    lawn = false;
  } else {
    const t = Math.min(1, (score - 150) / 300);
    parts = [tower([0.06, 0.06, 1.38, 1.38], 150 + t * 50, true), flats([1.48, 0.1, 1.93, 1.3], 1, 5), shop([0.1, 1.46, 0.92, 1.93], 2, 2), shop([1.02, 1.46, 1.9, 1.93], 3, 2)];
    lawn = false;
  }
  let top = 0;
  for (const q of parts) {
    if (q.kind === 'trees') continue;
    q.top = q.h + (q.kind === 'tower' ? (q.landmark ? 62 : 34) : 16);
    top = Math.max(top, q.top);
    if (decay) {
      // grime: every colour drifts toward a dirty grey-brown
      const k = decay === 2 ? 0.55 : 0.28;
      for (const f of ['wall', 'glass', 'frame', 'awning', 'roof']) if (q[f]) q[f] = grime(q[f], k);
    }
  }
  s = { look, parts, top, lawn, seed, decay };
  specCache.set(key, s);
  return s;
}

function beacon(ctx, pt, state) {
  const on = state.night > 0.35 ? 0.35 + 0.65 * (Math.sin(state.time / 420 + pt[0]) > 0 ? 1 : 0) : 0.5;
  ctx.globalAlpha = on;
  ctx.fillStyle = '#ff4d4d';
  ctx.beginPath();
  ctx.arc(pt[0], pt[1], 1.8, 0, Math.PI * 2);
  ctx.fill();
  if (state.night > 0.35) {
    ctx.globalAlpha = on * 0.25;
    ctx.beginPath();
    ctx.arc(pt[0], pt[1], 6, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function mast(ctx, base, len, state) {
  ctx.strokeStyle = shade('#aab2c0', state.night, 0.4);
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(base[0], base[1]);
  ctx.lineTo(base[0], base[1] - len);
  ctx.stroke();
  beacon(ctx, [base[0], base[1] - len], state);
}

// A pitched roof with its ridge along the longer side
function ridgeRoof(ctx, b, z, rise, color, night) {
  const w = b.x1 - b.x0;
  const d = b.y1 - b.y0;
  const A = P(b.x0, b.y0, z);
  const B = P(b.x1, b.y0, z);
  const C = P(b.x1, b.y1, z);
  const D = P(b.x0, b.y1, z);
  const back = shade(darker(color, 0.55), night);
  const left = shade(darker(color, 0.74), night);
  const right = shade(darker(color, 0.66), night);
  const front = shade(color, night);
  if (w >= d) {
    const ym = (b.y0 + b.y1) / 2;
    const R1 = P(b.x0 + d * 0.3, ym, z + rise);
    const R2 = P(b.x1 - d * 0.3, ym, z + rise);
    poly(ctx, [A, B, R2, R1], back);
    poly(ctx, [A, D, R1], left);
    poly(ctx, [B, C, R2], right);
    poly(ctx, [D, C, R2, R1], front);
  } else {
    const xm = (b.x0 + b.x1) / 2;
    const R1 = P(xm, b.y0 + w * 0.3, z + rise);
    const R2 = P(xm, b.y1 - w * 0.3, z + rise);
    poly(ctx, [A, B, R1], back);
    poly(ctx, [A, D, R2, R1], left);
    poly(ctx, [B, C, R2, R1], right);
    poly(ctx, [D, C, R2], front);
  }
}

const colsFor = (len, per) => Math.max(2, Math.round(len * per));

// A house: one to three floors under a coloured pitched roof, with a door and a chimney
function drawHouse(ctx, b, q, win, state) {
  const { night } = state;
  const w = b.x1 - b.x0;
  const d = b.y1 - b.y0;
  box(ctx, b, 0, q.h, q.wall, night);
  const o = { ...win, style: 'punched', floorH: 9, glass: '#8fb8cc', wall: q.wall };
  facade(ctx, b, 'L', 1, q.h - 1, { ...o, cols: colsFor(w, 3.4) }, state);
  facade(ctx, b, 'R', 1, q.h - 1, { ...o, cols: colsFor(d, 3.4) }, state);
  const front = (u, z) => P(b.x0 + w * u, b.y1, z);
  poly(ctx, [front(0.42, 0), front(0.6, 0), front(0.6, 7), front(0.42, 7)], shade(darker(q.roof, 0.6), night));
  const rise = Math.min(w, d) * 13;
  ridgeRoof(ctx, grow(b, 0.05), q.h, rise, q.roof, night);
  const cx = b.x0 + w * 0.22;
  const cy = b.y0 + d * 0.3;
  box(ctx, { x0: cx, y0: cy, x1: cx + 0.09, y1: cy + 0.09 }, q.h + rise * 0.45, q.h + rise + 3, darker(q.wall, 0.72), night);
}

// A shop: a glass shopfront under an awning, flats above, a flat roof
function drawShop(ctx, b, q, win, state) {
  const { night } = state;
  const h = q.h;
  const w = b.x1 - b.x0;
  box(ctx, b, 0, h, q.wall, night);
  const front = (u, z) => P(b.x0 + w * u, b.y1, z);
  poly(ctx, [front(0.08, 1), front(0.92, 1), front(0.92, 8), front(0.08, 8)], win.decay ? shade('#2a2c33', night) : night > 0.35 ? '#ffe2a3' : shade('#bfe0ee', night));
  const o = { ...win, style: 'punched', floorH: 11, glass: '#8fb8cc', wall: q.wall };
  if (h > 14) facade(ctx, b, 'L', 12, h - 1, { ...o, cols: colsFor(w, 3.2) }, state);
  facade(ctx, b, 'R', 1, h - 1, { ...o, cols: colsFor(b.y1 - b.y0, 3) }, state);
  // Awning
  poly(ctx, [front(0, 10.5), front(1, 10.5), P(b.x1, b.y1 + 0.16, 7.5), P(b.x0, b.y1 + 0.16, 7.5)], shade(q.awning, night));
  box(ctx, grow(b, 0.03), h, h + 2.5, darker(q.wall, 0.8), night);
  box(ctx, { x0: b.x0 + 0.12, y0: b.y0 + 0.12, x1: b.x0 + 0.34, y1: b.y0 + 0.34 }, h + 2.5, h + 7, '#8d95a3', night);
}

function drawApartment(ctx, b, q, win, state) {
  const { night } = state;
  const h = q.h;
  box(ctx, b, 0, h, q.wall, night);
  const o = { ...win, style: 'punched', floorH: 10, glass: '#7fa9c2', wall: q.wall, balcony: true };
  facade(ctx, b, 'L', 2, h - 1, { ...o, cols: colsFor(b.x1 - b.x0, 3.4) }, state);
  facade(ctx, b, 'R', 2, h - 1, { ...o, cols: colsFor(b.y1 - b.y0, 3.4) }, state);
  box(ctx, grow(b, 0.03), h, h + 3, darker(q.wall, 0.78), night);
  // Stairwell, and a roof garden on some
  box(ctx, { x0: b.x0 + 0.08, y0: b.y0 + 0.08, x1: b.x0 + 0.36, y1: b.y0 + 0.34 }, h + 3, h + 11, darker(q.wall, 0.9), night);
  if (q.garden && !win.decay && b.x1 - b.x0 > 1) box(ctx, { x0: b.x0 + 0.5, y0: b.y0 + 0.15, x1: b.x1 - 0.15, y1: b.y1 - 0.12 }, h + 3, h + 5, '#5d9a4c', night);
}

// lot is the tower's own footprint; inset() scales with it
function drawTower(ctx, lot, s, win, state) {
  const { night, time } = state;
  const podium = inset(lot, s.landmark ? 0.06 : 0.12);
  const ph = s.landmark ? 16 : 12;
  box(ctx, podium, 0, ph, darker(s.frame, 0.8), night);
  // Lobby glass
  const lobby = win.decay ? shade('#2a2c33', night) : night > 0.35 ? '#ffe7b0' : shade('#cfe6f2', night);
  poly(ctx, [P(podium.x0 + 0.18, podium.y1, 2), P(podium.x1 - 0.18, podium.y1, 2), P(podium.x1 - 0.18, podium.y1, ph - 3), P(podium.x0 + 0.18, podium.y1, ph - 3)], lobby);
  poly(
    ctx,
    [P(podium.x1, podium.y1 - 0.18, 2), P(podium.x1, podium.y0 + 0.18, 2), P(podium.x1, podium.y0 + 0.18, ph - 3), P(podium.x1, podium.y1 - 0.18, ph - 3)],
    win.decay ? shade('#24262c', night) : night > 0.35 ? '#e6c98a' : shade('#b4d0de', night)
  );

  let z = ph;
  let b = podium;
  const o = { ...win, style: 'glass', floorH: 9, glass: s.glass };
  for (const [d, frac] of s.tiers) {
    b = inset(lot, d);
    const zt = ph + (s.h - ph) * frac;
    box(ctx, b, z, zt, s.frame, night);
    const cols = Math.max(3, Math.round((b.x1 - b.x0) * 4.2));
    facade(ctx, b, 'L', z + 1, zt - 2, { ...o, cols }, state);
    facade(ctx, b, 'R', z + 1, zt - 2, { ...o, cols }, state);
    z = zt;
  }

  if (s.landmark) {
    // Tower crown that glows at night, under a coloured pointed roof
    const glow = win.decay ? s.frame : night > 0.35 ? '#8ff3ff' : lighter(s.glass, 0.45);
    box(ctx, b, z, z + 5, glow, night > 0.35 && !win.decay ? 0 : night);
    const cap = inset(lot, 0.6);
    box(ctx, cap, z + 5, z + 14, s.frame, night);
    const apex = pyramid(ctx, cap, z + 14, 26, s.roof, night);
    mast(ctx, apex, 18, state);
  } else if (s.crown === 'step') {
    const c1 = { x0: b.x0 + 0.12, y0: b.y0 + 0.12, x1: b.x1 - 0.12, y1: b.y1 - 0.12 };
    box(ctx, c1, z, z + 9, s.frame, night);
    const apex = pyramid(ctx, c1, z + 9, 14, s.roof, night);
    mast(ctx, apex, 10, state);
  } else {
    box(ctx, grow(b, 0.02), z, z + 3, darker(s.frame, 0.85), night);
    box(ctx, { x0: b.x0 + 0.1, y0: b.y0 + 0.1, x1: b.x0 + 0.42, y1: b.y0 + 0.38 }, z + 3, z + 11, '#7a8492', night);
    if (s.crown === 'antenna') mast(ctx, P(b.x0 + 0.26, b.y0 + 0.24, z + 11), 20, state);
    else beacon(ctx, P(b.x0 + 0.26, b.y0 + 0.24, z + 11), state);
  }
  // A building at work: a pulsing ring of light at the top
  if (win.working && night > 0.35) {
    ctx.globalAlpha = 0.18 + 0.12 * Math.sin(time / 300);
    box(ctx, b, z - 4, z, '#52e08a', 0);
    ctx.globalAlpha = 1;
  }
}

// The poorest building: a one-room wooden shack with a pitched roof
function drawShack(ctx, b, s, win, state) {
  const { night } = state;
  box(ctx, b, 0, s.h, s.wall, night);
  const front = (u, z) => P(b.x0 + (b.x1 - b.x0) * u, b.y1, z);
  poly(ctx, [front(0.12, 0), front(0.4, 0), front(0.4, 7.5), front(0.12, 7.5)], shade(darker(s.wall, 0.55), night));
  const lit = night > 0.35 && !win.decay && rand01(s.seed) < 0.6;
  poly(ctx, [front(0.56, 4), front(0.86, 4), front(0.86, 8), front(0.56, 8)], win.decay ? shade('#22242a', night) : lit ? '#ffd98a' : shade('#9fc3d6', night));
  ridgeRoof(ctx, grow(b, 0.08), s.h, 8, s.roof, night);
}

// Neglect: dirty streaks running down the walls, and weeds along the foot of the building
function drawDecay(ctx, b, h, seed, decay, state) {
  const { night } = state;
  const n = decay === 2 ? 6 : 3;
  ctx.fillStyle = `rgba(28,22,14,${decay === 2 ? 0.3 : 0.2})`;
  ctx.beginPath();
  for (let i = 0; i < n * 2; i++) {
    const left = i % 2 === 0;
    const u = 0.06 + rand01(seed + i * 19) * 0.84;
    const len = h * (0.25 + rand01(seed + i * 23) * 0.6);
    const at = (uu, z) => (left ? P(b.x0 + (b.x1 - b.x0) * uu, b.y1, z) : P(b.x1, b.y1 - (b.y1 - b.y0) * uu, z));
    trace(ctx, [at(u, h), at(u + 0.05, h), at(u + 0.035, h - len), at(u + 0.015, h - len)]);
  }
  ctx.fill();
  ctx.fillStyle = shade(decay === 2 ? '#6f7a3a' : '#6f9247', night);
  ctx.beginPath();
  for (let i = 0; i < n * 2; i++) {
    const left = i % 2 === 0;
    const u = rand01(seed + i * 41);
    const [x, y] = left ? P(b.x0 + (b.x1 - b.x0) * u, b.y1 + 0.04) : P(b.x1 + 0.04, b.y1 - (b.y1 - b.y0) * u);
    const k = 2.5 + rand01(seed + i * 43) * (decay === 2 ? 4.5 : 2.5);
    trace(ctx, [[x - 2.2, y], [x - 1, y - k * 0.7], [x - 0.3, y - 0.5], [x + 0.4, y - k], [x + 1, y - 0.5], [x + 2.2, y - k * 0.6], [x + 2.4, y]]);
  }
  ctx.fill();
}

// Draws everything on a lot. Returns { b: footprint, top: highest point } for labels and hit testing
function drawBuilding(ctx, lot, project, state) {
  const s = specOf(project);
  const working = project.workingCount > 0;
  const dark = state.night > 0.35;
  for (const q of s.parts) {
    if (q.kind === 'trees') {
      q.at.forEach(([x, y], i) => drawTreeAt(ctx, lot.x0 + x, lot.y0 + y, s.seed + q.n * 31 + i * 7, state.night, 0.72));
      continue;
    }
    const b = sub(lot, q.r);
    const tall = q.kind === 'tower';
    const win = {
      seed: q.seed,
      working,
      lit: s.decay === 2 ? 0 : s.decay ? 0.08 : working ? 0.78 : dark ? 0 : 0.25,
      decay: s.decay,
      cool: tall ? 0.45 : 0.1,
      tick: working ? state.time / 2500 : 0,
    };
    if (q.kind === 'house') drawHouse(ctx, b, q, win, state);
    else if (q.kind === 'shop') drawShop(ctx, b, q, win, state);
    else if (q.kind === 'apartment') drawApartment(ctx, b, q, win, state);
    else if (q.kind === 'tower') drawTower(ctx, b, q, win, state);
    else drawShack(ctx, b, q, win, state);
    if (s.decay) drawDecay(ctx, b, tall ? (q.landmark ? 16 : 12) : q.h, q.seed, s.decay, state);
  }
  return { b: inset(lot, 0.05), top: s.top };
}

// ---- Ports: an airport and a railway station ----
// Both stand on their own islands outside the city slab, joined to it by a bridge that carries
// the street straight on, and exist only while a LAN device has control. Commands from that
// device arrive here: tasks come by train, everything else (rename, demolish, approval) by plane.
// Everything is laid out in city coordinates and turned into view coordinates by vr/vp, so the
// islands turn with the map. With the map unturned they are behind the city, top left and top right.
function portsOf(layout, rot) {
  const m = layout.min;
  const vp = (x, y) => rotate(x, y, rot);
  const vr = (x0, y0, x1, y1) => {
    const a = rotate(x0, y0, rot);
    const b = rotate(x1, y1, rot);
    return { x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y) };
  };
  // a direction in city coordinates, as a direction in view coordinates
  const vec = (dx, dy) => {
    const p = rotate(1 + dx, 1 + dy, rot);
    return { x: p.x - 1, y: p.y - 1 };
  };
  const ax0 = m - 5.5;
  const ax1 = m - 1.5; // airport island: x ax0..ax1, y -4..9
  const ry0 = m - 4.5;
  const ry1 = m - 1.5; // station island: x -7..12, y ry0..ry1
  return { m, vp, vr, vec, ax0, ax1, ry0, ry1, bx: ax1 - 2.2, runwayX: ax0 + 0.9, trackY: ry0 + 0.9, platformX: 4.5, gate: vp(ax1 - 0.7, 2.5) };
}

// A slab with thickness. `walls` says which of the two visible sides to draw: a bridge has no end walls.
function slab(ctx, r, top, night, walls = 'LR') {
  if (walls.includes('L')) poly(ctx, [P(r.x0, r.y1), P(r.x1, r.y1), P(r.x1, r.y1, -16), P(r.x0, r.y1, -16)], shade('#6f5d49', night));
  if (walls.includes('R')) poly(ctx, [P(r.x1, r.y1), P(r.x1, r.y0), P(r.x1, r.y0, -16), P(r.x1, r.y1, -16)], shade('#55473a', night));
  flat(ctx, r, top, night);
}

function flat(ctx, r, color, night) {
  const c = night == null ? color : shade(color, night);
  poly(ctx, [P(r.x0, r.y0), P(r.x1, r.y0), P(r.x1, r.y1), P(r.x0, r.y1)], c, c);
}

const ROAD = '#454a54';
const PAVE = '#b7b4ab';

// The ground of both islands and their bridges.
// It is drawn in two passes around the city's own ground: whatever lies behind the city ('under') goes first, so the
// city's tiles cover the foot of a bridge wall; whatever lies in front ('over') goes last, so it covers the city's edge.
function drawPortGround(ctx, ports, night, pass) {
  const { vr, vp, m, ax0, ax1, ry0, ry1, runwayX, trackY } = ports;
  const dark = night > 0.35;
  const white = dark ? '#6f7480' : '#e9ebee';
  const yellow = dark ? '#6f6540' : '#ecc85a';
  const F = (x0, y0, x1, y1, color, n = night) => flat(ctx, vr(x0, y0, x1, y1), color, n);
  const SW = 0.24; // the same sidewalk width as the city's streets, so the kerbs line up at the bridge
  const lo = Math.min(vp(m, m).x, vp(m, m).y, vp(-m + 2, -m + 2).x, vp(-m + 2, -m + 2).y); // the city's far edge in the view
  const side = (r) => (r.x1 - r.x0 > r.y1 - r.y0 ? 'L' : 'R'); // only the long sides of a bridge have walls

  const air = vr(ax0, -4, ax1, 9);
  const rail = vr(-7, ry0, 12, ry1);
  const airBridge = vr(ax1, 2, m, 3);
  const railBridge = vr(2, ry1, 3, m);
  const parts = [
    [
      air,
      () => {
        slab(ctx, air, '#7dbd5c', night);
        // apron, the street leading to the bridge, runway
        F(ax0 + 0.25, -3.75, ax1 - 0.25, 8.75, '#8a8f98');
        F(ax1 - 1.4, 2 + SW, ax1, 3 - SW, ROAD);
        F(ax1 - 0.25, 2, ax1, 2 + SW, PAVE);
        F(ax1 - 0.25, 3 - SW, ax1, 3, PAVE);
        for (let x = ax1 - 1.2; x < ax1 - 0.1; x += 0.5) F(x, 2.48, x + 0.3, 2.52, yellow, null);
        F(runwayX - 0.5, -3.6, runwayX + 0.5, 8.6, '#30343c');
        for (let y = -2.5; y < 7.4; y += 0.7) F(runwayX - 0.035, y, runwayX + 0.035, y + 0.36, white, null);
        for (const y of [-3.45, 7.95]) for (let k = 0; k < 6; k++) F(runwayX - 0.42 + k * 0.15, y, runwayX - 0.34 + k * 0.15, y + 0.5, white, null);
        if (dark) {
          ctx.fillStyle = '#ffe9a8';
          for (let y = -3.6; y <= 8.6; y += 0.8) {
            for (const x of [runwayX - 0.5, runwayX + 0.5]) {
              const v = vp(x, y);
              const p = P(v.x, v.y);
              ctx.beginPath();
              ctx.arc(p[0], p[1], 1.1, 0, Math.PI * 2);
              ctx.fill();
            }
          }
        }
      },
    ],
    [
      rail,
      () => {
        slab(ctx, rail, '#7dbd5c', night);
        // forecourt, the street leading to the bridge, ballast, sleepers, rails, platform
        F(0.4, trackY + 0.55, 8.6, ry1 - 0.25, '#cfc7b3');
        F(2 + SW, ry1 - 0.7, 3 - SW, ry1, ROAD);
        F(2, ry1 - 0.25, 2 + SW, ry1, PAVE);
        F(3 - SW, ry1 - 0.25, 3, ry1, PAVE);
        for (let y = ry1 - 0.6; y < ry1 - 0.1; y += 0.5) F(2.48, y, 2.52, y + 0.3, yellow, null);
        F(-7, trackY - 0.42, 12, trackY + 0.42, '#8d8778');
        for (let x = -6.85; x < 12; x += 0.3) F(x, trackY - 0.3, x + 0.06, trackY + 0.3, '#5c4a3a');
        for (const dy of [-0.2, 0.2]) F(-7, trackY + dy - 0.02, 12, trackY + dy + 0.02, '#d5d9de');
        F(0.6, trackY + 0.5, 8.4, trackY + 0.95, '#b9b4a6');
        F(0.6, trackY + 0.5, 8.4, trackY + 0.56, dark ? '#8a7a3a' : '#f2c94c', null);
      },
    ],
    [
      airBridge,
      () => {
        // a street like the city's: a sidewalk on each side, the roadway between them, a centre line
        slab(ctx, airBridge, PAVE, night, side(airBridge));
        F(ax1, 2 + SW, m, 3 - SW, ROAD);
        for (let x = ax1 + 0.1; x < m - 0.2; x += 0.5) F(x, 2.48, x + 0.3, 2.52, yellow, null);
      },
    ],
    [
      railBridge,
      () => {
        slab(ctx, railBridge, PAVE, night, side(railBridge));
        F(2 + SW, ry1, 3 - SW, m, ROAD);
        for (let y = ry1 + 0.1; y < m - 0.2; y += 0.5) F(2.48, y, 2.52, y + 0.3, yellow, null);
      },
    ],
  ];
  parts
    .filter(([r]) => (r.x1 <= lo + 0.01 || r.y1 <= lo + 0.01) === (pass === 'under'))
    .sort((p, q) => p[0].x0 + p[0].y0 - (q[0].x0 + q[0].y0))
    .forEach((p) => p[1]());
}

const colsOf = (b, face) => Math.max(2, Math.round((face === 'L' ? b.x1 - b.x0 : b.y1 - b.y0) * 3));
const mid = (b, z) => P((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, z);

function drawTerminal(ctx, ports, state) {
  const { night } = state;
  const o = { seed: 77, working: true, lit: 0.8, cool: 0.5, tick: 0, style: 'glass', floorH: 9, glass: '#5f9ac0' };
  const term = ports.vr(ports.bx + 0.5, 3.5, ports.bx + 1.7, 7.6);
  box(ctx, term, 0, 20, '#e3e6ea', night);
  facade(ctx, term, 'R', 2, 19, { ...o, cols: colsOf(term, 'R') }, state);
  facade(ctx, term, 'L', 2, 19, { ...o, cols: colsOf(term, 'L') }, state);
  box(ctx, grow(term, 0.05), 20, 23, '#8f98a6', night);
  return mid(term, 46);
}

function drawControlTower(ctx, ports, state) {
  const { night } = state;
  const tw = ports.vr(ports.bx + 0.75, 0.5, ports.bx + 1.2, 0.95);
  box(ctx, tw, 0, 52, '#d5dae0', night);
  box(ctx, grow(tw, 0.12), 52, 62, night > 0.35 ? '#ffe7b0' : '#5f9ac0', night > 0.35 ? 0 : night);
  box(ctx, grow(tw, 0.15), 62, 65, '#7f8996', night);
  beacon(ctx, mid(tw, 70), state);
}

function drawHangar(ctx, ports, state) {
  const { night } = state;
  const h = ports.vr(ports.bx + 0.4, -3.2, ports.bx + 1.7, -0.9);
  box(ctx, h, 0, 15, '#b9c2cc', night);
  ridgeRoof(ctx, grow(h, 0.04), 15, 7, '#6f7f92', night);
}

function drawStation(ctx, ports, state) {
  const { night } = state;
  const hall = ports.vr(3.6, ports.ry1 - 1.2, 7.6, ports.ry1 - 0.4);
  box(ctx, hall, 0, 17, '#e8d9b8', night);
  const o = { seed: 31, working: true, lit: 0.75, cool: 0.1, tick: 0, floorH: 8, glass: '#5f86b8' };
  facade(ctx, hall, 'L', 2, 16, { ...o, cols: colsOf(hall, 'L') }, state);
  facade(ctx, hall, 'R', 2, 16, { ...o, cols: colsOf(hall, 'R') }, state);
  ridgeRoof(ctx, grow(hall, 0.06), 17, 8, '#a23f52', night);
  // Clock tower
  const tw = ports.vr(5.3, ports.ry1 - 1.1, 5.9, ports.ry1 - 0.5);
  box(ctx, tw, 17, 40, '#e8d9b8', night);
  pyramid(ctx, grow(tw, 0.05), 40, 12, '#a23f52', night);
  const c = P((tw.x0 + tw.x1) / 2, tw.y1, 33);
  ctx.fillStyle = night > 0.35 ? '#fff3c4' : '#ffffff';
  ctx.beginPath();
  ctx.arc(c[0], c[1], 3.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#333';
  ctx.lineWidth = 0.7;
  ctx.beginPath();
  ctx.moveTo(c[0], c[1]);
  ctx.lineTo(c[0], c[1] - 2.4);
  ctx.moveTo(c[0], c[1]);
  ctx.lineTo(c[0] + 1.6, c[1] + 0.6);
  ctx.stroke();
  return mid(tw, 62);
}

// The platform canopy stands between the track and the hall
function drawCanopy(ctx, ports, state) {
  const { night } = state;
  const y = ports.trackY + 0.5;
  for (let x = 1.2; x <= 7.8; x += 1.65) box(ctx, ports.vr(x - 0.04, y + 0.1, x + 0.04, y + 0.18), 0, 11, '#59606b', night);
  box(ctx, ports.vr(0.8, y - 0.05, 8.2, y + 0.4), 11, 12.5, '#59606b', night);
}

function label(ctx, x, y, z, text) {
  const [bx, by] = P(x, y, z);
  ctx.font = '600 8px system-ui, "Microsoft JhengHei", sans-serif';
  const w = ctx.measureText(text).width + 10;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.roundRect(bx - w / 2, by - 6, w, 12, 4);
  ctx.fill();
  poly(ctx, [[bx - 3, by + 5.5], [bx + 3, by + 5.5], [bx, by + 9]], '#ffffff');
  ctx.fillStyle = '#22263a';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, bx, by + 0.5);
}

// A plane at city position (x, y), its nose toward +y in city coordinates
function drawPlane(ctx, ports, x, y, z, state, alpha, text) {
  const { night } = state;
  const c = ports.vp(x, y);
  const g = P(c.x, c.y);
  ctx.globalAlpha = alpha * Math.max(0.08, 0.28 - z / 400);
  ctx.fillStyle = '#080c1e';
  ctx.beginPath();
  ctx.ellipse(g[0], g[1], 26, 11, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = alpha;
  const wing = shade('#cfd6de', night);
  const pt = (dx, dy, h) => {
    const v = ports.vp(x + dx * 1.7, y + dy * 1.7);
    return P(v.x, v.y, z + h);
  };
  const part = (x0, y0, x1, y1) => ports.vr(x + x0 * 1.7, y + y0 * 1.7, x + x1 * 1.7, y + y1 * 1.7);
  poly(ctx, [pt(-0.44, -0.12, 4), pt(-0.44, -0.02, 4), pt(-0.06, 0.14, 4), pt(0.06, 0.14, 4), pt(0.44, -0.02, 4), pt(0.44, -0.12, 4), pt(0.06, -0.04, 4), pt(-0.06, -0.04, 4)], wing);
  poly(ctx, [pt(-0.2, -0.34, 5), pt(-0.2, -0.28, 5), pt(0.2, -0.28, 5), pt(0.2, -0.34, 5)], wing);
  box(ctx, part(-0.06, -0.34, 0.06, 0.3), z + 1.5, z + 7, '#f4f6f8', night);
  box(ctx, part(-0.045, 0.3, 0.045, 0.38), z + 2.2, z + 6, '#dfe4ea', night);
  box(ctx, part(-0.015, -0.34, 0.015, -0.2), z + 7, z + 14, '#d9483b', night);
  if (night > 0.35) {
    const n = pt(0, 0.4, 4);
    ctx.fillStyle = '#fff3c4';
    ctx.beginPath();
    ctx.arc(n[0], n[1], 2, 0, Math.PI * 2);
    ctx.fill();
  }
  if (text) label(ctx, c.x, c.y, z + 28, text);
  ctx.globalAlpha = 1;
}

// A plane's whole flight is a function of the time since it was sent: approach, landing roll, stop, fade
const PLANE_LANDED = 5.8; // seconds until it has stopped
function drawPlanes(ctx, ports, state) {
  for (const p of state.planes) {
    const t = (state.time - p.t0) / 1000;
    if (t < 0 || t > 12) continue;
    let y;
    let z = 0;
    if (t < 3.2) {
      const k = t / 3.2;
      y = -15 + 12 * k;
      z = 95 * (1 - k) * (1 - k);
    } else {
      const k = Math.min(1, (t - 3.2) / (PLANE_LANDED - 3.2));
      y = -3 + 9.4 * (1 - (1 - k) * (1 - k));
    }
    drawPlane(ctx, ports, ports.runwayX, y, z, state, t > 11 ? Math.max(0, 12 - t) : 1, t > 3.2 ? p.label : null);
  }
}

// A train rolls in along the track, stops at the platform and leaves at the other end
function drawTrains(ctx, ports, state) {
  const { night } = state;
  for (const tr of state.trains) {
    const t = (state.time - tr.t0) / 1000;
    if (t < 0 || t > 11) continue;
    const stop = ports.platformX + 2.4; // where the nose stops
    let nose;
    if (t < 3.5) nose = -8 + (stop + 8) * (1 - Math.pow(1 - t / 3.5, 2));
    else if (t < 7.5) nose = stop;
    else nose = stop + Math.pow((t - 7.5) / 3.5, 2) * (18 - stop);
    const y = ports.trackY;
    const cars = [];
    for (let k = 0; k < 4; k++) {
      const x1 = Math.min(12, nose - k * 1.32);
      const x0 = Math.max(-7, nose - k * 1.32 - 1.22);
      if (x1 - x0 > 0.05) cars.push({ k, b: ports.vr(x0, y - 0.2, x1, y + 0.2) }); // the rest is beyond the ends of the island
    }
    cars.sort((a, b) => a.b.x0 + a.b.y0 - (b.b.x0 + b.b.y0));
    for (const { k, b } of cars) {
      box(ctx, b, 1.5, 10, k === 0 ? '#d9483b' : '#e9edf1', night);
      box(ctx, grow(b, 0.008), 5.2, 8.2, night > 0.35 ? '#ffe7b0' : k === 0 ? '#f4f6f8' : '#59606b', night > 0.35 ? 0 : night);
      box(ctx, grow(b, -0.03), 10, 11, '#8f98a6', night);
    }
    if (t >= 3.5 && t < 7.5) {
      const v = ports.vp(ports.platformX, y);
      label(ctx, v.x, v.y, 26, tr.label);
    }
  }
}

// ---- Demolition ----
// A crew drives from the airport (a remote command) or from City Hall (the mayor's own click) to
// the building, takes it down floor by floor from the top, loads the rubble, and drives back the
// way it came. `d.start` is when the crew sets off.
const CREW_SPEED = 4.2; // tiles per second
const TEAR_DOWN = 4; // seconds the building takes to come down
const RUBBLE = 2.2; // seconds the rubble stays before the lot is cleared

function crewPath(d, lot, hall, ports) {
  const from = d.from === 'airport' ? ports.gate : { x: hall.x0 + 1, y: hall.y1 + 0.5 };
  const pts = [from];
  const add = (x, y) => {
    const l = pts[pts.length - 1];
    if (Math.abs(l.x - x) + Math.abs(l.y - y) > 0.01) pts.push({ x, y });
  };
  const rx = lot.x0 - 0.5; // the street on the west side of the lot
  const ry = lot.y1 + 0.5; // the street in front of it
  const onRow = Math.abs(m3(Math.floor(from.y)) - 2) < 0.01 && Math.abs(from.y - Math.floor(from.y) - 0.5) < 0.01;
  if (onRow) {
    add(rx, from.y);
    add(rx, ry);
  } else add(from.x, ry);
  add(lot.x0 + 1.3, ry);
  return pts;
}

function pathLength(pts) {
  let n = 0;
  for (let i = 1; i < pts.length; i++) n += Math.abs(pts[i].x - pts[i - 1].x) + Math.abs(pts[i].y - pts[i - 1].y);
  return n;
}

function pointOn(pts, dist) {
  let left = Math.max(0, dist);
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const len = Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
    if (left <= len || i === pts.length - 1) {
      const k = len ? Math.min(1, left / len) : 0;
      return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, axis: a.x === b.x ? 1 : 0, dir: Math.sign(a.x === b.x ? b.y - a.y : b.x - a.x) || 1 };
    }
    left -= len;
  }
  return { ...pts[0], axis: 0, dir: 1 };
}

// Where a demolition stands right now
function demolitionPhase(d, lot, hall, ports, time) {
  const pts = crewPath(d, lot, hall, ports);
  const travel = pathLength(pts) / CREW_SPEED;
  const t = (time - d.start) / 1000;
  const leave = travel + 0.4 + TEAR_DOWN + RUBBLE; // when the crew sets off for home
  return { pts, travel, t, collapse: Math.max(0, Math.min(1, (t - travel - 0.4) / TEAR_DOWN)), back: t - leave, done: t > leave + travel + 0.6 };
}

const CREW = [
  { color: '#f2b632', kind: 'dozer' },
  { color: '#e07b39', kind: 'crane' },
  { color: '#d9c23a', kind: 'truck' },
];

function drawCrewVehicle(ctx, v, kind, color, state) {
  const { night } = state;
  drawCar(ctx, { x: v.x, y: v.y, axis: v.axis, dir: v.dir, color }, night);
  const fx = v.axis ? 0 : v.dir;
  const fy = v.axis ? v.dir : 0;
  if (kind === 'dozer') {
    // blade across the front
    const cx = v.x + fx * 0.3;
    const cy = v.y + fy * 0.3;
    box(ctx, v.axis ? { x0: cx - 0.14, x1: cx + 0.14, y0: cy - 0.03, y1: cy + 0.03 } : { x0: cx - 0.03, x1: cx + 0.03, y0: cy - 0.14, y1: cy + 0.14 }, 0.5, 5, '#8f98a6', night);
  } else if (kind === 'crane') {
    // boom with a wrecking ball that swings while the building comes down
    const a = P(v.x, v.y, 7.5);
    const swing = v.working ? Math.sin(state.time / 260) * 0.22 : 0;
    const tip = P(v.x + fx * 0.5 + (v.working ? v.aimX : 0) * 0.35, v.y + fy * 0.5 + (v.working ? v.aimY : 0) * 0.35, 30);
    ctx.strokeStyle = shade('#3b4452', night);
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(tip[0], tip[1]);
    ctx.stroke();
    const ball = [tip[0] + swing * 30, tip[1] + 13 - Math.abs(swing) * 6];
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.moveTo(tip[0], tip[1]);
    ctx.lineTo(ball[0], ball[1]);
    ctx.stroke();
    ctx.fillStyle = shade('#2b2f38', night);
    ctx.beginPath();
    ctx.arc(ball[0], ball[1], 2.6, 0, Math.PI * 2);
    ctx.fill();
  } else {
    const cx = v.x - fx * 0.08;
    const cy = v.y - fy * 0.08;
    box(ctx, v.axis ? { x0: cx - 0.09, x1: cx + 0.09, y0: cy - 0.16, y1: cy + 0.16 } : { x0: cx - 0.16, x1: cx + 0.16, y0: cy - 0.09, y1: cy + 0.09 }, 4.5, 7, '#7a5a3a', night);
  }
  // amber warning light
  if (Math.floor(state.time / 300) % 2) {
    const l = P(v.x, v.y, 9.5);
    ctx.fillStyle = '#ffb703';
    ctx.beginPath();
    ctx.arc(l[0], l[1], 1.5, 0, Math.PI * 2);
    ctx.fill();
  }
}

// Dust and rubble over a lot while its building comes down
function drawDust(ctx, lot, collapse, top, state) {
  if (collapse <= 0) return;
  const fade = collapse < 1 ? 1 : 0.6;
  for (let i = 0; i < 16; i++) {
    const life = (state.time / 1400 + i * 0.37) % 1;
    const x = lot.x0 + rand01(i * 13 + 5) * 2;
    const y = lot.y0 + rand01(i * 29 + 3) * 2;
    const [px, py] = P(x, y, top + life * 16);
    ctx.globalAlpha = (1 - life) * 0.55 * fade;
    ctx.fillStyle = state.night > 0.35 ? '#7d7a86' : '#d8cfc0';
    ctx.beginPath();
    ctx.arc(px, py, 5 + life * 9, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  if (collapse > 0.25) {
    const n = Math.round(collapse * 9);
    for (let i = 0; i < n; i++) {
      const x = lot.x0 + 0.2 + rand01(i * 7 + 1) * 1.4;
      const y = lot.y0 + 0.2 + rand01(i * 11 + 2) * 1.4;
      const s = 0.12 + rand01(i * 5) * 0.2;
      box(ctx, { x0: x, x1: x + s, y0: y, y1: y + s }, 0, 2 + rand01(i * 3) * 5, ['#9a8f80', '#b0a595', '#7d7468'][i % 3], state.night);
    }
  }
}

const PALACE_TOP = 118;

function drawPalace(ctx, lot, state) {
  const { time } = state;
  const night = state.night * 0.4; // it is floodlit at night, so it does not go dark like the other buildings
  const base = inset(lot, -0.12);
  box(ctx, base, 0, 4, '#cfc9ba', night);
  box(ctx, inset(lot, -0.04), 4, 8, '#ddd8ca', night);
  const b = inset(lot, 0.15);
  box(ctx, b, 8, 54, '#f5f1e6', night);
  facade(ctx, b, 'L', 16, 46, { style: 'punched', cols: 5, floorH: 15, glass: '#8fb4c8', wall: '#f5f1e6', seed: 7, lit: 0.85, cool: 0, tick: 0 }, state);
  facade(ctx, b, 'R', 16, 46, { style: 'punched', cols: 5, floorH: 15, glass: '#8fb4c8', wall: '#f5f1e6', seed: 7, lit: 0.85, cool: 0, tick: 0 }, state);
  // Colonnade
  ctx.lineWidth = 2.6;
  ctx.strokeStyle = shade('#ffffff', night, 0.5);
  ctx.beginPath();
  for (let k = 0; k <= 10; k++) {
    const u = k / 10;
    for (const [a, c] of [
      [P(b.x0 + (b.x1 - b.x0) * u, b.y1 + 0.06, 8), P(b.x0 + (b.x1 - b.x0) * u, b.y1 + 0.06, 50)],
      [P(b.x1 + 0.06, b.y1 - (b.y1 - b.y0) * u, 8), P(b.x1 + 0.06, b.y1 - (b.y1 - b.y0) * u, 50)],
    ]) {
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(c[0], c[1]);
    }
  }
  ctx.stroke();
  box(ctx, inset(lot, 0.05), 54, 60, '#e6dfcd', night);
  // Drum and dome
  const drum = inset(lot, 0.62);
  box(ctx, drum, 60, 70, '#efe9da', night);
  const c = P(lot.x0 + 1, lot.y0 + 1, 70);
  const gold = shade('#e2b84a', night, 0.3);
  ctx.fillStyle = gold;
  ctx.beginPath();
  ctx.ellipse(c[0], c[1], 22, 11, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(c[0], c[1], 22, 27, 0, Math.PI, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = shade('#f6e08f', night, 0.3);
  ctx.beginPath();
  ctx.ellipse(c[0] - 7, c[1] - 11, 5, 11, 0.3, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = shade('#b98f2c', night, 0.3);
  ctx.beginPath();
  ctx.ellipse(c[0] + 11, c[1] - 6, 6, 16, -0.25, 0, Math.PI * 2);
  ctx.fill();
  // Flag
  const topY = c[1] - 27;
  ctx.strokeStyle = shade('#8a8578', night);
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(c[0], topY);
  ctx.lineTo(c[0], topY - 22);
  ctx.stroke();
  const w = Math.sin(time / 300) * 2;
  poly(ctx, [[c[0], topY - 22], [c[0] + 14, topY - 19 + w], [c[0], topY - 13]], shade('#d1495b', night, 0.3));
  return { b: base, top: PALACE_TOP };
}

function drawTree(ctx, tx, ty, seed, night) {
  drawTreeAt(ctx, tx + 0.3 + rand01(seed + 3) * 0.4, ty + 0.3 + rand01(seed + 4) * 0.4, seed, night);
}

function drawTreeAt(ctx, wx, wy, seed, night, scale = 1) {
  const p = P(wx, wy);
  const s = (0.8 + rand01(seed) * 0.55) * scale;
  ctx.fillStyle = `rgba(8,12,30,${0.22 - night * 0.1})`;
  ctx.beginPath();
  ctx.ellipse(p[0] + 7 * s, p[1] - 1, 10 * s, 4 * s, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = shade('#5a3f2a', night);
  ctx.fillRect(p[0] - 1.3, p[1] - 9 * s, 2.6, 9 * s);
  const disc = (dx, dy, r, color) => {
    ctx.fillStyle = shade(color, night);
    ctx.beginPath();
    ctx.arc(p[0] + dx * s, p[1] + dy * s, r * s, 0, Math.PI * 2);
    ctx.fill();
  };
  if (seed % 5 === 0) {
    // Conifer: three tiers of crown tapering upward, the right half in shade
    for (let k = 0; k < 3; k++) {
      const y = p[1] - (7 + k * 7) * s;
      const w = (8 - k * 2) * s;
      poly(ctx, [[p[0] - w, y], [p[0], y - 12 * s], [p[0], y]], shade('#3f7d4a', night));
      poly(ctx, [[p[0], y], [p[0], y - 12 * s], [p[0] + w, y]], shade('#2c5f38', night));
    }
    return;
  }
  const hue = seed % 3;
  const base = ['#2f6b3c', '#356f33', '#3a6e45'][hue];
  const mid = ['#3f8a4c', '#4b8f3f', '#4a8d58'][hue];
  const lit = ['#63b068', '#74b45a', '#6fb47c'][hue];
  disc(2.5, -12, 7.5, base); // the shaded side
  disc(-3, -12.5, 7, base);
  disc(0, -15.5, 8, mid);
  disc(-3.5, -17, 5, mid);
  disc(-2.5, -19, 3.6, lit); // the lit side
  disc(-5.5, -14.5, 2.4, lit);
}

const m3 = (v) => ((v % PITCH) + PITCH) % PITCH;
const WALK = 0.38;

// Residents walk on the sidewalk at the roadside, never in the roadway. Along a road they keep to one side;
// inside an intersection they round the sidewalk corner and cross on the crosswalk along its edge.
function walkPos(pos) {
  const dRow = Math.abs(m3(pos.y) - 2.5);
  const dCol = Math.abs(m3(pos.x) - 2.5);
  return {
    x: pos.x - (dCol < 0.5 ? WALK * (1 - dCol / 0.5) : 0),
    y: pos.y - (dRow < 0.5 ? WALK * (1 - dRow / 0.5) : 0),
  };
}

function drawCar(ctx, car, night) {
  const { x, y, axis, dir } = car;
  const b = axis ? { x0: x - 0.1, x1: x + 0.1, y0: y - 0.26, y1: y + 0.26 } : { x0: x - 0.26, x1: x + 0.26, y0: y - 0.1, y1: y + 0.1 };
  const c = P(x, y);
  ctx.fillStyle = 'rgba(8,12,30,0.28)';
  ctx.beginPath();
  ctx.ellipse(c[0], c[1], axis ? 13 : 13, 6.5, 0, 0, Math.PI * 2);
  ctx.fill();
  box(ctx, b, 1, 4.5, car.color, night);
  const cab = axis ? { x0: b.x0 + 0.015, x1: b.x1 - 0.015, y0: y - 0.13, y1: y + 0.12 } : { x0: x - 0.13, x1: x + 0.12, y0: b.y0 + 0.015, y1: b.y1 - 0.015 };
  box(ctx, cab, 4.5, 7.5, night > 0.35 ? '#1c2230' : '#3a4656', night);
  if (night > 0.35) {
    const front = axis ? P(x, y + dir * 0.3, 2.5) : P(x + dir * 0.3, y, 2.5);
    const ahead = axis ? P(x, y + dir * 0.75, 0) : P(x + dir * 0.75, y, 0);
    ctx.fillStyle = 'rgba(255,238,190,0.16)';
    ctx.beginPath();
    ctx.ellipse(ahead[0], ahead[1], 15, 7.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fff3c4';
    ctx.beginPath();
    ctx.arc(front[0], front[1], 1.5, 0, Math.PI * 2);
    ctx.fill();
    const back = axis ? P(x, y - dir * 0.27, 2.5) : P(x - dir * 0.27, y, 2.5);
    ctx.fillStyle = '#ff5a4d';
    ctx.beginPath();
    ctx.arc(back[0], back[1], 1.2, 0, Math.PI * 2);
    ctx.fill();
  }
}

// Street lamps at the intersections
function drawLamp(ctx, lx, ly, night) {
  const base = P(lx, ly);
  const top = [base[0], base[1] - 22];
  ctx.strokeStyle = shade('#59616e', night, 0.4);
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(base[0], base[1]);
  ctx.lineTo(top[0], top[1]);
  ctx.lineTo(top[0] + 5, top[1] + 1.5);
  ctx.stroke();
  const lit = night > 0.35;
  if (lit) {
    ctx.fillStyle = 'rgba(255,220,140,0.28)';
    ctx.beginPath();
    ctx.arc(top[0] + 5, top[1] + 2.5, 6, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = lit ? '#ffe9b0' : shade('#d9dde3', night);
  ctx.beginPath();
  ctx.arc(top[0] + 5, top[1] + 2.5, 1.7, 0, Math.PI * 2);
  ctx.fill();
}

const CAPS = { claude: '#d9825b', codex: '#2fa58a', gemini: '#4f8fe8', ingest: '#a7afc0' };

// A resident on the way to City Hall takes a car. It is the only traffic in the city.
function drawRide(ctx, npc, state) {
  const h = npc.head;
  const lx = npc.pos.x - h.y * 0.13; // keep to the right-hand lane
  const ly = npc.pos.y + h.x * 0.13;
  const v = rotate(lx, ly, state.rot);
  const v2 = rotate(lx + h.x, ly + h.y, state.rot);
  const axis = Math.abs(v2.y - v.y) > Math.abs(v2.x - v.x) ? 1 : 0;
  const dir = Math.sign(axis ? v2.y - v.y : v2.x - v.x) || 1;
  drawCar(ctx, { x: v.x, y: v.y, axis, dir, color: npc.shirt }, state.night);
  const [x, y] = P(v.x, v.y);
  if (state.selectedNpc === npc.id) {
    ctx.strokeStyle = '#ffb703';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.ellipse(x, y, 16, 8, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  const asking = npc.reason === 'question';
  const by = y - 20;
  ctx.fillStyle = asking ? '#ffb703' : '#e63946';
  ctx.beginPath();
  ctx.roundRect(x - 6, by - 6, 12, 12, 4);
  ctx.fill();
  ctx.font = '600 8px system-ui, sans-serif';
  ctx.fillStyle = asking ? '#22263a' : '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(asking ? '?' : '!', x, by + 0.5);
  return { id: npc.id, x, y: y - 5 };
}

// A resident with nothing to do, slacking off at its own front door. Drawn in screen space at its feet.
function drawSlacker(ctx, npc, state) {
  const { night, time } = state;
  const w = walkPos(npc.pos);
  const v = rotate(w.x, w.y, state.rot);
  const [x, y] = P(v.x, v.y);
  const t = time / 1000 + npc.phase;
  const kind = npc.slack;
  const shirt = shade(npc.shirt, night, 0.4);
  const skin = shade(npc.skin, night, 0.4);
  const cap = shade(CAPS[npc.agent.provider] || npc.hair, night, 0.3);
  const line = (pts, color, width) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    pts.forEach((p, i) => (i ? ctx.lineTo(x + p[0], y + p[1]) : ctx.moveTo(x + p[0], y + p[1])));
    ctx.stroke();
  };
  const dot = (dx, dy, r, color) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x + dx, y + dy, r, 0, Math.PI * 2);
    ctx.fill();
  };
  if (state.selectedNpc === npc.id) {
    ctx.strokeStyle = '#ffb703';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.ellipse(x, y, 13, 6, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  ctx.beginPath();
  ctx.ellipse(x, y, 11, 4, 0, 0, Math.PI * 2);
  ctx.fill();

  if (kind === 'lounge' || kind === 'nap') {
    // Deck chair with a parasol; the resident lies back in it
    line([[9, -1], [9, -27]], shade('#8a6b4a', night), 1.2);
    ctx.fillStyle = shade(kind === 'nap' ? '#e9c46a' : '#e76f51', night, 0.4);
    ctx.beginPath();
    ctx.moveTo(x - 3, y - 25);
    ctx.quadraticCurveTo(x + 9, y - 37, x + 21, y - 25);
    ctx.closePath();
    ctx.fill();
    line([[-10, -9], [-3, -2], [9, -2]], shade('#8a6b4a', night), 1.6);
    line([[-7, -1], [-5, -4]], shade('#8a6b4a', night), 1.2);
    line([[6, 0], [6, -2]], shade('#8a6b4a', night), 1.2);
    line([[-8, -10], [-2, -4]], shade('#f4f1e8', night, 0.4), 3); // canvas of the chair
    line([[-7, -11], [-2, -5]], shirt, 5); // body, lying back
    line([[-1, -5], [6, -4], [9, -1]], shade('#33384a', night, 0.4), 2.6); // legs stretched out
    dot(-9.5, -14.5, 3.6, skin);
    if (kind === 'nap') {
      // hat tipped over the face
      ctx.fillStyle = cap;
      ctx.beginPath();
      ctx.ellipse(x - 8.5, y - 16, 4.6, 2.2, -0.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#cfd8ff';
      ctx.font = '600 7px system-ui, sans-serif';
      ctx.textAlign = 'left';
      for (let i = 0; i < 2; i++) {
        const k = (t / 2.2 + i * 0.5) % 1;
        ctx.globalAlpha = 1 - k;
        ctx.fillText('z', x - 6 + k * 6 + i * 2, y - 20 - k * 10);
      }
      ctx.globalAlpha = 1;
    } else {
      ctx.fillStyle = cap;
      ctx.beginPath();
      ctx.arc(x - 9.5, y - 15.5, 3.9, Math.PI * 1.1, Math.PI * 2.05);
      ctx.fill();
      // a drink with a straw, lifted now and then
      const sip = Math.max(0, Math.sin(t * 0.9)) * 3;
      line([[-4, -8], [0, -9 - sip]], skin, 1.6);
      ctx.fillStyle = shade('#7fd1e8', night, 0.3);
      ctx.fillRect(x - 0.5, y - 13 - sip, 3, 4.5);
      line([[1.5, -13 - sip], [3, -16 - sip]], '#ffffff', 0.8);
    }
  } else if (kind === 'phone') {
    // Sitting on a crate, scrolling a phone
    ctx.fillStyle = shade('#a9773f', night);
    ctx.fillRect(x - 5, y - 6, 10, 6);
    line([[-2, -6], [3, -5], [3, -1]], shade('#33384a', night, 0.4), 2.6);
    ctx.fillStyle = shirt;
    ctx.beginPath();
    ctx.roundRect(x - 4.5, y - 15, 8, 9.5, 2);
    ctx.fill();
    dot(0, -18 + Math.sin(t * 0.7) * 0.3, 3.8, skin);
    ctx.fillStyle = cap;
    ctx.beginPath();
    ctx.arc(x, y - 19, 4.1, Math.PI, Math.PI * 2);
    ctx.fill();
    line([[2, -11], [5.5, -10 + Math.sin(t * 5) * 0.4]], skin, 1.5);
    ctx.fillStyle = night > 0.35 ? '#bfe6ff' : '#e9f6ff';
    ctx.fillRect(x + 4.5, y - 13.5, 2.6, 4.2);
  } else {
    // Keeping a ball up
    const hop = Math.abs(Math.sin(t * 3.2));
    ctx.fillStyle = shade('#33384a', night, 0.4);
    ctx.fillRect(x - 3, y - 5, 2.4, 5);
    ctx.fillRect(x + 0.6, y - 5 - (hop < 0.25 ? 2 : 0), 2.4, 5);
    ctx.fillStyle = shirt;
    ctx.beginPath();
    ctx.roundRect(x - 4, y - 14, 8, 10, 2);
    ctx.fill();
    dot(0, -17.5, 4, skin);
    ctx.fillStyle = cap;
    ctx.beginPath();
    ctx.arc(x, y - 18.5, 4.3, Math.PI, Math.PI * 2);
    ctx.fill();
    dot(7, -3 - hop * 15, 2.6, '#ffffff');
    dot(7, -3 - hop * 15, 1, '#33384a');
  }
  return { id: npc.id, x, y: y - 10 };
}

function drawNpc(ctx, npc, state) {
  if (npc.riding) return drawRide(ctx, npc, state);
  if (npc.lounging) return drawSlacker(ctx, npc, state);
  const { night, time } = state;
  const w = walkPos(npc.pos);
  const v = rotate(w.x, w.y, state.rot);
  const [x, y0] = P(v.x, v.y);
  const t = time / 1000;
  // Subagents are smaller: drawn scaled down around the feet
  const small = npc.agent.parent ? 0.76 : 1;
  const y = small === 1 ? y0 : 0;
  if (small !== 1) {
    ctx.save();
    ctx.translate(x * (1 - small), y0);
    ctx.scale(small, small);
  }
  const step = npc.walking ? Math.sin(t * 11 + npc.phase) : 0;
  const bob = npc.walking ? Math.abs(step) * 1.5 : npc.mode === 'work' ? Math.sin(t * 6 + npc.phase) * 0.4 : 0;

  if (state.selectedNpc === npc.id) {
    ctx.strokeStyle = '#ffb703';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.ellipse(x, y, 9, 4.5, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.beginPath();
  ctx.ellipse(x, y, 5, 2.5, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = shade('#33384a', night, 0.4);
  ctx.fillRect(x - 3, y - 5 - Math.max(0, step) * 1.5, 2.4, 5);
  ctx.fillRect(x + 0.6, y - 5 - Math.max(0, -step) * 1.5, 2.4, 5);
  ctx.fillStyle = shade(npc.shirt, night, 0.4);
  ctx.beginPath();
  ctx.roundRect(x - 4, y - 14 - bob, 8, 10, 2);
  ctx.fill();
  ctx.fillStyle = shade(npc.skin, night, 0.4);
  ctx.beginPath();
  ctx.arc(x, y - 17.5 - bob, 4, 0, Math.PI * 2);
  ctx.fill();
  // The hat colour shows which platform's agent it is
  ctx.fillStyle = shade(CAPS[npc.agent.provider] || npc.hair, night, 0.3);
  ctx.beginPath();
  ctx.arc(x, y - 18.5 - bob, 4.3, Math.PI, Math.PI * 2);
  ctx.fill();
  ctx.fillRect(x - 4.3, y - 19 - bob, 8.6 + 2 * npc.facing, 1.4);

  if (npc.errand === 'back') {
    // The new task, on paper, held up while running home
    const px = x + 5.5 * npc.facing;
    const py = y - 13 - bob - Math.abs(step) * 0.8;
    ctx.fillStyle = shade(npc.skin, night, 0.4);
    ctx.fillRect(px - 1, py - 1, 2, 2.4);
    ctx.fillStyle = shade('#fffdf4', night, 0.2);
    ctx.fillRect(px - 3, py - 8.5, 6, 7.5);
    ctx.fillStyle = shade('#8f98ab', night, 0.2);
    for (let i = 0; i < 3; i++) ctx.fillRect(px - 2, py - 7 + i * 1.9, 4, 0.7);
    ctx.fillStyle = shade('#e63946', night, 0.2);
    ctx.fillRect(px + 0.6, py - 2.6, 1.6, 1.2);
  }

  if (npc.mode === 'work' && !npc.walking) {
    // Laptop
    ctx.fillStyle = night > 0.35 ? '#bfe6ff' : '#e9f6ff';
    ctx.fillRect(x + 4 * npc.facing - 2.5, y - 12, 5, 3.5);
    ctx.fillStyle = '#4a5160';
    ctx.fillRect(x + 4 * npc.facing - 3, y - 8.5, 6, 1.2);
  }

  let label = null;
  let bg = '#ffffff';
  let fg = '#22263a';
  if (npc.mode === 'petition') {
    // red "!" for an approval or an error, amber "?" for a question
    const asking = npc.reason === 'question';
    label = asking ? '?' : '!';
    bg = asking ? '#ffb703' : '#e63946';
    fg = asking ? '#22263a' : '#ffffff';
  } else if (npc.mode === 'work' && !npc.walking) {
    const a = npc.agent.activity;
    label = a && a.kind === 'tool' ? a.name.replace(/^mcp__.*__/, '') : '…';
    if (label.length > 12) label = label.slice(0, 11) + '…';
  }
  if (label) {
    const by = y - 30 - bob + Math.sin(t * 3 + npc.phase) * 1.2;
    ctx.font = '600 8px system-ui, sans-serif';
    const w = Math.max(12, ctx.measureText(label).width + 8);
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.roundRect(x - w / 2, by - 6, w, 12, 4);
    ctx.fill();
    poly(ctx, [[x - 3, by + 5.5], [x + 3, by + 5.5], [x, by + 9]], bg);
    ctx.fillStyle = fg;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, x, by + 0.5);
  }
  if (small !== 1) ctx.restore();
  return { id: npc.id, x, y: y0 - 10 * small };
}

function mixRgb(a, b, t) {
  const A = rgbOf(a);
  const B = rgbOf(b);
  return `rgb(${A.map((x, i) => Math.round(x + (B[i] - x) * t)).join(',')})`;
}

// Code rain backdrop: columns of green characters falling behind the city.
// Every column is fixed by its index (speed, length, start), so nothing is stored between frames.
const RAIN_CHARS = '0123456789ABCDEFabcdef<>/\\{}[]()=+-*#$%&@!?;:._|^~';
const RAIN_CELL = 17;
function drawRain(ctx, state) {
  const { width, height, time } = state;
  const g = ctx.createLinearGradient(0, 0, 0, height);
  g.addColorStop(0, '#010503');
  g.addColorStop(1, '#031209');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, width, height);
  const t = time / 1000;
  const rows = Math.ceil(height / RAIN_CELL) + 1;
  ctx.font = '14px Consolas, "Courier New", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  for (let c = 0; c * RAIN_CELL < width + RAIN_CELL; c++) {
    // two streams per column, so the screen never has an empty band
    for (let k = 0; k < 2; k++) {
      const seed = c * 7 + k * 3571;
      const len = 8 + Math.floor(rand01(seed + 1) * 16);
      const speed = 5 + rand01(seed + 2) * 11; // cells per second
      const span = rows + len;
      const head = Math.floor((t * speed + rand01(seed + 3) * span * 3) % span);
      const dim = k ? 0.45 : 1;
      for (let i = 0; i < len; i++) {
        const row = head - i;
        if (row < 0 || row >= rows) continue;
        // each cell keeps its character for a moment, then flips to another one
        const flip = Math.floor(t * (1.5 + rand01(seed + row * 13) * 3) + rand01(seed + row * 17) * 9);
        const ch = RAIN_CHARS[Math.floor(rand01(seed * 31 + row * 101 + flip * 7) * RAIN_CHARS.length)];
        if (i === 0) ctx.fillStyle = `rgba(214,255,226,${0.95 * dim})`;
        else ctx.fillStyle = `rgba(48,${Math.round(235 - i * 4)},96,${(1 - i / len) * 0.8 * dim})`;
        ctx.fillText(ch, c * RAIN_CELL + RAIN_CELL / 2, row * RAIN_CELL);
      }
    }
  }
  ctx.textAlign = 'start';
  ctx.textBaseline = 'alphabetic';
}

function drawSky(ctx, state) {
  if (state.backdrop === 'rain') return drawRain(ctx, state);
  const { night, width, height, time } = state;
  const dusk = 1 - Math.abs(night - 0.5) * 2; // strongest at dusk and dawn
  const g = ctx.createLinearGradient(0, 0, 0, height);
  g.addColorStop(0, mixRgb('#5fb0e8', '#060a22', night));
  g.addColorStop(0.55, mixRgb(mixRgb2('#a9d8f3', '#f2a36b', dusk), '#141c48', night * 0.9));
  g.addColorStop(1, mixRgb(mixRgb2('#dff1fb', '#f7c59a', dusk), '#232c5e', night * 0.9));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, width, height);
  if (night < 0.7) {
    // Clouds drifting slowly by
    ctx.fillStyle = '#ffffff';
    for (let i = 0; i < 7; i++) {
      const w = 90 + rand01(i * 11 + 3) * 140;
      const x = ((rand01(i * 11 + 1) * (width + 400) + (time / 1000) * (4 + rand01(i * 11 + 2) * 6)) % (width + 400)) - 200;
      const y = 40 + rand01(i * 11 + 4) * height * 0.32;
      ctx.globalAlpha = (0.2 + rand01(i * 11 + 5) * 0.25) * (1 - night / 0.7);
      for (const [dx, dy, rx, ry] of [[0, 0, 0.5, 0.2], [-0.28, 0.05, 0.3, 0.14], [0.26, 0.04, 0.34, 0.15], [0.05, -0.1, 0.3, 0.16]]) {
        ctx.beginPath();
        ctx.ellipse(x + dx * w, y + dy * w, rx * w, ry * w, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }
  if (night > 0.4) {
    const halo = ctx.createRadialGradient(width - 150, 110, 18, width - 150, 110, 120);
    halo.addColorStop(0, `rgba(220,228,255,${0.22 * Math.min(1, (night - 0.4) * 2)})`);
    halo.addColorStop(1, 'rgba(220,228,255,0)');
    ctx.fillStyle = halo;
    ctx.fillRect(width - 280, 0, 280, 240);
    ctx.fillStyle = '#ffffff';
    for (let i = 0; i < 90; i++) {
      const x = rand01(i * 3 + 1) * width;
      const y = rand01(i * 3 + 2) * height * 0.7;
      ctx.globalAlpha = (night - 0.4) * 1.6 * (0.35 + 0.65 * Math.abs(Math.sin(time / 1400 + i)));
      ctx.fillRect(x, y, 1.4, 1.4);
    }
    ctx.globalAlpha = Math.min(1, (night - 0.4) * 2);
    ctx.fillStyle = '#f4f1d8';
    ctx.beginPath();
    ctx.arc(width - 150, 110, 22, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }
}

function mixRgb2(a, b, t) {
  return hexOf(rgbOf(a).map((x, i) => x + (rgbOf(b)[i] - x) * t));
}

export function render(ctx, state) {
  const { layout, night, zoom, cam, dpr } = state;
  const rot = state.rot || 0;
  const V = (lot) => viewLot(lot, rot);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  drawSky(ctx, state);
  ctx.setTransform(dpr * zoom, 0, 0, dpr * zoom, dpr * cam.x, dpr * cam.y);

  // Ground
  const occupied = new Set();
  const lawn = new Set(); // lots of houses stand on grass, not paving
  const plaza = new Set();
  const mark = (lot, set = occupied) => {
    for (let dx = 0; dx < 2; dx++) for (let dy = 0; dy < 2; dy++) set.add(lot.x0 + dx + ',' + (lot.y0 + dy));
  };
  mark(layout.palace);
  for (const lot of layout.plaza) mark(lot, plaza);
  for (const p of state.projects) mark(p.lot, specOf(p).lawn ? lawn : occupied);
  for (const d of state.demolitions) mark(d.project.lot);

  // The whole city is one slab with thickness
  const M = layout.max + 1;
  const m = layout.min;
  poly(ctx, [P(m, M), P(M, M), P(M, M, -16), P(m, M, -16)], shade('#6f5d49', night));
  poly(ctx, [P(M, M), P(M, m), P(M, m, -16), P(M, M, -16)], shade('#55473a', night));

  const ports = state.airport ? portsOf(layout, rot) : null;
  if (ports) drawPortGround(ctx, ports, night, 'under');
  const hall = V(layout.palace);
  const drawables = [];
  const dashes = [];
  const walks = [];
  const curbs = [];
  const zebra = [];
  const rect = (ax, ay, bx, by) => [P(ax, ay), P(bx, ay), P(bx, by), P(ax, by)];
  const SW = 0.24; // width of the sidewalk
  ctx.lineWidth = 1;
  for (let ty = layout.min; ty <= layout.max; ty++) {
    for (let tx = layout.min; tx <= layout.max; tx++) {
      const w = rotate(tx + 0.5, ty + 0.5, 4 - rot); // which tile this is in the original coordinates
      const wkey = Math.floor(w.x) + ',' + Math.floor(w.y);
      let color;
      const rx = m3(tx) === 2;
      const ry = m3(ty) === 2;
      const s = hash(wkey);
      if (rx && ry) {
        color = '#40454e';
        // The four corners of an intersection are sidewalk
        walks.push(rect(tx, ty, tx + SW, ty + SW), rect(tx + 1 - SW, ty, tx + 1, ty + SW), rect(tx, ty + 1 - SW, tx + SW, ty + 1), rect(tx + 1 - SW, ty + 1 - SW, tx + 1, ty + 1));
        // Crosswalks run along the four edges, joining the sidewalk corners: this is where residents cross
        const step = (1 - 2 * SW - 0.06) / 5;
        for (let k = 0; k < 5; k++) {
          const a = SW + 0.03 + k * step;
          zebra.push(rect(tx + a, ty + 0.03, tx + a + step * 0.55, ty + SW - 0.03), rect(tx + a, ty + 1 - SW + 0.03, tx + a + step * 0.55, ty + 1 - 0.03));
          zebra.push(rect(tx + 0.03, ty + a, tx + SW - 0.03, ty + a + step * 0.55), rect(tx + 1 - SW + 0.03, ty + a, tx + 1 - 0.03, ty + a + step * 0.55));
        }
      } else if (rx || ry) {
        color = s % 2 ? '#474c57' : '#434852';
        // Both sides of the road are sidewalk; the end next to the intersection gets a crosswalk, the other end a centre line
        const near = m3(rx ? ty : tx) === 1; // the intersection is on the side with the larger coordinate
        const da = near ? 0.12 : 0.5;
        if (rx) {
          walks.push(rect(tx, ty, tx + SW, ty + 1), rect(tx + 1 - SW, ty, tx + 1, ty + 1));
          curbs.push([P(tx + SW, ty), P(tx + SW, ty + 1)], [P(tx + 1 - SW, ty), P(tx + 1 - SW, ty + 1)]);
          dashes.push([P(tx + 0.5, ty + da), P(tx + 0.5, ty + da + 0.38)]);
        } else {
          walks.push(rect(tx, ty, tx + 1, ty + SW), rect(tx, ty + 1 - SW, tx + 1, ty + 1));
          curbs.push([P(tx, ty + SW), P(tx + 1, ty + SW)], [P(tx, ty + 1 - SW), P(tx + 1, ty + 1 - SW)]);
          dashes.push([P(tx + da, ty + 0.5), P(tx + da + 0.38, ty + 0.5)]);
        }
      } else if (occupied.has(wkey)) color = s % 2 ? '#d3cab6' : '#cbc2ad';
      else if (lawn.has(wkey)) color = s % 2 ? '#8ccf63' : '#86c95e';
      else if (plaza.has(wkey)) color = (tx + ty) % 2 ? '#d9d2c0' : '#cfc7b3';
      else {
        color = ['#7dbd5c', '#84c561', '#78b657', '#81c15d'][s % 4];
        if (rand01(s) < 0.34) drawables.push({ key: tx + ty, order: 0, tree: [tx, ty, s] });
      }
      const c = shade(color, night);
      poly(ctx, [P(tx, ty), P(tx + 1, ty), P(tx + 1, ty + 1), P(tx, ty + 1)], c, c);
    }
  }

  // Sidewalks and kerbs
  const walkColor = shade('#b7b4ab', night);
  ctx.beginPath();
  for (const q of walks) trace(ctx, q);
  ctx.fillStyle = walkColor;
  ctx.fill();
  ctx.beginPath();
  for (const [a, b] of curbs) {
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
  }
  ctx.lineWidth = 0.9;
  ctx.strokeStyle = 'rgba(8,12,30,0.32)';
  ctx.stroke();

  // Crosswalks and road centre lines
  ctx.beginPath();
  for (const q of zebra) trace(ctx, q);
  ctx.fillStyle = night > 0.35 ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.72)';
  ctx.fill();
  ctx.beginPath();
  for (const [a, b] of dashes) {
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
  }
  ctx.lineWidth = 1.1;
  ctx.strokeStyle = night > 0.35 ? 'rgba(236,200,90,0.3)' : 'rgba(236,200,90,0.85)';
  ctx.stroke();

  if (ports) drawPortGround(ctx, ports, night, 'over');

  // Building shadows, cast on the ground to the north-east. Drawn in two layers so the edge is not too hard.
  ctx.fillStyle = `rgba(8,12,30,${0.15 - night * 0.07})`;
  ctx.beginPath();
  let soft = 1;
  const shadow = (r, h) => {
    const b = grow(r, 0.05); // slightly larger than the building, so the foot of the wall gets a contact shadow
    const L = h * 0.014 * soft;
    trace(ctx, [P(b.x0, b.y1), P(b.x1, b.y1), P(b.x1 + L, b.y1 - L), P(b.x1 + L, b.y0 - L), P(b.x0 + L, b.y0 - L), P(b.x0, b.y0)]);
  };
  shadow(V(layout.palace), 70);
  for (const p of state.projects) {
    const lot = V(p.lot);
    for (const q of specOf(p).parts) if (q.kind !== 'trees') shadow(sub(lot, q.r), q.h);
  }
  ctx.fill();
  soft = 0.82;
  ctx.beginPath();
  shadow(V(layout.palace), 70);
  for (const p of state.projects) {
    const lot = V(p.lot);
    for (const q of specOf(p).parts) if (q.kind !== 'trees') shadow(sub(lot, q.r), q.h);
  }
  ctx.fill();

  // Street lamp glow at night
  if (night > 0.35) {
    const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, 44);
    glow.addColorStop(0, 'rgba(255, 214, 130, 0.30)');
    glow.addColorStop(1, 'rgba(255, 214, 130, 0)');
    ctx.fillStyle = glow;
    for (let a = layout.min; a <= layout.max; a += PITCH) {
      for (let b = layout.min; b <= layout.max; b += PITCH) {
        const [x, y] = P(a + 0.09, b + 0.91); // the pool of light sits under the lamp post, not in the middle of the intersection
        ctx.save();
        ctx.translate(x, y);
        ctx.scale(1, 0.5);
        ctx.fillRect(-44, -44, 88, 88);
        ctx.restore();
      }
    }
  }

  drawables.push({ key: hall.sortKey, order: 1, palace: true, lot: hall });
  for (const p of state.projects) {
    const lot = V(p.lot);
    drawables.push({ key: lot.sortKey, order: 1, project: p, lot });
  }
  for (let a = layout.min; a <= layout.max; a += PITCH) {
    for (let b = layout.min; b <= layout.max; b += PITCH) drawables.push({ key: a + b, order: 0, lamp: [a + 0.09, b + 0.91] });
  }
  if (ports) {
    // sort keys: depth of each piece's centre in view coordinates
    const at = (x, y) => {
      const v = ports.vp(x, y);
      return v.x + v.y;
    };
    drawables.push({ key: at(ports.bx + 1, -2), order: 1, port: 'hangar' }, { key: at(ports.bx + 1, 0.7), order: 1, port: 'tower' }, { key: at(ports.bx + 1.1, 5.5), order: 1, port: 'terminal' });
    // the three station pieces are parallel strips: order them by how far across the island they are
    const across = ports.vec(0, 1).x + ports.vec(0, 1).y;
    const base = at(4.5, ports.trackY);
    drawables.push({ key: base, order: 1, port: 'trains' }, { key: base + across * 0.6, order: 1, port: 'canopy' }, { key: base + across * 1.6, order: 1, port: 'station' });
  }
  // Buildings being pulled down, and the crews doing it
  const far = portsOf(layout, rot);
  for (const d of state.demolitions) {
    const lot = V(d.project.lot);
    const ph = demolitionPhase(d, lot, hall, far, state.time);
    if (ph.done) d.done = true;
    drawables.push({ key: lot.sortKey, order: 1, wreck: d, lot, ph });
    if (ph.t < 0) continue;
    const len = pathLength(ph.pts);
    CREW.forEach((c, i) => {
      const parked = len - i * 0.8;
      const dist = ph.back > 0 ? parked - ph.back * CREW_SPEED : Math.min(ph.t * CREW_SPEED - i * 0.8, parked);
      if (dist < 0 && (i || ph.back > 0)) return; // not out yet, or already back where it came from
      const v = pointOn(ph.pts, dist);
      if (ph.back > 0) v.dir = -v.dir;
      v.working = ph.collapse > 0 && ph.collapse < 1;
      v.aimX = 0;
      v.aimY = -1;
      drawables.push({ key: Math.floor(v.x) + Math.floor(v.y), order: 2, crew: v, kind: c.kind, color: c.color });
    });
  }
  for (const n of state.npcs) {
    if (n.hidden) continue;
    const w = n.riding ? n.pos : walkPos(n.pos);
    const v = rotate(w.x, w.y, rot);
    drawables.push({ key: Math.floor(v.x) + Math.floor(v.y), order: 2, npc: n });
  }
  drawables.sort((a, b) => a.key - b.key || a.order - b.order);

  const hits = { buildings: [], npcs: [] };
  const labels = [];
  for (const d of drawables) {
    if (d.tree) drawTree(ctx, d.tree[0], d.tree[1], d.tree[2], night);
    else if (d.lamp) drawLamp(ctx, d.lamp[0], d.lamp[1], night);
    else if (d.npc) hits.npcs.push(drawNpc(ctx, d.npc, state));
    else if (d.crew) drawCrewVehicle(ctx, d.crew, d.kind, d.color, state);
    else if (d.port === 'hangar') drawHangar(ctx, ports, state);
    else if (d.port === 'tower') drawControlTower(ctx, ports, state);
    else if (d.port === 'canopy') drawCanopy(ctx, ports, state);
    else if (d.port === 'trains') drawTrains(ctx, ports, state);
    else if (d.port === 'terminal') labels.push({ id: '__airport__', project: { name: t('airport.name'), workingCount: 0, tier: 'hut' }, at: drawTerminal(ctx, ports, state) });
    else if (d.port === 'station') labels.push({ id: '__station__', project: { name: t('station.name'), workingCount: 0, tier: 'hut' }, at: drawStation(ctx, ports, state) });
    else if (d.wreck) {
      // The building comes down from the top: only what is below the cut is drawn, so nothing leaves its lot
      const lot = d.lot;
      const top = specOf(d.wreck.project).top;
      const c = d.ph.collapse;
      const b = inset(lot, 0.02);
      const cut = top * (1 - c);
      if (c < 1) {
        ctx.save();
        ctx.beginPath();
        trace(ctx, [P(b.x0, b.y1), P(b.x1, b.y1), P(b.x1, b.y0), P(b.x1, b.y0, cut), P(b.x0, b.y0, cut), P(b.x0, b.y1, cut)]);
        ctx.clip();
        drawBuilding(ctx, lot, d.wreck.project, state);
        ctx.restore();
        if (c > 0) {
          // broken edge and falling pieces along the cut
          for (let i = 0; i < 9; i++) {
            const fall = (state.time / 700 + i * 0.23) % 1;
            const [px, py] = P(b.x0 + rand01(i * 17 + 3) * (b.x1 - b.x0), b.y0 + rand01(i * 23 + 9) * (b.y1 - b.y0), cut * (1 - fall));
            ctx.fillStyle = shade(['#9a8f80', '#b0a595', '#7d7468'][i % 3], night);
            ctx.fillRect(px - 1.5, py - 1.5, 3, 3);
          }
        }
      }
      if (d.ph.back < 0.3) drawDust(ctx, lot, c, c < 1 ? cut : 0, state); // the rubble leaves with the crew
    }
    else {
      const lot = d.lot;
      const id = d.palace ? '__palace__' : d.project.id;
      const { b, top } = d.palace ? drawPalace(ctx, lot, state) : drawBuilding(ctx, lot, d.project, state);
      const hull = [P(b.x0, b.y1), P(b.x1, b.y1), P(b.x1, b.y0), P(b.x1, b.y0, top), P(b.x0, b.y0, top), P(b.x0, b.y1, top)];
      hits.buildings.push({ id, hull });
      if (state.hoverBuilding === id || state.selectedBuilding === id) {
        ctx.lineWidth = 2 / zoom;
        poly(ctx, hull, null, state.selectedBuilding === id ? '#ffb703' : 'rgba(255,255,255,0.85)');
      }
      labels.push({ id, palace: d.palace, project: d.project, at: P(lot.x0 + 1, lot.y0 + 1, top + 10) });
    }
  }

  if (ports) drawPlanes(ctx, ports, state);

  // Labels are drawn on the top layer, and their text size does not change with zoom
  const fs = 11 / zoom;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  // Important ones are drawn first (the hovered one, City Hall, ones with someone working, large ones); later labels are skipped if they would overlap,
  // and are shown when the mouse moves over them
  const rank = (l) => {
    if (state.hoverBuilding === l.id || state.selectedBuilding === l.id) return 0;
    if (l.palace) return 1;
    if (l.project.workingCount > 0) return 2;
    return 3 + { villa: 0, office: 1, house: 2, hut: 3 }[l.project.tier];
  };
  labels.sort((a, b) => rank(a) - rank(b));
  const placed = [];
  for (const l of labels) {
    const hot = state.hoverBuilding === l.id || state.selectedBuilding === l.id;
    let text = l.palace ? t('hall.name') : l.project.name;
    if (text.length > 18) text = text.slice(0, 17) + '…';
    ctx.font = `600 ${l.palace ? fs * 1.15 : fs}px system-ui, "Microsoft JhengHei", sans-serif`;
    const half = ctx.measureText(text).width / 2 + 14 / zoom;
    const box = [l.at[0] - half, l.at[1] - fs * 0.8, l.at[0] + half, l.at[1] + fs * 0.8];
    if (!hot && placed.some((p) => box[0] < p[2] && box[2] > p[0] && box[1] < p[3] && box[3] > p[1])) continue;
    placed.push(box);
    ctx.lineWidth = 3 / zoom;
    ctx.strokeStyle = 'rgba(15,18,35,0.85)';
    ctx.strokeText(text, l.at[0], l.at[1]);
    ctx.fillStyle = l.palace ? '#ffd166' : '#ffffff';
    ctx.fillText(text, l.at[0], l.at[1]);
    const w = ctx.measureText(text).width / 2;
    if (!l.palace && l.project.workingCount > 0) {
      ctx.fillStyle = '#52e08a';
      ctx.globalAlpha = 0.6 + 0.4 * Math.sin(state.time / 250);
      ctx.beginPath();
      ctx.arc(l.at[0] - w - 7 / zoom, l.at[1], 3.5 / zoom, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    if (!l.palace && l.project.sleepers > 0) {
      ctx.font = `600 ${fs}px system-ui, sans-serif`;
      ctx.fillStyle = '#cfd8ff';
      ctx.fillText('Zz', l.at[0] + w + 10 / zoom, l.at[1] - (3 + Math.sin(state.time / 600) * 2) / zoom);
    }
    if (l.palace && state.pending > 0) {
      const by = l.at[1] - (20 + Math.abs(Math.sin(state.time / 300)) * 6) / zoom;
      ctx.fillStyle = '#e63946';
      ctx.beginPath();
      ctx.arc(l.at[0], by, 9 / zoom, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = `700 ${fs}px system-ui, sans-serif`;
      ctx.fillText(String(state.pending), l.at[0], by);
    }
  }
  // Darken the edges of the view slightly so the eye stays on the city
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const { width, height } = state;
  const vg = ctx.createRadialGradient(width / 2, height / 2, Math.min(width, height) * 0.45, width / 2, height / 2, Math.max(width, height) * 0.75);
  vg.addColorStop(0, 'rgba(6,8,22,0)');
  vg.addColorStop(1, 'rgba(6,8,22,0.34)');
  ctx.fillStyle = vg;
  ctx.fillRect(0, 0, width, height);
  return hits;
}

export function pointInPoly(pt, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i];
    const [xj, yj] = pts[j];
    if (yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
