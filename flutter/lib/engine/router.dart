// 独自経路エンジン: 通行可否 → 候補生成 → コスト評価 → 比較（engine/router.js、要件 5章）
// 交差点の曲がり方を評価するため、弧（有向リンク）を状態にした A* で探索する（v0.9 §44）。
import 'dart:collection';
import 'dart:math' as math;
import 'dart:typed_data';

import 'core.dart';
import 'scoring.dart';

const maxVias = 5; // v0.9 §50

/// 通る地点は、交差点の番号か、(入口, 出口) の組（サービスエリアのように、入る所と出る所が違う寄り道。DEC-036・042）
String stopIn(Object s) => s is (String, String) ? s.$1 : s as String;
String stopOut(Object s) => s is (String, String) ? s.$2 : s as String;

class _Heap {
  final List<(double, Arc)> a = [];
  int get size => a.length;
  void push(double k, Arc v) {
    a.add((k, v));
    var i = a.length - 1;
    while (i > 0) {
      final p = (i - 1) >> 1;
      if (a[p].$1 <= a[i].$1) break;
      final t = a[p];
      a[p] = a[i];
      a[i] = t;
      i = p;
    }
  }

  (double, Arc) pop() {
    final top = a.first, last = a.removeLast();
    if (a.isNotEmpty) {
      a[0] = last;
      var i = 0;
      for (;;) {
        final l = 2 * i + 1, r = l + 1;
        var m = i;
        if (l < a.length && a[l].$1 < a[m].$1) m = l;
        if (r < a.length && a[r].$1 < a[m].$1) m = r;
        if (m == i) break;
        final t = a[m];
        a[m] = a[i];
        a[i] = t;
        i = m;
      }
    }
    return top;
  }
}

/// 区間の負荷の内訳。経路に入った区間を見るときに求める（全部の区間ぶんを作ると、広い範囲で遅い。DEC-051）
class LoadTable {
  LoadTable(this._g, this._v, this._o, this._params);
  final RoadGraph _g;
  final Vehicle _v;
  final RouteOptions _o;
  final J _params;
  final _memo = HashMap<String, RoadLoad>();
  RoadLoad operator [](String id) => _memo[id] ??= roadLoad(_g.links[id]!, _v, _o, _params);
}

class Ctx {
  Ctx({
    required this.graph,
    required this.vehicle,
    required this.options,
    required this.params,
    required this.barred,
    required this.arcBlocked,
    required this.load,
    required this.shut,
    required this.legal,
    required this.notes,
    required this.reportNotes,
    this.timed = const {},
    Map<String, String>? timedHit,
  }) : timedHit = timedHit ?? {};
  final RoadGraph graph;
  final Vehicle vehicle;
  final RouteOptions options;
  final J params;
  final Set<String> barred; // 通れない区間
  final Set<String> arcBlocked;
  final Map<int, List<J>> timed; // 弧の番号 → 時間帯の規制。着く見込みの時刻で見る（DEC-079）
  final Map<String, String> timedHit; // 探索で当たった規制。経路が出ないときの説明に使う
  final LoadTable load;
  final List<J> shut; // 条件で除外した区間。理由の文は、見せる分だけ blocked で作る（都市圏では数万件になる）
  final int legal; // 規制・寸法で除外した理由の数
  final List<String> notes;
  final Map<String, String> reportNotes;
  late final blocked = Blocked(this);
  int expanded = 0;
  _CostParts? _parts;
  final Map<String, Float64List> _own = {}; // 重みごとの、弧の手間
  final Map<String, _GoalTable> _goals = {}; // 新しいものから 3 つだけ（都市圏では 1 つ数 MB になる）

  /// ほかの区間も通れないことにしたもの
  Ctx without(Iterable<String> more) =>
      Ctx(graph: graph, vehicle: vehicle, options: options, params: params, barred: {...barred, ...more}, arcBlocked: arcBlocked, load: load, shut: shut, legal: legal, notes: notes, reportNotes: reportNotes, timed: timed, timedHit: timedHit);
}

/// 除外した区間の理由。文は読むときに作る
class Blocked extends ListBase<Reason> {
  Blocked(this._c);
  final Ctx _c;
  List<Reason> _of(J l) => [for (final r in checkPassable(l, _c.vehicle, _c.options, _c.params).reasons) Reason(r.kind, r.text, l['id'] as String)];
  late final List<Reason> _all = [for (final l in _c.shut) ..._of(l)];

  /// 見せる区間の分だけ作る
  List<Reason> only(bool Function(String linkId) want) => [
    for (final l in _c.shut)
      if (want(l['id'] as String)) ..._of(l),
  ];
  @override
  int get length => _all.length;
  @override
  set length(int _) => throw UnsupportedError('読むだけ');
  @override
  Reason operator [](int i) => _all[i];
  @override
  void operator []=(int i, Reason r) => throw UnsupportedError('読むだけ');
}

/// 探索の準備: 条件に応じた通行可否と、リンクごとの負荷をまとめて求める
Ctx prepare(RoadGraph g, Vehicle v, RouteOptions options, J params, [List<Object> stops = const []]) {
  final o = options.copyWith(
    endpoints: {
      for (final s in stops) ...[stopIn(s), stopOut(s)],
    },
  );
  final barred = HashSet<String>(), reportNotes = <String, String>{};
  final shut = <J>[], notes = <String>[], arcBlocked = <String>{}, timed = <int, List<J>>{};
  var legal = 0;
  for (final link in g.links.values) {
    final id = link['id'] as String;
    final c = checkPassable(link, v, o, params);
    final rn = reportNote(link, o.ownReports[id]);
    if (rn != null) reportNotes[id] = rn;
    if (!c.passable) {
      // 時間帯の規制は、出発の時刻ではなく、その道に着く見込みの時刻で見る（timed、DEC-079）
      if (!c.reasons.every((r) => r.timed)) barred.add(id);
      shut.add(link);
      legal += c.reasons.where((r) => r.kind != 'preference').length;
    }
    notes.addAll(c.notes);
    if (o.departAt == null) continue;
    final rules = [
      for (final r in jList(link['timeRules']))
        if (jList(r['windows']).isNotEmpty) r,
    ];
    if (rules.isEmpty) continue;
    for (final (from, dir) in [(link['from'], 'f'), (link['to'], 'r')]) {
      for (final a in g.out[from] ?? const <Arc>[]) {
        if (!identical(a.link, link) || a.dir != dir) continue;
        final own = [
          for (final r in rules)
            if (r['kind'] == 'closed' || (r['kind'] == 'oneway' && r['allowed'] != dir)) r,
        ];
        if (own.isNotEmpty) timed[a.i] = own;
      }
    }
  }
  return Ctx(graph: g, vehicle: v, options: o, params: params, barred: barred, arcBlocked: arcBlocked, load: LoadTable(g, v, o, params), shut: shut, legal: legal, notes: notes, reportNotes: reportNotes, timed: timed);
}

({double lambdaLoad, double lambdaYen}) _lambdas(J profile, J params, RouteOptions o) {
  final ll = profile['lambdaLoad'] == 'fromTimeBenefit' ? 60 / d((params['timeBenefit'] as J)['maxLoadPerMinuteSaved']) : d(profile['lambdaLoad']);
  final perYen = numOrNull(((params['toll'] as J)[o.tollPolicy] as J)['secPerYen']) ?? 0;
  return (lambdaLoad: ll, lambdaYen: perYen * d(profile['tollScale']));
}

double _arcCost(Ctx c, Arc a, ({double lambdaLoad, double lambdaYen}) lam) => linkTimeS(a.link) + lam.lambdaLoad * c.load[a.linkId].points + (lam.lambdaYen > 0 ? lam.lambdaYen * tollCostYen(a.link, c.options, c.params) : 0);

double _turnCost(Ctx c, Arc a, Arc b, ({double lambdaLoad, double lambdaYen}) lam) {
  final turn = drivenTurn(c.graph, a, b);
  return turnDelayS(c.graph, a, turn, c.params) + lam.lambdaLoad * intersectionLoad(c.graph, a, b, turn, c.vehicle, c.params).points + (lam.lambdaYen > 0 ? lam.lambdaYen * tollEntryYen(a.link, b.link, c.options, c.params) : 0) + hairpinCostS(c.graph, a, b); // 走れない折り返しは重くする（DEC-049）
}

/// 出発から s 秒後に弧 a へ入る見込みで、時間帯の規制に当たるか
bool _shutAt(Ctx c, Arc a, double s) {
  for (final r in c.timed[a.i] ?? const <J>[]) {
    if (timeRuleAhead(r, c.options.departAt, s, s + linkTimeS(a.link))) {
      c.timedHit[a.linkId] = '${a.name}: ${r['label']}';
      return true;
    }
  }
  return false;
}

/// 曲がる時間（着く見込みの時刻に足す）
double _turnS(Ctx c, Arc a, Arc b) => turnDelayS(c.graph, a, drivenTurn(c.graph, a, b), c.params);

/// 1 区間の探索（A*）。startArc があれば、その弧で到着した状態から出発する（経由地の接続用）
List<Arc>? search(Ctx c, String fromId, String toId, ({double lambdaLoad, double lambdaYen}) lam, {Arc? startArc, bool useHeuristic = true, double startS = 0}) {
  final g = c.graph, timed = c.timed.isNotEmpty, at = HashMap<String, double>(); // at: 弧の終わりに着く見込み（出発からの秒）
  double h(String id) => useHeuristic ? g.lowerBoundS(id, toId) : 0;
  final dist = HashMap<String, double>(), prev = HashMap<String, Arc?>();
  final heap = _Heap();
  c.expanded = 0;
  for (final arc in g.out[fromId]!) {
    if (c.barred.contains(arc.linkId) || c.arcBlocked.contains(arc.id)) continue;
    if (startArc != null && identical(arc.link, startArc.link)) continue; // 経由地で U ターンしない
    final c0 = (startArc != null ? _turnCost(c, startArc, arc, lam) : lam.lambdaYen * tollEntryYen(null, arc.link, c.options, c.params)) + _arcCost(c, arc, lam);
    if (timed) {
      final t = startS + (startArc != null ? _turnS(c, startArc, arc) : 0);
      if (_shutAt(c, arc, t)) continue;
      at[arc.id] = t + linkTimeS(arc.link);
    }
    if (c0 < (dist[arc.id] ?? double.infinity)) {
      dist[arc.id] = c0;
      prev[arc.id] = null;
      heap.push(c0 + h(arc.to), arc);
    }
  }
  while (heap.size > 0) {
    final (f, a) = heap.pop();
    final cost = dist[a.id]!;
    if (f > cost + h(a.to) + 1e-9) continue;
    c.expanded++;
    if (a.to == toId) {
      final path = <Arc>[];
      for (Arc? x = a; x != null; x = prev[x.id]) {
        path.add(x);
      }
      return path.reversed.toList();
    }
    for (final b in g.out[a.to]!) {
      if (identical(b.link, a.link)) continue; // その場での U ターンは候補にしない
      if (c.barred.contains(b.linkId) || c.arcBlocked.contains(b.id)) continue;
      final nc = cost + _turnCost(c, a, b, lam) + _arcCost(c, b, lam);
      if (nc < (dist[b.id] ?? double.infinity)) {
        if (timed) {
          final t = at[a.id]! + _turnS(c, a, b);
          if (_shutAt(c, b, t)) continue;
          at[b.id] = t + linkTimeS(b.link);
        }
        dist[b.id] = nc;
        prev[b.id] = a;
        heap.push(nc + h(b.to), b);
      }
    }
  }
  return null;
}

/// 数だけの優先度つきの列（広い道路網でも、物を作らずに回す）
class _NumHeap {
  final List<double> k = [];
  final List<int> v = [];
  double topKey = 0;
  bool get isEmpty => k.isEmpty;
  void clear() {
    k.clear();
    v.clear();
  }

  void push(double key, int val) {
    var i = k.length;
    k.add(key);
    v.add(val);
    while (i > 0) {
      final p = (i - 1) >> 1;
      if (k[p] <= key) break;
      k[i] = k[p];
      v[i] = v[p];
      i = p;
    }
    k[i] = key;
    v[i] = val;
  }

  int pop() {
    final id = v[0];
    topKey = k[0];
    final key = k.removeLast(), val = v.removeLast(), n = k.length;
    if (n > 0) {
      var i = 0;
      for (;;) {
        var c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && k[c + 1] < k[c]) c++;
        if (k[c] >= key) break;
        k[i] = k[c];
        v[i] = v[c];
        i = c;
      }
      k[i] = key;
      v[i] = val;
    }
    return id;
  }
}

/// 交差点の通し番号と、入ってくる弧の一覧（道路網ごとに 1 回だけ作る）
class _Reverse {
  _Reverse(RoadGraph g) : n = g.nodes.length, arcs = List.filled(g.arcCount, null), from = Int32List(g.arcCount), to = Int32List(g.arcCount), head = Int32List(g.nodes.length + 1), list = Int32List(g.arcCount) {
    var k = 0;
    for (final id in g.nodes.keys) {
      idx[id] = k++;
    }
    for (final as in g.out.values) {
      for (final a in as) {
        arcs[a.i] = a;
        from[a.i] = idx[a.from]!;
        to[a.i] = idx[a.to]!;
        head[to[a.i] + 1]++;
      }
    }
    for (var i = 0; i < n; i++) {
      head[i + 1] += head[i];
    }
    final at = Int32List.fromList(head);
    for (var i = 0; i < g.arcCount; i++) {
      list[at[to[i]]++] = i;
    }
  }
  final int n;
  final HashMap<String, int> idx = HashMap();
  final List<Arc?> arcs;
  final Int32List from, to, head, list;
}

final Expando<_Reverse> _reverse = Expando();

/// 弧ごとの時間・負荷・料金。候補ごとに重みだけ変えて使う（DEC-051）
class _CostParts {
  _CostParts(Ctx c) : t = Float64List(c.graph.arcCount), l = Float64List(c.graph.arcCount), y = Float64List(c.graph.arcCount), ok = Uint8List(c.graph.arcCount) {
    for (final as in c.graph.out.values) {
      for (final a in as) {
        if (c.barred.contains(a.linkId) || (c.arcBlocked.isNotEmpty && c.arcBlocked.contains(a.id))) continue;
        ok[a.i] = 1;
        t[a.i] = linkTimeS(a.link);
        l[a.i] = roadPoints(a.link, c.vehicle, c.options, c.params);
        y[a.i] = tollCostYen(a.link, c.options, c.params);
      }
    }
  }
  final Float64List t, l, y;
  final Uint8List ok;
}

/// ゴールからさかのぼって求めた「ここからゴールまで、少なくともこれだけかかる」の表（曲がる手間は 0 とみなすので、実際を超えない）。
/// A* の見積もりに使うと、余計な方向へ広がらない。答えは変わらない（DEC-036。engine/router.js の GoalTable）
class _GoalTable {
  _GoalTable(this.rev, this.own, String toId) : _d = Float64List(rev.n)..fillRange(0, rev.n, double.infinity), _done = Uint8List(rev.n) {
    final g = rev.idx[toId]!;
    _heap.push(0, g);
    _d[g] = 0;
  }
  final _Reverse rev;
  final Float64List own, _d;
  final Uint8List _done;
  final _NumHeap _heap = _NumHeap();
  double _radius = 0;

  /// 出発地の値が決まるまで広げる
  bool reach(String nodeId) {
    final goal = rev.idx[nodeId]!;
    while (_done[goal] == 0 && !_heap.isEmpty) {
      final u = _heap.pop();
      if (_done[u] == 1) continue;
      _done[u] = 1;
      _radius = _d[u];
      for (var k = rev.head[u]; k < rev.head[u + 1]; k++) {
        final a = rev.list[k], w = rev.from[a], nd = _d[u] + own[a];
        if (nd < _d[w]) {
          _d[w] = nd;
          _heap.push(nd, w);
        }
      }
    }
    if (_heap.isEmpty) _radius = double.infinity;
    return _done[goal] == 1;
  }

  /// 弧の先からゴールまでの見積もり。まだ決めていない所は、決めた範囲の外なので半径を返す
  double from(int arc) {
    final n = rev.to[arc];
    return _done[n] == 1 ? _d[n] : _radius;
  }
}

/// search と同じ答えを、ゴールからの表を見積もりに使って求める。広い道路網向け
List<Arc>? searchToGoal(Ctx c, String fromId, String toId, ({double lambdaLoad, double lambdaYen}) lam, {Arc? startArc, double startS = 0}) {
  final g = c.graph, timed = c.timed.isNotEmpty, rev = _reverse[g] ??= _Reverse(g);
  final lk = '${lam.lambdaLoad}|${lam.lambdaYen}', gk = '$lk|$toId', had = c._goals.remove(gk);
  final own = c._own[lk] ??= () {
    final p = c._parts ??= _CostParts(c), own = Float64List(g.arcCount);
    for (var i = 0; i < own.length; i++) {
      own[i] = p.ok[i] == 1 ? p.t[i] + lam.lambdaLoad * p.l[i] + lam.lambdaYen * p.y[i] : double.infinity;
    }
    return own;
  }();
  final goal = c._goals[gk] = had ?? _GoalTable(rev, own, toId);
  if (c._goals.length > 3) c._goals.remove(c._goals.keys.first);
  c.expanded = 0;
  if (!goal.reach(fromId)) return null;
  final dist = Float64List(g.arcCount)..fillRange(0, g.arcCount, double.infinity), prev = Int32List(g.arcCount), heap = _NumHeap(), at = timed ? Float64List(g.arcCount) : null;
  // enterS: 弧 b に入る見込み（出発からの秒）
  void relax(Arc b, double cost, int from, double Function() enterS) {
    if (!(cost < dist[b.i])) return;
    if (at != null) {
      final s = enterS();
      if (c.timed.containsKey(b.i) && _shutAt(c, b, s)) return;
      at[b.i] = s + linkTimeS(b.link);
    }
    dist[b.i] = cost;
    prev[b.i] = from;
    heap.push(cost + goal.from(b.i), b.i);
  }

  for (final arc in g.out[fromId]!) {
    if (own[arc.i] == double.infinity || (startArc != null && identical(arc.link, startArc.link))) continue; // 経由地で U ターンしない
    relax(arc, (startArc != null ? _turnCost(c, startArc, arc, lam) : lam.lambdaYen * tollEntryYen(null, arc.link, c.options, c.params)) + own[arc.i], -1, () => startS + (startArc != null ? _turnS(c, startArc, arc) : 0));
  }
  while (!heap.isEmpty) {
    final i = heap.pop(), a = rev.arcs[i]!, cost = dist[i];
    if (heap.topKey > cost + goal.from(i) + 1e-9) continue;
    c.expanded++;
    if (a.to == toId) {
      final path = <Arc>[];
      for (var x = i; x >= 0; x = prev[x]) {
        path.add(rev.arcs[x]!);
      }
      return path.reversed.toList();
    }
    for (final b in g.out[a.to]!) {
      // 曲がる負荷は 0 以上なので、区間だけで今の値を超えるなら、曲がり方を調べるまでもない
      if (identical(b.link, a.link) || own[b.i] == double.infinity || cost + own[b.i] >= dist[b.i]) continue;
      relax(b, cost + _turnCost(c, a, b, lam) + own[b.i], i, () => at![i] + _turnS(c, a, b));
    }
  }
  return null;
}

/// これより弧の多い道路網（都市圏）は searchToGoal を使う
const _wideArcs = 20000;

bool _leavesFree(Ctx c, Object stop) => stop is! String || c.options.stay.contains(stop);

/// 経由地を含む経路を求める
List<Arc>? findPath(Ctx c, List<Object> stops, J profile, {bool useHeuristic = true}) => findLegs(c, stops, profile, useHeuristic: useHeuristic)?.expand((x) => x).toList();

/// 経由地で分けた区間ごとの経路
List<List<Arc>>? findLegs(Ctx c, List<Object> stops, J profile, {bool useHeuristic = true}) {
  final lam = _lambdas(profile, c.params, c.options);
  final legs = <List<Arc>>[];
  var startS = 0.0; // 区間を出る見込み（出発からの秒。止まる時間を含む）
  for (var i = 0; i < stops.length - 1; i++) {
    final from = stopOut(stops[i]), to = stopIn(stops[i + 1]);
    final start = legs.isEmpty || _leavesFree(c, stops[i]) ? null : legs.last.last;
    final seg = useHeuristic && c.graph.arcCount > _wideArcs ? searchToGoal(c, from, to, lam, startArc: start, startS: startS) : search(c, from, to, lam, startArc: start, useHeuristic: useHeuristic, startS: startS);
    if (seg == null) return null;
    if (c.timed.isNotEmpty) {
      for (var k = 0; k < seg.length; k++) {
        final b = k > 0 ? seg[k - 1] : start;
        startS += linkTimeS(seg[k].link) + (b != null ? _turnS(c, b, seg[k]) : 0);
      }
      startS += c.options.stayS[stops[i + 1]] ?? 0;
    }
    legs.add(seg);
  }
  return legs;
}

class Maneuver {
  Maneuver(this.nodeId, this.turn, this.from, this.to, this.load);
  final String nodeId;
  final Turn turn;
  final Arc from, to;
  final InterLoad load;
}

class NarrowSpot {
  NarrowSpot(this.startIndex);
  final int startIndex;
  final List<String> names = [];
  double lengthM = 0;
  int maxLevel = 0;
  double? minWidthM;
  bool unknownWidth = false;
}

class Candidate {
  Candidate({required this.id, required this.label, required this.signature, required this.sameAs, required this.r});
  final String id, label, signature;
  final String? sameAs;
  final RouteSummary r;
  List<String> reasons = [], caveats = [];
  ({double minutesLonger, double loadSaved, double loadPerMinute, bool worth})? timeBenefit;
  int get timeMin => _jsRound(r.timeS / 60);
}

int _jsRound(double x) => (x + 0.5).floor();

class RouteSummary {
  RouteSummary({required this.arcs, required this.stops, this.legStarts = const [0], this.freeAt = const {}});
  final List<Arc> arcs;
  final List<String> stops; // 着く側の交差点
  final List<int> legStarts; // 寄る所で分けた区間の始まり（arcs の何番目か）
  final Set<int> freeAt; // 止まってから出る所（arcs の何番目か）
  late List<String> nodeIds;
  double distanceM = 0, timeS = 0, tollYen = 0, load = 0, roadPts = 0, interPts = 0;
  final Map<String, double> breakdown = {'width': 0, 'residential': 0, 'curve': 0, 'grade': 0, 'visibility': 0, 'confidence': 0};
  int stars = 0, conflictCount = 0, rightTurns = 0, unsignalRight = 0, visibilityUnknown = 0;
  double narrowM = 0, unknownWidthM = 0, rangeWidthM = 0, reportedM = 0;
  final List<double> levelM = [0, 0, 0, 0, 0, 0];
  List<String> unknownAttrs = [], reportNotes = [], regulationNotes = [], notes = [];
  final List<NarrowSpot> narrowSpots = [];
  String confidence = '低';
  Map<String, double> confidenceShare = {};
  bool usesExpressway = false, tollEstimated = false;
  final List<Maneuver> maneuvers = [];
}

/// 寄る所で分けた区間ごとの所要時間（合計は timeS と同じ）
List<double> legTimes(RoadGraph g, RouteSummary r, J params) {
  final out = [for (final _ in r.legStarts) 0.0];
  for (var i = 0, k = 0; i < r.arcs.length; i++) {
    while (k + 1 < r.legStarts.length && i >= r.legStarts[k + 1]) {
      k++;
    }
    out[k] += linkTimeS(r.arcs[i].link);
    if (i > 0 && !r.freeAt.contains(i)) out[k] += turnDelayS(g, r.arcs[i - 1], drivenTurn(g, r.arcs[i - 1], r.arcs[i]), params);
  }
  return out;
}

/// 経路を集計し、推奨理由と案内のもとになる情報を作る
RouteSummary summarize(Ctx c, List<Arc> arcs, [List<Object> stops = const [], List<int> legStarts = const [0]]) {
  final g = c.graph;
  final s = RouteSummary(
    arcs: arcs,
    stops: [for (final x in stops) stopIn(x)],
    legStarts: legStarts,
    freeAt: {
      for (var k = 1; k < legStarts.length; k++)
        if (_leavesFree(c, stops[k])) legStarts[k],
    },
  );
  final confM = {'high': 0.0, 'medium': 0.0, 'low': 0.0};
  final unknownAttrs = <String>{};
  final hot = <String>[]; // 通る見込みの時刻に当たる規制。先に見せる
  void note(String t, J rule, double a, double b) {
    if (s.regulationNotes.contains(t)) return;
    s.regulationNotes.add(t);
    if (c.options.departAt != null && timeRuleAhead(rule, c.options.departAt, a, b)) hot.add(t);
  }

  var goneS = 0.0; // 寄る所で止まる時間
  NarrowSpot? spot;
  for (var i = 0; i < arcs.length; i++) {
    final arc = arcs[i];
    final l = c.load[arc.linkId];
    final len = d(arc.link['lengthM']);
    s.distanceM += len;
    s.timeS += linkTimeS(arc.link);
    if (s.freeAt.contains(i)) goneS += c.options.stayS[stops[legStarts.indexOf(i)]] ?? 0;
    final outS = s.timeS + goneS, inS = outS - linkTimeS(arc.link);
    s.roadPts += l.points;
    for (final k in s.breakdown.keys.toList()) {
      s.breakdown[k] = s.breakdown[k]! + (l.parts[k] ?? 0);
    }
    s.levelM[l.level] += len;
    if (l.level >= 3) {
      s.narrowM += len;
      if (spot == null) {
        spot = NarrowSpot(i);
        s.narrowSpots.add(spot);
      }
      spot.lengthM += len;
      spot.maxLevel = math.max(spot.maxLevel, l.level);
      if (!spot.names.contains(arc.name)) spot.names.add(arc.name);
      if (l.width.widthM != null) spot.minWidthM = spot.minWidthM == null ? l.width.widthM : math.min(spot.minWidthM!, l.width.widthM!);
      if (l.width.status != 'measured') spot.unknownWidth = true;
    } else {
      spot = null;
    }
    confM[l.confidence] = confM[l.confidence]! + len;
    if (l.width.status == 'unknown') s.unknownWidthM += len;
    if (l.width.status == 'range') s.rangeWidthM += len;
    if (l.width.status == 'conflict') {
      s.conflictCount++;
      s.notes.add('${arc.name}: ${l.width.note}');
    }
    final rn = c.reportNotes[arc.linkId];
    if (rn != null) {
      s.reportedM += len;
      if (!s.reportNotes.contains(rn)) s.reportNotes.add(rn);
    }
    unknownAttrs.addAll(l.unknown);
    for (final rule in jList(arc.link['timeRules'])) {
      note('${arc.name}: ${rule['label']}', rule, inS, outS);
    }
    for (final r in jList(arc.link['regulations'])) {
      if (r['vehicleSpecific'] != true) continue;
      if (r['windows'] != null && jList(arc.link['timeRules']).any((x) => x['vehicleUnknown'] == true && '${x['label']}'.startsWith('${r['windows']}'))) continue; // 上で同じ規制を書いた
      final windows = [
        for (final m in RegExp(r'(\d\d):(\d\d)–(\d\d):(\d\d)').allMatches('${r['windows'] ?? ''}')) <String, dynamic>{'from': '${m[1]}${m[2]}', 'to': '${m[3]}${m[4]}'},
      ];
      note('${arc.name}: ${r['kind']}${r['windows'] != null ? '（${r['windows']}）' : ''}の規制あり（対象の車種は未確認）', {'windows': windows}, inS, outS);
    }
    if (i > 0 && !s.freeAt.contains(i)) {
      // 止まって用事をした所の前後は、曲がる動作に数えない
      final a = arcs[i - 1];
      final turn = drivenTurn(g, a, arc);
      final il = intersectionLoad(g, a, arc, turn, c.vehicle, c.params);
      s.timeS += turnDelayS(g, a, turn, c.params);
      s.interPts += il.points;
      if (il.visibilityUnknown && turn.maneuver != 'straight') s.visibilityUnknown++;
      if (turn.maneuver == 'right' || turn.maneuver == 'sharp-right') {
        s.rightTurns++;
        if (g.node(a.to)['signal'] != true) s.unsignalRight++;
      }
      s.maneuvers.add(Maneuver(a.to, turn, a, arc, il));
    }
  }
  s.regulationNotes = [...hot, ...s.regulationNotes.where((t) => !hot.contains(t))];
  double share(double m) => s.distanceM > 0 ? m / s.distanceM : 0;
  s.confidence = share(confM['high']!) >= 0.8 ? '高' : (share(confM['high']! + confM['medium']!) >= 0.8 ? '中' : '低');
  s.confidenceShare = {'high': share(confM['high']!), 'medium': share(confM['medium']!), 'low': share(confM['low']!)};
  s.load = s.roadPts + s.interPts;
  s.stars = starsOf(s.distanceM > 0 ? s.load / (s.distanceM / 1000) : 0, c.params);
  s.nodeIds = [arcs.first.from, ...arcs.map((a) => a.to)];
  s.unknownAttrs = unknownAttrs.toList();
  s.tollYen = routeTollYen(arcs.map((a) => a.link), c.options, c.params);
  s.tollEstimated = arcs.any((a) => a.link['tollSys'] != null && a.link['toll'] == null);
  s.usesExpressway = arcs.any((a) => a.link['expressway'] == true);
  return s;
}

class Plan {
  Plan.ok(this.candidates, this.blocked, this.notes, this.vehicle, this.options) : ok = true, message = '', timeShut = false;
  Plan.fail(this.message, this.blocked, this.notes, this.vehicle, this.options, {this.timeShut = false}) : ok = false, candidates = const [];
  final bool ok, timeShut; // timeShut: 通る見込みの時刻の規制に当たって、経路が出なかった
  final String message;
  final List<Candidate> candidates;
  final List<Reason> blocked;
  final List<String> notes;
  final Vehicle vehicle;
  final RouteOptions options;
}

/// 候補を作って比較する（v0.9 §15）
Plan planRoutes(RoadGraph g, List<Object> stopsIn, Vehicle v, RouteOptions options, J params) {
  final stops = <Object>[
    for (var i = 0; i < stopsIn.length; i++)
      if (i == 0 || stopsIn[i] != stopsIn[i - 1]) stopsIn[i],
  ];
  if (stops.length - 2 > maxVias) return Plan.fail('経由地は $maxVias か所までです。経由地を減らしてください。', const [], const [], v, options);
  if (stops.length < 2) return Plan.fail('出発地と目的地が同じです。別の目的地を選んでください。', const [], const [], v, options);
  final c = prepare(g, v, options, params, stops);
  final profiles = params['profiles'] as J;
  final found = <Candidate>[];
  void add(String id, String label, List<List<Arc>> legs) {
    final arcs = [for (final l in legs) ...l], starts = [0];
    for (final l in legs.take(legs.length - 1)) {
      starts.add(starts.last + l.length);
    }
    final s = summarize(c, arcs, stops, starts);
    final sig = arcs.map((a) => a.id).join('>');
    final same = found.where((f) => f.signature == sig).firstOrNull;
    found.add(Candidate(id: id, label: label, signature: sig, sameAs: same?.id, r: s));
  }

  for (final id in ['recommended', 'fast', 'easy']) {
    final profile = profiles[id] as J;
    final arcs = findLegs(c, stops, profile);
    if (arcs != null) add(id, profile['label'] as String, arcs);
  }
  final rec = found.where((x) => x.id == 'recommended').firstOrNull;
  if (rec != null && rec.r.tollYen > 0 && options.tollPolicy != 'never') {
    final arcs = findLegs(
      c.without([
        for (final l in g.links.values)
          if (l['tollRoad'] == true) l['id'] as String,
      ]),
      stops, profiles['recommended'] as J,
    );
    if (arcs != null) add('noToll', '有料道路回避', arcs);
  }
  final opts = c.options.copyWith(endpoints: const {}, stay: const {}, stayS: const {});
  if (found.isEmpty) {
    final hit = c.timedHit.values.toSet();
    if (hit.isNotEmpty) return Plan.fail('条件に合う経路が見つかりません。通る見込みの時刻に規制で通れない道があります（${hit.take(2).join('、')}${hit.length > 2 ? ' ほか' : ''}）。出発の時刻を変えると通れることがあります。', c.blocked, c.notes, v, opts, timeShut: true);
    return Plan.fail(c.legal > 0 ? '条件に合う経路が見つかりません。車両の寸法・規制・狭い道路の設定で通れない区間があります。除外の理由を確認してください。' : '条件に合う経路が見つかりません。高速道路・有料道路の設定を変えて再計算してください。', c.blocked, c.notes, v, opts);
  }
  _addReasons(found, params);
  return Plan.ok(found, c.blocked, c.notes, v, opts);
}

String km1(double m) => (m / 1000).toStringAsFixed(1);
String _yen(double y) => y.round().toString().replaceAllMapped(RegExp(r'\B(?=(\d{3})+(?!\d))'), (_) => ',');

/// 推奨理由（v0.9 §64 の説明可能性）。データ不足は「不明」「安全側」と明示する
void _addReasons(List<Candidate> cands, J params) {
  final fast = cands.where((x) => x.id == 'fast').firstOrNull;
  final minTime = cands.map((x) => x.r.timeS).reduce(math.min);
  final minLoad = cands.map((x) => x.r.load).reduce(math.min);
  final minToll = cands.map((x) => x.r.tollYen).reduce(math.min);
  for (final c in cands) {
    final r = <String>[];
    if (fast != null && c != fast && c.signature != fast.signature) {
      final dt = (c.r.timeS - fast.r.timeS) / 60, dl = fast.r.load - c.r.load, dn = fast.r.narrowM - c.r.narrowM;
      final longer = _jsRound(dt) >= 1 ? '${_jsRound(dt)} 分' : '1 分足らず';
      if (dt > 0 && dn > 0) {
        r.add('$longer長くなりますが、狭い道路を ${km1(dn)} km 回避します');
      } else if (dt > 0 && dl > 0) {
        r.add('$longer長くなりますが、運転負荷が ${dl.toStringAsFixed(1)} 点小さくなります');
      }
      if (dt > 0 && dl > 0) {
        final ratio = dl / dt;
        c.timeBenefit = (minutesLonger: dt, loadSaved: dl, loadPerMinute: ratio, worth: ratio > d((params['timeBenefit'] as J)['maxLoadPerMinuteSaved']));
      }
    }
    if (c.r.timeS == minTime) r.add('候補の中で到着がもっとも早い');
    if (c.r.load == minLoad) r.add('候補の中で運転負荷がもっとも小さい');
    if (c.id == 'noToll') {
      final rec = cands.where((x) => x.id == 'recommended').firstOrNull;
      if (rec != null && rec.r.tollYen > 0) {
        final dt = _jsRound((c.r.timeS - rec.r.timeS) / 60);
        r.insert(
          0,
          'おすすめより料金が ${_yen(rec.r.tollYen)} 円安く、${dt > 0
              ? '$dt 分長くなります'
              : dt < 0
              ? '${-dt} 分短くなります'
              : '時間はほぼ同じです'}',
        );
      }
    }
    if (c.r.tollYen > 0) {
      r.add('有料区間あり ${_yen(c.r.tollYen)} 円');
    } else if (minToll == 0) {
      r.add('料金なし');
    }
    if (c.r.narrowM >= 50) r.add('狭い道路（狭路レベル 3 以上）${km1(c.r.narrowM)} km');
    if (c.r.rightTurns > 0) r.add('右折 ${c.r.rightTurns} 回（うち信号なし ${c.r.unsignalRight} 回）');
    final cv = <String>[];
    if (c.r.unknownWidthM > 0) cv.add('幅員不明 ${km1(c.r.unknownWidthM)} km は安全側（狭いかもしれない前提）で評価');
    if (c.r.rangeWidthM > 0) cv.add('幅員が区分でしか分からない区間 ${km1(c.r.rangeWidthM)} km は区分の下限（安全側）で評価');
    if (c.r.conflictCount > 0) cv.add('出典の食い違い ${c.r.conflictCount} か所（狭い方の値で評価）');
    if (c.r.visibilityUnknown > 0) cv.add('曲がる交差点の見通し ${c.r.visibilityUnknown} か所は不明');
    if (c.r.tollEstimated) cv.add('料金は普通車の目安（割引・時間帯で変わる）');
    final crossings = c.r.arcs.where((a) => (numOrNull(a.link['delayS']) ?? 0) > 0);
    if (crossings.isNotEmpty) cv.add('踏切 ${crossings.length} か所（待ち時間の見込み 計 ${math.max(1, _jsRound(crossings.fold(0.0, (s, a) => s + d(a.link['delayS'])) / 60))} 分を含む）');
    final jamMin = _jsRound(c.r.arcs.fold(0.0, (s, a) => s + (numOrNull(a.link['trafficS']) ?? 0)) / 60);
    if (jamMin >= 1) cv.add('ふだんの混雑の見込み $jamMin 分を含む（平日の調査の平均。事故・行事・季節の混雑は含まない）');
    if (c.r.regulationNotes.isNotEmpty) {
      cv.add('時間帯・車種による規制 ${c.r.regulationNotes.length} か所（${c.r.regulationNotes.take(2).join('、')}${c.r.regulationNotes.length > 2 ? ' ほか' : ''}）');
    }
    if (c.r.unknownAttrs.isNotEmpty) cv.add('${c.r.unknownAttrs.join('・')}のデータがない区間あり（負荷 0 として計算）');
    c.reasons = r;
    c.caveats = cv;
  }
}

/// 目印の優先度（prep/poi.js と同じ）
const landmarkPriority = {
  '駅': 1,
  '役所': 2,
  'コンビニ': 3,
  'ガソリンスタンド': 3,
  '警察': 4,
  '消防署': 4,
  '郵便局': 4,
  '銀行': 5,
  'スーパー': 5,
  '商業施設': 5,
  'ファストフード': 6,
  'ホームセンター': 6,
  '病院': 6,
  'ドラッグストア': 7,
  '車の販売店': 7,
  '薬局': 8,
  '飲食店': 9,
};

class Step {
  Step({required this.kind, required this.text, required this.nodeId, required this.distanceM, this.maneuver, this.roadName, this.city, this.signal = false, this.signalOrdinal, this.landmark});
  final String kind, text, nodeId; // kind: start / turn / via / arrive
  final double distanceM; // 前の案内からの距離
  final String? maneuver, roadName, city;
  final bool signal;
  final int? signalOrdinal;
  final J? landmark;
}

/// 案内の手順。viaNames は寄る所の名前（止まる所に着くことを伝える）。曲がる場所は交差点名 → 「◯つ目の信号」 → 目印の地物で伝える（v0.9 §18）
List<Step> buildGuidance(RoadGraph g, RouteSummary route, {List<String> viaNames = const []}) {
  final steps = <Step>[];
  var turns = 0;
  var sinceM = 0.0;
  var signals = 0;
  final first = route.arcs.first;
  steps.add(Step(kind: 'start', text: '${first.name}を進みます', roadName: first.name, nodeId: first.from, city: g.node(first.from)['city'] as String?, distanceM: 0));
  for (var i = 0; i < route.arcs.length; i++) {
    final arc = route.arcs[i];
    if (route.freeAt.contains(i)) {
      final k = route.legStarts.indexOf(i) - 1, at = route.arcs[i - 1].to;
      steps.add(Step(kind: 'via', text: '${k < viaNames.length ? viaNames[k] : '寄る所'}に到着', roadName: arc.name, nodeId: at, city: g.node(at)['city'] as String?, distanceM: sinceM));
      sinceM = 0;
      signals = 0;
    } else if (i > 0) {
      final m = route.maneuvers[turns++];
      final nameChanged = m.from.name != arc.name;
      final isVia = route.stops.length > 2 && route.stops.sublist(1, route.stops.length - 1).contains(m.nodeId);
      if (m.turn.maneuver != 'straight' || nameChanged || isVia) {
        final node = g.node(m.nodeId);
        final act = maneuverLabel[m.turn.maneuver]!;
        final lm = g.landmarkNear(m.nodeId, landmarkPriority);
        final ord = node['signal'] == true ? signals + 1 : null;
        var where = '';
        if (node['name'] != null) {
          where = '${node['name']}を';
        } else if (ord != null && ord <= 3) {
          where = '${ord == 1 ? '次の' : '$ord つ目の'}信号を';
        } else if (lm != null) {
          where = '${lm['name']}のある交差点を';
        }
        final hint = lm != null && !where.startsWith('${lm['name']}') ? '（目印：${lm['name']}）' : '';
        steps.add(
          Step(
            kind: isVia ? 'via' : 'turn',
            maneuver: m.turn.maneuver,
            nodeId: m.nodeId,
            text: '$where$act$hint、${arc.name}へ${isVia ? '（経由地）' : ''}',
            roadName: arc.name,
            city: node['city'] as String?,
            distanceM: sinceM,
            signal: node['signal'] == true,
            signalOrdinal: ord,
            landmark: lm,
          ),
        );
        sinceM = 0;
        signals = 0;
      } else if (g.node(m.nodeId)['signal'] == true) {
        signals++;
      }
    }
    sinceM += d(arc.link['lengthM']);
  }
  final last = route.arcs.last;
  steps.add(Step(kind: 'arrive', text: '${g.node(last.to)['name'] ?? '目的地'}に到着', nodeId: last.to, city: g.node(last.to)['city'] as String?, roadName: last.name, distanceM: sinceM));
  return steps;
}
