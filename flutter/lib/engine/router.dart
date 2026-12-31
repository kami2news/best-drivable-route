// 独自経路エンジン: 通行可否 → 候補生成 → コスト評価 → 比較（engine/router.js、要件 5章）
// 交差点の曲がり方を評価するため、弧（有向リンク）を状態にした A* で探索する（v0.9 §44）。
import 'dart:collection';
import 'dart:math' as math;

import 'core.dart';
import 'scoring.dart';

const maxVias = 5; // v0.9 §50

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

class Ctx {
  Ctx({
    required this.graph,
    required this.vehicle,
    required this.options,
    required this.params,
    required this.pass,
    required this.arcBlocked,
    required this.load,
    required this.blocked,
    required this.notes,
    required this.reportNotes,
  });
  final RoadGraph graph;
  final Vehicle vehicle;
  final RouteOptions options;
  final J params;
  final Map<String, bool> pass;
  final Set<String> arcBlocked;
  final Map<String, RoadLoad> load;
  final List<Reason> blocked;
  final List<String> notes;
  final Map<String, String> reportNotes;
  int expanded = 0;

  Ctx withPass(Map<String, bool> p) =>
      Ctx(graph: graph, vehicle: vehicle, options: options, params: params, pass: p, arcBlocked: arcBlocked, load: load, blocked: blocked, notes: notes, reportNotes: reportNotes);
}

/// 探索の準備: 条件に応じた通行可否と、リンクごとの負荷をまとめて求める
Ctx prepare(RoadGraph g, Vehicle v, RouteOptions options, J params, [List<String> stops = const []]) {
  final o = options.copyWith(endpoints: stops.toSet());
  final pass = <String, bool>{}, load = <String, RoadLoad>{}, reportNotes = <String, String>{};
  final blocked = <Reason>[], notes = <String>[], arcBlocked = <String>{};
  for (final link in g.links.values) {
    final id = link['id'] as String;
    final c = checkPassable(link, v, o, params);
    pass[id] = c.passable;
    final rn = reportNote(link, o.ownReports[id]);
    if (rn != null) reportNotes[id] = rn;
    if (!c.passable) blocked.addAll(c.reasons.map((r) => Reason(r.kind, r.text, id)));
    notes.addAll(c.notes);
    load[id] = roadLoad(link, v, o, params);
    for (final rule in jList(link['timeRules'])) {
      if (rule['kind'] == 'oneway' && timeRuleActive(rule, o.departAt)) arcBlocked.add('$id:${rule['allowed'] == 'f' ? 'r' : 'f'}');
    }
  }
  return Ctx(graph: g, vehicle: v, options: o, params: params, pass: pass, arcBlocked: arcBlocked, load: load, blocked: blocked, notes: notes, reportNotes: reportNotes);
}

({double lambdaLoad, double lambdaYen}) _lambdas(J profile, J params, RouteOptions o) {
  final ll = profile['lambdaLoad'] == 'fromTimeBenefit' ? 60 / d((params['timeBenefit'] as J)['maxLoadPerMinuteSaved']) : d(profile['lambdaLoad']);
  final perYen = numOrNull(((params['toll'] as J)[o.tollPolicy] as J)['secPerYen']) ?? 0;
  return (lambdaLoad: ll, lambdaYen: perYen * d(profile['tollScale']));
}

double _arcCost(Ctx c, Arc a, ({double lambdaLoad, double lambdaYen}) lam) => linkTimeS(a.link) + lam.lambdaLoad * c.load[a.linkId]!.points + (lam.lambdaYen > 0 ? lam.lambdaYen * tollCostYen(a.link, c.options, c.params) : 0);

double _turnCost(Ctx c, Arc a, Arc b, ({double lambdaLoad, double lambdaYen}) lam) {
  final turn = classifyTurn(c.graph, a, b);
  return turnDelayS(c.graph, a, turn, c.params) + lam.lambdaLoad * intersectionLoad(c.graph, a, b, turn, c.vehicle, c.params).points + (lam.lambdaYen > 0 ? lam.lambdaYen * tollEntryYen(a.link, b.link, c.options, c.params) : 0) + (isHairpin(c.graph, a, b) ? _hairpinCostS : 0); // 走れない折り返しは重くする。禁止にはしない（DEC-049）
}

const _hairpinCostS = 900.0;

/// 1 区間の探索（A*）。startArc があれば、その弧で到着した状態から出発する（経由地の接続用）
List<Arc>? search(Ctx c, String fromId, String toId, ({double lambdaLoad, double lambdaYen}) lam, {Arc? startArc, bool useHeuristic = true}) {
  final g = c.graph;
  double h(String id) => useHeuristic ? g.lowerBoundS(id, toId) : 0;
  final dist = HashMap<String, double>(), prev = HashMap<String, Arc?>();
  final heap = _Heap();
  c.expanded = 0;
  for (final arc in g.out[fromId]!) {
    if (c.pass[arc.linkId] != true || c.arcBlocked.contains(arc.id)) continue;
    if (startArc != null && identical(arc.link, startArc.link)) continue; // 経由地で U ターンしない
    final c0 = (startArc != null ? _turnCost(c, startArc, arc, lam) : lam.lambdaYen * tollEntryYen(null, arc.link, c.options, c.params)) + _arcCost(c, arc, lam);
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
      if (c.pass[b.linkId] != true || c.arcBlocked.contains(b.id)) continue;
      final nc = cost + _turnCost(c, a, b, lam) + _arcCost(c, b, lam);
      if (nc < (dist[b.id] ?? double.infinity)) {
        dist[b.id] = nc;
        prev[b.id] = a;
        heap.push(nc + h(b.to), b);
      }
    }
  }
  return null;
}

/// 経由地を含む経路を求める
List<Arc>? findPath(Ctx c, List<String> stops, J profile, {bool useHeuristic = true}) {
  final lam = _lambdas(profile, c.params, c.options);
  final arcs = <Arc>[];
  for (var i = 0; i < stops.length - 1; i++) {
    final seg = search(c, stops[i], stops[i + 1], lam, startArc: arcs.isEmpty ? null : arcs.last, useHeuristic: useHeuristic);
    if (seg == null) return null;
    arcs.addAll(seg);
  }
  return arcs;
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
  RouteSummary({required this.arcs, required this.stops});
  final List<Arc> arcs;
  final List<String> stops;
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

/// 経路を集計し、推奨理由と案内のもとになる情報を作る
RouteSummary summarize(Ctx c, List<Arc> arcs, [List<String> stops = const []]) {
  final g = c.graph;
  final s = RouteSummary(arcs: arcs, stops: stops);
  final confM = {'high': 0.0, 'medium': 0.0, 'low': 0.0};
  final unknownAttrs = <String>{};
  NarrowSpot? spot;
  for (var i = 0; i < arcs.length; i++) {
    final arc = arcs[i];
    final l = c.load[arc.linkId]!;
    final len = d(arc.link['lengthM']);
    s.distanceM += len;
    s.timeS += linkTimeS(arc.link);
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
      final t = '${arc.name}: ${rule['label']}';
      if (!s.regulationNotes.contains(t)) s.regulationNotes.add(t);
    }
    for (final r in jList(arc.link['regulations'])) {
      if (r['vehicleSpecific'] != true) continue;
      final t = '${arc.name}: ${r['kind']}${r['windows'] != null ? '（${r['windows']}）' : ''}の規制あり（対象の車種は未確認）';
      if (!s.regulationNotes.contains(t)) s.regulationNotes.add(t);
    }
    if (i > 0) {
      final a = arcs[i - 1];
      final turn = classifyTurn(g, a, arc);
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
  Plan.ok(this.candidates, this.blocked, this.notes, this.vehicle, this.options) : ok = true, message = '';
  Plan.fail(this.message, this.blocked, this.notes, this.vehicle, this.options) : ok = false, candidates = const [];
  final bool ok;
  final String message;
  final List<Candidate> candidates;
  final List<Reason> blocked;
  final List<String> notes;
  final Vehicle vehicle;
  final RouteOptions options;
}

/// 候補を作って比較する（v0.9 §15）
Plan planRoutes(RoadGraph g, List<String> stopsIn, Vehicle v, RouteOptions options, J params) {
  final stops = <String>[
    for (var i = 0; i < stopsIn.length; i++)
      if (i == 0 || stopsIn[i] != stopsIn[i - 1]) stopsIn[i],
  ];
  if (stops.length - 2 > maxVias) return Plan.fail('経由地は $maxVias か所までです。経由地を減らしてください。', const [], const [], v, options);
  if (stops.length < 2) return Plan.fail('出発地と目的地が同じです。別の目的地を選んでください。', const [], const [], v, options);
  final c = prepare(g, v, options, params, stops);
  final profiles = params['profiles'] as J;
  final found = <Candidate>[];
  void add(String id, String label, List<Arc> arcs) {
    final s = summarize(c, arcs, stops);
    final sig = arcs.map((a) => a.id).join('>');
    final same = found.where((f) => f.signature == sig).firstOrNull;
    found.add(Candidate(id: id, label: label, signature: sig, sameAs: same?.id, r: s));
  }

  for (final id in ['recommended', 'fast', 'easy']) {
    final profile = profiles[id] as J;
    final arcs = findPath(c, stops, profile);
    if (arcs != null) add(id, profile['label'] as String, arcs);
  }
  final rec = found.where((x) => x.id == 'recommended').firstOrNull;
  if (rec != null && rec.r.tollYen > 0 && options.tollPolicy != 'never') {
    final pass = Map<String, bool>.from(c.pass);
    for (final l in g.links.values) {
      if (l['tollRoad'] == true) pass[l['id'] as String] = false;
    }
    final arcs = findPath(c.withPass(pass), stops, profiles['recommended'] as J);
    if (arcs != null) add('noToll', '有料道路回避', arcs);
  }
  final opts = c.options.copyWith(endpoints: const {});
  if (found.isEmpty) {
    final legal = c.blocked.where((b) => b.kind != 'preference').length;
    return Plan.fail(legal > 0 ? '条件に合う経路が見つかりません。車両の寸法・規制・狭い道路の設定で通れない区間があります。除外の理由を確認してください。' : '条件に合う経路が見つかりません。高速道路・有料道路の設定を変えて再計算してください。', c.blocked, c.notes, v, opts);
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

/// 案内の手順。曲がる場所は交差点名 → 「◯つ目の信号」 → 目印の地物で伝える（v0.9 §18）
List<Step> buildGuidance(RoadGraph g, RouteSummary route) {
  final steps = <Step>[];
  var sinceM = 0.0;
  var signals = 0;
  final first = route.arcs.first;
  steps.add(Step(kind: 'start', text: '${first.name}を進みます', roadName: first.name, nodeId: first.from, city: g.node(first.from)['city'] as String?, distanceM: 0));
  for (var i = 0; i < route.arcs.length; i++) {
    final arc = route.arcs[i];
    if (i > 0) {
      final m = route.maneuvers[i - 1];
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
