// Flutter 版のエンジンが JavaScript 版と同じ結果を出すかを確かめる見本を作る（flutter/test/fixtures/js-golden.json）
//   node tools/export-flutter-golden.mjs
import { writeFileSync } from 'node:fs';
import { RoadGraph, DEFAULT_VEHICLE, planRoutes, buildGuidance } from '../engine/index.js';
import { TSURUGAMINE_AREA } from '../data/tsurugamine-area.js';
import { SAMPLE_AREA } from '../data/sample-area.js';
import { VEHICLE_SPECS, specToVehicle } from '../data/vehicles.js';

const out = [];
for (const [name, data] of [['tsurugamine-area', TSURUGAMINE_AREA], ['sample-area', SAMPLE_AREA]]) {
  const g = new RoadGraph(data);
  const ids = [...g.nodes.keys()];
  const pick = (i) => ids[(i * 7919) % ids.length];
  const vehicles = [DEFAULT_VEHICLE, specToVehicle(VEHICLE_SPECS.find((s) => s.id === 'toyota-alphard')), specToVehicle(VEHICLE_SPECS[0])];
  for (let k = 0; k < 8; k++) {
    const stops = [pick(k * 2 + 1), pick(k * 2 + 2)];
    const veh = vehicles[k % vehicles.length];
    for (const options of [{}, { narrowPolicy: 'strong' }]) {
      const r = planRoutes(g, stops, veh, options);
      out.push({ area: name, stops, vehicle: veh, options, ok: r.ok, message: r.ok ? '' : r.message,
        candidates: (r.candidates || []).map((c) => ({ id: c.id, signature: c.signature, distanceM: c.distanceM, timeS: c.timeS, load: c.load, stars: c.stars,
          narrowM: c.narrowM, confidence: c.confidence, reasons: c.reasons, caveats: c.caveats, steps: buildGuidance(g, c).map((s) => s.text) })) });
    }
  }
}
writeFileSync(new URL('../flutter/test/fixtures/js-golden.json', import.meta.url), JSON.stringify(out));

// 料金の体系（tollSys）と、形から測る曲がり角の見本（DEC-032）。小さな道路網ごと書き出す
const L = (id, from, to, x) => ({ id, from, to, name: id, roadClass: 'national', lengthM: 1000, speedKmh: 40, widths: [{ valueM: 9, source: '見本', date: '2026-12-01' }], curveRadiusM: 1000, gradePct: 0, ...x });
const hw = (id, from, to, km, tollSys, x) => L(id, from, to, { roadClass: 'expressway', expressway: true, tollRoad: true, tollSys, oneway: true, speedKmh: 80, lengthM: km * 1000, ...x });
const tollArea = {
  nodes: [['A', 0, 0], ['a', 500, 300], ['b', 20000, 3000], ['c', 35000, 3000], ['d', 50000, 1000], ['e', 60000, 500], ['B', 61000, 0]].map(([id, x, y]) => ({ id, name: null, x, y })),
  links: [
    hw('入口', 'A', 'a', 0.8, 'shutoko', { speedKmh: 40, shape: [[300, -50], [600, 100]] }), hw('都市高速', 'a', 'b', 19.8, 'shutoko', { shape: [[8000, 4000]] }), hw('近郊', 'b', 'c', 15.2, 'nexcoUrban'),
    hw('普通', 'c', 'd', 15.4, 'nexco'), hw('湾の下', 'd', 'e', 10.1, 'aqualine'), L('出口の先', 'e', 'B', { lengthM: 1200 }),
    L('一般道 1', 'A', 'b', { lengthM: 22000 }), L('一般道 2', 'b', 'd', { lengthM: 32000, shape: [[30000, -2000]] }), L('一般道 3', 'd', 'B', { lengthM: 11500 }), hw('地方', 'b', 'd', 30.4, 'local', { oneway: false, speedKmh: 60 }),
  ],
};
const tg = new RoadGraph(tollArea), cases = [];
for (const stops of [['A', 'B'], ['A', 'c'], ['B', 'A'], ['A', 'b', 'B']]) for (const options of [{}, { hasEtc: false }, { tollPolicy: 'active' }, { tollPolicy: 'avoid' }, { tollPolicy: 'never' }, { useExpressway: false }]) {
  const r = planRoutes(tg, stops, DEFAULT_VEHICLE, options);
  cases.push({ stops, options, ok: r.ok, candidates: (r.candidates || []).map((c) => ({ id: c.id, signature: c.signature, tollYen: c.tollYen, timeS: c.timeS, load: c.load, reasons: c.reasons, caveats: c.caveats })) });
}
writeFileSync(new URL('../flutter/test/fixtures/toll-golden.json', import.meta.url), JSON.stringify({ area: tollArea, cases }));
console.log(`${out.length} 件・料金 ${cases.length} 件の見本を書き出しました`);
