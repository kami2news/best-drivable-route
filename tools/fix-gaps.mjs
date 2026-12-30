// 国道・県道の中心線の短い抜けをつなぐ（DEC-039）。使い方: node --max-old-space-size=9000 tools/fix-gaps.mjs [--dry]
// 国土地理院の道路中心線には、橋やトンネルの 10〜200 m だけが抜けている所がある（例: 宮城県白石市の国道 4 号 25 m。ここで国道が切れて大回りになっていた）。
// 同じ番号の道の端どうしが向かい合っていて、間を同じ番号の OpenStreetMap の道が通っているときだけ、短い区間を足す。何度流しても同じ結果になる
// tools/enrich-roads.mjs（番号を付ける）の後、fix-oneway.mjs の前に流す
import fs from 'node:fs';
import zlib from 'node:zlib';
import { readChunk, writeChunk } from './chunk-io.mjs';
import { hash36 } from '../prep/gsi-rdcl.js';
import { DIR, F } from './region.mjs';

const DRY = process.argv.includes('--dry'), MAX_M = 200, MAJOR = /^(national|prefectural|major_local)$/;
const index = JSON.parse(fs.readFileSync(`${DIR}/index.json`)), have = new Set(index.chunks), haveMain = new Set(index.main);
const osm = JSON.parse(zlib.gunzipSync(fs.readFileSync(F('osmroads.json.gz')))), [L0, A0] = osm.meta.base, K = osm.meta.scale;
const kx = 111320 * Math.cos((index.origin[1] * Math.PI) / 180), X = (lon) => (lon - index.origin[0]) * kx, Y = (lat) => (lat - index.origin[1]) * 111320;
const numsOf = (ref) => [...`${ref ?? ''}`.matchAll(/(\d+)号/g)].map((m) => (/国道/.test(ref) ? 'n' : 'p') + m[1]);

// ---- 番号のある道の端（その番号の区間が 1 本だけの交差点）
const N = new Map(), at = new Map(), all = new Map();
for (const k of index.chunks) {
  const c = readChunk(`${DIR}/c/${k}.json.gz`);
  const nd = new Map(c.nodes.map((n) => [n.id, n]));
  for (const l of c.links) {
    if (!MAJOR.test(l.roadClass)) continue;
    const nums = numsOf(l.ref);
    if (!nums.length || all.has(l.id)) continue;
    all.set(l.id, l);
    for (const id of [l.from, l.to]) { N.set(id, nd.get(id)); for (const r of nums) { const key = `${id}|${r}`; (at.get(key) ?? at.set(key, []).get(key)).push(l); } }
  }
}
const ends = new Map(); // 番号 → [{ id, n, l, dir }]
for (const [key, ls] of at) {
  if (ls.length !== 1 || /^gap/.test(ls[0].id)) continue;
  const [id, r] = key.split('|'), l = ls[0], n = N.get(id), o = N.get(l.from === id ? l.to : l.from);
  // 端から 15 m 以上さかのぼった所からの向き（図郭の境では、最後の 1〜2 m だけ横を向いていることがある）
  const pts = [...(l.shape ?? [])], back = l.from === id ? [...pts, [o.x, o.y]] : [...pts.reverse(), [o.x, o.y]], next = back.find((p) => Math.hypot(p[0] - n.x, p[1] - n.y) >= 15) ?? back.at(-1);
  (ends.get(r) ?? ends.set(r, []).get(r)).push({ id, n, l, dir: Math.atan2(n.y - next[1], n.x - next[0]) });
}
// ---- OpenStreetMap の、番号のある道の点（10 m ごと）
const G = 20, grid = new Map();
for (const w of osm.ways) {
  if (!w[1] || !/^(trunk|primary|secondary|tertiary)/.test(w[0])) continue;
  const c = w.at(-1), nums = String(w[1]).split(/[;,]/).map((s) => s.trim()).filter((s) => /^\d+$/.test(s)).map((s) => (/^trunk/.test(w[0]) ? 'n' : 'p') + s);
  let x = 0, y = 0, prev = null;
  for (let k = 0; k < c.length; k += 2) {
    x += c[k]; y += c[k + 1];
    const p = [X(L0 + x / K), Y(A0 + y / K)];
    if (prev) { const L = Math.hypot(p[0] - prev[0], p[1] - prev[1]), m = Math.max(1, Math.ceil(L / 10)); for (let i = 0; i <= m; i++) for (const r of nums) { const q = `${r}|${Math.round((prev[0] + ((p[0] - prev[0]) * i) / m) / G)},${Math.round((prev[1] + ((p[1] - prev[1]) * i) / m) / G)}`; grid.set(q, true); } }
    prev = p;
  }
}
const osmHas = (r, x, y) => { for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) if (grid.has(`${r}|${Math.round(x / G) + i},${Math.round(y / G) + j}`)) return true; return false; };

const add = [], used = new Set();
for (const [r, es] of ends) for (let i = 0; i < es.length; i++) {
  let best = null;
  for (let j = 0; j < es.length; j++) {
    const a = es[i], b = es[j];
    if (i === j || a.id === b.id || a.l.id === b.l.id) continue;
    const dx = b.n.x - a.n.x, dy = b.n.y - a.n.y, d = Math.hypot(dx, dy);
    if (d < 1 || d > MAX_M || (best && d >= best.d)) continue;
    const h = Math.atan2(dy, dx);
    // 向かい合っている（ごく短い抜けは向きがぶれるので甘く）
    // 図郭の境（元の地図の継ぎ目）では、同じ道の端が横に 10 m ほどずれていることがあるので、20 m までは「道の向きが正反対」ならよい
    const lim = d < 15 ? 0.2 : d < 80 ? 0.75 : 0.94, shifted = d <= 20 && Math.cos(a.dir - b.dir - Math.PI) > 0.8;
    if (!shifted && (Math.cos(a.dir - h) < lim || Math.cos(b.dir - h - Math.PI) < lim)) continue;
    // 80 m より長い抜けは、間の 3 か所とも同じ番号の OSM の道があるときだけ
    if (!(d < 80 ? [0.5] : [0.25, 0.5, 0.75]).every((t) => osmHas(r, a.n.x + dx * t, a.n.y + dy * t))) continue;
    // 長い抜けで、同じ番号の端がほかにもそばにある所（立体交差・上下線の分かれ目）は、どれとつなぐか決められないので触らない
    if (d >= 80 && es.some((e, q) => q !== i && q !== j && Math.min(Math.hypot(e.n.x - a.n.x, e.n.y - a.n.y), Math.hypot(e.n.x - b.n.x, e.n.y - b.n.y)) < 80)) continue;
    best = { d, a, b };
  }
  if (!best) continue;
  const { a, b, d } = best, key = [a.id, b.id].sort().join('|');
  if (used.has(key)) continue;
  used.add(key);
  // 一方通行: 両側とも一方通行で向きが合うときだけ
  const outA = a.l.to === a.id, inB = b.l.from === b.id, one = a.l.oneway && b.l.oneway;
  if (one && outA !== inB) continue; // 上りと下りの端が並んでいるだけ
  const [f, t] = !one || outA ? [a, b] : [b, a], src = a.l.lengthM >= b.l.lengthM ? a.l : b.l;
  const { gsi, levelCrossings, timeRules, regulations, restrictions, structure, ...base } = src;
  add.push({ r, f, t, link: { ...base, id: `gap#${hash36(f.id + '|' + t.id)}`, from: f.id, to: t.id, lengthM: Math.round(d * 10) / 10, shape: [], curveRadiusM: null, ...(one ? { oneway: true } : {}), sources: { ...(src.sources ?? {}), geometry: '中心線の抜けを補った' } } });
  if (!one) delete add.at(-1).link.oneway;
}
// ---- 間の道が番号なしで入っているだけのもの（歩ける近さで、すでにつながっている）は除く
{
  const z = 2 ** index.z, tileAt = (x, y) => { const lon = index.origin[0] + x / kx, r = ((index.origin[1] + y / 111320) * Math.PI) / 180; return `${Math.floor(((lon + 180) / 360) * z)}-${Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * z)}`; };
  const by = new Map();
  add.forEach((g, i) => { for (const [dx, dy] of [[0, 0], [150, 0], [-150, 0], [0, 150], [0, -150]]) { const k = tileAt(g.f.n.x + dx, g.f.n.y + dy); if (have.has(k)) (by.get(k) ?? by.set(k, new Set()).get(k)).add(i); } });
  const adj = add.map(() => new Map());
  for (const [k, is] of by) {
    const c = readChunk(`${DIR}/c/${k}.json.gz`), nd = new Map(c.nodes.map((n) => [n.id, n]));
    for (const l of c.links) {
      if (/^gap/.test(l.id)) continue;
      const a = nd.get(l.from), b = nd.get(l.to);
      for (const i of is) { const o = add[i].f.n; if (Math.min(Math.hypot(a.x - o.x, a.y - o.y), Math.hypot(b.x - o.x, b.y - o.y)) > 200) continue; const m = adj[i]; for (const [p, q] of [[l.from, l.to], [l.to, l.from]]) (m.get(p) ?? m.set(p, []).get(p)).push([q, l.lengthM]); }
    }
  }
  for (let i = add.length - 1; i >= 0; i--) {
    const g = add[i], lim = g.link.lengthM * 1.6 + 25, dist = new Map([[g.f.id, 0]]), q = [g.f.id];
    while (q.length) { const u = q.shift(); for (const [v, m] of adj[i].get(u) ?? []) { const t = dist.get(u) + m; if (t <= lim && t < (dist.get(v) ?? Infinity)) { dist.set(v, t); q.push(v); } } }
    if (dist.has(g.t.id)) add.splice(i, 1);
  }
}
console.log(`中心線の抜け ${add.length} か所（${add.reduce((s, g) => s + g.link.lengthM, 0).toFixed(0)} m）`);
for (const g of add) console.log(` ${g.link.ref} ${g.link.lengthM} m ${g.f.n.lat.toFixed(5)},${g.f.n.lon.toFixed(5)}`);
if (!DRY) {
  const z = 2 ** index.z, tile = (n, s) => { const r = (n.lat * Math.PI) / 180, m = z / 2 ** s; return `${Math.floor(((n.lon + 180) / 360) * m)}-${Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * m)}`; };
  const put = new Map();
  for (const g of add) for (const n of [g.f.n, g.t.n]) for (const [kind, k, set] of [['c', tile(n, 0), have], ['m', tile(n, 2), haveMain]]) if (set.has(k)) { const f = `${DIR}/${kind}/${k}.json.gz`; (put.get(f) ?? put.set(f, new Map()).get(f)).set(g.link.id, g); }
  for (const [f, gs] of put) {
    const c = readChunk(f), ids = new Set(c.nodes.map((n) => n.id)), ls = new Set(c.links.map((l) => l.id));
    let hit = 0;
    for (const [id, g] of gs) { if (ls.has(id)) continue; for (const n of [g.f.n, g.t.n]) if (!ids.has(n.id)) { ids.add(n.id); c.nodes.push(n); } c.links.push(g.link); hit++; }
    if (hit) writeChunk(f, c);
  }
  console.log(`書き換えた区画 ${put.size}`);
}
