// 走行中の案内（app/guidance.js）
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadRegionChunks, nearestNode, toLonLat } from '../app/loader.js';
import { RoadGraph, planRoutes, DEFAULT_VEHICLE } from '../engine/index.js';
import { buildDriveModel, snapToRoute, driveState, shortText, subText, voiceFor, hazardText } from '../app/guidance.js';

const fetchFn = async (u) => { try { return new Response(fs.readFileSync(new URL(u))); } catch { return new Response('', { status: 404 }); } };
async function setup() {
  const pts = [{ lon: 139.5455, lat: 35.4745 }, { lon: 139.5323, lat: 35.4633 }];
  const r = await loadRegionChunks(pts, { fetchFn, base: new URL('../', import.meta.url).href });
  const g = new RoadGraph(r.area);
  const a = nearestNode(r.area, r.origin, pts[0]).node, b = nearestNode(r.area, r.origin, pts[1]).node;
  const route = planRoutes(g, [a.id, b.id], DEFAULT_VEHICLE).candidates[0];
  const coordsOf = (link, dir) => { const A = g.node(link.from), B = g.node(link.to); const p = [[A.lon, A.lat], ...(link.shape || []).map((xy) => toLonLat(r.origin, xy)), [B.lon, B.lat]]; return dir === 'f' ? p : p.reverse(); };
  return { model: buildDriveModel(g, route, null, coordsOf, DEFAULT_VEHICLE), route };
}

test('走った距離の形: 経路の長さと合い、案内地点が順に並ぶ', async () => {
  const { model, route } = await setup();
  assert.ok(Math.abs(model.totalM - route.distanceM) / route.distanceM < 0.03);
  for (let i = 1; i < model.steps.length; i++) assert.ok(model.steps[i].at >= model.steps[i - 1].at);
  assert.equal(model.steps.at(-1).kind, 'arrive');
});

test('現在地の当てはめ: 経路上の点は離れ 0、走った距離が合う', async () => {
  const { model } = await setup();
  const k = Math.floor(model.line.length / 2);
  const s = snapToRoute(model, model.line[k]);
  assert.ok(s.offM < 1 && Math.abs(s.along - model.cumLine[k]) < 1);
  const off = snapToRoute(model, [model.line[k][0] + 0.001, model.line[k][1]]); // 約 90 m 東
  assert.ok(off.offM > 40);
});

test('状態: 次の案内・残り距離・読み上げは 1 回ずつ', async () => {
  const { model } = await setup();
  const target = model.steps.find((s) => s.kind === 'turn' && !s.merged && s.maneuver !== 'straight' && s.distanceM > 400) ?? model.steps.find((s) => s.kind === 'turn');
  const spoken = new Set(), said = [];
  const prevAt = model.steps[model.steps.indexOf(target) - 1].at;
  for (let a = prevAt + 1; a < target.at - 12; a += 10) { const v = voiceFor(driveState(model, a), spoken); if (v) said.push(v); }
  const st = driveState(model, target.at - 50);
  assert.equal(st.next, target);
  assert.ok(st.toNext > 40 && st.toNext < 60, String(st.toNext));
  assert.ok(said.length >= 1 && said.length <= 3 && new Set(said).size === said.length, said.join(' / '));
  assert.ok(shortText(target).length > 0 && !shortText(target).includes('、'));
  assert.equal(typeof subText(target), 'string');
  const end = driveState(model, model.totalM);
  assert.equal(end.next.kind, 'arrive');
  assert.ok(!model.steps.some((s) => s.kind === 'turn' && /方向$/.test(s.text) && s.distanceM < 1)); // 0 m 間隔の「方向」はない
  for (const h of model.hazards.slice(0, 3)) assert.ok(hazardText({ ...h, inM: 120 }).includes('120 m 先'));
});

test('踏切・一時停止の注意: 経路の上に当てはめ、150 m 手前で 1 回だけ読む', async () => {
  const { hazardVoice } = await import('../app/guidance.js');
  const st = { ahead: [{ kind: 'crossing', at0: 1000, inM: 120 }, { kind: 'stop', at0: 1300, inM: 420 }] };
  const spoken = new Set();
  assert.equal(hazardVoice(st, spoken), 'この先、踏切です');
  assert.equal(hazardVoice(st, spoken), null); // 2 回目は読まない（一時停止はまだ遠い）
});
