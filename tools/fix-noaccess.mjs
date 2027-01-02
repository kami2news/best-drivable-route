// 車が通れない印（OpenStreetMap の motor_vehicle=no・access=no など）の付いた番号つきの道を、足した道からは外し、元の道には「通れない」の印を付ける（DEC-081）
// 使い方: REGION=<id> node --max-old-space-size=6000 tools/fix-noaccess.mjs [--dry] [--list]。gen-expressway.mjs の前に流す
//   block: true は、時間の条件つきなどで、終日通らない側に倒すと決めた道
//   入力は data/eval/noaccess-<id>.json の ways: [{ id, tags, geom: [[lon, lat], …] }]。いちばん細かいタグ（motorcar → motor_vehicle → vehicle → access）が no・private のものだけを入れておく
import fs from 'node:fs';
import zlib from 'node:zlib';
import { readChunk, writeChunk } from './chunk-io.mjs';
import { DIR, F, ID } from './region.mjs';

const { date: DATE, ways: src } = JSON.parse(fs.readFileSync(`data/eval/noaccess-${ID}.json`)), DRY = process.argv.includes('--dry'), LIST = process.argv.includes('--list'), FAR = 15, CELL = 30;
const NO = /^(no|private|forestry|agricultural)$/;
// 建設中・計画・歩道は、開通済みの車道のすぐ横や真上に重なることが多いので使わない
const banned = (t) => { const v = t.motorcar ?? t.motor_vehicle ?? t.vehicle ?? t.access; return !!v && NO.test(v) && /^(trunk|primary|secondary|tertiary)/.test(t.highway); };
const osm = JSON.parse(zlib.gunzipSync(fs.readFileSync(F('osmroads.json.gz')))), index = JSON.parse(fs.readFileSync(`${DIR}/index.json`)), nr = JSON.parse(fs.readFileSync(F('newroads.json')));
const [L0, A0] = osm.meta.base, K = osm.meta.scale, [ox, oy] = index.origin, mx = 111320 * Math.cos((oy * Math.PI) / 180), my = 111320;
const tile = (x, y, z = index.z) => { const lon = ox + x / mx, lat = oy + y / my, n = 2 ** z, r = (lat * Math.PI) / 180; return `${Math.floor(((lon + 180) / 360) * n)}-${Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n)}`; };
const ban = src.filter((w) => w.block || banned(w.tags)), P = (w) => w.geom.map(([x, y]) => [(x - ox) * mx, (y - oy) * my]);

// ---- 印の付いた道の点（1 m の精度）→ 同じ線の道を、手元の OpenStreetMap から探す
const pts = new Map(); ban.forEach((w, j) => { for (const [x, y] of P(w)) for (const a of [0, 1]) for (const b of [0, 1]) { const k = `${Math.floor(x / 2) + a},${Math.floor(y / 2) + b}`; (pts.get(k) ?? pts.set(k, new Set()).get(k)).add(j); } });
const wayPts = (w) => { const p = []; let x = 0, y = 0; for (let k = 0; k < w[9].length; k += 2) { x += w[9][k]; y += w[9][k + 1]; p.push([(L0 + x / K - ox) * mx, (A0 + y / K - oy) * my]); } return p; };
const G = new Map(), put = (p, bad) => { for (let i = 1; i < p.length; i++) { const [u, v] = [p[i - 1], p[i]], m = Math.hypot(v[0] - u[0], v[1] - u[1]); if (m < 0.1) continue; const s = { u, m, c: [(v[0] - u[0]) / m, (v[1] - u[1]) / m], bad }; for (let d = 0; ; d += 15) { const e = Math.min(d, m), k = `${Math.floor((u[0] + s.c[0] * e) / CELL)},${Math.floor((u[1] + s.c[1] * e) / CELL)}`; const a = G.get(k) ?? G.set(k, []).get(k); if (a.at(-1) !== s) a.push(s); if (d >= m) break; } } };
const bbox = new Set(); for (const w of ban) for (const [x, y] of P(w)) for (const a of [-60, 0, 60]) for (const b of [-60, 0, 60]) bbox.add(`${Math.floor((x + a) / 500)},${Math.floor((y + b) / 500)}`);
const bad = new Set();
// 点が動いている道は、同じ番号の印の付いた線から 12 m 以内を 8 割より多く通るものを、同じ道とみる
const cells = new Set(), walk = (p, f) => { for (let i = 1; i < p.length; i++) { const [a, b] = [p[i - 1], p[i]], m = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 4)); for (let k = 0; k <= m; k++) f(Math.round((a[0] + ((b[0] - a[0]) * k) / m) / 8), Math.round((a[1] + ((b[1] - a[1]) * k) / m) / 8)); } };
for (const w of ban) if (w.tags.ref) walk(P(w), (x, y) => { for (const r of w.tags.ref.split(';')) for (const a of [-1, 0, 1]) for (const b of [-1, 0, 1]) cells.add(`${r}|${x + a},${y + b}`); });
const along = (w, p) => String(w[1] ?? '').split(';').some((r) => { if (!r) return false; let t = 0, n = 0; walk(p, (x, y) => { t++; if (cells.has(`${r}|${x},${y}`)) n++; }); return t > 0 && n >= t * 0.8; });
osm.ways.forEach((w, i) => {
  if (/^motorway/.test(w[0])) return;
  const p = wayPts(w), n = new Map();
  for (const [x, y] of p) for (const j of pts.get(`${Math.floor(x / 2) + 0},${Math.floor(y / 2) + 0}`) ?? []) n.set(j, (n.get(j) ?? 0) + 1);
  const hit = [...n].some(([j, c]) => c >= Math.max(2, p.length * 0.8) && (!w[1] || !ban[j].tags.ref || String(w[1]).split(';').some((r) => ban[j].tags.ref.split(';').includes(r))));
  if (hit || along(w, p)) bad.add(i); else if (p.some(([x, y]) => bbox.has(`${Math.floor(x / 500)},${Math.floor(y / 500)}`))) put(p, null);
});
for (const w of ban) put(P(w), w);
const segM = (p, a, b) => { let m = 0; for (let k = a + 1; k <= b; k++) m += Math.hypot(p[k][0] - p[k - 1][0], p[k][1] - p[k - 1][1]); return m; };
// ---- 足した道から外す
// 線の分け方が違って同じ道と分からなかったものも、区切りごとに見て、印の付いた線に 3 m 以内で重なる所を外す（DEC-083）
const same = (w, j) => { const a = `${w[1] ?? ''}`.split(';').filter(Boolean), b = (ban[j].tags.ref ?? '').split(';').filter(Boolean); return !a.length || !b.length || a.some((r) => b.includes(r)); };
const B3 = new Map(); ban.forEach((w, j) => { const p = P(w); for (let i = 1; i < p.length; i++) { const [u, v] = [p[i - 1], p[i]], m = Math.hypot(v[0] - u[0], v[1] - u[1]); if (m < 0.1) continue; const s = { u, m, c: [(v[0] - u[0]) / m, (v[1] - u[1]) / m], j }; for (let d = 0; ; d += 10) { const e = Math.min(d, m), k = `${Math.floor((u[0] + s.c[0] * e) / 20)},${Math.floor((u[1] + s.c[1] * e) / 20)}`; const g = B3.get(k) ?? B3.set(k, []).get(k); if (g.at(-1) !== s) g.push(s); if (d >= m) break; } } });
const onBan = (w, q, c) => { const cx = Math.floor(q[0] / 20), cy = Math.floor(q[1] / 20); for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (const s of B3.get(`${cx + i},${cy + j}`) ?? []) { if (Math.abs(s.c[0] * c[0] + s.c[1] * c[1]) < 0.9 || !same(w, s.j)) continue; const t = Math.max(0, Math.min(s.m, (q[0] - s.u[0]) * s.c[0] + (q[1] - s.u[1]) * s.c[1])); if (Math.hypot(s.u[0] + s.c[0] * t - q[0], s.u[1] + s.c[1] * t - q[1]) <= 3) return true; } return false; };
const segBan = (w, u, v) => { if (w[1]) return false; // 番号つきの道は along で見ている
  const m = Math.hypot(v[0] - u[0], v[1] - u[1]); if (m < 0.1) return false; const c = [(v[0] - u[0]) / m, (v[1] - u[1]) / m], n = Math.max(1, Math.round(m / 5)); let k = 0; for (let t = 0; t < n; t++) if (onBan(w, [u[0] + (c[0] * m * (t + 0.5)) / n, u[1] + (c[1] * m * (t + 0.5)) / n], c)) k++; return k >= n * 0.8; };
let cut = 0, cutM = 0; const ways = [];
for (const [i, r0] of nr.ways) {
  const r = r0;
  if (!bad.has(i)) {
    const p = wayPts(osm.ways[i]), keep = []; let lost = 0;
    for (const [a, b] of r0) { let st = null; for (let k = a + 1; k <= b; k++) { if (segBan(osm.ways[i], p[k - 1], p[k])) { lost += segM(p, k - 1, k); if (st !== null) keep.push([st, k - 1]); st = null; } else st ??= k - 1; } if (st !== null) keep.push([st, b]); }
    if (lost > 5) { cut++; cutM += lost; if (LIST) console.log('足した道の一部', osm.ways[i][1], osm.ways[i][2], `${Math.round(lost)} m`, `${(oy + p[p.length >> 1][1] / my).toFixed(5)},${(ox + p[p.length >> 1][0] / mx).toFixed(5)}`); if (keep.length) ways.push([i, keep]); } else ways.push([i, r0]);
    continue;
  }
  const p = wayPts(osm.ways[i]), m = r.reduce((v, [a, b]) => v + segM(p, a, b), 0); cut++; cutM += m; if (LIST) console.log('足した道', osm.ways[i][1], osm.ways[i][2], `${Math.round(m)} m`, `${(oy + p[p.length >> 1][1] / my).toFixed(5)},${(ox + p[p.length >> 1][0] / mx).toFixed(5)}`); }
// ---- 元の道: 線のそばで、向きがそろういちばん近い道が、印の付いた道のときだけ
const near = (q, c) => { const cx = Math.floor(q[0] / CELL), cy = Math.floor(q[1] / CELL); let d = FAR, r; for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (const s of G.get(`${cx + i},${cy + j}`) ?? []) { if (Math.abs(s.c[0] * c[0] + s.c[1] * c[1]) < 0.85) continue; const t = Math.max(0, Math.min(s.m, (q[0] - s.u[0]) * s.c[0] + (q[1] - s.u[1]) * s.c[1])), e = Math.hypot(s.u[0] + s.c[0] * t - q[0], s.u[1] + s.c[1] * t - q[1]); if (e < d) { d = e; r = s; } } return r; };
const want = new Set(); for (const w of ban) for (const [x, y] of P(w)) want.add(tile(x, y));
const hit = new Map();
for (const t of want) {
  if (!fs.existsSync(`${DIR}/c/${t}.json.gz`)) continue;
  const c = readChunk(`${DIR}/c/${t}.json.gz`), nd = new Map(c.nodes.map((n) => [n.id, n]));
  for (const l of c.links) {
    const a = nd.get(l.from), b = nd.get(l.to); if (!a || !b || l.roadClass === 'expressway' || hit.has(l.id)) continue;
    const p = [[a.x, a.y], ...(l.shape ?? []), [b.x, b.y]]; let n = 0, k = 0, w = null;
    for (let i = 1; i < p.length; i++) { const [u, v] = [p[i - 1], p[i]], m = Math.hypot(v[0] - u[0], v[1] - u[1]); if (m < 0.1) continue; const d = [(v[0] - u[0]) / m, (v[1] - u[1]) / m]; for (let e = Math.min(4, m / 2); e < m; e += 8) { n++; const s = near([u[0] + d[0] * e, u[1] + d[1] * e], d); if (s?.bad) { k++; w = s.bad; } } }
    if (!n || k < n * 0.8) continue;
    hit.set(l.id, w); if (LIST) console.log('元の道', l.roadClass, l.ref ?? '', l.name ?? '', `${Math.round(l.lengthM)} m`, `${a.lat.toFixed(5)},${a.lon.toFixed(5)}`, `OSM ${w.id}`, JSON.stringify(w.tags), l.restrictions?.noEntry ? '（前から通れない）' : '');
  }
}
let km = 0; const done = new Set();
for (const k of ['c', 'm']) for (const t of fs.readdirSync(`${DIR}/${k}`)) {
  if (k === 'c' && !want.has(t.replace('.json.gz', ''))) continue;
  const f = `${DIR}/${k}/${t}`, c = readChunk(f); let h = 0;
  for (const l of c.links) { if (!hit.has(l.id) || l.restrictions?.noEntry) continue; h++; l.restrictions = { ...l.restrictions, noEntry: true }; l.noMotor = true; l.regulations = [...(l.regulations ?? []), { kind: '車両通行禁止', source: 'OSM', date: DATE, windows: null }]; if (!done.has(l.id)) { done.add(l.id); km += l.lengthM / 1000; } }
  if (h && !DRY) writeChunk(f, c);
}
if (!DRY) fs.writeFileSync(F('newroads.json'), JSON.stringify({ ...nr, ways }));
console.log(`${ID}: 印の付いた道 ${ban.length}（手元の OSM に ${bad.size}）、足した道から外した ${cut} 本・${(cutM / 1000).toFixed(1)} km、元の道で通れなくした ${done.size} 区間・${km.toFixed(1)} km`);
