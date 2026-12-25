// 畫面繪製：等角視角的城市、建築與居民。全部用 Canvas 2D 畫，不需要任何圖檔。

import { iso, isRoadTile, hash, rand01, PITCH } from './city.js';

const NIGHT_RGB = [14, 18, 48];
const shadeCache = new Map();

function shade(hex, night, k = 0.62) {
  const key = hex + Math.round(night * 20) + '_' + k;
  let v = shadeCache.get(key);
  if (!v) {
    const t = (Math.round(night * 20) / 20) * k;
    const n = parseInt(hex.slice(1), 16);
    const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((x, i) => Math.round(x + (NIGHT_RGB[i] - x) * t));
    v = `rgb(${c[0]},${c[1]},${c[2]})`;
    shadeCache.set(key, v);
  }
  return v;
}

function darker(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((x) => Math.round(x * f));
  return '#' + c.map((x) => x.toString(16).padStart(2, '0')).join('');
}

function P(wx, wy, z = 0) {
  const p = iso(wx, wy);
  return [p.x, p.y - z];
}

function poly(ctx, pts, fill, stroke) {
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function box(ctx, b, z0, z1, color, night) {
  const { x0, y0, x1, y1 } = b;
  poly(ctx, [P(x0, y1, z0), P(x1, y1, z0), P(x1, y1, z1), P(x0, y1, z1)], shade(darker(color, 0.86), night));
  poly(ctx, [P(x1, y1, z0), P(x1, y0, z0), P(x1, y0, z1), P(x1, y1, z1)], shade(darker(color, 0.7), night));
  poly(ctx, [P(x0, y0, z1), P(x1, y0, z1), P(x1, y1, z1), P(x0, y1, z1)], shade(color, night));
}

function pitchedRoof(ctx, b, z, rise, color, wall, night) {
  const { x0, y0, x1, y1 } = b;
  const ym = (y0 + y1) / 2;
  const A = P(x0, ym, z + rise);
  const B = P(x1, ym, z + rise);
  poly(ctx, [P(x0, y0, z), P(x1, y0, z), B, A], shade(darker(color, 0.75), night));
  poly(ctx, [P(x1, y0, z), P(x1, y1, z), B], shade(darker(wall, 0.7), night));
  poly(ctx, [P(x0, y1, z), P(x1, y1, z), B, A], shade(color, night));
}

// 在左（南）面或右（東）面畫一排排窗戶
function windows(ctx, b, face, z0, z1, cols, rows, seed, lit, night, tick) {
  for (let c = 0; c < cols; c++) {
    for (let r = 0; r < rows; r++) {
      const u0 = (c + 0.22) / cols;
      const u1 = (c + 0.78) / cols;
      const za = z0 + ((r + 0.28) / rows) * (z1 - z0);
      const zb = z0 + ((r + 0.76) / rows) * (z1 - z0);
      const at = (u, z) =>
        face === 'L' ? P(b.x0 + (b.x1 - b.x0) * u, b.y1, z) : P(b.x1, b.y1 - (b.y1 - b.y0) * u, z);
      const idx = c * 31 + r * 17 + (face === 'L' ? 0 : 977);
      const on = rand01(seed + idx + (tick ? Math.floor(tick + idx * 0.37) * 13 : 0)) < lit;
      let fill;
      if (night > 0.35) fill = on ? '#ffd98a' : shade('#3a4668', night, 0.5);
      else fill = shade(on ? '#e4f4fb' : '#9cc3d6', night);
      poly(ctx, [at(u0, za), at(u1, za), at(u1, zb), at(u0, zb)], fill);
    }
  }
}

function inset(lot, d) {
  return { x0: lot.x0 + d, y0: lot.y0 + d, x1: lot.x1 - d, y1: lot.y1 - d };
}

const HOUSE_WALLS = ['#f0e2c4', '#dfe7ee', '#f3d9cf', '#e3ecd6'];
const HOUSE_ROOFS = ['#a8473a', '#4f6d8a', '#7a5c48', '#5d7a55'];
const OFFICE_WALLS = ['#8fa3b8', '#9aa8a0', '#a79b8f', '#8d97b5'];

// 回傳 { b: 佔地, top: 最高點 } 供標籤與點擊判定使用
function drawBuilding(ctx, lot, project, state) {
  const { night, time } = state;
  const seed = hash(project.id);
  const working = project.workingCount > 0;
  const lit = working ? 0.7 : night > 0.35 ? 0.3 : 0.2;
  const tick = working ? time / 2500 : 0;
  let b;
  let top;

  if (project.tier === 'hut' || project.tier === 'house') {
    const small = project.tier === 'hut';
    b = inset(lot, small ? 0.5 : 0.3);
    const h = small ? 20 : 30;
    const rise = small ? 13 : 18;
    const wall = HOUSE_WALLS[seed % 4];
    const roof = HOUSE_ROOFS[(seed >>> 3) % 4];
    box(ctx, b, 0, h, wall, night);
    windows(ctx, b, 'L', 6, h - 2, small ? 2 : 3, 1, seed, lit, night, tick);
    windows(ctx, b, 'R', 6, h - 2, small ? 1 : 2, 1, seed, lit, night, tick);
    pitchedRoof(ctx, b, h, rise, roof, wall, night);
    top = h + rise;
  } else if (project.tier === 'office') {
    b = inset(lot, 0.2);
    const h = 64 + Math.min(56, project.sessionCount * 2);
    const wall = OFFICE_WALLS[seed % 4];
    box(ctx, b, 0, h, wall, night);
    const rows = Math.floor(h / 13);
    windows(ctx, b, 'L', 8, h - 4, 4, rows, seed, lit, night, tick);
    windows(ctx, b, 'R', 8, h - 4, 4, rows, seed, lit, night, tick);
    box(ctx, inset(lot, 0.7), h, h + 8, '#6c7786', night);
    top = h + 8;
  } else {
    // 別墅：寬敞的兩層樓加露臺
    b = inset(lot, 0.08);
    box(ctx, b, 0, 28, '#f4ede0', night);
    windows(ctx, b, 'L', 6, 26, 4, 1, seed, lit, night, tick);
    windows(ctx, b, 'R', 6, 26, 4, 1, seed, lit, night, tick);
    box(ctx, b, 28, 31, '#c9785c', night);
    const up = { x0: b.x0, y0: b.y0, x1: b.x1 - 0.6, y1: b.y1 - 0.6 };
    box(ctx, up, 31, 55, '#f4ede0', night);
    windows(ctx, up, 'L', 35, 53, 3, 1, seed + 5, lit, night, tick);
    windows(ctx, up, 'R', 35, 53, 3, 1, seed + 5, lit, night, tick);
    box(ctx, { x0: up.x0 - 0.05, y0: up.y0 - 0.05, x1: up.x1 + 0.05, y1: up.y1 + 0.05 }, 55, 58, '#c9785c', night);
    top = 58;
  }
  return { b, top };
}

function drawPalace(ctx, lot, state) {
  const { night, time } = state;
  const base = inset(lot, -0.1);
  box(ctx, base, 0, 6, '#d9d4c7', night);
  const b = inset(lot, 0.15);
  box(ctx, b, 6, 50, '#f5f1e6', night);
  // 柱廊
  ctx.lineWidth = 2.2;
  ctx.strokeStyle = shade('#cfc8b6', night);
  for (let k = 1; k < 8; k++) {
    const u = k / 8;
    for (const [a, c] of [
      [P(b.x0 + (b.x1 - b.x0) * u, b.y1, 8), P(b.x0 + (b.x1 - b.x0) * u, b.y1, 46)],
      [P(b.x1, b.y1 - (b.y1 - b.y0) * u, 8), P(b.x1, b.y1 - (b.y1 - b.y0) * u, 46)],
    ]) {
      ctx.beginPath();
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(c[0], c[1]);
      ctx.stroke();
    }
  }
  windows(ctx, b, 'L', 14, 42, 4, 2, 7, night > 0.35 ? 0.8 : 0.3, night, 0);
  windows(ctx, b, 'R', 14, 42, 4, 2, 7, night > 0.35 ? 0.8 : 0.3, night, 0);
  box(ctx, inset(lot, 0.05), 50, 55, '#e6dfcd', night);
  // 圓頂
  const c = P(lot.x0 + 1, lot.y0 + 1, 55);
  ctx.fillStyle = shade('#e2b84a', night, 0.35);
  ctx.beginPath();
  ctx.ellipse(c[0], c[1], 20, 10, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(c[0], c[1], 20, 24, 0, Math.PI, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = shade('#f3d77a', night, 0.35);
  ctx.beginPath();
  ctx.ellipse(c[0] - 6, c[1] - 10, 5, 9, 0.3, 0, Math.PI * 2);
  ctx.fill();
  // 旗子
  const topY = c[1] - 24;
  ctx.strokeStyle = shade('#8a8578', night);
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(c[0], topY);
  ctx.lineTo(c[0], topY - 22);
  ctx.stroke();
  const w = Math.sin(time / 300) * 2;
  poly(ctx, [[c[0], topY - 22], [c[0] + 14, topY - 19 + w], [c[0], topY - 13]], shade('#d1495b', night, 0.3));
  return { b: base, top: 105 };
}

function drawTree(ctx, tx, ty, seed, night) {
  const p = P(tx + 0.5, ty + 0.5);
  const s = 0.8 + rand01(seed) * 0.5;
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

function drawNpc(ctx, npc, state) {
  const { night, time } = state;
  const [x, y] = P(npc.pos.x, npc.pos.y);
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
  ctx.fillStyle = shade(npc.hair, night, 0.4);
  ctx.beginPath();
  ctx.arc(x, y - 18.5 - bob, 4, Math.PI, Math.PI * 2);
  ctx.fill();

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

export function render(ctx, state) {
  const { layout, night, zoom, cam, width, height, dpr } = state;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = shade('#a9d6ea', night, 0.92);
  ctx.fillRect(0, 0, width, height);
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

  const drawables = [];
  ctx.lineWidth = 1;
  for (let ty = layout.min; ty <= layout.max; ty++) {
    for (let tx = layout.min; tx <= layout.max; tx++) {
      let color;
      const road = isRoadTile(tx, ty);
      if (road) color = '#5d6472';
      else if (occupied.has(tx + ',' + ty)) color = '#c2bcae';
      else if (plaza.has(tx + ',' + ty)) color = (tx + ty) % 2 ? '#d9d2c0' : '#cfc7b3';
      else {
        const s = hash(tx + '_' + ty);
        color = s % 3 ? '#7fb062' : '#76a85b';
        if (rand01(s) < 0.3) drawables.push({ key: tx + ty, order: 0, tree: [tx, ty, s] });
      }
      const c = shade(color, night);
      poly(ctx, [P(tx, ty), P(tx + 1, ty), P(tx + 1, ty + 1), P(tx, ty + 1)], c, c);
    }
  }

  // 夜晚的路燈光暈
  if (night > 0.35) {
    ctx.fillStyle = 'rgba(255, 214, 130, 0.10)';
    for (let a = layout.min + 2; a <= layout.max; a += PITCH) {
      for (let b = layout.min + 2; b <= layout.max; b += PITCH) {
        const [x, y] = P(a + 0.5, b + 0.5);
        for (const r of [34, 20]) {
          ctx.beginPath();
          ctx.ellipse(x, y, r, r / 2, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }

  drawables.push({ key: layout.palace.sortKey, order: 1, palace: true });
  for (const p of state.projects) drawables.push({ key: p.lot.sortKey, order: 1, project: p });
  for (const n of state.npcs) {
    if (!n.hidden) drawables.push({ key: Math.floor(n.pos.x) + Math.floor(n.pos.y), order: 2, npc: n });
  }
  drawables.sort((a, b) => a.key - b.key || a.order - b.order);

  const hits = { buildings: [], npcs: [] };
  const labels = [];
  for (const d of drawables) {
    if (d.tree) drawTree(ctx, d.tree[0], d.tree[1], d.tree[2], night);
    else if (d.npc) hits.npcs.push(drawNpc(ctx, d.npc, state));
    else {
      const lot = d.palace ? layout.palace : d.project.lot;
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
  for (const l of labels) {
    const hot = state.hoverBuilding === l.id || state.selectedBuilding === l.id;
    if (!l.palace && zoom < 0.75 && !hot && !(l.project.workingCount > 0)) continue;
    let text = l.palace ? '總統府' : l.project.name;
    if (text.length > 22) text = text.slice(0, 21) + '…';
    ctx.font = `600 ${l.palace ? fs * 1.15 : fs}px system-ui, "Microsoft JhengHei", sans-serif`;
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
