// 出発地・目的地を道路網に付けて、経路を計算する（DEC-033）。画面（live.js）と点検の道具（tools/）が同じものを使う。
//  - その車の幅・設定で行き来できる道の上の交差点を選ぶ（幅 1.6 m の路地の奥などを選んで「経路なし」になるのを防ぐ）
//  - 海ほたるのような高速道路の施設: 近くに一般道がなく、高速道路の連絡路の端（構内の入口・出口）が近くにあれば、そこまで・そこからの経路にする
import { checkPassable, DEFAULT_OPTIONS } from '../engine/index.js';
import { planSteps } from '../engine/router.js';
import { timeRuleActive } from '../engine/scoring.js';
import { applyTraffic } from '../prep/traffic.js';
import { markCore, nearestNode } from './loader.js';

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

function* tripSteps(net, from, to, vehicle, options, { onExpressway = false, traffic = 'free', vias = [] } = {}) {
  const opts = { ...DEFAULT_OPTIONS, ...options }, key = [vehicle.widthM, vehicle.heightM, vehicle.lengthM, JSON.stringify(options)].join();
  if (net.coreKey !== key) { markCore(net.area, (l) => checkPassable(l, { ...vehicle }, opts).passable); net.coreKey = key; }
  if ((net.trafficPeriod ?? 'free') !== traffic) { applyTraffic(net.area, net.origin, net.traffic, traffic); net.trafficPeriod = traffic; }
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
    if (closedAt[role]) { const n = gate(closedAt[role], role === 'to' ? from : to); if (n) return [{ node: n, distM: 0 }]; }
    const near = nearestNode(net.area, net.origin, p, { expressway: role === 'from' && onExpressway });
    if (near.distM <= FAR_M) return [near];
    const f = facilityNodes(net.graph, net.origin, p, role);
    return f.length ? f : [near];
  };
  // 寄る所: 高速道路の施設（海ほたるなど）なら入口と出口の組、それ以外は近い交差点
  const mid = vias.map((v) => {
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
  const cache = legCache(net, vehicle, options, traffic);
  const combos = mid.reduce((acc, m) => acc.flatMap((c) => m.pairs.map((p) => [...c, p])), [[]]).slice(0, 9);
  let best = null;
  for (const a of pick(from, 'from')) for (const b of pick(to, 'to')) for (const c of combos) {
    const nodes = [a.node.id, ...c.map((p) => p.stop), b.node.id];
    const res = yield* planSteps(net.graph, nodes, vehicle, { ...options, stay }, undefined, cache);
    const t = res.ok ? res.candidates[0].timeS : Infinity;
    if (!best || t < best.t) best = { t, res, snap: { from: a.distM, to: b.distM, vias: c.map((p) => p.distM) }, nodes, facility: !!(a.facility || b.facility), ctx: cache.ctx };
  }
  return { ...best, closedAt: closedAt.from || closedAt.to ? closedAt : null };
}

/** 出発地と目的地の間にあって、いま閉まっている道（遠回りの理由として伝えるもの） */
export function closuresBetween(net, from, to) {
  const d = (a, b) => Math.hypot((a[0] - b[0]) * 90600, (a[1] - b[1]) * 111320), A = [from.lon, from.lat], B = [to.lon, to.lat], direct = d(A, B);
  return (net.closures ?? []).filter((c) => d(A, c.at) + d(c.at, B) <= direct * 1.2 + 2000);
}

/** 冬期閉鎖のせいで経路が出ない・遠くの道に付いたとき、もっと広い範囲を読んで計算し直すか */
export const needsWider = (net, trip) => !!net.closures?.length && !net.wide && (!trip.res.ok || (!trip.closedAt && Math.max(trip.snap.from, trip.snap.to) > 1000));

/** 区間ごとの結果の置き場。車・設定・混雑・いま効いている時間帯規制が同じあいだだけ使い回す */
function legCache(net, vehicle, options, traffic) {
  let rules = '';
  for (const l of net.area.links) for (const r of l.timeRules ?? []) rules += timeRuleActive(r, options.departAt) ? '1' : '0';
  const key = [vehicle.widthM, vehicle.heightM, vehicle.lengthM, traffic, JSON.stringify({ ...options, departAt: undefined }), rules].join('|');
  if (net.legCache?.key !== key || net.legCache.graph !== net.graph) net.legCache = { key, graph: net.graph, legs: new Map(), ctx: null };
  return net.legCache;
}
