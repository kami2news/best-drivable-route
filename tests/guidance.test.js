// 案内の目印（v0.9 §18）: 交差点名 → 「◯つ目の信号」 → 「◯◯のある交差点」
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RoadGraph, planRoutes, buildGuidance, DEFAULT_VEHICLE } from '../engine/index.js';
import { TSURUGAMINE_AREA } from '../data/tsurugamine-area.js';
import { link } from './helpers.js';

// A →(東)→ B →(東)→ C →(東)→ D で北へ左折 → E
function line({ signals = {}, pois = [], names = {} } = {}) {
  const at = (id, x, y) => ({ id, x, y, name: names[id] ?? null, signal: !!signals[id], visibility: 'good' });
  return new RoadGraph({
    nodes: [at('A', 0, 0), at('B', 300, 0), at('C', 600, 0), at('D', 900, 0), at('E', 900, 300)],
    links: [link('A-B', 'A', 'B', { lengthM: 300, name: '本通り' }), link('B-C', 'B', 'C', { lengthM: 300, name: '本通り' }),
      link('C-D', 'C', 'D', { lengthM: 300, name: '本通り' }), link('D-E', 'D', 'E', { lengthM: 300, name: '北通り' })],
    pois,
  });
}
const turnStep = (g) => buildGuidance(g, planRoutes(g, ['A', 'E'], DEFAULT_VEHICLE).candidates[0]).find((s) => s.kind === 'turn');

test('信号を数えて「3 つ目の信号を左折」と案内する', () => {
  const s = turnStep(line({ signals: { B: true, C: true, D: true } }));
  assert.match(s.text, /^3 つ目の信号を左折/);
  assert.equal(s.signalOrdinal, 3);
});

test('信号がなければ、近くの地物を目印にする（優先度の高い種類から）', () => {
  const pois = [
    { id: 'p1', kind: '飲食店', name: '食堂', x: 905, y: 10 },
    { id: 'p2', kind: 'コンビニ', name: 'セブン-イレブン', x: 920, y: -15 },
    { id: 'p3', kind: '駅', name: '遠くの駅', x: 1200, y: 0 },
  ];
  const s = turnStep(line({ pois }));
  assert.match(s.text, /^セブン-イレブンのある交差点を左折/);
  assert.equal(s.landmark.kind, 'コンビニ');
});

test('交差点名があれば交差点名を使い、地物は目印として添える', () => {
  const s = turnStep(line({ names: { D: '北町交差点' }, pois: [{ id: 'p', kind: 'コンビニ', name: 'ローソン', x: 910, y: 5 }] }));
  assert.equal(s.text.startsWith('北町交差点を左折（目印：ローソン）'), true, s.text);
});

test('実データ（鶴ヶ峰）: 地物を交差点に結び付け、案内に目印が出る', () => {
  const g = new RoadGraph(TSURUGAMINE_AREA);
  assert.ok(g.pois.length > 80);
  const station = g.pois.find((p) => p.kind === '駅');
  const conv = g.pois.find((p) => p.kind === 'コンビニ' && p.nodeId && p.nodeId !== station.nodeId);
  const r = planRoutes(g, [conv.nodeId, station.nodeId], DEFAULT_VEHICLE);
  assert.equal(r.ok, true);
  const steps = buildGuidance(g, r.candidates[0]);
  assert.ok(steps.some((s) => s.landmark), steps.map((s) => s.text).join(' / '));
});

test('実データ（鶴ヶ峰）: OpenStreetMap の信号と交差点名がノードに付き、案内で使われる', () => {
  const g = new RoadGraph(TSURUGAMINE_AREA);
  const sig = [...g.nodes.values()].filter((n) => n.signal);
  assert.ok(sig.length >= 10, `${sig.length}`);
  assert.ok(sig.some((n) => n.name === '鶴ケ峰'));
  // 交差点名のある信号を通るよう、両側の施設どうしを結ぶ
  const named = sig.filter((n) => n.name);
  let used = false;
  for (const a of named) for (const b of named) {
    if (used || a.id === b.id) continue;
    const r = planRoutes(g, [a.id, b.id], DEFAULT_VEHICLE);
    if (!r.ok) continue;
    const steps = buildGuidance(g, r.candidates[0]);
    if (steps.some((s) => s.kind === 'turn' && (/信号を/.test(s.text) || named.some((n) => s.text.startsWith(`${n.name}を`))))) used = true;
  }
  assert.ok(used, '信号か交差点名を使った案内がない');
});
