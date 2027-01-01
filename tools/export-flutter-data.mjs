// Flutter 版（flutter/）が読むデータを、data/ の JavaScript から JSON に書き出す。
// 正本は data/ のまま。data/ を直したら、このスクリプトを流して flutter/assets/data/ を作り直す。
//   node tools/export-flutter-data.mjs
import { existsSync, writeFileSync, mkdirSync } from 'node:fs';
import { SAMPLE_AREA } from '../data/sample-area.js';
import { TSURUGAMINE_AREA } from '../data/tsurugamine-area.js';
import { VEHICLE_SPECS, VEHICLES_CHECKED } from '../data/vehicles.js';
import { PARAMS } from '../engine/params.js';
import { REGIONS } from '../app/regions.js';
import { COVERAGE } from '../data/regions/coverage.js';

const out = new URL('../flutter/assets/data/', import.meta.url);
mkdirSync(out, { recursive: true });
const write = (name, obj) => writeFileSync(new URL(name, out), JSON.stringify(obj));
write('sample-area.json', SAMPLE_AREA);
write('tsurugamine-area.json', TSURUGAMINE_AREA);
write('vehicles.json', { checked: VEHICLES_CHECKED, specs: VEHICLE_SPECS });
// 係数は Dart 側（flutter/lib/engine/params.dart）にも同じ値で持つ。食い違いをテストで見つけるために書き出す
write('params.json', JSON.parse(JSON.stringify(PARAMS, (k, v) => (v === Infinity ? 'Infinity' : v))));
// 使える都市圏の一覧（範囲は z12 の区画）。道路網そのものは大きいので、公開ページの data/regions/ から読む（DEC-063）
write('regions.json', REGIONS.map(({ id, name, area, tag, origin, center, bbox, ready }) => ({ id, name, area, tag, origin, center, bbox, ready, blocks: COVERAGE[id].blocks,
  gone: existsSync(new URL(`../data/regions/${id}-gone.json`, import.meta.url)) })));
console.log('flutter/assets/data/ を書き出しました');
