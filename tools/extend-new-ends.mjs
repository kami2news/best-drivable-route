// 足した道（newroads.json）の端が行き止まりになる所を、OpenStreetMap の線に沿って、元の道か、足したほかの道に着くまで延ばす（DEC-081）
// 使い方: REGION=<id> node --max-old-space-size=6000 tools/extend-new-ends.mjs [--dry] [--list]。find-missing-mains.mjs の後、gen-expressway.mjs の前に流す
import fs from 'node:fs';
import zlib from 'node:zlib';
import { readChunk } from './chunk-io.mjs';
import { DIR, F, ID } from './region.mjs';

const MAX_M = 500, NEAR_M = 12, CELL = 40, DRY = process.argv.includes('--dry'), LIST = process.argv.includes('--list');
const osm = JSON.parse(zlib.gunzipSync(fs.readFileSync(F('osmroads.json.gz')))), index = JSON.parse(fs.readFileSync(`${DIR}/index.json`)), nr = JSON.parse(fs.readFileSync(F('newroads.json')));
const gone = new Set(JSON.parse(fs.readFileSync(F('gone.json'))).ids.map(([id]) => id));
const [L0, A0] = osm.meta.base, K = osm.meta.scale, [ox, oy] = index.origin, mx = 111320 * Math.cos((oy * Math.PI) / 180), my = 111320;
const tile = (x, y, z = index.z) => { const lon = ox + x / mx, lat = oy + y / my, n = 2 ** z, r = (lat * Math.PI) / 180; return `${Math.floor(((lon + 180) / 360) * n)}-${Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n)}`; };

// ---- OpenStreetMap の線。点は元の座標（整数）で見分ける
const out = new Map(), into = new Map(), added = new Set(), push = (m, k, v) => (m.get(k) ?? m.set(k, []).get(k)).push(v);
const old = new Map(nr.ways);
osm.ways.forEach((w, i) => {
  if (/^motorway/.test(w[0]) || w[7]) return;
  let x = 0, y = 0, p = null;
  for (let k = 0; k < w[9].length; k += 2) {
    x += w[9][k]; y += w[9][k + 1];
    const q = { id: `${x},${y}`, x: (L0 + x / K - ox) * mx, y: (A0 + y / K - oy) * my };
    if (p && p.id !== q.id) {
      const s = { i, k: k / 2, a: p, b: q, m: Math.hypot(q.x - p.x, q.y - p.y), w };
      if (!(w[5] < 0)) { push(out, p.id, [q, s]); push(into, q.id, [p, s]); }
      if (!(w[5] > 0)) { push(out, q.id, [p, s]); push(into, p.id, [q, s]); }
      if ((old.get(i) ?? []).some(([a, b]) => s.k > a && s.k <= b)) added.add(s);
    }
    p = q;
  }
});
// ---- 元の道（足した道の端のまわりだけ）
const ends = []; // [点, 向き, 手前の点]
for (const s of added) for (const [u, v] of s.w[5] > 0 ? [[s.a, s.b]] : s.w[5] < 0 ? [[s.b, s.a]] : [[s.a, s.b], [s.b, s.a]]) {
  if (!(out.get(v.id) ?? []).some(([t, x]) => x !== s && added.has(x) && t.id !== u.id)) ends.push([v, 'out', u, s]);
  if (!(into.get(u.id) ?? []).some(([t, x]) => x !== s && added.has(x) && t.id !== v.id)) ends.push([u, 'in', v, s]);
}
// 延ばすのは、できあがった道路網で行き止まりと分かった所（data/eval/new-road-ends.json）のまわりだけ。ほかの端は gen-expressway.mjs が近くの道へつないでいる
const at400 = (JSON.parse(fs.readFileSync('data/eval/new-road-ends.json')).points[ID] ?? []).map(([la, lo]) => [(lo - ox) * mx, (la - oy) * my]), isBad = (p) => at400.some(([x, y]) => Math.hypot(p.x - x, p.y - y) < 400);
ends.splice(0, ends.length, ...ends.filter(([p]) => isBad(p)));
// 線の途中で切れている端は、その線の終わり（ほかの道とつながる所）まで延ばす（400 m まで）
const byWay = new Map(); for (const m of [out, into]) for (const v of m.values()) for (const [, s] of v) (byWay.get(s.i) ?? byWay.set(s.i, new Map()).get(s.i)).set(s.k, s);
const whole = new Set();
for (const [p, , , s0] of ends) { const w = byWay.get(s0.i), d = s0.b.id === p.id ? 1 : -1, r = []; let m = 0; for (let k = s0.k + d; w.has(k) && !added.has(w.get(k)); k += d) { r.push(w.get(k)); m += w.get(k).m; } if (r.length && m <= 400) for (const s of r) whole.add(s); }
const want = new Set(); for (const [p] of ends) for (const dx of [-500, 0, 500]) for (const dy of [-500, 0, 500]) want.add(tile(p.x + dx, p.y + dy));
const G = new Map(), have = new Set(index.chunks);
for (const t of want) if (have.has(t)) {
  const c = readChunk(`${DIR}/c/${t}.json.gz`), nd = new Map(c.nodes.map((n) => [n.id, n]));
  for (const l of c.links) {
    const a = nd.get(l.from), b = nd.get(l.to); if (!a || !b || l.roadClass === 'expressway' || gone.has(l.id)) continue;
    const p = [[a.x, a.y], ...(l.shape ?? []), [b.x, b.y]];
    for (let i = 1; i < p.length; i++) { const [u, v] = [p[i - 1], p[i]], m = Math.hypot(v[0] - u[0], v[1] - u[1]), s = { u, c: [(v[0] - u[0]) / (m || 1), (v[1] - u[1]) / (m || 1)], m, one: !!l.oneway }; for (let d = 0; ; d += 20) { const e = Math.min(d, m); push(G, `${Math.floor((u[0] + s.c[0] * e) / CELL)},${Math.floor((u[1] + s.c[1] * e) / CELL)}`, s); if (d >= m) break; } }
  }
}
/** 点 p に、c の向きへ続けて走れる元の道があるか（c は進む向き） */
const ok = (p, c) => { const cx = Math.floor(p.x / CELL), cy = Math.floor(p.y / CELL); for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (const s of G.get(`${cx + i},${cy + j}`) ?? []) { const t = Math.max(0, Math.min(s.m, (p.x - s.u[0]) * s.c[0] + (p.y - s.u[1]) * s.c[1])); if (Math.hypot(s.u[0] + s.c[0] * t - p.x, s.u[1] + s.c[1] * t - p.y) < NEAR_M && (!s.one || s.c[0] * c[0] + s.c[1] * c[1] > -0.5)) return true; } return false; };
const dir = (a, b) => { const m = Math.hypot(b.x - a.x, b.y - a.y) || 1; return [(b.x - a.x) / m, (b.y - a.y) / m]; };
let n = 0, km = 0, fail = 0; const more = new Set();
for (const [p, way, prev, s0] of ends) {
  const c0 = way === 'out' ? dir(prev, p) : dir(p, prev);
  if (ok(p, c0)) continue;
  const g = way === 'out' ? out : into;
  // 近い順に、着く所を探す。番号の同じ道を先に、細い道は後に
  const D = new Map([[p.id, 0]]), via = new Map(), h = [[0, p, prev, 0]]; let hit = null;
  while (h.length) {
    h.sort((a, b) => b[0] - a[0]); const [, q, from, m] = h.pop();
    if (q !== p && (ok(q, way === 'out' ? dir(from, q) : dir(q, from)) || (g.get(q.id) ?? []).some(([t, x]) => added.has(x) && x !== s0 && t.id !== from.id))) { hit = q; break; }
    for (const [t, s] of g.get(q.id) ?? []) {
      if (t.id === from.id || added.has(s)) continue;
      const d = m + s.m, cost = d * (s.w[1] && s.w[1] === s0.w[1] ? 1 : /^(trunk|primary|secondary|tertiary)/.test(s.w[0]) ? 1.3 : 3);
      if (d > MAX_M || D.has(t.id)) continue;
      D.set(t.id, d); via.set(t.id, [q, s]); h.push([cost, t, q, d]);
    }
  }
  const at = `${(oy + p.y / my).toFixed(5)},${(ox + p.x / mx).toFixed(5)}`;
  if (!hit) { fail++; if (LIST) console.log('延ばせない', way, s0.w[1], s0.w[2], at); continue; }
  n++; let L = 0; for (let q = hit; q.id !== p.id;) { const [f, s] = via.get(q.id); if (!more.has(s)) { more.add(s); L += s.m; } q = f; }
  km += L / 1000; if (LIST) console.log('延ばす', way, s0.w[1], s0.w[2], at, `${Math.round(D.get(hit.id))} m`);
}
for (const s of whole) if (!more.has(s)) { more.add(s); km += s.m / 1000; }
// 同じ線の中の、200 m までの穴も埋める（元の道が横にあるように見えて、つながっていない所。流山の県道 47 号など）
let holes = 0;
for (const i of new Set([...ends.map((e) => e[3].i)])) { const w = byWay.get(i), ks = [...w.values()].filter((s) => added.has(s) || more.has(s)).map((s) => s.k).sort((a, b) => a - b); for (let j = 1; j < ks.length; j++) { const gap = []; for (let k = ks[j - 1] + 1; k < ks[j]; k++) if (w.has(k)) gap.push(w.get(k)); const m = gap.reduce((v, s) => v + s.m, 0); if (gap.length && m <= 200) { holes++; km += m / 1000; for (const s of gap) more.add(s); } } }
for (const s of more) { const r = old.get(s.i) ?? [], ks = new Set([s.k]); for (const [a, b] of r) for (let k = a + 1; k <= b; k++) ks.add(k); const k = [...ks].sort((a, b) => a - b), o = []; for (let j = 0; j < k.length;) { let e = j; while (e + 1 < k.length && k[e + 1] === k[e] + 1) e++; o.push([k[j] - 1, k[e]]); j = e + 1; } old.set(s.i, o); }
if (!DRY) fs.writeFileSync(F('newroads.json'), JSON.stringify({ ...nr, ways: [...old].sort((a, b) => a[0] - b[0]) }));
console.log(`${ID}: 端 ${ends.length}、延ばした所 ${n}・線の終わりまで ${whole.size} 点・穴 ${holes}（${km.toFixed(1)} km）、延ばせない所 ${fail}`);
