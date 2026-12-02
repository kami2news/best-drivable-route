// Flutter 版（flutter/）が読むデータを、data/ の JavaScript から JSON に書き出す。
// 正本は data/ のまま。data/ を直したら、このスクリプトを流して flutter/assets/data/ を作り直す。
//   node tools/export-flutter-data.mjs
import { writeFileSync, mkdirSync } from 'node:fs';
import { SAMPLE_AREA } from '../data/sample-area.js';
import { TSURUGAMINE_AREA } from '../data/tsurugamine-area.js';
import { VEHICLE_SPECS, VEHICLES_CHECKED } from '../data/vehicles.js';
import { PARAMS } from '../engine/params.js';

const out = new URL('../flutter/assets/data/', import.meta.url);
mkdirSync(out, { recursive: true });
const write = (name, obj) => writeFileSync(new URL(name, out), JSON.stringify(obj));
write('sample-area.json', SAMPLE_AREA);
write('tsurugamine-area.json', TSURUGAMINE_AREA);
write('vehicles.json', { checked: VEHICLES_CHECKED, specs: VEHICLE_SPECS });
// 係数は Dart 側（flutter/lib/engine/params.dart）にも同じ値で持つ。食い違いをテストで見つけるために書き出す
write('params.json', JSON.parse(JSON.stringify(PARAMS, (k, v) => (v === Infinity ? 'Infinity' : v))));
console.log('flutter/assets/data/ を書き出しました');
