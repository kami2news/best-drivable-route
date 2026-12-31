// 新しい道と元の道のあいだに残った抜けをつなぐ（DEC-057）。使い方: REGION=<地域> node --max-old-space-size=8000 tools/fix-new-joins.mjs [--dry]
// tools/gen-expressway.mjs の後に流す（差し替えデータの終わりに区間を足すだけ。gen-expressway を流し直したら、これも流し直す）。何度流しても同じ結果になる
// 新しい道（DEC-034）は「近くに道路中心線がない所」だけを足すので、旧道が 20〜40 m そばを通るつなぎ目が抜けることがある
// （例: 三重県伊賀市の国道422号 三田坂バイパス 263 m。ここで国道が切れ、6 km の区間が 10 km の大回りになっていた）。
// 同じ番号の道の端どうしが、同じ番号の OpenStreetMap の道でつながっていて（30〜600 m）、今の道路網では近くを通ってつながらず、
// 間の道の半分より多くが今の道路網の同じ番号の道から 12 m より離れているときだけ、OpenStreetMap の線で足す
import fs from 'node:fs';
import zlib from 'node:zlib';
import { readChunk } from './chunk-io.mjs';
import { applyExpressway } from '../prep/expressway.js';
import { DIR, F } from './region.mjs';

const DRY = process.argv.includes('--dry'), LIM = { minM: 30, maxM: 600, snapM: 25, apartM: 12, share: 0.5 };
const gz = (f) => JSON.parse(zlib.gunzipSync(fs.readFileSync(f)));
const index = JSON.parse(fs.readFileSync(`${DIR}/index.json`)), OUT = F('expressway.json.gz'), hw = gz(OUT), osm = gz(F('osmroads.json.gz'));
const [ox, oy] = index.origin, mx = 111320 * Math.cos((oy * Math.PI) / 180), my = 111320, [L0, A0] = osm.meta.base, K = osm.meta.scale;
const nums = (l) => [...`${l.ref ?? ''}`.matchAll(/(国道|[都道府県]道)(\d+)号/g)].map((m) => (m[1] === '国道' ? 'n' : 'p') + m[2]);
const highway = (l) => l.roadClass === 'expressway' || l.roadClass === 'motorway';

// ---- 今の道路網（幹線だけの区画＋差し替え）
const nodes = new Map(), links = new Map();
for (const k of index.main) { const c = readChunk(`${DIR}/m/${k}.json.gz`); for (const n of c.nodes) if (!nodes.has(n.id)) nodes.set(n.id, n); for (const l of c.links) links.set(l.id, l); }
applyExpressway(nodes, links, hw, [0, 0, 999, 999]);
const put = (m, k, v) => (m.get(k) ?? m.set(k, []).get(k)).push(v);
const at = new Map(), out = new Map(), cells = new Map(), C = 12;
const arc = (l) => { put(out, l.from, [l.to, l.lengthM]); if (!l.oneway) put(out, l.to, [l.from, l.lengthM]); };
for (const l of links.values()) {
  if (highway(l)) continue;
  arc(l);
  const a = nodes.get(l.from), b = nodes.get(l.to), p = [[a.x, a.y], ...(l.shape ?? []), [b.x, b.y]];
  for (const q of nums(l)) {
    for (const id of [l.from, l.to]) put(at, `${id}|${q}`, l);
    const s = cells.get(q) ?? cells.set(q, new Set()).get(q);
    for (let i = 1; i < p.length; i++) { const m = Math.max(1, Math.ceil(Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]) / 6)); for (let k = 0; k <= m; k++) s.add(`${Math.floor((p[i - 1][0] + ((p[i][0] - p[i - 1][0]) * k) / m) / C)},${Math.floor((p[i - 1][1] + ((p[i][1] - p[i - 1][1]) * k) / m) / C)}`); }
  }
}
const covered = (q, x, y) => { const s = cells.get(q); for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (s.has(`${Math.floor(x / C) + a},${Math.floor(y / C) + b}`)) return true; return false; };
/** from から max 以内の、つながる先までの距離 */
const spread = (g, from, max) => { const D = new Map([[from, 0]]), h = [[0, from]], via = new Map(); while (h.length) { let i = 0; for (let j = 1; j < h.length; j++) if (h[j][0] < h[i][0]) i = j; const [d, n] = h.splice(i, 1)[0]; if (d > D.get(n)) continue; for (const [t, m, w] of g.get(n) ?? []) if (d + m <= max && d + m < (D.get(t) ?? Infinity)) { D.set(t, d + m); via.set(t, [n, w]); h.push([d + m, t]); } } return { D, via }; };

// ---- OpenStreetMap の、番号ごとの線のつながり（一方通行の向きつき）
const graphs = new Map();
for (const w of osm.ways) {
  if (!w[1] || !/^(trunk|primary|secondary)(_link)?$/.test(w[0])) continue;
  const c = w.at(-1), one = w[5] ?? 0;
  for (const q of String(w[1]).split(/[;,]/).map((s) => s.trim()).filter((s) => /^\d+$/.test(s)).map((s) => (/^trunk/.test(w[0]) ? 'n' : 'p') + s)) {
    const g = graphs.get(q) ?? graphs.set(q, new Map()).get(q);
    let x = 0, y = 0, prev = null;
    for (let k = 0; k < c.length; k += 2) { x += c[k]; y += c[k + 1]; const id = `${x},${y}`; if (!g.has(id)) g.set(id, []); if (prev) { const m = Math.hypot(((x - prev[1]) / K) * mx, ((y - prev[2]) / K) * my); if (one >= 0) g.get(prev[0]).push([id, m, w]); if (one <= 0) g.get(id).push([prev[0], m, w]); } prev = [id, x, y]; }
  }
}
const XY = (id) => { const [x, y] = id.split(',').map(Number); return [(L0 + x / K - ox) * mx, (A0 + y / K - oy) * my]; };

// ---- 端どうしの組
const ends = new Map();
for (const [k, ls] of at) if (ls.length === 1) { const [id, q] = k.split('|'); put(ends, q, { n: nodes.get(id), l: ls[0] }); }
const cand = [];
for (const [q, es] of ends) {
  const g = graphs.get(q);
  if (!g || es.length < 2) continue;
  const pts = [...g.keys()].map((id) => [id, ...XY(id)]);
  for (const e of es) { let bd = LIM.snapM; for (const [id, x, y] of pts) { const d = Math.hypot(x - e.n.x, y - e.n.y); if (d < bd) { bd = d; e.o = id; } } }
  for (const a of es) {
    if (!a.o || (a.l.oneway && a.l.to !== a.n.id)) continue; // a から出ていく向きに走れる端だけ
    const { D, via } = spread(g, a.o, LIM.maxM);
    for (const b of es) {
      if (b === a || !b.o || b.n === a.n || b.l === a.l || (b.l.oneway && b.l.from !== b.n.id) || !(D.get(b.o) >= LIM.minM)) continue;
      if (Math.hypot(a.n.x - b.n.x, a.n.y - b.n.y) < 0.6 * D.get(b.o)) continue; // 上りの終わりから下りの始まりへ回り込む組
      const path = [b.o], ways = [];
      for (let x = b.o; x !== a.o; x = via.get(x)[0]) { path.push(via.get(x)[0]); ways.push(via.get(x)[1]); }
      path.reverse();
      let n = 0, miss = 0;
      for (let i = 1; i < path.length; i++) { const p = XY(path[i - 1]), r = XY(path[i]), m = Math.max(1, Math.round(Math.hypot(r[0] - p[0], r[1] - p[1]) / 10)); for (let k = 0; k < m; k++) { n++; if (!covered(q, p[0] + ((r[0] - p[0]) * (k + 0.5)) / m, p[1] + ((r[1] - p[1]) * (k + 0.5)) / m)) miss++; } }
      if (miss / n > LIM.share) cand.push({ q, a, b, m: D.get(b.o), path, ways, one: ways.some((w) => w[5]) });
    }
  }
}
// ---- 短いものから足す。今の網（と、足した区間）で近くを通って行ける組は飛ばす
const add = [], used = new Set();
for (const c of cand.sort((x, y) => x.m - y.m)) {
  if (spread(out, c.a.n.id, c.m * 1.5 + 200).D.has(c.b.n.id)) continue;
  const k = [c.a.n.id, c.b.n.id].sort().join('|');
  if (used.has(k) || [c.a, c.b].some((e) => used.has(`${e.n.id}|${c.q}|${c.one ? (e === c.a ? 'o' : 'i') : ''}`))) continue;
  used.add(k); for (const e of [c.a, c.b]) used.add(`${e.n.id}|${c.q}|${c.one ? (e === c.a ? 'o' : 'i') : ''}`);
  arc({ from: c.a.n.id, to: c.b.n.id, lengthM: c.m, oneway: c.one });
  add.push(c);
}
let km = 0;
const str = (s) => { if (s == null) return -1; let i = hw.strings.indexOf(s); if (i < 0) i = hw.strings.push(s) - 1; return i; };
const byPos = new Map(hw.nodes.map(([, x, y], i) => [`${x},${y}`, i])), [H0, HA] = hw.meta.base, HK = hw.meta.scale;
const nodeIdx = (n) => { const x = Math.round((n.lon - H0) * HK), y = Math.round((n.lat - HA) * HK), i = byPos.get(`${x},${y}`); return i ?? (byPos.set(`${x},${y}`, hw.nodes.length), hw.nodes.push([n.id, x, y, 1]) - 1); };
for (const { q, a, b, m, path, ways, one } of add) {
  km += m / 1000;
  console.log(`${q}\t${Math.round(m)} m${one ? ' 一方通行' : ''}\t${a.n.lat.toFixed(5)},${a.n.lon.toFixed(5)} → ${b.n.lat.toFixed(5)},${b.n.lon.toFixed(5)}`);
  const like = a.l.newRoad || !b.l.newRoad ? a.l : b.l, i = nodeIdx(a.n), j = nodeIdx(b.n), cls = /^national/.test(like.roadClass) ? 0 : /^(prefectural|major_local)$/.test(like.roadClass) ? 1 : 2, d = [];
  const speeds = ways.map((w) => +w[4]).filter((v) => v >= 20 && v <= 80), lanes = ways.map((w) => +w[3]).filter((v) => v > 0);
  let [, x, y] = hw.nodes[i];
  for (const id of path.slice(1, -1)) { const [px, py] = id.split(',').map(Number), X = Math.round((L0 + px / K - H0) * HK), Y = Math.round((A0 + py / K - HA) * HK); d.push(X - x, Y - y); [x, y] = [X, Y]; }
  const st = ways.some((w) => /tunnel|2/.test(w[6] ?? '')) ? 2 : ways.some((w) => /bridge|1/.test(w[6] ?? '')) ? 1 : 0;
  hw.links.push([i, j, 2 + cls + (one ? 0 : 3), str(like.name), str(like.ref), speeds.length ? Math.min(...speeds) : [50, 40, 30][cls], speeds.length ? 1 : 0, lanes.length ? Math.min(...lanes) : 0, -1, st, d]);
}
for (const k of Object.keys(hw)) if (k[0] === '_') delete hw[k]; // applyExpressway の取り置き
if (!DRY && add.length) fs.writeFileSync(OUT, zlib.gzipSync(JSON.stringify(hw), { level: 9 }));
console.log(`つないだ所 ${add.length}（${km.toFixed(1)} km、国道 ${add.filter((c) => c.q[0] === 'n').length}）`);
