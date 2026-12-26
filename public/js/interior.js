// The inside of a building, drawn as an office floor seen from above and slightly in front.
// Every main agent has a private office of its own. All subagents share one large open office:
// those that are working sit at their desks, the others walk around the meeting table.
//
// rooms: [{ key, title, status: 'working' | 'idle' | 'resting' | 'asleep', tool, shirt, hair, skin, children: [same] }]

const FONT = 'system-ui, "Microsoft JhengHei", sans-serif';
const PAD = 4;
const OFFICE_H = 104;
const GAP = 6;
const MAX_SUBS = 8;
const OPEN_H = 190;
const OPEN_H_EMPTY = 120;

const colsFor = (cw) => (cw >= 640 ? 4 : cw >= 430 ? 3 : 2);

function layoutOf(cw, rooms) {
  const used = Math.max(1, Math.min(colsFor(cw), rooms.length));
  const rowsN = Math.max(1, Math.ceil(rooms.length / used));
  const ow = (cw - PAD * 2 - GAP * (used - 1)) / used;
  const offices = rooms.map((r, i) => ({
    room: r,
    x: PAD + (i % used) * (ow + GAP),
    y: PAD + Math.floor(i / used) * (OFFICE_H + GAP),
    w: ow,
    h: OFFICE_H,
  }));
  const subs = [];
  for (const r of rooms) for (const c of r.children || []) subs.push({ room: c, boss: r });
  const shown = subs.slice(0, MAX_SUBS);
  const openY = PAD + rowsN * (OFFICE_H + GAP);
  const openH = subs.length ? OPEN_H : OPEN_H_EMPTY;
  return { offices, open: { x: PAD, y: openY, w: cw - PAD * 2, h: openH }, subs: shown, more: subs.length - shown.length, height: openY + openH + PAD };
}

// `width` is the width the canvas will have; without it the narrow two-column layout is assumed
export function interiorHeight(rooms, width = 0) {
  return layoutOf(width || 300, rooms).height;
}

const seedOf = (s) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
};
const frac = (n) => n - Math.floor(n);
const rnd = (seed, k) => frac(Math.sin((seed % 9973) + k * 12.9898) * 43758.5453);

function fit(ctx, text, max) {
  if (ctx.measureText(text).width <= max) return text;
  let s = text;
  while (s.length > 1 && ctx.measureText(s + '…').width > max) s = s.slice(0, -1);
  return s + '…';
}

function rr(ctx, x, y, w, h, r, fill, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

const STATUS_DOT = { working: '#52e08a', idle: '#ffd166', resting: '#9fb3c8', asleep: '#7d8597' };

// A person seen from the front. `sit` hides the legs (they are behind a desk or on a seat).
function person(ctx, x, y, s, look, o = {}) {
  ctx.save();
  ctx.translate(x, y + (o.bob || 0));
  ctx.scale(s, s);
  if (!o.sit) {
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    ctx.beginPath();
    ctx.ellipse(0, 0, 7, 2.6, 0, 0, Math.PI * 2);
    ctx.fill();
    const step = o.walk != null ? Math.sin(o.walk) * 2.2 : 0;
    ctx.fillStyle = '#3b4252';
    ctx.fillRect(-4, -9, 3, 9 - Math.max(0, step));
    ctx.fillRect(1, -9, 3, 9 - Math.max(0, -step));
  }
  const top = o.sit ? -14 : -22;
  rr(ctx, -6, top, 12, 14, 4, look.shirt);
  ctx.strokeStyle = look.shirt;
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  const a = o.type != null ? Math.sin(o.type) * 1.6 : 0;
  ctx.beginPath();
  if (o.type != null) {
    ctx.moveTo(-6, top + 4);
    ctx.lineTo(-4, top + 12 + a);
    ctx.moveTo(6, top + 4);
    ctx.lineTo(4, top + 12 - a);
  } else {
    ctx.moveTo(-6, top + 4);
    ctx.lineTo(-7, top + 12);
    ctx.moveTo(6, top + 4);
    ctx.lineTo(o.cup ? 9 : 7, top + (o.cup ? 8 : 12));
  }
  ctx.stroke();
  if (o.cup) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(8, top + 4, 4, 5);
  }
  const hy = top - 6 + (o.nod || 0);
  ctx.fillStyle = look.skin;
  ctx.beginPath();
  ctx.arc(0, hy, 6, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = look.hair;
  ctx.beginPath();
  ctx.arc(0, hy - 1.5, 6.2, Math.PI, 0);
  ctx.fill();
  if (!o.asleep) {
    ctx.fillStyle = '#2b2118';
    ctx.fillRect(-3, hy + 0.5, 1.6, 1.6);
    ctx.fillRect(1.4, hy + 0.5, 1.6, 1.6);
  }
  ctx.restore();
}

function zz(ctx, x, y, time) {
  ctx.fillStyle = '#cfd8ff';
  ctx.font = `600 10px ${FONT}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  for (let i = 0; i < 2; i++) {
    const k = frac(time / 2200 + i * 0.5);
    ctx.globalAlpha = 1 - k;
    ctx.fillText('z', x + k * 8 + i * 3, y - k * 14);
  }
  ctx.globalAlpha = 1;
}

function bubble(ctx, x, y, text) {
  ctx.font = `600 9px ${FONT}`;
  const w = ctx.measureText(text).width + 10;
  rr(ctx, x - w / 2, y - 13, w, 13, 4, '#ffffff');
  ctx.beginPath();
  ctx.moveTo(x - 3, y - 0.5);
  ctx.lineTo(x + 3, y - 0.5);
  ctx.lineTo(x, y + 3);
  ctx.fill();
  ctx.fillStyle = '#22263a';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y - 6.5);
}

// A desk with a laptop, seen from the front: the person sits behind it
function desk(ctx, x, y, w, on, time, seed) {
  rr(ctx, x - w / 2, y, w, 9, 2, '#b98a5a');
  ctx.fillStyle = '#9a7248';
  ctx.fillRect(x - w / 2 + 2, y + 9, 3, 7);
  ctx.fillRect(x + w / 2 - 5, y + 9, 3, 7);
  rr(ctx, x - 8, y - 9, 16, 10, 2, on ? '#dfe7ef' : '#8f98a6'); // laptop, its lid toward us
  if (on) {
    ctx.fillStyle = `rgba(255, 190, 90, ${0.55 + 0.3 * Math.sin(time / 180 + seed)})`;
    ctx.beginPath();
    ctx.arc(x, y - 4, 1.8, 0, Math.PI * 2);
    ctx.fill();
  }
}

function plant(ctx, x, y) {
  ctx.fillStyle = '#b5653a';
  ctx.fillRect(x - 3.5, y - 6, 7, 6);
  ctx.fillStyle = '#4fa36a';
  ctx.beginPath();
  ctx.arc(x, y - 10, 5.5, 0, Math.PI * 2);
  ctx.arc(x - 4, y - 7, 3.5, 0, Math.PI * 2);
  ctx.arc(x + 4, y - 7, 3.5, 0, Math.PI * 2);
  ctx.fill();
}

function windowAt(ctx, x, y, w, night) {
  rr(ctx, x, y, w, 9, 2, night > 0.35 ? '#2b2f3f' : '#bfe3f5');
  ctx.fillStyle = 'rgba(255,255,255,0.5)';
  ctx.fillRect(x + w / 2 - 0.5, y, 1, 9);
}

function nameplate(ctx, x, y, w, room) {
  ctx.fillStyle = 'rgba(0,0,0,0.32)';
  ctx.fillRect(x, y, w, 16);
  ctx.fillStyle = STATUS_DOT[room.status] || STATUS_DOT.idle;
  ctx.beginPath();
  ctx.arc(x + 8, y + 8, 3, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#f5f5f7';
  ctx.font = `600 10.5px ${FONT}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(fit(ctx, room.title, w - 22), x + 15, y + 8.5);
}

function drawOffice(ctx, o, time, night) {
  const { room, x, y, w, h } = o;
  const seed = seedOf(room.key);
  const asleep = room.status === 'asleep';
  const working = room.status === 'working';
  const lit = working; // the lights are on only while someone works
  rr(ctx, x, y, w, h, 6, lit ? '#d9c3a0' : asleep ? '#5d564f' : '#93897a');
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 6);
  ctx.clip();
  ctx.fillStyle = lit ? '#efe4d0' : asleep ? '#4a4540' : '#a59c8d';
  ctx.fillRect(x, y, w, 22); // back wall
  windowAt(ctx, x + w - 34, y + 6, 24, night);
  ctx.fillStyle = '#9a7248';
  ctx.fillRect(x + 8, y + 13, 22, 2.5); // shelf
  ['#c0664a', '#8f7a5a', '#e9c46a', '#7fb7a6'].forEach((c, i) => {
    ctx.fillStyle = c;
    ctx.fillRect(x + 10 + i * 4.5, y + 6, 3.5, 7);
  });
  if (lit) {
    const g = ctx.createRadialGradient(x + w / 2, y + 50, 4, x + w / 2, y + 50, 70);
    g.addColorStop(0, 'rgba(255, 226, 160, 0.4)');
    g.addColorStop(1, 'rgba(255, 226, 160, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);
  }
  plant(ctx, x + 14, y + h - 22);
  const cx = x + w / 2;
  const dy = y + 56;
  const dw = Math.max(34, Math.min(64, w - 40));
  if (working) {
    person(ctx, cx, dy + 2, 1, room, { sit: true, type: time / 90 + seed });
    desk(ctx, cx, dy, dw, true, time, seed);
    if (room.tool) bubble(ctx, cx, dy - 36, room.tool);
  } else if (asleep) {
    person(ctx, cx, dy + 6, 1, room, { sit: true, asleep: true, nod: 5 });
    desk(ctx, cx, dy, dw, false, time, seed);
    zz(ctx, cx + 8, dy - 22, time + seed);
  } else if (room.status === 'resting') {
    desk(ctx, cx - 12, dy, Math.min(dw, 50), false, time, seed);
    const sx = Math.min(x + w - 20, cx + 34);
    rr(ctx, sx - 13, dy + 2, 26, 14, 4, '#8a8f98'); // sofa
    person(ctx, sx, dy + 12, 0.95, room, { sit: true, bob: Math.sin(time / 900 + seed) * 0.6 });
  } else {
    desk(ctx, cx - 10, dy, Math.min(dw, 50), false, time, seed);
    person(ctx, Math.min(x + w - 16, cx + 32), dy + 22, 1, room, { cup: true, bob: Math.sin(time / 500 + seed) * 0.8 });
  }
  nameplate(ctx, x, y + h - 16, w, room);
  ctx.restore();
  ctx.lineWidth = 1.5;
  rr(ctx, x + 0.75, y + 0.75, w - 1.5, h - 1.5, 6, null, 'rgba(255,255,255,0.28)');
}

// Where everything in the open office stands. Shared by drawing and hit-testing.
function openPlan(L, time) {
  const { open, subs } = L;
  const n = subs.length;
  const perRow = Math.max(1, Math.min(Math.max(1, n), Math.floor((open.w - 16) / 62)));
  const deskRows = Math.ceil(n / perRow);
  const table = { x: open.x + open.w / 2, y: open.y + open.h - 44, w: Math.min(150, open.w * 0.45), h: 24 };
  const people = subs.map((s, i) => {
    const seed = seedOf(s.room.key);
    const row = Math.floor(i / perRow);
    const inRow = Math.min(perRow, n - row * perRow);
    const seat = { x: open.x + (open.w / (inRow + 1)) * ((i % perRow) + 1), y: open.y + 44 + row * 40 };
    if (s.room.status === 'working') return { ...s, seed, seat, x: seat.x, y: seat.y + 2, at: 'desk' };
    if (s.room.status === 'asleep') return { ...s, seed, seat, x: seat.x, y: seat.y + 6, at: 'desk' };
    // not working: sits at the meeting table, and now and then gets up and takes another chair
    const chairs = [];
    for (let c = 0; c < 4; c++) {
      const cx = table.x - table.w / 2 + (table.w / 4) * (c + 0.5);
      chairs.push({ x: cx, y: table.y - table.h / 2 + 1 }, { x: cx, y: table.y + table.h / 2 + 12 });
    }
    const period = 26000 + rnd(seed, 2) * 16000;
    const clock = time / period + rnd(seed, 1);
    const turn = Math.floor(clock);
    const spot = (n) => chairs[(i * 3 + n * 5 + (seed % 8)) % chairs.length];
    const to = spot(turn);
    const from = spot(turn - 1);
    const k = Math.min(1, (frac(clock) * period) / 2600); // the walk to the next chair takes a few seconds
    const e = k * k * (3 - 2 * k);
    return { ...s, seed, seat, x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e, at: 'floor', walking: k < 1 };
  });
  return { table, people };
}

function drawOpen(ctx, L, time, night) {
  const { open, more } = L;
  const { x, y, w, h } = open;
  const plan = openPlan(L, time);
  const lit = plan.people.some((p) => p.room.status === 'working');
  rr(ctx, x, y, w, h, 6, lit ? '#d6d2c4' : '#8f8c84');
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 6);
  ctx.clip();
  ctx.fillStyle = 'rgba(255,255,255,0.07)'; // carpet tiles
  for (let i = 0; i * 28 < w; i++) for (let j = 0; j * 28 < h; j++) if ((i + j) % 2) ctx.fillRect(x + i * 28, y + j * 28, 28, 28);
  ctx.fillStyle = lit ? '#f0ede4' : '#a29f96';
  ctx.fillRect(x, y, w, 20);
  for (let wx = x + 14; wx + 30 < x + w; wx += 58) windowAt(ctx, wx, y + 5, 30, night);
  const t = plan.table;
  for (let i = 0; i < 4; i++) {
    const cx = t.x - t.w / 2 + (t.w / 4) * (i + 0.5);
    rr(ctx, cx - 5, t.y - t.h / 2 - 8, 10, 7, 3, '#7b7f88');
    rr(ctx, cx - 5, t.y + t.h / 2 + 1, 10, 7, 3, '#7b7f88');
  }
  rr(ctx, t.x - t.w / 2, t.y - t.h / 2, t.w, t.h, 10, '#c79a66');
  rr(ctx, t.x - t.w / 2 + 4, t.y - t.h / 2 + 3, t.w - 8, t.h - 9, 8, '#d6ab78');
  plant(ctx, x + 14, y + h - 8);
  plant(ctx, x + w - 14, y + h - 8);
  const order = [...plan.people].sort((a, b) => a.y - b.y);
  for (const p of order) {
    const r = p.room;
    if (p.at === 'desk') {
      const working = r.status === 'working';
      person(ctx, p.x, p.y, 0.9, r, working ? { sit: true, type: time / 90 + p.seed } : { sit: true, asleep: true, nod: 5 });
      desk(ctx, p.seat.x, p.seat.y, 46, working, time, p.seed);
      if (!working) zz(ctx, p.x + 7, p.y - 22, time + p.seed);
    } else desk(ctx, p.seat.x, p.seat.y, 46, false, time, p.seed); // its empty desk stays where it is
  }
  for (const p of order) {
    if (p.at !== 'floor') continue;
    person(ctx, p.x, p.y, 0.9, p.room, p.walking ? { walk: time / 110 + p.seed } : { sit: true, cup: true, bob: Math.sin(time / 700 + p.seed) * 0.5 });
  }
  // names, with a dot in the shirt colour of the main agent that sent each one
  for (const p of order) {
    const r = p.room;
    const lx = p.at === 'desk' ? p.seat.x : p.x;
    const ly = p.at === 'desk' ? p.seat.y + 23 : p.y + (p.y > plan.table.y ? 8 : -30);
    ctx.font = `600 9px ${FONT}`;
    const text = fit(ctx, r.title, 58);
    const tw = ctx.measureText(text).width + 14;
    rr(ctx, lx - tw / 2, ly - 6, tw, 12, 4, 'rgba(20,22,28,0.62)');
    ctx.fillStyle = p.boss.shirt;
    ctx.beginPath();
    ctx.arc(lx - tw / 2 + 6, ly, 2.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#f5f5f7';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, lx - tw / 2 + 11, ly + 0.5);
    if (r.status === 'working' && r.tool) bubble(ctx, p.x, p.y - 32, r.tool);
  }
  if (more > 0) {
    ctx.font = `600 10px ${FONT}`;
    ctx.fillStyle = 'rgba(20,22,28,0.7)';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText('+' + more, x + w - 8, y + h - 10);
  }
  ctx.restore();
  ctx.lineWidth = 1.5;
  rr(ctx, x + 0.75, y + 0.75, w - 1.5, h - 1.5, 6, null, 'rgba(255,255,255,0.28)');
}

export function drawInterior(canvas, rooms, time, night) {
  const cw = canvas.clientWidth;
  if (cw < 40) return;
  const L = layoutOf(cw, rooms);
  const dpr = Math.min(4, window.devicePixelRatio || 1);
  if (canvas.width !== Math.round(cw * dpr) || canvas.height !== Math.round(L.height * dpr)) {
    canvas.width = Math.round(cw * dpr);
    canvas.height = Math.round(L.height * dpr);
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cw, L.height);
  for (const o of L.offices) drawOffice(ctx, o, time, night);
  drawOpen(ctx, L, time, night);
}

// The key of the agent under a point: a private office anywhere inside it, a subagent near its figure
export function roomAt(canvas, rooms, x, y) {
  const L = layoutOf(canvas.clientWidth, rooms);
  for (const o of L.offices) if (x >= o.x && x <= o.x + o.w && y >= o.y && y <= o.y + o.h) return o.room.key;
  let best = null;
  let bestD = 26;
  for (const p of openPlan(L, performance.now()).people) {
    const d = Math.hypot(x - p.x, y - (p.y - 10));
    if (d < bestD) {
      bestD = d;
      best = p.room.key;
    }
  }
  return best;
}
