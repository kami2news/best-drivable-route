// 道路縁からの幅員計算（prep/width-from-edges.js）を、形の分かっている図形で確かめる
import test from 'node:test';
import assert from 'node:assert/strict';
import { widthFromEdges } from '../prep/width-from-edges.js';

const near = (a, b, tol = 0.05) => assert.ok(Math.abs(a - b) <= tol, `${a} ≒ ${b}`);

test('まっすぐな 4 m の道: 幅員 4 m', () => {
  const r = widthFromEdges([[0, 0], [100, 0]], [[[0, 2], [100, 2]], [[0, -2], [100, -2]]]);
  assert.equal(r.status, 'ok');
  near(r.widthM, 4.0);
  near(r.medianM, 4.0);
});

test('中心線が道路の真ん中からずれていても、左右の和で正しく測る', () => {
  const r = widthFromEdges([[0, 0.8], [100, 0.8]], [[[0, 2], [100, 2]], [[0, -2], [100, -2]]]);
  near(r.widthM, 4.0);
});

test('途中に狭い区間（2.8 m、全長の 3 割）がある道: 安全側の値は狭い方を拾う', () => {
  // 0〜35 m と 65〜100 m は 5 m、35〜65 m は 2.8 m
  const top = [[0, 2.5], [35, 2.5], [35, 1.4], [65, 1.4], [65, 2.5], [100, 2.5]];
  const bottom = [[0, -2.5], [35, -2.5], [35, -1.4], [65, -1.4], [65, -2.5], [100, -2.5]];
  const r = widthFromEdges([[0, 0], [100, 0]], [top, bottom]);
  near(r.widthM, 2.8);
  near(r.medianM, 5.0);
  near(r.minM, 2.8);
});

test('曲がった道（半径 40 m の円弧、幅 6 m）でも幅員を測れる', () => {
  const arc = (rad) => Array.from({ length: 31 }, (_, i) => {
    const a = (Math.PI / 2) * (i / 30);
    return [rad * Math.cos(a), rad * Math.sin(a)];
  });
  const r = widthFromEdges(arc(40), [arc(43), arc(37)], { stepM: 2 });
  assert.equal(r.status, 'ok');
  near(r.widthM, 6.0, 0.15);
});

test('片側の道路縁がない区間が多ければ「不十分」として幅員を出さない（安全側に回す）', () => {
  const r = widthFromEdges([[0, 0], [100, 0]], [[[0, 2], [30, 2]], [[0, -2], [100, -2]]]);
  assert.equal(r.status, 'insufficient');
  assert.equal(r.widthM, null);
});

test('交差点付近（両端 6 m）は測らない', () => {
  const r = widthFromEdges([[0, 0], [20, 0]], [[[0, 2], [20, 2]], [[0, -2], [20, -2]]], { stepM: 1 });
  assert.ok(r.samples <= 9);
});
