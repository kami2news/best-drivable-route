// 今はない道の表（続き、DEC-047・052）: OpenStreetMap にない所を、国土地理院の今の地図（最適化ベクトルタイル）でも確かめて data/regions/<id>-gone.json に書く
// 使い方: node tools/gen-gone-roads.mjs <都市圏の id>（先に tools/gen-gone-roads.py）。要 npm i --no-save @mapbox/vector-tile pbf
// 交わりが消えていても、次の道は残す（DEC-052）。高速と一般道が合流する所で、今も走れる道を外さないため
//   ・区間の 8 割以上が今の地図の道と重なり（8 m 以内・向きの差 25 度以内）、重ならない所が続けて 20 m を超えない
//   ・半分より長く高速と並んで走り（向きの差 30 度以内）、半分以上が今の道の近く（15 m 以内・向きの差 25 度以内）にある
//   ・番号に ~ が付く区間（高速の出入口がつながっている道。表は高速の差し替えより先に当てるので、書いても効かない）
//   ・国道と県道（CHECKED に挙げた、今の地図と写真で途切れているのを目で見たものだけ外す）
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fetchMapChunk, toLonLat } from '../app/loader.js';
import { REGIONS } from '../app/regions.js';
const req = createRequire(process.env.MODULES ? `${process.env.MODULES}/x.js` : import.meta.url), { VectorTile } = await import(req.resolve('@mapbox/vector-tile')), P = await import(req.resolve('pbf')), Pbf = P.PbfReader ?? P.default;
const id = process.argv[2], L = JSON.parse(fs.readFileSync(`/tmp/gone-osm-${id}.json`)), n = 2 ** 16, KY = 110950, DEG = 180 / Math.PI;
const CHECKED = new Set([
  '48822-12558-i-130#47pt3v5', // 県道 240 m（高槻市。新名神 高槻JCT・IC で途切れた）
  '50124-12744-i-982#195dsqc', '50124-12744-i-983#2fxgei7', // 県道（海老名市。圏央道の料金所で途切れた）
]);
const T = (lon, lat, m = n) => { const r = lat / DEG; return [Math.floor((lon + 180) / 360 * m), Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * m)]; };
const diff = (a, b) => { const e = Math.abs(a - b) % 180; return Math.min(e, 180 - e); };

/** 今の地図の道の線 [経度, 緯度, 経度, 緯度]。タイルがなければ []、取れなければ undefined */
const cache = new Map(), get = (k) => cache.get(k) ?? cache.set(k, (async () => { for (let i = 0; i < 4; i++) { try {
  const r = await fetch(`https://cyberjapandata.gsi.go.jp/xyz/optimal_bvmap-v1/16/${k}.pbf`); if (r.status === 404) return [];
  if (r.ok) { const R = new VectorTile(new Pbf(new Uint8Array(await r.arrayBuffer()))).layers.RdCL, t = k.split('/').map(Number), out = []; for (let j = 0; R && j < R.length; j++) { const g = R.feature(j).toGeoJSON(t[0], t[1], 16).geometry; for (const l of g.type === 'LineString' ? [g.coordinates] : g.coordinates) for (let q = 1; q < l.length; q++) out.push([...l[q - 1], ...l[q]]); } return out; }
} catch { /* もう一度 */ } await new Promise((s) => setTimeout(s, 1000)); } return undefined; })()).get(k);
/** 点から m メートル以内の、今の道の向き（度）の一覧。取れないタイルがあれば null */
async function near(x, y, m) {
  const KX = 111320 * Math.cos(y / DEG), keys = new Set([[0, 0], [-1, -1], [1, 1], [-1, 1], [1, -1]].map(([a, b]) => T(x + a * 2.4e-4, y + b * 2e-4).join('/'))), out = [];
  for (const k of keys) { const R = await get(k); if (!R) return null; for (const [a, b, c, d] of R) {
    const ax = (a - x) * KX, ay = (b - y) * KY, dx = (c - a) * KX, dy = (d - b) * KY, s = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
    if (Math.hypot(ax + s * dx, ay + s * dy) <= m) out.push(Math.atan2(dy, dx) * DEG);
  } }
  return out;
}

// 区間の形（区画から。今ある「今はない道」の表は当てずに読む）
const base = new URL('../', import.meta.url).href, region = REGIONS.find((r) => r.id === id), idx = JSON.parse(fs.readFileSync(`data/regions/${id}/index.json`)), have = new Set(idx.chunks), geom = new Map(), by = new Map();
const fetchFn = async (u) => { if (String(u).endsWith('-gone.json')) return new Response('{"ids":[]}'); try { return new Response(fs.readFileSync(new URL(u))); } catch { return new Response(null, { status: 404 }); } };
for (const v of L) { const [a, b] = T(v[2], v[3], 2 ** 14); for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) { const k = `${a + i}-${b + j}`; if (have.has(k)) (by.get(k) ?? by.set(k, new Set()).get(k)).add(v[0]); } }
for (const [k, want] of by) {
  if ([...want].every((l) => geom.has(l))) continue;
  const c = await fetchMapChunk(base, `${base}data/regions/${id}/`, k, 14, fetchFn, region), nodes = new Map(c.nodes.map((v) => [v.id, v]));
  for (const l of c.links) { const a = nodes.get(l.from), b = nodes.get(l.to); if (want.has(l.id) && a && b) geom.set(l.id, [[a.lon, a.lat], ...(l.shape || []).map((q) => toLonLat(idx.origin, q)), [b.lon, b.lat]]); }
}

const ids = [], c = {}, q = [...L];
await Promise.all([0, 1, 2, 3].map(async () => { while (q.length) {
  const [link, cls, x, y, , ang] = q.shift(), at = await near(x, y, 20), g = geom.get(link);
  let k = !at?.length || !g ? '確かめられない' : at.some((d) => diff(d, ang) > 30) ? '今もある' : '';
  if (!k && link.includes('~')) k = '残す（高速の出入口がつながる）';
  if (!k) {
    let len = 0, same = 0, side = 0, wide = 0, gap = 0, run = 0; const KX = 111320 * Math.cos(y / DEG);
    for (let i = 1; i < g.length; i++) {
      const [a, b] = [g[i - 1], g[i]], dx = (b[0] - a[0]) * KX, dy = (b[1] - a[1]) * KY, m = Math.hypot(dx, dy), d = Math.atan2(dy, dx) * DEG, s = Math.max(1, Math.round(m / 3));
      len += m; if (diff(d, ang) <= 30) side += m;
      for (let j = 0; j < s; j++) { const t = (j + 0.5) / s; const p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], on = async (r) => (await near(...p, r) ?? [d]).some((e) => diff(d, e) < 25);
        if (await on(8)) { same += m / s; run = 0; } else gap = Math.max(gap, run += m / s);
        if (await on(15)) wide += m / s;
      }
    }
    k = same / len >= 0.8 && gap <= 20 ? '残す（今の道と重なる）' : CHECKED.has(link) ? '今はない' : cls === 'national' || cls === 'pref' ? '残す（国道・県道）' : side / len > 0.5 && wide / len >= 0.5 ? '残す（高速と並ぶ）' : '今はない';
  }
  c[k] = (c[k] ?? 0) + 1; if (k === '今はない') ids.push([link, +x.toFixed(5), +y.toFixed(5)]);
} }));
ids.sort((a, b) => (a[0] < b[0] ? -1 : 1));
fs.writeFileSync(`data/regions/${id}-gone.json`, JSON.stringify({ checkedOn: new Date().toISOString().slice(0, 10), note: '高速道路ができて途切れた古い道（OpenStreetMap と国土地理院の今の地図の両方で確かめた）', ids }));
console.log(id, c, 'タイル', cache.size);
