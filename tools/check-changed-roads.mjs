// 公開の前の点検: 前の版から増えた・向きの変わった番号つきの道について、両端のまわりを結ぶ距離を前後で比べ、遠回りになった所を出す（DEC-081）
// 使い方: REGION=<id> node --max-old-space-size=6000 tools/check-changed-roads.mjs --data <前の版の場所> [--shard 0/2] [--out x.json]
//   両端の外側で、前の版にも今の版にもある幹線の交差点を 2 つ選び、上り・下りの最短の距離を比べる（通れない道は使わない。料金のいる道も使わない）
import fs from 'node:fs';
import { loadRegionChunks } from '../app/loader.js';
import { F, ID } from './region.mjs';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const OLD = new URL(`file://${arg('--data')}/`).href, NOW = new URL('../', import.meta.url).href, [si, sn] = arg('--shard', '0/1').split('/').map(Number);
const fetchFn = async (u) => { try { return new Response(fs.readFileSync(new URL(u))); } catch { return new Response('', { status: 404 }); } };
const index = JSON.parse(fs.readFileSync(`data/regions/${ID}/index.json`)), [ox, oy] = index.origin;
// 前後の差し替えの区間を、両端の位置・番号・向きで比べる
const { decodeExpressway } = await import('../prep/expressway.js'), zlib = await import('node:zlib');
const links = (root) => { const D = decodeExpressway(JSON.parse(zlib.gunzipSync(fs.readFileSync(new URL(`${root}data/regions/${ID}-expressway.json.gz`))))), N = D.nodes instanceof Map ? D.nodes : new Map(D.nodes.map((n) => [n.id, n])); return D.links.filter((l) => /^(national|prefectural|major_local|municipal)$/.test(l.roadClass)).map((l) => ({ l, a: N.get(l.from), b: N.get(l.to) })).filter((x) => x.a && x.b); };
const key = (x) => [x.a, x.b].map((n) => `${n.lat.toFixed(4)},${n.lon.toFixed(4)}`).join('>') + (x.l.oneway ? '1' : ''), rev = (x) => key({ ...x, a: x.b, b: x.a });
const A = links(OLD), B = links(NOW), has = (S) => { const s = new Set(S.flatMap((x) => [key(x), ...(x.l.oneway ? [] : [rev(x)])])); return (x) => s.has(key(x)); };
const diff = [...B.filter((x) => !has(A)(x) ) ].length > 5e4 ? [] : (() => { const ha = has(A), hb = has(B); return [...B.filter((x) => !ha(x)), ...A.filter((x) => !hb(x))]; })();
// 続いている変わった区間を 1 つにまとめる
const pos = (n) => `${n.lat.toFixed(4)},${n.lon.toFixed(4)}`, at = new Map(); diff.forEach((x, i) => { for (const n of [x.a, x.b]) (at.get(pos(n)) ?? at.set(pos(n), []).get(pos(n))).push(i); });
const seen = new Set(), groups = [];
diff.forEach((x, i) => { if (seen.has(i)) return; const g = [], q = [i]; seen.add(i); while (q.length) { const j = q.pop(); g.push(diff[j]); for (const n of [diff[j].a, diff[j].b]) for (const k of at.get(pos(n))) if (!seen.has(k)) { seen.add(k); q.push(k); } } groups.push(g); });
const D2 = (a, b) => Math.hypot((a.lon - b.lon) * 91000, (a.lat - b.lat) * 111000), rows = [];
const main = /^(national|prefectural|major_local)$/;
const open = (l) => l.roadClass !== 'expressway' && !l.restrictions?.noEntry;
function reach(net, skip) {
  const max = 3e4, g = new Map(), add = (a, b, m) => (g.get(a) ?? g.set(a, []).get(a)).push([b, m]);
  for (const l of net.area.links) if (open(l) && !skip.has(l.id)) { add(l.from, l.to, l.lengthM); if (!l.oneway) add(l.to, l.from, l.lengthM); }
  return ([a, b]) => { const D = new Map([[a, 0]]), h = [[0, a]]; const up = (i) => { while (i) { const p = (i - 1) >> 1; if (h[p][0] <= h[i][0]) break; [h[p], h[i]] = [h[i], h[p]]; i = p; } }; const down = () => { let i = 0; for (;;) { let c = 2 * i + 1; if (c >= h.length) break; if (c + 1 < h.length && h[c + 1][0] < h[c][0]) c++; if (h[i][0] <= h[c][0]) break; [h[i], h[c]] = [h[c], h[i]]; i = c; } };
    while (h.length) { const [d, n] = h[0], e = h.pop(); if (h.length) { h[0] = e; down(); } if (d > D.get(n)) continue; if (n === b) return d; if (d > max) break; for (const [t, m] of g.get(n) ?? []) if (d + m < (D.get(t) ?? Infinity)) { D.set(t, d + m); h.push([d + m, t]); up(h.length - 1); } } return Infinity; };
}
let n = 0, out = 0;
for (const [gi, g] of groups.entries()) {
  if (gi % sn !== si) continue;
  const ns = g.flatMap((x) => [x.a, x.b]); let p = ns[0], q = ns[0]; for (let k = 0; k < 3; k++) { q = ns.reduce((m, v) => (D2(v, p) > D2(m, p) ? v : m), ns[0]); [p, q] = [q, p]; }
  const pts = [p, q].map(({ lon, lat }) => ({ lon, lat })); let o, w;
  try { o = await loadRegionChunks(pts, { fetchFn, base: OLD }); w = await loadRegionChunks(pts, { fetchFn, base: NOW }); } catch { out++; continue; } // 範囲の外
  const near = (net) => { const s = new Set(); for (const l of net.area.links) if (open(l) && main.test(l.roadClass)) { s.add(l.from); s.add(l.to); } return s; };
  const so = near(o), sw = near(w), N = new Map(w.area.nodes.map((v) => [v.id, v])), both = [...sw].filter((i) => so.has(i) && N.has(i)).map((i) => N.get(i)), c = { lat: (p.lat + q.lat) / 2, lon: (p.lon + q.lon) / 2 };
  const pick = (e, other) => both.filter((v) => { const d = D2(v, e); return d > 40 && d < 900 && D2(v, other) > D2(v, e); }).sort((a, b) => D2(a, e) - D2(a, c) * 0.5 - D2(b, e) + D2(b, c) * 0.5)[0];
  const a = pick(p, q), b = pick(q, p); if (!a || !b || a === b) continue;
  n++; const no = new Set(w.area.links.filter((l) => l.noMotor).map((l) => l.id)), ro = reach(o, no), rw = reach(w, no); // 車が通れない道は、前の版でも使わずに比べる
  for (const [x, y] of [[a, b], [b, a]]) { const u = ro([x.id, y.id]), v = rw([x.id, y.id]); if (v > u * 1.2 + 150) { rows.push({ ref: g[0].l.ref, name: g[0].l.name, from: pos(x), to: pos(y), old: Math.round(u), now: Number.isFinite(v) ? Math.round(v) : null }); console.log(g[0].l.ref ?? '', g[0].l.name ?? '', pos(x), '→', pos(y), `${Math.round(u)} m → ${Math.round(v)} m`); } }
}
if (arg('--out')) fs.writeFileSync(arg('--out'), JSON.stringify(rows));
console.log(`${ID}: 変わった所 ${groups.length}、比べた所 ${n}（範囲の外 ${out}）、遠回りになった向き ${rows.length}`);
