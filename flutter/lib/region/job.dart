// 都市圏の経路計算を画面と分けて動かすための、頼み事と返事（重い計算の間も画面を動かせるように）
import 'dart:math' as math;

import '../engine/core.dart';
import '../engine/router.dart';
import '../engine/scoring.dart';
import '../guide/drive.dart';
import '../guide/plan.dart';
import 'closures.dart';
import 'loader.dart';
import 'trip.dart';
import 'util.dart';

class TripRequest {
  TripRequest({required this.input, required this.from, required this.to, this.vias = const [], this.viaNames = const [], this.stays = const [], this.onExpressway = false, required this.vehicle, required this.options, required this.params, required this.traffic});
  final NetInput? input; // null なら、前に作った道路網を使い回す
  final LonLat from, to;
  final List<LonLat> vias; // 寄る所（順番どおり）
  final List<String> viaNames;
  final List<int> stays; // 寄る所にいる時間（分）。0 は通るだけ
  final bool onExpressway; // 高速道路を走っている間の探し直し（出発地を高速道路の上に付ける）
  final Vehicle vehicle;
  final RouteOptions options;
  final J params;
  final String traffic;
}

class TripReply {
  TripReply({required this.plan, required this.graph, required this.stops, required this.groups, required this.snapViasM, required this.snapFromM, required this.snapToM, required this.closed, required this.between, required this.needsWider, required this.stats, this.models = const {}, this.legs = const {}, this.origin = const [0, 0]});
  final Plan plan;
  final List<double> origin; // 道路網の座標の原点（経度・緯度）
  final Map<String, DriveModel> models; // 候補ごとの、走行中の案内のもと
  final Map<String, List<PlanLeg>> legs; // 候補ごとの、地点から地点までの区間
  final RoadGraph graph; // 画面に描く分だけの道路網
  final List<Object> stops;
  final List<List<int>> groups; // 区間の終わりごとの、寄る所の番号（Trip.groups）
  final List<double> snapViasM;
  final double snapFromM, snapToM;
  /// 地点から、経路の着く道までの離れ。経路が出なければ無限大（DEC-091）
  double get gapM => !plan.ok ? double.infinity : closed != null ? 0 : math.max(snapFromM, snapToM);
  final Closure? closed;
  final List<Closure> between;
  final bool needsWider;
  final Map<String, int> stats;
}

/// 道路網を 1 つだけ持ち、頼まれた経路を計算する
class TripEngine {
  TripEngine();
  TripEngine.of(RegionNet this._net); // 計測用
  RegionNet? _net;
  (Trip, Vehicle, J)? _last; // 順番の比べに使う
  TripReply run(TripRequest q) {
    if (q.input != null) {
      _last = null;
      _net = null; // 前の道路網を先に手放す（2 つ持つとメモリーが足りなくなる）
      _net = buildNet(q.input!);
    }
    final net = _net!, t = planTrip(net, q.from, q.to, q.vehicle, q.options, q.params, traffic: q.traffic, vias: q.vias, stays: q.stays, onExpressway: q.onExpressway), g = displayGraph(net, t);
    _last = (t, q.vehicle, q.params);
    final p = t.plan, b = p.blocked, near = b is Blocked ? b.only(g.links.containsKey) : b;
    final plan = p.ok ? Plan.ok(p.candidates, near, const [], p.vehicle, p.options) : Plan.fail(p.message, near, const [], p.vehicle, p.options);
    final coordsOf = coordsIn(net.graph, net.origin), names = [
      for (final x in t.groups)
        if (x.isNotEmpty && q.viaNames.isNotEmpty) x.map((i) => q.viaNames[i]).join('・'),
    ];
    final models = {for (final c in p.candidates) c.id: buildDriveModel(net.graph, c.r, coordsOf, q.vehicle, q.params, viaNames: names)};
    final legs = {for (final c in p.candidates) c.id: legsOf(net.graph, c.r, t.stops, (l) => resolveWidth(l, q.vehicle, q.params).level, q.params)};
    return TripReply(models: models, legs: legs, origin: net.origin, plan: plan, graph: g, stops: t.stops, groups: t.groups, snapViasM: [for (final s in t.vias) s.distM], snapFromM: t.from.distM, snapToM: t.to.distM, closed: t.closedTo ?? t.closedFrom, between: t.between, needsWider: t.needsWider(net), stats: net.stats);
  }

  /// 最後に出した経路の寄る所を、どの順番で回るのがよいか
  Future<OrderReply?> order(Future<bool> Function(int done, int total) onStep) async {
    final (t, v, params) = _last!;
    return bestOrder(prepare(_net!.graph, v, t.options, params, t.stops), t.stops, onStep);
  }
}

/// 画面に描く道路は多くてもこの数まで（全部の区間を描くと、地図が動かなくなる）
const _maxDrawn = 9000;

/// 経路と、そのまわりの道だけの道路網
RoadGraph displayGraph(RegionNet net, Trip t) {
  final g = net.graph, chosen = <String, J>{}, pts = <Pt>[], turns = <Pt>[];
  for (final c in t.plan.candidates) {
    for (final a in c.r.arcs) {
      chosen[a.linkId] = a.link;
    }
    for (final m in c.r.maneuvers) {
      if (m.turn.maneuver != 'straight' || m.from.name != m.to.name) turns.add(xyOf(g.node(m.nodeId)));
    }
  }
  for (final l in chosen.values) {
    pts.addAll([xyOf(g.node(l['from'] as String)), ...shapeOf(l)]);
  }
  final ends = [for (final s in t.stops) xyOf(g.node(stopIn(s)))];
  pts.addAll(ends);
  var x0 = double.infinity, y0 = double.infinity, x1 = -double.infinity, y1 = -double.infinity;
  for (final p in pts) {
    if (p.$1 < x0) x0 = p.$1;
    if (p.$1 > x1) x1 = p.$1;
    if (p.$2 < y0) y0 = p.$2;
    if (p.$2 > y1) y1 = p.$2;
  }
  const pad = 800.0, cell = 300.0;
  final near = <(int, int)>{};
  for (final p in pts) {
    final i = (p.$1 / cell).floor(), j = (p.$2 / cell).floor();
    for (var a = -1; a <= 1; a++) {
      for (var b = -1; b <= 1; b++) {
        near.add((i + a, j + b));
      }
    }
  }
  bool inBox(Pt p) => p.$1 >= x0 - pad && p.$1 <= x1 + pad && p.$2 >= y0 - pad && p.$2 <= y1 + pad;
  // 先に入れるもの: 高速・国道 → 出発地・目的地のまわり 600 m → 県道 → 経路のそばの道
  int? order(J l) {
    final a = xyOf(g.node(l['from'] as String)), b = xyOf(g.node(l['to'] as String));
    if (!inBox(a) || !inBox(b)) return null;
    final cls = l['roadClass'];
    if (cls == 'expressway' || cls == 'motorway' || cls == 'national') return 0;
    if (ends.any((e) => hyp(e.$1 - a.$1, e.$2 - a.$2) < 600)) return 1;
    if (cls == 'prefectural' || cls == 'major_local') return 2;
    return near.contains(((a.$1 / cell).floor(), (a.$2 / cell).floor())) ? 3 : null;
  }

  final rows = [<J>[], <J>[], <J>[], <J>[]];
  for (final l in net.links) {
    if (chosen.containsKey(l['id'])) continue;
    final o = order(l);
    if (o != null) rows[o].add(l);
  }
  for (final l in rows.expand((x) => x)) {
    if (chosen.length >= _maxDrawn) break;
    chosen[l['id'] as String] = l;
  }
  final ids = {
    for (final s in t.stops) ...[stopIn(s), stopOut(s)],
    for (final l in chosen.values) ...[l['from'] as String, l['to'] as String],
  };
  // 目印の施設は、曲がる所のそば（案内の文に使う 40 m と、少しの余裕）だけ
  final spots = <(int, int), List<Pt>>{};
  for (final p in turns) {
    (spots[((p.$1 / 100).floor(), (p.$2 / 100).floor())] ??= []).add(p);
  }
  bool byTurn(J p) {
    final (x, y) = xyOf(p);
    final i = (d(p['x']) / 100).floor(), j = (d(p['y']) / 100).floor();
    for (var a = -1; a <= 1; a++) {
      for (var b = -1; b <= 1; b++) {
        if (spots[(i + a, j + b)]?.any((q) => hyp(q.$1 - x, q.$2 - y) < 60) ?? false) return true;
      }
    }
    return false;
  }

  return RoadGraph(
    nodes: [for (final id in ids) g.node(id)],
    links: chosen.values.toList(),
    pois: [
      for (final p in net.pois)
        if (byTurn(p)) p,
    ],
  );
}
