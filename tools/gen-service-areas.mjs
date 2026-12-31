// サービスエリア・パーキングエリアの名前と位置を、国土地理院ベクトルタイルの注記（2943 = SA、2944 = PA）から集める（DEC-042）
// 使い方: node tools/gen-service-areas.mjs → data/regions/japan-sapa.json
// 中身: [[経度, 緯度, 名前, 路線名, [[入口の経度, 緯度, 出口の経度, 緯度], …]], …]。入口と出口は、同じ向きの本線から入って戻れる組だけ（上りで入って下りへ出る経路を作らないため）
import fs from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { decodeMvt, geomLines } from '../app/loader.js';
import { REGIONS } from '../app/regions.js';
import { politeGet } from './gsi-fetch.mjs';
import { decodeExpressway } from '../prep/expressway.js';

const Z = 11, N = 2 ** Z, URL_ = (x, y) => `https://cyberjapandata.gsi.go.jp/xyz/optimal_bvmap-v1/${Z}/${x}/${y}.pbf`;
const tx = (lon) => Math.floor(((lon + 180) / 360) * N), ty = (lat) => { const r = (lat * Math.PI) / 180; return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * N); };
const lonOf = (x) => (x / N) * 360 - 180, latOf = (y) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / N))) * 180) / Math.PI;
const tiles = new Set(), J = JSON.parse(gunzipSync(fs.readFileSync('data/regions/japan-expressway.json.gz')));
const { base, scale } = J.meta;
// 節の間が長い所もあるので、まわりのタイルも読む
for (const [, px, py] of J.nodes) { const x = tx(base[0] + px / scale), y = ty(base[1] + py / scale); for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) tiles.add(`${x + i},${y + j}`); }
for (const r of REGIONS) for (let x = tx(r.bbox[0]); x <= tx(r.bbox[2]); x++) for (let y = ty(r.bbox[3]); y <= ty(r.bbox[1]); y++) tiles.add(`${x},${y}`);
console.log('タイル', tiles.size);
const found = [], miss = [];
await Promise.all([...tiles].map(async (k) => {
  const [x, y] = k.split(',').map(Number), g = await politeGet(URL_(x, y));
  if (!g.body) { if (g.status !== 404) miss.push(k); return; }
  const A = decodeMvt(g.body).Anno;
  for (const f of A?.feats ?? []) {
    const o = {};
    for (let i = 0; i < f.tags.length; i += 2) o[A.keys[f.tags[i]]] = A.vals[f.tags[i + 1]];
    if (o.vt_code !== 2943 && o.vt_code !== 2944) continue;
    const [gx, gy] = geomLines(f.geom)[0][0];
    found.push([lonOf(x + gx / A.extent), latOf(y + gy / A.extent), String(o.vt_text).normalize('NFKC').replace(/ＳＡ/g, 'SA').replace(/ＰＡ/g, 'PA')]);
  }
}));
if (miss.length) console.log('読めなかったタイル', miss.length);
// 隣のタイルにも同じ注記が入るので、200 m 以内の同じ名前は 1 つに
const out = [];
for (const [lon, lat, name] of found.sort((a, b) => a[2].localeCompare(b[2], 'ja') || a[0] - b[0])) if (!out.some((o) => o[2] === name && Math.hypot((o[0] - lon) * 90000, (o[1] - lat) * 111000) < 200)) out.push([+lon.toFixed(5), +lat.toFixed(5), name]);

// ---- 入口と出口: 高速道路の線の行き止まり（構内の手前）のうち、同じ向きの本線でつながる組を選ぶ
const D = decodeExpressway(J), inn = new Map(), outL = new Map(), add = (m, k, v) => (m.get(k) ?? m.set(k, []).get(k)).push(v);
for (const l of D.links) { add(outL, l.from, l); add(inn, l.to, l); if (!l.oneway) { add(outL, l.to, { ...l, from: l.to, to: l.from }); add(inn, l.from, { ...l, from: l.to, to: l.from }); } }
const grid = new Map(), cellOf = (lon, lat) => `${Math.floor(lon * 50)},${Math.floor(lat * 50)}`;
for (const n of D.nodes.values()) if (n.hw) { const i = inn.get(n.id)?.length ?? 0, o = outL.get(n.id)?.length ?? 0; if ((i && !o) || (o && !i)) add(grid, cellOf(n.lon, n.lat), { n, role: i ? 'in' : 'out' }); }
/** 連絡路をたどって、本線の節に出るまで（最大 3 km） */
const toMain = (id, links, end) => {
  const q = [[id, 0]], seen = new Set([id]), res = new Set();
  while (q.length) { const [k, m] = q.shift(); for (const l of links.get(k) ?? []) { const v = l[end], M = m + l.lengthM; if (!l.ramp) { res.add(k); continue; } if (seen.has(v) || M > 3000) continue; seen.add(v); q.push([v, M]); } }
  return res;
};
/** 本線を先へ 5 km たどって着く節 */
const ahead = (ids) => { const seen = new Map([...ids].map((i) => [i, 0])), q = [...ids]; while (q.length) { const k = q.shift(); for (const l of outL.get(k) ?? []) { const m = seen.get(k) + l.lengthM; if (m > 5000 || (seen.get(l.to) ?? Infinity) <= m) continue; seen.set(l.to, m); q.push(l.to); } } return seen; };
const dist = (lon, lat, n) => Math.hypot((n.lon - lon) * 111320 * Math.cos((lat * Math.PI) / 180), (n.lat - lat) * 111320);
const stat = { both: 0, one: 0, none: [] };
const rows = out.map(([lon, lat, name]) => {
  const near = [];
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const t of grid.get(`${Math.floor(lon * 50) + i},${Math.floor(lat * 50) + j}`) ?? []) { const d = dist(lon, lat, t.n); if (d < 900) near.push({ ...t, d }); }
  const sides = [], used = new Set();
  const turnBack = name === '海ほたるPA'; // 構内で折り返せる
  for (const i of near.filter((t) => t.role === 'in').sort((a, b) => a.d - b.d)) {
    const reach = ahead(toMain(i.n.id, inn, 'from'));
    const o = near.filter((t) => t.role === 'out' && (turnBack || [...toMain(t.n.id, outL, 'to')].some((k) => reach.has(k)))).sort((a, b) => a.d + dist(i.n.lon, i.n.lat, a.n) - b.d - dist(i.n.lon, i.n.lat, b.n));
    for (const x of turnBack ? o : o.slice(0, 1)) { const key = `${i.n.id}>${x.n.id}`; if (!used.has(key)) { used.add(key); sides.push([i.n.lon, i.n.lat, x.n.lon, x.n.lat].map((v) => +v.toFixed(5))); } }
  }
  if (sides.length > 1) stat.both++; else if (sides.length) stat.one++; else stat.none.push(`${name}(入${near.filter((t) => t.role === 'in').length}出${near.filter((t) => t.role === 'out').length})`);
  // 路線名: 入口から本線に戻った所の、いちばん多い名前
  const names = new Map();
  for (const t of near) for (const k of toMain(t.n.id, t.role === 'in' ? inn : outL, t.role === 'in' ? 'from' : 'to')) for (const l of [...(inn.get(k) ?? []), ...(outL.get(k) ?? [])]) if (!l.ramp && l.name && l.name !== '高速道路') names.set(l.name, (names.get(l.name) ?? 0) + 1);
  return [lon, lat, name, [...names].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '', sides];
}).filter((r) => r[4].length);
// 上りと下りで離れた所にある同じ名前（駒門PA など）は 1 つにまとめ、進む向きで入口を選べるようにする
for (let i = 0; i < rows.length; i++) for (let j = rows.length - 1; j > i; j--) if (rows[i][2] === rows[j][2] && rows[i][3] === rows[j][3] && Math.hypot((rows[i][0] - rows[j][0]) * 90000, (rows[i][1] - rows[j][1]) * 111000) < 6000) {
  for (const s of rows[j][4]) if (!rows[i][4].some((t) => t.join() === s.join())) rows[i][4].push(s);
  rows.splice(j, 1);
}
fs.writeFileSync('data/regions/japan-sapa.json', JSON.stringify(rows));
console.log(`${out.length} か所のうち ${out.length - stat.none.length} か所を使う（まとめて ${rows.length}）。両側 ${stat.both}・片側 ${stat.one}・つながらない ${stat.none.length}: ${stat.none.join('、')}`);
