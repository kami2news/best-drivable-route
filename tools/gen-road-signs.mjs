// 道路番号の標識の置き場所を作る（DEC-038）。使い方: node tools/gen-road-signs.mjs（都市圏は環境変数 REGION、DEC-039）
// 入力: data/regions/<id>-osmroads.json.gz（OpenStreetMap）→ 出力: data/regions/<id>-signs.json.gz
// REGION=japan: 全国の高速道路のうち、都市圏の外のぶん（tools/gen-japan-expressway.mjs の後に流す）
import fs from 'node:fs';
import { gzipSync, gunzipSync } from 'node:zlib';
import { OsmRoadIndex } from '../prep/enrich.js';
import { signOf, placeSigns, packSigns } from '../prep/roadsigns.js';
import { decodeExpressway } from '../prep/expressway.js';
import { ID, F, REGION } from './region.mjs';
const origin = ID === 'shutoken' ? [139.7, 35.7] : REGION.origin, mLon = 111320 * Math.cos((origin[1] * Math.PI) / 180), gz = (f) => JSON.parse(gunzipSync(fs.readFileSync(f)));
let osm, ways;
if (ID === 'japan') {
  osm = gz(F('expressway.json.gz'));
  const d = decodeExpressway(osm, null, '', (i) => !osm.cover[i]);
  ways = d.links.filter((l) => !l.ramp && l.roadClass === 'expressway' && l.ref).map((l) => { const a = d.nodes.get(l.from), b = d.nodes.get(l.to); return { ...signOf({ highway: 'motorway', ref: l.ref, name: l.name }), xy: [[a.x, a.y], ...l.shape, [b.x, b.y]].flat() }; }).filter((w) => w.kind === 'exp');
} else {
  osm = gz(F('osmroads.json.gz'));
  ways = new OsmRoadIndex(osm, origin).ways.map((w) => ({ ...signOf(w), xy: w.xy })).filter((w) => w.kind);
}
const points = placeSigns(ways);
const out = { source: osm.meta.source, date: osm.meta.date, ...packSigns(points, ([x, y]) => [origin[0] + x / mLon, origin[1] + y / 111320]) };
const buf = gzipSync(JSON.stringify(out), { level: 9 });
fs.writeFileSync(F('signs.json.gz'), buf);
const n = {}; for (const p of points) { const k = `${p.sign.split('-')[0]} 段${p.tier}`; n[k] = (n[k] || 0) + 1; }
console.log(`道 ${ways.length}、標識 ${points.length}、番号 ${out.signs.length} 種、${(buf.length / 1024).toFixed(0)} KB`, n);
for (const k of ['met', 'exp']) console.log(k, out.signs.filter((s) => s.startsWith(k)).join(' '));
