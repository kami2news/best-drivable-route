// 地域の OpenStreetMap の切り出し（信号・バス路線・施設）を作る（DEC-016）
// 使い方: node tools/gen-region-osm.mjs [Overpass の URL]  → data/regions/yokohama-west-osm.json.gz
// ブラウザから Overpass を毎回呼ぶと 30 秒以上かかったり断られたりするため、地域ごとに置いておく。
import fs from 'node:fs';
import zlib from 'node:zlib';
import { REGION, overpassQuery, splitOverpass } from '../app/loader.js';

const url = process.argv[2] || 'https://maps.mail.ru/osm/tools/overpass/api/interpreter';
const q = overpassQuery(REGION.bbox).replace('[timeout:40]', '[timeout:300]');
const res = await fetch(url, { method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
if (!res.ok) throw new Error(`Overpass ${res.status}`);
const raw = await res.json();
const { signals, bus, pois, crossings } = splitOverpass(raw);
const K = 1e5, [L0, A0] = [REGION.bbox[0], REGION.bbox[1]];
const X = (lon) => Math.round((lon - L0) * K), Y = (lat) => Math.round((lat - A0) * K);
const seenWay = new Set();
const out = {
  meta: { source: 'OpenStreetMap contributors (ODbL) via Overpass API', date: (raw.osm3s?.timestamp_osm_base || new Date().toISOString()).slice(0, 10), base: [L0, A0], scale: K, bbox: REGION.bbox },
  sig: signals.map((s) => [X(s.lon), Y(s.lat), s.kind, s.name]),
  poi: pois.map((p) => [X(p.lon), Y(p.lat), p.kind, p.name]),
  lc: crossings.map((c) => [X(c.lon), Y(c.lat)]),
  bus: bus.filter((b) => !seenWay.has(b.wayId) && seenWay.add(b.wayId)).map((b) => {
    let px = 0, py = 0;
    return [b.tags || '', b.pts.map(([lon, lat]) => { const x = X(lon), y = Y(lat), d = `${x - px},${y - py}`; px = x; py = y; return d; }).join(';')];
  }),
};
const gz = zlib.gzipSync(JSON.stringify(out), { level: 9 });
fs.mkdirSync('data/regions', { recursive: true });
fs.writeFileSync('data/regions/yokohama-west-osm.json.gz', gz);
console.log(`踏切 ${out.lc.length}・信号 ${out.sig.length}・施設 ${out.poi.length}・バス路線の道 ${out.bus.length}、${(gz.length / 1024).toFixed(0)} KB（${out.meta.date}）`);
