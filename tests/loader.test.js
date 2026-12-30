// 実地図版の読み込み（app/loader.js）と JARTIC の切り出し形式のテスト
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { rdclFeatureToSegment, edgeWidthsFor, splitOverpass, boundsFor, tilesFor, inRegion, geomLines, REGION } from '../app/loader.js';
import { decodeCompactJartic } from '../prep/fusion.js';

test('道路中心線: 徒歩道・庭園路は除き、幅員区分と種別を読む', () => {
  const f = (pr) => ({ properties: { rID: 'r1', rnkWidth: '3m-5.5m未満', rdCtg: '市区町村道等', type: '通常部', state: '通常部', tollSect: '無料', medSect: 0, ...pr }, geometry: { type: 'LineString', coordinates: [[139.5, 35.47], [139.501, 35.47]] } });
  assert.equal(rdclFeatureToSegment(f({ type: '徒歩道' })), null);
  assert.equal(rdclFeatureToSegment(f({ type: '庭園路' })), null);
  const [s] = rdclFeatureToSegment(f({ rdCtg: '国道', state: '橋・高架' }));
  assert.equal(s.rank, 2); assert.equal(s.cat, 'n'); assert.equal(s.state, 1);
  assert.equal(rdclFeatureToSegment(f({ rdCtg: '高速自動車国道等' }))[0].cat, 'e');
});

test('道路縁: 幅 6 m の平行な縁から 6 m を出す', () => {
  const toXY = ([x, y]) => [x, y]; // テストでは座標をそのまま m とみなす
  const seg = { lonlat: [[0, 0], [100, 0]] };
  const edges = [];
  for (let x = -10; x < 110; x += 10) { edges.push([[x, 3], [x + 10, 3]]); edges.push([[x, -3], [x + 10, -3]]); }
  const w = edgeWidthsFor([seg], edges, toXY).get(0);
  assert.ok(Math.abs(w.p20 - 6) < 0.01 && w.coverage === 1);
  assert.equal(edgeWidthsFor([seg], edges.filter((e) => e[0][1] > 0), toXY).size, 0); // 片側だけでは測れない
});

test('MVT の線: MoveTo・LineTo を座標に戻す', () => {
  const z = (v) => (v << 1) ^ (v >> 31);
  assert.deepEqual(geomLines([9, z(10), z(20), 18, z(5), z(0), z(0), z(5)]), [[[10, 20], [15, 20], [15, 25]]]);
});

test('Overpass: 信号・バス路線・施設に分ける', () => {
  const r = splitOverpass({ elements: [
    { type: 'node', lon: 139.5, lat: 35.47, tags: { highway: 'traffic_signals', name: '鶴ヶ峰駅前' } },
    { type: 'way', id: 1, tags: { highway: 'secondary' }, geometry: [{ lon: 139.5, lat: 35.47 }, { lon: 139.51, lat: 35.47 }] },
    { type: 'node', lon: 139.52, lat: 35.47, tags: { shop: 'convenience', name: 'コンビニ' } },
    { type: 'way', center: { lon: 139.53, lat: 35.47 }, tags: { amenity: 'fuel', name: 'GS' } },
  ] });
  assert.equal(r.signals.length, 1); assert.equal(r.bus.length, 1); assert.deepEqual(r.pois.map((p) => p.kind), ['コンビニ', 'ガソリンスタンド']);
});

test('範囲: 地域の外は切り、タイルを数える', () => {
  const b = boundsFor([{ lon: 139.46, lat: 35.43 }, { lon: 139.47, lat: 35.44 }], 1200);
  assert.ok(b[0] >= REGION.bbox[0] && b[1] >= REGION.bbox[1]);
  assert.ok(tilesFor(b).length > 0);
  assert.equal(inRegion({ lon: 140.47, lat: 37.4 }), false); // 福島県（関東の外）
  assert.equal(inRegion({ lon: 140.5, lat: 36.5 }), true); // 茨城県の北部（DEC-034 で範囲に入った）
  assert.equal(inRegion({ lon: 139.5455, lat: 35.4745 }), true);
  assert.equal(inRegion({ lon: 139.7, lat: 35.68 }), true); // 新宿（DEC-029 で範囲に入った）
});

test('JARTIC の切り出し: 地域のファイルを読み、範囲で絞れる', () => {
  const json = JSON.parse(zlib.gunzipSync(fs.readFileSync(new URL('../data/regions/yokohama-west-jartic.json.gz', import.meta.url))));
  const all = decodeCompactJartic(json);
  assert.equal(all.length, json.recs.length);
  const some = decodeCompactJartic(json, [139.54, 35.47, 139.55, 35.48]);
  assert.ok(some.length > 0 && some.length < all.length / 10);
  const ow = all.find((r) => r.code === 11 && r.allVehicles);
  assert.ok(ow.segments[0].length >= 2 && ow.windows.length >= 1);
  for (const [lon, lat] of ow.segments[0]) assert.ok(lon > 139.4 && lon < 139.7 && lat > 35.4 && lat < 35.6);
});

test('OSM の切り出し: 信号・施設・バス路線を範囲で絞って戻す', async () => {
  const { decodeCompactOsm } = await import('../app/loader.js');
  const json = JSON.parse(zlib.gunzipSync(fs.readFileSync(new URL('../data/regions/yokohama-west-osm.json.gz', import.meta.url))));
  const all = decodeCompactOsm(json), some = decodeCompactOsm(json, [139.54, 35.47, 139.55, 35.48]);
  assert.ok(all.signals.length > 1000 && all.bus.length > 100 && all.pois.length > 500);
  assert.ok(some.signals.length > 0 && some.signals.length < all.signals.length / 5);
  assert.ok(all.bus[0].pts.length >= 2 && all.bus[0].pts.every(([lon, lat]) => lon > 139.3 && lat > 35.3));
});

test('区画: DB から書き出した道路網を地点のまわりだけ読み、経路が出る', async () => {
  const { loadRegionChunks, nearestNode } = await import('../app/loader.js');
  const { RoadGraph, planRoutes, DEFAULT_VEHICLE } = await import('../engine/index.js');
  const fetchFn = async (u) => { try { return new Response(fs.readFileSync(new URL(u))); } catch { return new Response('', { status: 404 }); } };
  const pts = [{ lon: 139.5455, lat: 35.4745 }, { lon: 139.5323, lat: 35.4633 }];
  const r = await loadRegionChunks(pts, { fetchFn, base: new URL('../', import.meta.url).href });
  assert.ok(r.stats.chunks > 0 && r.stats.chunks < 20);
  assert.equal(new Set(r.area.links.map((l) => l.id)).size, r.area.links.length); // 境目の重複がない
  assert.ok(r.area.links.some((l) => l.widths?.length) && r.area.links.some((l) => l.regulations?.length)); // 幅と規制が DB から入っている
  const a = nearestNode(r.area, r.origin, pts[0]), b = nearestNode(r.area, r.origin, pts[1]);
  assert.ok(a.distM < 80 && b.distM < 80);
  const res = planRoutes(new RoadGraph(r.area), [a.node.id, b.node.id], DEFAULT_VEHICLE);
  assert.ok(res.ok && res.candidates[0].distanceM > 1500 && res.candidates[0].distanceM < 4000);
});

test('地図の描き込み: 区画から信号・一時停止・交差点名・最高速度の点を作る', async () => {
  const { featuresOf } = await import('../app/mapdetail.js');
  const dir = new URL('../data/regions/yokohama-west/', import.meta.url);
  const index = JSON.parse(fs.readFileSync(new URL('index.json', dir)));
  const kinds = {};
  for (const k of index.chunks.slice(20, 30)) {
    const c = JSON.parse(zlib.gunzipSync(fs.readFileSync(new URL(`c/${k}.json.gz`, dir))));
    for (const f of featuresOf(c, index.origin)) {
      kinds[f.properties.kind] = (kinds[f.properties.kind] || 0) + 1;
      const [lon, lat] = f.geometry.coordinates;
      assert.ok(lon > 139.4 && lon < 139.7 && lat > 35.4 && lat < 35.6);
    }
  }
  for (const k of ['signal', 'stop', 'isec', 'speed']) assert.ok(kinds[k] > 0, `${k} がない: ${JSON.stringify(kinds)}`);
});

test('実際の幅の道路: 観測を幅員区分に収め、観測がなければ区分の中ほど', async () => {
  const { displayWidthM } = await import('../app/mapdetail.js');
  assert.equal(displayWidthM({ widthRange: { minM: 3, maxM: 5.5 }, widths: [{ valueM: 4.2 }] }), 4.2);
  assert.equal(displayWidthM({ widthRange: { minM: 3, maxM: 5.5 }, widths: [{ valueM: 9 }] }), 6.5); // 区分の上限 + 1 m まで
  assert.equal(displayWidthM({ widthRange: { minM: 3, maxM: 5.5 } }), 4.3);
  assert.equal(displayWidthM({ roadClass: 'national' }), 10);
});
