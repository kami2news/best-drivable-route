// 実際の地域の道路網を、利用者のブラウザでその場で組み立てる（DEC-016）
// 出発地・経由地・目的地を囲む範囲だけ、次のデータを読み込んで重ねる:
//   国土地理院 道路中心線（experimental_rdcl、z16）… 道路のつながりと幅員区分
//   国土地理院 地理院地図Vector の道路縁（optimal_bvmap-v1 RdEdg、z16）… 幅を計算
//   OpenStreetMap（Overpass API）… 信号・交差点名・バス路線・目印の施設
//   JARTIC 交通規制情報（このサイトに置いた切り出し）… 一方通行・通行止め・最高速度・一時停止・横断歩道
// どれも利用者のブラウザから直接読む（このサイトのサーバーは使わない）。
import { unpackChunk } from '../prep/pack.js';
import { applyClosures } from '../prep/closures.js';
import { rdclToArea, largestComponent } from '../prep/gsi-rdcl.js';
import { attachPois } from '../prep/poi.js';
import { applyExpressway } from '../prep/expressway.js';
import { sanitizeNetwork } from '../prep/sanity.js';
import { decodeCompactJartic, applyJartic, applyWidthEvidence, attachSignalEstimates, nodesNear, linksNear, linkGeom } from '../prep/fusion.js';

/** 対象の地域（この範囲の JARTIC を置いている） */
export const REGION = Object.freeze({
  // 関東 1 都 6 県（DEC-029 の首都圏を DEC-034 で広げた）。道路網は data/regions/shutoken/ の区画（tools/build-metro.mjs）。
  // JARTIC はいま横浜市西部の切り出しだけ（区画の外は規制なし）。自前の地図タイルと店名の検索も横浜市西部だけ
  id: 'shutoken', name: '関東（1 都 6 県）',
  bbox: [138.39702, 34.61682, 141.12493, 37.15506], jartic: 'data/regions/yokohama-west-jartic.json.gz', jarticMonth: '2026-10',
  osm: 'data/regions/shutoken-osm.json.gz',
  expressway: 'data/regions/shutoken-expressway.json.gz', // 高速道路の差し替え（DEC-032）
  traffic: 'data/regions/shutoken-traffic.json.gz', // 時間帯ごとの混雑の遅れ（DEC-033）
  closures: 'data/regions/shutoken-closures.json', // 冬期閉鎖（DEC-034）
});

export const LIVE_ATTRIBUTION = '地図：国土地理院ベクトルタイルを加工／道路：国土地理院／規制：JARTIC 交通規制情報／信号・施設・バス路線：© OpenStreetMap contributors／混雑：国土交通省「令和3年度 全国道路・街路交通情勢調査」を加工';

const Z = 16;
const tileX = (lon) => Math.floor(((lon + 180) / 360) * 2 ** Z);
const tileY = (lat) => { const r = (lat * Math.PI) / 180; return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** Z); };
const tileLon = (x) => (x / 2 ** Z) * 360 - 180;
const tileLat = (y) => { const n = Math.PI - (2 * Math.PI * y) / 2 ** Z; return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n))); };

/** 地点を囲む範囲（度）。marginM だけ広げ、対象の地域の外は切る */
export function boundsFor(points, marginM = 1200, region = REGION) {
  const lons = points.map((p) => p.lon), lats = points.map((p) => p.lat);
  const lat0 = (Math.min(...lats) + Math.max(...lats)) / 2;
  const dLat = marginM / 111320, dLon = marginM / (111320 * Math.cos((lat0 * Math.PI) / 180));
  const [w, s, e, n] = region.bbox;
  return [Math.max(w, Math.min(...lons) - dLon), Math.max(s, Math.min(...lats) - dLat), Math.min(e, Math.max(...lons) + dLon), Math.min(n, Math.max(...lats) + dLat)];
}

export const inRegion = (p, region = REGION) => p.lon >= region.bbox[0] && p.lon <= region.bbox[2] && p.lat >= region.bbox[1] && p.lat <= region.bbox[3];

/** 範囲にかかる z16 のタイル */
export function tilesFor(bbox) {
  const out = [];
  for (let x = tileX(bbox[0]); x <= tileX(bbox[2]); x++) for (let y = tileY(bbox[3]); y <= tileY(bbox[1]); y++) out.push([x, y]);
  return out;
}

// ---------------------------------------------------------------- MVT（ベクトルタイル）の読み取り

export function decodeMvt(buf) {
  const b = new Uint8Array(buf);
  let p = 0;
  const varint = () => { let r = 0, s = 0, x; do { x = b[p++]; r += (x & 0x7f) * 2 ** s; s += 7; } while (x & 0x80); return r; };
  const skip = (w) => { if (w === 0) varint(); else if (w === 1) p += 8; else if (w === 2) { const l = varint(); p += l; } else if (w === 5) p += 4; };
  const str = (l) => { const s = new TextDecoder().decode(b.subarray(p, p + l)); p += l; return s; };
  const layers = {};
  function feat(end) {
    const F = { tags: [], type: 0, geom: [] };
    while (p < end) {
      const t = varint(), f = t >> 3, w = t & 7;
      if (f === 2) { const n = varint(), e = p + n; while (p < e) F.tags.push(varint()); }
      else if (f === 3) F.type = varint();
      else if (f === 4) { const n = varint(), e = p + n; while (p < e) F.geom.push(varint()); }
      else skip(w);
    }
    p = end;
    return F;
  }
  function val(end) {
    let v = null;
    while (p < end) {
      const t = varint(), f = t >> 3, w = t & 7;
      if (f === 1) v = str(varint());
      else if (f === 2) { v = new DataView(b.buffer, b.byteOffset + p, 4).getFloat32(0, true); p += 4; }
      else if (f === 3) { v = new DataView(b.buffer, b.byteOffset + p, 8).getFloat64(0, true); p += 8; }
      else if (f === 4 || f === 5) v = varint();
      else if (f === 6) { const z = varint(); v = (z >> 1) ^ -(z & 1); }
      else if (f === 7) v = !!varint();
      else skip(w);
    }
    p = end;
    return v;
  }
  function layer(end) {
    const L = { name: '', keys: [], vals: [], feats: [], extent: 4096 };
    while (p < end) {
      const t = varint(), f = t >> 3, w = t & 7;
      if (f === 1) L.name = str(varint());
      else if (f === 2) { const l = varint(); L.feats.push(feat(p + l)); }
      else if (f === 3) L.keys.push(str(varint()));
      else if (f === 4) { const l = varint(); L.vals.push(val(p + l)); }
      else if (f === 5) L.extent = varint();
      else skip(w);
    }
    p = end;
    return L;
  }
  while (p < b.length) { const t = varint(), f = t >> 3, w = t & 7; if (f === 3) { const l = varint(); const L = layer(p + l); layers[L.name] = L; } else skip(w); }
  return layers;
}

/** 線・面の座標の並び（タイル内の座標） */
export function geomLines(g) {
  const out = [];
  let x = 0, y = 0, cur = null, i = 0;
  while (i < g.length) {
    const c = g[i++], id = c & 7, n = c >> 3;
    if (id === 1 || id === 2) {
      for (let k = 0; k < n; k++) {
        const dx = g[i++], dy = g[i++];
        x += (dx >> 1) ^ -(dx & 1); y += (dy >> 1) ^ -(dy & 1);
        if (id === 1) { cur = []; out.push(cur); }
        cur.push([x, y]);
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------- 道路中心線（GeoJSON タイル）

const RANK_OF = { '3m未満': 1, '3m-5.5m未満': 2, '5.5m-13m未満': 3, '13m-19.5m未満': 4, '19.5m以上': 5 };
const CAT_OF = (s = '') => (s.includes('高速') ? 'e' : s.includes('国道') ? 'n' : s.includes('都道府県') || s.includes('県道') ? 'p' : 'm');

/** experimental_rdcl の GeoJSON の地物を rdclToArea が読む区間の形にする（徒歩道・庭園路などは除く） */
export function rdclFeatureToSegment(f) {
  const pr = f.properties || {};
  const type = String(pr.type ?? pr.rdCtg ?? '');
  if (/徒歩|庭園|石段|園路/.test(type) || /徒歩|庭園/.test(String(pr.rdCtg ?? ''))) return null;
  const rank = RANK_OF[pr.rnkWidth] ?? 0;
  if (!rank) return null;
  const coords = f.geometry?.type === 'LineString' ? [f.geometry.coordinates] : f.geometry?.type === 'MultiLineString' ? f.geometry.coordinates : [];
  return coords.filter((c) => c.length >= 2).map((c) => ({
    rid: String(pr.rID ?? pr.rid ?? ''), rank, cat: CAT_OF(String(pr.rdCtg ?? pr.type ?? '')),
    state: /橋|高架/.test(String(pr.state ?? '')) ? 1 : /トンネル/.test(String(pr.state ?? '')) ? 2 : 0,
    widthTag: 0, median: Number(pr.medSect) === 1, toll: /有料/.test(String(pr.tollSect ?? '')), level: Number(pr.lvOrder) || 0,
    lonlat: c.map(([lon, lat]) => [Math.round(lon * 1e5) / 1e5, Math.round(lat * 1e5) / 1e5]),
  }));
}

// ---------------------------------------------------------------- 道路縁からの幅（区間ごと）

/**
 * 区間ごとに、中心線に垂直な線を 4 m ごとに左右へ伸ばし、道路縁（RdEdg）に当たるまでの距離の和を幅とする。
 * 戻り値は rdclToArea の edgeWidths と同じ形: Map<区間の番号, {p20, median, coverage}>
 */
export function edgeWidthsFor(segments, edges, toXY, { stepM = 4, maxM = 15, endM = 6 } = {}) {
  const C = 20, grid = new Map(), key = (i, j) => `${i},${j}`;
  for (const [a, b] of edges) {
    const i0 = Math.floor(Math.min(a[0], b[0]) / C), i1 = Math.floor(Math.max(a[0], b[0]) / C);
    const j0 = Math.floor(Math.min(a[1], b[1]) / C), j1 = Math.floor(Math.max(a[1], b[1]) / C);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) { const k = key(i, j); if (!grid.has(k)) grid.set(k, []); grid.get(k).push([a[0], a[1], b[0], b[1]]); }
  }
  const ray = (ox, oy, dx, dy) => {
    let best = maxM;
    const seen = new Set();
    for (let s = 0; s <= maxM + C; s += C / 2) {
      const k = key(Math.floor((ox + dx * s) / C), Math.floor((oy + dy * s) / C));
      if (seen.has(k)) continue;
      seen.add(k);
      for (const [ax, ay, bx, by] of grid.get(k) || []) {
        const ex = bx - ax, ey = by - ay, den = dx * ey - dy * ex;
        if (Math.abs(den) < 1e-9) continue;
        const t = ((ax - ox) * ey - (ay - oy) * ex) / den, u = ((ax - ox) * dy - (ay - oy) * dx) / den;
        if (t > 0.05 && t < best && u >= 0 && u <= 1) best = t;
      }
      if (best < s - C) break;
    }
    return best;
  };
  const out = new Map();
  segments.forEach((sg, idx) => {
    const pts = sg.lonlat.map(toXY);
    let total = 0;
    for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    if (total < 2 * endM + stepM) return;
    const ws = [];
    let samples = 0, acc = 0;
    for (let i = 0; i + 1 < pts.length; i++) {
      const [x1, y1] = pts[i], [x2, y2] = pts[i + 1];
      const L = Math.hypot(x2 - x1, y2 - y1);
      if (L < 1e-6) continue;
      const ux = (x2 - x1) / L, uy = (y2 - y1) / L;
      for (let s = (stepM - (acc % stepM)) % stepM; s < L; s += stepM) {
        const along = acc + s;
        if (along < endM || along > total - endM) continue;
        samples++;
        const px = x1 + ux * s, py = y1 + uy * s;
        const l = ray(px, py, -uy, ux), r = ray(px, py, uy, -ux);
        if (l < maxM && r < maxM) ws.push(l + r);
      }
      acc += L;
    }
    if (!samples || ws.length / samples < 0.5) return;
    ws.sort((a, b) => a - b);
    out.set(idx, { p20: Math.round(ws[Math.floor(ws.length * 0.2)] * 100) / 100, median: Math.round(ws[ws.length >> 1] * 100) / 100, coverage: Math.round((ws.length / samples) * 100) / 100 });
  });
  return out;
}

// ---------------------------------------------------------------- OpenStreetMap（Overpass）

const POI_KIND = (t) =>
  t.railway === 'station' ? '駅' : t.amenity === 'townhall' ? '役所' : t.shop === 'convenience' ? 'コンビニ' : t.amenity === 'fuel' ? 'ガソリンスタンド'
    : t.amenity === 'police' ? '警察' : t.amenity === 'fire_station' ? '消防署' : t.amenity === 'post_office' ? '郵便局' : t.amenity === 'bank' ? '銀行'
      : t.shop === 'supermarket' ? 'スーパー' : t.shop === 'mall' || t.shop === 'department_store' ? '商業施設' : t.amenity === 'fast_food' ? 'ファストフード'
        : t.shop === 'doityourself' || t.shop === 'hardware' ? 'ホームセンター' : t.amenity === 'hospital' ? '病院' : t.shop === 'chemist' ? 'ドラッグストア'
          : t.shop === 'car' ? '車の販売店' : t.amenity === 'pharmacy' ? '薬局' : t.amenity === 'school' ? '学校' : t.amenity === 'restaurant' || t.amenity === 'cafe' ? '飲食店' : null;

export function overpassQuery(bbox) {
  const b = `${bbox[1]},${bbox[0]},${bbox[3]},${bbox[2]}`;
  return `[out:json][timeout:40];(node[highway=traffic_signals](${b});node[highway=crossing][crossing=traffic_signals](${b});node[railway=level_crossing](${b}););out body;`
    + `relation[route=bus](${b});way(r)(${b});out tags geom;`
    + `(node[shop~"^(convenience|supermarket|mall|department_store|doityourself|hardware|chemist|car)$"](${b});node[amenity~"^(fuel|police|fire_station|post_office|bank|townhall|hospital|fast_food|pharmacy)$"](${b});node[railway=station](${b});`
    + `way[shop~"^(convenience|supermarket|mall|department_store|doityourself)$"](${b});way[amenity~"^(fuel|townhall|hospital|police)$"](${b}););out center tags;`;
}

/** Overpass の応答を、信号・バス路線・施設に分ける */
export function splitOverpass(json) {
  const signals = [], bus = [], pois = [], crossings = [];
  for (const e of json.elements || []) {
    const t = e.tags || {};
    if (e.type === 'node' && t.railway === 'level_crossing') { crossings.push({ lon: e.lon, lat: e.lat }); continue; }
    if (e.type === 'node' && (t.highway === 'traffic_signals' || t.crossing === 'traffic_signals')) {
      signals.push({ kind: t.highway === 'traffic_signals' ? '信号' : '横断歩道の信号', name: t.name || t['junction:name'] || '', lon: e.lon, lat: e.lat });
      continue;
    }
    if (e.type === 'way' && e.geometry && !POI_KIND(t)) { bus.push({ kind: 'bus', wayId: e.id, tags: t.name || '', pts: e.geometry.map((g) => [g.lon, g.lat]) }); continue; }
    const kind = POI_KIND(t);
    const lon = e.lon ?? e.center?.lon, lat = e.lat ?? e.center?.lat;
    if (kind && t.name && Number.isFinite(lon)) pois.push({ kind, name: t.name, lon, lat });
  }
  return { signals, bus, pois, crossings };
}

/** 踏切（OpenStreetMap）を、12 m 以内のいちばん近い区間に付ける: link.levelCrossings = [[経度, 緯度]] */
export function attachLevelCrossings(area, crossings, toXY) {
  let n = 0;
  for (const c of crossings) {
    const [x, y] = toXY([c.lon, c.lat]);
    let best = null, bd = 12;
    for (const l of linksNear(area, x, y, 12)) {
      const g = l._geom ?? (l._geom = linkGeom(area, l));
      for (let i = 1; i < g.length; i++) {
        const [ax, ay] = g[i - 1], [bx, by] = g[i], dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy || 1;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L2));
        const d = Math.hypot(ax + dx * t - x, ay + dy * t - y);
        if (d < bd) { bd = d; best = l; }
      }
    }
    if (best) { (best.levelCrossings ??= []).push([Math.round(c.lon * 1e6) / 1e6, Math.round(c.lat * 1e6) / 1e6]); n++; }
  }
  return n;
}

// ---------------------------------------------------------------- 組み立て

async function pool(items, n, fn, onDone) {
  const out = new Array(items.length);
  let i = 0, done = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k]); done++; onDone?.(done, items.length); }
  }));
  return out;
}

/**
 * OpenStreetMap の切り出し（信号・バス路線・施設）を読む。
 * 形式: {meta:{base:[lon0,lat0], scale, date}, sig:[[x,y,kind,name]], poi:[[x,y,kind,name]], bus:[[name, "dx,dy;dx,dy;…"]]}
 * x・y は base からの差（scale 倍の整数）。範囲 bbox にかかるものだけ返す
 */
export function decodeCompactOsm(json, bbox = null) {
  const [L0, A0] = json.meta.base, K = json.meta.scale;
  const ll = (x, y) => [L0 + x / K, A0 + y / K];
  const inB = (p) => { const [lon, lat] = Array.isArray(p) ? p : [p.lon, p.lat]; return !bbox || (lon >= bbox[0] && lon <= bbox[2] && lat >= bbox[1] && lat <= bbox[3]); };
  const pt = (arr) => arr.map(([x, y, kind, name]) => { const [lon, lat] = ll(x, y); return { kind, name, lon, lat }; }).filter(inB);
  const bus = [];
  json.bus.forEach(([name, coords], i) => {
    let x = 0, y = 0;
    const pts = coords.split(';').map((p) => { const [dx, dy] = p.split(',').map(Number); x += dx; y += dy; return ll(x, y); });
    if (pts.some(inB)) bus.push({ kind: 'bus', wayId: i, tags: name, pts });
  });
  const crossings = (json.lc || []).map(([x, y]) => { const [lon, lat] = ll(x, y); return { lon, lat }; }).filter(inB);
  return { signals: pt(json.sig), pois: pt(json.poi), bus, crossings };
}

let osmCache = null;
async function loadOsmStatic(base, fetchFn) {
  if (osmCache) return osmCache;
  const res = await fetchFn(new URL(REGION.osm, base).href);
  if (!res.ok) throw new Error(`OSM の切り出しを読めませんでした（${res.status}）`);
  osmCache = JSON.parse(await new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).text());
  return osmCache;
}

let jarticCache = null;
async function loadJartic(base, fetchFn) {
  if (jarticCache) return jarticCache;
  const res = await fetchFn(new URL(REGION.jartic, base).href);
  if (!res.ok) throw new Error(`交通規制のデータを読めませんでした（${res.status}）`);
  const text = await new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).text();
  jarticCache = JSON.parse(text);
  return jarticCache;
}

/**
 * 地点を囲む範囲の道路網を作る。
 * @param {{lon:number,lat:number}[]} points 出発地・経由地・目的地
 * @param {{onProgress?:(msg:string, ratio:number)=>void, fetchFn?:typeof fetch, base?:string, marginM?:number, maxTiles?:number}} opt
 * @returns {Promise<{area, bbox, origin, stats}>}
 */
export async function loadNetwork(points, opt = {}) {
  const fetchFn = opt.fetchFn ?? fetch.bind(globalThis);
  const base = opt.base ?? (typeof location !== 'undefined' ? location.href : 'http://localhost/');
  const say = opt.onProgress ?? (() => {});
  const bbox = boundsFor(points, opt.marginM ?? 1200);
  const tiles = tilesFor(bbox);
  if (tiles.length > (opt.maxTiles ?? 260)) throw new Error('範囲が広すぎます。出発地と目的地が 8 km ほどに収まるようにしてください。');
  const origin = [(bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2];
  const mLon = 111320 * Math.cos((origin[1] * Math.PI) / 180), mLat = 111320;
  const toXY = ([lon, lat]) => [(lon - origin[0]) * mLon, (lat - origin[1]) * mLat];
  const stats = { tiles: tiles.length };

  // 1) 道路中心線と道路縁（タイルごと）
  const segments = [], edges = [], seenSeg = new Set();
  await pool(tiles, 8, async ([x, y]) => {
    const [r1, r2] = await Promise.all([
      fetchFn(`https://cyberjapandata.gsi.go.jp/xyz/experimental_rdcl/${Z}/${x}/${y}.geojson`).catch(() => null),
      fetchFn(`https://cyberjapandata.gsi.go.jp/xyz/optimal_bvmap-v1/${Z}/${x}/${y}.pbf`).catch(() => null),
    ]);
    if (r1?.ok) {
      const gj = await r1.json();
      for (const f of gj.features || []) for (const sg of rdclFeatureToSegment(f) || []) {
        const k = sg.rid + ':' + sg.lonlat[0].join(',') + ':' + sg.lonlat.at(-1).join(',');
        if (seenSeg.has(k)) continue;
        seenSeg.add(k);
        segments.push(sg);
      }
    }
    if (r2?.ok) {
      const L = decodeMvt(await r2.arrayBuffer()).RdEdg;
      if (L) for (const f of L.feats) for (const line of geomLines(f.geom)) {
        const ll = line.map(([px, py]) => toXY([tileLon(x + px / L.extent), tileLat(y + py / L.extent)]));
        for (let i = 0; i + 1 < ll.length; i++) edges.push([ll[i], ll[i + 1]]);
      }
    }
  }, (d, n) => say(`道路データを読み込み中（${d}/${n}）`, 0.1 + (0.5 * d) / n));
  if (!segments.length) throw new Error('この範囲の道路データを読めませんでした。通信の状態を確かめてください。');
  // 読み込みの順番（通信の速さ）で ID が変わらないよう、区間を並べ直す（DB に溜めるときに同じ道が同じ ID になる）
  segments.sort((a, b) => (a.rid < b.rid ? -1 : a.rid > b.rid ? 1 : 0) || a.lonlat[0][0] - b.lonlat[0][0] || a.lonlat[0][1] - b.lonlat[0][1] || a.lonlat.length - b.lonlat.length);
  stats.segments = segments.length;

  // 2) 幅（道路縁から）と道路網
  say('道路の幅を計算中', 0.62);
  const edgeWidths = edgeWidthsFor(segments, edges, toXY);
  stats.edgeWidths = edgeWidths.size;
  let area = largestComponent(rdclToArea(segments, {
    name: REGION.name, origin, date: '2015-11-16', edgeWidths, edgeDate: new Date().toISOString().slice(0, 10),
  }));

  // 3) OpenStreetMap（信号・交差点名・バス路線・施設）
  say('信号と施設を読み込み中', 0.7);
  let osm = { signals: [], bus: [], pois: [] };
  try {
    const j = await loadOsmStatic(base, fetchFn);
    osm = decodeCompactOsm(j, bbox);
    stats.osmDate = j.meta.date;
  } catch (e) { stats.osmStaticError = String(e.message || e); }
  if (!osm.signals.length) try {
    const res = await fetchFn('https://overpass-api.de/api/interpreter', { method: 'POST', body: 'data=' + encodeURIComponent(overpassQuery(bbox)), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
    if (res.ok) osm = splitOverpass(await res.json());
    else stats.osmError = res.status;
  } catch (e) { stats.osmError = String(e.message || e); }
  stats.osm = { signals: osm.signals.length, bus: osm.bus.length, pois: osm.pois.length };
  const P = toXY;
  for (const s of osm.signals) {
    const [x, y] = P([s.lon, s.lat]);
    let best = null, bd = Infinity;
    for (const n of nodesNear(area, x, y, 25)) { const d = Math.hypot(n.x - x, n.y - y); if (d < bd) { bd = d; best = n; } }
    if (best && bd <= (s.kind === '信号' ? 25 : 15)) { best.signal = true; if (s.name && !best.name) best.name = s.name; }
  }
  area = attachPois(area, osm.pois, { origin });
  stats.crossings = attachLevelCrossings(area, osm.crossings || [], toXY);

  // 4) 規制（JARTIC）・幅の手がかり・信号の推定
  say('交通規制を重ねています', 0.85);
  try {
    const recs = decodeCompactJartic(await loadJartic(base, fetchFn), bbox);
    stats.jartic = applyJartic(area, recs, { origin, date: REGION.jarticMonth });
  } catch (e) { stats.jarticError = String(e.message || e); }
  stats.width = applyWidthEvidence(area, { plateau: new Map(), gaps: new Map(), osm: osm.bus, origin, dates: { osm: new Date().toISOString().slice(0, 10) } });
  stats.signalEstimates = attachSignalEstimates(area, new Map());
  delete area._nodeMap;
  for (const l of area.links) delete l._geom;
  area.meta = { ...area.meta, note: '地理院の道路中心線と道路縁、JARTIC の規制、OpenStreetMap の信号を、表示した範囲だけ重ねた道路網。規制はすべてではなく、実際の運転では現地の標識に従ってください。' };
  say('経路を計算中', 0.95);
  return { area, bbox, origin, stats };
}

// ---------------------------------------------------------------- DB から書き出した区画を読む（DEC-017）

const chunkIndexCache = new Map();
const tileKey = (z, lon, lat) => { const r = (lat * Math.PI) / 180; return [Math.floor(((lon + 180) / 360) * 2 ** z), Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z)]; };

async function gunzipJson(res) {
  return JSON.parse(await new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).text());
}

/** 区画の一覧（index.json）を読む */
export async function regionIndex({ base, fetchFn = fetch.bind(globalThis) } = {}) {
  const dir = new URL(`data/regions/${REGION.id}/`, base ?? location.href).href;
  if (!chunkIndexCache.has(dir)) {
    const res = await fetchFn(dir + 'index.json');
    if (!res.ok) throw Object.assign(new Error(`区画の一覧を読めませんでした（${res.status}）`), { noChunks: true });
    chunkIndexCache.set(dir, await res.json());
  }
  return { dir, index: chunkIndexCache.get(dir) };
}

/** 範囲（[西, 南, 東, 北]）にかかる区画の名前 */
export function chunkKeysFor(index, bbox) {
  const [x0, y1] = tileKey(index.z, bbox[0], bbox[1]), [x1, y0] = tileKey(index.z, bbox[2], bbox[3]);
  const have = new Set(index.chunks), keys = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) if (have.has(`${x}-${y}`)) keys.push(`${x}-${y}`);
  return keys;
}

const chunkCache = new Map();
/** 区画を 1 つ読む（同じ区画は 1 回だけ） */
export function fetchChunk(dir, key, fetchFn = fetch.bind(globalThis), kind = 'c') {
  const url = `${dir}${kind}/${key}.json.gz`;
  if (!chunkCache.has(url)) {
    chunkCache.set(url, fetchFn(url).then((res) => {
      if (!res.ok) throw new Error(`道路データの区画 ${key} を読めませんでした（${res.status}）`);
      return gunzipJson(res).then(unpackChunk);
    }).catch((e) => { chunkCache.delete(url); throw e; }));
  }
  return chunkCache.get(url);
}

let expresswayCache = null;
/** 高速道路の差し替えデータ（DEC-032）を読む。読めなければ null（区画の高速道路をそのまま使う） */
export function loadExpressway(base, fetchFn = fetch.bind(globalThis)) {
  expresswayCache ??= fetchFn(new URL(REGION.expressway, base).href).then((res) => { if (!res.ok) throw new Error(String(res.status)); return gunzipJson(res); })
    .catch((e) => { console.warn('高速道路の差し替えデータを読めませんでした', e); expresswayCache = null; return null; });
  return expresswayCache;
}

let trafficCache = null;
/** 混雑の遅れの表（DEC-033）を読む。読めなければ null（空いているときの時間のまま） */
export function loadTraffic(base, fetchFn = fetch.bind(globalThis)) {
  trafficCache ??= fetchFn(new URL(REGION.traffic, base).href).then((res) => { if (!res.ok) throw new Error(String(res.status)); return gunzipJson(res); })
    .catch((e) => { console.warn('混雑の表を読めませんでした', e); trafficCache = null; return null; });
  return trafficCache;
}

let closureCache = null;
/** 冬期閉鎖の表（DEC-034）を読む。読めなければ null（閉鎖は分からないまま） */
export function loadClosures(base, fetchFn = fetch.bind(globalThis)) {
  closureCache ??= fetchFn(new URL(REGION.closures, base).href).then((res) => { if (!res.ok) throw new Error(String(res.status)); return res.json(); })
    .catch((e) => { console.warn('冬期閉鎖の表を読めませんでした', e); closureCache = null; return null; });
  return closureCache;
}

/** 区画を 1 つ読み、高速道路を差し替えたもの（地図の表示・道路を押したとき用。元の区画は書き換えない） */
export async function fetchMapChunk(base, dir, key, z, fetchFn = fetch.bind(globalThis)) {
  const [c, hw, closures] = await Promise.all([fetchChunk(dir, key, fetchFn), loadExpressway(base, fetchFn), loadClosures(base, fetchFn)]);
  if (!hw) { const nodes = new Map(c.nodes.map((nd) => [nd.id, nd])), links = new Map(c.links.map((l) => [l.id, l])); sanitizeNetwork(nodes, links); applyClosures(links, closures, new Date()); return { ...c, nodes: [...nodes.values()], links: [...links.values()] }; }
  const [x, y] = key.split('-').map(Number), n = 2 ** z;
  const lat = (v) => (180 / Math.PI) * Math.atan(Math.sinh(Math.PI * (1 - (2 * v) / n)));
  const nodes = new Map(c.nodes.map((nd) => [nd.id, nd])), links = new Map(c.links.map((l) => [l.id, l]));
  applyExpressway(nodes, links, hw, [(x / n) * 360 - 180, lat(y + 1), ((x + 1) / n) * 360 - 180, lat(y)]);
  sanitizeNetwork(nodes, links);
  applyClosures(links, closures, new Date());
  return { ...c, nodes: [...nodes.values()], links: [...links.values()] };
}

/**
 * どこからでも来られて、どこへでも行ける交差点に印（core）を付ける。
 * 一方通行の行き止まりなどを出発地・目的地に選ぶと「経路なし」になるため（DEC-032）。
 * passable（区間 → 通れるか）を渡すと、その車の幅・設定で通れる道だけで見る（DEC-033。幅 1.6 m の路地の奥などを選ばない）
 */
export function markCore(area, passable = null) {
  const out = new Map(), inn = new Map(), add = (m, a, b) => { const x = m.get(a); if (x) x.push(b); else m.set(a, [b]); };
  for (const l of area.links) {
    if (l.restrictions?.noEntry || l.closure || (passable && !passable(l))) continue;
    add(out, l.from, l.to); add(inn, l.to, l.from);
    if (!l.oneway) { add(out, l.to, l.from); add(inn, l.from, l.to); }
  }
  const reach = (m, s) => { const S = new Set([s]), q = [s]; while (q.length) for (const b of m.get(q.pop()) || []) if (!S.has(b)) { S.add(b); q.push(b); } return S; };
  const seeds = area.nodes.filter((n) => !n.hw && (out.get(n.id)?.length ?? 0) >= 3);
  let core = new Set();
  for (let i = 0; i < 8 && core.size < area.nodes.length * 0.5 && seeds.length; i++) {
    const s = seeds[Math.floor((seeds.length * (i + 0.5)) / 8)].id;
    if (core.has(s)) continue;
    const F = reach(out, s), B = reach(inn, s), both = new Set([...F].filter((x) => B.has(x)));
    if (both.size > core.size) core = both;
  }
  for (const n of area.nodes) n.core = core.has(n.id);
  return core.size;
}

/**
 * 遠くへの経路で読む幹線の区画（DEC-032）。出発地→区画→目的地と寄り道した長さが、直線の 1.35 倍＋8 km までのもの。
 * 湾や川を回り込む経路（千葉→横浜の湾岸など）が範囲から外れないようにする。
 * wide: 冬期閉鎖で大きく回り込むとき（金精峠が閉まると、沼田→日光は前橋・宇都宮を回る。DEC-034）
 */
export function corridorKeys(index, points, wide = false) {
  const n = 2 ** index.mainZ, D = Math.PI / 180;
  const dist = (a, b) => Math.hypot((a.lon - b.lon) * 111320 * Math.cos(35.6 * D), (a.lat - b.lat) * 111320);
  return index.main.filter((k) => {
    const [x, y] = k.split('-').map(Number);
    const c = { lon: ((x + 0.5) / n) * 360 - 180, lat: Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 0.5)) / n))) / D };
    return points.some((p, i) => i > 0 && dist(points[i - 1], c) + dist(c, p) <= (wide ? dist(points[i - 1], p) * 3.6 + 10000 : Math.min(dist(points[i - 1], p) * 1.35 + 8000, dist(points[i - 1], p) * 2.4 + 5000)));
  });
}

/**
 * 前もって作った道路網（data/regions/<id>/）から、地点を囲む区画だけを読んでつなぐ。
 * 区画の境目のリンクは両方の区画に入っているので、ID で重複を除く。
 * @returns {Promise<{area, bbox, origin, stats}>}
 */
export async function loadRegionChunks(points, opt = {}) {
  const fetchFn = opt.fetchFn ?? fetch.bind(globalThis);
  const base = opt.base ?? (typeof location !== 'undefined' ? location.href : 'http://localhost/');
  const say = opt.onProgress ?? (() => {});
  const dir = new URL(`data/regions/${REGION.id}/`, base).href;
  let index = chunkIndexCache.get(dir);
  if (!index) {
    const res = await fetchFn(dir + 'index.json');
    if (!res.ok) throw Object.assign(new Error(`区画の一覧を読めませんでした（${res.status}）`), { noChunks: true });
    index = await res.json();
    chunkIndexCache.set(dir, index);
  }
  const bbox = boundsFor(points, opt.marginM ?? 1500);
  const keysIn = (z, b, have) => {
    const [x0, y1] = tileKey(z, b[0], b[1]), [x1, y0] = tileKey(z, b[2], b[3]), out = [];
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) if (have.has(`${x}-${y}`)) out.push(`${x}-${y}`);
    return out;
  };
  const have = new Set(index.chunks);
  let keys = keysIn(index.z, bbox, have), mainKeys = [];
  // 遠くへの経路（DEC-029・032）: 細かい区画が多すぎるときは、出発地・目的地の近く（3 km）だけ細かい区画を読み、間は幹線だけの区画を読む。
  // 幹線の区画は、回り込む経路も入るよう広めに読む。細かい区画で足りる距離でも、2 km を超えたら幹線を足す
  // （箱根湯本→芦ノ湖の箱根新道のように、直線では近くても外側を回る幹線があるため。DEC-033）
  const MAX_DETAIL = opt.maxDetailChunks ?? 48;
  const spanM = Math.hypot((bbox[2] - bbox[0]) * 90600, (bbox[3] - bbox[1]) * 111320) - 4200;
  if (index.main?.length && points.length > 1 && (keys.length > MAX_DETAIL || spanM > 2000)) {
    if (keys.length > MAX_DETAIL) keys = [...new Set(points.flatMap((p) => keysIn(index.z, boundsFor([p], 3000), have)))];
    mainKeys = corridorKeys(index, points, opt.wide);
  }
  const hwJob = loadExpressway(base, fetchFn), trafficJob = loadTraffic(base, fetchFn), closureJob = opt.date ? loadClosures(base, fetchFn) : null;
  const nodes = new Map(), links = new Map(), pois = new Map();
  const jobs = [...keys.map((k) => ['c', k]), ...mainKeys.map((k) => ['m', k])];
  await pool(jobs, 6, async ([kind, k]) => {
    const c = await fetchChunk(dir, k, fetchFn, kind);
    for (const nd of c.nodes) if (!nodes.has(nd.id) || nd.signal) nodes.set(nd.id, nd);
    for (const l of c.links) links.set(l.id, l);
    for (const p of c.pois || []) pois.set(p.id, p);
  }, (d, n) => say(`道路データを読み込み中（${d}/${n}）`, 0.1 + (0.8 * d) / n));
  // 高速道路を差し替える（読んだ範囲のぶんだけ）
  const hw = await hwJob;
  const wide = mainKeys.length ? mainKeys.reduce((b, k) => {
    const [x, y] = k.split('-').map(Number), n = 2 ** index.mainZ, lat = (v) => (180 / Math.PI) * Math.atan(Math.sinh(Math.PI * (1 - (2 * v) / n)));
    return [Math.min(b[0], (x / n) * 360 - 180), Math.min(b[1], lat(y + 1)), Math.max(b[2], ((x + 1) / n) * 360 - 180), Math.max(b[3], lat(y))];
  }, [...bbox]) : bbox;
  const hwStats = hw ? applyExpressway(nodes, links, hw, wide) : null;
  sanitizeNetwork(nodes, links); // 幅・速さ・信号の点検（DEC-033）
  const closures = applyClosures(links, await closureJob, opt.date); // その日に閉まっている道（DEC-034）。date を渡したときだけ
  const area = largestComponent({ meta: { name: index.name, note: index.note, builtOn: index.builtOn }, nodes: [...nodes.values()], links: [...links.values()] });
  const keep = new Set(area.nodes.map((nd) => nd.id));
  area.pois = [...pois.values()].filter((p) => !p.nodeId || keep.has(p.nodeId));
  markCore(area);
  return { area, bbox, origin: index.origin, traffic: await trafficJob, closures, stats: { chunks: keys.length, mainChunks: mainKeys.length, expressway: hwStats, builtOn: index.builtOn, paramsVersion: index.paramsVersion, nodes: area.nodes.length, links: area.links.length } };
}

/** 道路網の座標（m）を緯度経度に戻す */
export function toLonLat(origin, [x, y]) {
  const mLon = 111320 * Math.cos((origin[1] * Math.PI) / 180);
  return [origin[0] + x / mLon, origin[1] + y / 111320];
}

/**
 * 緯度経度にいちばん近い交差点（道路網のノード）。
 * 高速道路の上は選ばない（expressway: true のときは選ぶ。高速を走っている間の探し直し用）。
 * いちばん近い点が一方通行の行き止まりや、この車で入れない道のときは、行き来できる点（core）を選ぶ。遠くなるときは画面で知らせる
 */
export function nearestNode(area, origin, { lon, lat }, { expressway = false } = {}) {
  const mLon = 111320 * Math.cos((origin[1] * Math.PI) / 180);
  const x = (lon - origin[0]) * mLon, y = (lat - origin[1]) * 111320;
  let best = null, bd = Infinity, core = null, cd = Infinity;
  for (const n of area.nodes) {
    if (n.hw && !expressway) continue;
    const d = Math.hypot(n.x - x, n.y - y);
    if (d < bd) { bd = d; best = n; }
    if (n.core && d < cd) { cd = d; core = n; }
  }
  return core ? { node: core, distM: cd } : { node: best, distM: bd };
}

/** 国土地理院の地名・住所検索（このサイトからは利用者のブラウザで直接呼ぶ） */
export async function searchPlaces(q, fetchFn = fetch.bind(globalThis)) {
  const res = await fetchFn(`https://msearch.gsi.go.jp/address-search/AddressSearch?q=${encodeURIComponent(q)}`);
  if (!res.ok) throw new Error('住所検索に失敗しました');
  const arr = await res.json();
  return arr.slice(0, 20).map((r) => ({ name: r.properties.title, lon: r.geometry.coordinates[0], lat: r.geometry.coordinates[1] }));
}

/** 道路番号の標識の置き場所（DEC-038。tools/gen-road-signs.mjs が作る） */
export const loadRoadSigns = (base, fetchFn = fetch.bind(globalThis)) => fetchFn(new URL('data/regions/shutoken-signs.json.gz', base).href).then((res) => { if (!res.ok) throw new Error(String(res.status)); return gunzipJson(res); });
