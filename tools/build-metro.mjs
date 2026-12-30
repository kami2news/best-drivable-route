// 関東（1 都 6 県。最初は東京・神奈川・千葉）の道路網を、区画（z12）ごとに作って DB と配る用の区画ファイルに溜める（DEC-029）
// 使い方: node tools/build-metro.mjs [--minutes 9] [--db data/shutoken.sqlite]
//  - 1 回の実行は --minutes で区切る（作業環境の 1 回の実行の上限に合わせる）。済んだ区画は data/regions/shutoken/done.json に
//    書くので、もう一度実行すると続きから作る。
//  - 全域で共通の原点（ORIGIN）と、位置から作る ID（rdclToArea の globalIds）を使うので、区画をまたぐ道もつながる。
//  - 区間は「始点の交差点がある区画」が受け持つ（二重に作らない）。区画の外へ 700 m までは周りも読んで、端で道が切れないようにする。
//  - 配る用の区画は z14（app/loader.js の loadRegionChunks が読む）。z12 の区画の外にはみ出した区間は、隣の z14 の区画にも足す。
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { rdclFeatureToSegment, edgeWidthsFor, decodeMvt, geomLines, attachLevelCrossings, decodeCompactOsm, toLonLat } from '../app/loader.js';
import { rdclToArea } from '../prep/gsi-rdcl.js';
import { nodesNear, applyJartic, applyWidthEvidence, attachSignalEstimates, decodeCompactJartic } from '../prep/fusion.js';
import { attachPois } from '../prep/poi.js';
import { openDb, saveParamsAndClasses, saveVehicleModels, saveArea } from '../db/store.mjs';
import { resolveWidthByClass } from '../engine/scoring.js';
import { CLASS_ORDER } from '../engine/vehicle.js';
import { VEHICLE_SPECS, VEHICLES_CHECKED } from '../data/vehicles.js';
import { PARAMS } from '../engine/params.js';
import { readChunk, writeChunk } from './chunk-io.mjs';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const MINUTES = Number(arg('--minutes', 9));
const DB_PATH = arg('--db', 'data/shutoken.sqlite');
// --add: 足した区画と、県境で作り直す区画（tools/metro-area.mjs が /tmp/metro/kanto-new.json に書く）だけを作る（DEC-034）
const ADD = process.argv.includes('--add') ? JSON.parse(fs.readFileSync('/tmp/metro/kanto-new.json')) : null;
// --no-db: 区画ファイルだけを作る（DB は区画ファイルから作り直せる）
const NO_DB = process.argv.includes('--no-db');
const TOUCHED = '/tmp/metro/touched.json';
const touched = new Set(fs.existsSync(TOUCHED) ? JSON.parse(fs.readFileSync(TOUCHED)) : []);
const ONLY = arg('--only', null); // 例: 3637-1613（試しに 1 区画だけ）
const AREA_ID = 'shutoken';
const OUT = 'data/regions/shutoken';
const B = JSON.parse(fs.readFileSync('data/regions/shutoken-blocks.json'));
// 全域で共通の原点（区画の範囲の中ほど）。距離の誤差は東西方向で首都圏 1 % 未満、北関東の北の端で約 2 %
export const ORIGIN = [139.9, 35.55];
const MARGIN_M = 700;
const CHUNK_Z = 14, Z16 = 16;
const mLon = 111320 * Math.cos((ORIGIN[1] * Math.PI) / 180), mLat = 111320;
const toXY = ([lon, lat]) => [(lon - ORIGIN[0]) * mLon, (lat - ORIGIN[1]) * mLat];
const tx = (z, lon) => Math.floor(((lon + 180) / 360) * 2 ** z);
const ty = (z, lat) => { const r = (lat * Math.PI) / 180; return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z); };
const lonOf = (z, x) => (x / 2 ** z) * 360 - 180;
const latOf = (z, y) => { const n = Math.PI - (2 * Math.PI * y) / 2 ** z; return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n))); };

fs.mkdirSync(path.join(OUT, 'c'), { recursive: true });
fs.mkdirSync('/tmp/metro/gsi', { recursive: true });
fs.mkdirSync(path.join(OUT, 'm'), { recursive: true });
const donePath = path.join(OUT, 'done.json');
const done = fs.existsSync(donePath) ? JSON.parse(fs.readFileSync(donePath)) : { blocks: {}, started: new Date().toISOString() };

// 共通のデータ（OSM の切り出し、今ある JARTIC の切り出し）
const gunz = (f) => JSON.parse(zlib.gunzipSync(fs.readFileSync(f)));
const osmAll = fs.existsSync('data/regions/shutoken-osm.json.gz') ? gunz('data/regions/shutoken-osm.json.gz') : null;
// JARTIC は都県ごとの切り出し（tools/gen-jartic.py）を一度だけ読み、記録ごとの範囲で区画に振り分ける
const jarticRecs = [];
for (const f of fs.readdirSync('data/regions').filter((f) => /^shutoken-jartic-.*\.json\.gz$/.test(f))) {
  const j = gunz(path.join('data/regions', f));
  for (const r of decodeCompactJartic(j, null)) {
    let b = [180, 90, -180, -90];
    for (const seg of r.segments) for (const [x, y] of seg) b = [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)];
    jarticRecs.push({ r, b, month: j.meta.month });
  }
}
console.log(`JARTIC ${jarticRecs.length} 件`);

const db = NO_DB ? null : openDb(DB_PATH);
if (db) { saveParamsAndClasses(db); saveVehicleModels(db, VEHICLE_SPECS, VEHICLES_CHECKED); }
const levelSt = db?.prepare(`INSERT INTO link_class_levels (area_id, link_id, params_version, class_id, status, level, pass_level,
    width_m, max_width_m, hard_blocked, note, computed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT (area_id, link_id, params_version, class_id) DO UPDATE SET status = excluded.status, level = excluded.level,
    pass_level = excluded.pass_level, width_m = excluded.width_m, max_width_m = excluded.max_width_m,
    hard_blocked = excluded.hard_blocked, note = excluded.note, computed_at = excluded.computed_at`);

async function pool(items, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) await fn(items[i++]); }));
}
// 地理院のタイルは /tmp/metro/gsi に取っておく（OSM などを足して作り直すときに読み直さない）
const CACHE = '/tmp/metro/gsi';
async function get(url) {
  const f = path.join(CACHE, url.replace(/^https:\/\/cyberjapandata\.gsi\.go\.jp\/xyz\//, '').replace(/\//g, '_'));
  if (fs.existsSync(f)) { const b = fs.readFileSync(f); return b.length ? new Response(b) : null; }
  if (fs.existsSync(f + '.404')) return null;
  for (let t = 0; t < 4; t++) {
    const r = await fetch(url).catch(() => null);
    if (r && r.status === 404) { fs.writeFileSync(f + '.404', ''); return null; }
    if (r?.ok) { const b = Buffer.from(await r.arrayBuffer()); fs.writeFileSync(`${f}.${process.pid}`, b); fs.renameSync(`${f}.${process.pid}`, f); return new Response(b); }
    await new Promise((res) => setTimeout(res, 2000 * (t + 1)));
  }
  throw new Error(`読めませんでした: ${url}`);
}

/** 区画 1 つを作る */
async function buildBlock([bx, by]) {
  const w = lonOf(12, bx), e = lonOf(12, bx + 1), n = latOf(12, by), s = latOf(12, by + 1);
  const dLon = MARGIN_M / mLon, dLat = MARGIN_M / mLat;
  const bbox = [w - dLon, s - dLat, e + dLon, n + dLat];
  const tiles = [];
  for (let x = tx(Z16, bbox[0]); x <= tx(Z16, bbox[2]); x++) for (let y = ty(Z16, bbox[3]); y <= ty(Z16, bbox[1]); y++) tiles.push([x, y]);
  const segments = [], edges = [], seenSeg = new Set();
  await pool(tiles, 12, async ([x, y]) => {
    const [r1, r2] = await Promise.all([
      get(`https://cyberjapandata.gsi.go.jp/xyz/experimental_rdcl/${Z16}/${x}/${y}.geojson`),
      get(`https://cyberjapandata.gsi.go.jp/xyz/optimal_bvmap-v1/${Z16}/${x}/${y}.pbf`),
    ]);
    if (r1) {
      // 配信元のファイルに「30.」のような JSON にならない数が 1 枚だけある（16/58240/25615）
      const gj = JSON.parse((await r1.text()).replace(/(\d)\.(?=[,}\]])/g, '$1'));
      for (const f of gj.features || []) for (const sg of rdclFeatureToSegment(f) || []) {
        const k = sg.rid + ':' + sg.lonlat[0].join(',') + ':' + sg.lonlat.at(-1).join(',');
        if (seenSeg.has(k)) continue;
        seenSeg.add(k);
        segments.push(sg);
      }
    }
    if (r2) {
      const L = decodeMvt(await r2.arrayBuffer()).RdEdg;
      if (L) for (const f of L.feats) for (const line of geomLines(f.geom)) {
        const ll = line.map(([px, py]) => toXY([lonOf(Z16, x + px / L.extent), latOf(Z16, y + py / L.extent)]));
        for (let i = 0; i + 1 < ll.length; i++) edges.push([ll[i], ll[i + 1]]);
      }
    }
  });
  if (!segments.length) return { links: 0, tiles: tiles.length };
  segments.sort((a, b) => (a.rid < b.rid ? -1 : a.rid > b.rid ? 1 : 0) || a.lonlat[0][0] - b.lonlat[0][0] || a.lonlat[0][1] - b.lonlat[0][1] || a.lonlat.length - b.lonlat.length);
  const edgeWidths = edgeWidthsFor(segments, edges, toXY);
  const area = rdclToArea(segments, { name: '首都圏', origin: ORIGIN, date: '2015-11-16', edgeWidths, edgeDate: new Date().toISOString().slice(0, 10), globalIds: true });

  // OSM（信号・施設・踏切・バス路線）
  let osm = { signals: [], pois: [], bus: [], crossings: [] };
  if (osmAll) osm = decodeCompactOsm(osmAll, bbox);
  for (const sg of osm.signals) {
    const [x, y] = toXY([sg.lon, sg.lat]);
    let best = null, bd = Infinity;
    for (const nd of nodesNear(area, x, y, 25)) { const d = Math.hypot(nd.x - x, nd.y - y); if (d < bd) { bd = d; best = nd; } }
    if (best && bd <= (sg.kind === '信号' ? 25 : 15)) { best.signal = true; if (sg.name && !best.name) best.name = sg.name; }
  }
  const withPois = attachPois(area, osm.pois, { origin: ORIGIN });
  // 施設の ID は区画をまたいでも重ならないよう位置から作る
  area.pois = withPois.pois.map((p) => ({ ...p, id: `p${Math.round(p.x)}_${Math.round(p.y)}` }));
  attachLevelCrossings(area, osm.crossings || [], toXY);
  // JARTIC（いまある切り出しの範囲だけ）
  const recs = jarticRecs.filter(({ b }) => b[0] <= bbox[2] && b[2] >= bbox[0] && b[1] <= bbox[3] && b[3] >= bbox[1]).map(({ r }) => r);
  const jStats = recs.length ? applyJartic(area, recs, { origin: ORIGIN, date: jarticRecs[0].month }) : null;
  applyWidthEvidence(area, { plateau: new Map(), gaps: new Map(), osm: osm.bus, origin: ORIGIN, dates: { osm: new Date().toISOString().slice(0, 10) } });
  attachSignalEstimates(area, new Map());
  delete area._nodeMap;
  for (const l of area.links) delete l._geom;

  // この区画が受け持つ区間（始点の交差点が区画の中）
  const nodeById = new Map(area.nodes.map((nd) => [nd.id, nd]));
  const own = (nd) => tx(12, nd.lon) === bx && ty(12, nd.lat) === by;
  const links = area.links.filter((l) => own(nodeById.get(l.from)));
  const nodeIds = new Set();
  for (const l of links) { nodeIds.add(l.from); nodeIds.add(l.to); }
  const nodes = [...nodeIds].map((id) => nodeById.get(id));

  // 区分別の狭路レベル（DB だけに入れる。区画ファイルでは読んだ側が幅から計算する、DEC-034）
  const at = new Date().toISOString();
  if (db) for (const l of links) {
    const cl = { version: PARAMS.version };
    for (const c of CLASS_ORDER) {
      const r = resolveWidthByClass(l, c, PARAMS);
      cl[c] = { cls: c, status: r.status, level: r.level, passLevel: r.passLevel, widthM: r.widthM, maxM: r.maxM, hardBlocked: !!r.hardBlocked, note: r.note };
    }
    l.classLevels = cl;
  }
  if (db) saveArea(db, AREA_ID, { meta: { name: '関東（1 都 6 県）', origin: ORIGIN }, nodes, links: links.map(({ classLevels, ...l }) => l) }, at);
  db?.exec('BEGIN');
  if (db) for (const l of links) for (const c of CLASS_ORDER) {
    const r = l.classLevels[c];
    levelSt.run(AREA_ID, l.id, PARAMS.version, c, r.status, r.level, r.passLevel, r.widthM, r.maxM, r.hardBlocked ? 1 : 0, r.note, at);
  }
  db?.exec('COMMIT');

  // 配る用の z14 の区画へ（すでにある区画には足す）
  const chunks = new Map();
  const ch = (k) => chunks.get(k) ?? (chunks.set(k, { nodes: new Map(), links: new Map(), pois: new Map() }), chunks.get(k));
  for (const l of links) {
    const a = nodeById.get(l.from), b = nodeById.get(l.to);
    const pts = [[a.lon, a.lat], ...(l.shape || []).map((xy) => toLonLat(ORIGIN, xy)), [b.lon, b.lat]];
    for (const k of new Set(pts.map(([lon, lat]) => `${tx(CHUNK_Z, lon)}-${ty(CHUNK_Z, lat)}`))) {
      const c = ch(k); c.links.set(l.id, l); c.nodes.set(a.id, a); c.nodes.set(b.id, b);
    }
  }
  for (const p of area.pois || []) {
    const [lon, lat] = toLonLat(ORIGIN, [p.x, p.y]);
    if (tx(12, lon) !== bx || ty(12, lat) !== by) continue;
    ch(`${tx(CHUNK_Z, lon)}-${ty(CHUNK_Z, lat)}`).pois.set(p.id, p);
  }
  for (const [k, c] of chunks) {
    const f = path.join(OUT, 'c', `${k}.json.gz`);
    if (fs.existsSync(f)) {
      const old = readChunk(f);
      for (const nd of old.nodes) if (!c.nodes.has(nd.id)) c.nodes.set(nd.id, nd);
      for (const l of old.links) if (!c.links.has(l.id)) c.links.set(l.id, l);
      for (const p of old.pois || []) if (!c.pois.has(p.id)) c.pois.set(p.id, p);
    }
    writeChunk(f, { nodes: [...c.nodes.values()], links: [...c.links.values()], pois: [...c.pois.values()] });
    touched.add(`c/${k}`);
  }
  // 遠くへの経路用に、幹線（市道は 5.5 m 以上、国道・県道・高速）だけの区画も z12 で書く（ブラウザは出発地・目的地の近くだけ細かい区画を読み、間は幹線だけを読む）
  const main = links.filter((l) => l.roadClass !== 'residential');
  if (main.length) {
    const mn = new Map();
    for (const l of main) { mn.set(l.from, nodeById.get(l.from)); mn.set(l.to, nodeById.get(l.to)); }
    writeChunk(path.join(OUT, 'm', `${bx}-${by}.json.gz`), { nodes: [...mn.values()], links: main, pois: [] });
    touched.add(`m/${bx}-${by}`);
  }
  return { links: links.length, main: main.length, nodes: nodes.length, tiles: tiles.length, chunks: chunks.size, signals: nodes.filter((nd) => nd.signal === true).length, oneway: jStats?.oneway ?? 0, speed: jStats?.speed ?? 0 };
}

const t0 = Date.now();
if (ADD && !done.redone) { for (const b of ADD.redo) delete done.blocks[b.join('-')]; done.redone = true; } // 県境の区画は作り直す
const todo = B.blocks.filter(([x, y]) => !done.blocks[`${x}-${y}`] && (!ONLY || ONLY === `${x}-${y}`));
// 都心（原点）に近い区画から作る
todo.sort((a, b) => Math.hypot(lonOf(12, a[0]) - ORIGIN[0], latOf(12, a[1]) - ORIGIN[1]) - Math.hypot(lonOf(12, b[0]) - ORIGIN[0], latOf(12, b[1]) - ORIGIN[1]));
if (ADD) { const ord = new Map([...ADD.redo, ...ADD.added].map((b, i) => [b.join('-'), i])); todo.sort((a, b) => (ord.get(a.join('-')) ?? 1e9) - (ord.get(b.join('-')) ?? 1e9)); }
console.log(`残り ${todo.length} / ${B.blocks.length} 区画`);
for (const blk of todo) {
  if ((Date.now() - t0) / 60000 > MINUTES) break;
  const t1 = Date.now();
  const r = await buildBlock(blk);
  done.blocks[`${blk[0]}-${blk[1]}`] = { ...r, sec: Math.round((Date.now() - t1) / 1000), at: new Date().toISOString() };
  fs.writeFileSync(donePath, JSON.stringify(done));
  fs.writeFileSync(TOUCHED, JSON.stringify([...touched]));
  console.log(`${blk.join('-')}: 区間 ${r.links}・信号 ${r.signals ?? 0}・一方通行 ${r.oneway ?? 0}・${((Date.now() - t1) / 1000).toFixed(0)} 秒`);
}

// 区画の一覧（ブラウザはこれを見て必要な区画を読む）
const all = Object.values(done.blocks);
const index = {
  id: AREA_ID, name: '関東（1 都 6 県）', bbox: B.bbox, origin: ORIGIN, z: CHUNK_Z,
  chunks: fs.readdirSync(path.join(OUT, 'c')).map((f) => f.replace('.json.gz', '')).sort(),
  mainZ: 12, main: fs.readdirSync(path.join(OUT, 'm')).map((f) => f.replace('.json.gz', '')).sort(),
  blocksDone: all.length, blocksTotal: B.blocks.length,
  paramsVersion: PARAMS.version, builtOn: new Date().toISOString().slice(0, 10),
  counts: { links: all.reduce((s, r) => s + (r.links || 0), 0), nodes: all.reduce((s, r) => s + (r.nodes || 0), 0) },
  osmDate: osmAll?.meta?.date ?? null,
  note: '国土地理院の道路中心線と道路縁、OpenStreetMap の信号・施設、JARTIC の規制（取り込んだ地域だけ）を重ねた道路網。規制はすべてではなく、実際の運転では現地の標識に従ってください。',
};
fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify(index));
console.log(`済み ${all.length}/${B.blocks.length} 区画、区間 ${index.counts.links}、配る区画 ${index.chunks.length} 個`);
db?.close();
