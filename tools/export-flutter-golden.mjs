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
console.log(`${out.length} 件の見本を書き出しました`);
