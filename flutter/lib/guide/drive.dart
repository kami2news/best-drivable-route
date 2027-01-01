// 走行中の案内（app/guidance.js、DEC-019・032・033・050・059）。画面に依存しない計算だけを置く。
//  - 経路を「走った距離」で表した形（DriveModel）にする
//  - 現在地を経路に当てはめ、次の案内・その次・残り・制限速度・この先の注意を出す
// 道路網の全体が要るのは buildDriveModel だけで、都市圏では計算側（region/job.dart）で作る
import 'dart:math' as math;

import '../engine/core.dart';
import '../engine/router.dart';
import '../engine/scoring.dart';
import '../region/util.dart';
import 'exits.dart';
import 'stops.dart';

const _act = {'straight': '直進', 'slight-left': '左方向', 'slight-right': '右方向', 'left': '左折', 'right': '右折', 'sharp-left': '大きく左折', 'sharp-right': '大きく右折', 'uturn-left': 'U ターン', 'uturn-right': 'U ターン'};

/// 案内地点。曲がり方は、交差点の前後 20 m の形から測り、次のときだけ案内する:
///  - 45° 以上曲がり、ほかにも進める道がある（ただの曲がり角は案内しない）
///  - 45° 未満でも、ほかに同じくらいまっすぐな道があって迷いうる（分岐）
/// 近すぎる案内（40 m 未満）は 1 つにまとめる（「左折、すぐ右折」）。
/// 高速道路では、本線を走り続けるだけの所は案内せず、出口と分かれ目だけを、もう一方の道と比べて左右を決めて伝える
class DriveStep {
  DriveStep({required this.kind, required this.maneuver, required this.nodeId, required this.distanceM, this.roadName = '', this.where = '', this.toRoad = '', this.toRef, this.landmark, this.signal = false, this.highway = false, this.divided = false, this.angle = 0, this.viaNo, this.name = '', this.lines = const []});
  final String kind; // start / turn / via / stop（寄る所に着く）/ arrive
  String maneuver;
  final String nodeId, roadName, toRoad, name;
  final String? toRef, landmark;
  final double distanceM; // 前の案内からの距離
  final bool signal, highway, divided;
  final int angle;
  final int? viaNo; // 何番目の寄る所か（1 から）
  final List<ForkLine> lines;
  String where;
  String? dest; // ○○方面
  DriveStep? then; // すぐ次の曲がり
  bool merged = false; // 1 つ前の案内にまとめたもの
  double at = 0; // 経路の始めからの距離

  DriveStep _mergedCopy() => DriveStep(kind: kind, maneuver: maneuver, nodeId: nodeId, distanceM: distanceM, roadName: roadName, where: where, toRoad: toRoad, toRef: toRef, landmark: landmark, signal: signal, highway: highway, divided: divided, angle: angle, viaNo: viaNo, name: name, lines: lines)..merged = true;

  /// 案内の文
  String get text {
    if (kind == 'start') return '$roadNameを進みます';
    if (kind == 'arrive') return '目的地に到着';
    if (kind == 'stop') return name;
    final t = '${where.isEmpty ? '' : '$whereを'}${_act[maneuver]}';
    return then == null ? t : '$t、すぐ${_act[then!.maneuver]}';
  }

  /// 案内の補足（目印・行き先の道路）
  String get sub => [if (landmark != null && !where.contains(landmark!)) '目印：$landmark', if (dest != null) '$dest方面', if (toRoad.isNotEmpty && !(dest != null && toRoad == '一般道')) '$toRoadへ', if (kind == 'via') '経由地', if (kind == 'stop') '寄る所'].join('・');
}

/// 経路の 1 区間。at0・at1 は経路の始めからの距離
typedef Along = ({J link, double at0, double at1, String dir, int level});
typedef NodeAt = ({String id, double at, bool signal, bool stop, String? name, LonLat pos});

/// この先の注意
class Hazard {
  Hazard(this.kind, this.at0, this.at1, {this.level = 0, this.minW = double.infinity, this.pct = 0, this.rules = const [], this.dir = 'f', this.site, this.pos});
  final String kind; // narrow / timed / stop / steep / crossing
  final double at0;
  double at1, minW, pct;
  int level;
  final List<J> rules;
  final String dir;
  final StopSite? site;
  final LonLat? pos;
  bool? mine;
  bool voice = false, hidden = false;
}

class DriveModel {
  DriveModel({required this.line, required this.cum, required this.mLon, required this.totalM, required this.linksAlong, required this.nodesAlong, required this.steps, required this.hazards, required this.timeS, required this.legs});
  final List<LonLat> line;
  final List<double> cum; // line の点ごとの、経路の始めからの距離
  final double mLon, totalM, timeS;
  final List<Along> linksAlong;
  final List<NodeAt> nodesAlong;
  final List<DriveStep> steps;
  final List<Hazard> hazards;
  final List<({double timeS, double at0, double at1})> legs; // 寄る所で分けた区間

  Along linkAt(double along) => linksAlong[_first(linksAlong.length, (i) => linksAlong[i].at1 >= along)];

  /// 経路の始めから along m の地点と、そこでの向き（度、北が 0）
  ({LonLat pos, double bearing}) pointAt(double along) {
    final k = math.max(1, _first(cum.length, (i) => cum[i] >= along)), a = line[k - 1], b = line[k];
    final t = ((along - cum[k - 1]) / math.max(1e-6, cum[k] - cum[k - 1])).clamp(0.0, 1.0);
    return (pos: LonLat(a.lon + (b.lon - a.lon) * t, a.lat + (b.lat - a.lat) * t), bearing: _bearing(a, b, mLon) % 360);
  }

  /// 並びの中で、条件を満たす最初の番目（なければ最後）。条件は途中から先ずっと成り立つもの
  static int _first(int n, bool Function(int) ok) {
    var a = 0, b = n - 1;
    while (a < b) {
      final m = (a + b) >> 1;
      ok(m) ? b = m : a = m + 1;
    }
    return b;
  }
}

double _dist(LonLat a, LonLat b, double mLon) => hyp((b.lon - a.lon) * mLon, (b.lat - a.lat) * mLat);
double _bearing(LonLat a, LonLat b, double mLon) => math.atan2((b.lon - a.lon) * mLon, (b.lat - a.lat) * mLat) * 180 / math.pi;
double _bearingOf(List<LonLat> p, double mLon) => _bearing(p.first, p.last, mLon);
double _turnDeg(double bin, double bout) {
  var v = bin - bout; // 正が左
  while (v > 180) {
    v -= 360;
  }
  while (v <= -180) {
    v += 360;
  }
  return v;
}

List<LonLat> _head(List<LonLat> pts, double mLon, [double m = 20]) {
  final out = [pts.first];
  var acc = 0.0;
  for (var i = 1; i < pts.length && acc < m; i++) {
    acc += _dist(pts[i - 1], pts[i], mLon);
    out.add(pts[i]);
  }
  return out;
}

String _maneuverOf(double v) {
  final a = v.abs(), side = v > 0 ? 'left' : 'right';
  return a < 20
      ? 'straight'
      : a < 50
      ? 'slight-$side'
      : a < 140
      ? side
      : 'sharp-$side';
}

/// 経路の線。s は始めからの距離（m）
typedef LinePt = ({double x, double y, double s});

/// 来た方向へ戻る折り返しか（DEC-050）。上下線の分かれ目を回り込む所は、交差点では 100° ほどでも、すぐ手前か先の曲がりと合わせると逆を向く。
/// 案内地点（at）の前後 35 m までの形で、向きが 150° 以上同じ側へ変わり、行きと帰りの道が 34 m 以内に並ぶときに 'uturn-left'・'uturn-right' を返す。
/// lo・hi は、となりの案内地点の位置（ほかの曲がりを数えないため、そこより外は見ない）
String? uturnAt(List<LinePt> line, double at, int side, [double lo = double.negativeInfinity, double hi = double.infinity]) {
  (double, double) p(double s) {
    var a = 1, b = line.length - 1;
    while (a < b) {
      final m = (a + b) >> 1;
      line[m].s < s ? a = m + 1 : b = m;
    }
    final u = line[a - 1], v = line[a], t = ((s - u.s) / (v.s - u.s == 0 ? 1 : v.s - u.s)).clamp(0.0, 1.0);
    return (u.x + (v.x - u.x) * t, u.y + (v.y - u.y) * t);
  }

  double head(double s, double e) {
    final a = p(s), b = p(e);
    return math.atan2(b.$1 - a.$1, b.$2 - a.$2) * 180 / math.pi;
  }

  double gap((double, double) a, (double, double) b) => hyp(a.$1 - b.$1, a.$2 - b.$2);
  final end = line.last.s;
  for (final back in const [0.0, 10.0, 20.0, 35.0]) {
    for (final fwd in const [0.0, 10.0, 20.0, 35.0]) {
      final s = at - back, e = at + fwd;
      if (s - 15 < math.max(0, lo) || e + 15 > math.min(end, hi)) continue;
      // 途中の点を通って少しずつ測り、左右の取り違え（+170° と −190°）を防ぐ
      final mid = [head(s - 15, s), if (back > 0) head(at - math.min(8, back), at), if (fwd > 0) head(at, at + math.min(8, fwd)), head(e, e + 15)];
      var sum = 0.0;
      for (var i = 1; i < mid.length; i++) {
        sum += _turnDeg(mid[i - 1], mid[i]);
      }
      if (sum.abs() < 150 || sum.abs() > 210 || sum.sign.toInt() != side || gap(p(s - 15), p(e + 15)) > 34) continue;
      if (gap(p(math.max(0, s - 55)), p(math.min(end, e + 55))) <= 44) return side > 0 ? 'uturn-left' : 'uturn-right'; // もう 40 m 先でも並んでいる（鋭い分かれ道なら離れていく）
    }
  }
  return null;
}

typedef CoordsOf = List<LonLat> Function(J link, bool forward);

/// 区間の線（経緯度）。交差点に経緯度がなければ、原点からの位置で出す
CoordsOf coordsIn(RoadGraph g, List<double> origin) {
  final mLon = mLonAt(origin[1]);
  LonLat at(double x, double y) => LonLat(origin[0] + x / mLon, origin[1] + y / mLat);
  LonLat node(String id) {
    final n = g.node(id);
    return n['lon'] == null || n['lat'] == null ? at(d(n['x']), d(n['y'])) : LonLat(d(n['lon']), d(n['lat']));
  }

  return (l, fwd) {
    final p = [node(l['from'] as String), for (final (x, y) in shapeOf(l)) at(x, y), node(l['to'] as String)];
    return fwd ? p : p.reversed.toList();
  };
}

String _named(J l) {
  final n = l['name'] as String? ?? '';
  return const {'市道', '道路', '県道', '国道'}.contains(n) ? '' : n;
}

bool isHighway(J l) => l['roadClass'] == 'expressway' || l['roadClass'] == 'motorway';
bool _ramp(J l) => l['ramp'] == true;
int _rankOf(J l) => roadRank[l['roadClass']] ?? 0;

List<DriveStep> buildDriveSteps(RoadGraph g, RouteSummary route, CoordsOf coordsOf, {List<String> viaNames = const []}) {
  final arcs = route.arcs, mLon = mLonAt(coordsOf(arcs.first.link, _fwd(arcs.first)).first.lat);
  List<LonLat> ptsOf(Arc a) => coordsOf(a.link, _fwd(a));
  List<Arc> outs(String n) => g.out[n] ?? const [];
  final steps = [DriveStep(kind: 'start', maneuver: 'straight', nodeId: arcs.first.from, roadName: arcs.first.name, distanceM: 0)];
  var since = 0.0, signals = 0;

  /// 弧の先 m メートルまでの形。区間が短いときは、その先（next で決める）をつなぐ
  List<LonLat> ahead(Arc arc, double m, Arc? Function(Arc) next) {
    final pts = [...ptsOf(arc)];
    double len() {
      var s = 0.0;
      for (var i = 1; i < pts.length; i++) {
        s += _dist(pts[i - 1], pts[i], mLon);
      }
      return s;
    }

    Arc? a = arc;
    for (var k = 0; k < 6 && len() < m; k++) {
      a = next(a!);
      if (a == null) break;
      pts.addAll(ptsOf(a).skip(1));
    }
    return _head(pts, mLon, m);
  }

  // 道路中心線のずれでできた短い横道（jog）を、同じ番号の道から同じ番号の道へ通り抜ける所（DEC-059）。
  // 実際に通る前後の道の向き（横道から 60〜100 m 先）の差が 35 度以内のときだけ。印の横道を使う U ターンや、同じ番号の枝道へ曲がる所では黙らない
  final refNo = RegExp(r'(国道|[都道府県]道)\d+号');
  Set<String> refs(J l) => {for (final m in refNo.allMatches('${l['ref'] ?? ''}')) m[0]!};
  bool goesOn(int k) {
    (LonLat, LonLat)? far(int step) {
      final p = <LonLat>[];
      var m = 0.0;
      for (var j = k + step; j >= 0 && j < arcs.length && m < 100; j += step) {
        p.addAll(coordsOf(arcs[j].link, (step > 0) == _fwd(arcs[j])).skip(p.isEmpty ? 0 : 1));
        m += d(arcs[j].link['lengthM']);
      }
      LonLat? at(double v) {
        for (var j = 1; j < p.length; j++) {
          final u = _dist(p[j - 1], p[j], mLon);
          if (u >= v && u > 0) return LonLat(p[j - 1].lon + (p[j].lon - p[j - 1].lon) * v / u, p[j - 1].lat + (p[j].lat - p[j - 1].lat) * v / u);
          v -= u;
        }
        return null;
      }

      final a = at(60), b = at(95);
      return a != null && b != null ? (a, b) : null;
    }

    final back = far(-1), on = far(1);
    return back != null && on != null && _turnDeg(_bearing(back.$2, back.$1, mLon), _bearing(on.$1, on.$2, mLon)).abs() <= 35;
  }

  final jogMemo = <int, bool>{};
  bool jogAt(int k) => k > 0 && k < arcs.length - 1 && arcs[k].link['jog'] == true && (jogMemo[k] ??= refs(arcs[k - 1].link).intersection(refs(arcs[k + 1].link)).isNotEmpty && goesOn(k));

  for (var i = 0; i < arcs.length; i++) {
    final arc = arcs[i], link = arc.link, lengthM = d(link['lengthM']);
    if (i == 0) {
      since += lengthM;
      continue;
    }
    final prev = arcs[i - 1], nodeId = arc.from, node = g.node(nodeId);
    final others = [
      for (final a in outs(nodeId))
        if (!identical(a.link, link) && !identical(a.link, prev.link)) a,
    ];
    final bin = _bearingOf(_head(coordsOf(prev.link, !_fwd(prev)), mLon).reversed.toList(), mLon); // 交差点に入る 20 m
    double turnTo(Arc a) => _turnDeg(bin, _bearingOf(_head(ptsOf(a), mLon), mLon));
    final v = turnTo(arc), legNo = route.legStarts.indexOf(i, 1), isVia = legNo > 0;
    if (isVia && route.freeAt.contains(i)) {
      // 止まって用事をする所（DEC-036）: 曲がり方ではなく、着くことを伝える
      steps.add(DriveStep(kind: 'stop', maneuver: 'arrive', nodeId: nodeId, viaNo: legNo, name: legNo <= viaNames.length ? viaNames[legNo - 1] : '寄る所', roadName: arc.name, distanceM: since));
      since = lengthM;
      signals = 0;
      continue;
    }
    final road = arcs.skip(i).where((a) => !_ramp(a.link)).firstOrNull; // 連絡路の先で、最初に走る道
    String toRoad() {
      if (!_ramp(link)) return _named(link);
      if (road == null) return '';
      final n = _named(road.link);
      return n.isNotEmpty || isHighway(road.link) ? n : '一般道';
    }

    final toRef = (road ?? arc).link['ref'] as String?;
    // 高速の連絡路に入る所: 名前と行き先（exits.dart）を探すための線。連絡路の先に行き先が書かれていることもある。
    List<ForkLine> lines() {
      final out = <ForkLine>[];
      var m = 0.0, split = 0;
      for (var k = i; k < arcs.length && m < 400 && split < 2 && (k == i || _ramp(arcs[k].link)); k++) {
        final a = arcs[k], from = outs(a.from), len = d(a.link['lengthM']);
        if (k > i && from.length > 1) split++;
        if (split < 2) {
          out.add(
            ForkLine(
              pts: ptsOf(a),
              name: _ramp(a.link) ? null : a.link['name'] as String?,
              m: len,
              split: split,
              rivals: [
                for (final z in from)
                  if (!identical(z.link, a.link) && isHighway(z.link)) ptsOf(z),
              ],
            ),
          );
        }
        m += len;
      }
      return out;
    }

    if (isHighway(prev.link) && isHighway(link) && !isVia) {
      final forks = others.where((a) => isHighway(a.link)).toList();
      final stay = !_ramp(link) && (forks.every((a) => _ramp(a.link)) || prev.link['name'] == link['name']);
      if (forks.isNotEmpty && !stay) {
        var k = i;
        final mine = _bearingOf(ahead(arc, 120, (_) => ++k < arcs.length ? arcs[k] : null), mLon);
        final theirs = _bearingOf(ahead(forks.first, 120, (a) => outs(a.to).where((b) => !identical(b.link, a.link) && isHighway(b.link)).firstOrNull), mLon);
        final name = node['name'] as String? ?? '';
        steps.add(
          DriveStep(
            kind: 'turn',
            maneuver: _turnDeg(theirs, mine) > 0 ? 'slight-left' : 'slight-right',
            nodeId: nodeId,
            where: road == null || !isHighway(road.link)
                ? '出口'
                : name.isEmpty
                ? '分岐'
                : name,
            highway: true,
            lines: lines(),
            roadName: arc.name,
            toRoad: toRoad(),
            toRef: toRef,
            distanceM: since,
            angle: jsRound(v),
          ),
        );
        since = 0;
        signals = 0;
      }
      since += lengthM;
      continue;
    }
    final signal = node['signal'] == true;
    if (!isVia && (jogAt(i) || jogAt(i - 1))) {
      // 実際にはまっすぐな道。信号は、横道の両端で 1 つと数える
      if (signal && !(jogAt(i - 1) && g.node(prev.from)['signal'] == true)) signals++;
      since += lengthM;
      continue;
    }
    final real = v.abs() >= 45 ? others.isNotEmpty : others.map(turnTo).any((o) => o.abs() < v.abs() + 25 && o.abs() < 60);
    // 道なりに進むだけの分岐は黙る: 同じ名前の道が続く、またはほかの道より格が高い道をまっすぐ進むとき（DEC-033）
    final same = _named(link).isNotEmpty && link['name'] == prev.link['name'];
    final through = v.abs() < 25 && (same || others.every((a) => _rankOf(a.link) < _rankOf(link)));
    if (isVia || (real && !through)) {
      final landmark = g.landmarkNear(nodeId, landmarkPriority)?['name'] as String?, ord = signal ? signals + 1 : null, name = node['name'] as String? ?? '';
      steps.add(
        DriveStep(
          kind: isVia ? 'via' : 'turn',
          maneuver: _maneuverOf(v),
          nodeId: nodeId,
          viaNo: isVia ? legNo : null,
          where: name.isNotEmpty
              ? name
              : ord != null && ord <= 3
              ? (ord == 1 ? '次の信号' : '$ord つ目の信号')
              : landmark != null
              ? '$landmarkの角'
              : '',
          landmark: landmark,
          signal: signal,
          lines: _ramp(link) ? lines() : const [],
          // 山道のつづら折りを U ターンと言わないよう、上下線の分かれた道（一方通行）を通る所だけを見る
          divided: (prev.link['oneway'] == true || link['oneway'] == true) && (!same || others.any((a) => a.link['name'] == link['name'])),
          roadName: arc.name,
          toRoad: toRoad(),
          toRef: toRef,
          distanceM: since,
          angle: jsRound(v),
        ),
      );
      since = 0;
      signals = 0;
    } else if (signal) {
      signals++;
    }
    since += lengthM;
  }
  steps.add(DriveStep(kind: 'arrive', maneuver: 'straight', nodeId: arcs.last.to, roadName: arcs.last.name, distanceM: since));

  // 来た方向へ戻る折り返しは「U ターン」と伝える（DEC-050）
  final line = <LinePt>[];
  for (final a in arcs) {
    for (final q in ptsOf(a)) {
      final x = q.lon * mLon, y = q.lat * mLat, p = line.lastOrNull, m = p == null ? 0.0 : hyp(x - p.x, y - p.y);
      if (p == null || m > 0.01) line.add((x: x, y: y, s: p == null ? 0 : p.s + m));
    }
  }
  if (line.length > 1) {
    final sum = steps.fold(0.0, (t, s) => t + s.distanceM), scale = line.last.s / (sum == 0 ? 1 : sum);
    var acc = 0.0;
    final at = [for (final s in steps) (acc += s.distanceM) * scale];
    for (var i = 0; i < steps.length; i++) {
      final st = steps[i];
      if ((st.kind != 'turn' && st.kind != 'via') || st.highway || st.angle.abs() < 45 || !st.divided) continue;
      st.maneuver = uturnAt(line, at[i], st.angle.sign, i > 1 ? at[i - 1] : 0, i < steps.length - 2 ? at[i + 1] : double.infinity) ?? st.maneuver;
    }
  }
  // 近すぎる案内をまとめる
  final out = <DriveStep>[];
  for (final st in steps) {
    final p = out.lastOrNull;
    if (p != null && p.kind == 'turn' && st.kind == 'turn' && st.distanceM < 40) {
      p.then = st;
      out.add(st._mergedCopy());
    } else {
      out.add(st);
    }
  }
  return out;
}

bool _fwd(Arc a) => a.from == a.link['from'];

/// 経路を「走った距離」で表した形にする。g は道路網の全体（曲がる所のほかの道も見るため）
DriveModel buildDriveModel(RoadGraph g, RouteSummary route, CoordsOf coordsOf, Vehicle vehicle, J params, {List<String> viaNames = const []}) {
  final steps = buildDriveSteps(g, route, coordsOf, viaNames: viaNames);
  final line = <LonLat>[], cum = <double>[], links = <Along>[], nodes = <NodeAt>[];
  var mLon = 0.0, at = 0.0;
  for (final a in route.arcs) {
    final pts = coordsOf(a.link, _fwd(a)), start = at;
    if (line.isEmpty) mLon = mLonAt(pts.first.lat);
    for (final p in line.isEmpty ? pts : pts.skip(1)) {
      if (line.isNotEmpty) at += _dist(line.last, p, mLon);
      line.add(p);
      cum.add(at);
    }
    links.add((link: a.link, at0: start, at1: at, dir: _fwd(a) ? 'f' : 'r', level: resolveWidth(a.link, vehicle, params).level));
    final n = g.node(a.to);
    nodes.add((id: a.to, at: at, signal: n['signal'] == true, stop: (numOrNull(jOf(n['regulationHints'])?['stop']) ?? 0) > 0, name: n['name'] as String?, pos: pts.last));
  }
  var acc = 0.0;
  for (final s in steps) {
    s.at = acc += s.distanceM;
  }

  // この先の注意: 狭い道（L3 以上）の区間をまとめる・時間帯規制・一時停止
  final hazards = <Hazard>[];
  Hazard? run;
  for (final la in links) {
    if (la.level >= 3) {
      final w = resolveWidth(la.link, vehicle, params).widthM ?? double.infinity;
      if (run != null && la.at0 - run.at1 < 15) {
        run
          ..at1 = la.at1
          ..level = math.max(run.level, la.level)
          ..minW = math.min(run.minW, w);
      } else {
        hazards.add(run = Hazard('narrow', la.at0, la.at1, level: la.level, minW: w));
      }
    }
    final rules = jList(la.link['timeRules']);
    if (rules.isNotEmpty) hazards.add(Hazard('timed', la.at0, la.at1, rules: rules, dir: la.dir));
  }
  hazards.addAll(_stopHazards(g, links, nodes, steps, coordsOf, mLon, params));
  // 急な坂（勾配 10 % 以上が 40 m 以上。DEC-031）: 続く区間はまとめ、上りか下りかは進む向きで
  Hazard? hill;
  for (final la in links) {
    final grade = numOrNull(la.link['gradePct']), pct = grade == null ? null : (la.dir == 'r' ? -grade : grade);
    if (pct != null && pct.abs() >= 10) {
      if (hill != null && la.at0 - hill.at1 < 15 && pct.sign == hill.pct.sign) {
        hill.at1 = la.at1;
        if (pct.abs() > hill.pct.abs()) hill.pct = pct;
      } else {
        hazards.add(hill = Hazard('steep', la.at0, la.at1, pct: pct));
      }
    } else if (pct != null || la.at1 - la.at0 > 15) {
      hill = null;
    }
  }
  // 狭い道の注意は、とても狭い（L4 以上）か、すれ違いにくい道（L3）が 100 m 以上続くときだけ（多すぎると聞き流される）
  hazards.removeWhere((h) => (h.kind == 'steep' && h.at1 - h.at0 < 40) || (h.kind == 'narrow' && h.level < 4 && h.at1 - h.at0 < 100));
  final legs = <({double timeS, double at0, double at1})>[], stops = steps.where((s) => s.viaNo != null).toList();
  final times = legTimes(g, route, params);
  for (var i = 0; i < times.length; i++) {
    legs.add((timeS: times[i], at0: i == 0 ? 0 : stops[i - 1].at, at1: i < stops.length ? stops[i].at : at));
  }
  final m = DriveModel(line: line, cum: cum, mLon: mLon, totalM: at, linksAlong: links, nodesAlong: nodes, steps: steps, hazards: hazards, timeS: route.timeS, legs: legs);
  // 踏切（OpenStreetMap）: 区間に付いた位置を経路に当てはめる
  for (final la in links) {
    for (final c in (la.link['levelCrossings'] as List?) ?? const []) {
      final p = LonLat(d((c as List)[0]), d(c[1])), s = snapToRoute(m, p, la.at0);
      if (s.offM < 15) hazards.add(Hazard('crossing', s.along, s.along, pos: p));
    }
  }
  final order = {for (final (i, h) in hazards.indexed) h: i};
  hazards.sort((a, b) => a.at0 != b.at0 ? a.at0.compareTo(b.at0) : order[a]! - order[b]!);
  classifyStops(m);
  return m;
}

List<Hazard> _stopHazards(RoadGraph g, List<Along> links, List<NodeAt> nodes, List<DriveStep> steps, CoordsOf coordsOf, double mLon, J params) {
  final want = {
    for (final n in nodes)
      if (n.stop && !n.signal) n.id: <(J, bool)>[],
  };
  if (want.isEmpty) return const [];
  for (final l in g.links.values) {
    want[l['from']]?.add((l, true));
    want[l['to']]?.add((l, false));
  }
  final out = <Hazard>[];
  for (var i = 0; i < nodes.length; i++) {
    final n = nodes[i];
    if (!n.stop || n.signal) continue;
    double bear(J l, bool fwd) {
      // 交差点から見た、その道の向き（8 m ほど先）
      final pts = coordsOf(l, fwd), q = pts.firstWhere((p) => _dist(n.pos, p, mLon) >= 8, orElse: () => pts.last);
      return math.atan2((q.lat - n.pos.lat) * mLat, (q.lon - n.pos.lon) * mLon);
    }

    final k = links.indexWhere((x) => (x.at1 - n.at).abs() < 0.01);
    out.add(
      Hazard(
        'stop',
        n.at,
        n.at,
        pos: n.pos,
        site: StopSite(n.pos, [for (final (l, fwd) in want[n.id]!) legOf(l, bear(l, fwd), params)], links[k].link['id'] as String, k + 1 < links.length ? links[k + 1].link['id'] as String : null, turning: steps.any((s) => s.kind == 'turn' && (s.at - n.at).abs() < 1 && s.angle.abs() >= 45)),
      ),
    );
  }
  return out;
}

/// 現在地を経路に当てはめる。along は経路の始めから走った距離、offM は経路からの離れ、bearing は経路の向き
({double along, double offM, double bearing}) snapToRoute(DriveModel m, LonLat p, [double? hint]) {
  final px = p.lon * m.mLon, py = p.lat * mLat;
  var best = double.infinity, along = 0.0, seg = 1;
  for (var i = 1; i < m.line.length; i++) {
    final ax = m.line[i - 1].lon * m.mLon, ay = m.line[i - 1].lat * mLat, dx = m.line[i].lon * m.mLon - ax, dy = m.line[i].lat * mLat - ay;
    final l2 = dx * dx + dy * dy, len2 = l2 == 0 ? 1.0 : l2, t = (((px - ax) * dx + (py - ay) * dy) / len2).clamp(0.0, 1.0);
    var off = hyp(ax + dx * t - px, ay + dy * t - py);
    final a = m.cum[i - 1] + math.sqrt(len2) * t;
    // 前回の位置から大きく離れた区間は、交差・折り返しの取り違えを避けるため少し不利にする
    if (hint != null && (a < hint - 80 || a > hint + 600)) off += 40;
    if (off < best) {
      best = off;
      along = a;
      seg = i;
    }
  }
  return (along: along, offM: best, bearing: (_bearing(m.line[seg - 1], m.line[seg], m.mLon) + 360) % 360);
}

typedef Ahead = ({Hazard h, int inM});

/// 現在の状態
class DriveState {
  const DriveState({required this.idx, required this.next, this.after, required this.toNext, this.remainM = 0, this.remainS = 0, this.speedLimit, this.roadName = '', this.ahead = const []});
  final int idx;
  final DriveStep next;
  final DriveStep? after; // すぐ続く、その次の案内
  final double toNext, remainM, remainS;
  final double? speedLimit;
  final String roadName;
  final List<Ahead> ahead;
}

DriveState driveState(DriveModel m, double along) {
  final found = m.steps.indexWhere((s) => s.at > along + 5 && !s.merged), i = found < 0 ? m.steps.length - 1 : found, next = m.steps[i];
  final after = found >= 0 && i + 1 < m.steps.length ? m.steps[i + 1] : null, remainM = math.max(0.0, m.totalM - along), la = m.linkAt(along);
  return DriveState(
    idx: i,
    next: next,
    after: after != null && next.then == null && after.kind != 'arrive' && after.kind != 'stop' && next.kind != 'stop' && after.at - next.at < 150 ? after : null,
    toNext: math.max(0, next.at - along),
    remainM: remainM,
    remainS: m.timeS * (remainM / math.max(m.totalM, 1)),
    speedLimit: numOrNull(la.link['speedLimitKmh']),
    roadName: la.link['name'] as String? ?? '',
    ahead: [
      for (final h in m.hazards)
        if (!h.hidden && h.at1 >= along - 5 && h.at0 - along <= 400) (h: h, inM: math.max(0, jsRound(h.at0 - along))),
    ],
  );
}

/// 注意の文
String hazardText(Ahead a) {
  final h = a.h, len = jsRound(h.at1 - h.at0);
  final where = a.inM < 20
      ? 'ここから'
      : a.inM >= 995
      ? '${(a.inM / 1000).toStringAsFixed(1)} km 先'
      : '${jsRound(a.inM / 10) * 10} m 先';
  return switch (h.kind) {
    'narrow' => '$where 狭い道 $len m${h.minW.isFinite ? '（幅 ${h.minW.toStringAsFixed(1)} m）' : ''}',
    'stop' => '$where 一時停止',
    'crossing' => '$where 踏切',
    'steep' => '$where 急な${h.pct > 0 ? '上り' : '下り'}坂 $len m（${h.pct.abs().toStringAsFixed(0)}%）',
    _ => '$where 時間帯規制（${h.rules.map((r) => r['label']).join('、')}）',
  };
}
