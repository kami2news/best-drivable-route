// 地域のナビ用ベクトルタイル（ズーム 12〜16）を作る（DEC-027）
// 使い方: node tools/gen-region-tiles.mjs [Overpass の URL]  → data/tiles/yokohama-west/{z}/{x}/{y}.pbf
//
// 地理院のベクトルタイルはズームが下がるほど道路の線を間引くため、13〜15 で角張って見える。
// 地図の質を上げるため、地域の中だけは自分でタイルを作る:
//  - roads: 経路計算に使っている道路（地理院の道路中心線のズーム 16 の線＝いちばん細かい線）。
//           ズームごとに 0.4 px 相当までしか間引かないので、どのズームでも線がなめらか。
//  - area:  OpenStreetMap の水面・緑地・公園・学校・病院・商業地など（間引きの少ない元の形）。
// 出力は z/x/y.pbf の静的なファイル（GitHub Pages にそのまま置ける）。gzip はしない（ブラウザが解凍しないため）。
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import * as gvt from 'geojson-vt';
const GeoJSONVT = gvt.default ?? gvt.GeoJSONVT;
import vtpbf from 'vt-pbf';
import { REGION } from '../app/loader.js';
import { roadsOf } from '../app/mapdetail.js';

const OUT = 'data/tiles/yokohama-west';
const MINZ = 13, MAXZ = 16;
const url = process.argv[2] || 'https://maps.mail.ru/osm/tools/overpass/api/interpreter';
const [W, S, E, N] = REGION.bbox;

// ---- 道路（地域の区画ファイルから）
const dir = 'data/regions/yokohama-west';
const idx = JSON.parse(fs.readFileSync(path.join(dir, 'index.json')));
const seen = new Set();
const roads = [];
for (const key of idx.chunks) {
  let b = fs.readFileSync(path.join(dir, 'c', `${key}.json.gz`));
  b = zlib.gunzipSync(b);
  const chunk = JSON.parse(b);
  const names = new Map(chunk.links.map((l) => [l.id, l]));
  for (const f of roadsOf(chunk, idx.origin)) {
    if (seen.has(f.properties.key)) continue;
    seen.add(f.properties.key);
    const l = names.get(f.properties.key);
    f.properties = { cls: f.properties.cls, w: f.properties.w, ...(l?.oneway ? { ow: 1 } : {}) };
    roads.push(f);
  }
}
console.log(`道路 ${roads.length} 本`);

// ---- 面（OpenStreetMap）
const AREA_Q = (s, w, n, e) => `[out:json][timeout:180][bbox:${s},${w},${n},${e}];
(
  wr[natural~"^(water|wood|scrub|grassland)$"];
  wr[waterway~"^(riverbank|dock)$"];
  wr[landuse~"^(forest|grass|meadow|farmland|orchard|allotments|cemetery|retail|commercial|industrial|railway|recreation_ground|village_green|reservoir|basin)$"];
  wr[leisure~"^(park|pitch|golf_course|playground|garden|sports_centre|stadium)$"];
  wr[amenity~"^(school|university|college|kindergarten|hospital|parking)$"];
);
out geom;`;

function classOf(t) {
  if (t.natural === 'water' || t.waterway || ['reservoir', 'basin'].includes(t.landuse)) return 'water';
  if (['wood', 'scrub'].includes(t.natural) || t.landuse === 'forest') return 'wood';
  if (['park', 'garden', 'playground'].includes(t.leisure) || ['recreation_ground', 'village_green'].includes(t.landuse)) return 'park';
  if (['pitch', 'golf_course', 'sports_centre', 'stadium'].includes(t.leisure)) return 'pitch';
  if (['school', 'university', 'college', 'kindergarten'].includes(t.amenity)) return 'school';
  if (t.amenity === 'hospital') return 'hospital';
  if (t.amenity === 'parking') return 'parking';
  if (['retail', 'commercial'].includes(t.landuse)) return 'retail';
  if (['industrial', 'railway'].includes(t.landuse)) return 'industrial';
  if (t.landuse === 'cemetery') return 'cemetery';
  if (['farmland', 'orchard', 'allotments'].includes(t.landuse)) return 'farm';
  return 'grass';
}

/** 関係（multipolygon）の外周・内周の道をつないで輪にする */
function rings(ways) {
  const segs = ways.map((w) => w.map((p) => [p.lon, p.lat])).filter((w) => w.length > 1);
  const out = [];
  const k = (p) => `${p[0].toFixed(7)},${p[1].toFixed(7)}`;
  while (segs.length) {
    let ring = segs.shift();
    let grew = true;
    while (k(ring[0]) !== k(ring[ring.length - 1]) && grew) {
      grew = false;
      for (let i = 0; i < segs.length; i++) {
        const s = segs[i], end = k(ring[ring.length - 1]);
        if (k(s[0]) === end) ring = ring.concat(s.slice(1));
        else if (k(s[s.length - 1]) === end) ring = ring.concat(s.slice(0, -1).reverse());
        else continue;
        segs.splice(i, 1); grew = true; break;
      }
    }
    if (ring.length >= 4 && k(ring[0]) === k(ring[ring.length - 1])) out.push(ring);
  }
  return out;
}

// 一度に頼むと断られる（504）ので、地域を 3×3 に分けて取り、同じ道・関係は 1 つにまとめる
// 区画ごとに /tmp に取っておき、途中で断られても取れた所からやり直せるようにする
const raw = { elements: [], osm3s: null };
const got = new Set();
const G = 4;
for (let i = 0; i < G; i++) for (let j = 0; j < G; j++) {
  const cache = `/tmp/navi-area-${G}-${i}-${j}.json`;
  let j1 = fs.existsSync(cache) ? JSON.parse(fs.readFileSync(cache)) : null;
  for (let t = 0; !j1 && t < 8; t++) {
    const w = W + ((E - W) * i) / G, e = W + ((E - W) * (i + 1)) / G, s = S + ((N - S) * j) / G, n = S + ((N - S) * (j + 1)) / G;
    const res = await fetch(url, { method: 'POST', body: 'data=' + encodeURIComponent(AREA_Q(s, w, n, e)), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }).catch(() => null);
    if (res?.ok) { j1 = await res.json(); fs.writeFileSync(cache, JSON.stringify(j1)); break; }
    process.stdout.write(`(${res?.status ?? 'err'})`);
    await new Promise((r) => setTimeout(r, 20000));
  }
  if (!j1) throw new Error('Overpass に断られ続けました。時間をおいてもう一度実行してください（取れた区画は /tmp に残っています）');
  raw.osm3s ??= j1.osm3s;
  for (const el of j1.elements) { const k = el.type + el.id; if (!got.has(k)) { got.add(k); raw.elements.push(el); } }
  process.stdout.write('.');
}
const areas = [];
for (const el of raw.elements) {
  const t = el.tags || {};
  const cls = classOf(t);
  if (el.type === 'way' && el.geometry?.length >= 4) {
    const r = el.geometry.map((p) => [p.lon, p.lat]);
    if (r[0][0] !== r[r.length - 1][0] || r[0][1] !== r[r.length - 1][1]) continue;
    areas.push({ type: 'Feature', properties: { cls }, geometry: { type: 'Polygon', coordinates: [r] } });
  } else if (el.type === 'relation' && el.members) {
    const outer = rings(el.members.filter((m) => m.type === 'way' && m.role !== 'inner' && m.geometry).map((m) => m.geometry));
    const inner = rings(el.members.filter((m) => m.type === 'way' && m.role === 'inner' && m.geometry).map((m) => m.geometry));
    if (!outer.length) continue;
    // 内周はいちばん近い外周に入れる（ここでは簡単に、最初の外周へ。外周が 1 つの関係がほとんど）
    const polys = outer.map((o, i) => (i === 0 ? [o, ...inner] : [o]));
    areas.push({ type: 'Feature', properties: { cls }, geometry: { type: 'MultiPolygon', coordinates: polys } });
  }
}
// 広い面を先に（下に）描く
const areaOf = (f) => { const r = f.geometry.type === 'Polygon' ? f.geometry.coordinates[0] : f.geometry.coordinates[0][0]; let s = 0; for (let i = 1; i < r.length; i++) s += (r[i - 1][0] * r[i][1] - r[i][0] * r[i - 1][1]); return Math.abs(s); };
areas.sort((a, b) => areaOf(b) - areaOf(a));
console.log(`面 ${areas.length} 個（${(raw.osm3s?.timestamp_osm_base || '').slice(0, 10)}）`);

// ---- タイルに切る
const opt = { maxZoom: MAXZ, indexMaxZoom: MAXZ, indexMaxPoints: 0, tolerance: 0.4, extent: 4096, buffer: 96 };
const tr = new GeoJSONVT({ type: 'FeatureCollection', features: roads }, opt);
const ta = new GeoJSONVT({ type: 'FeatureCollection', features: areas }, { ...opt, tolerance: 0.6 });
const lon2x = (lon, z) => Math.floor(((lon + 180) / 360) * 2 ** z);
const lat2y = (lat, z) => Math.floor(((1 - Math.log(Math.tan((lat * Math.PI) / 180) + 1 / Math.cos((lat * Math.PI) / 180)) / Math.PI) / 2) * 2 ** z);
fs.rmSync(OUT, { recursive: true, force: true });
let n = 0, bytes = 0;
for (let z = MINZ; z <= MAXZ; z++) {
  for (let x = lon2x(W, z); x <= lon2x(E, z); x++) {
    for (let y = lat2y(N, z); y <= lat2y(S, z); y++) {
      const layers = {};
      const r = tr.getTile(z, x, y), a = ta.getTile(z, x, y);
      // 13 では細い道（3 m 未満）は描かないので入れない（地図の重さを抑える）
      const rf = z < 14 ? { ...r, features: (r?.features ?? []).filter((f) => f.tags.cls !== 'narrow') } : r;
      if (rf?.features.length) layers.roads = rf;
      // 駐車場の面は 15 から
      const af = z < 15 ? { ...a, features: (a?.features ?? []).filter((f) => f.tags.cls !== 'parking') } : a;
      if (af?.features.length) layers.area = af;
      if (!Object.keys(layers).length) continue;
      const buf = Buffer.from(vtpbf.fromGeojsonVt(layers, { version: 2 }));
      fs.mkdirSync(`${OUT}/${z}/${x}`, { recursive: true });
      fs.writeFileSync(`${OUT}/${z}/${x}/${y}.pbf`, buf);
      n++; bytes += buf.length;
    }
  }
}
fs.writeFileSync(`${OUT}/meta.json`, JSON.stringify({
  bbox: REGION.bbox, minzoom: MINZ, maxzoom: MAXZ, layers: ['roads', 'area'],
  sources: ['国土地理院 道路中心線（ベクトルタイル）を加工', 'OpenStreetMap contributors (ODbL)'],
  osmDate: (raw.osm3s?.timestamp_osm_base || '').slice(0, 10), builtOn: new Date().toISOString().slice(0, 10),
}, null, 1));
console.log(`タイル ${n} 枚、${(bytes / 1048576).toFixed(1)} MB → ${OUT}`);
