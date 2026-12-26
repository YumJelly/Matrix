// City layout: City Hall sits in the centre (0,0), and projects are built outward ring by ring in order of creation.
// Each lot is 2x2 tiles, with one tile of road between lots.

export const PITCH = 3; // width of one lot plus one road
export const HW = 32; // isometric projection: half tile width
export const HH = 16; // isometric projection: half tile height

export function iso(wx, wy) {
  return { x: (wx - wy) * HW, y: (wx + wy) * HH };
}

export function unIso(sx, sy) {
  const a = sx / HW;
  const b = sy / HH;
  return { x: (a + b) / 2, y: (b - a) / 2 };
}

// List of slots from the inside out (excluding the centre)
export function spiral(n) {
  const out = [];
  for (let r = 1; out.length < n; r++) {
    const ring = [];
    for (let i = -r; i <= r; i++) {
      for (let j = -r; j <= r; j++) {
        if (Math.max(Math.abs(i), Math.abs(j)) === r && !isPlaza(i, j)) ring.push([i, j]);
      }
    }
    // Start directly in front on the south side and go clockwise
    ring.sort((a, b) => angle(a) - angle(b));
    out.push(...ring);
  }
  return out.slice(0, n);
}

// An axis directly in front of City Hall is kept free of buildings so that towers do not hide it:
// the three adjacent lots are paved as a plaza, with lawn beyond them.
const PLAZA = [[1, 0], [0, 1], [1, 1]];
function isPlaza(i, j) {
  return i >= 0 && j >= 0 && i + j >= 1 && Math.abs(i - j) <= 1;
}

function angle([i, j]) {
  const a = Math.atan2(i - j, i + j); // computed in screen coordinates
  return a < -Math.PI / 2 ? a + Math.PI * 2 : a;
}

export function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function rand01(seed) {
  let t = (seed + 0x6d2b79f5) | 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export function buildLayout(projects) {
  // Each project's lot number is fixed by the server, so demolishing one does not make the other buildings move
  const slotOf = (p, k) => (Number.isInteger(p.slot) ? p.slot : k);
  const cells = spiral(projects.reduce((m, p, k) => Math.max(m, slotOf(p, k) + 1), 0));
  const lots = new Map();
  let ring = 1;
  const palace = makeLot('__palace__', 0, 0);
  projects.forEach((p, k) => {
    const [i, j] = cells[slotOf(p, k)];
    ring = Math.max(ring, Math.abs(i), Math.abs(j));
    lots.set(p.id, makeLot(p.id, i, j));
  });
  const extent = (ring + 1) * PITCH;
  const plaza = PLAZA.map(([i, j]) => makeLot('__plaza__', i, j));
  // The ground area is symmetric around City Hall, so it lands on the same tiles after rotation
  return { palace, plaza, lots, ring, min: -extent - 1, max: extent + PITCH - 1 };
}

function makeLot(id, i, j) {
  const ox = i * PITCH;
  const oy = j * PITCH;
  return {
    id,
    i,
    j,
    x0: ox,
    y0: oy,
    x1: ox + 2,
    y1: oy + 2,
    door: { x: ox + 1, y: oy + 2.5 }, // the door is on the road on the south side
    sortKey: ox + oy + 2,
  };
}

// Rotate coordinates by k quarter turns around the centre of City Hall (1,1)
export function rotate(x, y, k) {
  for (let n = ((k % 4) + 4) % 4; n > 0; n--) [x, y] = [2 - y, x];
  return { x, y };
}

// Position of a lot in rotated screen coordinates
export function viewLot(lot, k) {
  if (!k) return lot;
  const a = rotate(lot.x0, lot.y0, k);
  const b = rotate(lot.x1, lot.y1, k);
  const x0 = Math.min(a.x, b.x);
  const y0 = Math.min(a.y, b.y);
  return { ...lot, x0, y0, x1: x0 + 2, y1: y0 + 2, sortKey: x0 + y0 + 2 };
}

// How much work a project has seen: megabytes of history plus half a point per session.
export function workScore(p) {
  return p.bytes / 1048576 + p.sessionCount * 0.5;
}

// The money a project has earned, shown in its panel. More work, more money, better building.
export function wealthOf(p) {
  return Math.round(workScore(p) * 100) * 10;
}

// 0 = lived in, 1 = worn (untouched for two weeks), 2 = derelict (untouched for two months)
export function decayOf(p, now = Date.now()) {
  const days = (now - p.lastActive) / 864e5;
  return days > 60 ? 2 : days > 14 ? 1 : 0;
}

// What a project's lot looks like, from how much work it has seen
export function lookOf(p) {
  const s = workScore(p);
  return s < 0.6 ? 'shack' : s < 2 ? 'cottage' : s < 8 ? 'village' : s < 20 ? 'town' : s < 60 ? 'midrise' : s < 150 ? 'tower' : 'skyscraper';
}

export function isRoadTile(tx, ty) {
  return mod(tx, PITCH) === 2 || mod(ty, PITCH) === 2;
}

function mod(a, n) {
  return ((a % n) + n) % n;
}

function onRoadLine(v) {
  return Math.abs(mod(v, PITCH) - 2.5) < 0.02;
}

function nearestRoad(v) {
  return Math.round((v - 2.5) / PITCH) * PITCH + 2.5;
}

// A route that follows the roads. Both the start and the end must be on a road.
export function route(from, to) {
  const onRow = onRoadLine(from.y);
  const onCol = onRoadLine(from.x);
  if (onRow && Math.abs(from.y - to.y) < 0.02) return [to];
  if (onRow) {
    const cx = nearestRoad((from.x + to.x) / 2);
    return [{ x: cx, y: from.y }, { x: cx, y: to.y }, to];
  }
  if (onCol) return [{ x: from.x, y: to.y }, to];
  return [to];
}
