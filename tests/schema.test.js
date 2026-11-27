// 道路データの形式チェック（docs/data-model.md）
import test from 'node:test';
import assert from 'node:assert/strict';
import { validateArea } from '../engine/index.js';
import { SAMPLE_AREA } from '../data/sample-area.js';

test('サンプル市のデータは形式どおり', () => {
  const r = validateArea(SAMPLE_AREA);
  assert.deepEqual(r.errors, []);
  assert.ok(r.warnings.some((w) => w.includes('幅員なし')), '幅員不明の区間は警告に出る');
});

test('誤ったデータは理由つきで弾く', () => {
  const r = validateArea({
    nodes: [{ id: 'a', x: 0, y: 0 }, { id: 'a', x: 1, y: 'x' }],
    links: [{ id: 'L', from: 'a', to: 'z', roadClass: 'arterial', lengthM: 0, speedKmh: 30,
      widths: [{ valueM: 80 }], visibility: 'bad' }],
  });
  assert.equal(r.ok, false);
  for (const needle of ['id が重複', '座標', 'がノードにない', 'roadClass', 'lengthM', '幅員[0]', '出典', 'visibility'])
    assert.ok(r.errors.some((e) => e.includes(needle)), needle);
});
