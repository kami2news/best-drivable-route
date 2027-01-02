// 道路の詳しい情報（app/roadinfo.js）の結果の見本を書き出す。Flutter 版（flutter/lib/roadinfo.dart）が同じ結果を出すかの確認に使う（DEC-031）
// 使い方: node tools/export-roadinfo-golden.mjs → flutter/test/fixtures/roadinfo-golden.json
import { readChunk } from './chunk-io.mjs';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { roadInfo, routeSections } from '../app/roadinfo.js';
import { VEHICLE_SPECS, specToVehicle } from '../data/vehicles.js';
import { DEFAULT_VEHICLE } from '../engine/index.js';

const W = (v, source = 'テスト') => [{ valueM: v, source, date: '2026-11-01' }];
const base = (id, extra = {}) => ({ id, from: 'a', to: 'b', name: '市道', roadClass: 'municipal', lengthM: 120, speedKmh: 30, widths: W(6), ...extra });
const links = [
  base('s1', { name: '水道道', laneCount: 2, speedLimitKmh: 30, oneway: true, gradePct: -11, curveRadiusM: 20, sources: { lanes: 'OSM', speedLimit: 'OSM', oneway: 'JARTIC', grade: 'DEM5A', curve: 'shape' } }),
  base('s2', { widths: [], roadClass: 'residential' }),
  base('s3', { name: '国道', ref: '国道16号', roadClass: 'national', widths: [], widthRange: { minM: 5.5, maxM: 13, label: '5.5m-13m未満' }, tollRoad: true, structure: 'bridge', gradePct: 2 }),
  base('s4', { widths: [...W(3.1), ...W(4.6, '別の出典')], timeRules: [{ kind: 'closed', label: '07:30–08:30 は車両通行止め' }], levelCrossings: [[139.5, 35.5]], curveRadiusM: 45 }),
  // 大きさの制限（DEC-087）
  base('s5', { restrictions: { maxWidthM: 1.8 } }),
  base('s6', { restrictions: { maxWidthM: 2, maxHeightM: 1.9 } }),
  base('s7', { restrictions: { maxHeightM: 2.1, maxLengthM: 4 } }),
];
// 実データ（首都圏の区画のうち、鶴ヶ峰駅の周り）からも数本
const chunkFile = process.env.GOLDEN_CHUNK ?? 'data/regions/shutoken/c/14542-6463.json.gz';
if (fs.existsSync(chunkFile)) {
  const c = readChunk(chunkFile);
  const pick = c.links.filter((l) => l.sources?.name).slice(0, 6).concat(c.links.filter((l) => !l.sources?.name).slice(0, 4));
  links.push(...pick);
}
const vehicles = [DEFAULT_VEHICLE, specToVehicle(VEHICLE_SPECS.find((s) => s.id === 'toyota-alphard'))];
const strip = (info) => ({ ...info, rows: info.rows.map((r) => ({ key: r.key, value: r.value, note: r.note ?? null, tone: r.tone ?? null })) });
const out = { infos: [], sections: [] };
for (const v of vehicles) for (const l of links) for (const dir of [null, 'f', 'r']) out.infos.push({ vehicle: v, link: l, dir, info: strip(roadInfo(l, v, { dir })) });
// 経路の区間: 上の区間を順につないだもの
for (const v of vehicles) {
  let at = 0;
  const arcs = links.map((l, i) => ({ link: l, dir: i % 3 === 2 ? 'r' : 'f' }));
  const along = arcs.map((a) => { const at0 = at; at += a.link.lengthM; return { ...a, at0, at1: at }; });
  out.sections.push({ vehicle: v, arcs: arcs.map((a) => ({ id: a.link.id, dir: a.dir })), sections: routeSections(along, v).map((s) => ({ title: s.title, ref: s.ref, lengthM: s.lengthM, maxLevel: s.maxLevel, facts: s.facts, cautions: s.cautions })) });
}
fs.writeFileSync('flutter/test/fixtures/roadinfo-golden.json', JSON.stringify(out, null, 1));
console.log(`見本 ${out.infos.length} 件・区間 ${out.sections.length} 組`);
