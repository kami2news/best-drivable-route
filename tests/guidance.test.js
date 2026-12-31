// 走行中の案内（app/guidance.js）
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadRegionChunks, nearestNode, toLonLat } from '../app/loader.js';
import { RoadGraph, planRoutes, DEFAULT_VEHICLE } from '../engine/index.js';
import { buildDriveModel, snapToRoute, driveState, shortText, subText, voiceFor, hazardVoice, nextVoice, hazardText, uturnAt } from '../app/guidance.js';
import { loadStops, classifyStops, judgeStop, indexPoints } from '../app/stops.js';

const fetchFn = async (u) => { try { return new Response(fs.readFileSync(new URL(u))); } catch { return new Response('', { status: 404 }); } };
async function setup() {
  const pts = [{ lon: 139.5455, lat: 35.4745 }, { lon: 139.5323, lat: 35.4633 }];
  const r = await loadRegionChunks(pts, { fetchFn, base: new URL('../', import.meta.url).href });
  const g = new RoadGraph(r.area);
  const a = nearestNode(r.area, r.origin, pts[0]).node, b = nearestNode(r.area, r.origin, pts[1]).node;
  const route = planRoutes(g, [a.id, b.id], DEFAULT_VEHICLE).candidates[0];
  const coordsOf = (link, dir) => { const A = g.node(link.from), B = g.node(link.to); const p = [[A.lon, A.lat], ...(link.shape || []).map((xy) => toLonLat(r.origin, xy)), [B.lon, B.lat]]; return dir === 'f' ? p : p.reverse(); };
  return { model: buildDriveModel(g, route, null, coordsOf, DEFAULT_VEHICLE), route };
}

test('走った距離の形: 経路の長さと合い、案内地点が順に並ぶ', async () => {
  const { model, route } = await setup();
  assert.ok(Math.abs(model.totalM - route.distanceM) / route.distanceM < 0.03);
  for (let i = 1; i < model.steps.length; i++) assert.ok(model.steps[i].at >= model.steps[i - 1].at);
  assert.equal(model.steps.at(-1).kind, 'arrive');
});

test('現在地の当てはめ: 経路上の点は離れ 0、走った距離が合う', async () => {
  const { model } = await setup();
  const k = Math.floor(model.line.length / 2);
  const s = snapToRoute(model, model.line[k]);
  assert.ok(s.offM < 1 && Math.abs(s.along - model.cumLine[k]) < 1);
  const off = snapToRoute(model, [model.line[k][0] + 0.001, model.line[k][1]]); // 約 90 m 東
  assert.ok(off.offM > 40);
});

test('状態: 次の案内・残り距離・読み上げは 1 回ずつ', async () => {
  const { model } = await setup();
  const target = model.steps.find((s) => s.kind === 'turn' && !s.merged && s.maneuver !== 'straight' && s.distanceM > 400) ?? model.steps.find((s) => s.kind === 'turn');
  const spoken = new Set(), said = [];
  const prevAt = model.steps[model.steps.indexOf(target) - 1].at;
  for (let a = prevAt + 1; a < target.at - 12; a += 10) { const v = voiceFor(driveState(model, a), spoken); if (v) said.push(v); }
  const st = driveState(model, target.at - 50);
  assert.equal(st.next, target);
  assert.ok(st.toNext > 40 && st.toNext < 60, String(st.toNext));
  assert.ok(said.length >= 1 && said.length <= 3 && new Set(said).size === said.length, said.join(' / '));
  assert.ok(shortText(target).length > 0 && !shortText(target).includes('、'));
  assert.equal(typeof subText(target), 'string');
  const end = driveState(model, model.totalM);
  assert.equal(end.next.kind, 'arrive');
  assert.ok(!model.steps.some((s) => s.kind === 'turn' && /方向$/.test(s.text) && s.distanceM < 1)); // 0 m 間隔の「方向」はない
  for (const h of model.hazards.slice(0, 3)) assert.ok(hazardText({ ...h, inM: 120 }).includes('120 m 先'));
});

const NEXT = { kind: 'turn', maneuver: 'left', where: '' };
const st = (ahead, toNext = 2000, o = {}) => ({ idx: 1, next: NEXT, after: null, toNext, ahead, ...o });

test('注意の声: 踏切はいつも、一時停止は見落としやすい所だけ。1 回ずつ', () => {
  const spoken = new Set();
  const a = st([{ kind: 'crossing', at0: 1000, inM: 80 }, { kind: 'stop', at0: 1300, inM: 380, voice: true }]);
  assert.equal(hazardVoice(a, spoken), 'この先、踏切です');
  assert.equal(hazardVoice(a, spoken), null);
  assert.equal(hazardVoice(st([{ kind: 'stop', at0: 1300, inM: 80, voice: true }]), spoken), 'この先、一時停止です');
  assert.equal(hazardVoice(st([{ kind: 'stop', at0: 1600, inM: 80, voice: false }]), spoken), null);
  assert.equal(hazardVoice(st([{ kind: 'crossing', at0: 2000, inM: 80 }]), spoken, { talking: true }), null); // 話している間は待ち、
  assert.equal(hazardVoice(st([{ kind: 'crossing', at0: 2000, inM: 60 }]), spoken), 'この先、踏切です'); // 空いたら言う
});

test('曲がる所の一時停止は、曲がる案内と 1 つにまとめる', () => {
  const spoken = new Set(), stop = { kind: 'stop', at0: 1000, voice: true };
  assert.equal(nextVoice(st([{ ...stop, inM: 120 }], 122), spoken), null); // 先に「一時停止」だけを言わない
  assert.equal(nextVoice(st([{ ...stop, inM: 88 }], 90), spoken), 'まもなく一時停止です。左です');
  assert.equal(nextVoice(st([{ ...stop, inM: 70 }], 72), spoken), null);
});

test('直前の案内は短く、言ったばかりなら言わない', () => {
  const far = new Set(), near = new Set();
  assert.equal(voiceFor(st([], 95), far), 'まもなく、左です');
  assert.equal(voiceFor(st([], 28), far), '左です');
  assert.equal(voiceFor(st([], 60), near), 'まもなく、左です');
  assert.equal(voiceFor(st([], 28), near), null);
  const slow = new Set();
  assert.equal(voiceFor(st([], 240), slow, 80), 'まもなく、左です'); // 速い道から遅い道に移っても、
  assert.equal(voiceFor(st([], 200), slow, 40), null); // 「およそ200メートル先」と言い直さない
  assert.equal(voiceFor(st([], 25), new Set()), '左です'); // 近くで言えなかったときは、直前で言う
});

test('時間帯規制は、いま通れない時間だけ声にする。上り坂と、続く同じ注意は言わない', () => {
  const rule = { kind: 'timed', at0: 500, at1: 600, inM: 60, dir: 'f', rules: [{ kind: 'closed', windows: [{ from: '0700', to: '0900' }] }] };
  assert.equal(hazardVoice(st([rule]), new Set(), { now: '12:00' }), null);
  assert.match(hazardVoice(st([rule]), new Set(), { now: '08:00' }), /今の時間は通れない/);
  const spoken = new Set(), hill = (at0, pct) => st([{ kind: 'steep', at0, at1: at0 + 60, inM: 60, pct }]);
  assert.equal(hazardVoice(hill(100, 14), spoken), null);
  assert.match(hazardVoice(hill(300, -14), spoken), /下り坂/);
  assert.equal(hazardVoice(hill(800, -14), spoken), null);
  assert.match(hazardVoice(hill(3000, -14), spoken), /下り坂/);
});

// 交差点 N に西から東へ入る。南北の道と交わる
function crossing({ me = 'residential', cross = 'prefectural', points = null, runM = 100 } = {}) {
  const lat = 35, mLon = 111320 * Math.cos((lat * Math.PI) / 180), at = (x, y) => ({ lon: 139 + x / mLon, lat: lat + y / 111320 });
  const nodes = [['W', -runM, 0], ['N', 0, 0], ['E', 100, 0], ['S', 0, -100], ['U', 0, 100]].map(([id, x, y]) => ({ id, x, y, ...at(x, y) }));
  const L = (id, from, to, roadClass) => ({ id, from, to, roadClass, lengthM: 100, speedKmh: 30, name: '' });
  const g = new RoadGraph({ nodes, links: [L('a', 'W', 'N', me), L('b', 'N', 'E', me), L('c', 'S', 'N', cross), L('d', 'N', 'U', cross)] });
  const coordsOf = (l, dir) => { const p = [l.from, l.to].map((n) => [g.node(n).lon, g.node(n).lat]); return dir === 'f' ? p : p.reverse(); };
  const model = { mLon, linksAlong: [{ link: g.links.get('a'), at0: 0, at1: runM }, { link: g.links.get('b'), at0: runM, at1: runM + 100 }], nodesAlong: [], steps: [], hazards: [{ kind: 'stop', at0: runM, at1: runM, nodeId: 'N' }] };
  return classifyStops(model, g, coordsOf, points?.map(([x, y]) => { const p = at(x, y); return [p.lon, p.lat]; })).hazards[0];
}

test('一時停止の見分け: 点の向きと道の大小から、自分側か横道かを決める', () => {
  const h = (o) => { const { mine, voice, hidden } = crossing(o); return [mine, voice, hidden]; };
  assert.deepEqual(h({}), [true, true, false]); // 狭い道から県道へ: 自分側とみなし、声で伝える
  assert.deepEqual(h({ me: 'prefectural', cross: 'residential' }), [null, false, false]); // 道の大小だけ（点なし）では消さない
  assert.deepEqual(h({ me: 'prefectural', cross: 'residential', points: [[0, 6]] }), [false, false, true]); // 県道を直進し、点が横道にある: 消す
  assert.deepEqual(h({ me: 'prefectural', cross: 'residential', points: [[0, 6], [-4, 3]] })[2], false); // 自分側かもしれない点が 1 つでもあれば残す
  assert.deepEqual(h({ me: 'residential', cross: 'residential' }), [null, false, false]); // 分からないときは画面に残す
  assert.deepEqual(h({ me: 'residential', cross: 'residential', points: [[-6, 0]] }), [true, false, false]); // 自分側だが、見落としにくい
  assert.deepEqual(h({ me: 'residential', cross: 'residential', points: [[-6, 0]], runM: 600 }), [true, true, false]); // 長く止まらずに来た後
  assert.deepEqual(h({ me: 'residential', cross: 'residential', points: [[0, 6], [0, -6]] }), [false, false, false]); // 同じ大きさの道では、横道のものらしくても画面に残す
  assert.deepEqual(h({ points: [[0, 6]] }), [true, true, false]); // 点が横道でも、こちらが細い道なら消さない
  assert.deepEqual(h({ me: 'prefectural', cross: 'residential', points: [[-6, 0]] }), [true, false, false]); // 点が自分側なら、広い道でも出す
});

test('一時停止の点のファイルを読み、経路の近くの区画だけを使う', async () => {
  const pts = await loadStops(new URL('../', import.meta.url).href, [[139.5455, 35.4745], [139.5323, 35.4633]], fetchFn);
  assert.ok(pts.length > 100);
  assert.ok(pts.every(([x, y]) => x >= 139.5 && x < 139.6 && y >= 35.4 && y < 35.5));
});

test('U ターン（DEC-050）: 上下線の間で折り返す所は「右折」と言わず、離れていく道や大回りは U ターンと言わない', () => {
  const path = (pts) => { const l = []; for (const [x, y] of pts) { const p = l.at(-1); l.push({ x, y, s: p ? p.s + Math.hypot(x - p.x, y - p.y) : 0 }); } return l; };
  const back = path([[0, 100], [0, 0], [-12, -10], [-24, 0], [-24, 100]]); // 南へ下り、先で合わさって北へ戻る
  assert.equal(uturnAt(back, back[2].s, -1), 'uturn-right');
  assert.equal(uturnAt(path([[0, 100], [0, 0], [-100, 0]]), 100, -1), null); // ふつうの右折
  assert.equal(uturnAt(path([[0, 100], [0, 0], [-60, 0], [-60, 100]]), 100, -1), null); // 街区を回る
  assert.equal(uturnAt(path([[0, 100], [0, 0], [-55, 90]]), 100, -1), null); // 鋭い分かれ道
});

test('U ターン（DEC-050）: 東京ビッグサイト前から八重洲へは、最初の折り返しを「U ターン」と案内する', async () => {
  const pts = [{ lat: 35.632009, lon: 139.795522 }, { lat: 35.677372, lon: 139.766097 }];
  const r = await loadRegionChunks(pts, { fetchFn, base: new URL('../', import.meta.url).href });
  const g = new RoadGraph(r.area);
  const [a, b] = pts.map((p) => nearestNode(r.area, r.origin, p).node);
  const coordsOf = (link, dir) => { const A = g.node(link.from), B = g.node(link.to); const p = [[A.lon, A.lat], ...(link.shape || []).map((xy) => toLonLat(r.origin, xy)), [B.lon, B.lat]]; return dir === 'f' ? p : p.reverse(); };
  const model = buildDriveModel(g, planRoutes(g, [a.id, b.id], DEFAULT_VEHICLE).candidates[0], null, coordsOf, DEFAULT_VEHICLE);
  const first = model.steps.find((s) => s.kind === 'turn');
  assert.equal(first.maneuver, 'uturn-right');
  assert.match(shortText(first), /U ターン/);
});

test('一時停止の見分け: 横の細い道が道路網に入っていない所は、点が道の横にあれば横道のもの。道の向きにあれば残す（DEC-056）', () => {
  const N = { lon: 140, lat: 35.7 }, mLon = 90400, link = (id, roadClass = 'national') => ({ id, roadClass, widths: [{ valueM: 7 }] });
  const at = (dx, dy) => indexPoints([[N.lon + dx / mLon, N.lat + dy / 111320]]), inn = link('i'), out = link('o'), legs = [[inn, Math.PI], [out, 0]];
  assert.equal(judgeStop(N, legs, inn, out, at(1, 14), { mLon }).hidden, true);
  assert.equal(judgeStop(N, legs, inn, out, at(-10, 2), { mLon }).hidden, false); // 自分が来た側
  assert.equal(judgeStop(N, legs, inn, out, at(100, 100), { mLon }).hidden, false); // 点が見つからない
  const m = [[link('i', 'municipal'), Math.PI], [link('o', 'municipal'), 0]];
  assert.equal(judgeStop(N, m, m[0][0], m[1][0], at(1, 14), { mLon }).hidden, false); // 市道では残す
});
