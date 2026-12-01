// 道路・車両 DB を作る／更新する（何度実行してもよい。データは溜まっていく）
// 使い方: node tools/build-db.mjs [DB のパス（既定 data/navi.sqlite）]
import { openDb, saveParamsAndClasses, saveVehicleModels, saveArea, computeClassLevels, readThresholds } from '../db/store.mjs';
import { VEHICLE_SPECS, VEHICLES_CHECKED } from '../data/vehicles.js';
import { SAMPLE_AREA } from '../data/sample-area.js';

const path = process.argv[2] || new URL('../data/navi.sqlite', import.meta.url).pathname;
const db = openDb(path);
saveParamsAndClasses(db);
saveVehicleModels(db, VEHICLE_SPECS, VEHICLES_CHECKED);
saveArea(db, 'sample', SAMPLE_AREA);
const n = computeClassLevels(db, 'sample');

const count = (t) => db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
console.log(`DB: ${path}`);
for (const t of ['params_versions', 'vehicle_classes', 'class_thresholds', 'vehicle_models', 'links', 'link_widths', 'link_class_levels'])
  console.log(`  ${t.padEnd(18)} ${count(t)} 行`);
console.log(`  今回計算した区分別レベル ${n} 件`);
console.log('\n区分ごとの閾値（対面通行。道の幅がこの値未満ならそのレベル）');
const rows = readThresholds(db);
for (const cls of [...new Set(rows.map((r) => r.class_id))]) {
  const rs = rows.filter((r) => r.class_id === cls);
  console.log(`  ${rs[0].label} 判定幅 ${rs[0].judge_width_m.toFixed(2)} m／入らない < ${rs[0].hard_min_width_m.toFixed(2)} m／`
    + rs.map((r) => `L${r.level} < ${r.twoway_lt_m.toFixed(2)}`).join('、'));
}
db.close();
