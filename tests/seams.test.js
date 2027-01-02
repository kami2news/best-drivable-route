import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { decodeExpressway } from '../prep/expressway.js';
import { findSeams, dressAs } from '../tools/fix-seams.mjs';

const R = (id, from, to, o = {}) => ({ id, from, to, lengthM: 100, roadClass: 'national', ref: '国道296号', name: '国道296号', widthRange: { minM: 5.5, label: '5.5m-13m未満' }, ...o });
const S = (id, from, to, o = {}) => ({ id, from, to, lengthM: 2.1, roadClass: 'residential', name: '市道', widthRange: { minM: 2, label: '3m未満' }, ...o });
const seams = (links) => findSeams(links, new Set(links.filter((l) => l.roadClass !== 'residential').map((l) => l.id)));

test('国道の途中の 2 m の市道は、となりの国道と同じ道としてつなぐ（DEC-054）', () => {
  const links = [R('a', 'A', 'B'), S('s', 'B', 'C'), R('b', 'C', 'D')], r = seams(links);
  assert.deepEqual(r.map((x) => x.ids), [['s']]);
  const d = dressAs(links[1], r[0].like);
  assert.equal(d.id, 's'); assert.equal(d.ref, '国道296号'); assert.equal(d.roadClass, 'national'); assert.equal(d.widthRange.minM, 5.5); assert.equal(d.lengthM, 2.1);
});
test('番号が違う道・15 m より長い市道・幹線で近くに行き着ける所は触らない', () => {
  assert.equal(seams([R('a', 'A', 'B'), S('s', 'B', 'C'), R('b', 'C', 'D', { ref: '国道51号' })]).length, 0);
  assert.equal(seams([R('a', 'A', 'B'), S('s', 'B', 'C', { lengthM: 20 }), R('b', 'C', 'D')]).length, 0);
  assert.equal(seams([R('a', 'A', 'B'), S('s', 'B', 'C'), R('b', 'C', 'D'), R('x', 'B', 'C', { ref: undefined, lengthM: 30 })]).length, 0);
});
test('上りと下りの一方通行の端が並んでいるだけの所はつながない', () => {
  assert.equal(seams([R('a', 'A', 'B', { oneway: true }), S('s', 'B', 'C'), R('b', 'D', 'C', { oneway: true })]).length, 0);
});

test('新しい道のつなぎ目: 国道422号 三田坂バイパスが、元の国道422号とつながっている（DEC-057）', () => {
  const D = decodeExpressway(JSON.parse(gunzipSync(fs.readFileSync(new URL('../data/regions/nagoya-expressway.json.gz', import.meta.url)))));
  const N = D.nodes instanceof Map ? D.nodes : new Map(D.nodes.map((n) => [n.id, n])), near = (id, lat, lon) => Math.hypot(N.get(id).lat - lat, N.get(id).lon - lon) < 2e-5;
  // 南の口（34.79725）からトンネルの北の出口（34.81798）まで、両方向に通れる国道422号だけで続く（DEC-080 で、つなぎ目の区間もバイパスの線に含めた）。旧道（幅 3〜5.5 m）へは外れない
  const R = D.links.filter((x) => /422号/.test(x.ref ?? '') && !x.oneway && x.roadClass === 'national'), ids = [...new Set(R.flatMap((x) => [x.from, x.to]))];
  const s = ids.find((id) => near(id, 34.79725, 136.13425)), t = ids.find((id) => near(id, 34.81798, 136.11797)), via = new Map([[s, null]]), q = [s];
  while (q.length) { const n = q.shift(); for (const x of R) for (const [a, b] of [[x.from, x.to], [x.to, x.from]]) if (a === n && !via.has(b)) { via.set(b, [n, x]); q.push(b); } }
  assert.ok(s && t && via.has(t));
  const path = []; for (let n = t; via.get(n); n = via.get(n)[0]) path.push([n, via.get(n)[1]]);
  const km = path.reduce((v, [, x]) => v + x.lengthM, 0) / 1000;
  assert.ok(km > 2.5 && km < 4.5, `${km} km`);
  // まっすぐ進む所で「左折」と言わない: つなぎ目の両側 15 m の向きの差が 30 度以内
  const pts = (l, id) => { const p = [l.from, ...l.shape, l.to].map((v) => (Array.isArray(v) ? v : [N.get(v).x, N.get(v).y])); return l.from === id ? p : p.reverse(); };
  const dir = (p) => { let d = 15; for (let i = 1; i < p.length; i++) { const m = Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); if (m >= d) return Math.atan2(p[i - 1][1] + ((p[i][1] - p[i - 1][1]) * d) / m - p[0][1], p[i - 1][0] + ((p[i][0] - p[i - 1][0]) * d) / m - p[0][0]); d -= m; } return NaN; };
  for (let i = 1; i < path.length; i++) {
    const id = path[i][0], [a, b] = [path[i - 1][1], path[i][1]].map((x) => dir(pts(x, id))), d = (Math.abs(a - b) * 180) / Math.PI;
    assert.ok(Math.abs(180 - d) < 30, `${id} の折れ ${Math.abs(180 - d)} 度`);
  }
});

test('まっすぐな道の途中の短い横道: 県道35号 古賀市で「左折、すぐ右折」と言わない（DEC-059）', async () => {
  const { loadRegionChunks, toLonLat } = await import('../app/loader.js'), { planTrip } = await import('../app/trip.js'), { buildDriveSteps } = await import('../app/guidance.js'), { RoadGraph, DEFAULT_VEHICLE, DEFAULT_OPTIONS } = await import('../engine/index.js');
  const root = new URL('../', import.meta.url).href, fetchFn = async (u) => { try { return new Response(fs.readFileSync(new URL(u))); } catch { return new Response('', { status: 404 }); } };
  const pts = [{ lon: 130.48707, lat: 33.69142 }, { lon: 130.48387, lat: 33.71063 }], net = await loadRegionChunks(pts, { fetchFn, base: root });
  net.graph = new RoadGraph(net.area);
  const g = net.graph, coordsOf = (l, dir) => { const a = g.node(l.from), b = g.node(l.to), p = [[a.lon, a.lat], ...(l.shape || []).map((v) => toLonLat(net.origin ?? net.area.origin, v)), [b.lon, b.lat]]; return dir === 'r' ? p.reverse() : p; };
  for (const [a, b] of [pts, [...pts].reverse()]) {
    const { res } = planTrip(net, a, b, DEFAULT_VEHICLE, { ...DEFAULT_OPTIONS, tollPolicy: 'never', useExpressway: false }, { traffic: 'free' }), c = res.candidates.find((x) => x.id === 'recommended');
    const k = c.arcs.findIndex((x) => x.link.jog);
    assert.ok(k > 0, '印の付いた横道を通る');
    assert.deepEqual(buildDriveSteps(g, c, coordsOf).map((st) => st.kind), ['start', 'arrive']);
    // 印がなければ、曲がる案内が 2 つ出る。別の番号の道へ抜けるときも、これまでどおり案内する
    const plain = { ...c, arcs: c.arcs.map((x, i) => (i === k + 1 ? { ...x, link: { ...x.link, ref: '県道999号' } } : x)) };
    assert.equal(buildDriveSteps(g, plain, coordsOf).filter((st) => st.kind === 'turn').length, 2);
  }
});

test('横道を使って本当に曲がる所では、案内を残す（DEC-059 追記）', async () => {
  const { loadRegionChunks, toLonLat } = await import('../app/loader.js'), { planTrip } = await import('../app/trip.js'), { buildDriveSteps } = await import('../app/guidance.js'), { RoadGraph, DEFAULT_VEHICLE, DEFAULT_OPTIONS } = await import('../engine/index.js');
  const root = new URL('../', import.meta.url).href, fetchFn = async (u) => { try { return new Response(fs.readFileSync(new URL(u))); } catch { return new Response('', { status: 404 }); } };
  for (const [name, a, b, min] of [
    ['県道296号 安城市のかぎ形の交差点', [137.035634, 34.96025], [137.025146, 34.96115], 2],
    ['県道264号 仙台市、同じ番号の枝道へ曲がる', [140.85955, 38.28029], [140.85728, 38.2812], 1],
    ['県道25号 北九州市、反対の車線へ戻る', [130.957028, 33.809751], [130.956938, 33.809445], 1],
  ]) {
    const pts = [a, b].map(([lon, lat]) => ({ lon, lat })), net = await loadRegionChunks(pts, { fetchFn, base: root }), g = new RoadGraph(net.area);
    net.graph = g;
    const coordsOf = (l, dir) => { const u = g.node(l.from), v = g.node(l.to), p = [[u.lon, u.lat], ...(l.shape || []).map((w) => toLonLat(net.origin ?? net.area.origin, w)), [v.lon, v.lat]]; return dir === 'r' ? p.reverse() : p; };
    const { res } = planTrip(net, pts[0], pts[1], DEFAULT_VEHICLE, { ...DEFAULT_OPTIONS, tollPolicy: 'never', useExpressway: false }, { traffic: 'free' });
    const n = buildDriveSteps(g, res.candidates.find((x) => x.id === 'recommended'), coordsOf).filter((st) => st.kind === 'turn').length;
    assert.ok(n >= min, `${name}: 曲がる案内 ${n}`);
    if (/県道25号/.test(name)) assert.ok(buildDriveSteps(g, res.candidates.find((x) => x.id === 'recommended'), coordsOf).some((st) => st.maneuver === 'uturn-right'), '分離帯の広い道の折り返しも U ターンと言う');
  }
});

test('短い横道の通り抜けは、負荷でも直進と数える: 国道171号 伊丹市で「走りやすさ優先」が遠回りしない（DEC-060）', async () => {
  const { loadRegionChunks } = await import('../app/loader.js'), { planTrip } = await import('../app/trip.js'), { RoadGraph, drivenTurn, classifyTurn, DEFAULT_VEHICLE, DEFAULT_OPTIONS } = await import('../engine/index.js');
  const root = new URL('../', import.meta.url).href, fetchFn = async (u) => { try { return new Response(fs.readFileSync(new URL(u))); } catch { return new Response('', { status: 404 }); } };
  const pts = [{ lon: 135.43, lat: 34.7999 }, { lon: 135.385, lat: 34.764 }], net = await loadRegionChunks(pts, { fetchFn, base: root }), g = new RoadGraph(net.area);
  net.graph = g;
  // 大きい車（アルファード級）は、狭い道での曲がりの負荷が約 1.5 倍になる。標準の車だけで見ると気づけない
  const large = { ...DEFAULT_VEHICLE, id: 'large', lengthM: 4.995, widthM: 1.85, heightM: 1.945, minTurnRadiusM: 5.9 }, trip = (v, traffic) => planTrip(net, pts[0], pts[1], v, DEFAULT_OPTIONS, { traffic }).res;
  const pick = (res, id) => { const c = res.candidates.find((x) => x.id === id); return c.sameAs ? res.candidates.find((x) => x.id === c.sameAs) : c; };
  for (const v of [DEFAULT_VEHICLE, large]) for (const traffic of ['free', 'day', 'peak']) { const r = trip(v, traffic); assert.ok(pick(r, 'easy').distanceM < pick(r, 'recommended').distanceM * 1.3, `${v.id} ${traffic}: ${pick(r, 'easy').distanceM} m`); }
  const res = trip(DEFAULT_VEHICLE, 'peak'), of = (id) => pick(res, id);
  const { arcs } = of('recommended'), k = arcs.findIndex((a, i) => i > 0 && a.link.jog && Math.abs(classifyTurn(g, arcs[i - 1], a).angleDeg) >= 45);
  assert.ok(k > 0);
  assert.equal(drivenTurn(g, arcs[k - 1], arcs[k]).maneuver, 'straight');
  assert.equal(drivenTurn(g, arcs[k], arcs[k + 1]).maneuver, 'straight');
  // 印のない所は、これまでどおり
  for (let i = 1; i < arcs.length; i++) if (!arcs[i].link.jog && !arcs[i - 1].link.jog) assert.deepEqual(drivenTurn(g, arcs[i - 1], arcs[i]), classifyTurn(g, arcs[i - 1], arcs[i]));
});

test('番号のない公道の抜け: 夢洲を南から北へ、夢咲トンネルへ回らずに行ける（DEC-082）', async () => {
  const { loadRegionChunks } = await import('../app/loader.js'), { planTrip } = await import('../app/trip.js'), { RoadGraph, DEFAULT_VEHICLE, DEFAULT_OPTIONS } = await import('../engine/index.js');
  const root = new URL('../', import.meta.url).href, fetchFn = async (u) => { try { return new Response(fs.readFileSync(new URL(u))); } catch { return new Response('', { status: 404 }); } };
  const pts = [{ lat: 34.64847, lon: 135.39001 }, { lat: 34.7087, lon: 135.453 }], net = await loadRegionChunks(pts, { fetchFn, base: root });
  net.graph = new RoadGraph(net.area);
  const { res } = planTrip(net, pts[0], pts[1], DEFAULT_VEHICLE, { ...DEFAULT_OPTIONS, tollPolicy: 'never', useExpressway: false }, { traffic: 'free' }), m = res.candidates.find((c) => c.id === 'recommended').distanceM;
  assert.ok(m < 12500, `${Math.round(m)} m（足す前は 14.3 km）`);
});

test('上下に分かれた道: 国道423号 新御堂筋を、両方の向きとも逆走しない（DEC-084）', async () => {
  const { loadRegionChunks } = await import('../app/loader.js'), { planTrip } = await import('../app/trip.js'), { RoadGraph, DEFAULT_VEHICLE, DEFAULT_OPTIONS } = await import('../engine/index.js');
  const root = new URL('../', import.meta.url).href, fetchFn = async (u) => { try { return new Response(fs.readFileSync(new URL(u))); } catch { return new Response('', { status: 404 }); } };
  const pts = [{ lat: 34.765, lon: 135.497 }, { lat: 34.832, lon: 135.489 }], net = await loadRegionChunks(pts, { fetchFn, base: root });
  net.graph = new RoadGraph(net.area);
  for (const [a, b] of [pts, [...pts].reverse()]) {
    const { res } = planTrip(net, a, b, DEFAULT_VEHICLE, { ...DEFAULT_OPTIONS, tollPolicy: 'never', useExpressway: false }, { traffic: 'free' }), r = res.candidates.find((c) => c.id === 'recommended');
    // 34.803 より北は、上下が 1 本の中心線で描かれているので、両方向に走れてよい
    const la = new Map(net.area.nodes.map((n) => [n.id, n.lat])), two = r.arcs.filter((x) => /新御堂筋/.test(x.link.name ?? '') && !x.link.oneway && [x.from, x.to].every((n) => la.get(n) > 34.772 && la.get(n) < 34.803)).reduce((m, x) => m + x.link.lengthM, 0);
    assert.ok(two < 100, `上下の線が分かれた所で、両方向に走れる新御堂筋 ${Math.round(two)} m（直す前は、南向きに 2.2 km を逆走した）`);
    assert.ok(r.distanceM < 9500, `${Math.round(r.distanceM)} m`);
  }
});

test('本線と側道のつなぎ目: 国道423号 江坂から南へ、遠回りせずに行ける（DEC-085）', async () => {
  const { loadRegionChunks } = await import('../app/loader.js'), { planTrip } = await import('../app/trip.js'), { RoadGraph, DEFAULT_VEHICLE, DEFAULT_OPTIONS } = await import('../engine/index.js');
  const root = new URL('../', import.meta.url).href, fetchFn = async (u) => { try { return new Response(fs.readFileSync(new URL(u))); } catch { return new Response('', { status: 404 }); } };
  // [出発地, 目的地, 長さの上限 m]。直す前は 9.0 km と 13.9〜16.9 km。2 つめは、両端とも北向きの本線の上なので、折り返す分だけ長い
  for (const [a, b, max] of [[[34.7773, 135.4960], [34.7830, 135.4972], 3500], [[34.7586, 135.4969], [34.7300, 135.4985], 10000]]) {
    const pts = [a, b].map(([lat, lon]) => ({ lat, lon })), net = await loadRegionChunks(pts, { fetchFn, base: root });
    net.graph = new RoadGraph(net.area);
    const r = planTrip(net, ...pts, DEFAULT_VEHICLE, { ...DEFAULT_OPTIONS, tollPolicy: 'never', useExpressway: false }, { traffic: 'free' }).res.candidates.find((c) => c.id === 'recommended');
    assert.ok(r.distanceM < max, `${a} → ${b} が ${Math.round(r.distanceM)} m`);
  }
});

test('国道・県道を、走る向きにそのまま進める（DEC-088）', async () => {
  const { loadRegionChunks } = await import('../app/loader.js'), { planTrip } = await import('../app/trip.js'), { RoadGraph, DEFAULT_VEHICLE, DEFAULT_OPTIONS } = await import('../engine/index.js');
  const root = new URL('../', import.meta.url).href, fetchFn = async (u) => { try { return new Response(fs.readFileSync(new URL(u))); } catch { return new Response('', { status: 404 }); } };
  for (const [name, a, b, max] of [ // 直す前は順に 2.1・2.5・1.7・7.7・3.4 km
    ['国道41号 名古屋', [35.23719, 136.90926], [35.25231, 136.90768], 1900],
    ['国道24号 久御山', [34.84646, 135.78545], [34.8464, 135.7703], 1550],
    ['国道230号 札幌', [42.96855, 141.17018], [42.96949, 141.18651], 1620],
    ['都道308号 葛西', [35.65677, 139.8512], [35.64685, 139.85623], 1700],
    ['都道316号 品川', [35.61247, 139.75278], [35.62184, 139.75364], 1200],
    ['県道12号 前原富士線', [33.48843, 130.1779], [33.48308, 130.18336], 1600], // 前の版は 3.9 km
  ]) {
    const pts = [a, b].map(([lat, lon]) => ({ lat, lon })), net = await loadRegionChunks(pts, { fetchFn, base: root });
    net.graph = new RoadGraph(net.area);
    const r = planTrip(net, ...pts, DEFAULT_VEHICLE, { ...DEFAULT_OPTIONS, tollPolicy: 'never', useExpressway: false }, { traffic: 'free' }).res.candidates.find((c) => c.id === 'recommended');
    assert.ok(r.distanceM < max, `${name} が ${Math.round(r.distanceM)} m`);
  }
});
