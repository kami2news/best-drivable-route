// 地域の道路網を DB に溜め、配る用の区画ファイルを書き出す（DEC-017）
// 使い方: node tools/build-region.mjs [DB のパス（既定 data/navi.sqlite）]
//  1. 地域全体の道路網を作る（国土地理院の道路中心線・道路縁、JARTIC、OSM の切り出しを重ねる。app/loader.js と同じ手順）
//  2. DB（SQLite）に溜める。幅員の観測は出典・日付ごとに足していく。区分別の狭路レベルを前計算する
//  3. DB から読み直し、z14 のタイル単位の区画に分けて data/regions/<id>/ に書き出す（ブラウザは必要な区画だけ読む）
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { loadNetwork, REGION, toLonLat } from '../app/loader.js';
import { openDb, saveParamsAndClasses, saveVehicleModels, saveArea, computeClassLevels, loadArea } from '../db/store.mjs';
import { VEHICLE_SPECS, VEHICLES_CHECKED } from '../data/vehicles.js';
import { PARAMS } from '../engine/params.js';
import { validateArea } from '../engine/schema.js';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const dbPath = process.argv[2] || path.join(root, 'data/navi.sqlite');
const outDir = path.join(root, 'data/regions', REGION.id);
export const CHUNK_Z = 14;

const fetchFn = async (url, o) => (url.startsWith('file:') ? new Response(fs.readFileSync(new URL(url))) : fetch(url, o));
const [w, s, e, n] = REGION.bbox;
const t0 = Date.now();
let last = '';
const net = await loadNetwork([{ lon: w, lat: s }, { lon: e, lat: n }], {
  fetchFn, base: `file://${root}/`, marginM: 0, maxTiles: 5000,
  onProgress: (m) => { const k = m.replace(/（.*/, ''); if (k !== last) { last = k; console.log(`  ${((Date.now() - t0) / 1000).toFixed(0)} 秒 ${k}`); } },
});
console.log('道路網', net.area.nodes.length, 'ノード', net.area.links.length, 'リンク', JSON.stringify(net.stats));
const v = validateArea(net.area);
if (!v.ok) { console.error(v.errors.slice(0, 10)); throw new Error('道路網の検証に失敗'); }
net.area.meta = { ...net.area.meta, name: REGION.name, origin: net.origin, bbox: REGION.bbox, builtOn: new Date().toISOString().slice(0, 10), stats: net.stats };

// ---- DB に溜める
const db = openDb(dbPath);
saveParamsAndClasses(db);
saveVehicleModels(db, VEHICLE_SPECS, VEHICLES_CHECKED);
saveArea(db, REGION.id, net.area);
const nLevels = computeClassLevels(db, REGION.id);
console.log(`DB ${dbPath}: 区分別レベル ${nLevels} 件`);

// ---- DB から読み直して区画に分ける
const area = loadArea(db, REGION.id);
db.close();
const tx = (lon) => Math.floor(((lon + 180) / 360) * 2 ** CHUNK_Z);
const ty = (lat) => { const r = (lat * Math.PI) / 180; return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** CHUNK_Z); };
const nodeById = new Map(area.nodes.map((nd) => [nd.id, nd]));
const chunks = new Map();
const chunk = (k) => chunks.get(k) ?? (chunks.set(k, { nodes: new Set(), links: [] }), chunks.get(k));
const chunkOfXY = ([x, y]) => { const [lon, lat] = toLonLat(net.origin, [x, y]); return `${tx(lon)}-${ty(lat)}`; };
for (const p of net.area.pois || []) (chunk(chunkOfXY([p.x, p.y])).pois ??= []).push(p); // 目印の施設（DB には入れていない）
for (const l of area.links) {
  const a = nodeById.get(l.from), b = nodeById.get(l.to);
  const pts = [[a.lon, a.lat], ...(l.shape || []).map((xy) => toLonLat(net.origin, xy)), [b.lon, b.lat]];
  const keys = new Set(pts.map(([lon, lat]) => `${tx(lon)}-${ty(lat)}`));
  for (const k of keys) { const c = chunk(k); c.links.push(l); c.nodes.add(a); c.nodes.add(b); }
}
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(path.join(outDir, 'c'), { recursive: true });
let total = 0;
for (const [k, c] of chunks) {
  const gz = zlib.gzipSync(JSON.stringify({ nodes: [...c.nodes], links: c.links, pois: c.pois || [] }), { level: 9 });
  fs.writeFileSync(path.join(outDir, 'c', `${k}.json.gz`), gz);
  total += gz.length;
}
const index = {
  id: REGION.id, name: REGION.name, bbox: REGION.bbox, origin: net.origin, z: CHUNK_Z, chunks: [...chunks.keys()].sort(),
  paramsVersion: PARAMS.version, builtOn: area.meta.builtOn ?? new Date().toISOString().slice(0, 10),
  counts: { nodes: area.nodes.length, links: area.links.length }, stats: net.stats, note: area.meta.note,
};
fs.writeFileSync(path.join(outDir, 'index.json'), JSON.stringify(index));
console.log(`区画 ${chunks.size} 個、合計 ${(total / 1024 / 1024).toFixed(1)} MB → ${path.relative(root, outDir)}（${((Date.now() - t0) / 1000).toFixed(0)} 秒）`);
