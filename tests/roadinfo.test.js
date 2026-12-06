// 道路の詳しい情報（app/roadinfo.js）・道路の項目の補完（prep/enrich.js・prep/dem.js）。DEC-031
import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { roadInfo, routeSections, linkNear, roadTitle, gradeText, curveText } from '../app/roadinfo.js';
import { decodePngRgb, demTileHeights, makeElevation, gradeOf, curveRadiusOf } from '../prep/dem.js';
import { enrichChunk, OsmRoadIndex, refText, inRing } from '../prep/enrich.js';
import { buildDriveModel, hazardText } from '../app/guidance.js';
import { RoadGraph, DEFAULT_VEHICLE } from '../engine/index.js';
import { W } from './helpers.js';

const L = (extra = {}) => ({ id: 'l1', from: 'a', to: 'b', name: '市道', roadClass: 'municipal', lengthM: 120, speedKmh: 30, widths: W(6), ...extra });

test('道路の呼び名: 実際の名前 → 路線番号 → 種別', () => {
  assert.equal(roadTitle(L({ name: '八王子街道', ref: '国道16号' })), '八王子街道');
  assert.equal(roadTitle(L({ name: '国道', ref: '国道16号', roadClass: 'national' })), '国道16号');
  assert.equal(roadTitle(L({ name: '市道' })), '市区町村道（幹線）');
});

test('道路の情報: 道幅・車線・最高速度・一方通行・坂・カーブ・出典を行にする', () => {
  const info = roadInfo(L({ name: '水道道', laneCount: 2, speedLimitKmh: 30, oneway: true, gradePct: -11, curveRadiusM: 20,
    sources: { lanes: 'OSM', speedLimit: 'OSM', oneway: 'JARTIC', grade: 'DEM5A', curve: 'shape' } }), DEFAULT_VEHICLE, { dir: 'r' });
  const row = (k) => info.rows.find((r) => r.key === k);
  assert.equal(info.title, '水道道');
  assert.equal(row('width').value, '約 6 m');
  assert.equal(row('lanes').value, '2 車線');
  assert.equal(row('speed').note, 'OpenStreetMap');
  assert.equal(row('oneway').value, '逆向き（通れません）');
  assert.equal(row('grade').value, '上りの坂（11%）'); // 逆向きに進むので下り坂が上りになる
  assert.equal(row('grade').tone, 'warning');
  assert.match(row('curve').value, /^急なカーブ/);
  assert.equal(info.classes.length, 5);
  assert.equal(info.classes.filter((c) => c.mine).length, 1);
  assert.deepEqual(info.notes, []);
});

test('道路の情報: データのない項目は「データがありません」と伝える', () => {
  const info = roadInfo(L({ widths: [], widthRange: null, roadClass: 'residential' }), DEFAULT_VEHICLE);
  assert.equal(info.rows.find((r) => r.key === 'width').value, '不明');
  assert.ok(info.notes.some((t) => t.includes('坂・カーブ・最高速度はデータがありません')));
});

test('勾配とカーブの言い方', () => {
  assert.equal(gradeText(2), 'ほぼ平ら（2%）');
  assert.equal(gradeText(6.4, 'f'), '上りのゆるい坂（6.4%）');
  assert.equal(gradeText(13, 'r'), '下りの急な坂（13%）');
  assert.equal(curveText(400), 'ほぼまっすぐ');
  assert.equal(curveText(42), 'カーブ（半径 約 40 m）');
});

test('経路の区間: 同じ道路をまとめ、短い区間は前後にまとめる', () => {
  const mk = (id, name, len, extra = {}) => ({ link: L({ id, name, lengthM: len, ...extra }), dir: 'f' });
  const parts = [mk('1', '市道', 30), mk('2', '厚木街道', 400, { ref: '県道40号', roadClass: 'prefectural', laneCount: 2, speedLimitKmh: 50 }),
    mk('3', '厚木街道', 300, { ref: '県道40号', roadClass: 'prefectural', laneCount: 4, speedLimitKmh: 40 }), mk('4', '市道', 20),
    mk('5', '厚木街道', 200, { ref: '県道40号', roadClass: 'prefectural' }), mk('6', '水道道', 500, { gradePct: 12.5, widths: W(3.2) })];
  let at = 0;
  const along = parts.map((p) => { const at0 = at; at += p.link.lengthM; return { ...p, at0, at1: at }; });
  const secs = routeSections(along, DEFAULT_VEHICLE);
  assert.deepEqual(secs.map((s) => s.title), ['厚木街道', '水道道']);
  assert.equal(secs[0].ref, '県道40号');
  assert.equal(Math.round(secs[0].lengthM), 950);
  assert.ok(secs[0].facts.includes('2〜4 車線'));
  assert.ok(secs[0].facts.includes('40〜50 km/h'));
  assert.ok(secs[1].cautions.some((c) => c.text.startsWith('上りの急な坂')));
  assert.ok(secs[1].cautions.some((c) => c.tone === 'danger')); // 幅 3.2 m は狭い
});

test('押した位置にいちばん近い区間（同じくらいなら上位の種別）', () => {
  const nodes = { a: [0, 0], b: [100, 0], c: [0, 4], d: [100, 4] };
  const links = [L({ id: 'small', roadClass: 'residential', from: 'a', to: 'b' }), L({ id: 'big', roadClass: 'national', from: 'c', to: 'd' })];
  assert.equal(linkNear(links, (id) => nodes[id], [50, 2], 20).link.id, 'big');
  assert.equal(linkNear(links, (id) => nodes[id], [50, -3], 20).link.id, 'small');
  assert.equal(linkNear(links, (id) => nodes[id], [50, 60], 20), null);
});

// ---------------------------------------------------------------- 標高・形

/** テスト用の PNG（8 ビット RGB）を作る */
function png(w, h, rgbAt) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 3 + 1)] = y % 2 ? 2 : 0; for (let x = 0; x < w; x++) { const [r, g, b] = rgbAt(x, y); const up = y ? rgbAt(x, y - 1) : [0, 0, 0]; const f = y % 2 ? 2 : 0; const o = y * (w * 3 + 1) + 1 + x * 3; [r, g, b].forEach((v, k) => { raw[o + k] = (v - (f === 2 ? up[k] : 0)) & 255; }); } }
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); return Buffer.concat([len, Buffer.from(type, 'latin1'), data, Buffer.alloc(4)]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const enc = (h) => { const x = Math.round(h * 100); const v = x < 0 ? x + 2 ** 24 : x; return [(v >> 16) & 255, (v >> 8) & 255, v & 255]; };

test('標高タイル: PNG を読み、標高（m）に直す（負の値・無効値も）', () => {
  const t = demTileHeights(decodePngRgb(png(4, 3, (x, y) => (x === 3 && y === 2 ? [128, 0, 0] : enc(10 * x - 5 + y)))));
  assert.equal(t[0], -5);
  assert.equal(Math.round(t[2 * 4 + 2] * 100) / 100, 17);
  assert.ok(Number.isNaN(t[2 * 4 + 3]));
});

test('勾配: 東へ 1 km あたり 80 m 上る面で、東向きの道は +8 %、西向きは −8 %', () => {
  const elevation = (lon, lat) => ({ h: (lon - 139.5) * 111320 * Math.cos((35.5 * Math.PI) / 180) * 0.08 + lat * 0, src: 'DEM5A' });
  const east = [[139.5, 35.5], [139.501, 35.5]];
  assert.equal(gradeOf(east, elevation).pct, 8);
  assert.equal(gradeOf([...east].reverse(), elevation).pct, -8);
  assert.equal(gradeOf([[139.5, 35.5], [139.5002, 35.5]], elevation), null); // 短すぎる
  assert.equal(gradeOf(east, () => null), null); // 標高がない
});

test('標高を引く: タイルの画素を補間し、DEM5A がなければ DEM10B', () => {
  const flat = new Float32Array(256 * 256).fill(12.5);
  const el = makeElevation((kind) => (kind === 'dem10b' ? flat : null));
  assert.deepEqual(el(139.5, 35.5), { h: 12.5, src: 'DEM10B' });
});

test('カーブの半径: まっすぐは上限、半径 30 m の円弧は 30 m 前後', () => {
  assert.equal(curveRadiusOf([[0, 0], [80, 0]]), 5000);
  const arc = Array.from({ length: 19 }, (_, i) => [30 * Math.cos((i * Math.PI) / 18), 30 * Math.sin((i * Math.PI) / 18)]);
  assert.ok(Math.abs(curveRadiusOf(arc) - 30) <= 1);
  assert.equal(curveRadiusOf([[0, 0], [10, 0]]), null);
});

// ---------------------------------------------------------------- OpenStreetMap の当てはめ

const ORIGIN = [139.5, 35.5];
const mLon = 111320 * Math.cos((ORIGIN[1] * Math.PI) / 180);
/** 道路網の座標 (m) の線を、圧縮形の OSM の道にする */
function osmOf(ways) {
  const base = [139.4, 35.4], K = 1e5;
  return { meta: { base, scale: K, date: '2026-12-06' }, ways: ways.map(([tags, pts]) => {
    let px = 0, py = 0; const c = [];
    for (const [x, y] of pts) { const X = Math.round((ORIGIN[0] + x / mLon - base[0]) * K), Y = Math.round((ORIGIN[1] + y / 111320 - base[1]) * K); c.push(X - px, Y - py); px = X; py = Y; }
    return [tags.highway ?? 'tertiary', tags.ref ?? null, tags.name ?? null, tags.lanes ?? null, tags.maxspeed ?? null, tags.oneway ?? 0, tags.structure ?? null, 0, tags.official ?? null, c];
  }) };
}
const node = (id, x, y) => ({ id, x, y, lon: ORIGIN[0] + x / mLon, lat: ORIGIN[1] + y / 111320 });

test('OSM の当てはめ: 名前・路線番号・車線・最高速度を付け、JARTIC の最高速度は上書きしない', () => {
  const roads = new OsmRoadIndex(osmOf([[{ highway: 'primary', ref: '16', name: '八王子街道', lanes: 2, maxspeed: '40' }, [[-10, 3], [210, 3]]]]), ORIGIN);
  const chunk = { nodes: [node('a', 0, 0), node('b', 200, 0)], links: [
    { id: 'x', from: 'a', to: 'b', name: '国道', roadClass: 'national', lengthM: 200, speedKmh: 50, widths: W(9) },
    { id: 'y', from: 'b', to: 'a', name: '国道', roadClass: 'national', lengthM: 200, speedKmh: 50, widths: W(9), speedLimitKmh: 50 }] };
  const st = enrichChunk(chunk, { origin: ORIGIN, roads, date: '2026-12-06' });
  const [x, y] = chunk.links;
  assert.equal(x.name, '八王子街道');
  assert.equal(x.ref, '国道16号');
  assert.equal(x.laneCount, 2);
  assert.equal(x.speedLimitKmh, 40);
  assert.equal(x.speedKmh, 40);
  assert.equal(x.sources.speedLimit, 'OSM');
  assert.equal(y.speedLimitKmh, 50); // JARTIC のまま
  assert.equal(y.sources.speedLimit, 'JARTIC');
  assert.equal(x.curveRadiusM, 5000);
  assert.equal(st.name, 2);
  assert.ok(st.observations.get('x').some((o) => o.attr === 'ref' && o.source === 'OSM'));
});

test('OSM の一方通行: 向きをそろえて付ける。上下線が分かれた道・中央分離帯のある道には付けない', () => {
  const one = new OsmRoadIndex(osmOf([[{ highway: 'residential', oneway: 1 }, [[100, 2], [-10, 2]]]]), ORIGIN); // 西向きの一方通行
  const c1 = { nodes: [node('a', 0, 0), node('b', 100, 0)], links: [{ id: 'z', from: 'a', to: 'b', name: '市道', roadClass: 'residential', lengthM: 100, speedKmh: 30, widths: W(4) }] };
  enrichChunk(c1, { origin: ORIGIN, roads: one, date: 'd' });
  assert.equal(c1.links[0].oneway, true);
  assert.deepEqual([c1.links[0].from, c1.links[0].to], ['b', 'a']); // 許される向き（西）に区間を向け直す
  assert.equal(c1.links[0].sources.oneway, 'OSM');
  // 上下線: 同じ番号で逆向きの一方通行が並ぶ
  const dual = new OsmRoadIndex(osmOf([[{ highway: 'trunk', ref: '1', oneway: 1 }, [[-10, 6], [210, 6]]], [{ highway: 'trunk', ref: '1', oneway: 1 }, [[210, -6], [-10, -6]]]]), ORIGIN);
  const c2 = { nodes: [node('a', 0, 0), node('b', 200, 0)], links: [{ id: 'w', from: 'a', to: 'b', name: '国道', roadClass: 'national', lengthM: 200, speedKmh: 50, widths: W(16) }] };
  enrichChunk(c2, { origin: ORIGIN, roads: dual, date: 'd' });
  assert.equal(c2.links[0].oneway, undefined);
  assert.equal(c2.links[0].ref, '国道1号');
  // 中央分離帯あり（地理院）
  const c3 = { nodes: [node('a', 0, 0), node('b', 100, 0)], links: [{ id: 'm', from: 'a', to: 'b', name: '市道', roadClass: 'municipal', lengthM: 100, speedKmh: 30, widths: W(12), gsi: { median: true } }] };
  enrichChunk(c3, { origin: ORIGIN, roads: one, date: 'd' });
  assert.equal(c3.links[0].oneway, undefined);
});

test('OSM の当てはめ: 並行する幹線の名前を生活道路に付けない・橋の名前は構造の名前にする', () => {
  const roads = new OsmRoadIndex(osmOf([[{ highway: 'trunk', ref: '16', name: '保土ヶ谷バイパス' }, [[-10, 5], [110, 5]]], [{ highway: 'residential', name: '中沢橋', structure: 'bridge' }, [[-10, 40], [110, 40]]]]), ORIGIN);
  const chunk = { nodes: [node('a', 0, 0), node('b', 100, 0), node('c', 0, 40), node('d', 100, 40)], links: [
    { id: 'r', from: 'a', to: 'b', name: '市道', roadClass: 'residential', lengthM: 100, speedKmh: 30, widths: W(4) },
    { id: 'q', from: 'c', to: 'd', name: '市道', roadClass: 'residential', lengthM: 100, speedKmh: 30, widths: W(5) }] };
  enrichChunk(chunk, { origin: ORIGIN, roads, date: 'd' });
  assert.equal(chunk.links[0].name, '市道');
  assert.equal(chunk.links[1].name, '市道');
  assert.equal(chunk.links[1].structureName, '中沢橋');
  assert.equal(chunk.links[1].structure, 'bridge');
});

test('路線番号の言い方（国道・都道・県道・高速）', () => {
  const prefOf = (lon) => (lon < 139.6 ? '都' : '県');
  const way = (ref, highway = 'secondary', lonlat0 = [139.5, 35.6], officialName = null) => ({ ref, highway, lonlat0, officialName });
  assert.equal(refText(way('16;246'), { roadClass: 'national' }), '国道16号・246号');
  assert.equal(refText(way('311'), { roadClass: 'prefectural' }, prefOf), '都道311号');
  assert.equal(refText(way('40', 'secondary', [139.7, 35.5]), { roadClass: 'prefectural' }, prefOf), '県道40号');
  assert.equal(refText(way('E1', 'motorway'), { roadClass: 'expressway' }), 'E1');
  assert.equal(refText(way(null, 'secondary', [0, 0], '神奈川県道45号丸子中山茅ケ崎線'), { roadClass: 'prefectural' }), '県道45号');
  assert.equal(inRing([[0, 0], [10, 0], [10, 10], [0, 10]], 5, 5), true);
  assert.equal(inRing([[0, 0], [10, 0], [10, 10], [0, 10]], 15, 5), false);
});

test('走行中の注意: 10 % 以上の坂が 40 m 以上続くと「急な坂」を出す（進む向きで上り・下り）', () => {
  const g = new RoadGraph({ nodes: [{ id: 'A', x: 0, y: 0, lon: 139.5, lat: 35.5 }, { id: 'B', x: 100, y: 0, lon: 139.5011, lat: 35.5 }, { id: 'C', x: 200, y: 0, lon: 139.5022, lat: 35.5 }],
    links: [{ id: 'AB', from: 'A', to: 'B', name: '市道', roadClass: 'residential', lengthM: 100, speedKmh: 30, widths: W(6), gradePct: 4 },
      { id: 'CB', from: 'C', to: 'B', name: '市道', roadClass: 'residential', lengthM: 100, speedKmh: 30, widths: W(6), gradePct: 13 }] });
  const route = { arcs: [{ link: g.links.get('AB'), from: 'A', to: 'B' }, { link: g.links.get('CB'), from: 'B', to: 'C' }], timeS: 30, distanceM: 200, stops: ['A', 'C'] };
  const coordsOf = (l, dir) => { const p = [[g.node(l.from).lon, g.node(l.from).lat], [g.node(l.to).lon, g.node(l.to).lat]]; return dir === 'f' ? p : p.reverse(); };
  const m = buildDriveModel(g, route, [{ kind: 'start', distanceM: 0 }, { kind: 'arrive', distanceM: 200 }], coordsOf, DEFAULT_VEHICLE);
  const h = m.hazards.find((x) => x.kind === 'steep');
  assert.ok(h);
  assert.equal(h.pct, -13); // C→B が上りなので、B→C は下り
  assert.match(hazardText({ ...h, inM: 50 }), /^50 m 先 急な下り坂 \d+ m（13%）$/);
});

test('経路の区間: 同じ道路に挟まれた名前のない短い区間は、前後の道路にまとめる', () => {
  const mk = (id, name, len) => ({ link: L({ id, name, lengthM: len }), dir: 'f' });
  let at = 0;
  const along = [mk('1', '水道道', 900), mk('2', '市道', 90), mk('3', '水道道', 300), mk('4', '市道', 400)].map((p) => { const at0 = at; at += p.link.lengthM; return { ...p, at0, at1: at }; });
  assert.deepEqual(routeSections(along, DEFAULT_VEHICLE).map((s) => [s.title, s.lengthM]), [['水道道', 1290], ['市区町村道（幹線）', 400]]);
});

test('経路の区間: 挟まれた区間が続いても崩れない', () => {
  const mk = (id, name, len) => ({ link: L({ id, name, lengthM: len }), dir: 'f' });
  let at = 0;
  const along = ['A', '市道', 'A', '市道', 'A', '市道', 'B'].map((n, i) => mk(String(i), n === 'A' ? '水道道' : n === 'B' ? '環状4号' : '市道', n === '市道' ? 80 : 300)).map((p) => { const at0 = at; at += p.link.lengthM; return { ...p, at0, at1: at }; });
  assert.deepEqual(routeSections(along, DEFAULT_VEHICLE).map((s) => s.title), ['水道道', '市区町村道（幹線）', '環状4号']);
});
