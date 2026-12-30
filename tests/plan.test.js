// 寄り道の計画（DEC-036）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planRoutes, RoadGraph, DEFAULT_VEHICLE } from '../engine/index.js';
import { tradeoff, legsOf, timetable, sunTimes, darkDrive, permutations, stopGroups, bestOrder, parsePlace, encodePlan, decodePlan } from '../app/plan.js';
import { planTrip } from '../app/trip.js';

// 東西に 1 本の広い道。A(0) — B(1 km) — C(2 km) — D(3 km)、B から北へ行き止まりの E
const node = (id, x, y = 0) => ({ id, x, y, lon: 139.5 + x / 90600, lat: 35.5 + y / 111320 });
const link = (id, from, to, lengthM) => ({ id, from, to, name: id, lengthM, roadClass: 'major', speedKmh: 36, widths: [{ valueM: 9, source: 'test' }], oneway: false, confidence: 'high' });
const area = () => ({ nodes: [node('A', 0), node('B', 1000), node('C', 2000), node('D', 3000), node('E', 1000, 1000)], links: [link('AB', 'A', 'B', 1000), link('BC', 'B', 'C', 1000), link('CD', 'C', 'D', 1000), link('BE', 'B', 'E', 1000)], pois: [] });
const net = () => { const a = area(); return { area: a, graph: new RoadGraph(a), origin: [139.5, 35.5], traffic: null }; };
const at = (n, extra = {}) => ({ lon: n.lon, lat: n.lat, label: n.id, ...extra });
const P = Object.fromEntries(area().nodes.map((n) => [n.id, at(n)]));

test('止まって用事をする所からは、来た道を戻れる。通るだけの所では U ターンしない', () => {
  const g = new RoadGraph(area());
  assert.equal(planRoutes(g, ['A', 'E', 'D'], DEFAULT_VEHICLE).ok, false); // 行き止まりを「通るだけ」にはできない
  const r = planRoutes(g, ['A', 'E', 'D'], DEFAULT_VEHICLE, { stay: ['E'] });
  assert.equal(r.ok, true);
  const c = r.candidates[0];
  assert.deepEqual(c.legStarts, [0, 2]);
  assert.equal(c.distanceM, 5000);
  assert.equal(c.maneuvers.some((m) => m.nodeId === 'E'), false); // 止まる所の前後は曲がる動作に数えない
});

test('区間ごとの時間を足すと、経路全体の時間になる', () => {
  const n = net(), t = planTrip(n, P.A, P.D, DEFAULT_VEHICLE, {}, { vias: [{ ...P.E, stayMin: 30 }, { ...P.C, stayMin: 0 }] });
  const c = t.res.candidates[0], legs = legsOf(n.graph, c, t.nodes);
  assert.equal(legs.length, 3);
  assert.ok(Math.abs(legs.reduce((s, l) => s + l.timeS, 0) - c.timeS) < 1e-6);
  assert.equal(legs.reduce((s, l) => s + l.distanceM, 0), c.distanceM);
});

test('同じ交差点に付いた寄る所は 0 分の区間になり、着く所は 1 つにまとまる', () => {
  const n = net(), t = planTrip(n, P.A, P.D, DEFAULT_VEHICLE, {}, { vias: [{ ...P.B, stayMin: 10 }, { ...P.B, stayMin: 5 }] });
  const legs = legsOf(n.graph, t.res.candidates[0], t.nodes);
  assert.deepEqual(legs.map((l) => l.distanceM), [1000, 0, 2000]);
  assert.deepEqual(stopGroups(t.nodes), [[0, 1], []]);
});

test('行程の時刻: 出る時刻からも、着く時刻からも決められる', () => {
  const legs = [{ timeS: 600 }, { timeS: 1200 }], at = new Date(2027, 0, 5, 13, 0);
  const d = timetable(legs, [30], { kind: 'depart', at });
  assert.equal(d.rows[1].arrive.getTime() - at, 600000);
  assert.equal(d.rows[1].leave - d.rows[1].arrive, 30 * 60000);
  assert.equal(d.end - at, 60 * 60000);
  const a = timetable(legs, [30], { kind: 'arrive', at }, new Date(2027, 0, 5, 12, 30));
  assert.equal(at - a.start, 60 * 60000);
  assert.equal(a.end.getTime(), at.getTime());
  assert.equal(a.late, true); // 12:00 に出る必要があるが、もう 12:30
});

test('日の入り: 東京の年初（16:38 ごろ）と夏至（19:00 ごろ）に 3 分以内で合う', () => {
  const jst = (d) => { const t = new Date(d.getTime() + 9 * 3600000); return t.getUTCHours() * 60 + t.getUTCMinutes(); };
  assert.ok(Math.abs(jst(sunTimes(new Date('2027-01-01T03:00:00Z'), 35.6581, 139.7414).set) - (16 * 60 + 38)) <= 3);
  assert.ok(Math.abs(jst(sunTimes(new Date('2027-06-21T03:00:00Z'), 35.6581, 139.7414).set) - 19 * 60) <= 3);
});

test('日の入り後に走る分と、何分早く出ればよいか', () => {
  const { set } = sunTimes(new Date(2027, 0, 5, 12), 35.5, 139.5);
  const tt = timetable([{ timeS: 3600 }], [], { kind: 'depart', at: new Date(set.getTime() - 40 * 60000) });
  const d = darkDrive(tt, 35.5, 139.5);
  assert.ok(Math.abs(d.darkMin - 20) <= 1);
  assert.ok(d.earlierMin === null || (d.earlierMin >= 20 && d.earlierMin <= 25));
});

test('回る順番: 全部の順を比べ、行ったり来たりを減らす', async () => {
  assert.equal(permutations([1, 2, 3, 4]).length, 24);
  const n = net(), t = planTrip(n, P.A, P.D, DEFAULT_VEHICLE, {}, { vias: [{ ...P.C, stayMin: 10 }, { ...P.E, stayMin: 10 }] });
  const r = await bestOrder(n, t);
  assert.deepEqual(r.best.order, [2, 1]); // C → E → D より E → C → D
  assert.ok(Math.abs(r.current.timeS - t.res.candidates[0].timeS) < 1e-6); // 比べに使う時間は、経路の時間と同じ
  const again = await bestOrder(n, planTrip(n, P.A, P.D, DEFAULT_VEHICLE, {}, { vias: [{ ...P.E, stayMin: 10 }, { ...P.C, stayMin: 10 }] }));
  assert.equal(again.best, again.current);
});

test('損得: 払う時間・料金と、避けられる狭い道・右折を 1 文にする', () => {
  const c = (o) => ({ timeS: 0, tollYen: 0, narrowM: 0, rightTurns: 0, unsignalRight: 0, ...o });
  assert.equal(tradeoff(c({ timeS: 660, narrowM: 300, rightTurns: 2 }), c({ timeS: 600, narrowM: 2000, rightTurns: 4 })).text.replace(/\u00a0/g, ' '), '＋1 分で、狭い道 −1.7 km・右折 −2 回');
  assert.equal(tradeoff(c({ narrowM: 100 }), c({ narrowM: 130 })).same, true); // 50 m 未満の差は言わない
  assert.equal(tradeoff(c({ timeS: 300, tollYen: 0 }), c({ tollYen: 600 })).text.replace(/\u00a0/g, ' '), '＋5 分・−600 円');
});

test('ほかの地図のリンク・座標を読む。場所の座標を、地図の中心より優先する', () => {
  const g = parsePlace('https://www.google.com/maps/place/%E6%B5%B7%E8%80%81%E5%90%8D%E9%A7%85/@35.45,139.39,17z/data=!8m2!3d35.4526!4d139.3908');
  assert.deepEqual([g.lat, g.lon, g.label], [35.4526, 139.3908, '海老名駅']);
  assert.deepEqual([parsePlace('35.4526, 139.3908').lat, parsePlace('https://maps.apple.com/?ll=35.1,139.2&q=Cafe').lon], [35.4526, 139.2]);
  assert.deepEqual(parsePlace('海老名駅 https://maps.app.goo.gl/abc'), { short: true, query: '海老名駅' });
  assert.equal(parsePlace('https://example.com/@35.4,139.3'), null);
  assert.equal(parsePlace('海老名駅'), null);
  assert.equal(parsePlace('10.5, 20.5'), null); // 日本の外
});

test('計画のリンク: 書いて読むと元に戻り、現在地は入れない。壊れたものは読まない', () => {
  const plan = { from: { ...P.A, label: '現在地' }, vias: [{ ...P.B, label: '喫茶〈森〉', stayMin: 45 }], to: P.D, when: { kind: 'arrive', at: new Date(2027, 0, 5, 18) } };
  const r = decodePlan(encodePlan(plan));
  assert.equal(r.from, null);
  assert.deepEqual([r.vias[0].label, r.vias[0].stayMin, r.when.kind, r.when.at.getTime()], ['喫茶〈森〉', 45, 'arrive', plan.when.at.getTime()]);
  assert.equal(decodePlan('xxxx'), null);
  assert.equal(decodePlan(btoa(JSON.stringify({ v: [['a', 1, 'x']], t: [139, 35, 'x'] }))), null);
});
