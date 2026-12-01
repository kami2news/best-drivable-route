import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RoadGraph, classOfWidth, lengthClassOf, intersectionLoad, classifyTurn, resolveWidth } from '../engine/index.js';
import { vehicleFromSpec } from '../data/vehicles.js';
import { link, W } from './helpers.js';

test('車幅の区分: 大型は 1.90 m まで、それを超えると特大', () => {
  assert.equal(classOfWidth(1.85).id, 'large');
  assert.equal(classOfWidth(1.90).id, 'large');
  assert.equal(classOfWidth(1.97).id, 'xlarge');
  assert.equal(classOfWidth(vehicleFromSpec('toyota-hiace-std').widthM).id, 'compact');
  assert.equal(classOfWidth(vehicleFromSpec('toyota-granace').widthM).id, 'xlarge');
});

test('全長の区分: 4.8 m までが標準、それを超えると長尺', () => {
  assert.equal(lengthClassOf(4.8).id, 'standard');
  assert.equal(lengthClassOf(4.84).id, 'long');
  assert.equal(lengthClassOf(vehicleFromSpec('toyota-alphard').lengthM).id, 'long');
  assert.equal(lengthClassOf(vehicleFromSpec('toyota-hiace-std').lengthM).id, 'standard');
});

// L 字の交差点: A →（東へ）B →（北へ）C。2 本とも幅 w
function corner(w) {
  const g = new RoadGraph({
    nodes: [{ id: 'A', x: 0, y: 0 }, { id: 'B', x: 500, y: 0, signal: false, visibility: 'good' }, { id: 'C', x: 500, y: 500 }],
    links: [link('A-B', 'A', 'B', { widths: W(w), lengthM: 500 }), link('B-C', 'B', 'C', { widths: W(w), lengthM: 500 })],
  });
  const a = g.out.get('A')[0], b = g.out.get('B').find((x) => x.to === 'C');
  return (v) => intersectionLoad(g, a, b, classifyTurn(g, a, b), v);
}

test('長尺は L2（やや狭い）の道から「狭い道での曲がり」になり、負荷が 1.3 倍', () => {
  const at = corner(5.0); // 大型（判定幅 1.90 m）で L2（4.60〜5.40 m）
  const alphard = vehicleFromSpec('toyota-alphard');           // 長尺、R 5.9
  const harrier = vehicleFromSpec('toyota-harrier');           // 標準、R 5.7
  assert.equal(resolveWidth({ widths: W(5.0), oneway: false }, alphard).level, 2);
  assert.equal(at(harrier).rank, 'easy-left');
  assert.equal(at(alphard).rank, 'narrow-turn');
  assert.ok(Math.abs(at(alphard).points - 2.5 * (5.9 / 5) * 1.3) < 1e-9);
});

test('同じ車幅の区分でも、長尺の方が狭い交差点の負荷が大きい', () => {
  const at = corner(4.0); // どの区分でも L3
  const wide = at(vehicleFromSpec('toyota-hiace-wide'));        // 1.88 m、4.84 m、R 5.4
  const harrier = at(vehicleFromSpec('toyota-harrier'));        // 1.855 m、4.74 m、R 5.7
  assert.equal(wide.rank, 'narrow-turn');
  assert.ok(wide.points > harrier.points, `${wide.points} > ${harrier.points}`);
});
