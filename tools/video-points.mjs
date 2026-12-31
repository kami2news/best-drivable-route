// 車載動画の「いつ・どこを通ったか」（data/eval/videos.txt）に座標を付ける（DEC-037）。
// 使い方: node --max-old-space-size=8000 tools/video-points.mjs <muni.json> [names.json]（都市圏は環境変数 REGION） → data/eval/video-points.json
//   muni.json: 市区町村の境界（tools/gen-traffic.mjs と同じもの）。names.json: OSM の名前のある信号・IC（Overpass の出力）
// 交わる道の点は、道路網の中で 2 つの番号の道が 45 m 以内に来る所。市区町村に入った点は、その道が境を越える所。
// 同じ名前の点がいくつもあるときは、動画の時刻の順に無理のない速さ（直線で時速 6〜60 km）でつながる組を選ぶ。選べない点は使わない
import fs from 'node:fs';
import { readChunk } from './chunk-io.mjs';
import { ID, DIR, EVAL } from './region.mjs';

const [muniFile, nameFile] = process.argv.slice(2), MDIR = `${DIR}/m/`;
const KX = 90600, KY = 111000, dist = (a, b) => Math.hypot((a[0] - b[0]) * KX, (a[1] - b[1]) * KY);
/** 信号待ちが残っている（w: kept）か、分からない（x: unknown）動画の印 */
const waitOf = (rest) => (/(^|;)w(;|$)/.test(rest) ? 'kept' : /(^|;)x(;|$)/.test(rest) ? 'unknown' : null);
const rows = fs.readFileSync(EVAL.videos, 'utf8').split('\n').filter((l) => l && l[0] !== '#').map((l) => { const [id, author, road, rest] = l.split('|'); return { id, author, road, ...(waitOf(rest) ? { wait: waitOf(rest) } : {}), pts: rest.split(';').filter((x) => !/^[mwx]$/.test(x)).map((x) => x.split(',')), muni: rest.startsWith('m;') }; });
const refs = new Map(), edges = new Map(), used = new Set(rows.flatMap((r) => [r.road, ...(r.road[0] === 'h' || r.muni ? [] : r.pts.map((p) => p[1]))]));
const byName = [...used].filter((k) => k[0] === '@').map((k) => [k, new RegExp(k.slice(1))]);
const keysOf = (l) => [...[...`${l.ref ?? ''}`.matchAll(/(国道|[都道府県]道)(\d+)号/g)].map((m) => (m[1] === '国道' ? 'n' : 'p') + m[2]), ...byName.filter(([, re]) => re.test((l.name ?? '').normalize('NFKC'))).map(([k]) => k)];
for (const f of fs.readdirSync(MDIR)) {
  const c = readChunk(MDIR + f), nd = new Map(c.nodes.map((n) => [n.id, n]));
  for (const l of c.links) for (const k of keysOf(l)) {
    if (!used.has(k)) continue;
    const s = refs.get(k) ?? refs.set(k, new Map()).get(k);
    for (const id of [l.from, l.to]) { const n = nd.get(id); if (n) s.set(id, [+n.lon.toFixed(6), +n.lat.toFixed(6)]); }
    const a = s.get(l.from), b = s.get(l.to);
    if (a && b) (edges.get(k) ?? edges.set(k, new Map()).get(k)).set(l.id, [a, b]);
  }
}
const polys = new Map();
for (const f of JSON.parse(fs.readFileSync(muniFile)).features) {
  if (!f.geometry || !EVAL.prefs.test(f.properties.N03_007 ?? '')) continue;
  const p = f.properties, name = p.N03_003 && /市$/.test(p.N03_003) ? p.N03_003 : p.N03_004;
  for (const poly of f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates) { const r = poly[0], xs = r.map((q) => q[0]), ys = r.map((q) => q[1]); (polys.get(name) ?? polys.set(name, []).get(name)).push({ r, b: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] }); }
}
const inMuni = (name, [x, y]) => (polys.get(name) ?? []).some(({ r, b }) => { if (x < b[0] || x > b[2] || y < b[1] || y > b[3]) return false; let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if (r[i][1] > y !== r[j][1] > y && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) c = !c; return c; });
/** 点を 200 m でまとめる。広がりが 500 m を超えるもの（道が重なって続く所）は、どこか決められないので捨てる */
const cluster = (ps) => { const out = []; for (const p of ps) { const near = out.filter((c) => c.some((q) => dist(p, q) < 200)); if (!near.length) out.push([p]); else { near[0].push(p); for (const c of near.slice(1)) { near[0].push(...c); out.splice(out.indexOf(c), 1); } } } return out.filter((c) => c.every((p) => dist(p, c[0]) < 500)).map((c) => { const m = [0, 1].map((k) => c.reduce((s, p) => s + p[k], 0) / c.length); return c.reduce((a, b) => (dist(b, m) < dist(a, m) ? b : a)); }); };
const gridOf = (ps) => { const g = new Map(); for (const p of ps) { const k = `${Math.floor(p[0] * 1000)},${Math.floor(p[1] * 1000)}`; (g.get(k) ?? g.set(k, []).get(k)).push(p); } return (p, r) => { const o = [], x = Math.floor(p[0] * 1000), y = Math.floor(p[1] * 1000); for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const q of g.get(`${x + i},${y + j}`) ?? []) if (dist(p, q) <= r) o.push(q); return o; }; };
const names = nameFile ? JSON.parse(fs.readFileSync(nameFile)).elements : []; // 名前のある信号・IC を使わない一覧なら要らない
const icOf = (n) => names.filter((e) => e.tags.highway === 'motorway_junction' && e.tags.name.normalize('NFKC').replace(/インターチェンジ/, 'IC').replace(/ジャンクション/, 'JCT').startsWith(n.replace(/(IC|JCT)$/, '')) && (!/JCT$/.test(n) || /JCT|ジャンクション/.test(e.tags.name))).map((e) => [e.lon, e.lat]);
const grids = new Map(), grid = (k) => grids.get(k) ?? grids.set(k, gridOf([...(refs.get(k)?.values() ?? [])])).get(k);

const AREA = new Map(Object.entries(EVAL.areas()).flatMap(([a, m]) => m.split(' ').map((x) => [x, a])));
const areaAt = (p) => { for (const [m, a] of AREA) if (inMuni(m, p)) return a; return null; };
const out = [], miss = { none: 0, order: 0, ok: 0 };
for (const v of rows) {
  if (v.road[0] === 'h') { out.push({ id: v.id, author: v.author, road: v.road, pts: v.pts.map(([t, n]) => ({ t: +t, name: n, at: icOf(n).map((p) => p.map((x) => +x.toFixed(6))) })).filter((p) => p.at.length) }); continue; }
  const R = [...(refs.get(v.road)?.values() ?? [])];
  const cand = v.pts.map((p, i) => {
    // 市区町村に「入った」所: 一覧の 1 つ前の市区町村との境だけを使う（出る側の境と取り違えないように）。
    // 一覧の最初は、前がないので「次の市区町村との境ではない所」にする。動画の始まり（2 分以内）は境ではなく出発地なので使わない
    const prev = i > 0 ? v.pts[i - 1][1] : null, next = i === 0 ? v.pts[1]?.[1] : null;
    if (v.muni) return !prev && +p[0] < 120 ? [] : cluster([...(edges.get(v.road)?.values() ?? [])].flatMap(([a, b]) => { const x = inMuni(p[1], a), y = inMuni(p[1], b), o = x ? b : a; return x === y || (prev && !inMuni(prev, o)) || (next && inMuni(next, o)) ? [] : [x ? a : b]; }));
    const [, k, m] = p;
    if (k[0] === 'i') { const ic = icOf(k.slice(1)); if (!ic.length) return []; const b = R.reduce((a, q) => (Math.min(...ic.map((i) => dist(i, q))) < Math.min(...ic.map((i) => dist(i, a))) ? q : a)); return Math.min(...ic.map((i) => dist(i, b))) < 800 ? [b] : []; }
    if (k[0] === 'x') { const near = gridOf(names.filter((e) => e.tags.highway === 'traffic_signals' && e.tags.name.normalize('NFKC').startsWith(k.slice(1).normalize('NFKC'))).map((e) => [e.lon, e.lat])); return cluster(R.filter((q) => near(q, 60).length && (!m || inMuni(m, q)))); }
    const near = grid(k);
    return cluster(R.filter((q) => near(q, 45).length && (!m || inMuni(m, q))));
  });
  // 動的計画法: 飛ばすと 1 点につき 3 の罰
  const T = v.pts.map((p) => +p[0]), best = [];
  for (let i = 0; i < cand.length; i++) best[i] = cand[i].map((c) => {
    let b = { cost: i * 3, prev: null };
    for (let j = 0; j < i; j++) cand[j].forEach((d, n) => { const km = dist(c, d) / 1000, h = (T[i] - T[j]) / 3600, s = km / h; const bad = s < 6 ? (6 - s) * 1.5 : s > 60 ? (s - 60) * 0.5 : 0; const cost = best[j][n].cost + (i - j - 1) * 3 + bad; if (bad < 6 && cost < b.cost) b = { cost, prev: [j, n] }; });
    return b;
  });
  let end = null;
  best.forEach((bs, i) => bs.forEach((b, n) => { const c = b.cost + (cand.length - 1 - i) * 3; if (!end || c < end[0]) end = [c, i, n]; }));
  const pts = [];
  for (let x = end && [end[1], end[2]]; x; x = best[x[0]][x[1]].prev) pts.unshift({ t: T[x[0]], name: v.muni ? v.pts[x[0]][1] : v.pts[x[0]].slice(1).join(' '), at: [cand[x[0]][x[1]]] });
  miss.ok += pts.length; miss.none += cand.filter((c) => !c.length).length; miss.order += cand.filter((c) => c.length).length - pts.length;
  out.push({ id: v.id, author: v.author, road: v.road, ...(v.wait ? { wait: v.wait } : {}), pts });
  console.log(v.id, v.author, v.road, `${pts.length}/${v.pts.length}`, cand.map((c) => c.length).join(''));
}
console.log(miss);
for (const v of out) if (v.road[0] !== 'h') for (const p of v.pts) p.area = areaAt(p.at[0]);
fs.writeFileSync(EVAL.points, JSON.stringify({ note: '車載動画の通過時刻（秒）と場所。交差点名・IC 名は © OpenStreetMap contributors (ODbL)。市区町村の境界は国土数値情報（行政区域）を加工', videos: out }));
