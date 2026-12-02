// 地域の「名前で探す」ための索引を作る（DEC-023）
// OpenStreetMap の名前のある施設・駅・バス停・公園など。それぞれにいちばん近い町名を付け、「セブンイレブン 鶴ヶ峰」のように探せるようにする。
// 使い方: node tools/gen-region-search.mjs [Overpass の URL]  → data/regions/yokohama-west-search.json.gz
import fs from 'node:fs';
import zlib from 'node:zlib';
import { REGION } from '../app/loader.js';
import { kindLabel } from '../app/search.js';

const url = process.argv[2] || 'https://maps.mail.ru/osm/tools/overpass/api/interpreter';
const [w, s, e, n] = REGION.bbox, b = `${s},${w},${n},${e}`;
const q = `[out:json][timeout:300];(
  nwr[name][~"^(amenity|shop|tourism|leisure|healthcare|office|craft|historic|club|sport)$"~"."](${b});
  nwr[name][railway~"^(station|halt)$"](${b});
  node[name][highway=bus_stop](${b});
  nwr[name][building~"^(school|hospital|public|civic|government|university|college|train_station|commercial|retail|apartments|office|temple|shrine|church)$"](${b});
);out center tags;
(node[name][place~"^(quarter|neighbourhood|village|hamlet|locality)$"](${b}););out body;`;
const res = await fetch(url, { method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
if (!res.ok) throw new Error(`Overpass ${res.status}`);
const raw = await res.json();
const K = 1e5, X = (lon) => Math.round((lon - w) * K), Y = (lat) => Math.round((lat - s) * K);
const places = [], items = [], seen = new Set();
for (const el of raw.elements) {
  const t = el.tags || {};
  const lon = el.lon ?? el.center?.lon, lat = el.lat ?? el.center?.lat;
  if (!Number.isFinite(lon)) continue;
  if (t.place && el.type === 'node') { places.push([X(lon), Y(lat), t.name]); continue; }
  const kind = kindLabel(t);
  const key = `${t.name}|${Math.round(lon * 2000)}|${Math.round(lat * 2000)}`; // 同じ名前の近い重複（バス停の上り下りなど）をまとめる
  if (seen.has(key)) continue;
  seen.add(key);
  items.push([X(lon), Y(lat), t.name, kind, t['name:ja-Hira'] || t['name:ja_kana'] || t['name:ja-Kana'] || '']);
}
// いちばん近い町名
const grid = new Map(), C = 800; // 約 0.008°
for (const p of places) { const k = `${Math.floor(p[0] / C)},${Math.floor(p[1] / C)}`; if (!grid.has(k)) grid.set(k, []); grid.get(k).push(p); }
const nearestPlace = (x, y) => {
  let best = null, bd = Infinity;
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const p of grid.get(`${Math.floor(x / C) + i},${Math.floor(y / C) + j}`) || []) {
    const d = Math.hypot(p[0] - x, (p[1] - y) * 1.23); if (d < bd) { bd = d; best = p[2]; }
  }
  return best ?? '';
};
const out = { meta: { source: 'OpenStreetMap contributors (ODbL) via Overpass API', date: (raw.osm3s?.timestamp_osm_base || new Date().toISOString()).slice(0, 10), base: [w, s], scale: K },
  items: items.map(([x, y, name, kind, reading]) => (reading ? [x, y, name, kind, nearestPlace(x, y), reading] : [x, y, name, kind, nearestPlace(x, y)])) };
const gz = zlib.gzipSync(JSON.stringify(out), { level: 9 });
fs.writeFileSync('data/regions/yokohama-west-search.json.gz', gz);
console.log(`施設など ${out.items.length} 件（町名 ${places.length}）、${(gz.length / 1024).toFixed(0)} KB`);
