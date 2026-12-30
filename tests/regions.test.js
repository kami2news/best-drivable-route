// 都市圏の選び方・都市圏をまたぐ経路（DEC-039）
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { REGIONS, regionsAt, regionsFor, nearestRegion, outlineOf } from '../app/regions.js';
import { loadRegionChunks, inRegion } from '../app/loader.js';
import { planTrip } from '../app/trip.js';
import { RoadGraph, DEFAULT_VEHICLE, DEFAULT_OPTIONS } from '../engine/index.js';
import { routeTollYen } from '../engine/scoring.js';
import { closedOn } from '../prep/closures.js';
import { expresswayKey } from '../prep/traffic.js';

const base = new URL('../', import.meta.url).href;
const fetchFn = async (u) => { try { return new Response(fs.readFileSync(new URL(u))); } catch { return new Response('', { status: 404 }); } };
const P = { 東京: [139.7671, 35.6812], 横浜: [139.6222, 35.466], 札幌: [141.3508, 43.0687], 新千歳: [141.6811, 42.7877], 仙台: [140.8824, 38.2602], 名古屋: [136.8816, 35.1709], 津: [136.5115, 34.7341], 大阪: [135.4959, 34.7025], 奈良: [135.8197, 34.681], 福岡: [130.4207, 33.5902], 静岡: [138.3891, 34.9717] };
const at = (n) => ({ lon: P[n][0], lat: P[n][1] });
async function trip(a, b, options = {}, date = new Date('2026-12-31T12:00:00+09:00')) {
  const net = await loadRegionChunks([at(a), at(b)], { base, fetchFn, date });
  net.graph = new RoadGraph(net.area);
  return { net, ...planTrip(net, at(a), at(b), DEFAULT_VEHICLE, { ...DEFAULT_OPTIONS, ...options }) };
}
const names = (c) => new Set(c.arcs.map((x) => x.link.name));

test('都市圏の選び方: 6 つとも使え、範囲の外は選ばない。輪郭は閉じた線', () => {
  assert.deepEqual(REGIONS.filter((r) => r.ready).map((r) => r.id), ['sapporo', 'sendai', 'shutoken', 'nagoya', 'kansai', 'fukuoka']);
  for (const [n, id] of [['札幌', 'sapporo'], ['仙台', 'sendai'], ['東京', 'shutoken'], ['名古屋', 'nagoya'], ['大阪', 'kansai'], ['福岡', 'fukuoka']]) assert.equal(regionsAt(at(n))[0].id, id);
  assert.equal(inRegion(at('静岡')), false);
  assert.deepEqual(regionsFor([at('東京'), at('横浜')]).regions.map((r) => r.id), ['shutoken']);
  assert.deepEqual(regionsFor([at('東京'), at('大阪')]).regions.map((r) => r.id), ['shutoken', 'kansai']);
  assert.equal(regionsFor([at('静岡'), at('大阪')]).outside.length, 1);
  assert.ok(nearestRegion(at('静岡')).id);
  for (const l of outlineOf(REGIONS[0])) assert.deepEqual(l[0], l.at(-1));
});

test('札幌: 市内から新千歳空港まで、冬でも経路が出る', async () => {
  const { res } = await trip('札幌', '新千歳');
  assert.ok(res.ok);
  const c = res.candidates.find((x) => x.id === 'fast');
  assert.ok(c.distanceM > 40000 && c.distanceM < 60000, `${c.distanceM}`);
});

test('東京→名古屋: 東名・新東名で 6 時間以内。料金は長い距離の割引が入る', async () => {
  const { res, net } = await trip('東京', '名古屋');
  assert.ok(res.ok, res.message);
  const c = res.candidates.find((x) => x.id === 'fast');
  assert.ok(c.distanceM > 330000 && c.distanceM < 380000, `${c.distanceM}`);
  assert.ok(c.timeS > 3.3 * 3600 && c.timeS < 5 * 3600, `${c.timeS}`);
  assert.ok([...names(c)].some((n) => /東名高速/.test(n)));
  assert.ok(c.tollYen > 7000 && c.tollYen < 11000, `${c.tollYen}`);
  assert.deepEqual(net.regions, ['shutoken', 'nagoya']);
});

test('津→奈良: となり合う都市圏は、有料道路を使わなくても行ける', async () => {
  const { res } = await trip('津', '奈良', { tollPolicy: 'never' });
  assert.ok(res.ok, res.message);
  const c = res.candidates.find((x) => x.id === 'fast');
  assert.equal(c.tollYen, 0);
  assert.ok(c.distanceM > 70000 && c.distanceM < 120000, `${c.distanceM}`);
});

test('大阪→福岡: 途中の都市圏の外も高速道路でつながる', async () => {
  const { res } = await trip('大阪', '福岡');
  assert.ok(res.ok, res.message);
  const c = res.candidates.find((x) => x.id === 'fast');
  assert.ok(c.distanceM > 580000 && c.distanceM < 660000, `${c.distanceM}`);
  assert.ok([...names(c)].some((n) => /関門|九州自動車道/.test(n)));
});

test('行けない所は理由を返す: 北海道と本州・範囲の外', async () => {
  await assert.rejects(loadRegionChunks([at('札幌'), at('東京')], { base, fetchFn }), /フェリー/);
  await assert.rejects(loadRegionChunks([at('東京'), { lon: 137.1, lat: 37.4 }], { base, fetchFn }), /範囲/);
});

test('高速道路を走っている途中（都市圏の外）からでも、行き先まで出し直せる', async () => {
  const from = { lon: 138.0912, lat: 34.7535 }, pts = [from, at('東京')]; // 東名 菊川 IC の近く
  const net = await loadRegionChunks(pts, { base, fetchFn });
  net.graph = new RoadGraph(net.area);
  const { res } = planTrip(net, from, at('東京'), DEFAULT_VEHICLE, DEFAULT_OPTIONS, { onExpressway: true });
  assert.ok(res.ok, res.message);
});

test('料金: 都市高速の下限・上限・均一、長い距離の割引（DEC-039）', () => {
  const hw = (km, tollSys) => ({ lengthM: km * 1000, tollSys }), etc = { hasEtc: true }, cash = { hasEtc: false };
  assert.equal(routeTollYen([hw(1, 'hanshin')], etc), 310);
  assert.equal(routeTollYen([hw(80, 'hanshin')], etc), 1950);
  assert.equal(routeTollYen([hw(5, 'hanshin')], cash), 1950);
  assert.equal(routeTollYen([hw(40, 'nagoyaExp')], etc), 1320);
  assert.equal(routeTollYen([hw(3, 'fukuokaExp'), hw(9, 'fukuokaExp')], etc), 630);
  assert.equal(routeTollYen([hw(100, 'nexco')], etc), 2870); // (150 + 2460) × 1.1
  assert.equal(routeTollYen([hw(200, 'nexco')], etc), 4900); // 100 km を超える分は 25 % 引き
  assert.equal(routeTollYen([hw(35, 'nexcoUrban'), hw(290.5, 'nexco')], etc), 7430); // 東京〜名古屋（実際は 7,320 円）
});

test('夜だけ閉まる道（朝里峠 19〜7 時）は、昼は通れる', () => {
  const it = { from: '2026-11-02T19', to: '2027-04-20T07', hours: [19, 7] };
  assert.equal(closedOn(it, new Date('2027-01-10T12:00:00+09:00')), null);
  assert.match(closedOn(it, new Date('2027-01-10T22:00:00+09:00')).label, /夜（19 時〜7 時）/);
  assert.equal(closedOn(it, new Date('2027-07-10T22:00:00+09:00')), null);
});

test('高速道路の名前の対応: 調査の正式名と通称が同じ見出しになる', () => {
  for (const [a, b] of [['九州縦貫自動車道鹿児島線宮崎線', '九州自動車道'], ['高速大阪池田線', '阪神高速11号池田線'], ['高速北神戸線', '阪神高速7号北神戸線'], ['福岡高速５号線', '福岡都市高速環状線'], ['名古屋市道高速１号', '名古屋高速都心環状線'], ['一般国道４７５号（東海環状道）', '東海環状自動車道']]) assert.equal(expresswayKey(a), expresswayKey(b), a);
  assert.notEqual(expresswayKey('東九州自動車道'), expresswayKey('九州自動車道'));
  assert.notEqual(expresswayKey('新名神高速道路'), expresswayKey('名神高速道路'));
});
