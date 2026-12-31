// エリアの判断基準と、動画で見つけた道のつながり（DEC-037）
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { judgeLeg, judgeVideo, verdict } from '../tools/area-verdict.mjs';
import { loadRegionChunks } from '../app/loader.js';
import { planTrip } from '../app/trip.js';
import { RoadGraph, DEFAULT_VEHICLE, DEFAULT_OPTIONS } from '../engine/index.js';

const C = { video: { waitPerSignalS: 7, minLegS: 240, minKmh: 10, maxOverLimitKmh: 12, slowKmh: 18, slowSigPerKm: 2 }, time: { freeMax: 1.3, peakMin: 0.9, passShare: 0.85 }, route: { detour: 1.3, detourKm: 1.5, maxBadPairs: 1 }, gap: { detour: 1.25 }, evidence: { minLegs: 5, minAuthors: 2 }, noRoad: {} };
const leg = (o = {}) => ({ sec: 600, m: 6000, sig: 10, limit: 50, free: 670, day: 760, peak: 900, areas: ['甲'], from: 'x', to: 'y', at: [[0, 0], [1, 1]], ...o });

test('動画の区間: 切られた信号待ち（1 つ 7 秒）を足して、空いているとき〜朝夕の間に入れば合格', () => {
  const j = judgeLeg(leg(), C);
  assert.equal(j.real, 670);
  assert.equal(j.free, 1);
  assert.equal(j.ok, true);
  assert.equal(judgeLeg(leg({ free: 900, peak: 1200 }), C).ok, false); // 長すぎ
  assert.equal(judgeLeg(leg({ free: 300, peak: 400 }), C).ok, false); // 短すぎ
});

test('動画の区間: 信号待ちが残っている動画には 7 秒を足さず、分からない動画は時間に使わない（DEC-053）', () => {
  assert.equal(judgeLeg(leg({ wait: 'kept' }), C).real, 600);
  assert.equal(judgeLeg(leg({ wait: 'unknown' }), C), null);
});

test('動画の区間: 短い区間・点の付け違いで速さがおかしい区間は使わない', () => {
  assert.equal(judgeLeg(leg({ sec: 200 }), C), null);
  assert.equal(judgeLeg(leg({ m: 12000 }), C), null); // 時速 72 km
  assert.equal(judgeLeg(leg({ m: 2500, sig: 1 }), C), null); // 信号の少ない道で時速 15 km
  assert.notEqual(judgeLeg(leg({ m: 2500, sig: 15 }), C), null); // 信号の多い町なかなら使う
  assert.equal(judgeLeg(leg({ fail: '道なりの経路なし' }), C), null);
});

test('となり合う区間が「長すぎ・短すぎ」で、合わせると合うものは、点の付け違いとみて合格', () => {
  const J = judgeVideo([leg({ free: 950, peak: 1200 }), leg({ free: 390, peak: 560 })], C);
  assert.deepEqual(J.map((j) => j.ok), [true, true]);
  assert.deepEqual(judgeVideo([leg({ free: 950, peak: 1200 }), leg({ free: 950, peak: 1200 })], C).map((j) => j.ok), [false, false]);
});

test('エリアの判定: 4 つそろって大丈夫、証拠だけ足りない、どれかが不合格', () => {
  const pairs = Array.from({ length: 8 }, (_, i) => ({ area: '甲', name: `${i}`, km: 10, fast: 10, ok: true })), v = (n, author) => ({ author, road: 'n1', legs: Array.from({ length: n }, () => leg()) });
  const of = (videos, p = pairs) => verdict(videos, p, ['甲'], C)[0].verdict;
  assert.equal(of([v(3, 'A'), v(3, 'B')]), '大丈夫');
  assert.equal(of([v(6, 'A')]), '動画が足りない');
  assert.equal(of([v(3, 'A'), v(3, 'B')], pairs.map((x, i) => (i ? x : { ...x, ok: false }))), '要確認');
  assert.equal(of([v(3, 'A'), v(3, 'B')], pairs.map((x, i) => (i > 1 ? x : { ...x, fast: 14 }))), '要確認');
});

// 修正前は片方向に走れず、大回りになっていた所。[名前, 出発地, 目的地, 参照 km（OSRM）]
const FIXED = [
  ['丸子橋（中原街道）', [139.6600, 35.5790], [139.6790, 35.5905]],
  ['国道246号 新相模大橋 大和→厚木', [139.4640, 35.4900], [139.3736, 35.4649]],
  ['国道134号 湘南大橋 茅ヶ崎→平塚', [139.3860, 35.3190], [139.3560, 35.3140]],
  ['国道50号 太田→桐生', [139.3890, 36.3370], [139.3390, 36.3850]],
];
const root = new URL('../', import.meta.url).href, fetchFn = async (u) => { try { return new Response(fs.readFileSync(new URL(u))); } catch { return new Response('', { status: 404 }); } };
for (const [name, a, b] of FIXED) test(`${name}: 行きも帰りも大回りしない`, async () => {
  const pts = [a, b].map(([lon, lat]) => ({ lon, lat })), net = await loadRegionChunks(pts, { fetchFn, base: root });
  net.graph = new RoadGraph(net.area);
  const line = Math.hypot((a[0] - b[0]) * 90.6, (a[1] - b[1]) * 111.3);
  for (const [p, q] of [pts, [...pts].reverse()]) {
    const { res } = planTrip(net, p, q, DEFAULT_VEHICLE, { ...DEFAULT_OPTIONS, tollPolicy: 'never', useExpressway: false }, { traffic: 'free' }), km = res.candidates.find((c) => c.id === 'fast').distanceM / 1000;
    assert.ok(km < line * 1.4 + 0.6, `${name} ${km.toFixed(1)} km（直線 ${line.toFixed(1)} km）`);
  }
});
