import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, saveParamsAndClasses, saveVehicleModels, saveArea, computeClassLevels, loadArea, readThresholds, addWidthObservation } from '../db/store.mjs';
import { RoadGraph, planRoutes, resolveWidthByClass, classThresholds, CLASS_ORDER, PARAMS, DEFAULT_VEHICLE } from '../engine/index.js';
import { VEHICLE_SPECS, VEHICLES_CHECKED, vehicleFromSpec } from '../data/vehicles.js';
import { SAMPLE_AREA } from '../data/sample-area.js';

const AT = '2026-12-01T00:00:00Z';
function build() {
  const db = openDb(':memory:');
  saveParamsAndClasses(db, PARAMS, 'test', AT);
  saveVehicleModels(db, VEHICLE_SPECS, VEHICLES_CHECKED, AT);
  saveArea(db, 'sample', SAMPLE_AREA, AT);
  computeClassLevels(db, 'sample', PARAMS, AT);
  return db;
}
const count = (db, t) => db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;

test('DB: 5 区分 × 5 レベルの閾値と長さ区分の補正が入り、エンジンの計算と一致する', () => {
  const db = build();
  const rows = readThresholds(db);
  assert.equal(rows.length, 25);
  const lr = db.prepare('SELECT * FROM length_rules WHERE params_version = ? ORDER BY length_class_id DESC').all(PARAMS.version);
  assert.deepEqual(lr.map((r) => [r.length_class_id, r.turn_factor, r.narrow_turn_from_level]), [['standard', 1, 3], ['long', 1.3, 2]]);
  assert.equal(db.prepare("SELECT length_class_id FROM vehicle_models WHERE model_id = 'toyota-hiace-superlong'").get().length_class_id, 'long');
  for (const c of classThresholds()) for (const t of c.levels) {
    const r = rows.find((x) => x.class_id === c.cls && x.level === t.level);
    assert.equal(r.twoway_lt_m, t.twoWayM); assert.equal(r.oneway_lt_m, t.onewayM);
    assert.equal(r.judge_width_m, c.judgeWidthM);
  }
});

test('DB: リンクごとの区分別レベルが、その場の計算と一致する', () => {
  const area = loadArea(build(), 'sample');
  for (const l of area.links) {
    assert.equal(l.classLevels.version, PARAMS.version);
    for (const c of CLASS_ORDER) assert.deepEqual(l.classLevels[c], resolveWidthByClass(l, c), `${l.id} ${c}`);
  }
});

test('DB: DB から読んだ道路網でも同じ経路になる', () => {
  const fromDb = new RoadGraph(loadArea(build(), 'sample'));
  const inMem = new RoadGraph(SAMPLE_AREA);
  const sig = (r) => r.candidates.map((c) => `${c.id}:${c.signature}:${c.stars}:${Math.round(c.narrowM)}`).join('|');
  for (const v of [vehicleFromSpec('honda-nbox'), DEFAULT_VEHICLE, vehicleFromSpec('toyota-noah'), vehicleFromSpec('toyota-lc300')]) {
    assert.equal(sig(planRoutes(fromDb, ['S', 'T'], v)), sig(planRoutes(inMem, ['S', 'T'], v)), v.name);
  }
});

test('DB: 何度実行しても行が増えない（同じデータの上書き）', () => {
  const db = build();
  const before = ['class_thresholds', 'vehicle_models', 'links', 'link_widths', 'link_class_levels'].map((t) => count(db, t));
  saveParamsAndClasses(db, PARAMS, 'test', AT); saveVehicleModels(db, VEHICLE_SPECS, VEHICLES_CHECKED, AT);
  saveArea(db, 'sample', SAMPLE_AREA, AT); computeClassLevels(db, 'sample', PARAMS, AT);
  const after = ['class_thresholds', 'vehicle_models', 'links', 'link_widths', 'link_class_levels'].map((t) => count(db, t));
  assert.deepEqual(after, before);
});

test('DB: 幅員の観測を足すと溜まり、計算し直すとレベルに反映される', () => {
  const db = build();
  const link = SAMPLE_AREA.links.find((l) => l.widths?.length === 1 && l.widths[0].valueM >= 5);
  const lv = () => loadArea(db, 'sample').links.find((l) => l.id === link.id).classLevels.compact;
  const old = lv();
  addWidthObservation(db, 'sample', link.id, { valueM: 3.0, source: '実走の記録（試験）', date: '2026-11-30' }, AT);
  computeClassLevels(db, 'sample', PARAMS, AT);
  const rows = db.prepare('SELECT COUNT(*) AS n FROM link_widths WHERE link_id = ?').get(link.id).n;
  assert.equal(rows, 2, '元の観測も残る');
  const now = lv();
  assert.equal(now.status, 'conflict');
  assert.ok(now.level > old.level, `${old.level} → ${now.level}`);
});

test('DB: 係数の版を変えて計算すると、古い版の結果も残る', () => {
  const db = build();
  const v3 = { ...PARAMS, version: 'test-v3', hard: { ...PARAMS.hard, minClearanceM: 0.2 } };
  saveParamsAndClasses(db, v3, 'test', AT);
  computeClassLevels(db, 'sample', v3, AT);
  const n = (v) => db.prepare('SELECT COUNT(*) AS n FROM link_class_levels WHERE params_version = ?').get(v).n;
  assert.equal(n(PARAMS.version), n('test-v3'));
  assert.equal(readThresholds(db, 'test-v3').find((r) => r.class_id === 'kei').hard_min_width_m, 1.68);
  // 版が違う値はエンジンが使わない（その場で計算し直す）
  const area = loadArea(db, 'sample', 'test-v3');
  assert.equal(area.links[0].classLevels.version, 'test-v3');
});
