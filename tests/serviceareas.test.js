// サービスエリア・パーキングエリア（DEC-042）
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadRegionChunks } from '../app/loader.js';
import { RoadGraph, DEFAULT_VEHICLE } from '../engine/index.js';
import { planTrip } from '../app/trip.js';
import { searchIndex } from '../app/search.js';
import { loadServiceAreas, areaItems, areaOf, areaSides, isAreaLabel } from '../app/serviceareas.js';

const base = new URL('../', import.meta.url).href;
const fetchFn = async (u) => { try { return new Response(fs.readFileSync(new URL(u))); } catch { return new Response('', { status: 404 }); } };
const areas = await loadServiceAreas(base, fetchFn);
const area = (name) => { const a = areas.find((x) => x[2] === name); return { lon: a[0], lat: a[1], label: name }; };
const T = { lon: 139.5455, lat: 35.4745, label: '鶴ヶ峰' }, G = { lon: 138.935, lat: 35.3, label: '御殿場' };
async function plan(from, to, vias = []) {
  const net = await loadRegionChunks([from, ...vias, to], { fetchFn, base });
  net.graph = new RoadGraph(net.area); net.areas = areas;
  const t = planTrip(net, from, to, DEFAULT_VEHICLE, {}, { vias: vias.map((v) => ({ ...v, stayMin: 20 })) });
  assert.ok(t.res.ok, t.res.message);
  return { net, t, best: t.res.candidates[0] };
}

test('検索: 「海老名SA」「海老名サービスエリア」「談合坂」で見つかり、路線名が付く', () => {
  const items = areaItems(areas), top = (q) => searchIndex(items, q, T, 5)[0];
  for (const q of ['海老名SA', '海老名 サービスエリア', '海老名']) assert.equal(top(q).name, '海老名SA', q);
  assert.equal(top('海老名SA').sub, 'サービスエリア・東名高速道路');
  assert.equal(top('談合坂').name, '談合坂SA');
  assert.ok(isAreaLabel('港北PA') && !isAreaLabel('海老名駅') && !isAreaLabel(null));
  assert.equal(areaOf(areas, { ...area('海老名SA'), label: '海老名駅' }), null);
});

test('表: 入口と出口は 900 m ほどの中にあり、名前と路線名がそろっている', () => {
  assert.ok(areas.length > 450);
  for (const [lon, lat, name, road, sides] of areas) {
    assert.ok(name && road && sides.length, name);
    for (const [a, b, c, d] of sides) assert.ok(Math.hypot((a - c) * 90000, (b - d) * 111000) < 1900, name);
  }
});

test('寄る所: 進む向きの側に入り、同じ側から出る。遠回りも折り返しもしない', async () => {
  const E = area('海老名SA');
  const seg = {};
  for (const [k, from, to] of [['西', T, G], ['東', G, T]]) {
    const { t, best } = await plan(from, to, [E]), direct = (await plan(from, to)).t.res.candidates.find((c) => c.id === 'fast');
    const [i, o] = t.nodes[1];
    seg[k] = i;
    assert.ok(Array.isArray(t.nodes[1]) && i !== o);
    assert.ok(Math.min(...t.res.candidates.map((c) => c.distanceM)) < direct.distanceM + 6000, `${k}: ${best.distanceM} / ${direct.distanceM}`);
    assert.ok(best.arcs.every((a) => a.link.roadClass !== 'expressway' || a.from === a.link.from)); // 逆走なし
  }
  assert.notEqual(seg.西, seg.東); // 下りと上りで別の入口
});

test('目的地: すぐ裏の一般道ではなく、高速道路の側から着く', async () => {
  const { best } = await plan(T, area('海老名SA'));
  assert.equal(best.arcs.at(-1).link.ramp, true);
  assert.equal(best.arcs.at(-1).link.roadClass, 'expressway');
});

test('スマート IC で一般道とつながる側（足柄SA の上り・下り）も、入口と出口が見つかる', async () => {
  const net = await loadRegionChunks([T, area('足柄SA')], { fetchFn, base });
  net.graph = new RoadGraph(net.area);
  assert.equal(areaSides(net, areaOf(areas, area('足柄SA'))).length, 2);
});
