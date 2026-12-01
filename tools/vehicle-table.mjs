// 車種ごとの狭路レベルの境目を Markdown の表にする（docs/vehicle-survey.md 用）
// 使い方: node tools/vehicle-table.mjs
import { VEHICLE_SPECS, specToVehicle, specName } from '../data/vehicles.js';
import { VEHICLE_CLASSES } from '../engine/vehicle.js';
import { narrowThresholds } from '../engine/scoring.js';
const f = (x) => x.toFixed(2);
const f3 = (x) => x.toFixed(3);
console.log('| 区分 | 車種 | 全幅 | 最小回転半径 | 通れない (L5) | L4 | L3 | L2 | L1 |');
console.log('|---|---|---:|---:|---:|---:|---:|---:|---:|');
for (const s of VEHICLE_SPECS) {
  const t = Object.fromEntries(narrowThresholds(specToVehicle(s)).map((x) => [x.level, x]));
  console.log(`| ${VEHICLE_CLASSES[s.cls].label} | ${specName(s)} | ${f3(s.widthMm / 1000)} | ${s.minTurnRadiusM.toFixed(1)} | < ${f(t[5].twoWayM)} | < ${f(t[4].twoWayM)} | < ${f(t[3].twoWayM)} | < ${f(t[2].twoWayM)} | < ${f(t[1].twoWayM)} |`);
}
