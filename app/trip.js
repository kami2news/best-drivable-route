// 出発地・目的地を道路網に付けて、経路を計算する（DEC-033）。画面（live.js）と点検の道具（tools/）が同じものを使う。
//  - その車の幅・設定で行き来できる道の上の交差点を選ぶ（幅 1.6 m の路地の奥などを選んで「経路なし」になるのを防ぐ）
//  - 海ほたるのような高速道路の施設: 近くに一般道がなく、高速道路の連絡路の端（構内の入口・出口）が近くにあれば、そこまで・そこからの経路にする
import { checkPassable, DEFAULT_OPTIONS } from '../engine/index.js';
import { planSteps, pathSteps, prepare, stopIn, stopOut } from '../engine/router.js';
import { timeRuleWithin, linkTimeS } from '../engine/scoring.js';
import { PARAMS } from '../engine/params.js';
import { applyTraffic } from '../prep/traffic.js';
import { markCore, nearestNode } from './loader.js';
import { areaOf, areaSides } from './serviceareas.js';

const FACILITY_M = 500; // 施設の構内の入口を探す範囲
const FAR_M = 350; // 一般道がこれより遠いときだけ、施設とみる

/** 高速道路の施設（SA・PA）の構内の入口（to）・出口（from）の候補。近い順に 3 つまで */
export function facilityNodes(graph, origin, { lon, lat }, role) {
  const mLon = 111320 * Math.cos((origin[1] * Math.PI) / 180), x = (lon - origin[0]) * mLon, y = (lat - origin[1]) * 111320;
  if (!graph._inn) { graph._inn = new Map(); for (const as of graph.out.values()) for (const a of as) graph._inn.set(a.to, (graph._inn.get(a.to) || 0) + 1); }
  const out = [];
  for (const n of graph.nodes.values()) {
    if (!n.hw) continue;
    const d = Math.hypot(n.x - x, n.y - y);
    if (d > FACILITY_M) continue;
    const o = graph.out.get(n.id).length, i = graph._inn.get(n.id) || 0;
    if (role === 'to' ? i > 0 && o === 0 : o > 0 && i === 0) out.push({ node: n, distM: d, facility: true });
  }
  return out.sort((a, b) => a.distM - b.distM).slice(0, 3);
}

/** 1 区間だけの経路（おすすめの重み） */
function findPathCached(ctx, stops, cache) { const g = pathSteps(ctx, stops, PARAMS.profiles.recommended, { cache }); let r; do r = g.next(); while (!r.done); return r.value; }

/**
 * @param net loadRegionChunks の結果＋ graph
 * @param opt.onExpressway 高速道路を走っている間の探し直し（いまの位置を高速道路の上に付ける）
 * @param opt.vias 寄る所（順番どおり。DEC-036）
 * @param opt.traffic 混雑の見込み: 'free'（空いている）・'day'（昼間）・'peak'（朝夕）
 * @returns {{res, snap:{from, to}, facility:boolean}}
 */
export function planTrip(net, from, to, vehicle, options = {}, { onExpressway = false, traffic = 'free', vias = [] } = {}) {
  const g = tripSteps(net, from, to, vehicle, options, { onExpressway, traffic, vias });
  let r; do r = g.next(); while (!r.done);
  return r.value;
}

/** planTrip の途中経過つき。1 区間ごとに onStep を待つので、画面が固まらず、進み具合を描ける（DEC-036） */
export async function planTripAsync(net, from, to, vehicle, options, opt, onStep) {
  const g = tripSteps(net, from, to, vehicle, options, opt);
  let r = g.next();
  while (!r.done) { await onStep(r.value); r = g.next(); }
  return r.value;
}

function* tripSteps(net, from, to, vehicle, options, opt = {}) {
  const trip = yield* tripOnce(net, from, to, vehicle, options, opt);
  if (trip.res.ok || !options.departAt) return trip;
  // 出発地・目的地の前の道が、着くころに規制で通れない: その時間も通れる、いちばん近い交差点に付け直して 1 回だけ計算し直す（DEC-079）
  const d = [from, ...(opt.vias ?? []), to].reduce((s, p, i, a) => s + (i ? Math.hypot((p.lon - a[i - 1].lon) * 90600, (p.lat - a[i - 1].lat) * 111320) : 0), 0), lateS = (d / 1000) * 240 + 900 + (opt.vias ?? []).reduce((s, v) => s + (v.stayMin ?? 0) * 60, 0);
  const again = trip.res.timeShut ? yield* tripOnce(net, from, to, vehicle, options, { ...opt, shutS: lateS }) : trip;
  if (again.res.ok) return again;
  if (again.nodes.every((n) => n === again.nodes[0])) { // 近くの道が規制で通れず、同じ交差点に付いた
    const rule = timedNear(net, [from, to], options.departAt, lateS);
    if (rule) again.res.message = `出発地と目的地の近くの道が、時間帯の規制で通れません（${rule}）。出発の時刻を変えてください。`;
  }
  return again;
}

/** 地点の 150 m 以内にある、効いている時間帯の通行止め */
function timedNear(net, points, departAt, toS) {
  const mLon = 111320 * Math.cos((net.origin[1] * Math.PI) / 180);
  for (const p of points) { const x = (p.lon - net.origin[0]) * mLon, y = (p.lat - net.origin[1]) * 111320; for (const l of net.area.links) { if (!l.timeRules?.length) continue; const n = net.graph.node(l.from), m = net.graph.node(l.to); if (Math.min(Math.hypot(n.x - x, n.y - y), Math.hypot(m.x - x, m.y - y)) > 150) continue; const r = l.timeRules.find((q) => q.kind === 'closed' && timeRuleWithin(q, departAt, 0, toS)); if (r) return r.label; } }
  return null;
}

function* tripOnce(net, from, to, vehicle, options, { onExpressway = false, traffic = 'free', vias = [], shutS = 0 } = {}) {
  const opts = { ...DEFAULT_OPTIONS, ...options }, key = [vehicle.widthM, vehicle.heightM, vehicle.lengthM, JSON.stringify(options), shutS].join();
  // 規制の時間に通れない道の上の交差点には付けない（shutS: 着くころまでに始まる規制も避ける）
  if (net.coreKey !== key) { markCore(net.area, (l) => checkPassable(l, vehicle, opts).passable && !(shutS && l.timeRules?.some((r) => r.kind === 'closed' && timeRuleWithin(r, opts.departAt, 0, shutS)))); net.coreKey = key; }
  // 道の区画は前の計算と共有しているので、初めてのときも当て直す（前の混雑の見込みが残るのを防ぐ）
  if (net.trafficPeriod !== traffic) { applyTraffic(net.area, net.origin, net.traffic, traffic); net.trafficPeriod = traffic; }
  // 出発地・目的地が、冬期閉鎖で閉まっている道の上か（DEC-034）
  const shut = (p) => {
    if (!net.closures?.length) return null;
    const mLon = 111320 * Math.cos((net.origin[1] * Math.PI) / 180), x = (p.lon - net.origin[0]) * mLon, y = (p.lat - net.origin[1]) * 111320;
    let name = null, bd = 300;
    for (const l of net.area.links) if (l.seasonal) for (const id of [l.from, l.to]) { const n = net.graph.node(id), d = Math.hypot(n.x - x, n.y - y); if (d < bd) { bd = d; name = l.seasonal; } }
    return name && bd < nearestNode(net.area, net.origin, p).distM ? net.closures.find((c) => c.name === name) : null;
  };
  const closedAt = { from: shut(from), to: shut(to) };
  /** 閉鎖区間の入口（ゲート）のうち、相手の地点に近いほう */
  const gate = (c, other) => {
    const mLon = 111320 * Math.cos((net.origin[1] * Math.PI) / 180), x = (other.lon - net.origin[0]) * mLon, y = (other.lat - net.origin[1]) * 111320;
    let best = null, bd = Infinity;
    for (const l of net.area.links) if (l.seasonal === c.name) for (const id of [l.from, l.to]) { const n = net.graph.node(id), d = Math.hypot(n.x - x, n.y - y); if (n.core && d < bd) { bd = d; best = n; } }
    return best;
  };
  const pick = (p, role) => {
    const sides = areaSides(net, areaOf(net.areas, p)); // SA・PA は、すぐ裏に一般道があっても高速道路の側から入る（DEC-042）
    if (sides.length) return sides.map((s) => ({ node: role === 'to' ? s.in : s.out, distM: 0, facility: true })).filter((x, i, a) => a.findIndex((y) => y.node === x.node) === i);
    if (closedAt[role]) { const n = gate(closedAt[role], role === 'to' ? from : to); if (n) return [{ node: n, distM: 0 }]; }
    const near = nearestNode(net.area, net.origin, p, { expressway: role === 'from' && onExpressway });
    if (near.distM <= FAR_M) return [near];
    const f = facilityNodes(net.graph, net.origin, p, role);
    return f.length ? f : [near];
  };
  // 寄る所: 高速道路の施設（海ほたるなど）なら入口と出口の組、それ以外は近い交差点
  const mid = vias.map((v) => {
    const sides = areaSides(net, areaOf(net.areas, v));
    if (sides.length) return { pairs: sides.map((s) => ({ stop: [s.in.id, s.out.id], distM: 0 })), facility: true };
    const near = nearestNode(net.area, net.origin, v);
    if (near.distM > FAR_M) {
      const ins = facilityNodes(net.graph, net.origin, v, 'to'), outs = facilityNodes(net.graph, net.origin, v, 'from');
      const pairs = ins.flatMap((i) => outs.map((o) => ({ stop: [i.node.id, o.node.id], distM: Math.min(i.distM, near.distM), gap: Math.hypot(i.node.x - o.node.x, i.node.y - o.node.y) }))).sort((p, q) => p.gap - q.gap).slice(0, 3);
      if (pairs.length) return { pairs, facility: true };
    }
    return { pairs: [{ stop: near.node.id, distM: near.distM }] };
  });
  // 滞在する所（stayMin が 0 でない）は、着いた向きに関係なく出られる
  const stay = vias.flatMap((v, i) => (v.stayMin === 0 ? [] : mid[i].pairs.map((p) => p.stop).filter((x) => !Array.isArray(x))));
  const stayS = Object.fromEntries(vias.flatMap((v, i) => (v.stayMin ? mid[i].pairs.map((p) => [String(p.stop), v.stayMin * 60]) : [])));
  const cache = legCache(net, vehicle, options, traffic);
  // 上り・下りのように候補が複数ある地点は、1 種類の経路だけで区間ごとに比べて先に 1 つに決める（全部の組を計算すると、寄る所が増えるほど何倍も遅くなる）
  const layers = [pick(from, 'from').map((p) => ({ ...p, stop: p.node.id })), ...mid.map((m) => m.pairs), pick(to, 'to').map((p) => ({ ...p, stop: p.node.id }))];
  let chosen = layers.map((l) => l[0]);
  if (layers.some((l) => l.length > 1)) {
    const all = layers.flatMap((l) => l.map((p) => p.stop)), ctx = prepare(net.graph, vehicle, { ...options, stay, stayS }, PARAMS, all), legs = new Map();
    let rows = layers[0].map((p) => ({ t: 0, path: [p] })), done = 0;
    const total = layers.reduce((n, l, i) => n + (i ? l.length * layers[i - 1].length : 0), 0);
    for (const layer of layers.slice(1)) {
      const next = [];
      for (const p of layer) {
        let best = null;
        for (const r of rows) {
          const a = stopOut(r.path.at(-1).stop), b = stopIn(p.stop);
          yield { done: done++, total: total + 9, fresh: true };
          const arcs = a === b ? [] : findPathCached(ctx, [a, b], legs);
          if (!arcs) continue;
          const t = r.t + arcs.reduce((x, y) => x + linkTimeS(y.link), 0);
          if (!best || t < best.t) best = { t, path: [...r.path, p] };
        }
        if (best) next.push(best);
      }
      rows = next;
      if (!rows.length) break;
    }
    if (rows.length) chosen = rows.reduce((x, y) => (y.t < x.t ? y : x)).path;
    // 求めた区間は、このあとの計算でも使う。候補の節は高速道路の構内なので、「出発地・目的地の前だけ通せる狭い道」の条件には関わらない
    const inside = new Set(layers.filter((l) => l.length > 1).flatMap((l) => l.flatMap((p) => p.stop)));
    for (const [k, v] of legs) if (!cache.legs.has(k)) cache.legs.set(k, { seg: v.seg, ends: v.ends.filter((e) => !inside.has(e)) });
  }
  const a = chosen[0], b = chosen.at(-1), nodes = chosen.map((p) => p.stop);
  const res = yield* planSteps(net.graph, nodes, vehicle, { ...options, stay, stayS }, undefined, cache);
  const best = { t: res.ok ? res.candidates[0].timeS : Infinity, res, snap: { from: a.distM, to: b.distM, vias: chosen.slice(1, -1).map((p) => p.distM) }, nodes, facility: !!(a.facility || b.facility), ctx: cache.ctx };
  return { ...best, closedAt: closedAt.from || closedAt.to ? closedAt : null };
}

/** 出発地と目的地の間にあって、いま閉まっている道（遠回りの理由として伝えるもの） */
export function closuresBetween(net, from, to) {
  const d = (a, b) => Math.hypot((a[0] - b[0]) * 90600, (a[1] - b[1]) * 111320), A = [from.lon, from.lat], B = [to.lon, to.lat], direct = d(A, B);
  return (net.closures ?? []).filter((c) => d(A, c.at) + d(c.at, B) <= direct * 1.2 + 2000);
}

/** 地点から、経路の着く道までの離れ。経路が出なければ無限大 */
const gapOf = (trip) => (!trip.res.ok ? Infinity : trip.closedAt ? 0 : Math.max(trip.snap.from, trip.snap.to));
/** 冬期閉鎖のせいで経路が出ない・遠くの道に付いたとき、もっと広い範囲を読んで計算し直すか（wide は 2 まで。DEC-034・091） */
export const needsWider = (net, trip) => !!net.closures?.length && +(net.wide ?? 0) < (net.regions ? 1 : 2) && gapOf(trip) > 1000; // 都市圏をまたぐときは 1 まで（2 ではメモリーが 3 GB を超える。DEC-092）
/** 広く読んだ結果 b のほうが、地点の近くに着くか。片側だけ近づくこともあるので、両端の合計で比べる（DEC-091・092） */
const sumOf = (trip) => (!trip.res.ok ? Infinity : trip.closedAt ? 0 : trip.snap.from + trip.snap.to);
export const closerTrip = (a, b) => sumOf(b) < sumOf(a) - 100;

/** 区間ごとの結果の置き場。車・設定・混雑・いま効いている時間帯規制が同じあいだだけ使い回す */
function legCache(net, vehicle, options, traffic) {
  // 出発から 12 時間のうちに効く規制があれば、出発の時刻ごとに分ける
  const rules = options.departAt && net.area.links.some((l) => l.timeRules?.some((r) => timeRuleWithin(r, options.departAt, 0, 43200))) ? options.departAt : '';
  const key = [vehicle.widthM, vehicle.heightM, vehicle.lengthM, traffic, JSON.stringify({ ...options, departAt: undefined }), rules].join('|');
  if (net.legCache?.key !== key || net.legCache.graph !== net.graph) net.legCache = { key, graph: net.graph, legs: new Map(), ctx: null };
  return net.legCache;
}
