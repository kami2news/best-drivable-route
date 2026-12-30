// 首都圏の道路網に、道路名・路線番号・車線数・最高速度・一方通行・橋とトンネル（OpenStreetMap）、
// 勾配（国土地理院の標高タイル）、カーブの半径（道路の形）を足す（DEC-031）
// 使い方: node tools/enrich-roads.mjs [--minutes 50] [--only 14543-6463] [--no-dem] [--db data/shutoken.sqlite] [--redo]
//  - 入力: data/regions/shutoken/{c,m}/*.json.gz（tools/build-metro.mjs が作った区画）、
//          data/regions/shutoken-osmroads.json.gz（tools/gen-metro-osm-roads.mjs）
//  - 区画のファイルをその場で書き換える。済んだ区画は /tmp/metro/enrich-done.json に書き、もう一度実行すると続きから。
//  - 標高タイルは /tmp/metro/dem/ に取っておく（DEM5A がない所は DEM10B）。
//  - --db を付けると、採用した値をリンクに、根拠を link_attr_observations に溜める。
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { enrichChunk, OsmRoadIndex, prefOfTokyo } from '../prep/enrich.js';
import { decodePngRgb, demTileHeights, makeElevation } from '../prep/dem.js';
import { toLonLat } from '../app/loader.js';
import { readChunk, writeChunk } from './chunk-io.mjs';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const MINUTES = Number(arg('--minutes', 50));
const ONLY = arg('--only', null);
const DB_PATH = arg('--db', null);
const NO_DEM = process.argv.includes('--no-dem');
const DIR = 'data/regions/shutoken';
// --touched: build-metro.mjs --add が書いた区画だけ。--shard 0/2: 分けて同時に流す（DEC-034）
const TOUCHED = process.argv.includes('--touched') ? new Set(JSON.parse(fs.readFileSync('/tmp/metro/touched.json'))) : null;
const SHARD = arg('--shard', null)?.split('/').map(Number) ?? null;
const DONE = `/tmp/metro/enrich-done${SHARD ? SHARD[0] : ''}.json`;
const DEM_DIR = '/tmp/metro/dem';
const index = JSON.parse(fs.readFileSync(path.join(DIR, 'index.json')));
const origin = index.origin;
const today = new Date().toISOString().slice(0, 10);

fs.mkdirSync(DEM_DIR, { recursive: true });
const done = !process.argv.includes('--redo') && fs.existsSync(DONE) ? JSON.parse(fs.readFileSync(DONE)) : { files: {}, stats: {} };

// --dem-only: 標高タイルを取っておくだけ（OSM の取得と並行して先に進めるとき）
const DEM_ONLY = process.argv.includes('--dem-only');
let osm = { meta: {} }, roads = null;
if (!DEM_ONLY) {
  osm = JSON.parse(zlib.gunzipSync(fs.readFileSync('data/regions/shutoken-osmroads.json.gz')));
  const tokyo = JSON.parse(fs.readFileSync('data/regions/tokyo-mainland.json'));
  roads = new OsmRoadIndex(osm, origin, { prefOf: prefOfTokyo(tokyo.ring) });
  console.log(`OSM の道 ${roads.count.toLocaleString()} 本（${osm.meta.date}）`);
}

// ---- 標高タイル（取りに行くのは非同期、計算の中では取っておいたものを同期で読む）
const decoded = new Map(); // 'kind/z/x/y' → Float32Array | null
const tilePath = (kind, z, x, y) => path.join(DEM_DIR, `${kind}_${z}_${x}_${y}.png`);
async function fetchTile(kind, z, x, y) {
  const f = tilePath(kind, z, x, y);
  if (fs.existsSync(f) || fs.existsSync(f + '.404')) return;
  for (let t = 0; t < 5; t++) {
    const r = await fetch(`https://cyberjapandata.gsi.go.jp/xyz/${kind}_png/${z}/${x}/${y}.png`).catch(() => null);
    if (r?.status === 404) { fs.writeFileSync(f + '.404', ''); return; }
    if (r?.ok) { fs.writeFileSync(f, Buffer.from(await r.arrayBuffer())); return; }
    await new Promise((res) => setTimeout(res, 1000 * (t + 1)));
  }
}
function getTile(kind, z, x, y) {
  const k = `${kind}/${z}/${x}/${y}`;
  if (decoded.has(k)) return decoded.get(k);
  const f = tilePath(kind, z, x, y);
  let t = null;
  if (fs.existsSync(f)) try { t = demTileHeights(decodePngRgb(fs.readFileSync(f))); } catch { t = null; }
  if (decoded.size > 400) decoded.delete(decoded.keys().next().value);
  decoded.set(k, t);
  return t;
}
const elevation = makeElevation(getTile);
const tileOf = (z, lon, lat) => { const n = 2 ** z, r = (lat * Math.PI) / 180; return [Math.floor(((lon + 180) / 360) * n), Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n)]; };
async function prefetchDem(chunk) {
  const want = new Set();
  const nodes = new Map(chunk.nodes.map((n) => [n.id, n]));
  for (const l of chunk.links) {
    const pts = [nodes.get(l.from), nodes.get(l.to)].filter(Boolean).map((n) => [n.lon, n.lat]).concat((l.shape || []).map((xy) => toLonLat(origin, xy)));
    for (const [lon, lat] of pts) want.add(tileOf(15, lon, lat).join('/'));
  }
  const list = [...want].map((s) => s.split('/').map(Number));
  let i = 0;
  await Promise.all(Array.from({ length: 12 }, async () => { while (i < list.length) { const [x, y] = list[i++]; await fetchTile('dem5a', 15, x, y); } }));
  // DEM5A がない所は DEM10B（z14）
  const need10 = new Set();
  for (const [x, y] of list) if (fs.existsSync(tilePath('dem5a', 15, x, y) + '.404')) need10.add(`${x >> 1}/${y >> 1}`);
  for (const s of need10) { const [x, y] = s.split('/').map(Number); await fetchTile('dem10b', 14, x, y); }
}

// ---- DB（任意）
let db = null, saveArea, addAttrObservations;
if (DB_PATH) {
  ({ saveArea, addAttrObservations } = await import('../db/store.mjs'));
  const { openDb } = await import('../db/store.mjs');
  db = openDb(DB_PATH);
}

const files = [];
for (const kind of ['c', 'm']) for (const f of fs.readdirSync(path.join(DIR, kind)).sort()) {
  const key = f.replace('.json.gz', '');
  if (ONLY && key !== ONLY) continue;
  if (TOUCHED && !TOUCHED.has(`${kind}/${key}`)) continue;
  if (SHARD && (Number(key.split('-')[0]) + Number(key.split('-')[1])) % SHARD[1] !== SHARD[0]) continue;
  files.push([kind, key]);
}
const t0 = Date.now();
let n = 0;
const total = done.stats.total ?? {};
for (const [kind, key] of files) {
  const id = `${kind}/${key}`;
  if (done.files[id] && !ONLY) continue;
  if ((Date.now() - t0) / 60000 > MINUTES) { console.log('時間の区切りで止めます（もう一度実行すると続きから）'); break; }
  const file = path.join(DIR, kind, `${key}.json.gz`);
  const chunk = readChunk(file);
  if (!NO_DEM) await prefetchDem(chunk);
  if (DEM_ONLY) { if (++n % 100 === 0) console.log(`標高タイル ${n}/${files.length}`); continue; }
  const st = enrichChunk(chunk, { origin, roads, elevation: NO_DEM ? null : elevation, date: today, osmDate: osm.meta.date });
  writeChunk(file, chunk);
  if (db && kind === 'c') {
    saveArea(db, 'shutoken', { meta: { name: index.name, origin }, nodes: [], links: chunk.links.map(({ classLevels, ...l }) => l) });
    for (const [linkId, obs] of st.observations) addAttrObservations(db, 'shutoken', linkId, obs);
  }
  delete st.observations;
  for (const [k, v] of Object.entries(st)) total[k] = (total[k] ?? 0) + v;
  done.files[id] = true;
  done.stats.total = total;
  if (++n % 20 === 0) {
    fs.writeFileSync(DONE, JSON.stringify(done));
    const all = files.length, fin = Object.keys(done.files).length;
    console.log(`${fin}/${all}（${((Date.now() - t0) / 60000).toFixed(1)} 分）`, JSON.stringify(total));
  }
}
fs.writeFileSync(DONE, JSON.stringify(done));
const fin = Object.keys(done.files).length;
console.log(`済み ${fin}/${files.length}`, JSON.stringify(total));
if (fin >= files.length && !ONLY && !TOUCHED) {
  index.enrichedOn = today;
  index.enrich = { osmRoadsDate: osm.meta.date, dem: '国土地理院 標高タイル（DEM5A・DEM10B）', stats: total };
  fs.writeFileSync(path.join(DIR, 'index.json'), JSON.stringify(index));
  console.log('index.json に記録しました');
}
