// 全国の高速道路（自動車専用道路）のデータを作る（DEC-039）。都市圏をまたぐ経路で、都市圏の外の高速道路に使う。
// 使い方: python3 tools/osm-extract.py japan /tmp/metro/japan.json <pbf…> のあと
//   node --max-old-space-size=8000 tools/gen-japan-expressway.mjs /tmp/metro/japan.json [ほかの Overpass JSON…]
//   → data/regions/japan-expressway.json.gz（形は prep/expressway.js の decodeExpressway と同じ。cover は、その区間が入っている都市圏の印）
//  - 都市圏の差し替えデータ（<id>-expressway.json.gz）と同じ道は cover に印を付け、その都市圏を読むときは使わない
//  - 節の ID は経緯度から作るので、都市圏の端の節とそのままつながる
import fs from 'node:fs';
import zlib from 'node:zlib';
import { REGIONS } from '../app/regions.js';
import { tollSysOf, spreadTollSys } from './toll-sys.mjs';

const K = 1e5, gunz = (f) => JSON.parse(zlib.gunzipSync(fs.readFileSync(f)));
const ways = [], ids = new Set();
let date = null;
for (const f of process.argv.slice(2)) {
  const j = JSON.parse(fs.readFileSync(f));
  date ??= j.osm3s?.timestamp_osm_base?.slice(0, 10) || null;
  for (const e of j.elements) {
    if (e.type !== 'way' || ids.has(e.id) || !(e.geometry?.length > 1)) continue;
    ids.add(e.id);
    const t = e.tags;
    ways.push({ highway: t.highway, ref: t.ref ?? null, name: t.name ?? null, lanes: Number(t.lanes) || null, maxspeed: t.maxspeed ?? null, toll: t.toll === 'yes',
      oneway: /^(yes|1|true)$/.test(t.oneway ?? '') ? 1 : /^(-1|reverse)$/.test(t.oneway ?? '') ? -1 : (t.highway === 'motorway' || t.junction === 'roundabout') && t.oneway !== 'no' ? 1 : 0,
      structure: t.tunnel && t.tunnel !== 'no' ? 2 : t.bridge && t.bridge !== 'no' ? 1 : 0,
      p: e.geometry.map((g) => [Math.round(g.lon * K), Math.round(g.lat * K)]) });
  }
}
const key = (q) => q[0] * 1e7 + q[1];
const origin = [136, 36], mLat = 111320, mLonAt = (y) => 111320 * Math.cos(((y / K) * Math.PI) / 180);
const lenOf = (p) => { let s = 0; for (let i = 1; i < p.length; i++) s += Math.hypot(((p[i][0] - p[i - 1][0]) / K) * mLonAt(p[i][1]), ((p[i][1] - p[i - 1][1]) / K) * mLat); return s; };

// ---- 料金の体系
for (const w of ways) { const m = w.p[w.p.length >> 1]; w.sys = tollSysOf({ ...w, lon: m[0] / K, lat: m[1] / K }); }
const use = new Map();
for (const w of ways) w.p.forEach((q, k) => { const e = use.get(key(q)) ?? use.set(key(q), [0, false]).get(key(q)); e[0]++; if (k === 0 || k === w.p.length - 1) e[1] = true; });
const isNode = (q) => { const e = use.get(key(q)); return e[1] || e[0] > 1; };
spreadTollSys(ways, (w) => w.p.filter(isNode).map(key));

// ---- 都市圏の差し替えデータに入っている道か
const ready = REGIONS.filter((r) => fs.existsSync(`data/regions/${r.id}-osmroads.json.gz`));
const cov = new Map(), tx = (x) => Math.floor(((x / K + 180) / 360) * 4096), ty = (y) => { const r = ((y / K) * Math.PI) / 180; return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 4096); };
ready.forEach((r, bit) => {
  const o = gunz(`data/regions/${r.id}-osmroads.json.gz`), X0 = Math.round(o.meta.base[0] * K), Y0 = Math.round(o.meta.base[1] * K);
  for (const w of o.ways) {
    // gen-expressway.mjs が高速道路とみる道（motorway と有料の国道級）。それに続く連絡路は下の trunk の見方で扱う
    if (!/^motorway/.test(w[0]) && !(/^trunk/.test(w[0]) && (w[7] || /横浜新道|小田原厚木道路/.test(w[2] ?? '')))) continue;
    let x = X0, y = Y0;
    for (let k = 0; k < w[9].length; k += 2) { x += w[9][k]; y += w[9][k + 1]; const q = x * 1e7 + y; cov.set(q, (cov.get(q) ?? 0) | (1 << bit)); }
  }
});
const coverOf = (w) => {
  let m = w.p.reduce((s, q) => s & (cov.get(key(q)) ?? 0), ~0) & ((1 << ready.length) - 1);
  // 国道級の自動車専用道路は、都市圏の中では一般道のデータにある
  if (!/^motorway/.test(w.highway)) { const q = w.p[w.p.length >> 1], b = `${tx(q[0])}-${ty(q[1])}`; ready.forEach((r, bit) => { if (r.blocks.has(b)) m |= 1 << bit; }); }
  return m;
};

// ---- 区切って書く
const segs = [];
for (const w of ways) {
  w.cover = coverOf(w);
  let s = 0;
  for (let k = 1; k < w.p.length; k++) if (k === w.p.length - 1 || isNode(w.p[k])) {
    const p = w.p.slice(s, k + 1);
    s = k;
    if (key(p[0]) === key(p.at(-1)) && p.length <= 3) continue;
    segs.push([w, (w.oneway || 1) > 0 ? p : [...p].reverse()]);
    if (!w.oneway) segs.push([w, [...p].reverse()]);
  }
}
/** 折れ線の間引き（1.5 m までのずれ） */
function simplify(p) {
  if (p.length < 3) return p;
  const X = (q) => (q[0] / K) * mLonAt(p[0][1]), Y = (q) => (q[1] / K) * mLat, keep = new Uint8Array(p.length), st = [[0, p.length - 1]];
  keep[0] = keep[p.length - 1] = 1;
  while (st.length) {
    const [a, b] = st.pop(), ax = X(p[a]), ay = Y(p[a]), dx = X(p[b]) - ax, dy = Y(p[b]) - ay, L = Math.hypot(dx, dy) || 1;
    let bd = 1.5, bi = -1;
    for (let i = a + 1; i < b; i++) { const d = Math.abs((X(p[i]) - ax) * dy - (Y(p[i]) - ay) * dx) / L; if (d > bd) { bd = d; bi = i; } }
    if (bi > 0) { keep[bi] = 1; st.push([a, bi], [bi, b]); }
  }
  return p.filter((_, i) => keep[i]);
}
const B = [122, 24], X0 = B[0] * K, Y0 = B[1] * K, strings = [], strIdx = new Map(), nodes = [], nodeIdx = new Map(), links = [], cover = [];
const str = (s) => { if (s == null) return -1; if (!strIdx.has(s)) { strIdx.set(s, strings.length); strings.push(s); } return strIdx.get(s); };
const nodeOf = (q) => { const k = key(q); if (!nodeIdx.has(k)) { nodeIdx.set(k, nodes.length); nodes.push(['h', q[0] - X0, q[1] - Y0]); } return nodeIdx.get(k); };
let km = 0;
const kmOf = {};
for (const [w, p] of segs) {
  const a = nodeOf(p[0]), b = nodeOf(p.at(-1));
  if (a === b) continue;
  const ramp = /_link$/.test(w.highway), m = /^(\d{2,3})/.exec(w.maxspeed ?? ''), sp = m && +m[1] >= 20 && +m[1] <= 120 ? +m[1] : null;
  const city = /^(shutoko|hanshin|nagoyaExp|fukuokaExp|kitakyushuExp)$/.test(w.sys ?? '');
  const speed = sp ?? (ramp ? 40 : city ? 60 : /^motorway/.test(w.highway) ? (w.oneway ? 80 : 70) : 60);
  const name = w.name ? w.name.split(';')[0].replace(/\s*[（(][^）)]*[A-Za-z][^）)]*[）)]\s*$/, '').trim() : null;
  const ref = w.ref ? w.ref.split(/[;,]/).map((s) => s.trim()).find((s) => /^[A-Z]+\d*[A-Z]?$/.test(s) || city) ?? w.ref.split(/[;,]/).map((s) => (/^\d+$/.test(s.trim()) ? `国道${s.trim()}号` : s.trim()))[0] : null;
  const d = [];
  let [, x, y] = nodes[a];
  for (const q of simplify(p).slice(1, -1)) { d.push(q[0] - X0 - x, q[1] - Y0 - y); x = q[0] - X0; y = q[1] - Y0; }
  links.push([a, b, ramp ? 1 : 0, str(name), str(ref), speed, sp ? 1 : 0, w.lanes ?? 0, str(w.sys), w.structure, d]);
  cover.push(w.cover);
  const L = lenOf(p) / 1000;
  km += L; kmOf[w.sys] = (kmOf[w.sys] ?? 0) + L;
}
const out = { meta: { source: '© OpenStreetMap contributors（ODbL）', date, base: B, scale: K, origin, regions: ready.map((r) => r.id) }, strings, nodes, links, cover, drop: [], splits: {} };
fs.writeFileSync('data/regions/japan-expressway.json.gz', zlib.gzipSync(JSON.stringify(out), { level: 9 }));
console.log(`道 ${ways.length}・区間 ${links.length}（片道の延べ ${km.toFixed(0)} km）・節 ${nodes.length}・${(fs.statSync('data/regions/japan-expressway.json.gz').size / 1024).toFixed(0)} KB`);
console.log('体系ごとの km', Object.fromEntries(Object.entries(kmOf).map(([k, v]) => [k, Math.round(v)])));
ready.forEach((r, bit) => console.log(r.id, '入っている区間', cover.filter((m) => m & (1 << bit)).length));
