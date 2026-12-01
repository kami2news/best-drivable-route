import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VEHICLE_SPECS, VEHICLE_CLASSES, specToVehicle, vehicleFromSpec } from '../data/vehicles.js';
import { validateVehicle, narrowLevelOf, narrowThresholds } from '../engine/index.js';

const MAKER_DOMAINS = ['toyota.jp', 'honda.co.jp', 'nissan.co.jp', 'suzuki.co.jp', 'daihatsu.co.jp', 'mazda.co.jp'];

test('車種データ: id が重複せず、すべて入力検査を通る', () => {
  const ids = new Set();
  for (const s of VEHICLE_SPECS) {
    assert.ok(!ids.has(s.id), `id 重複: ${s.id}`);
    ids.add(s.id);
    const r = validateVehicle(specToVehicle(s));
    assert.ok(r.ok, `${s.id}: ${JSON.stringify(r.errors)}`);
  }
});

test('車種データ: 車格の区分と全幅が合っている', () => {
  const order = ['kei', 'compact', 'mid', 'large'];
  for (const s of VEHICLE_SPECS) {
    const i = order.indexOf(s.cls);
    assert.ok(i >= 0, `${s.id}: 区分が不明`);
    assert.ok(s.widthMm <= VEHICLE_CLASSES[s.cls].maxWidthMm, `${s.id}: 区分の上限を超えている`);
    if (i > 0) assert.ok(s.widthMm > VEHICLE_CLASSES[order[i - 1]].maxWidthMm, `${s.id}: 1 つ下の区分に入る`);
  }
});

test('車種データ: 出典はメーカー公式サイト', () => {
  for (const s of VEHICLE_SPECS) {
    const host = new URL(s.source).hostname;
    assert.ok(MAKER_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`)), `${s.id}: ${host}`);
  }
});

test('狭路の境目: 逆算した幅員の前後でレベルが切り替わる', () => {
  for (const s of VEHICLE_SPECS) {
    const v = specToVehicle(s);
    for (const t of narrowThresholds(v)) {
      for (const [oneway, w] of [[false, t.twoWayM], [true, t.onewayM]]) {
        assert.ok(narrowLevelOf(w - 0.011, oneway, v) >= t.level, `${s.id} L${t.level} 未満側`);
        assert.ok(narrowLevelOf(w + 0.001, oneway, v) < t.level, `${s.id} L${t.level} 以上側`);
      }
    }
  }
});

test('狭路の境目: フリードの対面 L3 は 4.19 m、N-BOX は 3.75 m', () => {
  const l3 = (id) => narrowThresholds(vehicleFromSpec(id)).find((t) => t.level === 3).twoWayM;
  assert.equal(l3('honda-freed-air'), 4.19);
  assert.equal(l3('honda-nbox'), 3.75);
  assert.equal(vehicleFromSpec('no-such-car'), null);
});
