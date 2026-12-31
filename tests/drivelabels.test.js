// 走行中に地図へ出す名前と番号（DEC-040）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { driveLabels, pointAt } from '../app/drivelabels.js';

// 緯度 35 度の道を東へ進む。links: [長さ, 区間の情報]、turns: [位置, 行き先]
function model(links, turns = []) {
  const mLon = 111320 * Math.cos((35 * Math.PI) / 180);
  let at = 0;
  const line = [[139, 35]], cumLine = [0], linksAlong = [];
  for (const [m, link] of links) { linksAlong.push({ link, at0: at, at1: (at += m) }); line.push([139 + at / mLon, 35]); cumLine.push(at); }
  return { line, cumLine, linksAlong, totalM: at, steps: [{ kind: 'start', at: 0 }, ...turns.map(([a, o]) => ({ kind: 'turn', at: a, ...o })), { kind: 'arrive', at }] };
}
const R16 = { ref: '国道16号', name: '国道16号', roadClass: 'national' };

test('走っている道の番号は 280 m おきに、曲がる所の近くを空けて出す', () => {
  const out = driveLabels(model([[1000, R16], [1000, { ref: '県道40号', name: '厚木街道', roadClass: 'prefectural' }]], [[1000, { toRef: '県道40号', toClass: 'prefectural' }]]));
  const own = out.filter((o) => !o.turn), turn = out.filter((o) => o.turn);
  assert.deepEqual(turn.map((o) => [o.at, o.sign]), [[1045, 'pref-40']]);
  for (const o of own) { assert.equal(o.sign, o.at < 1000 ? 'nat-16' : 'pref-40'); assert.ok(Math.abs(o.at - 1000) >= 115, `曲がる所の近く ${o.at}`); }
  for (const s of ['nat-16', 'pref-40']) assert.ok(own.filter((o) => o.sign === s).length >= 2);
  for (let i = 1; i < own.length; i++) assert.ok(own[i].at - own[i - 1].at >= 279);
});

test('番号のない道へ曲がるときは名前を出し、「市道」だけの名前は出さない', () => {
  const at = (name) => driveLabels(model([[300, {}], [300, { name }]], [[300, {}]])).map((o) => o.name);
  assert.deepEqual(at('水道道'), ['水道道']);
  assert.deepEqual(at('市道'), []);
});

test('続けて曲がるときは次の角の手前に置き、連絡路の上には本線の番号を置かない', () => {
  const near = driveLabels(model([[300, {}], [40, R16], [300, {}]], [[300, { toRef: '国道16号' }], [340, {}]]));
  assert.equal(near.find((o) => o.turn).at, 320);
  const ramp = driveLabels(model([[300, R16], [400, { ref: 'E1', roadClass: 'expressway', ramp: true }]], [[300, { toRef: 'E1', toClass: 'expressway' }]]));
  assert.deepEqual(ramp.filter((o) => o.at > 300), []);
});

test('短い区間に分かれていても、同じ番号なら間隔を保つ', () => {
  const own = driveLabels(model(Array.from({ length: 60 }, () => [30, R16])));
  assert.ok(own.length >= 5 && own.length <= 7, String(own.length));
});

test('経路の上の位置を求める', () => {
  const m = model([[100, {}], [100, {}]]);
  assert.deepEqual(pointAt(m, 0), m.line[0]);
  assert.ok(Math.abs(pointAt(m, 150)[0] - (m.line[1][0] + m.line[2][0]) / 2) < 1e-9);
});
