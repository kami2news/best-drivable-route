// 画面試作用の道路網（data/tsurugamine-area.js）に、首都圏と同じ道路の項目を足す（DEC-031）
// 使い方: node tools/gen-real-area.mjs のあとに node tools/enrich-area.mjs
//   → data/tsurugamine-area.js を書き換える。Flutter 版は node tools/export-flutter-data.mjs で書き出し直す
// 入力: data/regions/shutoken-osmroads.json.gz（tools/gen-metro-osm-roads.mjs）、国土地理院の標高タイル（/tmp/metro/dem/ に取っておく）
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { enrichChunk, OsmRoadIndex, prefOfTokyo } from '../prep/enrich.js';
import { decodePngRgb, demTileHeights, makeElevation } from '../prep/dem.js';

const FILE = new URL('../data/tsurugamine-area.js', import.meta.url);
const ORIGIN = [139.5438, 35.4745]; // tools/gen-real-area.mjs と同じ
const DEM_DIR = '/tmp/metro/dem';
const src = fs.readFileSync(FILE, 'utf8');
const head = src.slice(0, src.indexOf('export const TSURUGAMINE_AREA'));
const { TSURUGAMINE_AREA: area } = await import(FILE.href);
const osm = JSON.parse(zlib.gunzipSync(fs.readFileSync('data/regions/shutoken-osmroads.json.gz')));
const tokyo = JSON.parse(fs.readFileSync('data/regions/tokyo-mainland.json'));
const roads = new OsmRoadIndex(osm, ORIGIN, { prefOf: prefOfTokyo(tokyo.ring) });

fs.mkdirSync(DEM_DIR, { recursive: true });
const tileOf = (z, lon, lat) => { const n = 2 ** z, r = (lat * Math.PI) / 180; return [Math.floor(((lon + 180) / 360) * n), Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n)]; };
const file = (kind, z, x, y) => path.join(DEM_DIR, `${kind}_${z}_${x}_${y}.png`);
async function fetchTile(kind, z, x, y) {
  const f = file(kind, z, x, y);
  if (fs.existsSync(f) || fs.existsSync(f + '.404')) return;
  const r = await fetch(`https://cyberjapandata.gsi.go.jp/xyz/${kind}_png/${z}/${x}/${y}.png`);
  if (r.status === 404) fs.writeFileSync(f + '.404', ''); else if (r.ok) fs.writeFileSync(f, Buffer.from(await r.arrayBuffer()));
}
// 範囲の標高タイルを先に取る（区間の点が少しはみ出しても足りるよう、外側に 1 枚ずつ）
let [w, s, e, n] = [180, 90, -180, -90];
for (const nd of area.nodes) { w = Math.min(w, nd.lon); e = Math.max(e, nd.lon); s = Math.min(s, nd.lat); n = Math.max(n, nd.lat); }
const [x0, y1] = tileOf(15, w, s), [x1, y0] = tileOf(15, e, n);
for (let x = x0 - 1; x <= x1 + 1; x++) for (let y = y0 - 1; y <= y1 + 1; y++) { await fetchTile('dem5a', 15, x, y); if (fs.existsSync(file('dem5a', 15, x, y) + '.404')) await fetchTile('dem10b', 14, x >> 1, y >> 1); }
const cache = new Map();
const elevation = makeElevation((kind, z, x, y) => {
  const f = file(kind, z, x, y);
  if (!cache.has(f)) cache.set(f, fs.existsSync(f) ? demTileHeights(decodePngRgb(fs.readFileSync(f))) : null);
  return cache.get(f);
});

const st = enrichChunk(area, { origin: ORIGIN, roads, elevation, date: new Date().toISOString().slice(0, 10), osmDate: osm.meta.date });
delete st.observations;
area.meta.enriched = { on: new Date().toISOString().slice(0, 10), osmRoadsDate: osm.meta.date, dem: '国土地理院 標高タイル（DEM5A・DEM10B）' };
const head2 = head.includes('道路名・車線') ? head : head.replace(/\n$/, '') + '\n// 道路名・路線番号・車線数・一方通行の補い：© OpenStreetMap contributors（ODbL）／勾配：国土地理院 標高タイル（tools/enrich-area.mjs）\n';
fs.writeFileSync(FILE, head2 + 'export const TSURUGAMINE_AREA = ' + JSON.stringify(area) + ';\n');
console.log(JSON.stringify(st));
