// 道路縁（道路の両側の線）から幅員を計算する（N-03・P1 の試作）
// 道路の中心線に沿って一定間隔で垂線を立て、左右の道路縁までの距離を足して幅員とする。
// 座標は平面直角座標などのメートル単位を前提にする（緯度経度のままでは使わない）。
//
// 出力は「安全側」で使えるよう、中央値だけでなく狭い側の値（20 パーセンタイル）と最小値も返す。

const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
const mul = (a, k) => [a[0] * k, a[1] * k];
const len = (a) => Math.hypot(a[0], a[1]);
const cross = (a, b) => a[0] * b[1] - a[1] * b[0];

/** 折れ線を一定間隔で点にする。各点に進行方向の単位ベクトルを付ける */
export function samplePolyline(line, stepM) {
  const out = [];
  let carry = 0;
  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i], b = line[i + 1];
    const d = sub(b, a), L = len(d);
    if (L === 0) continue;
    const dir = mul(d, 1 / L);
    for (let t = carry; t <= L; t += stepM) out.push({ p: add(a, mul(dir, t)), dir });
    carry = stepM - ((L - carry) % stepM || stepM);
    if (carry >= stepM) carry = 0;
  }
  return out;
}

/** 点 p から方向 v に伸ばした半直線と線分 ab の交点までの距離（交わらなければ null） */
function rayHit(p, v, a, b) {
  const s = sub(b, a);
  const den = cross(v, s);
  if (Math.abs(den) < 1e-12) return null;
  const ap = sub(a, p);
  const t = cross(ap, s) / den; // 半直線の上の距離
  const u = cross(ap, v) / den; // 線分の上の位置（0〜1）
  if (t <= 0 || u < 0 || u > 1) return null;
  return t;
}

function nearestHit(p, v, edges, maxM) {
  let best = null;
  for (const e of edges) {
    for (let i = 0; i < e.length - 1; i++) {
      const t = rayHit(p, v, e[i], e[i + 1]);
      if (t !== null && t <= maxM && (best === null || t < best)) best = t;
    }
  }
  return best;
}

const quantile = (sorted, q) => {
  if (!sorted.length) return null;
  const i = (sorted.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
};
const r2 = (v) => (v === null ? null : Math.round(v * 100) / 100);

/**
 * @param {number[][]} centerline 中心線の折れ線 [[x, y], ...]
 * @param {number[][][]} edges 道路縁の折れ線の配列（左右どちらでもよい）
 * @param {object} [opt]
 *   stepM: 垂線の間隔（既定 2 m）
 *   maxHalfM: 中心線から道路縁を探す最大距離（既定 12 m）
 *   skipEndM: 交差点付近は道路縁が途切れるため、両端からこの距離は測らない（既定 6 m）
 * @returns {{widthM:number|null, medianM:number|null, minM:number|null, coverage:number, samples:number, status:string}}
 *   widthM: 安全側に使う幅員（20 パーセンタイル）
 *   coverage: 左右とも道路縁が見つかった垂線の割合
 *   status: 'ok'（coverage 0.8 以上）/ 'partial'（0.5 以上）/ 'insufficient'
 */
export function widthFromEdges(centerline, edges, opt = {}) {
  const stepM = opt.stepM ?? 2, maxHalfM = opt.maxHalfM ?? 12, skipEndM = opt.skipEndM ?? 6;
  const total = centerline.slice(1).reduce((s, b, i) => s + len(sub(b, centerline[i])), 0);
  const all = samplePolyline(centerline, stepM);
  // 端からの距離で間引く
  let acc = 0;
  const pts = all.filter((s, i) => {
    if (i > 0) acc += len(sub(s.p, all[i - 1].p));
    return acc >= skipEndM && acc <= total - skipEndM;
  });
  const widths = [];
  for (const { p, dir } of pts) {
    const left = [-dir[1], dir[0]], right = [dir[1], -dir[0]];
    const l = nearestHit(p, left, edges, maxHalfM), r = nearestHit(p, right, edges, maxHalfM);
    if (l !== null && r !== null) widths.push(l + r);
  }
  widths.sort((a, b) => a - b);
  const coverage = pts.length ? widths.length / pts.length : 0;
  const status = coverage >= 0.8 ? 'ok' : coverage >= 0.5 ? 'partial' : 'insufficient';
  return {
    widthM: status === 'insufficient' ? null : r2(quantile(widths, 0.2)),
    medianM: r2(quantile(widths, 0.5)),
    minM: r2(widths[0] ?? null),
    coverage: Math.round(coverage * 100) / 100,
    samples: pts.length,
    status,
  };
}
