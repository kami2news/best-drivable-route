// 首都圏の「名前で探す」索引を作る（DEC-030）
// 使い方: node tools/gen-metro-search.mjs [Overpass の URL] → data/regions/shutoken-search.json.gz
// 首都圏の全部の施設を入れると 20 MB を超えるので、行き先になりやすいものに絞る:
//   駅、町名（地名）、商業施設、役所・警察・消防・郵便局・図書館、病院、大学・学校、公園、観光地・宿泊、
//   と、道路網づくりで取った OpenStreetMap の施設（コンビニ・スーパー・ガソリンスタンドなど、shutoken-osm.json.gz）
// 横浜市西部はこれまでの詳しい索引（yokohama-west-search.json.gz）もアプリが合わせて読む。
import fs from 'node:fs';
import zlib from 'node:zlib';
import { kindLabel } from '../app/search.js';
import { decodeCompactOsm } from '../app/loader.js';

const url = process.argv.slice(2).find((a) => a.startsWith('http')) || 'https://maps.mail.ru/osm/tools/overpass/api/interpreter';
const B = JSON.parse(fs.readFileSync('data/regions/shutoken-blocks.json'));
const STEP = 0.25;
const q = (b) => `[out:json][timeout:120][bbox:${b[1]},${b[0]},${b[3]},${b[2]}];(
  nwr[name][railway~"^(station|halt)$"];
  nwr[name][shop~"^(mall|department_store)$"];
  nwr[name][amenity~"^(townhall|police|fire_station|post_office|library|hospital|university|college|school|community_centre)$"];
  nwr[name][leisure~"^(park|stadium|sports_centre)$"];
  nwr[name][tourism~"^(attraction|museum|zoo|theme_park|hotel|aquarium|viewpoint)$"];
);out center tags;
(node[name][place~"^(suburb|quarter|neighbourhood|village|town|hamlet)$"];);out body;`;

fs.mkdirSync('/tmp/metro/search', { recursive: true });
const [W, S, E, N] = B.bbox;
const cells = [];
for (let lon = Math.floor(W / STEP) * STEP; lon < E; lon += STEP) for (let lat = Math.floor(S / STEP) * STEP; lat < N; lat += STEP) cells.push([+lon.toFixed(2), +lat.toFixed(2), +(lon + STEP).toFixed(2), +(lat + STEP).toFixed(2)]);
// 作る区画にかからない所（県外・海）は取らない
const lonOf = (x) => (x / 2 ** B.z) * 360 - 180, latOf = (y) => (180 / Math.PI) * Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** B.z)));
const use = cells.filter(([w, s, e, n]) => B.blocks.some(([x, y]) => lonOf(x) < e && lonOf(x + 1) > w && latOf(y + 1) < n && latOf(y) > s));
cells.length = 0; cells.push(...use);
let n = 0;
for (const c of cells) {
  const f = `/tmp/metro/search/${c[0]}_${c[1]}.json`;
  n++;
  if (fs.existsSync(f)) continue;
  for (let t = 0; t < 40; t++) {
    const res = await fetch(url, { method: 'POST', body: 'data=' + encodeURIComponent(q(c)), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }).catch(() => null);
    if (res?.ok) { const txt = await res.text(); if (txt.trim().startsWith('{') && !txt.includes('runtime error')) { fs.writeFileSync(f, txt); break; } }
    await new Promise((r) => setTimeout(r, 3000));
  }
  console.log(`${n}/${cells.length} ${c.join(',')} ${fs.existsSync(f) ? 'ok' : '失敗'}`);
}

const K = 1e5, X = (lon) => Math.round((lon - W) * K), Y = (lat) => Math.round((lat - S) * K);
const places = [], items = [], seen = new Set();
const add = (lon, lat, name, kind, reading = '') => {
  const key = `${name}|${Math.round(lon * 500)}|${Math.round(lat * 500)}`; // 同じ名前の 200 m ほどの重複をまとめる
  if (seen.has(key)) return;
  seen.add(key);
  items.push([X(lon), Y(lat), name, kind, '', reading]);
};
for (const c of cells) {
  const f = `/tmp/metro/search/${c[0]}_${c[1]}.json`;
  if (!fs.existsSync(f)) continue;
  for (const el of JSON.parse(fs.readFileSync(f)).elements) {
    const t = el.tags || {};
    const lon = el.lon ?? el.center?.lon, lat = el.lat ?? el.center?.lat;
    if (!Number.isFinite(lon)) continue;
    const reading = t['name:ja-Hira'] || t['name:ja_kana'] || t['name:ja-Kana'] || '';
    if (t.place && el.type === 'node') { places.push([X(lon), Y(lat), t.name]); add(lon, lat, t.name, '地名', reading); continue; }
    add(lon, lat, t.name, kindLabel(t), reading);
  }
}
// 道路網づくりで取った施設（コンビニ・スーパー・ガソリンスタンドなど）
const osm = decodeCompactOsm(JSON.parse(zlib.gunzipSync(fs.readFileSync('data/regions/shutoken-osm.json.gz'))));
const KIND_OF = { コンビニ: 'コンビニ', スーパー: 'スーパー', ガソリンスタンド: 'ガソリンスタンド', 駅: '駅', 商業施設: '商業施設', ホームセンター: '店', ドラッグストア: '薬局・ドラッグストア', 薬局: '薬局・ドラッグストア', 病院: '病院・医院', 銀行: '銀行', 郵便局: '公共施設', 警察: '公共施設', 消防署: '公共施設', 役所: '公共施設', ファストフード: '飲食店', 飲食店: '飲食店', 車の販売店: '店', 学校: '学校' };
for (const p of osm.pois) add(p.lon, p.lat, p.name, KIND_OF[p.kind] ?? '店');

// いちばん近い町名（「セブンイレブン 新宿」のように探せるように）
const grid = new Map(), C = 800;
for (const p of places) { const k = `${Math.floor(p[0] / C)},${Math.floor(p[1] / C)}`; if (!grid.has(k)) grid.set(k, []); grid.get(k).push(p); }
for (const it of items) {
  if (it[3] === '地名') continue;
  let best = null, bd = Infinity;
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const p of grid.get(`${Math.floor(it[0] / C) + i},${Math.floor(it[1] / C) + j}`) || []) {
    const d = Math.hypot(p[0] - it[0], (p[1] - it[1]) * 1.23); if (d < bd) { bd = d; best = p[2]; }
  }
  it[4] = best ?? '';
}
const out = { meta: { base: [W, S], scale: K, source: 'OpenStreetMap contributors (ODbL)', builtOn: new Date().toISOString().slice(0, 10) }, items: items.map((it) => (it[5] ? it : it.slice(0, 5))) };
const gz = zlib.gzipSync(JSON.stringify(out), { level: 9 });
fs.writeFileSync('data/regions/shutoken-search.json.gz', gz);
const byKind = {};
for (const it of items) byKind[it[3]] = (byKind[it[3]] || 0) + 1;
console.log(`索引 ${items.length} 件（地名 ${places.length}）、${(gz.length / 1048576).toFixed(1)} MB`, byKind);
