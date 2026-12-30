// 道路番号の標識（DEC-038）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { signOf, placeSigns, packSigns, unpackSigns, TIERS } from '../prep/roadsigns.js';
import { signName, mergeJunctions } from '../app/signs.js';

test('番号の種別: 国道・県道・高速・都市高速を、道の種類と名前から分ける', () => {
  const k = (o) => { const s = signOf(o); return s && `${s.kind}-${s.nums.join('+')}`; };
  assert.equal(k({ highway: 'trunk', ref: '16' }), 'nat-16');
  assert.equal(k({ highway: 'motorway', ref: '16', name: '保土ヶ谷バイパス' }), 'nat-16'); // 自動車専用でも国道
  assert.equal(k({ highway: 'motorway', ref: '4', name: '首都高速4号新宿線' }), 'met-4');
  assert.equal(k({ highway: 'motorway', ref: 'C4;468' }), 'exp-C4');
  assert.equal(k({ highway: 'motorway', ref: 'C2' }), 'met-C2');
  assert.equal(k({ highway: 'primary', ref: '301' }), 'pref-301');
  assert.equal(k({ highway: 'trunk', ref: '1;20' }), 'nat-1+20');
  assert.equal(k({ highway: 'primary', ref: '50', officialName: '東京都道50号東京市川線' }), 'pref-50');
  assert.equal(k({ highway: 'motorway_link', ref: 'E1' }), null); // 連絡路には出さない
  assert.equal(k({ highway: 'trunk', ref: '999' }), null); // 国道は 507 号まで
  assert.equal(k({ highway: 'residential' }), null);
});

test('置き場所: 同じ番号は間隔を保ち、ほかの番号の道と交わる所を避ける', () => {
  const ways = [{ kind: 'nat', nums: ['1'], xy: [0, 0, 6000, 0] }, { kind: 'pref', nums: ['2'], xy: [3000, -3000, 3000, 3000] }];
  const pts = placeSigns(ways), one = pts.filter((p) => p.sign === 'nat-1');
  assert.ok(one.length >= 8);
  for (const p of one) assert.ok(Math.abs(p.x - 3000) > 85, `交差点の近く ${p.x}`);
  for (let i = 0; i < one.length; i++) for (let j = i + 1; j < one.length; j++) assert.ok(Math.hypot(one[i].x - one[j].x, one[i].y - one[j].y) >= TIERS.at(-1).gap - 1e-6);
});

test('ファイルの形: 詰めて戻すと同じ点になる', () => {
  const pts = [{ x: 0, y: 0, sign: 'nat-16', tier: 1 }, { x: 5, y: 7, sign: 'pref-40', tier: 3 }];
  const fc = unpackSigns(packSigns(pts, ([x, y]) => [139.5 + x / 1000, 35.4 + y / 1000]));
  assert.deepEqual(fc.features.map((f) => [f.properties.sign, f.properties.z, f.geometry.coordinates.map((v) => Math.round(v * 1e5) / 1e5)]), [['nat-16', 11, [139.5, 35.4]], ['pref-40', 13, [139.505, 35.407]]]);
});

test('関東のデータ: 主な道の番号が、正しい種別で入っている', () => {
  const d = JSON.parse(gunzipSync(fs.readFileSync(new URL('../data/regions/shutoken-signs.json.gz', import.meta.url)))), s = new Set(d.signs);
  for (const x of ['nat-1', 'nat-16', 'nat-246', 'nat-357', 'exp-E1', 'exp-C4', 'exp-CA', 'met-C1', 'met-C2', 'met-K7', 'met-B', 'pref-40']) assert.ok(s.has(x), x);
  assert.equal([...s].some((x) => /^met-(1[2-9]|[2-9]\d)/.test(x)), false); // 首都高に 12 号以上はない
});

test('画面の札: 番号の書き方から標識の形を決める', () => {
  assert.deepEqual(['国道16号', '県道40号', '都道301号', 'E1', 'K7'].map((r) => signName(r)), ['sign-nat-16', 'sign-pref-40', 'sign-pref-301', 'sign-exp-E1', 'sign-met-K7']);
  assert.equal(signName('4', 'expressway'), 'sign-met-4');
  assert.equal(signName('国道1号・20号'), 'sign-nat-1+20');
  assert.equal(signName('16', 'expressway'), 'sign-met-16'); // 名古屋高速 16 号一宮線・阪神高速 16 号大阪港線（DEC-039）
  assert.equal(signName('17', 'expressway'), null); // 国道か高速か決められないものは、文字の札のまま
});

test('信号は交差点ごとに 1 つ、交差点名は信号の位置に 1 つ', () => {
  const f = (kind, dx, dy, props = {}) => ({ type: 'Feature', properties: { kind, ...props }, geometry: { type: 'Point', coordinates: [139.5 + dx / 90600, 35.5 + dy / 111320] } });
  const out = mergeJunctions([f('signal', 0, 0), f('signal', 20, 0), f('signal-est', 0, 20), f('signal', 200, 0), f('isec', 5, 5, { name: '本町' }), f('isec', 25, 5, { name: '本町' }), f('stop', 300, 0)]);
  const by = (k) => out.filter((x) => x.properties.kind === k);
  assert.deepEqual([by('signal').length, by('signal-est').length, by('isec').length, by('stop').length], [2, 0, 1, 1]);
  assert.deepEqual(by('isec')[0].geometry.coordinates, by('signal')[0].geometry.coordinates);
});
