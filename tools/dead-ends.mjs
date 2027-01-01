// 入るだけ・出るだけの点（行き止まりになった一方通行）を探す（DEC-071）。REGION=<id> node --max-old-space-size=9000 tools/dead-ends.mjs [--data <別の版のリポジトリ>] [--out x.json]
// 国道・県道・高速の線につながる点で、細い道まで入れても、入る線しかない（出る線しかない）もの。データの端は除く。向きやつながりを変えたら、変える前の版と比べて、増えた点を直してから出す
import fs from 'node:fs';
import zlib from 'node:zlib';
import { readChunk } from './chunk-io.mjs';
import { applyExpressway } from '../prep/expressway.js';
import { DIR, F } from './region.mjs';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; }, base = arg('--data', '.');
const index = JSON.parse(fs.readFileSync(`${base}/${DIR}/index.json`)), nodes = new Map(), links = new Map();
for (const k of index.main) { const c = readChunk(`${base}/${DIR}/m/${k}.json.gz`); for (const n of c.nodes) nodes.set(n.id, n); for (const l of c.links) links.set(l.id, l); }
applyExpressway(nodes, links, JSON.parse(zlib.gunzipSync(fs.readFileSync(`${base}/${F('expressway.json.gz')}`))), index.bbox);
const io = new Map(), put = (l) => { for (const [n, i, o] of [[l.from, !l.oneway, true], [l.to, true, !l.oneway]]) { const x = io.get(n) ?? io.set(n, { i: 0, o: 0, ls: [] }).get(n); if (i) x.i++; if (o) x.o++; x.ls.push(l); } };
for (const l of links.values()) put(l);
const cand = new Map([...io].filter(([, x]) => !x.i || !x.o));
const have = new Set(index.chunks), z = 2 ** index.z, tile = (n) => { const r = (n.lat * Math.PI) / 180; return `${Math.floor(((n.lon + 180) / 360) * z)}-${Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * z)}`; }, by = new Map();
for (const [id] of cand) { const n = nodes.get(id), t = tile(n); if (have.has(t)) (by.get(t) ?? by.set(t, []).get(t)).push(id); }
const [w, s, e, nn] = index.bbox, out = [];
for (const [t, ids] of by) {
  const c = readChunk(`${base}/${DIR}/c/${t}.json.gz`), want = new Set(ids);
  for (const l of c.links) { if (links.has(l.id) || l.roadClass !== 'residential') continue; for (const n of [l.from, l.to]) if (want.has(n)) { const x = cand.get(n); if (!l.oneway) { x.i++; x.o++; } else if (l.to === n) x.i++; else x.o++; x.ls.push(l); } }
  for (const id of ids) { const x = cand.get(id), n = nodes.get(id); if (x.i && x.o) continue; if (n.lon < w + 0.01 || n.lon > e - 0.01 || n.lat < s + 0.01 || n.lat > nn - 0.01) continue; out.push({ id, kind: x.i ? '出られない' : '入れない', lat: +n.lat.toFixed(5), lon: +n.lon.toFixed(5), links: x.ls.map((l) => [l.id, l.ref ?? l.name ?? l.roadClass, l.roadClass, Math.round(l.lengthM), l.sources?.oneway ?? '']) }); }
}
console.log(`${process.env.REGION ?? 'shutoken'}: 出られない ${out.filter((x) => x.kind === '出られない').length}・入れない ${out.filter((x) => x.kind === '入れない').length}（高速の出入口につながるもの ${out.filter((x) => x.links.some((l) => /expressway|motorway/.test(l[2]))).length}）`);
if (arg('--out')) fs.writeFileSync(arg('--out'), JSON.stringify(out));
