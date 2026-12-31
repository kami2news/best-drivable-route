// 一時停止の見分け（app/stops.js）を、OpenStreetMap の highway=stop と突き合わせる（DEC-043）
// 使い方: node --max-old-space-size=6000 tools/stop-check.mjs <名前>=<Overpass の JSON> …
//   JSON は「node[highway=stop](南,西,北,東)->.s;.s out;way(bn.s)[highway];out tags geom;」の結果
// 正解: OSM の一時停止の点がある側 = 止まる側。同じ交差点の、点のない側 = 止まらない側（OSM の描き漏れを含むので目安）
import fs from 'node:fs';
import { loadRegionChunks, toLonLat } from '../app/loader.js';
import { RoadGraph } from '../engine/index.js';
import { loadStops, indexPoints, judgeStop } from '../app/stops.js';

const base = new URL('../', import.meta.url).href;
const fetchFn = async (u) => { try { return new Response(fs.readFileSync(new URL(u))); } catch { return new Response('', { status: 404 }); } };
const ang = (a, b) => { const d = Math.abs(a - b) % (2 * Math.PI); return d > Math.PI ? 2 * Math.PI - d : d; };
const sum = {};
for (const a of process.argv.slice(2)) {
  const [name, file] = a.split('='), J = JSON.parse(fs.readFileSync(file)), S = J.elements.filter((e) => e.type === 'node');
  const q = (v, k) => [...v].sort((x, y) => x - y)[Math.floor(k * (v.length - 1))], lons = S.map((s) => s.lon), lats = S.map((s) => s.lat);
  const pts = [{ lon: q(lons, 0.05), lat: q(lats, 0.05) }, { lon: q(lons, 0.95), lat: q(lats, 0.95) }];
  const net = await loadRegionChunks(pts, { fetchFn, base }), g = new RoadGraph(net.area), inc = new Map();
  for (const l of g.links.values()) for (const [k, d] of [[l.from, 'f'], [l.to, 'r']]) (inc.get(k) ?? inc.set(k, []).get(k)).push([l, d]);
  const mLon = 111320 * Math.cos((pts[0].lat * Math.PI) / 180), grid = new Map(), C = 0.0003;
  for (const n of g.nodes.values()) if ((inc.get(n.id)?.length ?? 0) >= 3) { const k = `${Math.floor(n.lon / C)},${Math.floor(n.lat / C)}`; (grid.get(k) ?? grid.set(k, []).get(k)).push(n); }
  const line = []; for (let x = pts[0].lon; x <= pts[1].lon + 0.02; x += 0.02) for (let y = pts[0].lat; y <= pts[1].lat + 0.02; y += 0.02) line.push([x, y]);
  const near = indexPoints(await loadStops(base, line, fetchFn));
  const legsOf = (n) => inc.get(n.id).map(([l, d]) => { const x = g.node(l.from), y = g.node(l.to), p = [[x.lon, x.lat], ...(l.shape || []).map((s) => toLonLat(net.origin, s)), [y.lon, y.lat]]; if (d === 'r') p.reverse(); const t = p.find((c) => Math.hypot((c[0] - n.lon) * mLon, (c[1] - n.lat) * 111320) >= 8) ?? p.at(-1); return [l, Math.atan2((t[1] - n.lat) * 111320, (t[0] - n.lon) * mLon)]; });
  const truth = new Map(); // 交差点 → 止まる側の道
  for (const s of S) {
    let best = null, bd = 18;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const n of grid.get(`${Math.floor(s.lon / C) + i},${Math.floor(s.lat / C) + j}`) ?? []) { const d = Math.hypot((s.lon - n.lon) * mLon, (s.lat - n.lat) * 111320); if (d < bd) { bd = d; best = n; } }
    if (!best || bd < 1.5 || !best.regulationHints?.stop) continue;
    const t = Math.atan2((s.lat - best.lat) * 111320, (s.lon - best.lon) * mLon), legs = legsOf(best), [l, e] = legs.map(([x, u]) => [x, ang(u, t)]).sort((x, y) => x[1] - y[1])[0];
    if (e < 0.5) { if (!truth.has(best)) truth.set(best, { legs, stop: new Set() }); truth.get(best).stop.add(l); }
  }
  const c = { 交差点: truth.size, 止まる側: 0, 止まる側を消した: 0, 止まる側と分かった: 0, 止まらない側: 0, 止まらない側を消した: 0, 止まらない側を自分側とした: 0 };
  for (const [n, { legs, stop }] of truth) for (const [l, u] of legs) {
    if (l.oneway && l.to !== n.id) continue; // 入ってこられない道
    const out = legs.filter(([x]) => x !== l).sort((x, y) => ang(y[1], u) - ang(x[1], u))[0][0];
    const r = judgeStop(n, legs, l, out, near, { mLon });
    if (stop.has(l)) { c.止まる側++; if (r.hidden) c.止まる側を消した++; if (r.mine) c.止まる側と分かった++; } else { c.止まらない側++; if (r.hidden) c.止まらない側を消した++; if (r.mine) c.止まらない側を自分側とした++; }
  }
  const pc = (x, y) => `${((100 * x) / Math.max(1, y)).toFixed(1)}%`;
  sum[name] = { ...c, 誤って消す: pc(c.止まる側を消した, c.止まる側), 正しく当てる: pc(c.止まる側と分かった, c.止まる側), 横道を消せる: pc(c.止まらない側を消した, c.止まらない側) };
}
console.table(sum);
