// 首都圏の OpenStreetMap の切り出し（信号・施設・踏切・バス路線）を作る（DEC-029）
// 使い方: node tools/gen-metro-osm.mjs [Overpass の URL] → data/regions/shutoken-osm.json.gz
// 一度に頼むと断られるので 0.1 度四方に分け、区画ごとに /tmp/metro/osm/ に取っておく（途中で止まっても続きから）。
import fs from 'node:fs';
import zlib from 'node:zlib';
import { overpassQuery, splitOverpass } from '../app/loader.js';

const url = process.argv.slice(2).find((a) => a.startsWith('http')) || 'https://maps.mail.ru/osm/tools/overpass/api/interpreter';
const B = JSON.parse(fs.readFileSync('data/regions/shutoken-blocks.json'));
const lonOf = (x) => (x / 2 ** B.z) * 360 - 180;
const latOf = (y) => { const n = Math.PI - (2 * Math.PI * y) / 2 ** B.z; return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n))); };
const STEP = 0.1;
// --add: 足した区画（/tmp/metro/kanto-new.json）だけを取り、いまのまとめに合流させる（DEC-034）
const ADD = process.argv.includes('--add');
const cells = new Map();
for (const [x, y] of ADD ? JSON.parse(fs.readFileSync('/tmp/metro/kanto-new.json')).added : B.blocks) {
  const w = lonOf(x), e = lonOf(x + 1), n = latOf(y), s = latOf(y + 1);
  for (let lon = Math.floor(w / STEP) * STEP; lon < e; lon += STEP) for (let lat = Math.floor(s / STEP) * STEP; lat < n; lat += STEP) {
    const k = `${lon.toFixed(1)}_${lat.toFixed(1)}`;
    cells.set(k, [+lon.toFixed(1), +lat.toFixed(1), +(lon + STEP).toFixed(1), +(lat + STEP).toFixed(1)]);
  }
}
fs.mkdirSync('/tmp/metro/osm', { recursive: true });
const keys = [...cells.keys()].sort();
if (process.argv.includes('--reverse')) keys.reverse();
let done = 0;
for (const k of process.argv.includes('--pack-only') ? [] : keys) {
  const f = `/tmp/metro/osm/${k}.json`;
  if (fs.existsSync(f)) { done++; continue; }
  // バス路線（関係から道の形まで取る）が重く 504 になりやすいので、首都圏では信号・踏切・施設だけにする（バス路線は幅の下限の手がかりで、なくても動く）
  const q = overpassQuery(cells.get(k)).replace('[timeout:40]', '[timeout:120]').replace(/relation\[route=bus\][^;]*;way\(r\)[^;]*;out tags geom;/, '');
  let ok = false;
  for (let t = 0; t < 40 && !ok; t++) {
    const res = await fetch(url, { method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }).catch((e) => { process.stdout.write(String(e.cause?.code || e.message)); return null; });
    if (res?.ok) { const txt = await res.text(); if (txt.trim().startsWith('{') && !txt.includes('"remark": "runtime error')) { fs.writeFileSync(f, txt); ok = true; break; } }
    process.stdout.write(`(${res?.status ?? 'err'})`);
    await new Promise((r) => setTimeout(r, 3000));
  }
  done++;
  console.log(`${done}/${keys.length} ${k} ${ok ? 'ok' : '失敗'}`);
}
if (process.argv.includes('--fetch-only')) process.exit(0);

// まとめて圧縮した形に（app/loader.js の decodeCompactOsm で読む）
const [L0, A0] = [B.bbox[0], B.bbox[1]], K = 1e5;
const X = (lon) => Math.round((lon - L0) * K), Y = (lat) => Math.round((lat - A0) * K);
const seen = new Set(), seenWay = new Set();
const out = { meta: { source: 'OpenStreetMap contributors (ODbL) via Overpass API', base: [L0, A0], scale: K, bbox: B.bbox, date: null }, sig: [], poi: [], lc: [], bus: [] };
let missing = 0;
if (ADD) {
  const old = JSON.parse(zlib.gunzipSync(fs.readFileSync('data/regions/shutoken-osm.json.gz'))), dx = Math.round((old.meta.base[0] - L0) * K), dy = Math.round((old.meta.base[1] - A0) * K);
  out.meta.date = old.meta.date;
  for (const [x, y, ...r] of old.sig) { out.sig.push([x + dx, y + dy, ...r]); seen.add(`s${x + dx},${y + dy}`); }
  for (const [x, y, ...r] of old.poi) { out.poi.push([x + dx, y + dy, ...r]); seen.add(`p${x + dx},${y + dy},${r[1]}`); }
  for (const [x, y] of old.lc) { out.lc.push([x + dx, y + dy]); seen.add(`c${x + dx},${y + dy}`); }
  for (const [t, line] of old.bus) { const [first, ...rest] = line.split(';'), [x, y] = first.split(',').map(Number); out.bus.push([t, [`${x + dx},${y + dy}`, ...rest].join(';')]); }
}
for (const k of keys) {
  const f = `/tmp/metro/osm/${k}.json`;
  if (!fs.existsSync(f)) { missing++; continue; }
  const raw = JSON.parse(fs.readFileSync(f));
  out.meta.date ??= raw.osm3s?.timestamp_osm_base?.slice(0, 10);
  const { signals, bus, pois, crossings } = splitOverpass(raw);
  const once = (key) => (seen.has(key) ? false : (seen.add(key), true));
  for (const s of signals) if (once(`s${X(s.lon)},${Y(s.lat)}`)) out.sig.push([X(s.lon), Y(s.lat), s.kind, s.name]);
  for (const p of pois) if (once(`p${X(p.lon)},${Y(p.lat)},${p.name}`)) out.poi.push([X(p.lon), Y(p.lat), p.kind, p.name]);
  for (const c of crossings) if (once(`c${X(c.lon)},${Y(c.lat)}`)) out.lc.push([X(c.lon), Y(c.lat)]);
  for (const b of bus) {
    if (seenWay.has(b.wayId)) continue;
    seenWay.add(b.wayId);
    let px = 0, py = 0;
    out.bus.push([b.tags || '', b.pts.map(([lon, lat]) => { const x = X(lon), y = Y(lat), d = `${x - px},${y - py}`; px = x; py = y; return d; }).join(';')]);
  }
}
const gz = zlib.gzipSync(JSON.stringify(out), { level: 9 });
fs.writeFileSync('data/regions/shutoken-osm.json.gz', gz);
console.log(`信号 ${out.sig.length}・施設 ${out.poi.length}・踏切 ${out.lc.length}・バス路線の道 ${out.bus.length}、${(gz.length / 1048576).toFixed(1)} MB（取れなかった区画 ${missing}）`);
