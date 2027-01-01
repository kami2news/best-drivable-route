// 要確認の所を、住宅地の道まで入れた道路網で確かめ直す（DEC-067 の続き）。road-judge.mjs は幹線だけで測るので、一方通行の横の細い道で戻る、普通の行き方を大回りと数えてしまう
// REGION=<id> node --max-old-space-size=4000 tools/road-local.mjs --in <road-judge の結果> --out x.json [--shard 0/2]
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
const ref = JSON.parse(fs.readFileSync('data/eval/road-ref.json')).rows.filter((r) => r[0] === REG), km = (a, b) => Math.hypot((a[0] - b[0]) * kx, (a[1] - b[1]) * 111320);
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
const bare = (k) => k.slice(1);
function walk(N, S, T, max) { const D = new Map(S.map((n) => [n, 0])), q = new Heap(), goal = new Set(T); for (const n of S) q.push(0, n); while (q.size) { const [d, n] = q.pop(); if (d > D.get(n)) continue; if (goal.has(n)) return Math.round(d); if (d > max) return -1; for (const a of N.g.out.get(n) ?? []) if (N.ok(a)) { const e = d + a.link.lengthM; if (e < (D.get(a.to) ?? Infinity)) { D.set(a.to, e); q.push(e, a.to); } } } return -1; }
const items = []; for (const r of JSON.parse(fs.readFileSync(arg('--in')))) for (const b of r.bad ?? []) items.push({ road: r.road, muni: r.muni, ...b });
items.sort((a, b) => a.at[0][0] - b.at[0][0]); const out = [], from = Math.floor((items.length * si) / sn), to = Math.floor((items.length * (si + 1)) / sn);
for (const b of items.slice(from, to)) {
  const [a, z] = b.at, N = net(a, z, 1200), rad = b.kind === '切れ目' ? Math.min(8, b.d / 3) : 30;
  // 点の近くを通る同じ番号の道の端。出発は進んだ先の端、到着は手前の端
  const near = (q, start, bareOk) => { const x = (q[0] - O[0]) * kx, y = (q[1] - O[1]) * 111320, o = new Set();
    for (const as of N.g.out.values()) for (const e of as) { if (!N.ok(e) || (bareOk ? e.link.ref || !/national|prefectural|major_local/.test(e.link.roadClass) : !(e.link.ref ?? '').includes(bare(b.road)))) continue; const A = N.nodes.get(e.from), B = N.nodes.get(e.to), p = [[A.x, A.y], ...(e.dir === 'f' ? e.link.shape ?? [] : [...(e.link.shape ?? [])].reverse()), [B.x, B.y]]; if (Math.hypot(A.x - x, A.y - y) > e.link.lengthM + rad) continue;
      if (b.kind === '切れ目') { if (Math.hypot(A.x - x, A.y - y) < rad) o.add(e.from); if (Math.hypot(B.x - x, B.y - y) < rad) o.add(e.to); continue; }
      for (let k = 1; k < p.length; k++) { const dx = p[k][0] - p[k - 1][0], dy = p[k][1] - p[k - 1][1], L = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((x - p[k - 1][0]) * dx + (y - p[k - 1][1]) * dy) / L)); if (Math.hypot(p[k - 1][0] + dx * t - x, p[k - 1][1] + dy * t - y) <= rad) { o.add(start ? e.to : e.from); break; } } }
    return o.size || bareOk ? [...o] : near(q, start, true); };
  const R = ref.find((x) => x[1] === b.road && km(x[4], a) < 60 && km(x[5], z) < 60), lim = b.d * 1.25 + 500, trip = (p, q) => { const S = near(p, true), T = near(q, false); return S.length && T.length ? walk(N, S, T, 12000) : null; };
  const go = trip(a, z), back = trip(z, a), fine = (v, r) => v != null && v >= 0 && (v <= lim || (r != null && v <= r * 1.25 + 300));
  out.push({ road: b.road, muni: b.muni, kind: b.kind, d: b.d, at: b.at, go: b.go, back: b.back, lgo: go, lback: back, ref: R ? [R[6], R[7]] : null, ok: fine(go, R?.[6]) && fine(back, R?.[7]) });
}
fs.writeFileSync(arg('--out'), JSON.stringify(out));
console.log(REG, `${out.length} 所のうち、住宅地の道を入れると普通に行ける ${out.filter((o) => o.ok).length}、残り ${out.filter((o) => !o.ok).length}`);
