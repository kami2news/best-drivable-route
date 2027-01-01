// 同じ番号の道の途中の、短い切れ目をつなぐ（DEC-075）。REGION=<id> node --max-old-space-size=9000 tools/fix-breaks.mjs [--dry] [--list]
// 全道路の判定（tools/road-judge.mjs）で大回りになり、参照（data/eval/road-ref.json、OSRM）では大回りにならない組だけを見る。
//   1. 幹線だけで、始点から行ける点の集まりと、終点へ行ける点の集まりを、それぞれ道のりつきで求める
//   2. 同じ番号の道の点どうしで、MAX_M 以内、進む向きが合う組のうち、全体の道のりがいちばん短いものを選ぶ
//   3. つないだ道のりが、参照の 1.25 倍 ＋300 m に収まるときだけ、短い区間を足す。両方の向きで同じ所なら両方向、片方なら一方通行
// 元の地図の継ぎ目、新しい道と元の道の境、上下の線が分かれる所に多い。区画（c・m）に足す。fix-direction.mjs の後に流す
import fs from 'node:fs';
import zlib from 'node:zlib';
import { readChunk, writeChunk } from './chunk-io.mjs';
import { applyExpressway } from '../prep/expressway.js';
import { sanitizeNetwork } from '../prep/sanity.js';
import { hash36 } from '../prep/gsi-rdcl.js';
import { RoadGraph, DEFAULT_VEHICLE, DEFAULT_OPTIONS, PARAMS } from '../engine/index.js';
import { prepare } from '../engine/router.js';
import { DIR, F } from './region.mjs';

const DRY = process.argv.includes('--dry'), LIST = process.argv.includes('--list'), REG = process.env.REGION ?? 'shutoken', MAX_M = 70;
const index = JSON.parse(fs.readFileSync(`${DIR}/index.json`)), exp = JSON.parse(zlib.gunzipSync(fs.readFileSync(F('expressway.json.gz')))), nodes = new Map(), links = new Map();
for (const k of index.main) { const c = readChunk(`${DIR}/m/${k}.json.gz`); for (const n of c.nodes) if (!nodes.has(n.id) || n.signal) nodes.set(n.id, n); for (const l of c.links) links.set(l.id, l); }
applyExpressway(nodes, links, exp, index.bbox); sanitizeNetwork(nodes, links);
const g = new RoadGraph({ meta: {}, nodes: [...nodes.values()], links: [...links.values()] }), ctx = prepare(g, DEFAULT_VEHICLE, { ...DEFAULT_OPTIONS, narrowPolicy: 'standard' }, PARAMS);
const usable = (a) => ctx.pass.get(a.link.id) && !ctx.arcBlocked?.has(a.id) && !a.link.tollRoad, P = (id) => nodes.get(id), dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const keys = (l) => [...`${l.ref ?? ''}`.matchAll(/(国道|[都道府県]道)(\d+)号/g)].map((m) => (m[1] === '国道' ? 'n' : 'p') + m[2]);
const into = new Map(); for (const as of g.out.values()) for (const a of as) if (usable(a)) (into.get(a.to) ?? into.set(a.to, []).get(a.to)).push(a);
const onRoad = new Map(); for (const l of links.values()) if (!/^(motorway|expressway)$/.test(l.roadClass) && !l.tollRoad) for (const k of keys(l)) for (const n of [l.from, l.to]) (onRoad.get(k) ?? onRoad.set(k, new Map()).get(k)).set(n, l);
const grid = new Map(); for (const [id, n] of nodes) { const k = `${Math.floor(n.x / 100)},${Math.floor(n.y / 100)}`; (grid.get(k) ?? grid.set(k, []).get(k)).push(id); }
const nearest = (q) => { const kx = 111320 * Math.cos((index.origin[1] * Math.PI) / 180), x = (q[0] - index.origin[0]) * kx, y = (q[1] - index.origin[1]) * 111320; return { x, y }; };
const around = (p, r, road) => { const o = [], R = Math.ceil(r / 100), cx = Math.floor(p.x / 100), cy = Math.floor(p.y / 100), on = onRoad.get(road); for (let i = -R; i <= R; i++) for (let j = -R; j <= R; j++) for (const id of grid.get(`${cx + i},${cy + j}`) ?? []) if (on?.has(id)) { const d = dist(p, P(id)); if (d <= r) o.push([d, id]); } return o.sort((a, b) => a[0] - b[0]); };
class Heap { a = []; push(k, v) { const a = this.a; let i = a.push([k, v]) - 1; while (i) { const p = (i - 1) >> 1; if (a[p][0] <= a[i][0]) break; [a[p], a[i]] = [a[i], a[p]]; i = p; } } pop() { const a = this.a, r = a[0], x = a.pop(); if (a.length) { a[0] = x; let i = 0; for (;;) { let m = i; for (const c of [2 * i + 1, 2 * i + 2]) if (c < a.length && a[c][0] < a[m][0]) m = c; if (m === i) break; [a[m], a[i]] = [a[i], a[m]]; i = m; } } return r; } get size() { return this.a.length; } }
/** 始点から（back なら終点まで）の道のり。着く直前（出た直後）の弧も持つ */
function reach(seeds, max, back) { const D = new Map(), q = new Heap(); for (const [d, id] of seeds) if (!(D.get(id)?.[0] <= d)) { D.set(id, [d, null]); q.push(d, id); } while (q.size) { const [d, n] = q.pop(); if (d > D.get(n)[0]) continue; for (const a of (back ? into.get(n) : g.out.get(n)) ?? []) { if (!back && !usable(a)) continue; const o = back ? a.from : a.to, e = d + a.link.lengthM; if (e <= max && e < (D.get(o)?.[0] ?? Infinity)) { D.set(o, [e, a]); q.push(e, o); } } } return D; }
const heading = (a, end) => { const s = a.dir === 'f' ? a.link.shape ?? [] : [...(a.link.shape ?? [])].reverse(), A = P(a.from), B = P(a.to), p = [[A.x, A.y], ...s, [B.x, B.y]], [u, v] = end ? [p.at(-2), p.at(-1)] : [p[0], p[1]]; const L = Math.hypot(v[0] - u[0], v[1] - u[1]) || 1; return [(v[0] - u[0]) / L, (v[1] - u[1]) / L]; };
const found = new Map(), st = { 見た向き: 0, もうつながっている: 0, つなぐ: 0, 見つからない: 0 };
for (const [reg, road, kind, d, a, b, go, back] of JSON.parse(fs.readFileSync('data/eval/road-ref.json')).rows) {
  if (reg !== REG) continue;
  const A = nearest(a), B = nearest(b), R = kind === '切れ目' ? Math.min(4, d / 2.5) : 60, Na = around(A, R, road), Nb = around(B, R, road); if (!Na.length || !Nb.length) continue;
  for (const [S, E, ref] of [[Na, Nb, go], [Nb, Na, back]]) {
    st.見た向き++;
    const lim = Math.max(ref, d) * 1.25 + 300, f = reach(S, lim, false), r = reach(E, lim, true);
    let direct = Infinity; for (const [n, [x]] of f) if (r.has(n)) direct = Math.min(direct, x + r.get(n)[0]);
    if (direct <= (kind === '切れ目' ? lim + 800 : lim + 200)) { st.もうつながっている++; continue; }
    const on = onRoad.get(road); let best = null;
    for (const [u, [du, au]] of f) {
      if (!on.has(u) || (best && du >= best.t)) continue;
      const pu = P(u);
      for (const [x, v] of around(pu, MAX_M, road)) {
        if (v === u || !r.has(v) || f.has(v) && r.has(u)) continue;
        const [dv, av] = r.get(v), t = du + x + dv; if (t > lim || (best && t + 0 >= best.t)) continue;
        // 進む向き: 着いた向き → つなぐ向き → 出る向きが、だいたい同じ（15 m までは、着く向きと出る向きだけ）
        const c = [(P(v).x - pu.x) / (x || 1), (P(v).y - pu.y) / (x || 1)], h1 = au ? heading(au, true) : null, h2 = av ? heading(av, false) : null, dot = (p, q) => p[0] * q[0] + p[1] * q[1];
        if (h1 && h2 && dot(h1, h2) < 0.3) continue;
        if (x > 15 && ((h1 && dot(h1, c) < 0.5) || (h2 && dot(h2, c) < 0.5))) continue;
        best = { t, u, v, x };
      }
    }
    // 70 m より長い切れ目: 参照がほぼまっすぐ（1.2 倍 ＋15 m まで、両方の向きなら 1.35 倍まで）同じ 2 点を結ぶときだけ、そのままつなぐ（DEC-076、DEC-077）
    if (!best && kind === '切れ目' && d <= 300 && (ref <= d * 1.2 + 15 || (go > 0 && back > 0 && Math.max(go, back) <= d * 1.35 + 15)) && S[0][1] !== E[0][1]) best = { t: d, u: S[0][1], v: E[0][1], x: dist(P(S[0][1]), P(E[0][1])) };
    if (!best) { st.見つからない++; if (LIST) console.log('見つからない', road, kind, d, a, b, '参照', ref); continue; }
    st.つなぐ++; found.set(`${best.u}|${best.v}`, { ...best, road });
  }
}
const add = []; const done = new Set();
for (const [k, e] of found) { const rev = `${e.v}|${e.u}`; if (done.has(k)) continue; done.add(k); const two = found.has(rev); if (two) done.add(rev); const src = onRoad.get(e.road).get(e.u), { gsi, levelCrossings, timeRules, regulations, restrictions, structure, structureName, oneway, newRoad, ...base } = src;
  add.push({ e, link: { ...base, _ok: undefined, id: `brk#${hash36(e.u + '|' + e.v)}`, from: e.u, to: e.v, lengthM: Math.max(1, Math.round(e.x * 10) / 10), shape: [], curveRadiusM: null, gradePct: 0, speedKmh: Math.round(base.speedKmh), ...(two ? {} : { oneway: true }), sources: { ...(src.sources ?? {}), geometry: '切れ目を補った', ...(two ? { oneway: undefined } : { oneway: '修正（切れ目）' }) } } }); }
console.log(`${REG}:`, st, `足す区間 ${add.length}（両方向 ${add.filter((x) => !x.link.oneway).length}、${Math.round(add.reduce((s, x) => s + x.link.lengthM, 0))} m）`);
if (LIST) for (const { e, link } of add) console.log(e.road, link.lengthM, link.oneway ? '片' : '両', P(e.u).lat.toFixed(5), P(e.u).lon.toFixed(5), '→', P(e.v).lat.toFixed(5), P(e.v).lon.toFixed(5));
if (!DRY) {
  const have = new Set(index.chunks), haveMain = new Set(index.main), z = 2 ** index.z, tile = (n, s) => { const r = (n.lat * Math.PI) / 180, m = z / 2 ** s; return `${Math.floor(((n.lon + 180) / 360) * m)}-${Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * m)}`; }, put = new Map();
  for (const { link } of add) for (const id of [link.from, link.to]) for (const [kind, k, set] of [['c', tile(P(id), 0), have], ['m', tile(P(id), index.z - index.mainZ), haveMain]]) if (set.has(k)) { const f = `${DIR}/${kind}/${k}.json.gz`; (put.get(f) ?? put.set(f, new Map()).get(f)).set(link.id, link); }
  for (const [f, ls] of put) { const c = readChunk(f), ids = new Set(c.nodes.map((n) => n.id)), has = new Set(c.links.map((l) => l.id)); for (const [id, l] of ls) { if (has.has(id)) continue; for (const n of [l.from, l.to]) if (!ids.has(n)) { ids.add(n); c.nodes.push(P(n)); } c.links.push(l); } writeChunk(f, c); }
  console.log(`書き換えた区画 ${put.size}`);
}
