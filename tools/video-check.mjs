// 車載動画の区間ごとに、見積もりの時間・経路の一致を比べる（DEC-037）。
// 使い方: node --max-old-space-size=6500 tools/video-check.mjs [--shard 0/2] [--only 動画 ID,…] [--out x.json]
// 動画が通った道だけの道路網（その道から 60 m 以内）で道なりの経路を作り、空いている・昼間・朝夕の時間を出す。あわせて、アプリが自分で選ぶ速い経路が同じ道を通るかも見る
import fs from 'node:fs';
import zlib from 'node:zlib';
import { readChunk } from './chunk-io.mjs';
import { applyExpressway } from '../prep/expressway.js';
import { sanitizeNetwork } from '../prep/sanity.js';
import { largestComponent } from '../prep/gsi-rdcl.js';
import { applyTraffic } from '../prep/traffic.js';
import { RoadGraph, DEFAULT_VEHICLE, DEFAULT_OPTIONS, PARAMS } from '../engine/index.js';
import { prepare, search, summarize } from '../engine/router.js';
import { linkTimeS, resolveWidth } from '../engine/scoring.js';
import { DIR, F, EVAL } from './region.mjs';
import { featuresOf } from './road-features.mjs';

const arg = (k, d = null) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const [si, sn] = arg('--shard', '0/1').split('/').map(Number), only = arg('--only')?.split(',');
const index = JSON.parse(fs.readFileSync(`${DIR}/index.json`)), gz = (f) => JSON.parse(zlib.gunzipSync(fs.readFileSync(f)));
const hw = gz(F('expressway.json.gz')), traffic = gz(F('traffic.json.gz'));
const n2 = 2 ** index.mainZ, tile = (lon, lat) => { const r = (lat * Math.PI) / 180; return [Math.floor(((lon + 180) / 360) * n2), Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n2)]; };
const KX = 111320 * Math.cos((index.origin[1] * Math.PI) / 180), xy = ([lon, lat]) => [(lon - index.origin[0]) * KX, (lat - index.origin[1]) * 111320];
const have = new Set(index.main), LAM = { lambdaLoad: 0, lambdaYen: 0 };
const testOf = (road) => { if (road[0] === 'h' || road[0] === '@') { const re = new RegExp(road.slice(1)); return (l) => re.test((l.name ?? '').normalize('NFKC')); } const re = new RegExp(`${road[0] === 'n' ? '国道' : '[都道府県]道'}${road.slice(1)}号`); return (l) => re.test(l.ref ?? ''); };

/** 動画の点を囲む幹線の区画を読む（点と点の間は 1 区画ふくらませる） */
function load(pts) {
  const keys = new Set();
  pts.forEach((p, i) => { const q = pts[Math.max(0, i - 1)], n = Math.max(1, Math.ceil(Math.hypot(p[0] - q[0], p[1] - q[1]) / 0.02)); for (let k = 0; k <= n; k++) { const [x, y] = tile(q[0] + ((p[0] - q[0]) * k) / n, q[1] + ((p[1] - q[1]) * k) / n); for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (have.has(`${x + a}-${y + b}`)) keys.add(`${x + a}-${y + b}`); } });
  const nodes = new Map(), links = new Map();
  let bb = [999, 999, -999, -999];
  for (const k of keys) {
    const c = readChunk(`${DIR}/m/${k}.json.gz`), [x, y] = k.split('-').map(Number), lat = (v) => (180 / Math.PI) * Math.atan(Math.sinh(Math.PI * (1 - (2 * v) / n2)));
    bb = [Math.min(bb[0], (x / n2) * 360 - 180), Math.min(bb[1], lat(y + 1)), Math.max(bb[2], ((x + 1) / n2) * 360 - 180), Math.max(bb[3], lat(y))];
    for (const nd of c.nodes) if (!nodes.has(nd.id) || nd.signal) nodes.set(nd.id, nd);
    for (const l of c.links) links.set(l.id, l);
  }
  applyExpressway(nodes, links, hw, bb);
  sanitizeNetwork(nodes, links);
  return largestComponent({ meta: {}, nodes: [...nodes.values()], links: [...links.values()] });
}
/** その道と、その道から 60 m 以内の道だけにする（番号の抜けた区間・側道をつなぐ） */
function along(area, test) {
  const by = new Map(area.nodes.map((n) => [n.id, n])), g = new Set(), C = 60;
  for (const l of area.links) if (test(l)) { const A = by.get(l.from), B = by.get(l.to), p = [[A.x, A.y], ...(l.shape || []), [B.x, B.y]]; for (let i = 1; i < p.length; i++) { const m = Math.max(1, Math.ceil(Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]) / 40)); for (let k = 0; k <= m; k++) { const x = Math.round((p[i - 1][0] + ((p[i][0] - p[i - 1][0]) * k) / m) / C), y = Math.round((p[i - 1][1] + ((p[i][1] - p[i - 1][1]) * k) / m) / C); for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) g.add((x + a) * 1e6 + y + b); } } }
  const inn = (id) => { const n = by.get(id); return g.has(Math.round(n.x / C) * 1e6 + Math.round(n.y / C)); };
  return { ...area, links: area.links.filter((l) => test(l) || (inn(l.from) && inn(l.to) && l.lengthM < 400)) };
}
const near = (nodes, at, r, k) => { const [x, y] = xy(at); return nodes.map((n) => [Math.hypot(n.x - x, n.y - y), n]).filter((d) => d[0] <= r).sort((a, b) => a[0] - b[0]).slice(0, k).map((d) => d[1]); };

const rows = [];
const { videos } = JSON.parse(fs.readFileSync(EVAL.points));
for (const v of videos.filter((v, i) => (only ? only.includes(v.id) : i % sn === si))) {
  if (v.pts.length < 2) continue;
  const isHw = v.road[0] === 'h', test = testOf(v.road), base = load(v.pts.flatMap((p) => p.at.slice(0, isHw ? 1 : 9)));
  // 高速は IC の名前が県外にもあるので、その高速の線から 1.2 km 以内の点だけ使う
  const own = along(base, isHw ? (l) => test(l) && (l.roadClass === 'expressway' || l.roadClass === 'motorway') : test), onRoad = new Set(own.links.filter(test).flatMap((l) => [l.from, l.to])), cand = own.nodes.filter((n) => onRoad.has(n.id));
  own.nodes = own.nodes.filter((n) => own.links.length);
  const g = new RoadGraph({ ...own, nodes: base.nodes }), ctx = prepare(g, DEFAULT_VEHICLE, { ...DEFAULT_OPTIONS, narrowPolicy: 'standard' }, PARAMS), G = isHw ? null : new RoadGraph(base), CTX = G && prepare(G, DEFAULT_VEHICLE, { ...DEFAULT_OPTIONS, useExpressway: false, tollPolicy: 'never' }, PARAMS);
  const P = v.pts.map((p) => ({ ...p, nodes: [...new Set(p.at.flatMap((a) => near(cand, a, isHw ? 300 : 250, isHw ? 2 : 3)))] })).filter((p) => p.nodes.length);
  const G0 = (id) => (G ?? g).node(id), legs = [];
  for (let i = 1; i < P.length; i++) {
    const a = P[i - 1], b = P[i];
    let best = null;
    for (const s of a.nodes) for (const e of b.nodes) { if (s.id === e.id) continue; const arcs = search(ctx, s.id, e.id, LAM); if (!arcs) continue; const r = summarize(ctx, arcs); (best ??= []).push({ r, s, e, m: r.distanceM }); if (!isHw) break; }
    // 上下別の線が離れている所では、近い 3 点がどれも反対向きの線のことがある。250 m 以内の点を広く試す
    if (!best && !isHw) {
      const wide = (p) => [...new Set(p.at.flatMap((q) => near(cand, q, 250, 14)))];
      for (const s of wide(a)) for (const e of wide(b)) { if (s.id === e.id || (best && best.length >= 6)) continue; const arcs = search(ctx, s.id, e.id, LAM); if (!arcs) continue; const r = summarize(ctx, arcs); (best ??= []).push({ r, s, e, m: r.distanceM }); break; }
    }
    // 番号が別の国道と重なる区間は、その道の番号だけではつながらないことがある。アプリの経路が直線の 1.35 倍までなら、それで代える
    let loose = false;
    if (!best && CTX) { const s = a.nodes[0], e = b.nodes[0], arcs = s.id !== e.id && search(CTX, s.id, e.id, LAM), r = arcs && summarize(CTX, arcs); if (r && r.distanceM < 1.35 * Math.hypot(s.x - e.x, s.y - e.y) + 300) { best = [{ r, s, e, m: r.distanceM }]; loose = true; } }
    if (!best && process.argv.includes('--gaps') && !isHw) {
      // 行けるところまで進んだ点と、戻る向きに行けるところまでの点。その間に切れ目がある
      const reach = (from, back) => { const seen = new Set([from]), q = [from]; const inn = new Map(); if (back) for (const [, as] of g.out) for (const x of as) (inn.get(x.to) ?? inn.set(x.to, []).get(x.to)).push(x); while (q.length) { const n = q.pop(); for (const x of (back ? inn.get(n) : g.out.get(n)) ?? []) { const t = back ? x.from : x.to; if (!seen.has(t) && ctx.pass.get(x.link.id)) { seen.add(t); q.push(t); } } } return [...seen].map((id) => g.node(id)); };
      const F = reach(a.nodes[0].id), B = reach(b.nodes[0].id, true); let m = [1e9]; for (const x of F) if (onRoad.has(x.id)) for (const y of B) if (onRoad.has(y.id)) { const d = Math.hypot(x.x - y.x, x.y - y.y); if (d < m[0]) m = [d, x, y]; }
      const arcs = search(CTX, a.nodes[0].id, b.nodes[0].id, LAM), L0 = Math.hypot(a.nodes[0].x - b.nodes[0].x, a.nodes[0].y - b.nodes[0].y);
      const bl = m[1] && own.links.filter((l) => test(l) && !ctx.pass.get(l.id) && [l.from, l.to].some((id) => [m[1], m[2]].some((n) => Math.hypot(g.node(id).x - n.x, g.node(id).y - n.y) < 150))).slice(0, 3).map((l) => `${l.name} ${l.lengthM}m ${JSON.stringify(l.restrictions ?? {})} ${JSON.stringify(l.widthRange?.label ?? l.widths?.[0]?.valueM ?? '')}`);
      console.log('切れ目', v.id, v.road, a.name, '→', b.name, `直線 ${(L0 / 1000).toFixed(1)} km・アプリ ${arcs ? (arcs.reduce((s, x) => s + x.link.lengthM, 0) / 1000).toFixed(1) : '—'} km`, `進めた点 ${F.length}・戻れた点 ${B.length}`, m[1] ? `すき間 ${Math.round(m[0])} m ${m[1].lat.toFixed(5)},${m[1].lon.toFixed(5)} → ${m[2].lat.toFixed(5)},${m[2].lon.toFixed(5)}` : '', bl?.join(' / '));
    }
    if (!best) {
      const s = a.nodes[0], e = b.nodes[0], arcs = CTX && s.id !== e.id && search(CTX, s.id, e.id, LAM), r = arcs && summarize(CTX, arcs);
      legs.push({ from: a.name, to: b.name, sec: b.t - a.t, fail: '道なりの経路なし', at: [[s.lon, s.lat], [e.lon, e.lat]].map((q) => q.map((x) => +x.toFixed(5))), areas: [a.area, b.area], lineM: Math.round(Math.hypot(s.x - e.x, s.y - e.y)), appM: r ? Math.round(r.distanceM) : null });
      continue;
    }
    best.sort((x, y) => x.m - y.m);
    if (isHw && best[0].m > 1.6 * Math.hypot(best[0].s.x - best[0].e.x, best[0].s.y - best[0].e.y) + 1500) { legs.push({ from: a.name, to: b.name, sec: b.t - a.t, fail: '同じ向きの線が見つからない', at: [a.at[0], b.at[0]] }); continue; }
    const c = best[0], links = c.r.arcs.map((x) => x.link), line = Math.hypot(c.s.x - c.e.x, c.s.y - c.e.y);
    const mine = CTX && search(CTX, c.s.id, c.e.id, LAM), set = new Set(links.map((l) => l.id));
    const sig = c.r.arcs.reduce((s, x) => s + (base.nodes && G0(x.to).signal ? G0(x.to).signalShare ?? 1 : 0), 0), leg = {
      ...(loose ? { loose: true } : {}),
      from: a.name, to: b.name, areas: [a.area, b.area], sec: b.t - a.t, m: Math.round(c.m), lineM: Math.round(line), free: Math.round(c.r.timeS), sig: +sig.toFixed(1), at: [[+c.s.lon.toFixed(5), +c.s.lat.toFixed(5)], [+c.e.lon.toFixed(5), +c.e.lat.toFixed(5)]],
      own: +(links.filter(test).reduce((s, l) => s + l.lengthM, 0) / c.m).toFixed(2), narrowM: Math.round(c.r.narrowM), driveS: Math.round(links.reduce((s, l) => s + linkTimeS(l), 0)),
      limit: Math.round(links.reduce((s, l) => s + (l.speedLimitKmh ?? 0) * l.lengthM, 0) / Math.max(1, links.reduce((s, l) => s + (l.speedLimitKmh ? l.lengthM : 0), 0))), curveM: Math.round(links.filter((l) => (l.curveRadiusM ?? 1e9) < 150).reduce((s, l) => s + l.lengthM, 0)), lanes4: +(links.filter((l) => l.laneCount >= 4 || (l.oneway && l.laneCount >= 2)).reduce((s, l) => s + l.lengthM, 0) / c.m).toFixed(2),
      ...(mine ? { mineS: Math.round(summarize(CTX, mine).timeS), mineM: Math.round(mine.reduce((s, x) => s + x.link.lengthM, 0)), same: +(mine.filter((x) => set.has(x.link.id)).reduce((s, x) => s + x.link.lengthM, 0) / mine.reduce((s, x) => s + x.link.lengthM, 0)).toFixed(2) } : {}) };
    leg.feat = featuresOf(links, G0, index.origin, traffic, (l) => resolveWidth(l, DEFAULT_VEHICLE).level >= 3);
    leg.links = links; legs.push(leg);
  }
  const all = { ...base, links: [...new Set(legs.flatMap((l) => l.links ?? []))] };
  for (const period of ['day', 'peak']) { applyTraffic(all, index.origin, traffic, period); for (const l of legs) if (l.links) l[period] = Math.round(l.free + l.links.reduce((s, x) => s + (x.trafficS ?? 0), 0)); }
  applyTraffic(all, index.origin, traffic, 'free');
  for (const l of legs) { delete l.links; if (v.wait) l.wait = v.wait; }
  rows.push({ id: v.id, author: v.author, road: v.road, legs });
  const ok = legs.filter((l) => !l.fail), T = (k) => ok.reduce((s, l) => s + l[k], 0);
  console.log(v.id, v.author, v.road, `区間 ${ok.length}（失敗 ${legs.length - ok.length}）`, `${(T('m') / 1000).toFixed(0)} km 動画 ${(T('sec') / 60).toFixed(0)} 分`, `空 ${(T('free') / T('sec')).toFixed(2)} 昼 ${(T('day') / T('sec')).toFixed(2)} 朝夕 ${(T('peak') / T('sec')).toFixed(2)}`, `同じ道 ${(ok.reduce((s, l) => s + (l.same ?? 1) * l.m, 0) / T('m')).toFixed(2)}`);
}
if (arg('--out')) fs.writeFileSync(arg('--out'), JSON.stringify(rows));
