// 混雑の遅れの表（data/regions/shutoken-traffic.json.gz）を作る（DEC-033）。
// 使い方:
//   1) 国土交通省「令和 3 年度 全国道路・街路交通情勢調査 一般交通量調査」の箇所別基本表（CSV、都県ごと kasyo08・11〜14・19・22）を <dir> に置く
//      https://www.mlit.go.jp/road/census/r3/
//   2) 市区町村の境界（国土数値情報 行政区域を加工した GeoJSON）を <dir>/muni.json に置く
//   3) node --max-old-space-size=8000 tools/gen-traffic.mjs <dir>
import fs from 'node:fs';
import zlib from 'node:zlib';
import { decodeExpressway } from '../prep/expressway.js';
import { sanitizeNetwork } from '../prep/sanity.js';
import { trafficKeys, trafficCell, expresswayKey } from '../prep/traffic.js';
import { readChunk } from './chunk-io.mjs';
import { PARAMS } from '../engine/index.js';
import { ID, DIR, F } from './region.mjs';

const dir = process.argv[2], R = new URL('../data/regions/', import.meta.url);
const gz = (p) => JSON.parse(zlib.gunzipSync(fs.readFileSync(p)));
const MAX_PACE = 720; // 1 km あたり 12 分（時速 5 km）より遅くはしない

// ---- 調査の速さ: 市区町村 → 見出し → [延長, 延長/昼間の速さ, 延長/朝夕の速さ]
const survey = new Map();
const add = (code, key, L, d, q) => { const muni = String(code).padStart(5, '0'); const t = survey.get(muni) ?? survey.set(muni, new Map()).get(muni), a = t.get(key) ?? t.set(key, [0, 0, 0]).get(key); a[0] += L; a[1] += L * d; a[2] += L * q; };
/** 読む調査の都道府県（県境の道のため、となりの県も） */
const PREFS = { shutoken: '07 08 09 10 11 12 13 14 15 19 20 22', sapporo: '01', sendai: '03 04 05 06 07', nagoya: '18 20 21 22 23 24 25 29 30', kansai: '18 21 23 24 25 26 27 28 29 30 31 33 36', fukuoka: '35 40 41 42 43 44',
  japan: Array.from({ length: 47 }, (_, i) => String(i + 1).padStart(2, '0')).join(' ') }[ID].split(' ');
for (const p of PREFS) {
  const rows = new TextDecoder('shift_jis').decode(fs.readFileSync(`${dir}/kasyo${p}.csv`)).split(/\r?\n/).slice(1);
  for (const row of rows) {
    const c = row.split(','), L = Number(c[23]);
    const pace = (i, j) => { const v = [c[i], c[j]].map(Number).filter((x) => x > 0); return v.length ? v.reduce((s, x) => s + 3600 / x, 0) / v.length : null; };
    const d = pace(89, 96), q = pace(75, 82);
    if (!(L > 0) || !d || !q) continue;
    const auto = c[3] === '1' || c[3] === '2' || c[19] === '1';
    if (auto && /名阪国道/.test(c[5])) { add(c[18], 'n25', L, d, q); continue; } // 道路網では国道 25 号の一般道
    if (auto) { const k = expresswayKey(c[5]); if (k) add(c[18], k, L, d, q); else if (L > 3 && ID !== 'japan') console.log('対応のない自動車専用道路', c[5], L); continue; }
    if (c[3] === '3') { add(c[18], `n${Number(c[4])}`, L, d, q); add(c[18], '*n', L, d, q); }
    else { if (c[3] === '4' || c[3] === '6') add(c[18], `p${Number(c[4])}`, L, d, q); add(c[18], '*p', L, d, q); }
  }
}

// ---- 市区町村
const polys = JSON.parse(fs.readFileSync(`${dir}/muni.json`)).features.filter((f) => f.geometry && survey.has(f.properties.N03_007)).flatMap((f) => (f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates).map((rings) => ({ code: f.properties.N03_007, ring: rings[0], b: rings[0].reduce((b, [x, y]) => [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)], [1e9, 1e9, -1e9, -1e9]) })));
const G = 0.02, grid = new Map();
for (const p of polys) for (let i = Math.floor(p.b[0] / G); i <= Math.floor(p.b[2] / G); i++) for (let j = Math.floor(p.b[1] / G); j <= Math.floor(p.b[3] / G); j++) { const k = `${i},${j}`; if (!grid.has(k)) grid.set(k, []); grid.get(k).push(p); }
const inside = (ring, x, y) => { let s = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [xi, yi] = ring[i], [xj, yj] = ring[j]; if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) s = !s; } return s; };
const near = (p, x, y) => p.ring.reduce((d, [a, b]) => Math.min(d, Math.hypot((a - x) * 111320 * Math.cos((y * Math.PI) / 180), (b - y) * 111320)), Infinity);
const muniAt = (x, y) => {
  const c = grid.get(`${Math.floor(x / G)},${Math.floor(y / G)}`) || [];
  const hit = c.find((p) => inside(p.ring, x, y));
  if (hit) return hit.code; // 海の上の橋・湾岸の道は、2 km 以内のいちばん近い市区町村
  let best = null, bd = 2000;
  for (const p of c) { const d = near(p, x, y); if (d < bd) { bd = d; best = p.code; } }
  return best;
};

// ---- 道路網の見積もり（空いているとき）を同じ見出しでまとめる
const index = ID === 'japan' ? { origin: gz(F('expressway.json.gz')).meta.origin, z: 14, chunks: [] } : JSON.parse(fs.readFileSync(`${DIR}/index.json`));
const mLon = 111320 * Math.cos((index.origin[1] * Math.PI) / 180);
const model = new Map(); // `${muni}|${key}` → [延長 m, 秒]
const use = new Map(); // `${cell}|${key}` → Map(muni → 延長)
const seen = new Set();
function take(nodes, links) {
  sanitizeNetwork(nodes, links);
  for (const l of links.values()) {
    if (seen.has(l.id)) continue;
    const keys = trafficKeys(l);
    if (!keys.length || l.roadClass === 'residential' || l.roadClass === 'municipal') continue; // 調査にある種別の道だけで比べる
    const a = nodes.get(l.from), b = nodes.get(l.to);
    if (!a || !b) continue;
    seen.add(l.id);
    const muni = muniAt(index.origin[0] + (a.x + b.x) / 2 / mLon, index.origin[1] + (a.y + b.y) / 2 / 111320);
    if (!muni) continue;
    const sig = [a, b].reduce((s, n) => s + (n.signal ? n.signalShare ?? 1 : 0), 0) / 2;
    const t = l.lengthM / (l.speedKmh / 3.6) + (keys[0][0] === 'e' ? 0 : sig * PARAMS.time.signalDelayS) + (l.delayS ?? 0);
    const cell = trafficCell(a, b, index.origin, index.z);
    for (const k of keys) {
      const m = model.get(`${muni}|${k}`) ?? model.set(`${muni}|${k}`, [0, 0]).get(`${muni}|${k}`); m[0] += l.lengthM; m[1] += t;
      const u = use.get(`${cell}|${k}`) ?? use.set(`${cell}|${k}`, new Map()).get(`${cell}|${k}`); u.set(muni, (u.get(muni) || 0) + l.lengthM);
    }
  }
}
for (const key of index.chunks) { const c = readChunk(`${DIR}/c/${key}.json.gz`); take(new Map(c.nodes.map((n) => [n.id, n])), new Map(c.links.filter((l) => l.roadClass !== 'expressway').map((l) => [l.id, l]))); }
{ const hw = decodeExpressway(gz(F('expressway.json.gz'))); take(hw.nodes instanceof Map ? new Map(hw.nodes) : new Map(Object.values(hw.nodes).map((n) => [n.id, n])), new Map(hw.links.map((l) => [l.id, l]))); }

// ---- 差を遅れにする
const groups = [], gid = new Map(), cells = {}, stat = { found: 0, missing: 0 };
const extra = (muni, k) => {
  const id = `${muni}|${k}`;
  if (gid.has(id)) return gid.get(id);
  const s = survey.get(muni)?.get(k), m = model.get(id);
  let g = null;
  if (s && m && s[0] >= 0.3) { const free = m[1] / (m[0] / 1000), [day, peak] = [s[1] / s[0], s[2] / s[0]].map((p) => Math.max(0, Math.round(Math.min(MAX_PACE, p) - free))); g = groups.push([day, Math.max(day, peak)]) - 1; }
  gid.set(id, g);
  return g;
};
for (const [ck, u] of use) {
  const [cell, k] = ck.split('|');
  let g = null;
  for (const [muni] of [...u].sort((a, b) => b[1] - a[1])) if ((g = extra(muni, k)) !== null) break;
  if (g === null) { stat.missing++; continue; }
  stat.found++;
  (cells[cell] ??= {})[k] = g;
}
const out = { meta: { source: '国土交通省「令和3年度 全国道路・街路交通情勢調査 一般交通量調査」箇所別基本表（https://www.mlit.go.jp/road/census/r3/）を加工して作成', boundary: '国土数値情報（行政区域）を加工', unit: '1 km あたりの遅れ（秒）[昼間, 朝夕]' }, z: index.z, groups, cells };
const buf = zlib.gzipSync(JSON.stringify(out), { level: 9 });
fs.writeFileSync(F('traffic.json.gz'), buf);
console.log(`表 ${groups.length} 組・区画 ${Object.keys(cells).length}・${(buf.length / 1024).toFixed(0)} KB`, stat);
if (ID === 'shutoken') for (const [m, k] of [['12204', 'n357'], ['12203', 'n357'], ['12101', 'n357'], ['13112', '*p'], ['14112', 'n16'], ['14204', 'n134'], ['14205', 'n134'], ['13112', 'e27']]) console.log(m, k, '遅れ 秒/km', groups[gid.get(`${m}|${k}`)], '空き km/h', (() => { const x = model.get(`${m}|${k}`); return x && ((x[0] / x[1]) * 3.6).toFixed(0); })(), '調査 km/h', survey.get(m)?.get(k)?.slice(1).map((v) => ((3600 * survey.get(m).get(k)[0]) / v).toFixed(0)));
