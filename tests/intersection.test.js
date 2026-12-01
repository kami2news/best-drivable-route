import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RoadGraph, intersectionLoad, classifyTurn, confidenceOf, resolveWidth, isOutdated, DEFAULT_VEHICLE, validateArea } from '../engine/index.js';
import { link, W } from './helpers.js';

// 東から来て B で北へ左折／南へ右折。extraLegs 本の道を B に足して多差路にする
function junction(node = {}, extraLegs = 0) {
  const nodes = [{ id: 'A', x: 0, y: 0 }, { id: 'B', x: 500, y: 0, signal: true, visibility: 'good', ...node },
    { id: 'N', x: 500, y: 500 }, { id: 'S2', x: 500, y: -500 }];
  const links = [link('A-B', 'A', 'B'), link('B-N', 'B', 'N'), link('B-S', 'B', 'S2')];
  for (let i = 0; i < extraLegs; i++) { nodes.push({ id: `X${i}`, x: 1000, y: i * 300 }); links.push(link(`B-X${i}`, 'B', `X${i}`)); }
  const g = new RoadGraph({ nodes, links });
  const a = g.out.get('A')[0];
  const at = (to) => { const b = g.out.get('B').find((x) => x.to === to); return intersectionLoad(g, a, b, classifyTurn(g, a, b), DEFAULT_VEHICLE); };
  return { g, left: () => at('N'), right: () => at('S2') };
}

test('複雑な交差点は右左折に +0.5 点（直進は対象外）', () => {
  assert.equal(junction({ complexity: 'complex' }).left().points - junction().left().points, 0.5);
  assert.ok(junction({ complexity: 'complex' }).left().items.some(([k]) => k === '複雑な交差点'));
});

test('5 差路以上は右左折に +0.5 点', () => {
  const j = junction({}, 2); // A・N・S2・X0・X1 の 5 差路
  assert.equal(j.g.legCount('B'), 5);
  assert.equal(j.left().points - junction({}, 1).left().points, 0.5);
});

test('右折レーンのある交差点の右折は 0.8 倍、データがなければ補正しない', () => {
  assert.equal(junction({ rightTurnLane: true }).right().points, 0.8 * 0.8);
  assert.equal(junction({ rightTurnLane: null }).right().points, 0.8);
  assert.equal(validateArea({ nodes: [{ id: 'a', x: 0, y: 0, rightTurnLane: 'yes' }], links: [] }).ok, false);
});

test('データの鮮度（§61）: 幅員の観測が 5 年より古い道は Confidence を 1 段下げる', () => {
  const l = link('L', 'A', 'B', { widths: [{ valueM: 6, source: '台帳', date: '2020-04-01' }] });
  const w = resolveWidth(l, DEFAULT_VEHICLE);
  assert.equal(confidenceOf(l, w), 'medium', 'today を渡さなければ下げない');
  assert.equal(isOutdated(l, '2024-12-01'), false);
  assert.equal(confidenceOf(l, w, { today: '2026-12-01' }), 'low');
  assert.equal(confidenceOf({ ...l, verified: true }, w, { today: '2026-12-01' }), 'medium');
});
