// 疑いの濃い所の原因を探す（DEC-082）。OpenStreetMap の幹線に沿って 2 点を結び、同じ所までのいまの道路網の距離が、どこで急に伸びるかを出す
//   出力: 「線がない」= 同じ向きに走れる線が 15 m 以内にない / 「つながらない」= 線はあるのに、そこへ続けて行けない
// REGION=<id> node --max-old-space-size=4000 tools/road-why.mjs --in <road-local の結果> --rv <road-verdict の結果> [--all] [--out x.json]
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
const osm = JSON.parse(zlib.gunzipSync(fs.readFileSync(F('osmroads.json.gz')))), [L0, A0] = osm.meta.base, K = osm.meta.scale, og = new Map(), OP = new Map();
const oadd = (a, b, m, i) => (og.get(a) ?? og.set(a, []).get(a)).push([b, m, i]);
osm.ways.forEach((w, i) => { if (!/^(trunk|primary|secondary|tertiary|unclassified)(_link)?$/.test(w[0]) || w[7]) return; let x = 0, y = 0, p = null; for (let k = 0; k < w[9].length; k += 2) { x += w[9][k]; y += w[9][k + 1]; const q = `${x},${y}`; if (!OP.has(q)) OP.set(q, [(L0 + x / K - O[0]) * kx, (A0 + y / K - O[1]) * 111320]); if (p && p !== q) { const a = OP.get(p), b = OP.get(q), m = Math.hypot(a[0] - b[0], a[1] - b[1]) * (/^unclass/.test(w[0]) ? 1.5 : 1); if (!(w[5] < 0)) oadd(p, q, m, i); if (!(w[5] > 0)) oadd(q, p, m, i); } p = q; } });
const cell = new Map(); for (const [k, [x, y]] of OP) { const c = `${Math.floor(x / 100)},${Math.floor(y / 100)}`; (cell.get(c) ?? cell.set(c, []).get(c)).push(k); }
const onear = (q, road) => { const x = (q[0] - O[0]) * kx, y = (q[1] - O[1]) * 111320, r = []; for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (const k of cell.get(`${Math.floor(x / 100) + i},${Math.floor(y / 100) + j}`) ?? []) { const p = OP.get(k), d = Math.hypot(p[0] - x, p[1] - y); if (d < 60 && (og.get(k) ?? []).some(([, , w]) => `${osm.ways[w][1] ?? ''}`.includes(road.slice(1)))) r.push([k, d]); } return r.sort((a, b) => a[1] - b[1]).slice(0, 12); };
const opath = (a, z, road) => { const T = new Map(onear(z, road)), D = new Map(), V = new Map(), q = new Heap(); for (const [k, d] of onear(a, road)) { D.set(k, d * 2); q.push(d * 2, k); } while (q.size) { const [d, n] = q.pop(); if (d > D.get(n)) continue; if (T.has(n)) { const r = [n]; while (V.has(r[0])) r.unshift(V.get(r[0])[0]); return r.map((k, i) => [OP.get(k), i ? V.get(k)[1] : null, k]); } if (d > 9000) return null; for (const [t, m, w] of og.get(n) ?? []) if (d + m < (D.get(t) ?? Infinity)) { D.set(t, d + m); V.set(t, [n, w]); q.push(d + m, t); } } return null; };
const rog = new Map(); for (const [a, es] of og) for (const [b, m, w] of es) (rog.get(b) ?? rog.set(b, []).get(b)).push([a, m, w]);
/** 点のそば（45 m）を通る同じ番号の線を、向きごとに、前後 len m ずつたどった点の列（切れ目の確かめ用） */
const chains = (ends, road, len = 250) => { const num = (w) => `${osm.ways[w][1] ?? ''}`.split(';').includes(road.slice(1)), S = new Map(), R = [];
  for (const q of ends) { const x = (q[0] - O[0]) * kx, y = (q[1] - O[1]) * 111320; for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (const k of cell.get(`${Math.floor(x / 100) + i},${Math.floor(y / 100) + j}`) ?? []) { const p = OP.get(k), d = Math.hypot(p[0] - x, p[1] - y); if (d < 45) for (const [t, , w] of og.get(k) ?? []) if (num(w)) { const key = `${w}|${osm.ways[w][5] ? '' : Math.sign((OP.get(t)[0] - p[0]) * 7 + (OP.get(t)[1] - p[1]))}`; if (!S.has(key) || S.get(key)[0] > d) S.set(key, [d, k, t, w]); } } }
  const walk = (k, c, G, sg) => { const o = []; let L = 0, at = k, dir = c; while (L < len) { const u = OP.get(at); let best = null; for (const [t, , w] of G.get(at) ?? []) { if (!num(w)) continue; const v = OP.get(t), m = Math.hypot(v[0] - u[0], v[1] - u[1]); if (m < 0.1) continue; const e = [((v[0] - u[0]) / m) * sg, ((v[1] - u[1]) / m) * sg], dot = e[0] * dir[0] + e[1] * dir[1]; if (dot > 0.3 && (!best || dot > best[0])) best = [dot, t, e, m, w]; } if (!best) break; at = best[1]; dir = best[2]; L += best[3]; o.push([at, best[4]]); if (o.length > 400) break; } return o; };
  for (const [, k, t, w] of S.values()) { const u = OP.get(k), v = OP.get(t), m = Math.hypot(v[0] - u[0], v[1] - u[1]); if (m < 0.1) continue; const c = [(v[0] - u[0]) / m, (v[1] - u[1]) / m], fw = walk(k, c, og, 1), bw = walk(k, c, rog, -1).reverse(); R.push([...bw.map(([n]) => n), k, ...fw.map(([n]) => n)].map((n) => OP.get(n))); } return R; };
const LL = (p) => `${(O[1] + p[1] / 111320).toFixed(5)},${(O[0] + p[0] / kx).toFixed(5)}`;
const recs = [], rv = new Set(JSON.parse(fs.readFileSync(arg('--rv'))).rows.filter((r) => r[0] === REG && r[4] === '要確認').flatMap((r) => r[6].filter((b) => b.length < 7 || process.argv.includes('--all')).map((b) => `${r[1]}|${b[1]}|${b[4].toFixed(3)}|${b[5].toFixed(3)}`)));
for (const [bi, b] of JSON.parse(fs.readFileSync(arg('--in'))).entries()) {
  if (bi % sn !== si) continue;
  if (!b.at.some((p) => rv.has(`${b.road}|${b.d}|${p[1].toFixed(3)}|${p[0].toFixed(3)}`))) continue;
  const N = net(b.at[0], b.at[1], 2500), open = new Map(), shut = new Map();
  for (const as of N.g.out.values()) for (const e of as) { if (e.link.roadClass === 'expressway') continue; const cells = N.ok(e) ? open : shut; const A = N.nodes.get(e.from), B = N.nodes.get(e.to), p = [[A.x, A.y], ...(e.dir === 'f' ? e.link.shape ?? [] : [...(e.link.shape ?? [])].reverse()), [B.x, B.y]]; let s = 0; for (let k = 1; k < p.length; k++) { const m = Math.hypot(p[k][0] - p[k - 1][0], p[k][1] - p[k - 1][1]); if (m < 0.1) continue; const g = { e, u: p[k - 1], c: [(p[k][0] - p[k - 1][0]) / m, (p[k][1] - p[k - 1][1]) / m], m, s }; s += m; for (let d = 0; ; d += 25) { const t = Math.min(d, m), c = `${Math.floor((g.u[0] + g.c[0] * t) / 40)},${Math.floor((g.u[1] + g.c[1] * t) / 40)}`, l = cells.get(c) ?? cells.set(c, []).get(c); if (l.at(-1) !== g) l.push(g); if (d >= m) break; } } }
  const snap = (q, c, R = 16, cells = open) => { const o = new Map(); for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (const s of cells.get(`${Math.floor(q[0] / 40) + i},${Math.floor(q[1] / 40) + j}`) ?? []) { if (s.c[0] * c[0] + s.c[1] * c[1] < 0.7) continue; const t = Math.max(0, Math.min(s.m, (q[0] - s.u[0]) * s.c[0] + (q[1] - s.u[1]) * s.c[1])); if (Math.hypot(s.u[0] + s.c[0] * t - q[0], s.u[1] + s.c[1] * t - q[1]) < R && !o.has(s.e)) o.set(s.e, s.s + t); } return [...o]; };
  const flood = (S) => { const D = new Map(), q = new Heap(); for (const [e, t] of S) { const d = Math.max(0, e.link.lengthM - t); if (d < (D.get(e.to) ?? Infinity)) { D.set(e.to, d); q.push(d, e.to); } } while (q.size) { const [d, n] = q.pop(); if (d > D.get(n) || d > 12000) continue; for (const a of N.g.out.get(n) ?? []) if (N.ok(a)) { const v = d + a.link.lengthM; if (v < (D.get(a.to) ?? Infinity)) { D.set(a.to, v); q.push(v, a.to); } } } return (T, S0) => Math.min(...T.map(([e, t]) => { const s = S0.find(([x]) => x === e); return s && t >= s[1] - 1 ? t - s[1] : (D.get(e.from) ?? Infinity) + t; }), Infinity); };
  const rec = { road: b.road, muni: b.muni, kind: b.kind, d: b.d, at: b.at, same: [], lack: [] }; recs.push(rec);
  console.log(`## ${b.road} ${b.muni} ${b.kind} 道なり ${b.d} 行き ${b.lgo} 戻り ${b.lback}`);
  // 両端のそばを通る同じ番号の線が、どの向きにも続けて走れるなら、上りと下りの線の間を切れ目と数えたものや、反対側の車線の上にある点まで折り返して測ったもの
  //   切れ目は前後 250 m ずつ。回り道・片側だけは、両端の間を丸ごと含む長さをたどり、両方の向きの線があることも条件にする
  { const gap = b.kind === '切れ目', [A, Z] = [b.at[0], b.at.at(-1)].map((p) => [(p[0] - O[0]) * kx, (p[1] - O[1]) * 111320]), C = chains([b.at[0], b.at.at(-1)], b.road, gap ? 250 : b.d + 150).filter((c) => c.length > 1); let run = 0, bad = 0, go = 0, back = 0;
    const near = (c, q) => { let m = [1e9, 0]; c.forEach((p, i) => { const d = Math.hypot(p[0] - q[0], p[1] - q[1]); if (d < m[0]) m = [d, i]; }); return m; };
    if (!gap) for (const c of C) { const [da, ia] = near(c, A), [dz, iz] = near(c, Z); if (da < 80 && dz < 80) ia < iz ? go++ : back++; }
    for (const c of C) { let base = null, far = null, L = 0, miss = 0; for (let i = 1; i < c.length; i++) { const u = c[i - 1], v = c[i], m = Math.hypot(v[0] - u[0], v[1] - u[1]); if (m < 0.1) continue; const d = [(v[0] - u[0]) / m, (v[1] - u[1]) / m]; for (let t = 0; t < m; t += 15) { const q = [u[0] + d[0] * t, u[1] + d[1] * t]; let S = snap(q, d); if (!S.length) S = snap(q, d, 30); if (!S.length) { miss += 15; if (miss > 45) { bad++; if (bad < 4) console.log(`    抜け ${LL(q)}`); miss = -1e9; } continue; } if (miss > 0) miss = 0; if (base && far(S, base.S) > (L + t - base.s) * 1.3 + 60) { bad++; if (bad < 4) console.log(`    切れる ${LL(q)}`); base = null; } if (!base) { base = { S, s: L + t }; far = flood(S); } } L += m; } run += L; }
    rec.through = C.length > 0 && run > 300 && !bad && (gap || (go > 0 && back > 0)); rec.whole = C.length > 0 && run > 300 && !bad; console.log(`  同じ番号の線 ${C.length} 本・${Math.round(run)} m、途中で切れる所 ${bad}${gap ? '' : `、両端を結ぶ線 行き ${go}・戻り ${back}`}${rec.through ? ' → 続いている' : ''}`); }
  for (const [name, a, z] of [['行き', b.at[0], b.at[1]], ['戻り', b.at[1], b.at[0]]]) {
    const path = opath(a, z, b.road); if (!path) { console.log(`  ${name}: OSM でも行けない`); continue; }
    const pts = [], segs = []; let L = 0; for (let i = 1; i < path.length; i++) { const [u, v] = [path[i - 1][0], path[i][0]], m = Math.hypot(v[0] - u[0], v[1] - u[1]); if (m < 0.1) continue; const c = [(v[0] - u[0]) / m, (v[1] - u[1]) / m]; for (let d = 0; d < m; d += 15) pts.push({ q: [u[0] + c[0] * d, u[1] + c[1] * d], c, s: L + d, w: path[i][1] }); segs.push([path[i][1], path[i - 1][2], path[i][2], L, L + m]); L += m; }
    const said = [], lack = []; let base = null, far = null, miss = null;
    for (const [pi, p] of pts.entries()) {
      let S = snap(p.q, p.c); p.far = !S.length; if (p.far) S = snap(p.q, p.c, 30);
      if (!S.length) { miss ??= p; continue; }
      const w = (x) => { const o = osm.ways[x.w]; return `${o[0]} ${o[1] ?? ''} ${o[2] ?? ''}${o[5] ? ' 一方' : ''} #${x.w}`; };
      if (miss && p.s - miss.s > 40) { const X = pts.filter((x) => x.s >= miss.s && x.s < p.s).map((x) => snap(x.q, x.c, 16, shut)).filter((x) => x.length), l = X[0]?.[0][0].link; if (!X.length) lack.push([miss.w, miss.s, p.s, LL(miss.q), LL(p.q)]); else if (l.noMotor && X.length * 15 >= 60) rec.shut = true; said.push(`${X.length ? `通れない（${l.noMotor ? '車の通行禁止' : l.restrictions?.noEntry ? '規制' : l.tollRoad ? '有料' : `道幅 ${l.widthM ?? '?'} m など`}、${X.length * 15} m）` : '線がない'} ${LL(miss.q)}→${LL(p.q)} ${Math.round(p.s - miss.s)} m ${w(miss)}`); } miss = null;
      if (base) { const d = far(S, base.S), x = p.s - base.p.s; if (d > x * 1.3 + 250) { said.push(`つながらない ${LL(base.last.q)}→${LL(p.q)}（道なり ${Math.round(x)}、網 ${Number.isFinite(d) ? Math.round(d) : '×'}）${w(p)}`); let i = pi; while (i > 0 && !pts[i].far && pts[pi].s - pts[i].s < 60) i--; if (pts[i].far) { let h = i; while (h > 0 && pts[h - 1].far) h--; let e = pi; while (e + 1 < pts.length && pts[e].far) e++; if (pts[e].s - pts[h].s > 30 && !pts.slice(h, e).some((x) => snap(x.q, x.c, 16, shut).length)) lack.push([pts[h].w, pts[h].s, pts[e].s, LL(pts[h].q), LL(pts[e].q)]); } base = null; } else base.last = p; }
      if (!base) { base = { S, p, last: p }; far = flood(S); }
    }
    const mine = name === '行き' ? b.lgo : b.lback, same = L > 30 && mine != null && mine >= 0 && mine <= L * 1.25 + 250; rec[name === '行き' ? 'osmGo' : 'osmBack'] = Math.round(L); rec.same.push(same); rec.cut = (rec.cut ?? 0) + said.filter((t) => /^つながらない/.test(t)).length; rec.lack.push(...lack.map(([w, s0, s1, a, z]) => [w, Math.round(s1 - s0), a, z, segs.filter(([, , , l0, l1]) => l1 > s0 + 1 && l0 < s1 - 1).map((x) => x.slice(0, 3))]));
    console.log(`  ${name}: OSM ${Math.round(L)} m ${said.length ? '' : '違いなし'}${same ? '・同じ長さ' : ''}`); for (const t of said.slice(0, 6)) console.log('    ' + t);
  }
}
if (arg('--out')) fs.writeFileSync(arg('--out'), JSON.stringify(recs));
