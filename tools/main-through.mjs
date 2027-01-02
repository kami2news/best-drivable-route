// 国道・県道を、走る向きにそのまま 800 m 進めるかを全部の所で見る（DEC-088）。番号のある道（trunk〜secondary）の 400 m ごとから、
//   OpenStreetMap の線をたどった長さと、いまの道路網での最短を比べる。1.1 倍 + 150 m を超える所か、着けない所を「途切れ」とする。
//   点は 18 m（国道・県道の線なら 35 m）以内で同じ向きに走れる線に付ける（反対車線や横の道には付けない）。付く線がない端は lone。曲がれない規制と通れない時間は見ない
// 使い方: REGION=<id> node --max-old-space-size=4000 tools/main-through.mjs --out x.json [--shard 0/2]
import fs from 'node:fs';
import zlib from 'node:zlib';
import { loadRegionChunks } from '../app/loader.js';
import { DIR, F, ID } from './region.mjs';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; }, [si, sn] = arg('--shard', '0/1').split('/').map(Number);
const BASE = new URL('../', import.meta.url).href, fetchFn = async (u) => { try { return new Response(fs.readFileSync(new URL(u))); } catch { return new Response('', { status: 404 }); } };
const WIN = 800, STEP = 400, SNAP = 18, MAX = 12000, CELL = 0.03, KY = 111320;
const osm = JSON.parse(zlib.gunzipSync(fs.readFileSync(F('osmroads.json.gz')))), [L0, A0] = osm.meta.base, K = osm.meta.scale;
const have = new Set(JSON.parse(fs.readFileSync(`${DIR}/index.json`)).chunks), Z = JSON.parse(fs.readFileSync(`${DIR}/index.json`)).z;
const tile = (lat, lon) => { const n = 2 ** Z, r = (lat * Math.PI) / 180; return `${Math.floor(((lon + 180) / 360) * n)}-${Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n)}`; };
const dist = (a, b) => Math.hypot((a[0] - b[0]) * KY, (a[1] - b[1]) * KY * Math.cos((a[0] * Math.PI) / 180));
const dir = (a, b) => { const x = (b[1] - a[1]) * Math.cos((a[0] * Math.PI) / 180), y = b[0] - a[0], m = Math.hypot(x, y) || 1; return [x / m, y / m]; };

// ---- 向きつきの線。両方向の道は 2 本にする
const runs = [], from = new Map();
osm.ways.forEach((w, i) => {
  if (w[7] || !/^(trunk|primary|secondary)$/.test(w[0]) || !/\d/.test(w[1] ?? '')) return;
  const p = []; let x = 0, y = 0; for (let k = 0; k < w[9].length; k += 2) { x += w[9][k]; y += w[9][k + 1]; p.push([A0 + y / K, L0 + x / K]); }
  const q = [...p].reverse();
  for (const s of w[5] > 0 ? [p] : w[5] < 0 ? [q] : [p, q]) { const r = { i, ref: w[1], p: s }; runs.push(r); const k = s[0].join(); (from.get(k) ?? from.set(k, []).get(k)).push(r); }
});
const cells = new Map();
for (const r of runs) {
  let off = 0;
  for (let k = 1; k < r.p.length; k++) {
    const m = dist(r.p[k - 1], r.p[k]);
    for (; off < m; off += STEP) { // ここから WIN だけ、同じ番号のまっすぐな続きをたどる
      const t = off / m, at = (u, v, f) => [u[0] + (v[0] - u[0]) * f, u[1] + (v[1] - u[1]) * f], a = at(r.p[k - 1], r.p[k], t), ways = [r.i], trail = [[0, a, r, k]];
      let run = r, j = k, pos = a, L = 0, b = a, c1 = dir(r.p[k - 1], r.p[k]), c0 = c1;
      for (;;) {
        const v = run.p[j], d = dist(pos, v);
        if (L + d >= WIN) { b = at(pos, v, (WIN - L) / d); c1 = dir(pos, v); L = WIN; trail.push([L, b, run, j]); break; }
        L += d; trail.push([L, v, run, j]); if (d > 0.5) c1 = dir(pos, v); b = v; pos = v; j++;
        if (j < run.p.length) continue;
        const nx = (from.get(v.join()) ?? []).filter((n) => n.ref === run.ref && !ways.includes(n.i)).map((n) => { const e = dir(n.p[0], n.p[1]); return [e[0] * c1[0] + e[1] * c1[1], n]; }).sort((x, y) => y[0] - x[0])[0];
        if (!nx || nx[0] < 0) break; run = nx[1]; ways.push(run.i); j = 1;
      }
      if (L < 200 || !have.has(tile(a[0], a[1])) || !have.has(tile(b[0], b[1]))) continue;
      // 組は近い所でまとめる（読んだ区画はためておかれるので、散らすとメモリーが足りなくなる）
      const cx = Math.floor(a[0] / CELL), cy = Math.floor(a[1] / CELL), key = `${cx},${cy}`; if ((Math.floor(cx / 8) + Math.floor(cy / 8) * 5) % sn !== si) continue; (cells.get(key) ?? cells.set(key, []).get(key)).push({ a, b, c0, c1, L, ways, trail, ref: r.ref });
    }
    off -= m;
  }
}

const heap = () => { const h = []; return { h, push(v) { h.push(v); let i = h.length - 1; while (i) { const p = (i - 1) >> 1; if (h[p][0] <= h[i][0]) break; [h[p], h[i]] = [h[i], h[p]]; i = p; } }, pop() { const r = h[0], e = h.pop(); if (h.length) { h[0] = e; let i = 0; for (;;) { let c = 2 * i + 1; if (c >= h.length) break; if (c + 1 < h.length && h[c + 1][0] < h[c][0]) c++; if (h[i][0] <= h[c][0]) break; [h[i], h[c]] = [h[c], h[i]]; i = c; } } return r; } }; };
const sp = (g, src, dst, max) => { const D = new Map(), q = heap(); let best = Infinity; for (const [n, d] of src) if (d < (D.get(n) ?? Infinity)) { D.set(n, d); q.push([d, n]); } while (q.h.length) { const [d, n] = q.pop(); if (d > D.get(n)) continue; if (d >= best || d > max) break; if (dst.has(n)) best = Math.min(best, d + dst.get(n)); for (const [t, m] of g.get(n) ?? []) if (d + m < (D.get(t) ?? Infinity)) { D.set(t, d + m); q.push([d + m, t]); } } return best; };
const res = [], keys = [...cells.keys()].sort(); let seen = 0;
for (let ci = 0; ci < keys.length; ci++) {
  const W = cells.get(keys[ci]), la = W.flatMap((w) => [w.a[0], w.b[0]]), lo = W.flatMap((w) => [w.a[1], w.b[1]]), box = [Math.min(...la), Math.min(...lo), Math.max(...la), Math.max(...lo)]; let net;
  try { net = await loadRegionChunks([{ lat: box[0], lon: box[1] }, { lat: box[2], lon: box[3] }, { lat: box[0], lon: box[3] }, { lat: box[2], lon: box[1] }], { fetchFn, base: BASE }); } catch { continue; }
  if (!net.area.nodes.length) continue;
  const N = new Map(net.area.nodes.map((n) => [n.id, n])), G = new Map(), add = (a, b, m) => (G.get(a) ?? G.set(a, []).get(a)).push([b, m]), grid = new Map(), o = net.area.nodes[0], X = (p) => [o.x + (p[1] - o.lon) * KY * Math.cos((p[0] * Math.PI) / 180), o.y + (p[0] - o.lat) * KY];
  for (const l of net.area.links) {
    if (l.noMotor || l.restrictions?.noEntry) continue; const a = N.get(l.from), b = N.get(l.to); if (!a || !b) continue;
    add(l.from, l.to, l.lengthM); if (!l.oneway) add(l.to, l.from, l.lengthM);
    if (a.lat < box[0] - 0.01 || a.lat > box[2] + 0.01 || a.lon < box[1] - 0.01 || a.lon > box[3] + 0.01) continue;
    const P = [[a.x, a.y], ...(l.shape ?? []), [b.x, b.y]]; let s = 0;
    for (let k = 1; k < P.length; k++) { const [u, v] = [P[k - 1], P[k]], m = Math.hypot(v[0] - u[0], v[1] - u[1]); if (m < 0.01) continue; const g = { l, u, c: [(v[0] - u[0]) / m, (v[1] - u[1]) / m], m, s }; s += m; const S = new Set(); for (let d = 0; ; d += 30) { const t = Math.min(d, m); S.add(`${Math.floor((u[0] + g.c[0] * t) / 60)},${Math.floor((u[1] + g.c[1] * t) / 60)}`); if (d >= m) break; } for (const k2 of S) (grid.get(k2) ?? grid.set(k2, []).get(k2)).push(g); }
  }
  const snap = (p, c) => { const q = X(p), cx = Math.floor(q[0] / 60), cy = Math.floor(q[1] / 60), R = new Map(); for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (const g of grid.get(`${cx + i},${cy + j}`) ?? []) { const t = Math.max(0, Math.min(g.m, (q[0] - g.u[0]) * g.c[0] + (q[1] - g.u[1]) * g.c[1])), d = Math.hypot(g.u[0] + g.c[0] * t - q[0], g.u[1] + g.c[1] * t - q[1]), e = g.c[0] * c[0] + g.c[1] * c[1]; if (d > (/^(national|prefectural|major_local)$/.test(g.l.roadClass) ? 35 : SNAP) || Math.abs(e) < 0.7 || (g.l.oneway && e < 0)) continue; const f = g.l.oneway || e > 0, k = g.l.id; if (!(R.get(k)?.d <= d)) R.set(k, { l: g.l, d, f, s: Math.min(g.s + t, g.l.lengthM) }); } return [...R.values()]; };
  const reach = (A, B, max) => {
    let same = Infinity; const src = [], dst = new Map();
    for (const q of A) { src.push(q.f ? [q.l.to, q.l.lengthM - q.s] : [q.l.from, q.s]); for (const r of B) if (r.l === q.l && r.f === q.f && (q.f ? r.s >= q.s : r.s <= q.s)) same = Math.min(same, Math.abs(r.s - q.s)); }
    for (const r of B) { const [n, m] = r.f ? [r.l.from, r.s] : [r.l.to, r.l.lengthM - r.s]; dst.set(n, Math.min(m, dst.get(n) ?? Infinity)); }
    return Math.min(same, sp(G, src, dst, max));
  };
  for (const w of W) {
    seen++; const A = snap(w.a, w.c0), B = snap(w.b, w.c1), rec = (x) => res.push({ ref: w.ref, len: Math.round(w.L), from: w.a.map((v) => +v.toFixed(5)), to: w.b.map((v) => +v.toFixed(5)), ways: w.ways, ...x });
    if (!A.length || !B.length) { rec({ now: null, lone: (A.length ? 0 : 1) + (B.length ? 0 : 2) }); continue; }
    const lim = w.L * 1.1 + 150; if (reach(A, B, lim) <= lim) continue;
    // どこで切れているか: 始点から道なりに着ける所の先と、終点へ道なりに着ける所の手前
    const P = []; for (let k = 1; k < w.trail.length; k++) { const [l0, u, , ] = w.trail[k - 1], [l1, v, run, j] = w.trail[k], m = l1 - l0, c = dir(u, v); if (m < 0.5) continue; for (let d = Math.min(3, m / 2); d < m; d += 12) { const S = snap([u[0] + (v[0] - u[0]) * d / m, u[1] + (v[1] - u[1]) * d / m], c); P.push([l0 + d, run, j, S]); } }
    const good = (x) => x <= 40; let lo = 0, hi = w.L;
    for (const [d, , , S] of P) { if (S.length && good(reach(A, S, d + 41) - d)) lo = d; }
    for (const [d, , , S] of P) if (d >= 0 && S.length && good(reach(S, B, w.L - d + 41) - (w.L - d))) { hi = d; break; }
    if (hi < lo) [lo, hi] = [hi, lo];
    const need = new Map(); for (const [d, run, j] of P) if (d >= lo - 1 && d <= hi + 1) { const n = osm.ways[run.i], back = run.p[0].join() !== [A0 + n[9][1] / K, L0 + n[9][0] / K].join(), e = back ? run.p.length - j : j, q = need.get(run.i) ?? [e - 1, e]; need.set(run.i, [Math.min(q[0], e - 1), Math.max(q[1], e)]); }
    const now = reach(A, B, MAX); rec({ now: Number.isFinite(now) ? Math.round(now) : null, gap: Math.round(hi - lo), need: [...need] });
  }
}
fs.writeFileSync(arg('--out'), JSON.stringify(res));
console.log(`${ID} ${arg('--shard', '')}: 見た所 ${seen}、途切れ ${res.filter((r) => !r.lone).length}、付く線がない所 ${res.filter((r) => r.lone).length}`);
