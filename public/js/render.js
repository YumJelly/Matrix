// 畫面繪製：等角視角的城市、建築與居民。全部用 Canvas 2D 畫，不需要任何圖檔。

import { iso, hash, rand01, rotate, viewLot, PITCH } from './city.js';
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

// 依夜晚程度把顏色往深藍壓暗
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

// 立方體。高的牆面由上到下稍微變暗，看起來比較有體積。
function box(ctx, b, z0, z1, color, night) {
  const { x0, y0, x1, y1 } = b;
  const L = [P(x0, y1, z0), P(x1, y1, z0), P(x1, y1, z1), P(x0, y1, z1)];
  const R = [P(x1, y1, z0), P(x1, y0, z0), P(x1, y0, z1), P(x1, y1, z1)];
  poly(ctx, L, shade(darker(color, 0.88), night));
  poly(ctx, R, shade(darker(color, 0.66), night));
  if (z1 - z0 > 40) {
    const top = Math.min(L[3][1], R[2][1]);
    const bottom = L[1][1];
    const g = ctx.createLinearGradient(0, top, 0, bottom);
    g.addColorStop(0, 'rgba(8,12,30,0)');
    g.addColorStop(1, 'rgba(8,12,30,0.28)');
    ctx.fillStyle = g;
    ctx.beginPath();
    trace(ctx, L);
    trace(ctx, R);
    ctx.fill();
  }
  poly(ctx, [P(x0, y0, z1), P(x1, y0, z1), P(x1, y1, z1), P(x0, y1, z1)], shade(color, night));
}

function pyramid(ctx, b, z, rise, color, night) {
  const A = P((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, z + rise);
  poly(ctx, [P(b.x0, b.y0, z), P(b.x1, b.y0, z), A], shade(darker(color, 0.55), night));
  poly(ctx, [P(b.x0, b.y0, z), P(b.x0, b.y1, z), A], shade(darker(color, 0.75), night));
  poly(ctx, [P(b.x1, b.y1, z), P(b.x1, b.y0, z), A], shade(darker(color, 0.62), night));
  poly(ctx, [P(b.x0, b.y1, z), P(b.x1, b.y1, z), A], shade(color, night));
  return A;
}

// 一整面的窗戶。style 'glass' 是玻璃帷幕（幾乎滿版，白天有斜向的天空反光），
// 'punched' 是一格一格的開窗（公寓、店屋）。同色的窗戶合併成一次填色。
function facade(ctx, b, face, z0, z1, o, state) {
  const { night } = state;
  const rows = Math.max(1, Math.round((z1 - z0) / o.floorH));
  const fh = (z1 - z0) / rows;
  const glass = o.style === 'glass';
  const mu = glass ? 0.07 : 0.2;
  const za = glass ? 0.14 : 0.3;
  const zb = glass ? 0.9 : 0.8;
  const at = (u, z) => (face === 'L' ? P(b.x0 + (b.x1 - b.x0) * u, b.y1, z) : P(b.x1, b.y1 - (b.y1 - b.y0) * u, z));
  const side = (((face === 'L' ? 0 : 1) + (state.rot || 0)) % 4) * 977; // 轉到不同面時窗戶的亮法也不同
  const dark = night > 0.35;
  const buckets = new Map();
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < o.cols; c++) {
      const idx = c * 31 + r * 17 + side;
      const on = rand01(o.seed + idx + (o.tick ? Math.floor(o.tick + idx * 0.37) * 13 : 0)) < o.lit;
      let key;
      if (dark) key = on ? (rand01(o.seed + idx * 7) < o.cool ? 'cool' : 'warm') : 'off';
      else if (glass) {
        // 斜向掃過立面的天空反光
        const v = (c + r * 0.55 + (face === 'L' ? 0 : 2.5) + (o.seed % 5)) % 9;
        key = v < 1.1 ? 'glint' : v < 2.4 ? 'bright' : 'pane';
      } else key = on ? 'bright' : 'pane';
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
    warm: face === 'L' ? '#ffd98a' : '#e9c170',
    cool: face === 'L' ? '#d9eeff' : '#b9d3ea',
  };
  for (const [key, list] of buckets) {
    ctx.beginPath();
    for (const q of list) trace(ctx, q);
    ctx.fillStyle = colors[key];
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

function inset(lot, d) {
  return { x0: lot.x0 + d, y0: lot.y0 + d, x1: lot.x1 - d, y1: lot.y1 - d };
}

function grow(b, d) {
  return { x0: b.x0 - d, y0: b.y0 - d, x1: b.x1 + d, y1: b.y1 + d };
}

const GLASS = ['#5f87b8', '#4f9aa5', '#6d7f99', '#5f9a86', '#7a8fb5', '#4a6f96', '#8a7fae'];
const FRAME = ['#dfe3e8', '#c9ced6', '#3d4658', '#e6dfd0', '#aeb6c2'];
const STONE = ['#d9d4c7', '#cfd3d8', '#e0d6c4', '#c9cdd2', '#d6c7b8'];
const PASTEL = ['#e9c9a8', '#d8b4a0', '#c7d3c0', '#e3d2a7', '#b8c9d9', '#d9b8c4'];
const AWNING = ['#c0392b', '#2a7f62', '#d68910', '#2e6f95', '#8e44ad'];

// 建築的造型完全由專案資料決定，同一個專案每次看到的樓都一樣
const specCache = new Map();
function specOf(p) {
  const score = p.bytes / 1048576 + p.sessionCount * 0.5;
  const key = p.id + '|' + p.tier + '|' + Math.round(score);
  let s = specCache.get(key);
  if (s) return s;
  const seed = hash(p.id);
  const pickFrom = (arr, shift) => arr[(seed >>> shift) % arr.length];
  if (p.tier === 'hut') {
    const floors = 2 + (seed % 2);
    s = { kind: 'shop', height: floors * 12, top: floors * 12 + 10, wall: pickFrom(PASTEL, 2), awning: pickFrom(AWNING, 5) };
  } else if (p.tier === 'house') {
    const t = Math.min(1, (score - 2) / 18);
    const floors = 5 + Math.round(t * 6);
    s = { kind: 'apartment', height: floors * 10, top: floors * 10 + 16, wall: pickFrom(STONE, 2) };
  } else if (p.tier === 'office') {
    const t = Math.min(1, (score - 20) / 100);
    const h = 104 + t * 62 + (seed % 3) * 6;
    s = {
      kind: 'tower',
      height: h,
      top: h + 34,
      glass: pickFrom(GLASS, 2),
      frame: pickFrom(FRAME, 6),
      tiers: (seed >>> 9) % 3 ? [[0.22, 0.68], [0.38, 1]] : [[0.24, 1]],
      crown: ['antenna', 'step', 'mech'][(seed >>> 12) % 3],
    };
  } else {
    const t = Math.min(1, (score - 120) / 300);
    const h = 176 + t * 44;
    s = {
      kind: 'tower',
      height: h,
      top: h + 62,
      glass: pickFrom(GLASS, 2),
      frame: pickFrom(FRAME, 6),
      tiers: [[0.14, 0.5], [0.28, 0.8], [0.42, 1]],
      crown: 'spire',
      landmark: true,
    };
  }
  s.seed = seed;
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

function drawShop(ctx, lot, s, win, state) {
  const { night } = state;
  const b = inset(lot, 0.42);
  const h = s.height;
  box(ctx, b, 0, h, s.wall, night);
  // 一樓店面
  const front = (u, z) => P(b.x0 + (b.x1 - b.x0) * u, b.y1, z);
  poly(ctx, [front(0.08, 1), front(0.92, 1), front(0.92, 9), front(0.08, 9)], night > 0.35 ? '#ffe2a3' : shade('#bfe0ee', night));
  facade(ctx, b, 'L', 12, h - 1, { ...win, style: 'punched', cols: 3, floorH: 12, glass: '#8fb8cc', wall: s.wall }, state);
  facade(ctx, b, 'R', 1, h - 1, { ...win, style: 'punched', cols: 2, floorH: 12, glass: '#8fb8cc', wall: s.wall }, state);
  // 遮雨棚
  poly(
    ctx,
    [front(0, 12), front(1, 12), P(b.x1, b.y1 + 0.2, 8), P(b.x0, b.y1 + 0.2, 8)],
    shade(s.awning, night)
  );
  box(ctx, grow(b, 0.03), h, h + 3, darker(s.wall, 0.82), night);
  box(ctx, { x0: b.x0 + 0.15, y0: b.y0 + 0.15, x1: b.x0 + 0.45, y1: b.y0 + 0.45 }, h + 3, h + 9, '#8d95a3', night);
  return b;
}

function drawApartment(ctx, lot, s, win, state) {
  const { night } = state;
  const b = inset(lot, 0.3);
  const h = s.height;
  box(ctx, b, 0, h, s.wall, night);
  const o = { ...win, style: 'punched', floorH: 10, glass: '#7fa9c2', wall: s.wall, balcony: true };
  facade(ctx, b, 'L', 2, h - 1, { ...o, cols: 5 }, state);
  facade(ctx, b, 'R', 2, h - 1, { ...o, cols: 5 }, state);
  box(ctx, grow(b, 0.03), h, h + 3, darker(s.wall, 0.8), night);
  // 樓梯間與水塔
  box(ctx, { x0: b.x0 + 0.1, y0: b.y0 + 0.1, x1: b.x0 + 0.6, y1: b.y0 + 0.55 }, h + 3, h + 12, darker(s.wall, 0.9), night);
  box(ctx, { x0: b.x1 - 0.5, y0: b.y0 + 0.2, x1: b.x1 - 0.2, y1: b.y0 + 0.5 }, h + 6, h + 15, '#7c8794', night);
  return b;
}

function drawTower(ctx, lot, s, win, state) {
  const { night, time } = state;
  const podium = inset(lot, s.landmark ? 0.06 : 0.12);
  const ph = s.landmark ? 16 : 12;
  box(ctx, podium, 0, ph, '#8b93a1', night);
  // 大廳玻璃
  const lobby = night > 0.35 ? '#ffe7b0' : shade('#cfe6f2', night);
  poly(
    ctx,
    [P(podium.x0 + 0.25, podium.y1, 2), P(podium.x1 - 0.25, podium.y1, 2), P(podium.x1 - 0.25, podium.y1, ph - 3), P(podium.x0 + 0.25, podium.y1, ph - 3)],
    lobby
  );
  poly(
    ctx,
    [P(podium.x1, podium.y1 - 0.25, 2), P(podium.x1, podium.y0 + 0.25, 2), P(podium.x1, podium.y0 + 0.25, ph - 3), P(podium.x1, podium.y1 - 0.25, ph - 3)],
    night > 0.35 ? '#e6c98a' : shade('#b4d0de', night)
  );

  let z = ph;
  let b = podium;
  const o = { ...win, style: 'glass', floorH: 9, glass: s.glass };
  for (const [d, frac] of s.tiers) {
    b = inset(lot, d);
    const zt = ph + (s.height - ph) * frac;
    box(ctx, b, z, zt, s.frame, night);
    const cols = Math.max(3, Math.round((b.x1 - b.x0) * 4.2));
    facade(ctx, b, 'L', z + 1, zt - 2, { ...o, cols }, state);
    facade(ctx, b, 'R', z + 1, zt - 2, { ...o, cols }, state);
    z = zt;
  }

  if (s.landmark) {
    // 夜晚發光的塔冠
    const glow = night > 0.35 ? '#8ff3ff' : lighter(s.glass, 0.45);
    box(ctx, b, z, z + 5, glow, night > 0.35 ? 0 : night);
    const cap = inset(lot, 0.6);
    box(ctx, cap, z + 5, z + 14, s.frame, night);
    const apex = pyramid(ctx, cap, z + 14, 26, lighter(s.glass, 0.25), night);
    mast(ctx, apex, 18, state);
  } else if (s.crown === 'step') {
    const c1 = { x0: b.x0 + 0.18, y0: b.y0 + 0.18, x1: b.x1 - 0.18, y1: b.y1 - 0.18 };
    box(ctx, c1, z, z + 9, s.frame, night);
    const c2 = { x0: c1.x0 + 0.16, y0: c1.y0 + 0.16, x1: c1.x1 - 0.16, y1: c1.y1 - 0.16 };
    box(ctx, c2, z + 9, z + 17, lighter(s.glass, 0.2), night);
    mast(ctx, P((c2.x0 + c2.x1) / 2, (c2.y0 + c2.y1) / 2, z + 17), 12, state);
  } else {
    box(ctx, grow(b, 0.02), z, z + 3, darker(s.frame, 0.85), night);
    box(ctx, { x0: b.x0 + 0.15, y0: b.y0 + 0.15, x1: b.x0 + 0.6, y1: b.y0 + 0.55 }, z + 3, z + 11, '#7a8492', night);
    box(ctx, { x0: b.x1 - 0.5, y0: b.y1 - 0.5, x1: b.x1 - 0.2, y1: b.y1 - 0.2 }, z + 3, z + 8, '#8d97a5', night);
    if (s.crown === 'antenna') mast(ctx, P(b.x0 + 0.37, b.y0 + 0.35, z + 11), 20, state);
    else beacon(ctx, P(b.x0 + 0.37, b.y0 + 0.35, z + 11), state);
  }
  // 工作中的大樓：頂端有一圈脈動的光
  if (win.working && night > 0.35) {
    ctx.globalAlpha = 0.18 + 0.12 * Math.sin(time / 300);
    box(ctx, b, z - 4, z, '#52e08a', 0);
    ctx.globalAlpha = 1;
  }
  return podium;
}

// 回傳 { b: 佔地, top: 最高點 } 供標籤與點擊判定使用
function drawBuilding(ctx, lot, project, state) {
  const s = specOf(project);
  const working = project.workingCount > 0;
  const dark = state.night > 0.35;
  const win = {
    seed: s.seed,
    working,
    lit: working ? 0.78 : dark ? (s.kind === 'tower' ? 0.42 : 0.32) : 0.25,
    cool: s.kind === 'tower' ? 0.45 : 0.1,
    tick: working ? state.time / 2500 : 0,
  };
  const b = s.kind === 'shop' ? drawShop(ctx, lot, s, win, state) : s.kind === 'apartment' ? drawApartment(ctx, lot, s, win, state) : drawTower(ctx, lot, s, win, state);
  return { b, top: s.top };
}

const PALACE_TOP = 118;

function drawPalace(ctx, lot, state) {
  const { time } = state;
  const night = state.night * 0.4; // 夜晚有打燈，不會像其他建築一樣暗下去
  const base = inset(lot, -0.12);
  box(ctx, base, 0, 4, '#cfc9ba', night);
  box(ctx, inset(lot, -0.04), 4, 8, '#ddd8ca', night);
  const b = inset(lot, 0.15);
  box(ctx, b, 8, 54, '#f5f1e6', night);
  facade(ctx, b, 'L', 16, 46, { style: 'punched', cols: 5, floorH: 15, glass: '#8fb4c8', wall: '#f5f1e6', seed: 7, lit: 0.85, cool: 0, tick: 0 }, state);
  facade(ctx, b, 'R', 16, 46, { style: 'punched', cols: 5, floorH: 15, glass: '#8fb4c8', wall: '#f5f1e6', seed: 7, lit: 0.85, cool: 0, tick: 0 }, state);
  // 柱廊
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
  // 鼓座與圓頂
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
  // 旗子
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
  const p = P(tx + 0.5, ty + 0.5);
  const s = 0.8 + rand01(seed) * 0.5;
  ctx.fillStyle = 'rgba(8,12,30,0.16)';
  ctx.beginPath();
  ctx.ellipse(p[0] + 5 * s, p[1], 8 * s, 3.5 * s, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = shade('#6b4a2f', night);
  ctx.fillRect(p[0] - 1.5, p[1] - 9 * s, 3, 9 * s);
  ctx.fillStyle = shade(seed % 2 ? '#3f8a4c' : '#4f9d55', night);
  ctx.beginPath();
  ctx.arc(p[0], p[1] - 14 * s, 8 * s, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = shade('#62b267', night);
  ctx.beginPath();
  ctx.arc(p[0] - 2 * s, p[1] - 17 * s, 4.5 * s, 0, Math.PI * 2);
  ctx.fill();
}

const CAPS = { claude: '#d9825b', codex: '#2fa58a', gemini: '#4f8fe8', ingest: '#a7afc0' };

function drawNpc(ctx, npc, state) {
  const { night, time } = state;
  const v = rotate(npc.pos.x, npc.pos.y, state.rot);
  const [x, y] = P(v.x, v.y);
  const t = time / 1000;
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
  // 帽子的顏色代表它是哪個平台的 agent
  ctx.fillStyle = shade(CAPS[npc.agent.provider] || npc.hair, night, 0.3);
  ctx.beginPath();
  ctx.arc(x, y - 18.5 - bob, 4.3, Math.PI, Math.PI * 2);
  ctx.fill();
  ctx.fillRect(x - 4.3, y - 19 - bob, 8.6 + 2 * npc.facing, 1.4);

  if (npc.mode === 'work' && !npc.walking) {
    // 筆電
    ctx.fillStyle = night > 0.35 ? '#bfe6ff' : '#e9f6ff';
    ctx.fillRect(x + 4 * npc.facing - 2.5, y - 12, 5, 3.5);
    ctx.fillStyle = '#4a5160';
    ctx.fillRect(x + 4 * npc.facing - 3, y - 8.5, 6, 1.2);
  }

  let label = null;
  let bg = '#ffffff';
  let fg = '#22263a';
  if (npc.mode === 'petition') {
    label = '!';
    bg = '#e63946';
    fg = '#ffffff';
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
  return { id: npc.id, x, y: y - 10 };
}

function mixRgb(a, b, t) {
  const A = rgbOf(a);
  const B = rgbOf(b);
  return `rgb(${A.map((x, i) => Math.round(x + (B[i] - x) * t)).join(',')})`;
}

function drawSky(ctx, state) {
  const { night, width, height, time } = state;
  const dusk = 1 - Math.abs(night - 0.5) * 2; // 黃昏與清晨最強
  const g = ctx.createLinearGradient(0, 0, 0, height);
  g.addColorStop(0, mixRgb('#5fb0e8', '#060a22', night));
  g.addColorStop(0.55, mixRgb(mixRgb2('#a9d8f3', '#f2a36b', dusk), '#141c48', night * 0.9));
  g.addColorStop(1, mixRgb(mixRgb2('#dff1fb', '#f7c59a', dusk), '#232c5e', night * 0.9));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, width, height);
  if (night > 0.4) {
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

  // 地面
  const occupied = new Set();
  const plaza = new Set();
  const mark = (lot, set = occupied) => {
    for (let dx = 0; dx < 2; dx++) for (let dy = 0; dy < 2; dy++) set.add(lot.x0 + dx + ',' + (lot.y0 + dy));
  };
  mark(layout.palace);
  for (const lot of layout.plaza) mark(lot, plaza);
  for (const p of state.projects) mark(p.lot);

  // 整座城市是一塊有厚度的地板
  const M = layout.max + 1;
  const m = layout.min;
  poly(ctx, [P(m, M), P(M, M), P(M, M, -16), P(m, M, -16)], shade('#6f5d49', night));
  poly(ctx, [P(M, M), P(M, m), P(M, m, -16), P(M, M, -16)], shade('#55473a', night));

  const drawables = [];
  const dashes = [];
  ctx.lineWidth = 1;
  for (let ty = layout.min; ty <= layout.max; ty++) {
    for (let tx = layout.min; tx <= layout.max; tx++) {
      const w = rotate(tx + 0.5, ty + 0.5, 4 - rot); // 這一格在原始座標裡是哪一格
      const wkey = Math.floor(w.x) + ',' + Math.floor(w.y);
      let color;
      const rx = ((tx % PITCH) + PITCH) % PITCH === 2;
      const ry = ((ty % PITCH) + PITCH) % PITCH === 2;
      if (rx || ry) {
        color = rx && ry ? '#535a68' : '#5d6472';
        if (rx && !ry) dashes.push([P(tx + 0.5, ty + 0.2), P(tx + 0.5, ty + 0.8)]);
        else if (ry && !rx) dashes.push([P(tx + 0.2, ty + 0.5), P(tx + 0.8, ty + 0.5)]);
      } else if (occupied.has(wkey)) color = '#b9b5ab';
      else if (plaza.has(wkey)) color = (tx + ty) % 2 ? '#d9d2c0' : '#cfc7b3';
      else {
        const s = hash(wkey);
        color = s % 3 ? '#7fb062' : '#76a85b';
        if (rand01(s) < 0.3) drawables.push({ key: tx + ty, order: 0, tree: [tx, ty, s] });
      }
      const c = shade(color, night);
      poly(ctx, [P(tx, ty), P(tx + 1, ty), P(tx + 1, ty + 1), P(tx, ty + 1)], c, c);
    }
  }

  // 道路中線
  ctx.beginPath();
  for (const [a, b] of dashes) {
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
  }
  ctx.lineWidth = 1.2;
  ctx.strokeStyle = night > 0.35 ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.4)';
  ctx.stroke();

  // 建築的影子，落在東北方的地面上
  ctx.fillStyle = `rgba(8,12,30,${0.2 - night * 0.1})`;
  ctx.beginPath();
  const shadow = (lot, d, h) => {
    const b = inset(lot, d);
    const L = h * 0.011;
    trace(ctx, [P(b.x0, b.y1), P(b.x1, b.y1), P(b.x1 + L, b.y1 - L), P(b.x1 + L, b.y0 - L), P(b.x0 + L, b.y0 - L), P(b.x0, b.y0)]);
  };
  shadow(V(layout.palace), 0, 70);
  for (const p of state.projects) {
    const s = specOf(p);
    shadow(V(p.lot), s.kind === 'shop' ? 0.42 : s.kind === 'apartment' ? 0.3 : 0.2, s.height);
  }
  ctx.fill();

  // 夜晚的路燈光暈
  if (night > 0.35) {
    const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, 44);
    glow.addColorStop(0, 'rgba(255, 214, 130, 0.30)');
    glow.addColorStop(1, 'rgba(255, 214, 130, 0)');
    ctx.fillStyle = glow;
    for (let a = layout.min; a <= layout.max; a += PITCH) {
      for (let b = layout.min; b <= layout.max; b += PITCH) {
        const [x, y] = P(a + 0.5, b + 0.5);
        ctx.save();
        ctx.translate(x, y);
        ctx.scale(1, 0.5);
        ctx.fillRect(-44, -44, 88, 88);
        ctx.restore();
      }
    }
  }

  const hall = V(layout.palace);
  drawables.push({ key: hall.sortKey, order: 1, palace: true, lot: hall });
  for (const p of state.projects) {
    const lot = V(p.lot);
    drawables.push({ key: lot.sortKey, order: 1, project: p, lot });
  }
  for (const n of state.npcs) {
    if (n.hidden) continue;
    const v = rotate(n.pos.x, n.pos.y, rot);
    drawables.push({ key: Math.floor(v.x) + Math.floor(v.y), order: 2, npc: n });
  }
  drawables.sort((a, b) => a.key - b.key || a.order - b.order);

  const hits = { buildings: [], npcs: [] };
  const labels = [];
  for (const d of drawables) {
    if (d.tree) drawTree(ctx, d.tree[0], d.tree[1], d.tree[2], night);
    else if (d.npc) hits.npcs.push(drawNpc(ctx, d.npc, state));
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

  // 標籤畫在最上層，字的大小不隨縮放改變
  const fs = 11 / zoom;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  // 重要的先畫（滑鼠指到的、市政府、有人在工作的、規模大的），後面的標籤如果會疊到就不畫，
  // 滑鼠移上去時再顯示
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
