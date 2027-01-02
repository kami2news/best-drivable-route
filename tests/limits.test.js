// 車幅・高さ・長さの制限（DEC-086）
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { metres, limitOf } from '../tools/fix-limits.mjs';
import { loadRegionChunks } from '../app/loader.js';
import { planTrip } from '../app/trip.js';
import { roadInfo } from '../app/roadinfo.js';
import { RoadGraph, DEFAULT_VEHICLE, DEFAULT_OPTIONS } from '../engine/index.js';

const BIG = { ...DEFAULT_VEHICLE, widthM: 1.85, heightM: 1.945, lengthM: 4.995, minTurnRadiusM: 5.9 };

test('制限の値: 数字で読めるものだけを使い、いくつもあるときは小さい値にする（DEC-086）', () => {
  assert.equal(metres('1.8'), 1.8);
  assert.equal(metres('1.5 m'), 1.5);
  assert.equal(metres('2.0;1.7'), 1.7);
  for (const v of ['default', 'none', "6'7\"", '', undefined]) assert.equal(metres(v), null);
  assert.deepEqual(limitOf({ maxwidth: '2', maxheight: '2.3 m' }), [2, 2.3, null]);
  assert.equal(limitOf({ maxwidth: '6' }), null, '乗用車に関わらない');
});

test('車幅制限のある 都道428号 荒玉水道道路を、幅 1.85 m の車には案内しない（DEC-086）', async () => {
  const root = new URL('../', import.meta.url).href, fetchFn = async (u) => { try { return new Response(fs.readFileSync(new URL(u))); } catch { return new Response('', { status: 404 }); } };
  const pts = [{ lat: 35.6450, lon: 139.6150 }, { lat: 35.6900, lon: 139.6480 }], net = await loadRegionChunks(pts, { fetchFn, base: root });
  net.graph = new RoadGraph(net.area);
  const go = (v) => planTrip(net, ...pts, v, { ...DEFAULT_OPTIONS, tollPolicy: 'never', useExpressway: false }, { traffic: 'free' }).res.candidates;
  const limited = (c) => c.arcs.filter((a) => a.link.restrictions?.maxWidthM < 1.85).reduce((m, a) => m + a.link.lengthM, 0);
  for (const c of go(BIG)) assert.equal(limited(c), 0, `${c.id} が制限のある道を ${Math.round(limited(c))} m 通る`);
  assert.ok(go(DEFAULT_VEHICLE).some((c) => limited(c) > 2000), '幅 1.8 m までの車は、今までどおり通れる');
  const l = net.area.links.find((x) => /荒玉/.test(x.name ?? '') && x.restrictions?.maxWidthM === 1.8);
  assert.deepEqual((({ value, tone }) => [value, tone])(roadInfo(l, BIG).rows.find((r) => r.key === 'limits')), ['車幅 1.8 m まで', 'danger']);
  const big = roadInfo(l, BIG), small = roadInfo(l, DEFAULT_VEHICLE); // 「余裕あり」と並べて出さない（DEC-087）
  assert.deepEqual([big.levelText, big.classes.find((c) => c.mine).text, big.classes.find((c) => c.mine).hardBlocked], ['制限で通れない', '制限で通れない', true]);
  assert.notEqual(small.levelText, '制限で通れない');
  assert.equal(small.classes.find((c) => c.id === big.classes.find((x) => x.mine).id).text, '制限あり');
});

test('差し替えのファイルを作り直しても、制限を入れ忘れていない（DEC-086。tools/fix-limits.mjs を最後に流す）', async () => {
  const zlib = await import('node:zlib');
  for (const [id, min] of [['sapporo', 3], ['sendai', 5], ['shutoken', 3000], ['nagoya', 150], ['kansai', 1100], ['fukuoka', 25]]) {
    const j = JSON.parse(zlib.gunzipSync(fs.readFileSync(`data/regions/${id}-expressway.json.gz`)));
    assert.ok(Object.keys(j.limits ?? {}).length >= min, `${id}: ${Object.keys(j.limits ?? {}).length} 区間`);
  }
});

test('県道7号 枚方大和郡山線の奈良側（2 車線）は、大阪側の 1.7 m の制限を受けない（DEC-087）', async () => {
  const root = new URL('../', import.meta.url).href, fetchFn = async (u) => { try { return new Response(fs.readFileSync(new URL(u))); } catch { return new Response('', { status: 404 }); } };
  const pts = [{ lat: 34.77203, lon: 135.71628 }, { lat: 34.76521, lon: 135.72504 }], net = await loadRegionChunks(pts, { fetchFn, base: root });
  net.graph = new RoadGraph(net.area);
  const r = planTrip(net, ...pts, BIG, { ...DEFAULT_OPTIONS, tollPolicy: 'never', useExpressway: false }, { traffic: 'free' }).res.candidates.find((c) => c.id === 'recommended');
  assert.ok(r.distanceM < 2000, `${Math.round(r.distanceM)} m（直す前は 10.6 km）`);
});
