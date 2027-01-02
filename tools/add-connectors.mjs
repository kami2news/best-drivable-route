// 本線と側道のつなぎ目など、短い線の抜けを探して足す（DEC-085）。REGION=<id> node --max-old-space-size=4000 tools/add-connectors.mjs [--dry] [--shard i/n --out x.json] [--merge a.json,b.json]
//   OpenStreetMap の連絡路（*_link）と、国道・県道につながる 150 m までの一方通行の短い線を 1 本ずつ、手前 30 m から先 30 m まで通ってみる。
//   通行禁止の印を取り寄せてあるのは tertiary までなので、それより細い道は足さない。
//   いまの道路網で同じ所を通ると 300 m を超えて遠回りになる（または着かない）ものを、newroads.json に線ごと足す。fix-noaccess.mjs の前に流す
import fs from 'node:fs';
import zlib from 'node:zlib';
import { readChunk } from './chunk-io.mjs';
import { applyExpressway } from '../prep/expressway.js';
import { sanitizeNetwork } from '../prep/sanity.js';
import { RoadGraph, DEFAULT_VEHICLE, DEFAULT_OPTIONS, PARAMS } from '../engine/index.js';
import { prepare } from '../engine/router.js';
import { DIR, F } from './region.mjs';

const arg = (k, d = null) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; }, REG = process.env.REGION ?? 'shutoken', [si, sn] = arg('--shard', '0/1').split('/').map(Number);
const index = JSON.parse(fs.readFileSync(`${DIR}/index.json`)), exp = JSON.parse(zlib.gunzipSync(fs.readFileSync(F('expressway.json.gz')))), Z = index.z, O = index.origin, kx = 111320 * Math.cos((O[1] * Math.PI) / 180);
const tile = (lon, lat) => { const r = (lat * Math.PI) / 180; return [Math.floor(((lon + 180) / 360) * 2 ** Z), Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** Z)]; };
const km = (a, b) => Math.hypot((a[0] - b[0]) * kx, (a[1] - b[1]) * 111320);
const memo = new Map(), chunk = (k) => { if (!memo.has(k)) { const f = `${DIR}/c/${k}.json.gz`; if (memo.size > 90) memo.delete(memo.keys().next().value); memo.set(k, fs.existsSync(f) ? readChunk(f) : null); } return memo.get(k); };
/** 2 点を囲む範囲（余白 m）の道路網 */
function net(a, z, pad) {
  const px = pad / kx, py = pad / 111320, bb = [Math.min(a[0], z[0]) - px, Math.min(a[1], z[1]) - py, Math.max(a[0], z[0]) + px, Math.max(a[1], z[1]) + py], [x0, y1] = tile(bb[0], bb[1]), [x1, y0] = tile(bb[2], bb[3]), nodes = new Map(), links = new Map();
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) { const c = chunk(`${x}-${y}`); if (!c) continue; for (const n of c.nodes) nodes.set(n.id, n); for (const l of c.links) links.set(l.id, { ...l }); }
  applyExpressway(nodes, links, exp, bb); for (const [i, l] of links) if (!nodes.has(l.from) || !nodes.has(l.to)) links.delete(i); sanitizeNetwork(nodes, links);
  const g = new RoadGraph({ meta: {}, nodes: [...nodes.values()], links: [...links.values()] }), ctx = prepare(g, DEFAULT_VEHICLE, { ...DEFAULT_OPTIONS, narrowPolicy: 'standard' }, PARAMS);
  return { g, nodes, ok: (x) => ctx.pass.get(x.link.id) && !ctx.arcBlocked?.has(x.id) && !x.link.tollRoad };
}
class Heap { a = []; push(k, v) { const a = this.a; let i = a.push([k, v]) - 1; while (i) { const p = (i - 1) >> 1; if (a[p][0] <= a[i][0]) break; [a[p], a[i]] = [a[i], a[p]]; i = p; } } pop() { const a = this.a, r = a[0], x = a.pop(); if (a.length) { a[0] = x; let i = 0; for (;;) { let m = i; for (const c of [2 * i + 1, 2 * i + 2]) if (c < a.length && a[c][0] < a[m][0]) m = c; if (m === i) break; [a[m], a[i]] = [a[i], a[m]]; i = m; } } return r; } get size() { return this.a.length; } }
const osm = JSON.parse(zlib.gunzipSync(fs.readFileSync(F('osmroads.json.gz')))), [L0, A0] = osm.meta.base, K = osm.meta.scale, MF = F('newroads.json');
const LL = (p) => `${(O[1] + p[1] / 111320).toFixed(5)},${(O[0] + p[0] / kx).toFixed(5)}`;
const save = (list) => { const doc = JSON.parse(fs.readFileSync(MF)), by = new Map(doc.ways.map((w) => [w[0], w])); for (const r of list) { const e = by.get(r.i), n = [[0, r.n]]; if (e) e[1] = n; else doc.ways.push([r.i, n]); } doc.ways.sort((a, b) => a[0] - b[0]); fs.writeFileSync(MF, JSON.stringify(doc)); console.log(`${REG}: 足したつなぎ目 ${list.length} 本・${(list.reduce((a, r) => a + r.m, 0) / 1000).toFixed(1)} km`); };
if (arg('--merge')) { save([...new Map(arg('--merge').split(',').flatMap((f) => JSON.parse(fs.readFileSync(f))).map((r) => [r.i, r])).values()]); process.exit(0); }
const MAIN = /^(trunk|primary|secondary)(_link)?$/, CAR = /^(trunk|primary|secondary|tertiary|unclassified|residential)(_link)?$/, OP = new Map(), og = new Map(), rog = new Map(), W = [];
osm.ways.forEach((w, i) => { if (!CAR.test(w[0]) || w[7]) return; let x = 0, y = 0, m = 0; const k = []; for (let q = 0; q < w[9].length; q += 2) { x += w[9][q]; y += w[9][q + 1]; const id = `${x},${y}`; if (!OP.has(id)) OP.set(id, [(L0 + x / K - O[0]) * kx, (A0 + y / K - O[1]) * 111320]); if (k.length && k.at(-1) !== id) { const a = OP.get(k.at(-1)), b = OP.get(id), d = Math.hypot(a[0] - b[0], a[1] - b[1]); m += d; for (const [G, s, t, dir] of [[og, k.at(-1), id, 1], [rog, id, k.at(-1), 1], [og, id, k.at(-1), -1], [rog, k.at(-1), id, -1]]) if (!w[5] || Math.sign(w[5]) === dir) (G.get(s) ?? G.set(s, []).get(s)).push([t, i]); } k.push(id); } W[i] = { k, m, n: w[9].length / 2 - 1 }; });
const mainAt = (id) => [...(og.get(id) ?? []), ...(rog.get(id) ?? [])].some(([, i]) => MAIN.test(osm.ways[i][0]));
const cand = new Map(); W.forEach((e, i) => { const w = osm.ways[i]; if (!w[5] || e.m < 4 || e.m > (/_link$/.test(w[0]) ? 800 : 150) || !(mainAt(e.k[0]) || mainAt(e.k.at(-1)))) return; if (!/_link$/.test(w[0]) && /^(trunk|primary|secondary)$/.test(w[0]) && e.m > 150) return; const k = w[5] < 0 ? [...e.k].reverse() : e.k, p = OP.get(k[0]), c = `${Math.floor(p[0] / 1500)},${Math.floor(p[1] / 1500)}`; (cand.get(c) ?? cand.set(c, []).get(c)).push({ i, k, m: e.m, n: e.n }); });
/** 線の先（または手前）へ 30 m。曲がりの小さいほうを選ぶ */
const go = (k, G, me, len) => { let at = me === 1 ? k.at(-1) : k[0], pv = me === 1 ? k.at(-2) : k[1], L = 0; const o = [OP.get(at)], via = []; let u = OP.get(pv); while (L < len) { const a = OP.get(at), m0 = Math.hypot(a[0] - u[0], a[1] - u[1]) || 1, d0 = [(a[0] - u[0]) / m0, (a[1] - u[1]) / m0]; let b = null; for (const [t, wi] of G.get(at) ?? []) { if (k.includes(t)) continue; const v = OP.get(t), m = Math.hypot(v[0] - a[0], v[1] - a[1]); if (m < 0.3) continue; const dot = ((v[0] - a[0]) * d0[0] + (v[1] - a[1]) * d0[1]) / m; if (!b || dot > b[0]) b = [dot, t, m, wi]; } if (!b || b[0] < -0.5) return null; u = a; at = b[1]; L += b[2]; o.push(OP.get(at)); if (L < len) via.push(b[3]); } return [o, L, via]; };
/** 点の列の、始めから s m の点と向き */
const along = (o, s) => { for (let i = 1; i < o.length; i++) { const [a, b] = [o[i - 1], o[i]], m = Math.hypot(b[0] - a[0], b[1] - a[1]); if (m < 0.1) continue; if (s <= m) return { q: [a[0] + ((b[0] - a[0]) * s) / m, a[1] + ((b[1] - a[1]) * s) / m], c: [(b[0] - a[0]) / m, (b[1] - a[1]) / m] }; s -= m; } return null; };
const found = [], stat = { 見た: 0, 通れる: 0, 近くに道がない: 0 }; let ci = 0;
for (const [, list] of cand) {
  if (ci++ % sn !== si) continue;
  const P = list.map((x) => OP.get(x.k[0])), lo = (v) => O[0] + v / kx, la = (v) => O[1] + v / 111320, xs = P.map((p) => p[0]), ys = P.map((p) => p[1]), N = net([lo(Math.min(...xs)), la(Math.min(...ys))], [lo(Math.max(...xs)), la(Math.max(...ys))], 1200), open = new Map(), shut = new Map();
  for (const as of N.g.out.values()) for (const e of as) { if (e.link.roadClass === 'expressway') continue; const cells = N.ok(e) ? open : shut; const A = N.nodes.get(e.from), B = N.nodes.get(e.to), p = [[A.x, A.y], ...(e.dir === 'f' ? e.link.shape ?? [] : [...(e.link.shape ?? [])].reverse()), [B.x, B.y]]; let s = 0; for (let k = 1; k < p.length; k++) { const m = Math.hypot(p[k][0] - p[k - 1][0], p[k][1] - p[k - 1][1]); if (m < 0.1) continue; const g = { e, u: p[k - 1], c: [(p[k][0] - p[k - 1][0]) / m, (p[k][1] - p[k - 1][1]) / m], m, s }; s += m; for (let d = 0; ; d += 25) { const t = Math.min(d, m), c = `${Math.floor((g.u[0] + g.c[0] * t) / 40)},${Math.floor((g.u[1] + g.c[1] * t) / 40)}`, l = cells.get(c) ?? cells.set(c, []).get(c); if (l.at(-1) !== g) l.push(g); if (d >= m) break; } } }
  // 側道と本線は 10 m ほどしか離れていないので、いちばん近い線（＋4 m まで）だけを取る
  const snap = (q, c, R) => { const o = new Map(); for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (const s of open.get(`${Math.floor(q[0] / 40) + i},${Math.floor(q[1] / 40) + j}`) ?? []) { if (s.c[0] * c[0] + s.c[1] * c[1] < 0.7) continue; const t = Math.max(0, Math.min(s.m, (q[0] - s.u[0]) * s.c[0] + (q[1] - s.u[1]) * s.c[1])), d = Math.hypot(s.u[0] + s.c[0] * t - q[0], s.u[1] + s.c[1] * t - q[1]); if (d < R && !(o.get(s.e)?.[0] <= d)) o.set(s.e, [d, s.s + t]); } const b = Math.min(...[...o.values()].map((v) => v[0])); return [...o].filter(([, v]) => v[0] <= b + 4).map(([e, v]) => [e, v[1]]); };
  const flood = (S) => { const D = new Map(), q = new Heap(); for (const [e, t] of S) { const d = Math.max(0, e.link.lengthM - t); if (d < (D.get(e.to) ?? Infinity)) { D.set(e.to, d); q.push(d, e.to); } } while (q.size) { const [d, n] = q.pop(); if (d > D.get(n) || d > 2500) continue; for (const a of N.g.out.get(n) ?? []) if (N.ok(a)) { const v = d + a.link.lengthM; if (v < (D.get(a.to) ?? Infinity)) { D.set(a.to, v); q.push(v, a.to); } } } return (T, S0) => Math.min(...T.map(([e, t]) => { const s = S0.find(([x]) => x === e); return s && t >= s[1] - 1 ? t - s[1] : (D.get(e.from) ?? Infinity) + t; }), Infinity); };
  for (const x of list) {
    // 短い線が続くときは、いまの道路網に当たるまで、手前と先を 260 m まで延ばす。通った線も一緒に足す
    const reach = (G, me) => { for (const len of [30, 70, 140, 260]) { const r = go(x.k, G, me, len); if (!r) return null; const q = me ? along(r[0], len - 0.5) : along([...r[0]].reverse(), Math.max(0, r[1] - len)), H = q && snap(q.q, q.c, 14); if (H?.length) return { H, len, via: [...new Set(r[2])].filter((i) => len > 30 && i !== x.i) }; } return null; };
    stat.見た++; const up = reach(rog, 0), dn = up && reach(og, 1); if (!up || !dn) { stat.近くに道がない++; continue; }
    const S = up.H, T = dn.H, need = x.m + up.len + dn.len;
    const d = flood(S)(T, S); if (d <= need + 300) { stat.通れる++; continue; }
    const w = osm.ways[x.i]; if ([x.i, ...up.via, ...dn.via].some((i) => /^(unclassified|residential)/.test(osm.ways[i][0]))) { stat.通れるか分からない細い道 = (stat.通れるか分からない細い道 ?? 0) + 1; continue; } if ([...up.via, ...dn.via].some((i) => W[i].m > 800)) { stat.長い線が続く = (stat.長い線が続く ?? 0) + 1; continue; } for (const i of [...up.via, ...dn.via]) if (!found.some((r) => r.i === i)) found.push({ i, n: W[i].n, m: Math.round(W[i].m), k: osm.ways[i][0], with: x.i }); if (!found.some((r) => r.i === x.i)) found.push({ i: x.i, n: x.n, m: Math.round(x.m), d: Number.isFinite(d) ? Math.round(d) : null, k: w[0], ref: w[1], at: LL(OP.get(x.k[0])), to: LL(OP.get(x.k.at(-1))) });
  }
}
console.log(REG, `${si}/${sn}`, stat, '抜け', found.length); if (arg('--out')) fs.writeFileSync(arg('--out'), JSON.stringify(found)); else if (!process.argv.includes('--dry')) save(found);
