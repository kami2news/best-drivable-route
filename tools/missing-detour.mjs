// find-missing-mains.mjs --plain が拾った「番号のない道の抜け」から、抜けのせいで遠回りになる所だけを残す（DEC-082）
//   抜けの端どうしを、いまの道路網で結んだ最短と、抜けている道を通った長さを比べる。1.5 倍 + 300 m を超えるか、着けない所を「遠回り」とする
// 使い方: REGION=<id> node --max-old-space-size=3000 tools/missing-detour.mjs <拾った物.json> --out x.json [--shard 0/4]
import fs from 'node:fs';
import { loadRegionChunks } from '../app/loader.js';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; }, [si, sn] = arg('--shard', '0/1').split('/').map(Number);
const BASE = new URL('../', import.meta.url).href, fetchFn = async (u) => { try { return new Response(fs.readFileSync(new URL(u))); } catch { return new Response('', { status: 404 }); } };
const SNAP = 35, MAX = 15000, KX = 91000, KY = 111320, parts = JSON.parse(fs.readFileSync(process.argv[2])), res = [];
const heap = () => { const h = []; return { h, push(v) { h.push(v); let i = h.length - 1; while (i) { const p = (i - 1) >> 1; if (h[p][0] <= h[i][0]) break; [h[p], h[i]] = [h[i], h[p]]; i = p; } }, pop() { const r = h[0], e = h.pop(); if (h.length) { h[0] = e; let i = 0; for (;;) { let c = 2 * i + 1; if (c >= h.length) break; if (c + 1 < h.length && h[c + 1][0] < h[c][0]) c++; if (h[i][0] <= h[c][0]) break; [h[i], h[c]] = [h[c], h[i]]; i = c; } } return r; } }; };
/** src: [[点, はじめの距離]] から dst: 点 → 残りの距離 までの最短 */
const sp = (g, src, dst, max) => { const D = new Map(), q = heap(); let best = Infinity; for (const [n, d] of src) if (d < (D.get(n) ?? Infinity)) { D.set(n, d); q.push([d, n]); } while (q.h.length) { const [d, n] = q.pop(); if (d > D.get(n)) continue; if (d >= best || d > max) break; if (dst.has(n)) best = Math.min(best, d + dst.get(n)); for (const [t, m] of g.get(n) ?? []) if (d + m < (D.get(t) ?? Infinity)) { D.set(t, d + m); q.push([d + m, t]); } } return best; };
const pos = (p) => p.join(',');
for (let pi = si; pi < parts.length; pi += sn) {
  const c = parts[pi], g = new Map(), deg = new Map(), P = new Map(), add = (G, a, b, m) => (G.get(a) ?? G.set(a, []).get(a)).push([b, m]);
  for (const [, , u, v, m, one] of c) { const [a, b] = [pos(u), pos(v)]; P.set(a, u); P.set(b, v); if (one >= 0) add(g, a, b, m); if (one <= 0) add(g, b, a, m); for (const k of [a, b]) deg.set(k, (deg.get(k) ?? 0) + 1); }
  const inn = new Set([...g.values()].flat().map(([k]) => k)); // 端 = 線の先か、一方通行どうしが向かい合って、そこから先へ行けない（そこへ来られない）点
  let ends = [...deg].filter(([k, d]) => d === 1 || !g.has(k) || !inn.has(k)).map(([k]) => k); if (ends.length < 2) { const all = [...P.keys()]; ends = [all[0], all[all.length >> 1]]; } ends = ends.slice(0, 12);
  const pts = ends.map((k) => ({ lat: P.get(k)[0], lon: P.get(k)[1] })); let w;
  try { w = await loadRegionChunks(pts, { fetchFn, base: BASE }); } catch { continue; }
  const N = new Map(w.area.nodes.map((n) => [n.id, n])), G = new Map(), near = pts.map(() => []);
  for (const l of w.area.links) {
    if (l.roadClass === 'expressway' || l.noMotor || l.restrictions?.noEntry) continue;
    const a = N.get(l.from), b = N.get(l.to); if (!a || !b) continue;
    add(G, l.from, l.to, l.lengthM); if (!l.oneway) add(G, l.to, l.from, l.lengthM);
    // shape は平面の座標。点との距離は両端から出した縮尺で緯度・経度に直して測る
    pts.forEach((p, i) => { const r = l.lengthM + 60; if (Math.hypot((a.lon - p.lon) * KX, (a.lat - p.lat) * KY) > r) return; const L = [[a.x, a.y], ...(l.shape ?? []), [b.x, b.y]], px = a.x + (p.lon - a.lon) * 111320 * Math.cos((p.lat * Math.PI) / 180), py = a.y + (p.lat - a.lat) * KY; let s = 0, bd = SNAP, bs = -1; for (let k = 1; k < L.length; k++) { const dx = L[k][0] - L[k - 1][0], dy = L[k][1] - L[k - 1][1], m = Math.hypot(dx, dy); if (m > 0.01) { const t = Math.max(0, Math.min(1, ((px - L[k - 1][0]) * dx + (py - L[k - 1][1]) * dy) / m / m)), d = Math.hypot(px - L[k - 1][0] - dx * t, py - L[k - 1][1] - dy * t); if (d < bd) { bd = d; bs = s + t * m; } } s += m; } if (bs >= 0) near[i].push([l, Math.min(bs, l.lengthM), s]); });
  }
  let worst = null;
  for (let i = 0; i < ends.length; i++) for (let j = 0; j < ends.length; j++) if (i !== j) {
    const d = sp(g, [[ends[i], 0]], new Map([[ends[j], 0]]), 1e5); if (!Number.isFinite(d) || d < 60) continue;
    if (!near[i].length || !near[j].length) { worst ??= { d: Math.round(d), now: null, lone: 1, i, j }; continue; }
    const src = [], dst = new Map(); let same = Infinity;
    for (const [l, s] of near[i]) { src.push([l.to, l.lengthM - s]); if (!l.oneway) src.push([l.from, s]); for (const [k, t] of near[j]) if (k === l && (t >= s || !l.oneway)) same = Math.min(same, Math.abs(t - s)); }
    const put = (n, m) => dst.set(n, Math.min(m, dst.get(n) ?? Infinity)); for (const [l, t] of near[j]) { put(l.from, t); if (!l.oneway) put(l.to, l.lengthM - t); }
    const now = Math.min(same, sp(G, src, dst, MAX)); if (now > d * 1.5 + 300 && (!worst || worst.lone || (now - d) > (worst.now ?? 1e6) - worst.d)) worst = { d: Math.round(d), now: Number.isFinite(now) ? Math.round(now) : null, i, j };
  }
  if (worst) { const o = { pi, ...worst, from: P.get(ends[worst.i]), to: P.get(ends[worst.j]), len: c.reduce((a, s) => a + s[4], 0) }; res.push(o); }
}
fs.writeFileSync(arg('--out'), JSON.stringify(res));
console.log(`${arg('--shard', '')} 見た所 ${Math.ceil(parts.length / sn)}、遠回り ${res.filter((r) => !r.lone).length}、片方の端が元の道から離れている ${res.filter((r) => r.lone).length}`);
