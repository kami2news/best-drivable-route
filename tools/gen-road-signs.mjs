// 道路番号の標識の置き場所を作る（DEC-038）。使い方: node tools/gen-road-signs.mjs
// 入力: data/regions/shutoken-osmroads.json.gz（OpenStreetMap）→ 出力: data/regions/shutoken-signs.json.gz
import fs from 'node:fs';
import { gzipSync, gunzipSync } from 'node:zlib';
import { OsmRoadIndex } from '../prep/enrich.js';
import { signOf, placeSigns, packSigns } from '../prep/roadsigns.js';
const dir = new URL('../data/regions/', import.meta.url), origin = [139.7, 35.7], mLon = 111320 * Math.cos((origin[1] * Math.PI) / 180);
const osm = JSON.parse(gunzipSync(fs.readFileSync(new URL('shutoken-osmroads.json.gz', dir))));
const ways = new OsmRoadIndex(osm, origin).ways.map((w) => ({ ...signOf(w), xy: w.xy })).filter((w) => w.kind);
const points = placeSigns(ways);
const out = { source: osm.meta.source, date: osm.meta.date, ...packSigns(points, ([x, y]) => [origin[0] + x / mLon, origin[1] + y / 111320]) };
const gz = gzipSync(JSON.stringify(out), { level: 9 });
fs.writeFileSync(new URL('shutoken-signs.json.gz', dir), gz);
const n = {}; for (const p of points) { const k = `${p.sign.split('-')[0]} 段${p.tier}`; n[k] = (n[k] || 0) + 1; }
console.log(`道 ${ways.length}、標識 ${points.length}、番号 ${out.signs.length} 種、${(gz.length / 1024).toFixed(0)} KB`, n);
for (const k of ['met', 'exp']) console.log(k, out.signs.filter((s) => s.startsWith(k)).join(' '));
