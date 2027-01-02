// 出発地・目的地を道路網に付けて、経路を計算する（app/trip.js、DEC-033・034・042）。
//  - その車の幅・設定で行き来できる道の上の交差点を選ぶ
//  - 海ほたるのような高速道路の施設: 近くに一般道がなく、高速道路の連絡路の端が近くにあれば、そこまで・そこからの経路にする
//  - 冬期閉鎖の道の上なら、手前のゲートまで・からの経路にする
//  - サービスエリアは、進む向きの側（上り・下り）の入口と出口を選ぶ（app/serviceareas.js、DEC-042）
import 'dart:math' as math;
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

/// いちばん近い交差点。高速道路の上は選ばない（expressway なら選ぶ）。行き来できる節（core）を優先する
Snap nearestNode(RegionNet net, LonLat p, {bool expressway = false}) {
  final (x, y) = _xy(net, p);
  String? best, core;
  var bd = double.infinity, cd = double.infinity;
  for (final n in net.nodes) {
    if (n['hw'] == true && !expressway) continue;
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

typedef _Pick = ({Object stop, Snap snap});
double _gap(J a, J b) => hyp(d(a['x']) - d(b['x']), d(a['y']) - d(b['y']));

/// サービスエリア・パーキングエリア。sides は、上り・下りごとの [入口の経度, 緯度, 出口の経度, 緯度]（data/regions/japan-sapa.json）
class AreaSpot extends LonLat {
  const AreaSpot(super.lon, super.lat, this.sides);
  final List<List<double>> sides;
}

/// 入口と出口の節の組（上り・下りごと）。道路網にないものは除く
List<({String enter, String leave})> areaSides(RegionNet net, LonLat p) {
  if (p is! AreaSpot) return const [];
  String? at(double lon, double lat) {
    String? best;
    var bd = 30.0;
    for (final n in net.hwEnds) {
      if (n['lon'] == null) continue;
      final dist = hyp((d(n['lon']) - lon) * 90000, (d(n['lat']) - lat) * 111000);
      if (dist < bd) {
        bd = dist;
        best = n['id'] as String;
      }
    }
    return best;
  }

  return [
    for (final s in p.sides)
      if ((at(s[0], s[1]), at(s[2], s[3])) case (final String a, final String b)) (enter: a, leave: b),
  ];
}

class Trip {
  Trip({required this.plan, required this.from, required this.to, required this.stops, this.options = const RouteOptions(), this.vias = const [], this.closedFrom, this.closedTo, required this.between});
  Trip withPlan(Plan p) => Trip(plan: p, from: from, to: to, stops: stops, options: options, vias: vias, closedFrom: closedFrom, closedTo: closedTo, between: between);
  final Plan plan;
  final Snap from, to;
  final List<Snap> vias;
  final List<Object> stops; // 交差点の番号か、(入口, 出口) の組
  final RouteOptions options; // 計算に使った条件（順番の比べでも使う）

  /// 区間の終わりごとに、そこが何番目の寄る所か。同じ交差点に付いた寄る所はまとめる（最後は目的地で、寄る所がなければ空）
  List<List<int>> get groups {
    final out = <List<int>>[];
    for (var i = 1; i < stops.length; i++) {
      if (stops[i] != stops[i - 1]) {
        out.add([i - 1]);
      } else if (out.isNotEmpty) {
        out.last.add(i - 1);
      }
    }
    return [for (final x in out) x.where((i) => i < stops.length - 2).toList()];
  }

  final Closure? closedFrom, closedTo; // 出発地・目的地が冬期閉鎖の道の上
  final List<Closure> between; // 途中で避けた冬期閉鎖の道

  /// 冬期閉鎖のせいで経路が出ない・遠くの道に付いたとき、もっと広い範囲を読んで計算し直すか
  bool needsWider(RegionNet net) => net.closures.isNotEmpty && net.wide < (net.across ? 1 : 2) && (!plan.ok || (closedFrom == null && closedTo == null && (from.distM > 1000 || to.distM > 1000)));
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

/// stays は、寄る所にいる時間（分）。0 なら止まらずに通るだけ（着いた向きのまま進む）
Trip planTrip(RegionNet net, LonLat from, LonLat to, Vehicle v, RouteOptions o, J params, {String traffic = 'free', List<LonLat> vias = const [], List<int> stays = const [], bool onExpressway = false}) {
  final trip = _planOnce(net, from, to, v, o, params, traffic: traffic, vias: vias, stays: stays, onExpressway: onExpressway);
  if (trip.plan.ok || o.departAt == null) return trip;
  // 出発地・目的地の前の道が、着くころに規制で通れない: その時間も通れる、いちばん近い交差点に付け直して 1 回だけ計算し直す（DEC-079）
  final points = [from, ...vias, to];
  var far = 0.0;
  for (var i = 1; i < points.length; i++) {
    far += hyp((points[i].lon - points[i - 1].lon) * 90600, (points[i].lat - points[i - 1].lat) * mLat);
  }
  final lateS = far / 1000 * 240 + 900 + stays.fold(0, (t, m) => t + m) * 60;
  final again = trip.plan.timeShut ? _planOnce(net, from, to, v, o, params, traffic: traffic, vias: vias, stays: stays, onExpressway: onExpressway, shutS: lateS) : trip;
  if (again.plan.ok || again.stops.any((x) => x != again.stops.first)) return again;
  // 近くの道が規制で通れず、同じ交差点に付いた
  for (final p in [from, to]) {
    final (x, y) = _xy(net, p);
    for (final l in net.links) {
      final rules = jList(l['timeRules']);
      if (rules.isEmpty) continue;
      if (![l['from'], l['to']].any((id) {
        final n = net.graph.node(id as String);
        return hyp(d(n['x']) - x, d(n['y']) - y) <= 150;
      })) {
        continue;
      }
      final r = rules.where((q) => q['kind'] == 'closed' && timeRuleWithin(q, o.departAt, 0, lateS)).firstOrNull;
      if (r != null) {
        return again.withPlan(Plan.fail('出発地と目的地の近くの道が、時間帯の規制で通れません（${r['label']}）。出発の時刻を変えてください。', again.plan.blocked, again.plan.notes, v, o));
      }
    }
  }
  return again;
}

Trip _planOnce(RegionNet net, LonLat from, LonLat to, Vehicle v, RouteOptions o, J params, {String traffic = 'free', List<LonLat> vias = const [], List<int> stays = const [], bool onExpressway = false, double shutS = 0}) {
  final key = [v.widthM, v.heightM, v.lengthM, o.useExpressway, o.hasEtc, o.tollPolicy, o.narrowPolicy, o.departAt, o.ownReports.length, shutS].join(',');
  if (net.coreKey != key) {
    // shutS: 着くころまでに始まる規制で通れない道の上の交差点にも付けない
    markCore(net, (l) => checkPassable(l, v, o, params).passable && !(shutS > 0 && jList(l['timeRules']).any((r) => r['kind'] == 'closed' && timeRuleWithin(r, o.departAt, 0, shutS))));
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
    final sides = areaSides(net, p); // SA・PA は、すぐ裏に一般道があっても高速道路の側から入る（DEC-042）
    if (sides.isNotEmpty) return [for (final id in {for (final s in sides) isTo ? s.enter : s.leave}) Snap(id, 0, facility: true)];
    final c = isTo ? shutTo : shutFrom;
    if (c != null) {
      final n = gate(c, isTo ? from : to);
      if (n != null) return [Snap(n, 0)];
    }
    final near = nearestNode(net, p, expressway: !isTo && onExpressway);
    if (near.distM <= _farM) return [near];
    final f = facilityNodes(net, p, toArea: isTo);
    return f.isEmpty ? [near] : f;
  }

  // 寄る所: サービスエリアや高速道路の施設なら入口と出口の組、それ以外は近い交差点
  List<_Pick> mid(LonLat p) {
    final sides = areaSides(net, p);
    if (sides.isNotEmpty) return [for (final s in sides) (stop: (s.enter, s.leave), snap: Snap(s.enter, 0, facility: true))];
    final near = nearestNode(net, p);
    if (near.distM > _farM) {
      final pairs = [
        for (final a in facilityNodes(net, p, toArea: true))
          for (final b in facilityNodes(net, p, toArea: false))
            (stop: (a.nodeId, b.nodeId) as Object, snap: Snap(a.nodeId, math.min(a.distM, near.distM), facility: true), gap: _gap(g.node(a.nodeId), g.node(b.nodeId))),
      ]..sort((x, y) => x.gap.compareTo(y.gap));
      if (pairs.isNotEmpty) return [for (final q in pairs.take(3)) (stop: q.stop, snap: q.snap)];
    }
    return [(stop: near.nodeId, snap: near)];
  }

  final layers = <List<_Pick>>[
    [for (final s in pick(from, false)) (stop: s.nodeId, snap: s)],
    for (final v in vias) mid(v),
    [for (final s in pick(to, true)) (stop: s.nodeId, snap: s)],
  ];
  // 寄る所では用事をするので、着いた向きに関係なく出られる
  final stay = o.copyWith(
    stay: {
      for (var i = 1; i < layers.length - 1; i++)
        if (i > stays.length || stays[i - 1] > 0)
          for (final q in layers[i])
            if (q.stop case final String id) id,
    },
    stayS: {
      for (final (i, m) in stays.indexed)
        if (m > 0)
          for (final q in layers[i + 1]) q.stop: m * 60.0,
    },
  );
  var chosen = [for (final l in layers) l.first];
  // 上り・下りのように候補が複数ある地点は、おすすめの重みで区間ごとに比べて、先に 1 つに決める
  if (layers.any((l) => l.length > 1)) {
    final c = prepare(g, v, stay, params, [
      for (final l in layers)
        for (final q in l) q.stop,
    ]);
    final rec = (params['profiles'] as J)['recommended'] as J;
    var rows = <({double t, List<_Pick> path})>[
      for (final q in layers.first) (t: 0.0, path: [q]),
    ];
    for (final layer in layers.skip(1)) {
      final next = <({double t, List<_Pick> path})>[];
      for (final q in layer) {
        ({double t, List<_Pick> path})? best;
        for (final r in rows) {
          final a = stopOut(r.path.last.stop), b = stopIn(q.stop), arcs = a == b ? const <Arc>[] : findPath(c, [a, b], rec);
          if (arcs == null) continue;
          final t = r.t + arcs.fold(0.0, (x, y) => x + linkTimeS(y.link));
          if (best == null || t < best.t) best = (t: t, path: [...r.path, q]);
        }
        if (best != null) next.add(best);
      }
      rows = next;
      if (rows.isEmpty) break;
    }
    if (rows.isNotEmpty) chosen = rows.reduce((x, y) => y.t < x.t ? y : x).path;
  }
  final stops = [for (final q in chosen) q.stop];
  var plan = planRoutes(g, stops, v, stay, params);
  if (!plan.ok && net.across) plan = Plan.fail('${plan.message}都市圏をまたぐ経路は、高速道路を使う設定で探してください。', plan.blocked, plan.notes, v, o);
  return Trip(
    plan: plan,
    from: chosen.first.snap,
    to: chosen.last.snap,
    vias: [for (final q in chosen.sublist(1, chosen.length - 1)) q.snap],
    stops: stops,
    options: stay,
    closedFrom: shutFrom,
    closedTo: shutTo,
    between: closuresBetween(net.closures, from, to),
  );
}
