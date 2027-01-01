import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadRegionChunks } from '../app/loader.js';
import { RoadGraph } from '../engine/index.js';

const root = new URL('../', import.meta.url).href, fetchFn = async (u) => { try { return new Response(fs.readFileSync(new URL(u))); } catch { return new Response('', { status: 404 }); } };

test('福岡の都市高速の大野城出口・博多駅東出口から、一般道へ出られる（DEC-075）', async () => {
  const net = await loadRegionChunks([{ lon: 130.4264, lat: 33.5918 }, { lon: 130.4738, lat: 33.5551 }], { fetchFn, base: root }), g = new RoadGraph(net.area);
  for (const [name, lat, lon] of [['大野城', 33.55513, 130.4742], ['博多駅東', 33.59178, 130.42636]]) {
    const at = net.area.nodes.filter((n) => Math.abs(n.lat - lat) < 3e-5 && Math.abs(n.lon - lon) < 3e-5); assert.ok(at.length, name);
    const seen = new Set(at.map((n) => n.id)), q = [...seen]; while (q.length && seen.size < 500) for (const a of g.out.get(q.shift()) ?? []) if (!/^(motorway|expressway)$/.test(a.link.roadClass) && !seen.has(a.to)) { seen.add(a.to); q.push(a.to); }
    assert.ok(seen.size >= 500, `${name}出口の先へ進める点 ${seen.size}`);
  }
});

test('大野城出口は国道 3 号の南行きへ降り、北行きの本線は途切れない（DEC-075）', async () => {
  const net = await loadRegionChunks([{ lon: 130.4738, lat: 33.5551 }, { lon: 130.485, lat: 33.545 }], { fetchFn, base: root }), g = new RoadGraph(net.area);
  const at = (lat, lon) => net.area.nodes.filter((n) => Math.abs(n.lat - lat) < 3e-5 && Math.abs(n.lon - lon) < 3e-5).map((n) => n.id);
  const reach = (s, t) => { const seen = new Map(s.map((n) => [n, 0])), q = [...s]; while (q.length) { const n = q.shift(); for (const a of g.out.get(n) ?? []) { const d = seen.get(n) + a.link.lengthM; if (a.link.roadClass !== 'national' || d > 2500 || seen.has(a.to)) continue; seen.set(a.to, d); q.push(a.to); } } return t.some((n) => seen.has(n)); };
  assert.ok(reach(at(33.55513, 130.4742), at(33.54047, 130.48548)), '南行き');
  assert.ok(reach(at(33.54042, 130.48514), at(33.55747, 130.47179)), '北行き');
});
