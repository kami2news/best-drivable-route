// 出発地・目的地を道路網に付けて、経路を計算する（app/trip.js、DEC-033・034・042）。
//  - その車の幅・設定で行き来できる道の上の交差点を選ぶ
//  - 海ほたるのような高速道路の施設: 近くに一般道がなく、高速道路の連絡路の端が近くにあれば、そこまで・そこからの経路にする
//  - 冬期閉鎖の道の上なら、手前のゲートまで・からの経路にする
// まだ移していないもの: サービスエリアの上り・下りの選び分けと、寄る所に滞在する行程（DEC-036・042）
import 'dart:typed_data';

import '../engine/core.dart';
import '../engine/router.dart';
import '../engine/scoring.dart';
import 'closures.dart';
import 'loader.dart';
import 'traffic.dart';
import 'util.dart';

const _facilityM = 500.0, _farM = 350.0;

/// どこからでも来られて、どこへでも行ける節を net.core に入れる（一方通行の行き止まりなどを選ばないため。DEC-032・033）
int markCore(RegionNet net, bool Function(J link) passable) {
  final nodes = net.nodes, n = nodes.length, idx = <String, int>{for (var i = 0; i < n; i++) nodes[i]['id'] as String: i};
  final a = Int32List(net.links.length * 2), b = Int32List(net.links.length * 2);
  var m = 0;
  for (final l in net.links) {
    if ((l['restrictions'] as Map?)?['noEntry'] == true || l['closure'] != null || !passable(l)) continue;
    final x = idx[l['from']], y = idx[l['to']];
    if (x == null || y == null) continue;
    a[m] = x;
    b[m++] = y;
    if (l['oneway'] != true) {
      a[m] = y;
      b[m++] = x;
    }
  }
  (Int32List, Int32List) table(Int32List from, Int32List to) {
    final head = Int32List(n + 1), list = Int32List(m);
    for (var k = 0; k < m; k++) {
      head[from[k] + 1]++;
    }
    for (var i = 0; i < n; i++) {
      head[i + 1] += head[i];
    }
    final at = Int32List.fromList(head);
    for (var k = 0; k < m; k++) {
      list[at[from[k]]++] = to[k];
    }
    return (head, list);
  }

  final out = table(a, b), into = table(b, a), stack = Int32List(n);
  Uint8List reach((Int32List, Int32List) t, int s) {
    final (head, list) = t;
    final seen = Uint8List(n)..[s] = 1;
    stack[0] = s;
    var top = 1;
    while (top > 0) {
      final c = stack[--top];
      for (var k = head[c]; k < head[c + 1]; k++) {
        if (seen[list[k]] == 1) continue;
        seen[list[k]] = 1;
        stack[top++] = list[k];
      }
    }
    return seen;
  }

  final seeds = [
    for (var i = 0; i < n; i++)
      if (nodes[i]['hw'] != true && out.$1[i + 1] - out.$1[i] >= 3) i,
  ];
  var core = Uint8List(n), size = 0;
  for (var i = 0; i < 8 && size < n * 0.5 && seeds.isNotEmpty; i++) {
    final s = seeds[(seeds.length * (i + 0.5) / 8).floor()];
    if (core[s] == 1) continue;
    final f = reach(out, s), r = reach(into, s);
    var c = 0;
    for (var k = 0; k < n; k++) {
      f[k] &= r[k];
      c += f[k];
    }
    if (c > size) {
      core = f;
      size = c;
    }
  }
  net.core.clear();
  for (var i = 0; i < n; i++) {
    if (core[i] == 1) net.core.add(nodes[i]['id'] as String);
  }
  return size;
}

class Snap {
  const Snap(this.nodeId, this.distM, {this.facility = false});
  final String nodeId;
  final double distM;
  final bool facility;
}

Pt _xy(RegionNet net, LonLat p) => ((p.lon - net.origin[0]) * mLonAt(net.origin[1]), (p.lat - net.origin[1]) * mLat);

/// いちばん近い交差点。高速道路の上は選ばない。行き来できる節（core）を優先する
Snap nearestNode(RegionNet net, LonLat p) {
  final (x, y) = _xy(net, p);
  String? best, core;
  var bd = double.infinity, cd = double.infinity;
  for (final n in net.nodes) {
    if (n['hw'] == true) continue;
    final dist = hyp(d(n['x']) - x, d(n['y']) - y);
    if (dist < bd) {
      bd = dist;
      best = n['id'] as String;
    }
    if (dist < cd && net.core.contains(n['id'])) {
      cd = dist;
      core = n['id'] as String;
    }
  }
  return core != null ? Snap(core, cd) : Snap(best!, bd);
}

/// 高速道路の施設の構内の入口（toArea）・出口の候補。近い順に 3 つまで
List<Snap> facilityNodes(RegionNet net, LonLat p, {required bool toArea}) {
  final (x, y) = _xy(net, p);
  final g = net.graph;
  final out = <Snap>[];
  for (final n in net.nodes) {
    if (n['hw'] != true) continue;
    final dist = hyp(d(n['x']) - x, d(n['y']) - y);
    if (dist > _facilityM) continue;
    final id = n['id'] as String, o = g.out[id]!.length, i = g.into(id).length;
    if (toArea ? i > 0 && o == 0 : o > 0 && i == 0) out.add(Snap(id, dist, facility: true));
  }
  out.sort((a, b) => a.distM.compareTo(b.distM));
  return out.take(3).toList();
}

class Trip {
  Trip({required this.plan, required this.from, required this.to, required this.stops, this.closedFrom, this.closedTo, required this.between});
  final Plan plan;
  final Snap from, to;
  final List<String> stops;
  final Closure? closedFrom, closedTo; // 出発地・目的地が冬期閉鎖の道の上
  final List<Closure> between; // 途中で避けた冬期閉鎖の道

  /// 冬期閉鎖のせいで経路が出ない・遠くの道に付いたとき、もっと広い範囲を読んで計算し直すか
  bool needsWider(RegionNet net) => net.closures.isNotEmpty && !net.wide && (!plan.ok || (closedFrom == null && closedTo == null && (from.distM > 1000 || to.distM > 1000)));
}

/// 出発地と目的地の間にあって、いま閉まっている道
List<Closure> closuresBetween(List<Closure> all, LonLat a, LonLat b) {
  double dist(LonLat p, LonLat q) => hyp((p.lon - q.lon) * 90600, (p.lat - q.lat) * mLat);
  final direct = dist(a, b);
  return [
    for (final c in all)
      if (dist(a, LonLat(c.at[0], c.at[1])) + dist(LonLat(c.at[0], c.at[1]), b) <= direct * 1.2 + 2000) c,
  ];
}

Trip planTrip(RegionNet net, LonLat from, LonLat to, Vehicle v, RouteOptions o, J params, {String traffic = 'free'}) {
  final key = [v.widthM, v.heightM, v.lengthM, o.useExpressway, o.hasEtc, o.tollPolicy, o.narrowPolicy, o.departAt, o.ownReports.length].join(',');
  if (net.coreKey != key) {
    markCore(net, (l) => checkPassable(l, v, o, params).passable);
    net.coreKey = key;
  }
  if (net.trafficPeriod != traffic) {
    applyTraffic(net.nodes, net.links, net.origin, net.traffic, traffic);
    net.trafficPeriod = traffic;
  }
  final g = net.graph;

  Closure? shut(LonLat p) {
    if (net.closures.isEmpty) return null;
    final (x, y) = _xy(net, p);
    String? name;
    var bd = 300.0;
    for (final l in net.links) {
      if (l['seasonal'] == null) continue;
      for (final id in [l['from'], l['to']]) {
        final n = g.node(id as String), dist = hyp(d(n['x']) - x, d(n['y']) - y);
        if (dist < bd) {
          bd = dist;
          name = l['seasonal'] as String;
        }
      }
    }
    return name != null && bd < nearestNode(net, p).distM ? net.closures.where((c) => c.name == name).firstOrNull : null;
  }

  /// 閉鎖区間の入口（ゲート）のうち、相手の地点に近いほう
  String? gate(Closure c, LonLat other) {
    final (x, y) = _xy(net, other);
    String? best;
    var bd = double.infinity;
    for (final l in net.links) {
      if (l['seasonal'] != c.name) continue;
      for (final id in [l['from'] as String, l['to'] as String]) {
        if (!net.core.contains(id)) continue;
        final n = g.node(id), dist = hyp(d(n['x']) - x, d(n['y']) - y);
        if (dist < bd) {
          bd = dist;
          best = id;
        }
      }
    }
    return best;
  }

  final shutFrom = shut(from), shutTo = shut(to);
  List<Snap> pick(LonLat p, bool isTo) {
    final c = isTo ? shutTo : shutFrom;
    if (c != null) {
      final n = gate(c, isTo ? from : to);
      if (n != null) return [Snap(n, 0)];
    }
    final near = nearestNode(net, p);
    if (near.distM <= _farM) return [near];
    final f = facilityNodes(net, p, toArea: isTo);
    return f.isEmpty ? [near] : f;
  }

  final starts = pick(from, false), ends = pick(to, true);
  var a = starts.first, b = ends.first;
  // 上り・下りのように候補が複数あるときは、おすすめの重みで比べて、時間の短い組に先に決める
  if (starts.length > 1 || ends.length > 1) {
    final c = prepare(g, v, o, params, [for (final s in starts.followedBy(ends)) s.nodeId]), rec = (params['profiles'] as J)['recommended'] as J;
    var best = double.infinity;
    for (final e in ends) {
      for (final s in starts) {
        if (s.nodeId == e.nodeId) continue;
        final arcs = findPath(c, [s.nodeId, e.nodeId], rec);
        if (arcs == null) continue;
        final t = arcs.fold(0.0, (x, y) => x + linkTimeS(y.link));
        if (t < best) {
          best = t;
          a = s;
          b = e;
        }
      }
    }
  }
  final stops = [a.nodeId, b.nodeId];
  var plan = planRoutes(g, stops, v, o, params);
  if (!plan.ok && net.across) plan = Plan.fail('${plan.message}都市圏をまたぐ経路は、高速道路を使う設定で探してください。', plan.blocked, plan.notes, v, o);
  return Trip(plan: plan, from: a, to: b, stops: stops, closedFrom: shutFrom, closedTo: shutTo, between: closuresBetween(net.closures, from, to));
}
