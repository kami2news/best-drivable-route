// 要確認の所の原因を割り出す（DEC-067 の続き）。疑わしい 2 点を、規制や切れ目を「罰つきで」許して結び、最小限なにを許せば通れるかを見る
// REGION=<id> node --max-old-space-size=12000 tools/road-diag.mjs --in <road-judge の結果> --out x.json
import fs from 'node:fs';
import zlib from 'node:zlib';
import { readChunk } from './chunk-io.mjs';
import { applyExpressway } from '../prep/expressway.js';
import { sanitizeNetwork } from '../prep/sanity.js';
import { osmOneways } from '../prep/osm-dir.js';
import { RoadGraph, DEFAULT_VEHICLE, DEFAULT_OPTIONS, PARAMS } from '../engine/index.js';
import { prepare } from '../engine/router.js';
import { DIR, F } from './region.mjs';

const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; }, REG = process.env.REGION ?? 'shutoken';
const gz = (f) => JSON.parse(zlib.gunzipSync(fs.readFileSync(f))), index = JSON.parse(fs.readFileSync(`${DIR}/index.json`)), nodes = new Map(), links = new Map(), osm = gz(F('osmroads.json.gz'));
for (const k of index.main) { const c = readChunk(`${DIR}/m/${k}.json.gz`); for (const n of c.nodes) if (!nodes.has(n.id) || n.signal) nodes.set(n.id, n); for (const l of c.links) links.set(l.id, l); }
applyExpressway(nodes, links, gz(F('expressway.json.gz')), index.bbox); sanitizeNetwork(nodes, links);
const g = new RoadGraph({ meta: {}, nodes: [...nodes.values()], links: [...links.values()] }), ctx = prepare(g, DEFAULT_VEHICLE, { ...DEFAULT_OPTIONS, narrowPolicy: 'standard' }, PARAMS), P = (id) => nodes.get(id);
const one = osmOneways(osm, index.origin), two = osmOneways({ meta: osm.meta, ways: osm.ways.filter((w) => !w[5]).map((w) => { const q = [...w]; q[5] = 1; return q; }) }, index.origin);
const pts = (l) => [[P(l.from).x, P(l.from).y], ...(l.shape ?? []), [P(l.to).x, P(l.to).y]];
const adj = new Map(), put = (n, e) => (adj.get(n) ?? adj.set(n, []).get(n)).push(e), hw = (l) => /^(motorway|expressway)$/.test(l.roadClass);
for (const as of g.out.values()) for (const a of as) { const v = a.link.tollRoad ? '有料' : !ctx.pass.get(a.link.id) ? '道幅' : ctx.arcBlocked?.has(a.id) ? '通行止め' : null; if (v === '有料') continue; put(a.from, { to: a.to, l: a.link, v }); }
for (const l of links.values()) if (l.oneway && !hw(l) && !l.tollRoad && P(l.from) && P(l.to)) put(l.to, { to: l.from, l, v: '逆向き' });
const grid = new Map(), cell = (n) => `${Math.floor(n.x / 60)},${Math.floor(n.y / 60)}`; for (const id of adj.keys()) { const n = P(id), k = cell(n); (grid.get(k) ?? grid.set(k, []).get(k)).push(id); }
const near = (p, r) => { const o = [], R = Math.ceil(r / 60), cx = Math.floor(p.x / 60), cy = Math.floor(p.y / 60); for (let i = -R; i <= R; i++) for (let j = -R; j <= R; j++) for (const id of grid.get(`${cx + i},${cy + j}`) ?? []) { const d = Math.hypot(P(id).x - p.x, P(id).y - p.y); if (d <= r) o.push([d, id]); } return o.sort((a, b) => a[0] - b[0]); };
class Heap { a = []; push(k, v) { const a = this.a; let i = a.push([k, v]) - 1; while (i) { const p = (i - 1) >> 1; if (a[p][0] <= a[i][0]) break; [a[p], a[i]] = [a[i], a[p]]; i = p; } } pop() { const a = this.a, r = a[0], x = a.pop(); if (a.length) { a[0] = x; let i = 0; for (;;) { let m = i; for (const c of [2 * i + 1, 2 * i + 2]) if (c < a.length && a[c][0] < a[m][0]) m = c; if (m === i) break; [a[m], a[i]] = [a[i], a[m]]; i = m; } } return r; } get size() { return this.a.length; } }
/** 罰つきの最短。返すのは通った弧の並び */
function solve(s, t, max) {
  const D = new Map([[s, 0]]), F0 = new Map(), q = new Heap(); q.push(0, s);
  while (q.size) { const [d, n] = q.pop(); if (d > D.get(n)) continue; if (n === t || d > max) break;
    const go = (to, c, e) => { const x = d + c; if (x < (D.get(to) ?? Infinity)) { D.set(to, x); F0.set(to, [n, e]); q.push(x, to); } };
    for (const e of adj.get(n) ?? []) { const prev = F0.get(n)?.[1]; go(e.to, e.l.lengthM * (e.v ? 2 : 1) + (e.v && prev?.v !== e.v ? 400 : 0), e); }
    for (const [d2, m] of near(P(n), 50)) if (m !== n) go(m, 500 + d2 * 4, { to: m, v: '切れ目', gap: d2 }); }
  if (!D.has(t)) return null; const o = []; for (let n = t; n !== s;) { const [p, e] = F0.get(n); o.unshift({ from: p, ...e }); n = p; } return { cost: D.get(t), path: o };
}
const LL = (n) => [+P(n).lat.toFixed(5), +P(n).lon.toFixed(5)], kx = 111320 * Math.cos((index.origin[1] * Math.PI) / 180), at = (q) => near({ x: (q[0] - index.origin[0]) * kx, y: (q[1] - index.origin[1]) * 111320 }, 15)[0]?.[1];
const ref = JSON.parse(fs.readFileSync('data/eval/road-ref.json')).rows.filter((r) => r[0] === REG), km = (a, b) => Math.hypot((a[0] - b[0]) * kx, (a[1] - b[1]) * 111320);
const out = [];
for (const r of JSON.parse(fs.readFileSync(arg('--in')))) for (const b of r.bad ?? []) {
  const [a, z] = b.at, s = at(a), t = at(z), R = ref.find((x) => x[1] === r.road && km(x[4], a) < 60 && km(x[5], z) < 60);
  for (const [dir, S, T, ours, osrm] of [['行き', s, t, b.go, R?.[6]], ['戻り', t, s, b.back, R?.[7]]]) {
    if (ours >= 0 && ours <= b.d * 1.25 + 500) continue;
    const rec = { road: r.road, muni: r.muni, kind: b.kind, dir, d: b.d, ours, osrm: osrm ?? null, from: dir === '行き' ? a : z, to: dir === '行き' ? z : a, need: [] };
    const sol = s && t ? solve(S, T, (ours < 0 ? 40000 : ours) + 3000) : null;
    if (sol) { let c = null; for (const e of sol.path) { if (!e.v) { c = null; continue; } const ids = e.l ? [e.l.id] : []; if (c && c.v === e.v) { c.m += e.l?.lengthM ?? e.gap; c.ids.push(...ids); } else rec.need.push((c = { v: e.v, m: e.l?.lengthM ?? e.gap, ids, at: LL(e.from), to: null, src: e.l?.sources?.oneway, osm: [0, 0, 0], w: e.l?.widthRange?.label, cls: e.l?.roadClass })); c.to = LL(e.to); if (e.v === '逆向き') { const v = one(pts(e.l), 8), w = two(pts(e.l), 8); c.osm[0] += v[0]; c.osm[1] += v[1]; c.osm[2] += Math.max(...w); } } rec.len = Math.round(sol.path.reduce((x, e) => x + (e.l?.lengthM ?? e.gap), 0)); }
    for (const c of rec.need) { c.m = Math.round(c.m); c.osm = c.osm.map(Math.round); } out.push(rec);
  }
}
fs.writeFileSync(arg('--out'), JSON.stringify(out));
const T = {}; for (const r of out) { const ref = r.osrm == null ? '参照なし' : r.osrm > r.d * 1.25 + 500 ? '参照も大回り' : '参照は通れる', k = `${ref} ${r.need.map((c) => c.v).sort().filter((v, i, a) => v !== a[i - 1]).join('+') || '（許すものなし）'}`; T[k] = (T[k] ?? 0) + 1; } console.log(REG, out.length, T);
