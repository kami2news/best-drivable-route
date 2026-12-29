// 出発地・目的地を道路網に付けて、経路を計算する（DEC-033）。画面（live.js）と点検の道具（tools/）が同じものを使う。
//  - その車の幅・設定で行き来できる道の上の交差点を選ぶ（幅 1.6 m の路地の奥などを選んで「経路なし」になるのを防ぐ）
//  - 海ほたるのような高速道路の施設: 近くに一般道がなく、高速道路の連絡路の端（構内の入口・出口）が近くにあれば、そこまで・そこからの経路にする
import { planRoutes, checkPassable, DEFAULT_OPTIONS } from '../engine/index.js';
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
 * @param opt.traffic 混雑の見込み: 'free'（空いている）・'day'（昼間）・'peak'（朝夕）
 * @returns {{res, snap:{from, to}, facility:boolean}}
 */
export function planTrip(net, from, to, vehicle, options = {}, { onExpressway = false, traffic = 'free' } = {}) {
  const opts = { ...DEFAULT_OPTIONS, ...options }, key = [vehicle.widthM, vehicle.heightM, vehicle.lengthM, JSON.stringify(options)].join();
  if (net.coreKey !== key) { markCore(net.area, (l) => checkPassable(l, { ...vehicle }, opts).passable); net.coreKey = key; }
  if ((net.trafficPeriod ?? 'free') !== traffic) { applyTraffic(net.area, net.origin, net.traffic, traffic); net.trafficPeriod = traffic; }
  const pick = (p, role) => {
    const near = nearestNode(net.area, net.origin, p, { expressway: role === 'from' && onExpressway });
    if (near.distM <= FAR_M) return [near];
    const f = facilityNodes(net.graph, net.origin, p, role);
    return f.length ? f : [near];
  };
  let best = null;
  for (const a of pick(from, 'from')) for (const b of pick(to, 'to')) {
    const res = planRoutes(net.graph, [a.node.id, b.node.id], vehicle, options);
    const t = res.ok ? res.candidates[0].timeS : Infinity;
    if (!best || t < best.t) best = { t, res, snap: { from: a.distM, to: b.distM }, facility: !!(a.facility || b.facility) };
  }
  return best;
}
