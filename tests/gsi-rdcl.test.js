// 実データ（国土地理院の道路中心線、鶴ヶ峰駅周辺 約 1.2 × 1.0 km）での通し確認
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseRdcl, rdclToArea, largestComponent, parseEdgeWidths } from '../prep/gsi-rdcl.js';
import { RoadGraph, planRoutes, validateArea, resolveWidthByClass, confidenceOf, resolveWidth } from '../engine/index.js';
import { vehicleFromSpec } from '../data/vehicles.js';
import { openDb, saveParamsAndClasses, saveArea, computeClassLevels, loadArea } from '../db/store.mjs';

const text = fs.readFileSync(new URL('../data/real/tsurugamine-rdcl.txt', import.meta.url), 'utf8');
const edges = parseEdgeWidths(fs.readFileSync(new URL('../data/real/tsurugamine-edge-widths.txt', import.meta.url), 'utf8'));
const build = (withEdges = false) => largestComponent(rdclToArea(parseRdcl(text), {
  name: '鶴ヶ峰駅周辺', origin: [139.5438, 35.4745], date: '2015-11-16', ...(withEdges ? { edgeWidths: edges, edgeDate: '2026-12-01' } : {}) }));
const near = (area, x, y) => area.nodes.reduce((a, b) => (Math.hypot(b.x - x, b.y - y) < Math.hypot(a.x - x, a.y - y) ? b : a));

test('道路中心線: 820 区間を読み、つながった道路網になり、形式チェックを通る', () => {
  assert.equal(parseRdcl(text).length, 820);
  const area = build();
  const v = validateArea(area);
  assert.ok(v.ok, v.errors.join(' / '));
  assert.ok(area.nodes.length > 600 && area.links.length > 800);
  assert.ok(area.links.every((l) => l.lengthM >= 1));
});

test('道路中心線: 幅員区分は範囲として扱う（快適性は下限、除外は上限、Confidence 低）', () => {
  const l = build().links.find((x) => x.gsi.rank === 2);
  const w = resolveWidthByClass(l, 'compact');
  assert.equal(w.status, 'range');
  assert.equal(w.widthM, 3.0); assert.equal(w.maxM, 5.5);
  assert.equal(w.level, 3); assert.equal(w.passLevel, 1);
  assert.equal(confidenceOf(l, resolveWidth(l, vehicleFromSpec('honda-freed-air'))), 'low');
});

test('道路中心線: 住宅地を南北に抜ける経路が、どの車でも見つかる（大型も除外されない）', () => {
  const area = build();
  const g = new RoadGraph(area);
  const [a, b] = [near(area, 0, -450), near(area, 0, 450)];
  for (const id of ['honda-nbox', 'honda-freed-air', 'toyota-alphard', 'toyota-granace']) {
    const r = planRoutes(g, [a.id, b.id], vehicleFromSpec(id));
    assert.equal(r.ok, true, id);
    assert.ok(r.candidates[0].rangeWidthM > 0);
    assert.ok(r.candidates[0].caveats.some((c) => c.includes('区分の下限')));
  }
});

test('道路中心線: DB に入れて読み戻しても幅員区分と区分別レベルが残る', () => {
  const db = openDb(':memory:');
  saveParamsAndClasses(db);
  saveArea(db, 'tsurugamine', build());
  computeClassLevels(db, 'tsurugamine');
  const l = loadArea(db, 'tsurugamine').links.find((x) => x.gsi?.rank === 1);
  assert.equal(l.widthRange.maxM, 3.0);
  assert.equal(l.classLevels.xlarge.status, 'range');
  assert.equal(l.classLevels.xlarge.level, 5);
});

test('道路縁の幅員: 8 割の区間に実測幅が入り、車の大きさで狭い道の量が変わる', () => {
  const area = build(true);
  assert.ok(validateArea(area).ok);
  const measured = area.links.filter((l) => l.widths.length).length;
  assert.ok(measured / area.links.length > 0.75, `${measured}/${area.links.length}`);
  assert.ok(area.links.every((l) => !l.widths.length || l.widths[0].valueM >= 1.5), '1.5 m 未満は使わない');
  const g = new RoadGraph(area);
  const [a, b] = [near(area, 0, -450), near(area, 0, 450)];
  const narrow = (id) => planRoutes(g, [a.id, b.id], vehicleFromSpec(id)).candidates[0].narrowM;
  assert.ok(narrow('honda-nbox') < narrow('toyota-alphard'), `${narrow('honda-nbox')} < ${narrow('toyota-alphard')}`);
});
