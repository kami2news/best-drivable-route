// Flutter 版の都市圏の読み込み（flutter/lib/region/）が、ページ版と同じ道路網・同じ経路になるかを確かめる見本を作る。
//   node tools/export-region-golden.mjs            flutter/test/fixtures/region-golden.json（リポジトリには入れない。道路データが変わるたびに変わるため）
//   node tools/export-region-golden.mjs --dump 名前 その組の道路網を 1 行 1 区間で /tmp/region-js.txt に書く（食い違いを調べるとき）
import fs from 'node:fs';
import { loadRegionChunks } from '../app/loader.js';
import { planTrip } from '../app/trip.js';
import { loadServiceAreas } from '../app/serviceareas.js';
import { RoadGraph, DEFAULT_VEHICLE, buildGuidance } from '../engine/index.js';
import { buildDriveModel, driveState, nextVoice, subText } from '../app/guidance.js';
import { loadStops, classifyStops } from '../app/stops.js';
import { loadExits, nameExits } from '../app/exits.js';
import { toLonLat } from '../app/loader.js';
import { bestOrder, darkDrive, legsOf, timetable, tradeoff } from '../app/plan.js';
import { resolveWidth } from '../engine/scoring.js';
import { VEHICLE_SPECS, specToVehicle } from '../data/vehicles.js';

const ALPHARD = specToVehicle(VEHICLE_SPECS.find((s) => s.id === 'toyota-alphard'));
// [名前, 出発地, 目的地, 混雑, 経路の設定, 寄る所]。寄る所を文字で書くと、その名前のサービスエリア。3 つめの 0 は「通るだけ」
const CASES = [
  ['札幌駅→小樽駅', [141.3508, 43.0686], [140.9936, 43.1975], 'day'],
  ['札幌 円山→白石', [141.3180, 43.0550], [141.4040, 43.0480], 'peak'],
  ['仙台駅→石巻駅', [140.8824, 38.2602], [141.3025, 38.4345], 'day'],
  ['旭区→二俣川', [139.5455, 35.4745], [139.5323, 35.4633], 'free', { departAt: '07:30' }],
  ['札幌 東苗穂（着くころに通学路）', [141.39878, 43.07945], [141.37349, 43.07574], 'free', { departAt: '07:58' }],
  ['札幌 東苗穂（50 分いたあとに通学路）', [141.39878, 43.07945], [141.37349, 43.07574], 'free', { departAt: '07:08' }, [[141.3975, 43.0791, 50]]],
  ['仙台 八木山（朝の規制の前）', [140.850, 38.224], [140.860, 38.222], 'free', { departAt: '06:58' }],
  ['鶴ヶ峰→海ほたる', [139.5455, 35.4745], [139.8755, 35.4640], 'day'],
  ['箱根湯本→芦ノ湖', [139.1055, 35.2330], [139.0265, 35.2005], 'free'],
  ['草津→渋峠（冬期閉鎖）', [138.5965, 36.6225], [138.5344, 36.6664], 'free'],
  ['名古屋駅→岡崎', [136.8816, 35.1709], [137.1640, 34.9540], 'day'],
  ['大阪駅→奈良（有料なし）', [135.4959, 34.7025], [135.8280, 34.6810], 'day', { tollPolicy: 'never' }],
  ['京都駅→伏見', [135.7588, 34.9858], [135.7720, 34.9360], 'peak'],
  ['博多駅→久留米', [130.4207, 33.5902], [130.5080, 33.3190], 'day'],
  ['名古屋駅→大阪駅（都市圏またぎ）', [136.8816, 35.1709], [135.4959, 34.7025], 'day'],
  ['札幌駅→円山→手稲→小樽駅（寄る所 2 つ）', [141.3508, 43.0686], [140.9936, 43.1975], 'day', {}, [[141.3180, 43.0550], [141.2450, 43.1220]]],
  ['鶴ヶ峰→海老名SA→御殿場', [139.5455, 35.4745], [138.9350, 35.3000], 'day', {}, ['海老名SA']],
  ['鶴ヶ峰→和田町（通るだけ）→二俣川→横浜駅（順番の比べ）', [139.5455, 35.4745], [139.6225, 35.4660], 'day', {}, [[139.5860, 35.4670, 0], [139.5323, 35.4633], [139.5990, 35.4480]]],
  ['御殿場→海ほたる→海老名SA', [138.9350, 35.3000], '海老名SA', 'day', {}, [[139.8755, 35.4640]]],
];
const DATE = '2026-12-30T10:00:00+09:00';

const n = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 100) : '');
const s = (v) => (v === undefined || v === null ? '' : String(v));
const b = (v) => (v === true ? 1 : 0);
/** 比べる項目。flutter/test/region_test.dart の同じ名前の一覧と順番をそろえる */
const LINK = {
  つながり: (l) => [l.from, l.to, b(l.oneway)],
  種別と名前: (l) => [l.roadClass, s(l.name), s(l.ref), b(l.residential), b(l.ramp), b(l.expressway)],
  長さと速さ: (l) => [n(l.lengthM), n(l.speedKmh), n(l.speedLimitKmh), n(l.delayS)],
  幅: (l) => [(l.widths ?? []).map((w) => n(w.valueM)).join('/'), n(l.widthRange?.minM), n(l.widthRange?.maxM), s(l.confidence)],
  形: (l) => [(l.shape ?? []).length, ...(l.shape ?? []).flat().map((v) => Math.round(v * 10)), n(l.curveRadiusM), n(l.gradePct)],
  料金: (l) => [b(l.tollRoad), s(l.tollSys)],
  規制: (l) => [b(l.restrictions?.noEntry), (l.regulations ?? []).length, (l.timeRules ?? []).length, s(l.seasonal)],
  大きさの制限: (l) => [n(l.restrictions?.maxWidthM), n(l.restrictions?.maxHeightM), n(l.restrictions?.maxLengthM)],
  横道の印: (l) => [b(l.jog)],
  混雑: (l) => [n(l.trafficS)],
};
const NODE = { 交差点: (x) => [n(x.x), n(x.y), s(x.name), b(x.signal), n(x.signalShare), b(x.hw)] };
const fnv = (t) => { let h = 0x811c9dc5; for (let i = 0; i < t.length; i++) h = Math.imul(h ^ t.charCodeAt(i), 16777619); return h >>> 0; };
const sum = (rows, f) => rows.reduce((a, x) => (a + fnv([x.id, ...f(x)].join('|'))) % 4294967296, 0);

const fetchFn = async (u) => { try { return new Response(fs.readFileSync(new URL(u))); } catch { return new Response('', { status: 404 }); } };
const dump = process.argv.indexOf('--dump');
const BASE = new URL('../', import.meta.url).href;
/** 走行中の案内: 案内地点・注意と、25 m ずつ進んだときに声にする文（flutter/lib/guide/） */
async function drive(net, route, vehicle) {
  const g = net.graph, coordsOf = (l, dir) => { const A = g.node(l.from), B = g.node(l.to), p = [[A.lon, A.lat], ...(l.shape || []).map((xy) => toLonLat(net.origin, xy)), [B.lon, B.lat]]; return dir === 'f' ? p : p.reverse(); };
  route.viaNames = ['寄る所い', '寄る所ろ'];
  const model = buildDriveModel(g, route, null, coordsOf, vehicle);
  const before = model.steps.map((x) => x.text);
  classifyStops(model, g, coordsOf, await loadStops(BASE, model.line, fetchFn));
  nameExits(model.steps, await loadExits(BASE, fetchFn));
  const spoken = new Set(), voices = [];
  for (let a = 0; a < model.totalM; a += 25) { const t = nextVoice(driveState(model, a), spoken, { speedKmh: model.linksAlong.find((x) => x.at1 >= a)?.link.speedKmh ?? 40, now: '07:40' }); if (t) voices.push(`${a}:${t}`); }
  return { totalM: model.totalM, before, steps: model.steps.map((x) => [x.kind, x.maneuver, Math.round(x.at), x.text, subText(x), x.merged ? 1 : 0]), hazards: model.hazards.map((h) => [h.kind, Math.round(h.at0), Math.round(h.at1), h.mine ?? null, !!h.voice, !!h.hidden]), voices };
}
/** 行程の時刻・夜の運転・順番の比べ（flutter/lib/guide/plan.dart） */
async function plan(net, trip, vehicle, vias, to) {
  const c = trip.res.candidates[0], legs = legsOf(net.graph, c, trip.nodes, (l) => resolveWidth(l, vehicle).level), sum = (x) => ({ order: x.order, timeS: x.timeS, narrowM: x.narrowM, rights: x.rights, yen: x.yen, cost: x.cost });
  const tables = [['depart', '2027-01-12T15:40:00+09:00'], ['arrive', '2027-06-20T19:30:00+09:00'], ['depart', '2027-03-01T05:00:00+09:00']].map(([kind, at]) => {
    const tt = timetable(legs, vias.map((v) => v.stayMin), { kind, at: new Date(at) }), x = darkDrive(tt, to.lat, to.lon);
    return { kind, at, start: +tt.start, end: +tt.end, rows: tt.rows.map((r) => [r.arrive ? +r.arrive : null, r.leave ? +r.leave : null]), darkMin: x.darkMin, from: x.from ? +x.from.at : null, sunset: +x.sunset, earlierMin: x.earlierMin };
  });
  const o = vias.length > 1 ? await bestOrder(net, trip) : null, as = (x) => ({ timeS: x.timeS, tollYen: x.yen, narrowM: x.narrowM, rightTurns: x.rights, unsignalRight: 0 });
  return { legs: legs.map((l) => [l.timeS, l.distanceM, l.narrowM, l.rights]), tables, order: o && { best: sum(o.best), current: sum(o.current), count: o.count, text: tradeoff(as(o.best), as(o.current)).text.replaceAll('\u00a0', ' ') } };
}
const areas = await loadServiceAreas(new URL('../', import.meta.url).href, fetchFn);
const spot = (p) => { if (typeof p !== 'string') return { lon: p[0], lat: p[1], ...(p.length > 2 ? { stayMin: p[2] } : {}) }; const a = areas.find((x) => x[2] === p); return { lon: a[0], lat: a[1], label: p, sides: a[4] }; };
const one = async ([name, from, to, traffic, options = {}, via = []]) => {
  const vias = via.map(spot).map((v) => ({ stayMin: 20, ...v })), points = [spot(from), ...vias, spot(to)], t0 = performance.now();
  const net = await loadRegionChunks(points, { fetchFn, base: new URL('../', import.meta.url).href, date: new Date(DATE) });
  net.graph = new RoadGraph(net.area); net.areas = areas;
  const t1 = performance.now(), routes = [];
  for (const [car, vehicle] of [['freed', DEFAULT_VEHICLE], ['alphard', ALPHARD]]) {
    const trip = planTrip(net, points[0], points.at(-1), vehicle, options, { traffic, vias }), { res, nodes } = trip;
    const rec = res.candidates?.[0];
    routes.push({ car, vehicle, plan: rec ? await plan(net, trip, vehicle, vias, points.at(-1)) : null, drive: rec ? await drive(net, rec, vehicle) : null, stops: nodes, ok: res.ok, candidates: (res.candidates ?? []).map((c) => ({ id: c.id, signature: c.signature, distanceM: c.distanceM, timeS: c.timeS, load: c.load, tollYen: c.tollYen, legStarts: c.legStarts, steps: vias.length ? null : buildGuidance(net.graph, c).map((x) => x.text) })) });
  }
  if (dump > 0) fs.writeFileSync('/tmp/region-js.txt', net.area.links.map((l) => [l.id, ...Object.values(LINK).flatMap((f) => f(l))].join('|')).sort().join('\n'));
  console.log(name, net.area.links.length, `読み込み ${Math.round(t1 - t0)} ms・経路 ${Math.round(performance.now() - t1)} ms`);
  return { name, points, traffic, options, date: DATE, nodes: net.area.nodes.length, links: net.area.links.length, origin: net.origin, closures: net.closures.map((c) => c.name).sort(),
    sums: Object.fromEntries([...Object.entries(LINK).map(([k, f]) => [k, sum(net.area.links, f)]), ...Object.entries(NODE).map(([k, f]) => [k, sum(net.area.nodes, f)])]), routes };
};
const out = [];
for (const c of CASES) if (dump < 0 || c[0] === process.argv[dump + 1]) out.push(await one(c));
if (dump < 0) { fs.writeFileSync(new URL('../flutter/test/fixtures/region-golden.json', import.meta.url), JSON.stringify(out)); console.log(`${out.length} 組の見本を書き出しました`); }
