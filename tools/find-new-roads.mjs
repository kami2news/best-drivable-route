// 国土地理院の道路中心線（2015 年 11 月版）にない、新しい一般道を探す（DEC-034）。
// OpenStreetMap の幹線（trunk〜tertiary とその連絡路）を 20 m ごとに見て、20〜40 m 以内に道路中心線がない区切りを拾う。
// 使い方: node --max-old-space-size=9000 tools/find-new-roads.mjs <1 都 6 県の境界の Overpass JSON（tools/metro-area.mjs と同じもの）>
//   → data/regions/shutoken-newroads.json（[OSM のまとめの中の番号, [[始まりの点, 終わりの点], …]]）。tools/gen-expressway.mjs が読んで差し替えデータに足す
import fs from 'node:fs';
import zlib from 'node:zlib';
import { readChunk } from './chunk-io.mjs';

const MIN_M = 100, STEP = 20, CELL = 20;
const osm = JSON.parse(zlib.gunzipSync(fs.readFileSync('data/regions/shutoken-osmroads.json.gz'))), index = JSON.parse(fs.readFileSync('data/regions/shutoken/index.json'));
const [L0, A0] = osm.meta.base, K = osm.meta.scale, [ox, oy] = index.origin, mx = 111320 * Math.cos((oy * Math.PI) / 180), my = 111320;
const tile = (x, y) => { const lon = ox + x / mx, lat = oy + y / my, n = 2 ** index.z, r = (lat * Math.PI) / 180; return `${Math.floor(((lon + 180) / 360) * n)}-${Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n)}`; };

// ---- 1 都 6 県の中か（区画は県境の外にもはみ出していて、そこには道路中心線がない）
const segs = JSON.parse(fs.readFileSync(process.argv[2])).elements.flatMap((r) => r.members.filter((m) => m.type === 'way' && m.role === 'outer' && m.geometry).map((m) => m.geometry.map((p) => [p.lon, p.lat])));
// 隣り合う都県の境は 2 回出てくるので、1 回だけの線（関東の外周と海岸）で内外を決める
const count = new Map();
for (const s of segs) { const k = [s[0], s.at(-1)].map(String).sort().join('|') + s.length; const e = count.get(k) ?? [0, s]; e[0]++; count.set(k, e); }
const rows = new Map(); // 緯度 0.01 度ごとの線分
for (const [n, s] of count.values()) if (n === 1) for (let i = 1; i < s.length; i++) { const [a, b] = [s[i - 1], s[i]]; for (let r = Math.floor(Math.min(a[1], b[1]) * 100); r <= Math.floor(Math.max(a[1], b[1]) * 100); r++) (rows.get(r) ?? rows.set(r, []).get(r)).push([a, b]); }
const inside = (lon, lat) => { let c = false; for (const [[x1, y1], [x2, y2]] of rows.get(Math.floor(lat * 100)) || []) if (y1 > lat !== y2 > lat && lon < ((x2 - x1) * (lat - y1)) / (y2 - y1) + x1) c = !c; return c; };

// ---- 見る点
const ways = [], byTile = new Map();
osm.ways.forEach((w, i) => {
  if (!/^(trunk|primary|secondary|tertiary)(_link)?$/.test(w[0]) || w[7]) return;
  const p = [];
  let x = 0, y = 0;
  for (let k = 0; k < w[9].length; k += 2) { x += w[9][k]; y += w[9][k + 1]; p.push([(L0 + x / K - ox) * mx, (A0 + y / K - oy) * my]); }
  const mid = p[p.length >> 1];
  if (!inside(ox + mid[0] / mx, oy + mid[1] / my)) return;
  const pts = []; // [x, y, 何番目の区切りか]
  for (let k = 1; k < p.length; k++) { const n = Math.max(1, Math.round(Math.hypot(p[k][0] - p[k - 1][0], p[k][1] - p[k - 1][1]) / STEP)); for (let j = 0; j < n; j++) { const t = (j + 0.5) / n; pts.push([p[k - 1][0] + (p[k][0] - p[k - 1][0]) * t, p[k - 1][1] + (p[k][1] - p[k - 1][1]) * t, k]); } }
  const nSeg = pts.length;
  for (const q of p) pts.push([q[0], q[1], -1]); // 点そのものも見る（端が既存の道に届いているか）
  const o = { i, p, pts, nSeg, miss: new Uint8Array(pts.length) };
  ways.push(o);
  pts.forEach((q, j) => { const t = tile(q[0], q[1]); (byTile.get(t) ?? byTile.set(t, []).get(t)).push([o, j]); });
});
const have = new Set(index.chunks);
for (const [t, list] of byTile) {
  if (!have.has(t)) continue; // 区画がない所は判断しない
  const c = readChunk(`data/regions/shutoken/c/${t}.json.gz`), nd = new Map(c.nodes.map((n) => [n.id, n])), cells = new Set();
  for (const l of c.links) {
    const a = nd.get(l.from), b = nd.get(l.to), p = [[a.x, a.y], ...l.shape, [b.x, b.y]];
    for (let k = 1; k < p.length; k++) { const m = Math.max(1, Math.ceil(Math.hypot(p[k][0] - p[k - 1][0], p[k][1] - p[k - 1][1]) / 10)); for (let j = 0; j <= m; j++) cells.add(`${Math.floor((p[k - 1][0] + ((p[k][0] - p[k - 1][0]) * j) / m) / CELL)},${Math.floor((p[k - 1][1] + ((p[k][1] - p[k - 1][1]) * j) / m) / CELL)}`); }
  }
  for (const [o, j] of list) {
    const u = Math.floor(o.pts[j][0] / CELL), v = Math.floor(o.pts[j][1] / CELL);
    let hit = false;
    for (let a = -1; a <= 1 && !hit; a++) for (let b = -1; b <= 1 && !hit; b++) hit = cells.has(`${u + a},${v + b}`);
    o.miss[j] = hit ? 0 : 1;
  }
}

// ---- 抜けている区切りの続き
const len = (o, k) => Math.hypot(o.p[k][0] - o.p[k - 1][0], o.p[k][1] - o.p[k - 1][1]);
const cand = [];
for (const o of ways) {
  const n = new Array(o.p.length).fill(0), m = new Array(o.p.length).fill(0);
  o.pts.slice(0, o.nSeg).forEach((q, j) => { n[q[2]]++; m[q[2]] += o.miss[j]; });
  const bad = n.map((v, k) => k > 0 && m[k] / v > 0.5);
  // 抜けた区切りにはさまれた 60 m までの「ある」は、交差する道を拾っただけとみる
  for (let k = 1; k < bad.length; k++) if (!bad[k] && bad[k - 1]) { let e = k, L = 0; while (e < bad.length && !bad[e]) L += len(o, e++); if (e < bad.length && L <= 60) for (let q = k; q < e; q++) bad[q] = true; k = e; }
  for (let k = 1; k < bad.length; k++) if (bad[k]) { let e = k, L = 0; while (e < bad.length && bad[e]) L += len(o, e++); cand.push({ o, a: k - 1, b: e - 1, L }); k = e; }
}
const key = (q) => `${Math.round(q[0])},${Math.round(q[1])}`;
const taken = new Set(cand.filter((r) => r.L >= MIN_M)), ends = new Set([...taken].flatMap((r) => [key(r.o.p[r.a]), key(r.o.p[r.b])]));
for (let n = 1; n;) { n = 0; for (const r of cand) if (!taken.has(r) && (ends.has(key(r.o.p[r.a])) || ends.has(key(r.o.p[r.b])))) { taken.add(r); ends.add(key(r.o.p[r.a])); ends.add(key(r.o.p[r.b])); n++; } }
// 端が既存の道に届くまで延ばす。道の端まで来たら、続きの道にも延ばす
const bad = new Map(); // 道 → 抜けとみる区切り
const mark = (o, k) => { const s = bad.get(o) ?? bad.set(o, new Set()).get(o); if (s.has(k)) return false; s.add(k); return true; };
const away = (o, k) => o.miss[o.nSeg + k] === 1;
const at = new Map();
for (const o of ways) o.p.forEach((q, k) => { const e = key(q); (at.get(e) ?? at.set(e, []).get(e)).push([o, k]); });
for (const r of taken) for (let k = r.a + 1; k <= r.b; k++) mark(r.o, k);
// 先のない・入口のない一方通行（tools/fix-joins.mjs の一覧、DEC-037）: 番号の同じ OpenStreetMap の道を、そこから道の端まで（1.2 km まで）足す
const ENDS = 'data/regions/shutoken-ends.json';
let joined = 0;
if (fs.existsSync(ENDS)) for (const [kind, ref, lat, lon] of JSON.parse(fs.readFileSync(ENDS))) {
  const num = `${ref}`.match(/(\d+)号/g)?.map((x) => parseInt(x)), x = (lon - ox) * mx, y = (lat - oy) * my;
  if (!num) continue;
  let best = null;
  for (const o of ways) {
    const w = osm.ways[o.i];
    if (!w[5] || !`${w[1] ?? ''}`.split(';').some((r) => num.includes(+r))) continue;
    o.p.forEach((q, k) => { const d = Math.hypot(q[0] - x, q[1] - y); if (d < 25 && (kind === 'out' ? (w[5] > 0 ? k < o.p.length - 1 : k > 0) : w[5] > 0 ? k > 0 : k < o.p.length - 1) && (!best || d < best[0])) best = [d, o, k, (kind === 'out') === w[5] > 0 ? 1 : -1]; });
  }
  if (!best) continue;
  joined++;
  let [, o, k, dir] = best, L = 0;
  while (L < 1200 && k + dir >= 0 && k + dir < o.p.length) { const seg = dir > 0 ? k + 1 : k; mark(o, seg); L += len(o, seg); k += dir; }
}
console.log(`先のない一方通行を OpenStreetMap で補う所 ${joined}`);
const queue = [...taken].flatMap((r) => [[r.o, r.a, -1], [r.o, r.b, 1]]);
while (queue.length) {
  let [o, k, dir] = queue.pop(), L = 0;
  while (away(o, k) && L < 600) {
    const nx = k + dir;
    if (nx < 0 || nx >= o.p.length) { // 道の端: 同じ点から始まる・終わる道へ
      for (const [q, j] of at.get(key(o.p[k])) || []) if (q !== o) { if (j > 0 && mark(q, j)) queue.push([q, j - 1, -1]); if (j < q.p.length - 1 && mark(q, j + 1)) queue.push([q, j + 1, 1]); }
      break;
    }
    const s = Math.max(k, nx);
    L += len(o, s);
    mark(o, s);
    k = nx;
  }
}
taken.clear();
for (const [o, s] of bad) { const ks = [...s].sort((a, b) => a - b); for (let i = 0; i < ks.length;) { let j = i, L = 0; while (j < ks.length && ks[j] === ks[i] + (j - i)) L += len(o, ks[j++]); taken.add({ o, a: ks[i] - 1, b: ks[j - 1], L }); i = j; } }
const out = new Map();
let km = 0;
for (const r of taken) { (out.get(r.o.i) ?? out.set(r.o.i, []).get(r.o.i)).push([r.a, r.b]); km += r.L / 1000; }
fs.writeFileSync('data/regions/shutoken-newroads.json', JSON.stringify({ source: osm.meta.source, date: osm.meta.date, count: osm.ways.length, ways: [...out] }));
console.log(`新しい道 ${taken.size} 本・${km.toFixed(0)} km`);
