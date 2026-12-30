// 区画の小さい形式（DEC-034）
import test from 'node:test';
import assert from 'node:assert/strict';
import { packChunk, unpackChunk } from '../prep/pack.js';

const node = (id, x, y, o = {}) => { const [a, b] = id.split('.'); return { id, x, y, lon: parseInt(a, 36) / 1e5, lat: parseInt(b, 36) / 1e5, ...o }; };
const chunk = () => ({
  nodes: [node('89n27.23zaz', -93542.5, -11182.1, { name: null, signal: null }), node('89n0r.23z9q', -93589.6, -11232.2, { name: '四谷', signal: true }), node('89n0s.23z9r', -93500, -11200, { name: null, signal: null })],
  links: [
    { id: '49992-1#x', from: '89n27.23zaz', to: '89n0r.23z9q', name: '市道', roadClass: 'residential', residential: true, lengthM: 68.8, widths: [], shape: [[-93561.5, -11204.4]], gsi: { rid: '49992-1', rank: 1, state: 0, median: false } },
    { id: '49992-2#y', from: '89n0r.23z9q', to: '89n0s.23z9r', name: '国道', roadClass: 'national', residential: false, lengthM: 100, widths: [{ valueM: 9.2, source: '道路縁', date: '2026-12-30', medianM: 9.5, coverage: 1 }], shape: [], gsi: { rid: '49992-2', rank: 3, state: 1, median: true }, oneway: true, regulations: [{ kind: '最高速度' }] },
    { id: '49992-3#z', from: '89n0s.23z9r', to: '89n27.23zaz', name: '国道', roadClass: 'national', residential: false, lengthM: 90, widths: [{ valueM: 9, source: 'a' }, { valueM: 8, source: 'b' }], shape: [], gsi: { rid: '49992-3', rank: 3, state: 0, median: false }, regulations: [{ kind: '最高速度' }] },
  ],
  pois: [{ id: 'p1', x: 1, y: 2, name: '店' }],
});

test('小さい形式: 戻すと元と同じ。省くのは classLevels と gsi.index だけ', () => {
  const c = chunk(), got = unpackChunk(JSON.parse(JSON.stringify(packChunk(c))));
  assert.deepEqual(got, c);
  const d = chunk(); d.links[0].classLevels = { version: 'v3' }; d.links[0].gsi.index = 7;
  assert.deepEqual(unpackChunk(JSON.parse(JSON.stringify(packChunk(d)))), c);
});

test('小さい形式: 1 つの区間を書き換えても他に響かない。前の形はそのまま返す', () => {
  const got = unpackChunk(JSON.parse(JSON.stringify(packChunk(chunk()))));
  got.links[1].regulations[0].kind = '変更';
  assert.equal(got.links[2].regulations[0].kind, '最高速度');
  const old = chunk();
  assert.equal(unpackChunk(old), old);
});
