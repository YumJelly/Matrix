// interior.js — animated side-on "cutaway" of a building, one room per resident.
// Pure Canvas 2D, no dependencies. Exports: interiorHeight, drawInterior, roomAt.

// ---------------------------------------------------------------- constants

const FONT = 'system-ui, "Microsoft JhengHei", sans-serif';

const TOP_PAD = 4;      // empty space above the roof
const ROOF_H = 22;      // roof height
const ROW_H = 96;       // one floor, including the slab on top of it
const SLAB = 3;         // floor slab thickness between storeys
const BASE_H = 7;       // foundation strip under the lowest floor
const BOTTOM_PAD = 2;
const MARGIN_X = 8;     // space left/right of the outer walls (roof overhang lives here)
const WALL = 4;         // outer wall thickness
const GAP = 3;          // partition wall between rooms on one floor
const TITLE_H = 15;     // floor band at the bottom of each room, holds the title
const SUB_DROP = 12;    // subagent rooms have a lowered ceiling
const SUB_SCALE = 0.68; // subagent figures / furniture scale
const PLUS_W = 26;      // width of the "+N" marker cell
const MAX_KIDS = 3;

const WALL_TINTS = ['#e9d9bf', '#e6c9ae', '#d5dcc0', '#e8cfc4', '#dcd3c2', '#ead6a8'];
const SOFA_TINTS = ['#c9806a', '#7fa07a', '#c79a52', '#a8799a', '#6f9a98'];
const BOOK_TINTS = ['#c96f5a', '#e0b45c', '#7fa07a', '#b98aa8', '#f0e6d2', '#6f9a98'];
const CODE_TINTS = ['#9be28f', '#f2c879', '#f0ece4', '#f09a8a'];
const STATUS_DOT = { working: '#8fd67f', idle: '#f0c36a', resting: '#f0a184', asleep: '#a9a39c' };

const TROUSERS = '#4b4753';
const WOOD = '#8a6a4f';
const WOOD_DARK = '#6c523d';
const SHELL = '#7d7269';
const SHELL_DARK = '#655b53';
const ROOF = '#b9694f';
const ROOF_DARK = '#96523d';
const TEXT = '#f4f1ec';

// ------------------------------------------------------------------ helpers

function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

function hashStr(s) {
  let h = 2166136261;
  const str = String(s == null ? '' : s);
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// Deterministic pseudo random 0..1 from a seed and an index.
function rnd(seed, i) {
  let x = (seed ^ Math.imul(i + 1, 0x9e3779b1)) >>> 0;
  x ^= x >>> 15; x = Math.imul(x, 0x85ebca6b);
  x ^= x >>> 13; x = Math.imul(x, 0xc2b2ae35);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}

function hexToRgb(hex, fallback) {
  const m = /^#?([0-9a-f]{6})$/i.exec(typeof hex === 'string' ? hex.trim() : '');
  if (!m) return fallback || [200, 190, 180];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function mix(a, b, t) {
  const A = hexToRgb(a), B = hexToRgb(b);
  const k = clamp(t, 0, 1);
  return 'rgb(' + Math.round(A[0] + (B[0] - A[0]) * k) + ',' +
    Math.round(A[1] + (B[1] - A[1]) * k) + ',' +
    Math.round(A[2] + (B[2] - A[2]) * k) + ')';
}

function safeColor(c, fallback) {
  return /^#[0-9a-f]{6}$/i.test(typeof c === 'string' ? c.trim() : '') ? c.trim() : fallback;
}

function rr(ctx, x, y, w, h, r) {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, rad);
}

function fillRR(ctx, x, y, w, h, r, color) {
  ctx.fillStyle = color;
  rr(ctx, x, y, w, h, r);
  ctx.fill();
}

// Truncate text with an ellipsis so it fits maxW (uses the current ctx.font).
const fitCache = new Map();
function fitText(ctx, text, maxW) {
  const str = String(text == null ? '' : text);
  if (!str || maxW <= 4) return '';
  const cacheKey = ctx.font + '|' + Math.round(maxW) + '|' + str;
  const hit = fitCache.get(cacheKey);
  if (hit !== undefined) return hit;
  let out = str;
  if (ctx.measureText(str).width > maxW) {
    const chars = Array.from(str);
    let lo = 0, hi = chars.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (ctx.measureText(chars.slice(0, mid).join('') + '…').width <= maxW) lo = mid;
      else hi = mid - 1;
    }
    out = lo > 0 ? chars.slice(0, lo).join('').trimEnd() + '…' : '';
  }
  if (fitCache.size > 400) fitCache.clear();
  fitCache.set(cacheKey, out);
  return out;
}

// ------------------------------------------------------------------- layout

// Single source of truth for geometry; used by drawInterior and roomAt.
function computeLayout(cw, rooms) {
  const list = Array.isArray(rooms) ? rooms : [];
  const n = Math.max(1, list.length);
  const height = TOP_PAD + ROOF_H + n * ROW_H + BASE_H + BOTTOM_PAD;
  const shell = {
    x: MARGIN_X, y: TOP_PAD + ROOF_H,
    w: Math.max(0, cw - MARGIN_X * 2), h: n * ROW_H + BASE_H,
  };
  const x0 = MARGIN_X + WALL;
  const W = Math.max(20, cw - (MARGIN_X + WALL) * 2);
  const floors = [];

  for (let i = 0; i < n; i++) {
    const res = list[i] || null;
    const y = shell.y + i * ROW_H + SLAB;
    const h = ROW_H - SLAB;
    const kidsAll = res && Array.isArray(res.children) ? res.children : [];
    const shown = Math.min(MAX_KIDS, kidsAll.length);
    const extra = kidsAll.length - shown;
    const plusW = extra > 0 ? PLUS_W : 0;

    let childW = 0;
    if (shown > 0) {
      childW = Math.min(130, W * 0.3, (W * 0.58 - plusW) / shown);
      childW = Math.max(30, childW);
    }
    const mainW = Math.max(40, W - shown * childW - plusW);

    const floor = {
      main: { key: res ? res.key : null, res, sub: false, x: x0, y, w: mainW, h },
      kids: [],
      plus: null,
    };
    for (let k = 0; k < shown; k++) {
      const kid = kidsAll[k];
      floor.kids.push({
        key: kid ? kid.key : null, res: kid, sub: true,
        x: x0 + mainW + k * childW + GAP, y: y + SUB_DROP,
        w: childW - GAP, h: h - SUB_DROP,
      });
    }
    if (extra > 0) {
      floor.plus = {
        n: extra, key: res ? res.key : null,
        x: x0 + mainW + shown * childW + GAP, y: y + SUB_DROP,
        w: plusW - GAP, h: h - SUB_DROP,
      };
    }
    floors.push(floor);
  }
  return { cw, height, shell, floors };
}

function inside(r, x, y) {
  return x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
}

// ------------------------------------------------------------ furniture bits

function drawWindow(ctx, x, y, w, h, night, seed) {
  fillRR(ctx, x - 1.5, y - 1.5, w + 3, h + 3, 2, '#f6efe2');
  ctx.save();
  rr(ctx, x, y, w, h, 1);
  ctx.clip();
  ctx.fillStyle = mix('#a9d8ee', '#262a45', night);
  ctx.fillRect(x, y, w, h);
  // soft horizon tint
  ctx.fillStyle = mix('#dff0e0', '#3a3550', night);
  ctx.globalAlpha = 0.6;
  ctx.fillRect(x, y + h * 0.7, w, h * 0.3);
  ctx.globalAlpha = 1;
  if (night < 0.55) {
    ctx.globalAlpha = clamp(1 - night / 0.55, 0, 1) * 0.95;
    ctx.fillStyle = '#ffffff';
    const cx = x + w * (0.3 + rnd(seed, 7) * 0.4), cy = y + h * 0.38;
    ctx.beginPath();
    ctx.arc(cx, cy, 2.6, 0, Math.PI * 2);
    ctx.arc(cx + 3, cy + 0.6, 2, 0, Math.PI * 2);
    ctx.arc(cx - 3, cy + 0.8, 1.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  if (night > 0.35) {
    ctx.globalAlpha = clamp((night - 0.35) / 0.4, 0, 1);
    ctx.fillStyle = '#fff6d8';
    for (let i = 0; i < 4; i++) {
      ctx.fillRect(x + 2 + rnd(seed, 20 + i) * (w - 4), y + 2 + rnd(seed, 30 + i) * (h * 0.6), 1, 1);
    }
    ctx.beginPath();
    ctx.arc(x + w * 0.72, y + h * 0.3, 2.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  ctx.restore();
  ctx.fillStyle = '#f6efe2';
  ctx.fillRect(x + w / 2 - 0.6, y, 1.2, h);
  ctx.fillRect(x, y + h / 2 - 0.6, w, 1.2);
  ctx.fillRect(x - 3, y + h + 1.5, w + 6, 1.8);
}

function drawPendant(ctx, x, top, lit) {
  ctx.strokeStyle = '#5a5049';
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  ctx.moveTo(x, top);
  ctx.lineTo(x, top + 9);
  ctx.stroke();
  ctx.fillStyle = lit ? '#f3c66f' : '#b9a58a';
  ctx.beginPath();
  ctx.moveTo(x - 2.5, top + 9);
  ctx.lineTo(x + 2.5, top + 9);
  ctx.lineTo(x + 5.5, top + 14);
  ctx.lineTo(x - 5.5, top + 14);
  ctx.closePath();
  ctx.fill();
  if (lit) {
    ctx.fillStyle = '#fff3c9';
    ctx.beginPath();
    ctx.arc(x, top + 14.5, 1.8, 0, Math.PI);
    ctx.fill();
  }
}

function drawPlant(ctx, x, seed) {
  fillRR(ctx, x - 4, -8, 8, 8, 1.5, '#c98562');
  ctx.fillStyle = '#b3714f';
  ctx.fillRect(x - 4.5, -8.5, 9, 2);
  const greens = ['#7fae74', '#6a9a66', '#93bd80'];
  for (let i = 0; i < 4; i++) {
    const a = -Math.PI / 2 + (i - 1.5) * 0.5;
    const len = 8 + rnd(seed, 40 + i) * 5;
    ctx.fillStyle = greens[i % 3];
    ctx.beginPath();
    ctx.ellipse(x + Math.cos(a) * len * 0.5, -9 + Math.sin(a) * len * 0.5, len * 0.5, 2.4, a, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawShelf(ctx, x, y, w, seed) {
  let bx = x + 1.5;
  for (let i = 0; bx < x + w - 4 && i < 10; i++) {
    const bw = 2 + rnd(seed, 50 + i) * 1.8;
    const bh = 6 + rnd(seed, 60 + i) * 4;
    ctx.fillStyle = BOOK_TINTS[Math.floor(rnd(seed, 70 + i) * BOOK_TINTS.length)];
    ctx.fillRect(bx, y - bh, bw, bh);
    bx += bw + 0.6;
  }
  ctx.fillStyle = WOOD;
  ctx.fillRect(x, y, w, 2);
  ctx.fillStyle = WOOD_DARK;
  ctx.fillRect(x + 2, y + 2, 1.5, 3);
  ctx.fillRect(x + w - 3.5, y + 2, 1.5, 3);
}

function drawPicture(ctx, x, y, seed) {
  fillRR(ctx, x, y, 16, 12, 1, '#f6efe2');
  ctx.fillStyle = ['#e9b98a', '#b9cfa6', '#e3b3a8'][seed % 3];
  ctx.fillRect(x + 1.5, y + 1.5, 13, 9);
  ctx.fillStyle = ['#c9806a', '#7fa07a', '#c79a52'][(seed >> 3) % 3];
  ctx.beginPath();
  ctx.moveTo(x + 2, y + 10.5);
  ctx.lineTo(x + 7, y + 4.5);
  ctx.lineTo(x + 10, y + 8);
  ctx.lineTo(x + 12, y + 6);
  ctx.lineTo(x + 14.5, y + 10.5);
  ctx.closePath();
  ctx.fill();
}

function drawCabinet(ctx, x) {
  fillRR(ctx, x, -16, 26, 16, 1.5, WOOD);
  ctx.fillStyle = WOOD_DARK;
  ctx.fillRect(x + 12.6, -15, 0.8, 14);
  ctx.fillRect(x + 1, -8.4, 24, 0.8);
  ctx.fillStyle = '#e8d6b0';
  ctx.fillRect(x + 5.5, -12.5, 2.5, 1);
  ctx.fillRect(x + 18, -12.5, 2.5, 1);
  // small vase on top
  fillRR(ctx, x + 17, -22, 5, 6, 2, '#e6dccb');
}

// ------------------------------------------------------------- figure parts

function drawHead(ctx, x, y, col, facing, eyesOpen) {
  ctx.fillStyle = col.skin;
  ctx.beginPath();
  ctx.arc(x, y, 4.8, 0, Math.PI * 2);
  ctx.fill();
  // hair: cap over the top and the back of the head
  ctx.fillStyle = col.hair;
  ctx.beginPath();
  ctx.arc(x, y, 5, Math.PI * 1.02, Math.PI * 1.98);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x - facing * 2.2, y - 0.5, 3.6, 0, Math.PI * 2);
  ctx.save();
  ctx.clip();
  ctx.beginPath();
  ctx.arc(x, y, 5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  ctx.fillStyle = '#3a3238';
  if (eyesOpen) {
    ctx.fillRect(x + facing * 2 - 0.5, y + 0.2, 1.1, 1.4);
  } else {
    ctx.fillRect(x + facing * 1.4 - 0.9, y + 1, 1.8, 0.7);
  }
}

function limb(ctx, pts, color, width) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(pts[0], pts[1]);
  for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
  ctx.stroke();
}

function hand(ctx, x, y, col) {
  ctx.fillStyle = col.skin;
  ctx.beginPath();
  ctx.arc(x, y, 1.4, 0, Math.PI * 2);
  ctx.fill();
}

// ------------------------------------------------------------------- scenes
// Every scene draws in room-local units: x 0..lw, floor at y = 0, ceiling at
// y = -lh. It returns the head position (for the speech bubble) and a list of
// light glows drawn after the darkness overlay.

function sceneWorking(ctx, e) {
  const { lw, lh, time, phase, seed, col, night, nf } = e;
  const cx = lw / 2;
  const fx = cx - 12;

  drawWindow(ctx, cx - 25, -Math.min(lh - 14, 62), 20, 17, night, seed);
  drawPendant(ctx, cx + 13, -lh, true);

  // chair
  ctx.fillStyle = '#5d5660';
  ctx.fillRect(fx - 0.8, -9, 1.6, 8);
  ctx.fillRect(fx - 5, -1.5, 10, 1.5);
  fillRR(ctx, fx - 6, -11, 12, 2.4, 1, '#766d78');
  fillRR(ctx, fx - 7.5, -24, 2.4, 14, 1, '#766d78');

  // desk
  ctx.fillStyle = WOOD_DARK;
  ctx.fillRect(fx + 10, -12, 1.8, 12);
  ctx.fillRect(fx + 32, -12, 1.8, 12);
  fillRR(ctx, fx + 8, -14, 28, 2.4, 1, WOOD);
  // monitor
  ctx.fillStyle = '#4a4548';
  ctx.fillRect(fx + 24.2, -21, 1.8, 7);
  ctx.fillRect(fx + 21.5, -15, 7, 1);
  const sx = fx + 17, sy = -33, sw = 16, sh = 12;
  fillRR(ctx, sx - 1, sy - 1, sw + 2, sh + 2, 1.6, '#4a4548');
  ctx.fillStyle = '#23262a';
  ctx.fillRect(sx, sy, sw, sh);
  // scrolling "code"
  ctx.save();
  ctx.beginPath();
  ctx.rect(sx, sy, sw, sh);
  ctx.clip();
  const t = time / 260 + phase * 3;
  const base = Math.floor(t), frac = t - base;
  for (let i = 0; i < 6; i++) {
    const row = base + i;
    const ly = sy + 1.4 + (i - frac) * 2.3;
    const indent = Math.floor(rnd(seed, row * 3 + 1) * 3) * 1.6;
    const len = 3 + rnd(seed, row * 3 + 2) * 8;
    ctx.fillStyle = CODE_TINTS[Math.floor(rnd(seed, row * 3 + 3) * CODE_TINTS.length)];
    ctx.globalAlpha = 0.75 + 0.25 * Math.sin(time / 90 + row);
    ctx.fillRect(sx + 1.4 + indent, ly, Math.min(len, sw - 3 - indent), 1.1);
  }
  ctx.globalAlpha = 1;
  if (Math.floor(time / 400) % 2 === 0) {
    ctx.fillStyle = '#f0ece4';
    ctx.fillRect(sx + sw - 3.4, sy + sh - 3, 1.4, 1.8);
  }
  ctx.restore();
  // keyboard and mug
  fillRR(ctx, fx + 9, -15.2, 8, 1.4, 0.6, '#d9d2c6');
  fillRR(ctx, fx + 31, -17.5, 3, 3.5, 0.8, '#f0e6d2');

  // figure, seated, facing the desk
  limb(ctx, [fx - 1, -11, fx + 7, -11, fx + 7.5, -1.5], TROUSERS, 3.2);
  fillRR(ctx, fx + 6, -2, 5, 2, 1, '#3a3640');
  const lean = Math.sin(time / 1300 + phase) * 0.4;
  fillRR(ctx, fx - 5 + lean, -24.5, 9.5, 14, 3, col.shirt);
  drawHead(ctx, fx + 0.6 + lean, -29.5, col, 1, true);
  for (let i = 0; i < 2; i++) {
    const up = Math.max(0, Math.sin(time / 85 + phase + i * 2.3)) * 1.7;
    const hx = fx + 10.5 + i * 3.2, hy = -15.6 - up;
    limb(ctx, [fx + 1.5 + lean, -21.5, fx + 5.5, -16.5, hx, hy], i ? col.shirtDark : col.shirt, 2.3);
    hand(ctx, hx, hy, col);
  }

  return {
    head: { x: fx + 0.6, y: -35 },
    glows: [
      { x: sx + sw / 2, y: sy + sh / 2, r: 24, rgb: '255,238,205', a: 0.16 + 0.24 * nf + 0.03 * Math.sin(time / 130 + phase) },
      { x: cx + 13, y: -lh + 18, r: 46, rgb: '255,196,112', a: 0.34 * nf },
    ],
    groupL: cx - 26, groupR: cx + 24,
  };
}

function sceneIdle(ctx, e) {
  const { lw, lh, time, phase, seed, col, night, nf } = e;
  const cx = lw / 2;
  const fx = cx - 9;
  const bob = Math.sin(time / 650 + phase) * 0.7;

  drawWindow(ctx, cx + 1, -Math.min(lh - 14, 50), 22, 26, night, seed);
  drawPendant(ctx, cx - 13, -lh, nf > 0.4);

  // legs
  ctx.fillStyle = TROUSERS;
  ctx.fillRect(fx - 4, -11, 3.2, 10);
  ctx.fillRect(fx + 0.8, -11, 3.2, 10);
  fillRR(ctx, fx - 4.5, -2, 5, 2, 1, '#3a3640');
  fillRR(ctx, fx + 0.5, -2, 5, 2, 1, '#3a3640');
  // body + head
  fillRR(ctx, fx - 5, -23.5 + bob, 10, 14, 3, col.shirt);
  drawHead(ctx, fx + 0.4, -28.5 + bob, col, 1, true);
  // back arm hangs, front arm holds a cup
  limb(ctx, [fx - 3, -21 + bob, fx - 4.5, -13 + bob], col.shirtDark, 2.3);
  const cupX = fx + 8.5, cupY = -18.5 + bob;
  limb(ctx, [fx + 2.5, -21 + bob, fx + 5, -16 + bob, cupX - 1, cupY + 1.5], col.shirt, 2.3);
  hand(ctx, cupX - 1, cupY + 1.5, col);
  fillRR(ctx, cupX - 0.5, cupY - 2, 4, 4.4, 1, '#f6efe2');
  // steam
  ctx.strokeStyle = 'rgba(255,255,255,0.55)';
  ctx.lineWidth = 0.7;
  for (let i = 0; i < 2; i++) {
    const p = (time / 1400 + i * 0.5 + phase) % 1;
    ctx.globalAlpha = (1 - p) * 0.7;
    ctx.beginPath();
    ctx.moveTo(cupX + 0.6 + i * 1.6, cupY - 3 - p * 5);
    ctx.quadraticCurveTo(cupX + 2 + i * 1.6, cupY - 5 - p * 5, cupX + 0.6 + i * 1.6, cupY - 7 - p * 5);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  return {
    head: { x: fx + 0.4, y: -34 },
    glows: [{ x: cx - 13, y: -lh + 18, r: 40, rgb: '255,196,112', a: 0.2 * nf }],
    groupL: cx - 20, groupR: cx + 26,
  };
}

function sceneResting(ctx, e) {
  const { lw, lh, time, phase, seed, col, night, nf } = e;
  const cx = lw / 2;
  const sofa = SOFA_TINTS[seed % SOFA_TINTS.length];
  const breath = Math.sin(time / 1100 + phase) * 0.5;

  drawWindow(ctx, cx + 3, -Math.min(lh - 14, 60), 20, 17, night, seed);
  drawPendant(ctx, cx - 13, -lh, nf > 0.4);

  // sofa
  fillRR(ctx, cx - 20, -22, 40, 15, 4, mix(sofa, '#2a2422', 0.18));
  fillRR(ctx, cx - 21, -12, 42, 9, 3, sofa);
  fillRR(ctx, cx - 23, -16, 6, 14, 2.5, mix(sofa, '#ffffff', 0.12));
  fillRR(ctx, cx + 17, -16, 6, 14, 2.5, mix(sofa, '#ffffff', 0.12));
  ctx.fillStyle = WOOD_DARK;
  ctx.fillRect(cx - 19, -3, 2, 3);
  ctx.fillRect(cx + 17, -3, 2, 3);
  fillRR(ctx, cx + 8, -19, 8, 7, 2, '#f0e0c0');

  // figure, slouched, legs stretched
  const fx = cx - 5;
  limb(ctx, [fx, -11.5, fx + 9, -10.5, fx + 12, -1.5], TROUSERS, 3.2);
  fillRR(ctx, fx + 10.5, -2, 5, 2, 1, '#3a3640');
  ctx.save();
  ctx.translate(fx, -11);
  ctx.rotate(-0.16);
  fillRR(ctx, -5, -13.5 - breath, 10, 14 + breath, 3, col.shirt);
  ctx.restore();
  drawHead(ctx, fx - 2.4, -29 - breath, col, 1, Math.sin(time / 2300 + phase) > -0.75);
  // arm with a book
  limb(ctx, [fx - 0.5, -21, fx + 3.5, -16.5, fx + 7.5, -18], col.shirt, 2.3);
  hand(ctx, fx + 7.5, -18, col);
  ctx.save();
  ctx.translate(fx + 8, -19);
  ctx.rotate(-0.35);
  fillRR(ctx, -0.5, -4, 5, 6, 0.8, '#e8a66a');
  ctx.fillStyle = '#f6efe2';
  ctx.fillRect(0.3, -3.2, 3.6, 4.4);
  ctx.restore();

  return {
    head: { x: fx - 2.4, y: -35 },
    glows: [{ x: cx - 13, y: -lh + 18, r: 40, rgb: '255,196,112', a: 0.22 * nf }],
    groupL: cx - 25, groupR: cx + 25,
  };
}

function sceneAsleep(ctx, e) {
  const { lw, lh, time, phase, seed, col, night } = e;
  const cx = lw / 2;
  const breath = Math.sin(time / 1500 + phase) * 0.7;

  drawWindow(ctx, cx + 1, -Math.min(lh - 14, 58), 20, 17, night, seed);
  drawPendant(ctx, cx - 17, -lh, false);

  // bed
  fillRR(ctx, cx - 24, -22, 3, 22, 1.2, WOOD_DARK);
  fillRR(ctx, cx + 21, -13, 3, 13, 1.2, WOOD_DARK);
  ctx.fillStyle = WOOD;
  ctx.fillRect(cx - 22, -7, 44, 4);
  ctx.fillStyle = WOOD_DARK;
  ctx.fillRect(cx - 21, -3, 2, 3);
  ctx.fillRect(cx + 19, -3, 2, 3);
  fillRR(ctx, cx - 21.5, -12, 43, 6, 2, '#f1e9dc');
  fillRR(ctx, cx - 20.5, -15.5, 11, 4.5, 2, '#fffaf0');
  // sleeper: head on the pillow, blanket in the shirt colour
  drawHead(ctx, cx - 14, -17, col, 1, false);
  fillRR(ctx, cx - 9.5, -17 - breath, 30, 8 + breath, 3.5, col.shirt);
  fillRR(ctx, cx - 9.5, -17 - breath, 30, 2.6, 1.3, mix(col.shirt, '#ffffff', 0.35));

  // Zz
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let i = 0; i < 3; i++) {
    const p = (time / 2600 + i / 3 + phase) % 1;
    ctx.globalAlpha = Math.sin(p * Math.PI) * 0.95;
    ctx.fillStyle = '#fbf6ea';
    ctx.font = 'bold ' + (5 + p * 5).toFixed(1) + 'px ' + FONT;
    ctx.fillText(i === 0 ? 'Z' : 'z', cx - 11 + p * 9 + Math.sin(p * 6 + i) * 1.5, -24 - p * 17);
  }
  ctx.globalAlpha = 1;

  return { head: { x: cx - 14, y: -24 }, glows: [], groupL: cx - 26, groupR: cx + 26 };
}

function sceneEmpty(ctx, e) {
  const { lw, lh, seed, night } = e;
  const cx = lw / 2;
  drawWindow(ctx, cx - 11, -Math.min(lh - 14, 56), 22, 22, night, seed);
  drawPendant(ctx, cx - 30, -lh, false);
  return { head: null, glows: [], groupL: cx - 16, groupR: cx + 16 };
}

const SCENES = { working: sceneWorking, idle: sceneIdle, resting: sceneResting, asleep: sceneAsleep };

// --------------------------------------------------------------------- room

function drawRoom(ctx, r, time, night) {
  const res = r.res;
  const seed = hashStr(r.key == null ? 'empty' : r.key);
  const status = res && SCENES[res.status] ? res.status : (res ? 'idle' : 'empty');
  const s = r.sub ? SUB_SCALE : 1;
  const fy = r.y + r.h - TITLE_H;
  const nf = clamp((night - 0.15) / 0.5, 0, 1);

  // back wall
  const tint = WALL_TINTS[seed % WALL_TINTS.length];
  const wall = r.sub ? mix(tint, '#a2988f', 0.5) : tint;
  ctx.fillStyle = wall;
  ctx.fillRect(r.x, r.y, r.w, r.h - TITLE_H);
  // wainscot + baseboard
  ctx.fillStyle = 'rgba(90,60,40,0.10)';
  ctx.fillRect(r.x, fy - 16 * s, r.w, 16 * s);
  ctx.fillStyle = 'rgba(70,50,40,0.35)';
  ctx.fillRect(r.x, fy - 1.5, r.w, 1.5);

  const shirt = safeColor(res && res.shirt, '#d98b6a');
  const col = {
    shirt,
    shirtDark: mix(shirt, '#2a2422', 0.22),
    hair: safeColor(res && res.hair, '#4a3a32'),
    skin: safeColor(res && res.skin, '#f0c8a4'),
  };

  ctx.save();
  ctx.beginPath();
  ctx.rect(r.x, r.y, r.w, r.h - TITLE_H);
  ctx.clip();
  ctx.translate(r.x, fy);
  ctx.scale(s, s);
  const lw = r.w / s, lh = (r.h - TITLE_H) / s;
  const env = { lw, lh, time, phase: (seed % 1000) / 1000 * Math.PI * 2, seed, col, night, nf };
  const out = (SCENES[status] || sceneEmpty)(ctx, env);

  // extra furniture when there is room for it
  if (lw - out.groupR >= 18) drawPlant(ctx, lw - 10, seed);
  if (lw - out.groupR >= 52) drawShelf(ctx, lw - 46, -lh * 0.52, 26, seed);
  if (out.groupL >= 44) drawCabinet(ctx, 8);
  else if (out.groupL >= 16 && status !== 'empty') {
    // slim floor plant alternative on the left for mid-width rooms
    drawPlant(ctx, 8, seed >>> 5);
  }
  if (out.groupL >= 44) drawPicture(ctx, 13, -lh * 0.62, seed >>> 7);
  if (out.groupL >= 96) drawShelf(ctx, 48, -lh * 0.5, 30, seed >>> 9);
  if (lw - out.groupR >= 110) drawPicture(ctx, out.groupR + 22, -lh * 0.6, seed >>> 11);

  // darkness: asleep rooms are dim even by day and dark at night; working
  // rooms stay bright; empty and idle rooms dim down with the evening.
  let dark;
  if (status === 'working') dark = 0.1 * nf;
  else if (status === 'asleep') dark = 0.2 + 0.48 * nf;
  else if (status === 'empty') dark = 0.12 + 0.45 * nf;
  else dark = 0.36 * nf;
  if (dark > 0.003) {
    ctx.fillStyle = 'rgba(24,18,24,' + dark.toFixed(3) + ')';
    ctx.fillRect(0, -lh, lw, lh);
  }
  if (status === 'working' && nf > 0.01) {
    ctx.fillStyle = 'rgba(255,186,104,' + (0.1 * nf).toFixed(3) + ')';
    ctx.fillRect(0, -lh, lw, lh);
  }
  // light glows on top of the darkness
  ctx.globalCompositeOperation = 'lighter';
  for (const g of out.glows) {
    if (g.a <= 0.004) continue;
    const grad = ctx.createRadialGradient(g.x, g.y, 0, g.x, g.y, g.r);
    grad.addColorStop(0, 'rgba(' + g.rgb + ',' + clamp(g.a, 0, 1).toFixed(3) + ')');
    grad.addColorStop(1, 'rgba(' + g.rgb + ',0)');
    ctx.fillStyle = grad;
    ctx.fillRect(g.x - g.r, g.y - g.r, g.r * 2, g.r * 2);
  }
  ctx.globalCompositeOperation = 'source-over';
  ctx.restore();

  // floor band with the title
  ctx.fillStyle = r.sub ? '#5c5048' : '#6b5646';
  ctx.fillRect(r.x, fy, r.w, TITLE_H);
  ctx.fillStyle = 'rgba(255,255,255,0.10)';
  ctx.fillRect(r.x, fy, r.w, 1);
  if (res) {
    const size = r.sub ? 9 : 10.5;
    ctx.font = (r.sub ? '' : '600 ') + size + 'px ' + FONT;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    const dot = r.w >= 44;
    const tx = r.x + (dot ? 11 : 3);
    const label = fitText(ctx, res.title, r.x + r.w - 3 - tx);
    if (dot) {
      ctx.fillStyle = STATUS_DOT[status] || STATUS_DOT.idle;
      ctx.beginPath();
      ctx.arc(r.x + 5.5, fy + TITLE_H / 2 + 0.5, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = r.sub ? 'rgba(244,241,236,0.82)' : TEXT;
    if (label) ctx.fillText(label, tx, fy + TITLE_H / 2 + 0.5);
  }

  // speech bubble with the current tool
  if (res && status === 'working' && res.tool && out.head && r.w >= 34) {
    const size = r.sub ? 8 : 9;
    ctx.font = '600 ' + size + 'px ' + FONT;
    const label = fitText(ctx, res.tool, Math.min(96, r.w - 12));
    if (label) {
      const bw = Math.ceil(ctx.measureText(label).width) + 8;
      const bh = size + 5;
      const hx = r.x + out.head.x * s, hy = fy + out.head.y * s;
      const bx = clamp(hx - bw * 0.3, r.x + 2, r.x + r.w - bw - 2);
      const by = Math.max(r.y + 1.5, hy - bh - 4 + Math.sin(time / 500 + seed) * 0.6);
      const tailX = clamp(hx + 1, bx + 4, bx + bw - 4);
      ctx.fillStyle = 'rgba(252,248,240,0.96)';
      rr(ctx, bx, by, bw, bh, 4);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(tailX - 2.5, by + bh - 0.5);
      ctx.lineTo(tailX + 2.5, by + bh - 0.5);
      ctx.lineTo(tailX, by + bh + 3);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#4a3f3a';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, bx + 4, by + bh / 2 + 0.5);
    }
  }
}

function drawPlus(ctx, p, night) {
  const nf = clamp((night - 0.15) / 0.5, 0, 1);
  ctx.fillStyle = mix('#b3a79c', '#4a4244', 0.5 * nf);
  ctx.fillRect(p.x, p.y, p.w, p.h - TITLE_H);
  ctx.fillStyle = '#5c5048';
  ctx.fillRect(p.x, p.y + p.h - TITLE_H, p.w, TITLE_H);
  // a little door, hinting at more rooms behind
  const dh = Math.min(30, p.h - TITLE_H - 6);
  fillRR(ctx, p.x + p.w / 2 - 6, p.y + p.h - TITLE_H - dh, 12, dh, 2, 'rgba(90,70,56,0.55)');
  ctx.font = '700 10px ' + FONT;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = TEXT;
  ctx.fillText('+' + p.n, p.x + p.w / 2, p.y + (p.h - TITLE_H - dh) / 2 + 1);
}

function drawShell(ctx, L, night) {
  const sh = L.shell;
  const cw = L.cw;
  // chimney (behind the roof)
  if (cw >= 120) {
    ctx.fillStyle = SHELL_DARK;
    ctx.fillRect(cw - MARGIN_X - 44, TOP_PAD - 2, 11, ROOF_H);
    ctx.fillStyle = ROOF_DARK;
    ctx.fillRect(cw - MARGIN_X - 45.5, TOP_PAD - 3, 14, 3);
  }
  // roof
  const ry = TOP_PAD + 3, rb = sh.y;
  const inset = Math.min(16, sh.w * 0.08);
  ctx.fillStyle = ROOF;
  ctx.beginPath();
  ctx.moveTo(sh.x - 5, rb);
  ctx.lineTo(sh.x + inset, ry);
  ctx.lineTo(sh.x + sh.w - inset, ry);
  ctx.lineTo(sh.x + sh.w + 5, rb);
  ctx.closePath();
  ctx.fill();
  // tile rows
  ctx.save();
  ctx.clip();
  ctx.strokeStyle = 'rgba(80,36,24,0.28)';
  ctx.lineWidth = 1;
  for (let y = ry + 5; y < rb; y += 5) {
    ctx.beginPath();
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(cw, y + 0.5);
    ctx.stroke();
  }
  ctx.restore();
  fillRR(ctx, sh.x - 6, rb - 3, sh.w + 12, 4, 2, ROOF_DARK);

  // walls and foundation
  ctx.fillStyle = SHELL;
  ctx.fillRect(sh.x, sh.y + 1, sh.w, sh.h - 1);
  ctx.fillStyle = SHELL_DARK;
  ctx.fillRect(sh.x - 2, sh.y + sh.h - BASE_H, sh.w + 4, BASE_H);

  // evening shade over the exterior
  if (night > 0.01) {
    ctx.fillStyle = 'rgba(22,16,24,' + (0.3 * clamp(night, 0, 1)).toFixed(3) + ')';
    ctx.fillRect(0, 0, cw, L.height);
  }
}

// ------------------------------------------------------------------ exports

export function interiorHeight(rooms) {
  const n = Math.max(1, Array.isArray(rooms) ? rooms.length : 0);
  return TOP_PAD + ROOF_H + n * ROW_H + BASE_H + BOTTOM_PAD;
}

export function drawInterior(canvas, rooms, time, night) {
  if (!canvas || typeof canvas.getContext !== 'function') return;
  const cw = Math.floor(canvas.clientWidth || 0);
  if (cw < 40) return;
  const L = computeLayout(cw, rooms);
  const dpr = clamp(typeof devicePixelRatio === 'number' && devicePixelRatio > 0 ? devicePixelRatio : 1, 1, 4);
  const bw = Math.round(cw * dpr), bh = Math.round(L.height * dpr);
  if (canvas.width !== bw) canvas.width = bw;
  if (canvas.height !== bh) canvas.height = bh;

  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const t = Number.isFinite(time) ? time : 0;
  const ng = clamp(Number.isFinite(night) ? night : 0, 0, 1);

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cw, L.height);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';

  drawShell(ctx, L, ng);
  for (const f of L.floors) {
    drawRoom(ctx, f.main, t, ng);
    for (const k of f.kids) drawRoom(ctx, k, t, ng);
    if (f.plus) drawPlus(ctx, f.plus, ng);
  }
}

export function roomAt(canvas, rooms, x, y) {
  if (!canvas) return null;
  const cw = Math.floor(canvas.clientWidth || 0);
  if (cw < 40) return null;
  const L = computeLayout(cw, rooms);
  for (const f of L.floors) {
    for (const k of f.kids) {
      if (inside(k, x, y)) return k.key == null ? null : k.key;
    }
    // the "+N" marker belongs to the main resident of that floor
    if (f.plus && inside(f.plus, x, y)) return f.plus.key == null ? null : f.plus.key;
    if (inside(f.main, x, y)) return f.main.key == null ? null : f.main.key;
  }
  return null;
}
