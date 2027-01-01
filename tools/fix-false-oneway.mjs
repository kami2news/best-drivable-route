// 両方向の国道・県道の途中に紛れた、短い一方通行の印を外す（DEC-076）。REGION=<id> node --max-old-space-size=6000 tools/fix-false-oneway.mjs [--dry]
// 同じ番号の一方通行のひと続き（400 m 以下）が、両端で同じ番号の両方向の道につながり、40 m 以内に反対向きの車線の線がなく、
// OpenStreetMap にもそこに一方通行の道がないとき、両方向に戻す。上下の線が分かれた道や、本物の一方通行は触らない
import fs from 'node:fs';
import zlib from 'node:zlib';
import { readChunk, writeChunk } from './chunk-io.mjs';
import { applyExpressway } from '../prep/expressway.js';
import { osmOneways } from '../prep/osm-dir.js';
import { DIR, F } from './region.mjs';
const gz = (f) => JSON.parse(zlib.gunzipSync(fs.readFileSync(f))), index = JSON.parse(fs.readFileSync(`${DIR}/index.json`)), osm = gz(F('osmroads.json.gz')), N = new Map(), L = new Map(), NOTE = '修正（両方向）';
for (const k of index.main) { const c = readChunk(`${DIR}/m/${k}.json.gz`); for (const n of c.nodes) N.set(n.id, n); for (const l of c.links) L.set(l.id, l); }
const mine = new Set(L.keys()); applyExpressway(N, L, gz(F('expressway.json.gz')), index.bbox);
const nums = (l) => [...(l.ref ?? '').matchAll(/(国道|[都道府県]道)\d+号/g)].map((v) => v[0]), base = (l) => l.id.replace(/~\d+$/, ''), hw = (l) => !mine.has(base(l)) || /^(motorway|expressway)$/.test(l.roadClass) || l.tollRoad;
const at = new Map(); for (const l of L.values()) for (const n of [l.from, l.to]) (at.get(n) ?? at.set(n, []).get(n)).push(l);
const pts = (l) => [[N.get(l.from).x, N.get(l.from).y], ...(l.shape ?? []), [N.get(l.to).x, N.get(l.to).y]], vote = osmOneways(osm, index.origin);
// 一方通行の線を 20 m ごとに置いた格子
const G = new Map(); for (const l of L.values()) { if (!l.oneway || hw(l)) continue; const p = pts(l); for (let i = 1; i < p.length; i++) { const dx = p[i][0] - p[i - 1][0], dy = p[i][1] - p[i - 1][1], d = Math.hypot(dx, dy), n = Math.max(1, Math.ceil(d / 20)); if (d < 0.5) continue; for (let k = 0; k <= n; k++) { const x = p[i - 1][0] + (dx * k) / n, y = p[i - 1][1] + (dy * k) / n, c = `${Math.floor(x / 40)},${Math.floor(y / 40)}`; (G.get(c) ?? G.set(c, []).get(c)).push([x, y, dx / d, dy / d, l.id]); } } }
const opposed = (l) => { const p = pts(l); for (let i = 1; i < p.length; i++) { const dx = p[i][0] - p[i - 1][0], dy = p[i][1] - p[i - 1][1], d = Math.hypot(dx, dy); if (d < 0.5) continue; const x = (p[i][0] + p[i - 1][0]) / 2, y = (p[i][1] + p[i - 1][1]) / 2; for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const q of G.get(`${Math.floor(x / 40) + a},${Math.floor(y / 40) + b}`) ?? []) if (q[4] !== l.id && Math.hypot(q[0] - x, q[1] - y) <= 40 && (q[2] * dx + q[3] * dy) / d < -0.8) return true; } return false; };
const seen = new Set(), S = new Set();
for (const l of L.values()) {
  if (!l.oneway || hw(l) || seen.has(l.id)) continue; const ks = nums(l); if (!ks.length) continue;
  const same = (y) => nums(y).some((k) => ks.includes(k)), run = [l], ends = []; seen.add(l.id); let plain = true;
  for (const s0 of [l.from, l.to]) { let n = s0, c = l; for (let i = 0; i < 40; i++) { const nx = at.get(n).filter((y) => y !== c && !hw(y) && same(y)); if (nx.length !== 1) { plain = plain && nx.length === 1; break; } if (!nx[0].oneway) { ends.push(n); break; } if (run.includes(nx[0])) break; c = nx[0]; seen.add(c.id); run.push(c); n = c.from === n ? c.to : c.from; } }
  const m = run.reduce((a, x) => a + x.lengthM, 0); if (ends.length !== 2 || ends[0] === ends[1] || m > 400 || run.some((x) => x.timeRules?.length || x.id.startsWith('brk#'))) continue;
  const v = run.map((x) => vote(pts(x), 8)).reduce((a, x) => [a[0] + x[0], a[1] + x[1]], [0, 0]); if (v[0] + v[1] > m * 0.25 || run.some(opposed)) continue;
  for (const x of run) S.add(base(x)); const a = N.get(ends[0]); console.log(`${a.lat.toFixed(5)},${a.lon.toFixed(5)}`, ks[0], run.length, '区間', Math.round(m), 'm', [...new Set(run.map((x) => x.sources?.oneway))].join('/'), [...new Set(run.map((x) => x.widthRange?.label))].join('/'), 'OSM', v.map(Math.round).join('/'));
}
console.log(`${process.env.REGION ?? 'shutoken'}: 両方向に戻す区間 ${S.size}`);
if (!process.argv.includes('--dry') && S.size) for (const kind of ['c', 'm']) for (const f of fs.readdirSync(`${DIR}/${kind}`)) { const p = `${DIR}/${kind}/${f}`, c = readChunk(p); let h = 0; for (const l of c.links) if (S.has(l.id) && l.oneway) { delete l.oneway; l.sources = { ...l.sources, oneway: NOTE }; h++; } if (h) writeChunk(p, c); }
