// 高速道路の差し替え・料金の目安・読み込む範囲（DEC-032）
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { decodeExpressway, applyExpressway, splitLink } from '../prep/expressway.js';
import { loadRegionChunks, nearestNode, corridorKeys, toLonLat, regionIndex, chunkKeysFor, fetchMapChunk } from '../app/loader.js';
import { buildDriveSteps } from '../app/guidance.js';
import { RoadGraph, planRoutes, classifyTurn, isHairpin, DEFAULT_VEHICLE } from '../engine/index.js';
import { routeTollYen } from '../engine/scoring.js';

const root = new URL('../', import.meta.url).href;
const fetchFn = async (u) => { try { return new Response(fs.readFileSync(new URL(u))); } catch { return new Response('', { status: 404 }); } };
const json = JSON.parse(zlib.gunzipSync(fs.readFileSync(new URL('../data/regions/shutoken-expressway.json.gz', import.meta.url))));
const plan = async (from, to, options) => {
  const pts = [from, to].map(([lon, lat]) => ({ lon, lat }));
  const net = await loadRegionChunks(pts, { fetchFn, base: root });
  const [a, b] = pts.map((p) => nearestNode(net.area, net.origin, p).node);
  return { net, a, b, res: planRoutes(new RoadGraph(net.area), [a.id, b.id], DEFAULT_VEHICLE, options) };
};
const TSURUGAMINE = [139.5455, 35.4745], HANEDA = [139.7857, 35.5494];

test('差し替えデータ: 向き・長さ・料金の体系がそろっている', () => {
  const { nodes, links } = decodeExpressway(json);
  assert.ok(links.length > 10000);
  assert.equal(new Set(links.map((l) => l.id)).size, links.length);
  for (const l of links) {
    assert.ok(nodes.has(l.from) && nodes.has(l.to) && (l.oneway || l.newRoad) && l.lengthM > 0 && l.lengthM < 20000, l.id);
    assert.equal(l.roadClass === 'expressway', !!l.tollSys); // 無料の自動車専用道路は motorway
    if (l.newRoad) assert.ok(/^(national|prefectural|municipal)$/.test(l.roadClass) && !l.ramp, l.id);
  }
  // 2015 年より後にできた路線がある
  for (const n of ['首都高速神奈川7号横浜北西線', '首都高速神奈川7号横浜北線', '東京外環自動車道', '保土ヶ谷バイパス']) assert.ok(links.some((l) => l.name === n), n);
  // 2015 年より後にできた一般道（DEC-034）
  for (const n of ['環二通り', '上信自動車道', '上曽トンネル', '皆野秩父バイパス']) assert.ok(links.some((l) => l.newRoad && l.name === n), n);
  // 地方の有料道路は路線ごとの額
  for (const [n, s] of [['日光宇都宮道路', 'nikko'], ['皆野寄居バイパス', 'minanoYorii'], ['関越トンネル', 'kanetsuTunnel']]) assert.ok(links.filter((l) => l.name === n && l.tollSys).every((l) => l.tollSys === s), n);
  const some = decodeExpressway(json, [139.5, 35.45, 139.6, 35.55]).links.length;
  assert.ok(some > 100 && some < links.length / 10);
});

test('区間を途中で分ける: 長さの合計と形が変わらない', () => {
  const l = { id: 'L', from: 'a', to: 'b', lengthM: 100, shape: [[40, 0], [60, 0]] };
  const p = splitLink(l, { x: 0, y: 0 }, { x: 100, y: 0 }, [{ t: 0.5, node: { id: 'm' } }]);
  assert.deepEqual(p.map((x) => [x.id, x.from, x.to, x.lengthM, x.shape]), [['L~1', 'a', 'm', 50, [[40, 0]]], ['L~2', 'm', 'b', 50, [[60, 0]]]]);
});

test('差し替え: 元の高速道路は消え、一般道は残り、2 度重ねても同じ', () => {
  const nodes = new Map([['p', { id: 'p', x: 0, y: 0 }], ['q', { id: 'q', x: 50, y: 0 }]]);
  const links = new Map([['e', { id: 'e', from: 'p', to: 'q', roadClass: 'expressway' }], ['m', { id: 'm', from: 'p', to: 'q', roadClass: 'municipal', tollRoad: true }]]);
  const box = [139.5, 35.45, 139.6, 35.55];
  applyExpressway(nodes, links, json, box);
  assert.ok(!links.has('e') && links.has('m'));
  assert.equal(links.get('m').tollSys, 'local');
  const n = links.size;
  applyExpressway(nodes, links, json, box);
  assert.equal(links.size, n);
});

test('曲がり方は区間の形から測る（両端を結んだ向きではない）', () => {
  // 北へ入り、北へ出てから大きく東へ回り込むランプ: 分かれ目では直進
  const g = new RoadGraph({ nodes: [{ id: 'a', x: 0, y: -100 }, { id: 'c', x: 0, y: 0 }, { id: 'b', x: 300, y: 20 }],
    links: [{ id: 'in', from: 'a', to: 'c', lengthM: 100, speedKmh: 40 }, { id: 'ramp', from: 'c', to: 'b', lengthM: 420, speedKmh: 40, shape: [[0, 80], [150, 120], [300, 80]] }] });
  assert.equal(classifyTurn(g, g.out.get('a')[0], g.out.get('c').find((x) => x.to === 'b')).maneuver, 'straight');
  // 逆向きに走るときも、着く直前の向きを使う
  assert.equal(classifyTurn(g, g.out.get('b')[0], g.out.get('c').find((x) => x.to === 'a')).maneuver, 'straight');
});

test('料金の目安: 公表の額と合う', () => {
  const hw = (km, tollSys) => ({ lengthM: km * 1000, tollSys });
  const etc = { hasEtc: true }, cash = { hasEtc: false };
  assert.equal(routeTollYen([hw(20, 'shutoko')], etc), 880); // 首都高 20 km（2026 年 10 月から）
  assert.equal(routeTollYen([hw(8, 'shutoko'), hw(12, 'shutoko')], etc), 880); // 分けても固定額は 1 回
  assert.equal(routeTollYen([hw(1, 'shutoko')], etc), 300); // 下限
  assert.equal(routeTollYen([hw(80, 'shutoko')], etc), 2130); // 上限
  assert.equal(routeTollYen([hw(20, 'shutoko')], cash), 2130); // 現金は上限額
  assert.equal(routeTollYen([hw(15.1, 'aqualine')], etc), 800);
  assert.equal(routeTollYen([hw(15.1, 'aqualine')], cash), 3140);
  assert.equal(routeTollYen([hw(10, 'nexcoUrban'), hw(10, 'nexco')], etc), 760); // (150 + 295.2 + 246) × 1.1
  assert.equal(routeTollYen([{ lengthM: 900, toll: { cashYen: 400, etcYen: 330 } }], etc), 330);
});

test('地図の区画: 道路を押したときも、差し替えた高速道路が出る', async () => {
  const { dir, index } = await regionIndex({ base: root, fetchFn });
  const keys = chunkKeysFor(index, [139.545, 35.525, 139.56, 35.535]); // 横浜北西線の横浜青葉の近く
  const cs = await Promise.all(keys.map((k) => fetchMapChunk(root, dir, k, index.z, fetchFn)));
  const links = cs.flatMap((c) => c.links);
  assert.ok(links.some((l) => l.name === '首都高速神奈川7号横浜北西線'));
  assert.ok(links.every((l) => l.roadClass !== 'expressway' || l.expressway)); // 元の高速道路は残っていない
});

test('遠くへの経路: 湾を回り込む区画も読む（千葉→横浜の船橋・市川）', () => {
  const index = JSON.parse(fs.readFileSync(new URL('../data/regions/shutoken/index.json', import.meta.url)));
  const keys = corridorKeys(index, [{ lon: 140.1133, lat: 35.6130 }, { lon: 139.6224, lat: 35.4660 }]);
  const at = (lon, lat) => { const n = 2 ** index.mainZ, r = (lat * Math.PI) / 180; return `${Math.floor(((lon + 180) / 360) * n)}-${Math.floor(((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2) * n)}`; };
  for (const p of [[139.98, 35.69], [139.93, 35.69], [139.80, 35.64]]) assert.ok(keys.includes(at(...p)), String(p));
  assert.ok(keys.length < index.main.length / 2);
});

test('鶴ヶ峰→羽田空港: 保土ヶ谷バイパスと湾岸線を通り、料金と分岐の案内が出る', async () => {
  const { net, a, b, res } = await plan(TSURUGAMINE, HANEDA, {});
  assert.ok(!a.hw && !b.hw); // 出発地・目的地は高速道路の上にしない
  const c = res.candidates.find((x) => x.id === 'recommended');
  const names = new Set(c.arcs.map((x) => x.link.name));
  assert.ok(names.has('保土ヶ谷バイパス') && names.has('首都高速湾岸線'));
  assert.ok(c.distanceM > 28000 && c.distanceM < 42000);
  assert.ok(c.tollYen >= 800 && c.tollYen <= 2130);
  assert.ok(c.caveats.some((t) => t.includes('料金は普通車の目安')));
  assert.equal(res.candidates.find((x) => x.id === 'noToll').tollYen, 0);
  // 案内: 本線を走り続ける間は黙り、分かれ目では左右と行き先を言う
  const g = new RoadGraph(net.area);
  const coordsOf = (l, dir) => { const p = [g.node(l.from), ...(l.shape || []).map((s) => { const [lon, lat] = toLonLat(net.origin, s); return { lon, lat }; }), g.node(l.to)].map((n) => [n.lon, n.lat]); return dir === 'f' ? p : p.reverse(); };
  const steps = buildDriveSteps(g, c, coordsOf), hw = steps.filter((s) => s.highway);
  assert.ok(hw.length >= 2 && hw.length <= 8);
  assert.ok(hw.every((s) => /^slight-(left|right)$/.test(s.maneuver)));
  assert.ok(steps.every((s) => s.toRoad !== '高速道路の連絡路'));
});

test('高速道路を使わない設定: 有料の高速は通らず、無料の自動車専用道路は通れる', async () => {
  const { res } = await plan(TSURUGAMINE, HANEDA, { useExpressway: false });
  assert.ok(res.ok);
  for (const c of res.candidates) assert.ok(c.arcs.every((x) => x.link.roadClass !== 'expressway'));
});

test('画面で読むファイルは、ブラウザにない node: の部品に頼らない', () => {
  const seen = new Set(), walk = (u) => {
    if (seen.has(u.href)) return;
    seen.add(u.href);
    for (const [, f] of fs.readFileSync(u, 'utf8').matchAll(/^(?:import|export)[^'"\n]*from ['"]([^'"]+)['"]/gm)) {
      assert.ok(!f.startsWith('node:'), `${u.pathname} が ${f} を読んでいる`);
      if (f.startsWith('.')) walk(new URL(f, u));
    }
  };
  for (const f of ['live.js', 'loader-worker.js']) walk(new URL(`../app/${f}`, import.meta.url));
  assert.ok(seen.size > 15);
});

test('料金: 額の決まった有料道路は、印の途切れがあっても 1 回だけ取る（DEC-034）', () => {
  const l = (tollSys, m = 1000) => ({ lengthM: m, ...(tollSys ? { tollSys } : {}) });
  assert.equal(routeTollYen([l('minanoYorii'), l(null, 40), l('minanoYorii')], { hasEtc: true }), 430);
  assert.equal(routeTollYen([l('nikko', 30700)], { hasEtc: true }), 670);
});

test('走れない折り返しは使わない: 本線から逆向きの連絡路・出入口で来た方向へ（DEC-049）', () => {
  const N = (id, x, y) => ({ id, name: null, x, y, signal: null }), L = (id, from, to, roadClass, o = {}) => ({ id, from, to, roadClass, name: id, lengthM: 100, speedKmh: 40, ...o });
  const nodes = [N('w', -100, 0), N('m', 0, 0), N('e', 100, 0), N('r', 95, 20)];
  const mk = (cls, extra = {}) => new RoadGraph({ nodes: nodes.map((n) => (n.id === 'm' ? { ...n, ...extra } : n)), links: [
    L('in', 'e', 'm', cls, { oneway: true }), L('out', 'm', 'w', cls, { oneway: true }), L('ramp', 'm', 'r', 'expressway', { oneway: true, ramp: true }), L('west', 'w', 'm', cls, { oneway: true }),
  ] });
  const arc = (g, id) => [...g.out.values()].flat().find((a) => a.link.id === id);
  const g = mk('expressway');
  assert.equal(isHairpin(g, arc(g, 'in'), arc(g, 'ramp')), true, '東から来て東へ戻る連絡路には入れない');
  assert.equal(isHairpin(g, arc(g, 'west'), arc(g, 'ramp')), false, '西から来れば入れる');
  assert.equal(isHairpin(g, arc(g, 'in'), arc(g, 'out')), false, '本線はそのまま');
  const c = mk('municipal');
  assert.equal(isHairpin(c, arc(c, 'in'), arc(c, 'ramp')), true, '一般道から折り返して入口へは入れない');
  // ほかに入れる道がなければ、線の向きの粗さとみてふさがない
  const only = new RoadGraph({ nodes, links: [L('in', 'e', 'm', 'municipal', { oneway: true }), L('ramp', 'm', 'r', 'expressway', { oneway: true })] });
  assert.equal(isHairpin(only, arc(only, 'in'), arc(only, 'ramp')), false);
  // 禁止ではなく重くするだけ: そこしか通れなければ経路は出る（成田・北総で経路なしになった不具合）
  assert.ok(planRoutes(g, ['e', 'r'], DEFAULT_VEHICLE).ok);
});
