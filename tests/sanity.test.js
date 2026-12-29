// 道路網の値の点検・混雑の遅れ・起終点の付け方（DEC-033）
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { checkWidths, widthSpeedCap, curveSpeed, crossingDelay, sanitizeLink, sanitizeNetwork } from '../prep/sanity.js';
import { applyTraffic, expresswayKey, periodAt, trafficKeys } from '../prep/traffic.js';
import { loadRegionChunks } from '../app/loader.js';
import { planTrip } from '../app/trip.js';
import { RoadGraph, DEFAULT_VEHICLE } from '../engine/index.js';
import { linkTimeS } from '../engine/scoring.js';

const SRC = '国土地理院 地理院地図Vector の道路縁から計算（20 パーセンタイル）';
const range = { minM: 3, maxM: 5.5 };
const link = (o = {}) => ({ id: 'a', from: 'p', to: 'q', name: '道', roadClass: 'prefectural', lengthM: 500, speedKmh: 40, widthRange: range, curveRadiusM: 5000, ...o });

test('幅の点検: 道路記号の太さは捨て、区分の上限を大きく超える幅は抑える', () => {
  assert.deepEqual(checkWidths([{ valueM: 10.04, source: SRC }], range), []);
  assert.equal(checkWidths([{ valueM: 8.3, source: SRC }], range)[0].valueM, 6.5);
  assert.equal(checkWidths([{ valueM: 8.3, source: SRC }], range)[0].rawM, 8.3);
  const ok = [{ valueM: 5.02, source: SRC }];
  assert.equal(checkWidths(ok, range), ok); // 区分の中なら 5 m でもそのまま
  const osm = [{ valueM: 10, source: 'OpenStreetMap' }];
  assert.equal(checkWidths(osm, range), osm);
});

test('速さ: 規制の速さを使い、狭い幅・きついカーブで落とす', () => {
  assert.equal(sanitizeLink(link({ roadClass: 'national', speedLimitKmh: 60, widths: [{ valueM: 6, source: 'x' }] })).speedKmh, 60);
  assert.equal(widthSpeedCap(link({ widths: [{ valueM: 2.8 }] })), 15);
  assert.equal(widthSpeedCap(link({ widths: [{ valueM: 3.6 }], oneway: true })), Infinity);
  assert.ok(curveSpeed(link({ curveRadiusM: 15, lengthM: 100 }), 40) < 28);
  assert.equal(curveSpeed(link(), 40), 40);
});

test('踏切: 近くの点は 1 か所とみて待ちを足し、開かずの踏切は長めにする', () => {
  assert.equal(crossingDelay(link({ levelCrossings: [[139.9, 35.7], [139.9001, 35.7001]] })), 30);
  assert.equal(crossingDelay(link({ levelCrossings: [[139.5460, 35.4745]] })), 90);
  assert.equal(linkTimeS({ lengthM: 100, speedKmh: 36, delayS: 30, trafficS: 5 }), 45);
});

test('信号: 35 m 以内でつながる信号は待ち時間を分け合う', () => {
  const nodes = new Map([['p', { id: 'p', signal: true }], ['q', { id: 'q', signal: true }], ['r', { id: 'r', signal: true }]]);
  sanitizeNetwork(nodes, new Map([['a', link({ lengthM: 20 })], ['b', link({ id: 'b', from: 'q', to: 'r', lengthM: 200 })]]));
  assert.equal(nodes.get('p').signalShare, 0.5);
  assert.equal(nodes.get('r').signalShare, undefined);
});

test('混雑: 路線の見出し・高速の名前の対応・時間帯', () => {
  assert.deepEqual(trafficKeys({ roadClass: 'national', ref: '国道409号・410号' }), ['n409', 'n410', '*n']);
  assert.deepEqual(trafficKeys({ roadClass: 'prefectural', ref: '都道311号' }), ['p311', '*p']);
  assert.deepEqual(trafficKeys({ roadClass: 'residential', ref: '' }), ['*p']);
  assert.deepEqual(trafficKeys({ roadClass: 'expressway', name: '高速道路の連絡路', ramp: true }), []);
  for (const [a, b] of [['高速３号渋谷線', '首都高速3号渋谷線'], ['高速神奈川１号横羽線', '首都高速神奈川1号横羽線'], ['一般国道４０９号（アクアライン）', '東京湾アクアライン'], ['一般国道４６８号（圏央道）', '首都圏中央連絡自動車道'], ['中央自動車道富士吉田線', '中央自動車道']]) assert.equal(expresswayKey(a), expresswayKey(b), b);
  assert.notEqual(expresswayKey('新東名高速道路'), expresswayKey('東名高速道路'));
  assert.equal(periodAt(new Date(2026, 11, 28, 8)), 'peak');
  assert.equal(periodAt(new Date(2026, 11, 28, 12)), 'day');
  assert.equal(periodAt(new Date(2026, 11, 28, 22)), 'free');
  assert.equal(periodAt(new Date(2026, 11, 27, 12)), 'free');
});

const fetchFn = async (u) => { try { return new Response(fs.readFileSync(new URL(u))); } catch { return new Response('', { status: 404 }); } };
async function trip(a, b, traffic) {
  const P = [a, b].map(([lon, lat]) => ({ lon, lat })), net = await loadRegionChunks(P, { fetchFn, base: new URL('../', import.meta.url).href });
  net.graph = new RoadGraph(net.area);
  return { net, P, go: (t) => planTrip(net, P[0], P[1], DEFAULT_VEHICLE, {}, { traffic: t }), first: planTrip(net, P[0], P[1], DEFAULT_VEHICLE, {}, { traffic }) };
}
const best = (t) => t.res.candidates.find((c) => c.id === 'fast');

test('実データ: 車で入れない路地の奥を選ばず、経路が見つかる（向島→立石）', async () => {
  const t = await trip([139.8165, 35.7215], [139.8480, 35.7385], 'free');
  assert.equal(t.first.res.ok, true);
});

test('実データ: 近くの幹線（箱根新道）を使う。混雑は空いている＜昼間＜朝夕で、戻すと元に戻る', async () => {
  const t = await trip([139.1055, 35.2330], [139.0260, 35.1920], 'free');
  assert.equal(t.first.res.ok, true);
  assert.ok(best(t.first).arcs.some((a) => /箱根新道/.test(a.link.name)));
  const u = await trip([139.9855, 35.7018], [140.0205, 35.6910], 'free'), [f, d, p, f2] = ['free', 'day', 'peak', 'free'].map((k) => best(u.go(k)).timeS);
  assert.ok(f < d && d < p, `${f} ${d} ${p}`);
  assert.equal(f2, f);
  assert.ok(best(u.go('peak')).caveats.some((c) => c.includes('ふだんの混雑の見込み')));
  assert.equal(applyTraffic(u.net.area, u.net.origin, null, 'peak'), 0);
});
