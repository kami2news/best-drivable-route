// 高速の差し替えで消しすぎた、一般道の短い区間を戻す（DEC-071）。REGION=<id> node --max-old-space-size=9000 tools/fix-drops.mjs [--dry]
// gen-expressway.mjs は、高速の線に重なる区間を「消す区間（drop）」にする。出入口のすぐ横の一般道の数 m〜20 m ほどまで消え、出口から一般道へ出られない所があった（福岡の博多駅東ランプ）。
// 消したあとに「入るだけ・出るだけ」になる点から、消した区間だけを MAX_M 以内たどって、残っている一般道へ抜けられるとき、その区間を戻す。gen-expressway.mjs・向きの直しの後に流す
import fs from 'node:fs';
import zlib from 'node:zlib';
import { readChunk } from './chunk-io.mjs';
import { applyExpressway } from '../prep/expressway.js';
import { DIR, F } from './region.mjs';

// ALSO: 25 m より長いが、本線の途中だと確かめた点（国道 202 号 福重の上下線 71 m）
const DRY = process.argv.includes('--dry'), MAX_M = 25, ALSO = { fukuoka: [[33.57281, 130.28056], [33.57276, 130.2798]] }, index = JSON.parse(fs.readFileSync(`${DIR}/index.json`)), file = F('expressway.json.gz'), json = JSON.parse(zlib.gunzipSync(fs.readFileSync(file))), drop = new Set(json.drop);
const nodes = new Map(), links = new Map(); for (const k of index.main) { const c = readChunk(`${DIR}/m/${k}.json.gz`); for (const n of c.nodes) nodes.set(n.id, n); for (const l of c.links) links.set(l.id, l); }
const D = new Map(); // 消した区間
for (const k of index.chunks) { const c = readChunk(`${DIR}/c/${k}.json.gz`); for (const l of c.links) if (drop.has(l.id) && !D.has(l.id)) { D.set(l.id, l); for (const n of c.nodes) if (n.id === l.from || n.id === l.to) nodes.set(n.id, n); } }
applyExpressway(nodes, links, { ...json }, index.bbox);
const want = new Set([...D.values()].flatMap((l) => [l.from, l.to])), io = new Map([...want].map((n) => [n, { i: 0, o: 0, surf: 0 }])), isHw = (l) => /^(motorway|expressway)$/.test(l.roadClass) || l.tollRoad;
const put = (l) => { const a = io.get(l.from), b = io.get(l.to), s = isHw(l) ? 0 : 1; if (a) { a.o++; a.surf += s; if (!l.oneway) a.i++; } if (b) { b.i++; b.surf += s; if (!l.oneway) b.o++; } };
for (const l of links.values()) put(l);
{ const seen = new Set(); for (const k of index.chunks) for (const l of readChunk(`${DIR}/c/${k}.json.gz`).links) if (!links.has(l.id) && !drop.has(l.id) && l.roadClass === 'residential' && !seen.has(l.id)) { seen.add(l.id); put(l); } }
const at = new Map(); for (const l of D.values()) if (!isHw(l)) for (const n of [l.from, l.to]) (at.get(n) ?? at.set(n, []).get(n)).push(l);
const back = new Set(), rows = [];
for (const [n, x] of io) {
  if (!(x.i || x.o) || (x.i && x.o) || !at.has(n)) continue;
  const q0 = nodes.get(n), max = (ALSO[process.env.REGION] ?? []).some(([la, lo]) => Math.abs(la - q0.lat) < 2e-5 && Math.abs(lo - q0.lon) < 2e-5) ? 80 : MAX_M;
  const fwd = x.i > 0, S = new Map([[n, [0, null, null]]]), q = [[0, n]]; let hit = null; // fwd: 出る道を探す
  while (q.length) { q.sort((a, b) => b[0] - a[0]); const [d, u] = q.pop(); if (d > S.get(u)[0]) continue; const y = io.get(u); if (u !== n && (fwd ? y.o : y.i) && y.surf) { hit = u; break; } for (const l of at.get(u) ?? []) { const v = l.from === u ? l.to : l.from; if (l.oneway && (fwd ? l.from !== u : l.to !== u)) continue; const e = d + l.lengthM; if (e <= max && e < (S.get(v)?.[0] ?? Infinity)) { S.set(v, [e, l, u]); q.push([e, v]); } } }
  if (!hit) continue;
  const p = []; for (let u = hit; u !== n;) { const [, l, w] = S.get(u); p.push(l); u = w; } for (const l of p) back.add(l.id);
  rows.push([nodes.get(n)?.lat, nodes.get(n)?.lon, fwd ? '出られない' : '入れない', Math.round(S.get(hit)[0]), p.map((l) => l.ref ?? l.name).join('/')]);
}
console.log(`${process.env.REGION ?? 'shutoken'}: 消した区間 ${drop.size} のうち、戻す ${back.size}（直る点 ${rows.length}）`); for (const r of rows) console.log(' ', r.join(' '));
if (!DRY && back.size) { const raw = JSON.parse(zlib.gunzipSync(fs.readFileSync(file))); raw.drop = raw.drop.filter((id) => !back.has(id)); fs.writeFileSync(file, zlib.gzipSync(JSON.stringify(raw), { level: 9 })); }
