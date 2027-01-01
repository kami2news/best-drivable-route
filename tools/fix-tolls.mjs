// 無料の道の途中に残った「有料」の印を外す（DEC-076）。REGION=<id> node --max-old-space-size=6000 tools/fix-tolls.mjs [--dry]
// 国土地理院の道路中心線（2015 年版）の有料の印は、無料になった道や、有料道路のすぐ手前の国道に残っていることがある。
// 有料の印のひと続きが 600 m 以下で、両端が同じ番号の無料の国道・県道につながり、OpenStreetMap の有料の道と重ならない（または無料の一般道とも重なる）ときだけ、差し替えの free に足す
import fs from 'node:fs';
import zlib from 'node:zlib';
import { readChunk } from './chunk-io.mjs';
import { applyExpressway } from '../prep/expressway.js';
import { OsmRoadIndex, matchLink } from '../prep/enrich.js';
import { DIR, F } from './region.mjs';
const gz = (f) => JSON.parse(zlib.gunzipSync(fs.readFileSync(f))), index = JSON.parse(fs.readFileSync(`${DIR}/index.json`)), exp = gz(F('expressway.json.gz')), osm = gz(F('osmroads.json.gz')), N = new Map(), L = new Map();
for (const k of index.main) { const c = readChunk(`${DIR}/m/${k}.json.gz`); for (const n of c.nodes) N.set(n.id, n); for (const l of c.links) L.set(l.id, l); }
const mine = new Set(L.keys()), base = (l) => l.id.replace(/~\d+$/, ''); applyExpressway(N, L, exp, index.bbox);
const at = new Map(); for (const l of L.values()) for (const n of [l.from, l.to]) (at.get(n) ?? at.set(n, []).get(n)).push(l);
// 一般道（有料でない）と、有料・高速の道を別々の索引にする
const pick = (f) => new OsmRoadIndex({ meta: osm.meta, ways: osm.ways.filter(f) }, index.origin), plain = pick((w) => !w[7] && !/^motorway/.test(w[0]) && !/^(residential|living_street|service)$/.test(w[0])), paid = pick((w) => w[7] || /^motorway/.test(w[0]));
const toll = (l) => l.tollRoad && mine.has(base(l)), seen = new Set(), add = [];
for (const l of L.values()) {
  if (!toll(l) || seen.has(l.id)) continue;
  const q = [l], s = [], ends = new Set(); seen.add(l.id);
  while (q.length) { const x = q.pop(); s.push(x); for (const n of [x.from, x.to]) for (const y of at.get(n)) { if (y === x) continue; if (toll(y)) { if (!seen.has(y.id)) { seen.add(y.id); q.push(y); } } else if (!y.tollRoad && !/^(motorway|expressway|residential)$/.test(y.roadClass)) ends.add(n); } }
  if (ends.size < 2) continue;
  const m = s.reduce((a, x) => a + x.lengthM, 0); let fr = 0, pd = 0;
  for (const x of s) { const A = N.get(x.from), B = N.get(x.to), p = [[A.x, A.y], ...(x.shape ?? []), [B.x, B.y]], b = [Math.min(...p.map((v) => v[0])) - 40, Math.min(...p.map((v) => v[1])) - 40, Math.max(...p.map((v) => v[0])) + 40, Math.max(...p.map((v) => v[1])) + 40]; if ((matchLink(p, x, plain, plain.localGrid(b))?.share ?? 0) >= 0.6) fr += x.lengthM; if ((matchLink(p, x, paid, paid.localGrid(b))?.share ?? 0) >= 0.6) pd += x.lengthM; }
  const nums = [...ends].map((n) => new Set(at.get(n).filter((y) => !y.tollRoad && !/^(motorway|expressway)$/.test(y.roadClass)).flatMap((y) => [...(y.ref ?? '').matchAll(/(国道|[都道府県]道)\d+号/g)].map((v) => v[0])))), same = nums.some((u, i) => nums.some((v, j) => j > i && [...u].some((z) => v.has(z))));
  const go = m <= 600 && same && (fr >= m * 0.6 || pd < m * 0.3), a = N.get(l.from);
  console.log(go ? '外す' : 'そのまま', `${a.lat.toFixed(5)},${a.lon.toFixed(5)}`, s.length, '区間', Math.round(m), 'm', [...new Set(s.map((x) => `${x.name}/${x.ref ?? ''}`))].slice(0, 3).join(' '), '一般道', Math.round(fr), '有料', Math.round(pd), '両端', [...ends].flatMap((n) => at.get(n)).filter((y) => !y.tollRoad).map((y) => y.ref ?? y.name).filter((v, i, r) => r.indexOf(v) === i).slice(0, 4).join(' '));
  if (go) add.push(...s.map(base));
}
const free = new Set(exp.free), n0 = free.size; for (const i of add) free.add(i);
console.log(`${process.env.REGION ?? 'shutoken'}: 有料の印を外す区間 ${free.size - n0}`);
if (!process.argv.includes('--dry') && free.size > n0) { const o = gz(F('expressway.json.gz')); o.free = [...free]; fs.writeFileSync(F('expressway.json.gz'), zlib.gzipSync(JSON.stringify(o), { level: 9 })); } // exp は applyExpressway が計算用の値を足しているので、読み直して書く
