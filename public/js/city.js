// 城市配置：市政府在中央 (0,0)，專案依建立時間一圈一圈往外蓋。
// 每塊地 2x2 格，地與地之間隔一格道路。

export const PITCH = 3; // 一塊地加一條路的寬度
export const HW = 32; // 等角投影：半格寬
export const HH = 16; // 等角投影：半格高

export function iso(wx, wy) {
  return { x: (wx - wy) * HW, y: (wx + wy) * HH };
}

export function unIso(sx, sy) {
  const a = sx / HW;
  const b = sy / HH;
  return { x: (a + b) / 2, y: (b - a) / 2 };
}

// 由內而外的格位清單（不含中央）
export function spiral(n) {
  const out = [];
  for (let r = 1; out.length < n; r++) {
    const ring = [];
    for (let i = -r; i <= r; i++) {
      for (let j = -r; j <= r; j++) {
        if (Math.max(Math.abs(i), Math.abs(j)) === r && !isPlaza(i, j)) ring.push([i, j]);
      }
    }
    // 從南邊正前方開始，順時針排
    ring.sort((a, b) => angle(a) - angle(b));
    out.push(...ring);
  }
  return out.slice(0, n);
}

// 市政府正前方保留一條軸線不蓋房子，高樓才不會擋住它：
// 緊鄰的三塊地鋪成廣場，再往外是草地。
const PLAZA = [[1, 0], [0, 1], [1, 1]];
function isPlaza(i, j) {
  return i >= 0 && j >= 0 && i + j >= 1 && Math.abs(i - j) <= 1;
}

function angle([i, j]) {
  const a = Math.atan2(i - j, i + j); // 以畫面座標計算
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
  // 每個專案的地塊編號由伺服器固定下來，拆掉一棟不會讓其他建築搬家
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
  // 地面範圍以市政府為中心對稱，旋轉後才會落在同樣的格子上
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
    door: { x: ox + 1, y: oy + 2.5 }, // 門口在南側道路上
    sortKey: ox + oy + 2,
  };
}

// 以市政府中心 (1,1) 為軸，把座標轉 k 個 90 度
export function rotate(x, y, k) {
  for (let n = ((k % 4) + 4) % 4; n > 0; n--) [x, y] = [2 - y, x];
  return { x, y };
}

// 一塊地在旋轉後的畫面座標裡的位置
export function viewLot(lot, k) {
  if (!k) return lot;
  const a = rotate(lot.x0, lot.y0, k);
  const b = rotate(lot.x1, lot.y1, k);
  const x0 = Math.min(a.x, b.x);
  const y0 = Math.min(a.y, b.y);
  return { ...lot, x0, y0, x1: x0 + 2, y1: y0 + 2, sortKey: x0 + y0 + 2 };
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

// 沿著道路走的路線。起點與終點都必須在道路上。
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
