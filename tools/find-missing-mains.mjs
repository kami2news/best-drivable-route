// 番号のある幹線の、抜けている区切りを探して newroads.json に足す（DEC-080）。find-new-roads.mjs の後、gen-expressway.mjs の前に流す
//   find-new-roads.mjs は、20〜40 m 以内にどんな道でもあれば「ある」とみるので、住宅地を通るバイパスが横の細い道に隠れて抜けていた（国道 3 号 博多バイパスなど）。
//   ここでは、OpenStreetMap の番号つきの道（trunk〜secondary）を 15 m ごとに見て、同じ向きに走れる線が
//   「幹線なら 25 m 以内、ほかの道なら 10 m 以内」にない区切りを拾い、つながりのよい所（既存の線に着く点）まで延ばす
// 使い方: REGION=<id> node --max-old-space-size=9000 tools/find-missing-mains.mjs <市区町村の境の GeoJSON（国土数値情報 N03）> [--dry] [--list] [--plain] [--out x.json]
//   --plain: 番号のない幹線（市道の大通り・連絡路など）を見る。--out: newroads.json には足さず、見つけた物を書き出す。missing-detour.mjs で遠回りになる所だけに絞ってから add-plain-roads.mjs で足す（DEC-082）
import fs from 'node:fs';
import zlib from 'node:zlib';
import { readChunk } from './chunk-io.mjs';
import { DIR, F, ID, EVAL } from './region.mjs';

const MIN_M = 60, GAP_M = 60, CELL = 40, DRY = process.argv.includes('--dry'), LIST = process.argv.includes('--list'), PLAIN = process.argv.includes('--plain'), OUT = process.argv.includes('--out') ? process.argv[process.argv.indexOf('--out') + 1] : null;
const osm = JSON.parse(zlib.gunzipSync(fs.readFileSync(F('osmroads.json.gz')))), index = JSON.parse(fs.readFileSync(`${DIR}/index.json`)), nr = JSON.parse(fs.readFileSync(F('newroads.json')));
const [L0, A0] = osm.meta.base, K = osm.meta.scale, [ox, oy] = index.origin, mx = 111320 * Math.cos((oy * Math.PI) / 180), my = 111320;
const tile = (x, y, z = index.z) => { const lon = ox + x / mx, lat = oy + y / my, n = 2 ** z, r = (lat * Math.PI) / 180; return `${Math.floor(((lon + 180) / 360) * n)}-${Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n)}`; };
// 範囲: その都市圏の都府県（県境の外には元の道路中心線がない）。市区町村の多角形を格子で引く
const PREF = ID === 'shutoken' ? /^(08|09|1[0-4])/ : ID === 'kansai' ? /^(2[5-9]|30)/ : EVAL.prefs, rows = new Map();
for (const f of JSON.parse(fs.readFileSync(process.argv[2])).features) {
  if (!PREF.test(f.id ?? f.properties.N03_007)) continue;
  const g = f.geometry;
  for (const poly of g.type === 'Polygon' ? [g.coordinates] : g.coordinates) for (const s of poly) for (let i = 1; i < s.length; i++) { const e = [s[i - 1], s[i]]; for (let r = Math.floor(Math.min(e[0][1], e[1][1]) * 100); r <= Math.floor(Math.max(e[0][1], e[1][1]) * 100); r++) (rows.get(r) ?? rows.set(r, []).get(r)).push(e); }
}
const inside = (lon, lat) => { let c = false; for (const [[x1, y1], [x2, y2]] of rows.get(Math.floor(lat * 100)) ?? []) if (y1 > lat !== y2 > lat && lon < ((x2 - x1) * (lat - y1)) / (y2 - y1) + x1) c = !c; return c; }; // 隣どうしの境は 2 回またぐので、内側のまま

// ---- いまの線。すでに足すことにした新しい道も「ある」とみる
const have = new Set(index.chunks), want = new Map(), ways = [], old = new Map(nr.ways);
osm.ways.forEach((w, i) => {
  const p = []; let x = 0, y = 0; for (let k = 0; k < w[9].length; k += 2) { x += w[9][k]; y += w[9][k + 1]; p.push([(L0 + x / K - ox) * mx, (A0 + y / K - oy) * my]); }
  ways.push({ i, w, p, on: old.get(i) ?? [], ok: !w[7] && (PLAIN ? /^(trunk|primary|secondary|tertiary)(_link)?$/.test(w[0]) && !(/^(trunk|primary|secondary)$/.test(w[0]) && /\d/.test(w[1] ?? '')) : /^(trunk|primary|secondary)$/.test(w[0]) && /\d/.test(w[1] ?? '')) });
});
for (const o of ways) { if (!o.ok) continue; const m = o.p[o.p.length >> 1]; o.ok = inside(ox + m[0] / mx, oy + m[1] / my); if (o.ok) for (const q of o.p) want.set(tile(q[0], q[1]), 1); }
const G = new Map();
const put = (p, one, main, base = true) => { for (let i = 1; i < p.length; i++) { const [u, v] = [p[i - 1], p[i]], m = Math.hypot(v[0] - u[0], v[1] - u[1]); if (m < 0.3) continue; const s = { u, m, c: [(v[0] - u[0]) / m, (v[1] - u[1]) / m], one, r: main ? 25 : 10, base }, n = Math.ceil(m / 20); for (let t = 0; t <= n; t++) { const k = `${Math.floor((u[0] + ((v[0] - u[0]) * t) / n) / CELL)},${Math.floor((u[1] + ((v[1] - u[1]) * t) / n) / CELL)}`; (G.get(k) ?? G.set(k, new Set()).get(k)).add(s); } } };
for (const t of want.keys()) if (have.has(t)) { const c = readChunk(`${DIR}/c/${t}.json.gz`), nd = new Map(c.nodes.map((n) => [n.id, n])); for (const l of c.links) { const a = nd.get(l.from), b = nd.get(l.to); if (a && b && !l.noMotor) put([[a.x, a.y], ...(l.shape ?? []), [b.x, b.y]], !!l.oneway, l.roadClass !== 'residential'); } }
for (const o of ways) for (const [a, b] of o.on) { const p = o.p.slice(a, b + 1); put(o.w[5] < 0 ? p.reverse() : p, !!o.w[5], true, false); }
const near = (q, c, one) => { const cx = Math.floor(q[0] / CELL), cy = Math.floor(q[1] / CELL); for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (const s of G.get(`${cx + i},${cy + j}`) ?? []) { const co = s.c[0] * c[0] + s.c[1] * c[1]; if (Math.abs(co) < 0.7 || (one && s.one && co < 0)) continue; const f = Math.max(0, Math.min(s.m, (q[0] - s.u[0]) * s.c[0] + (q[1] - s.u[1]) * s.c[1])); if (Math.hypot(q[0] - s.u[0] - f * s.c[0], q[1] - s.u[1] - f * s.c[1]) <= s.r) return true; } return false; };
/** 続きとしてつなげる幹線が、15 m 以内に同じ向きで（一方通行なら走れる向きで）あるか */
const joins = (q, c, one) => { const cx = Math.floor(q[0] / CELL), cy = Math.floor(q[1] / CELL); for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (const s of G.get(`${cx + i},${cy + j}`) ?? []) { if (s.r < 25 || !s.base) continue; const co = s.c[0] * c[0] + s.c[1] * c[1]; if (Math.abs(co) < 0.7 || (one && s.one && co < 0)) continue; const f = Math.max(0, Math.min(s.m, (q[0] - s.u[0]) * s.c[0] + (q[1] - s.u[1]) * s.c[1])); if (Math.hypot(q[0] - s.u[0] - f * s.c[0], q[1] - s.u[1] - f * s.c[1]) <= 15) return true; } return false; };

// ---- 抜けている区切り。道をまたいで続きを数える
const key = (q) => `${Math.round(q[0])},${Math.round(q[1])}`, at = new Map(), seg = new Map(); // 点 → 区切り
for (const o of ways) { if (!o.ok) continue; const sg = o.w[5] < 0 ? -1 : 1; for (let k = 1; k < o.p.length; k++) { const [u, v] = [o.p[k - 1], o.p[k]], m = Math.hypot(v[0] - u[0], v[1] - u[1]), c = [((v[0] - u[0]) / (m || 1)) * sg, ((v[1] - u[1]) / (m || 1)) * sg], n = Math.max(1, Math.round(m / 15)), tl = tile(u[0], u[1]); let bad = 0; for (let t = 0; t < n; t++) if (!near([u[0] + (v[0] - u[0]) * ((t + 0.5) / n), u[1] + (v[1] - u[1]) * ((t + 0.5) / n)], c, !!o.w[5])) bad++; const s = { o, k, u, v, m, miss: have.has(tl) && bad > n / 2, ref: PLAIN ? '' : `${o.w[1]}`.split(';')[0] }; s.c = c; seg.set(`${o.i}:${k}`, s); for (const q of [u, v]) (at.get(key(q)) ?? at.set(key(q), []).get(key(q))).push(s); } }
const taken = new Set(), next = (s, q) => at.get(key(q)).filter((x) => x !== s && x.ref === s.ref && !!x.o.w[5] === !!s.o.w[5]);
/** 続きの道（一方通行かどうかは問わない）・前から足してある区切りか */
const on = (s, q) => at.get(key(q)).filter((x) => x !== s && x.ref === s.ref), isOld = (s) => s.o.on.some(([a, b]) => s.k > a && s.k <= b);
let n = 0, km = 0; const parts = [], out = [], seen = new Set(), far = (s, q) => (key(s.u) === key(q) ? s.v : s.u);
const bridge = (s, q) => { const path = []; let L = 0, x = s, p = q; for (let i = 0; i < 20; i++) { const c = next(x, p).filter((y) => !path.includes(y) && y !== s); if (!c.length) return null; const m = c.find((y) => y.miss); if (m) return { path, m }; x = c[0]; path.push(x); L += x.m; if (L > GAP_M) return null; p = far(x, p); } return null; };
for (const s0 of seg.values()) {
  if (!s0.miss || seen.has(s0)) continue;
  const comp = new Set([s0]), q = [s0]; seen.add(s0);
  while (q.length) { const s = q.pop(); for (const e of [s.u, s.v]) { const b = next(s, e).filter((x) => x.miss); const j = b.length ? { path: [], m: null } : bridge(s, e); for (const x of j ? [...b, ...j.path, ...(j.m ? [j.m] : [])] : []) if (!comp.has(x)) { comp.add(x); if (x.miss && !seen.has(x)) { seen.add(x); q.push(x); } } } }
  const L = [...comp].reduce((a, s) => a + (s.miss ? s.m : 0), 0); if (L < MIN_M) continue;
  // 続きとしてつなげる幹線に着くまで（500 m まで）延ばす。横切る細い道では止めない
  // 前から足してある新しい道には、線の点どうしでつながる所まで延ばす（近くを通るだけではつながらない）。一方通行に分かれる所では、両方に延ばす
  for (const s of [...comp]) for (const e of [s.u, s.v]) {
    const q = [[s, e, 0]], add = [];
    if (on(s, e).some((x) => comp.has(x) || isOld(x))) continue;
    while (q.length) { const [x, p, d] = q.pop(); if (joins(p, x.c, !!x.o.w[5]) || (x !== s && on(x, p).some((y) => isOld(y) || (comp.has(y) && y !== s)))) continue; if (d > 500) continue; for (const y of on(x, p)) if (!comp.has(y) && !add.includes(y)) { add.push(y); q.push([y, far(y, p), d + y.m]); } }
    for (const y of add) comp.add(y);
  }
  n++; km += L / 1000; for (const s of comp) taken.add(s);
  parts.push([...comp]);
  out.push([s0.ref || s0.o.w[0], s0.o.w[2] ?? '', Math.round(L), !!s0.o.w[5], (oy + s0.u[1] / my).toFixed(5) + ',' + (ox + s0.u[0] / mx).toFixed(5)]);
}
console.log(`${ID}: 抜けている幹線 ${n} 続き・${km.toFixed(1)} km`);
if (LIST) for (const r of out.sort((a, b) => b[2] - a[2])) console.log(...r);
if (OUT) { const ll = (p) => [+(oy + p[1] / my).toFixed(6), +(ox + p[0] / mx).toFixed(6)]; fs.writeFileSync(OUT, JSON.stringify(parts.map((c) => c.map((s) => [s.o.i, s.k, ll(s.u), ll(s.v), Math.round(s.m), s.o.w[5], s.miss ? 1 : 0])))); process.exit(0); }
const add = new Map(); for (const s of taken) (add.get(s.o.i) ?? add.set(s.o.i, new Set()).get(s.o.i)).add(s.k);
for (const [i, ks] of add) { for (const [a, b] of old.get(i) ?? []) for (let k = a + 1; k <= b; k++) ks.add(k); const k = [...ks].sort((a, b) => a - b), r = []; for (let j = 0; j < k.length;) { let e = j; while (e + 1 < k.length && k[e + 1] === k[e] + 1) e++; r.push([k[j] - 1, k[e]]); j = e + 1; } old.set(i, r); }
if (!DRY) fs.writeFileSync(F('newroads.json'), JSON.stringify({ ...nr, ways: [...old].sort((a, b) => a[0] - b[0]) }));
