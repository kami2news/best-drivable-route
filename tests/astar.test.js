// A*（v0.9 §44）がダイクストラ法と同じ経路を返すこと。格子状の道路網で、ランダムな属性を何通りも試す
import test from 'node:test';
import assert from 'node:assert/strict';
import { RoadGraph, DEFAULT_VEHICLE, DEFAULT_OPTIONS, prepare, findPath, PARAMS } from '../engine/index.js';

/** 再現できる疑似乱数 */
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }

function grid(n, seed) {
  const r = rng(seed);
  const nodes = [], links = [];
  const id = (i, j) => `n${i}_${j}`;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) nodes.push({ id: id(i, j), x: i * 200, y: j * 200, signal: r() < 0.3, visibility: r() < 0.2 ? 'poor' : 'good' });
  const classes = ['national', 'prefectural', 'municipal', 'residential'];
  const add = (a, b) => {
    const cls = classes[Math.floor(r() * classes.length)];
    links.push({ id: `${a}-${b}`, from: a, to: b, name: `${a}-${b}`, roadClass: cls, residential: cls === 'residential',
      lengthM: 200 + Math.round(r() * 80), speedKmh: [20, 30, 40, 50][Math.floor(r() * 4)],
      widths: r() < 0.2 ? [] : [{ valueM: 2.6 + r() * 8, source: 'テスト', date: '2026-11-01' }],
      curveRadiusM: 1000, gradePct: Math.round(r() * 10), oneway: r() < 0.1 });
  };
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    if (i + 1 < n) add(id(i, j), id(i + 1, j));
    if (j + 1 < n) add(id(i, j), id(i, j + 1));
  }
  return new RoadGraph({ nodes, links });
}

const cost = (arcs) => arcs && arcs.map((a) => a.id).join('>');

test('A* とダイクストラ法は、3 つの評価軸すべてで同じ経路を返す（20 通り）', () => {
  let expandedA = 0, expandedD = 0;
  for (let seed = 1; seed <= 20; seed++) {
    const g = grid(8, seed);
    const stops = ['n0_0', `n7_${seed % 8}`];
    const ctx = prepare(g, DEFAULT_VEHICLE, DEFAULT_OPTIONS, PARAMS, stops);
    for (const p of Object.values(PARAMS.profiles)) {
      const a = findPath(ctx, stops, p, true); expandedA += ctx.expanded;
      const d = findPath(ctx, stops, p, false); expandedD += ctx.expanded;
      assert.equal(cost(a), cost(d), `seed ${seed} ${p.label}`);
    }
  }
  assert.ok(expandedA <= expandedD, `A* の展開数 ${expandedA} ≦ ダイクストラ法 ${expandedD}`);
});
