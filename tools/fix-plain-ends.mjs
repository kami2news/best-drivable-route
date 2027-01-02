// 足した番号のない道の端が、元の道のすぐそばで切れている所を、短い線でつなぐ（DEC-082）。carry-new-roads.mjs の後、fix-kinks.mjs の前に流す
//   隣が 1 つしかない端（行き止まり）で、25 m 以内に元の道の交差点があり、歩いて 150 m では行けない所だけ
// 使い方: REGION=<id> node --max-old-space-size=6000 tools/fix-plain-ends.mjs [--dry]
import fs from 'node:fs';
import zlib from 'node:zlib';
import { readChunk } from './chunk-io.mjs';
import { applyExpressway } from '../prep/expressway.js';
import { DIR, F, ID } from './region.mjs';

const NEAR_M = 25, OUT = F('expressway.json.gz'), hw = JSON.parse(zlib.gunzipSync(fs.readFileSync(OUT))), index = JSON.parse(fs.readFileSync(`${DIR}/index.json`)), [ox, oy] = index.origin, mx = 111320 * Math.cos((oy * Math.PI) / 180), my = 111320;
const nodes = new Map(), links = new Map();
for (const k of index.main) { const c = readChunk(`${DIR}/m/${k}.json.gz`); for (const n of c.nodes) if (!nodes.has(n.id)) nodes.set(n.id, n); for (const l of c.links) links.set(l.id, l); }
applyExpressway(nodes, links, hw, [0, 0, 999, 999]);
const at = new Map(); for (const l of links.values()) for (const [a, b] of [[l.from, l.to], [l.to, l.from]]) (at.get(a) ?? at.set(a, []).get(a)).push([b, l]);
const ends = [...at].filter(([id, e]) => nodes.has(id) && e.every(([, l]) => l.newRoad && !l.ref && !/^(expressway|motorway)$/.test(l.roadClass)) && new Set(e.map(([b]) => b)).size === 1).map(([id, e]) => ({ n: nodes.get(id), e }));
// 端のまわりの道路網（住宅地の道まで）
const tile = (x, y, z = index.z) => { const lon = ox + x / mx, lat = oy + y / my, n = 2 ** z, r = (lat * Math.PI) / 180; return `${Math.floor(((lon + 180) / 360) * n)}-${Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n)}`; };
const memo = new Map(), have = new Set(index.chunks), chunk = (t) => { if (!memo.has(t)) memo.set(t, have.has(t) ? readChunk(`${DIR}/c/${t}.json.gz`) : null); return memo.get(t); };
const gone = new Set(JSON.parse(fs.readFileSync(F('gone.json'))).ids.map(([id]) => id)), str = (s) => { if (s == null) return -1; let i = hw.strings.indexOf(s); if (i < 0) i = hw.strings.push(s) - 1; return i; };
const [H0, HA] = hw.meta.base, HK = hw.meta.scale, byPos = new Map(hw.nodes.map(([, x, y], i) => [`${x},${y}`, i]));
const idx = (n) => { const x = Math.round((n.lon - H0) * HK), y = Math.round((n.lat - HA) * HK), k = `${x},${y}`; if (!byPos.has(k)) byPos.set(k, hw.nodes.push([n.id, x, y, 1]) - 1); return byPos.get(k); };
let n = 0, lone = 0;
for (const { n: p, e } of ends) {
  const nd = new Map(), g = new Map(), add = (a, b) => (g.get(a) ?? g.set(a, new Set()).get(a)).add(b); let cands = new Map();
  for (const t of new Set([-60, 0, 60].flatMap((dx) => [-60, 0, 60].map((dy) => tile(p.x + dx, p.y + dy))))) { const c = chunk(t); if (!c) continue; for (const v of c.nodes) nd.set(v.id, v); for (const l of c.links) if (!gone.has(l.id) && !l.noMotor && !l.restrictions?.noEntry && !/^(expressway|motorway)$/.test(l.roadClass)) { add(l.from, l.to); add(l.to, l.from); } }
  if (g.has(p.id)) continue; // 元の道の交差点に付いている（住宅地の道へつながる）
  for (const [id, to] of g) { const v = nd.get(id); if (!v || to.size < 2) continue; const d = Math.hypot(v.x - p.x, v.y - p.y); if (d > 0.5 && d <= NEAR_M) cands.set(id, d); }
  const best = [...cands].sort((a, b) => a[1] - b[1])[0]; if (!best) { lone++; continue; }
  const q = nd.get(best[0]), out = e.some(([, l]) => l.to === p.id || !l.oneway), back = e.some(([, l]) => l.from === p.id || !l.oneway), l = e[0][1], [f, t] = out ? [p, q] : [q, p], one = out !== back;
  hw.links.push([idx(f), idx(t), 2 + 2 + (one ? 0 : 3), str(l.name), -1, l.speedKmh ?? 30, 0, 0, -1, 0, []]); n++;
  if (process.argv.includes('--list')) console.log(`${p.lat.toFixed(5)},${p.lon.toFixed(5)} → ${q.lat.toFixed(5)},${q.lon.toFixed(5)} ${best[1].toFixed(0)} m${one ? ' 一方通行' : ''}`);
}
for (const k of Object.keys(hw)) if (k[0] === '_') delete hw[k];
if (!process.argv.includes('--dry') && n) { const c = JSON.parse(zlib.gunzipSync(fs.readFileSync(OUT))); fs.writeFileSync(OUT, zlib.gzipSync(JSON.stringify({ ...c, strings: hw.strings, nodes: hw.nodes, links: hw.links }), { level: 9 })); }
console.log(`${ID}: 番号のない足した道の行き止まり ${ends.length}、短い線でつないだ所 ${n}、そばに元の道がない所 ${lone}`);
