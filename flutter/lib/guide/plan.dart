// 寄り道の計画（app/plan.js、DEC-036）: 行程の時刻・夜の運転・回る順番の比べ・経路の損得。
// ページ版と同じ値になるかは test/region_test.dart が見本と比べる。変えるときは両方を直す
import 'dart:math' as math;

import '../engine/core.dart';
import '../engine/router.dart';
import '../engine/scoring.dart';
import '../region/util.dart';

/// 寄る所にいる時間の選択肢（分）。0 は「通るだけ」
const stayChoices = [0, 5, 10, 15, 30, 45, 60, 90, 120, 180];
const defaultStay = 15;

/// いつ走るか。kind は now・depart・arrive
class PlanWhen {
  const PlanWhen.now() : kind = 'now', at = null;
  const PlanWhen(this.kind, DateTime this.at);
  final String kind;
  final DateTime? at;
}

/// 地点から次の地点までの区間
class PlanLeg {
  const PlanLeg({this.timeS = 0, this.distanceM = 0, this.narrowM = 0, this.rights = 0});
  final double timeS, distanceM, narrowM;
  final int rights;
}

final _right = RegExp(r'^(sharp-)?right$');

/// 経路を、寄る所ごとの区間に分ける。合計は経路全体の時間と一致する。同じ交差点が続く所は 0 分の区間にする
List<PlanLeg> legsOf(RoadGraph g, RouteSummary r, List<Object> stops, int Function(J link) levelOf, J params) {
  final raw = <PlanLeg>[];
  for (var k = 0; k < r.legStarts.length; k++) {
    var t = 0.0, m = 0.0, narrow = 0.0, rights = 0;
    for (var i = r.legStarts[k]; i < (k + 1 < r.legStarts.length ? r.legStarts[k + 1] : r.arcs.length); i++) {
      final link = r.arcs[i].link, len = d(link['lengthM']);
      if (i > 0 && !r.freeAt.contains(i)) {
        final turn = drivenTurn(g, r.arcs[i - 1], r.arcs[i]);
        t += turnDelayS(g, r.arcs[i - 1], turn, params);
        if (_right.hasMatch(turn.maneuver)) rights++;
      }
      t += linkTimeS(link);
      m += len;
      if (levelOf(link) >= 3) narrow += len;
    }
    raw.add(PlanLeg(timeS: t, distanceM: m, narrowM: narrow, rights: rights));
  }
  var k = 0;
  return [for (var i = 1; i < stops.length; i++) stops[i] == stops[i - 1] ? const PlanLeg() : raw[k++]];
}

typedef PlanRow = ({DateTime? arrive, DateTime? leave, PlanLeg? leg});

class Timetable {
  Timetable(this.start, this.end, this.rows, this.driveS, this.stayMin, this.late);
  final DateTime start, end;
  final List<PlanRow> rows; // 地点ごと（出発地・寄る所・目的地）
  final double driveS;
  final int stayMin;
  final bool late; // 着く時刻から決めると、もう出ていないと間に合わない
}

DateTime _plus(DateTime t, double sec) => t.add(Duration(microseconds: (sec * 1e6).round()));

/// 行程の時刻表。stays は寄る所にいる時間（分）
Timetable timetable(List<PlanLeg> legs, List<int> stays, PlanWhen when, DateTime now) {
  final drive = legs.fold(0.0, (s, l) => s + l.timeS), stay = stays.fold(0, (s, m) => s + m);
  final start = switch (when.kind) {
    'arrive' => _plus(when.at!, -drive - stay * 60),
    'depart' => when.at!,
    _ => now,
  };
  final rows = <PlanRow>[(arrive: null, leave: start, leg: null)];
  var t = start;
  for (final (i, l) in legs.indexed) {
    final arrive = t = _plus(t, l.timeS), last = i == legs.length - 1;
    if (!last) t = t.add(Duration(minutes: stays[i]));
    rows.add((arrive: arrive, leave: last ? null : t, leg: l));
  }
  return Timetable(start, t, rows, drive, stay, when.kind == 'arrive' && start.isBefore(now));
}

/// 日の出・日の入り（太陽の中心が地平線下 0.833 度になる時刻。誤差は 1〜2 分）
({DateTime rise, DateTime set}) sunTimes(DateTime date, LonLat p) {
  double sin(double x) => math.sin(x * deg);
  double cos(double x) => math.cos(x * deg);
  final noon = DateTime(date.year, date.month, date.day, 12);
  final n = jsRound(noon.millisecondsSinceEpoch / 86400000 + 2440587.5 - 2451545 + 0.0008);
  final j = n - p.lon / 360, m = (357.5291 + 0.98560028 * j).remainder(360);
  final c = 1.9148 * sin(m) + 0.02 * sin(2 * m) + 0.0003 * sin(3 * m), l = (m + c + 180 + 102.9372).remainder(360);
  final tr = 2451545 + j + 0.0053 * sin(m) - 0.0069 * sin(2 * l), dec = math.asin(sin(l) * sin(23.4397)) / deg;
  final w = math.acos((sin(-0.833) - sin(p.lat) * sin(dec)) / (cos(p.lat) * cos(dec))) / deg;
  DateTime at(double jd) => DateTime.fromMillisecondsSinceEpoch(((jd - 2440587.5) * 86400000).truncate());
  return (rise: at(tr - w / 360), set: at(tr + w / 360));
}

/// 走っている時間のうち、日の入り後（と日の出前）の分。earlierMin は、何分早く出れば明るいうちに着くか
({int darkMin, DateTime? from, DateTime sunset, int? earlierMin}) darkDrive(Timetable tt, LonLat p) {
  var dark = 0.0;
  DateTime? from;
  final days = <int, ({DateTime rise, DateTime set})>{};
  for (var i = 1; i < tt.rows.length; i++) {
    final b = tt.rows[i].arrive!;
    for (var t = tt.rows[i - 1].leave!; t.isBefore(b); t = t.add(const Duration(minutes: 1))) {
      final s = days[t.year * 400 + t.month * 32 + t.day] ??= sunTimes(t, p);
      if (!t.isBefore(s.set) || t.isBefore(s.rise)) {
        dark += math.min(60, b.difference(t).inMilliseconds / 1000);
        from ??= t;
      }
    }
  }
  final sun = sunTimes(tt.start, p), earlier = (tt.end.difference(sun.set).inMilliseconds / 300000).ceil() * 5;
  final ok = dark > 0 && earlier > 0 && tt.start.subtract(Duration(minutes: earlier)).isAfter(sun.rise);
  return (darkMin: jsRound(dark / 60), from: from, sunset: sun.set, earlierMin: ok ? earlier : null);
}

// ---------------------------------------------------------------- 回る順番

/// 回り方 1 通りの合計
class OrderSum {
  const OrderSum(this.order, {this.timeS = 0, this.narrowM = 0, this.rights = 0, this.yen = 0, this.cost = 0});
  final List<int> order; // 寄る所の番号（1 から）
  final double timeS, narrowM, yen, cost;
  final int rights;
  OrderSum operator +(OrderSum o) => OrderSum(order, timeS: timeS + o.timeS, narrowM: narrowM + o.narrowM, rights: rights + o.rights, yen: yen + o.yen, cost: cost + o.cost);
}

class OrderReply {
  const OrderReply(this.best, this.current, this.count);
  final OrderSum best, current;
  final int count;

  /// いまの順番のままでよい
  bool get keeps => best.order.join() == current.order.join();
}

List<List<int>> permutations(List<int> a) => a.length < 2
    ? [a]
    : [
        for (final (i, x) in a.indexed)
          for (final p in permutations([...a.sublist(0, i), ...a.sublist(i + 1)])) [x, ...p],
      ];

/// 寄る所を回る順番を全部比べる（5 か所で 120 通り）。地点どうしの経路を 1 度ずつ求め、足し合わせる。
/// 比べるのは「おすすめ」と同じ物差し。onStep が false を返したら、やめて null を返す
Future<OrderReply?> bestOrder(Ctx c, List<Object> nodes, Future<bool> Function(int done, int total) onStep) async {
  final n = nodes.length, p = c.params, leg = <(int, int), OrderSum>{};
  final perLoad = 60 / d((p['timeBenefit'] as J)['maxLoadPerMinuteSaved']), perYen = numOrNull(((p['toll'] as J)[c.options.tollPolicy] as J)['secPerYen']) ?? 0;
  // 行き先ごとにまとめる（ゴールからの表を使い回せる）
  final pairs = [
    for (var j = 1; j < n; j++)
      for (var i = 0; i < n - 1; i++)
        if (i != j && !(i == 0 && j == n - 1)) (i, j),
  ];
  for (final (k, (i, j)) in pairs.indexed) {
    if (nodes[i] == nodes[j]) {
      leg[(i, j)] = const OrderSum([]);
    } else {
      final arcs = findPath(c, [nodes[i], nodes[j]], (p['profiles'] as J)['recommended'] as J);
      if (arcs != null) {
        final s = summarize(c, arcs);
        leg[(i, j)] = OrderSum(const [], timeS: s.timeS, narrowM: s.narrowM, rights: s.rightTurns, yen: s.tollYen, cost: s.timeS + s.load * perLoad + s.tollYen * perYen);
      }
    }
    if (!await onStep(k + 1, pairs.length)) return null;
  }
  OrderSum? sum(List<int> o) {
    final path = [0, ...o, n - 1];
    var r = OrderSum(o);
    for (var i = 1; i < path.length; i++) {
      final l = leg[(path[i - 1], path[i])];
      if (l == null) return null;
      r += l;
    }
    return r;
  }

  final now = [for (var i = 1; i < n - 1; i++) i], current = sum(now), all = [for (final o in permutations(now)) ?sum(o)];
  if (all.isEmpty || current == null) return null;
  final best = all.reduce((a, b) => b.cost < a.cost ? b : a);
  // 差が 1 分に満たない順番は、いまの順番のままでよいとみなす
  return OrderReply(current.cost - best.cost >= 60 ? best : current, current, all.length);
}

/// 2 つの回り方の損得。時間・料金は払うもの、狭い道（50 m 以上）と右折は避けられるもの
String tradeoff(OrderSum a, OrderSum b) {
  final min = jsRound(a.timeS / 60) - jsRound(b.timeS / 60), yen = jsRound(a.yen - b.yen), rights = a.rights - b.rights;
  var narrow = jsRound(a.narrowM - b.narrowM);
  if (narrow.abs() < 50) narrow = 0;
  String sign(int n, String u) => '${n > 0 ? '＋' : '−'}$u';
  final len = narrow.abs() >= 1000 ? '${(narrow.abs() / 1000).toStringAsFixed(1)} km' : '${jsRound(narrow.abs() / 10) * 10} m';
  final get = [if (narrow != 0) '狭い道 ${sign(narrow, len)}', if (rights != 0) '右折 ${sign(rights, '${rights.abs()} 回')}'];
  final pay = [min != 0 ? sign(min, '${min.abs()} 分') : 'ほぼ同じ時間', if (yen != 0) sign(yen, '${yen.abs().toString().replaceAllMapped(RegExp(r'\B(?=(\d{3})+(?!\d))'), (_) => ',')} 円')];
  return get.isEmpty ? pay.join('・') : '${pay.join('・')}で、${get.join('・')}';
}

/// 「1 時間 30 分」の形
String hoursText(int min) => min < 60 ? '$min 分' : '${min ~/ 60} 時間${min % 60 > 0 ? ' ${min % 60} 分' : ''}';
