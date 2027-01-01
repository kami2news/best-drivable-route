// 通行可否（ハード）と快適性コスト（ソフト）を分けて評価する（engine/scoring.js、v0.9 §8〜§13・§27・§46）
import 'dart:math' as math;

import 'core.dart';

double _clamp01(double v) => math.max(0, math.min(1, v));

/// 幅員と車幅から狭路レベル 0〜5（v0.9 §11.1）
int narrowLevelOf(double widthM, bool oneway, double vehicleWidthM, J params) {
  final n = params['narrow'] as J;
  final m = widthM - vehicleWidthM;
  final p = oneway ? double.infinity : widthM - 2 * vehicleWidthM;
  final l3 = n['level3'] as J, l2 = n['level2'] as J, l1 = n['level1'] as J;
  if (m < d(n['level5MaxSingleM'])) return 5;
  if (m < d(n['level4MaxSingleM'])) return 4;
  if (m < d(l3['single']) || p < d(l3['passing'])) return 3;
  if (m < d(l2['single']) || p < d(l2['passing'])) return 2;
  if (m < d(l1['single']) || p < d(l1['passing'])) return 1;
  return 0;
}

/// 車幅ごとに「この幅員未満なら狭路レベル k」の境目（L5→L1）
List<({int level, double twoWayM, double onewayM})> narrowThresholds(double v, J params) {
  final n = params['narrow'] as J;
  double r(double x) => (x * 100 - 1e-6).ceil() / 100;
  final rows = [
    (5, d(n['level5MaxSingleM']), double.negativeInfinity),
    (4, d(n['level4MaxSingleM']), double.negativeInfinity),
    (3, d((n['level3'] as J)['single']), d((n['level3'] as J)['passing'])),
    (2, d((n['level2'] as J)['single']), d((n['level2'] as J)['passing'])),
    (1, d((n['level1'] as J)['single']), d((n['level1'] as J)['passing'])),
  ];
  return [for (final x in rows) (level: x.$1, onewayM: r(v + x.$2), twoWayM: r(math.max(v + x.$2, 2 * v + x.$3)))];
}

class WidthRes {
  const WidthRes({required this.cls, required this.status, required this.level, required this.passLevel, required this.widthM, required this.maxM, required this.hardBlocked, required this.note});
  final String cls, status, note; // status: measured / conflict / range / unknown
  final int level;
  final int? passLevel;
  final double? widthM, maxM;
  final bool hardBlocked;
}

double _r2(double x) => (x * 100).round() / 100;
String _n(num x) => x == x.roundToDouble() ? x.toInt().toString() : x.toString();

/// 幅員を区分ごとに解決する（DB に前計算して溜める値と同じもの）
WidthRes resolveWidthByClass(J link, String clsId, J params) {
  final cls = vehicleClasses[clsId]!;
  final jw = cls.judgeWidthM;
  final oneway = link['oneway'] == true;
  final hardMin = d((params['hard'] as J)['minClearanceM']);
  final wb = jOf(link['widthBounds']);
  final upper = numOrNull(wb?['upperM']) ?? double.infinity;
  final lower = numOrNull(wb?['lowerM']) ?? 0.0;
  final raw = isNum(link['effectiveWidthM'])
      ? [d(link['effectiveWidthM'])]
      : [
          for (final w in jList(link['widths']))
            if (isNum(w['valueM'])) d(w['valueM']),
        ];
  final values = [for (final v in raw) math.min(v, upper)];
  final capped = raw.any((v) => v > upper);
  final wr = jOf(link['widthRange']);
  if (values.isEmpty && wr != null && isNum(wr['minM']) && isNum(wr['maxM'])) {
    var minM = d(wr['minM']), maxM = d(wr['maxM']);
    final notes = <String>[];
    if (lower > minM && lower <= maxM) {
      minM = lower;
      notes.add('下限 ${_n(lower)} m（${wb?['lowerSource'] ?? '手がかり'}）');
    }
    if (upper < maxM && upper >= minM) {
      maxM = _r2(upper);
      notes.add('上限 ${_n(maxM)} m（${wb?['upperSource'] ?? '手がかり'}）');
    }
    return WidthRes(
      cls: clsId,
      status: 'range',
      level: narrowLevelOf(minM, oneway, jw, params),
      passLevel: narrowLevelOf(maxM, oneway, jw, params),
      widthM: minM,
      maxM: maxM,
      hardBlocked: maxM < jw + hardMin,
      note: '幅員区分 ${wr['label'] ?? '${_n(d(wr['minM']))}〜${_n(d(wr['maxM']))} m'}${notes.isEmpty ? '' : '、${notes.join('、')}'}（安全側に ${_n(minM)} m で評価）',
    );
  }
  if (values.isEmpty) {
    final level = ((params['unknownWidthLevel'] as J)[link['roadClass']] as num?)?.toInt() ?? 4;
    return WidthRes(cls: clsId, status: 'unknown', level: level, passLevel: null, widthM: null, maxM: null, hardBlocked: false, note: '幅員不明（安全側に狭路レベル $level とみなす）');
  }
  final mn = values.reduce(math.min), mx = values.reduce(math.max);
  final level = narrowLevelOf(mn, oneway, jw, params);
  final hard = mx < jw + hardMin;
  if (mx - mn > 1.0) {
    return WidthRes(
      cls: clsId,
      status: 'conflict',
      level: level,
      passLevel: narrowLevelOf(mx, oneway, jw, params),
      widthM: mn,
      maxM: mx,
      hardBlocked: hard,
      note: '出典により幅員が ${_n(mn)}〜${_n(mx)} m と食い違う（安全側に ${_n(mn)} m で評価）',
    );
  }
  return WidthRes(cls: clsId, status: 'measured', level: level, passLevel: level, widthM: mn, maxM: mx, hardBlocked: hard, note: '幅員 ${_n(mn)} m${capped ? '（建物のすき間 ${_n(upper)} m で抑えた）' : ''}');
}

/// 同じリンク・同じ区分の結果は覚えておく（探索で何度も呼ぶため）。小さい入れ物（WidthMemo）ならその中に、ほかは外の表に置く
typedef WidthOf = (J params, String cls, WidthRes w);
mixin WidthMemo {
  WidthOf? widthMemo;
}
final Expando<WidthOf> _widthCache = Expando();

/// 同じ中身の結果は 1 つにまとめる（都市圏は 30 万区間あっても、中身は千種類ほど）
final _sameWidth = <(String, String, int, int?, double?, double?, bool), WidthOf>{};
WidthOf _shared(J params, String cls, WidthRes w) {
  final k = (cls, w.note, w.level, w.passLevel, w.widthM, w.maxM, w.hardBlocked), had = _sameWidth[k];
  if (had != null && identical(had.$1, params)) return had;
  if (_sameWidth.length > 20000) _sameWidth.clear();
  return _sameWidth[k] = (params, cls, w);
}

WidthRes resolveWidth(J link, Vehicle v, J params) {
  final clsId = classOfWidth(v.widthM).id;
  final memo = link is WidthMemo ? link as WidthMemo : null, had = memo != null ? memo.widthMemo : _widthCache[link]; // 車は 1 回の計算で 1 種類なので、最後の 1 つだけ覚える
  if (had != null && identical(had.$1, params) && had.$2 == clsId) return had.$3;
  final now = _shared(params, clsId, resolveWidthByClass(link, clsId, params));
  memo != null ? memo.widthMemo = now : _widthCache[link] = now;
  return now.$3;
}

({String lengthCls, double turnFactor, int narrowTurnFromLevel}) lengthRule(Vehicle v, J params) {
  final id = lengthClassOf(v.lengthM);
  final inter = params['intersection'] as J;
  final r = jOf(jOf(inter['lengthClass'])?[id]);
  return (lengthCls: id, turnFactor: numOrNull(r?['turnFactor']) ?? 1, narrowTurnFromLevel: (r?['narrowTurnFromLevel'] as num?)?.toInt() ?? (inter['narrowTurnFromLevel'] as num).toInt());
}

bool isOutdated(J link, String? today, J params) {
  if (today == null) return false;
  final dates = [
    for (final w in jList(link['widths']))
      if (w['date'] != null) w['date'] as String,
  ]..sort();
  if (dates.isEmpty) return false;
  final a = DateTime.tryParse(today), b = DateTime.tryParse(dates.last);
  if (a == null || b == null) return false;
  final years = a.difference(b).inMilliseconds / (365.25 * 86400000);
  return years > d((params['freshness'] as J)['staleYears']);
}

/// 道路の Confidence（v0.9 §27）
String confidenceOf(J link, WidthRes w, RouteOptions o, J params) {
  if (jOf(link['reportFlags'])?['needsCheck'] == true || o.ownReports[link['id']]?.lowConfidence == true) return 'low';
  final base = (link['confidence'] as String?) ?? (w.status != 'measured' ? 'low' : (link['verified'] == true ? 'high' : 'medium'));
  return isOutdated(link, o.today, params) ? const {'high': 'medium', 'medium': 'low', 'low': 'low'}[base]! : base;
}

/// 時間帯規制が時刻 at（'HH:MM'）に効いているか。曜日つきは断定しない
bool timeRuleActive(J rule, String? at) {
  if (at == null || at.isEmpty) return false;
  final t = int.tryParse(at.replaceAll(':', '')) ?? -1;
  return jList(rule['windows']).any((w) {
    if (w['weekday'] != null && w['weekday'] != false) return false;
    final a = int.tryParse('${w['from']}') ?? 0, b = int.tryParse('${w['to']}') ?? 0;
    return a <= b ? (t >= a && t < b) : (t >= a || t < b);
  });
}

/// 時間帯の規制が、出発（'HH:MM'）の fromS〜toS 秒後のどこかで効いているか（DEC-079）
bool timeRuleWithin(J rule, String? departAt, double fromS, double toS) {
  if (departAt == null || departAt.isEmpty) return false;
  final hm = departAt.split(':'), start = (int.tryParse(hm.first) ?? 0) * 3600 + (hm.length > 1 ? int.tryParse(hm[1]) ?? 0 : 0) * 60;
  const day = 86400;
  final a0 = start + fromS, a1 = start + toS;
  int sec(Object? v) {
    final n = int.tryParse('$v') ?? 0;
    return (n ~/ 100) * 3600 + (n % 100) * 60;
  }

  return jList(rule['windows']).any((w) {
    if (w['weekday'] != null && w['weekday'] != false) return false;
    final a = sec(w['from']), b0 = sec(w['to']), b = b0 <= a ? b0 + day : b0; // 日をまたぐ時間帯
    for (var k = -day; k <= a1; k += day) {
      if (a0 < b + k && a1 >= a + k) return true;
    }
    return false;
  });
}

/// 出発から enterS 秒後に入り、leaveS 秒後に出る見込みの道で、規制に当たるか。見込みのずれ（2 割早い〜3 割と 5 分遅い）もみる（DEC-079）
bool timeRuleAhead(J rule, String? departAt, double enterS, double leaveS) => timeRuleWithin(rule, departAt, enterS * 0.8, leaveS * 1.3 + 300);

class OwnReport {
  OwnReport({this.avoid = false, this.lowConfidence = false, List<String>? kinds}) : kinds = kinds ?? [];
  bool avoid, lowConfidence;
  final List<String> kinds;
}

/// 経路の条件（engine/router.js の DEFAULT_OPTIONS と同じ既定値）
class RouteOptions {
  const RouteOptions({
    this.useExpressway = true,
    this.tollPolicy = 'standard',
    this.narrowPolicy = 'standard',
    this.hasEtc = true,
    this.departAt,
    this.today,
    this.ownReports = const {},
    this.endpoints = const {},
    this.stay = const {},
    this.stayS = const {},
  });
  final bool useExpressway, hasEtc;
  final String tollPolicy, narrowPolicy;
  final String? departAt, today;
  final Map<String, OwnReport> ownReports;
  final Set<String> endpoints;
  final Set<String> stay; // 止まって用事をする所: 着いた向きに関係なく、どちらへも出られる（DEC-036）
  final Map<Object, double> stayS; // 寄る所で止まる秒数（着く見込みの時刻に足す。DEC-079）

  RouteOptions copyWith({bool? useExpressway, String? tollPolicy, String? narrowPolicy, bool? hasEtc, String? departAt, Set<String>? endpoints, Set<String>? stay, Map<Object, double>? stayS, bool clearDepart = false}) => RouteOptions(
    useExpressway: useExpressway ?? this.useExpressway,
    tollPolicy: tollPolicy ?? this.tollPolicy,
    narrowPolicy: narrowPolicy ?? this.narrowPolicy,
    hasEtc: hasEtc ?? this.hasEtc,
    departAt: clearDepart ? null : (departAt ?? this.departAt),
    today: today,
    ownReports: ownReports,
    endpoints: endpoints ?? this.endpoints,
    stay: stay ?? this.stay,
    stayS: stayS ?? this.stayS,
  );
}

class Reason {
  const Reason(this.kind, this.text, [this.linkId, this.timed = false]);
  final String kind, text; // kind: legal / physical / preference / closure
  final String? linkId;
  final bool timed; // 時間帯の規制。探索では、着く見込みの時刻で見直す
}

String linkName(J link) => (link['name'] ?? '名前のない道') as String;

/// 通行可否。規制・物理・設定を分けて理由を返す
({bool passable, List<Reason> reasons, List<String> notes}) checkPassable(J link, Vehicle v, RouteOptions o, J params) {
  final reasons = <Reason>[];
  final notes = <String>[];
  final name = linkName(link);
  final r = jOf(link['restrictions']) ?? const {};
  if (r['noEntry'] == true) reasons.add(Reason('legal', '$name: 車両進入禁止'));
  if (isNum(r['maxWidthM']) && v.widthM > d(r['maxWidthM'])) reasons.add(Reason('legal', '$name: 車幅制限 ${_n(d(r['maxWidthM']))} m（車両 ${_n(v.widthM)} m）'));
  if (isNum(r['maxHeightM']) && v.heightM > d(r['maxHeightM'])) reasons.add(Reason('legal', '$name: 高さ制限 ${_n(d(r['maxHeightM']))} m（車両 ${_n(v.heightM)} m）'));
  if (isNum(r['maxLengthM']) && v.lengthM > d(r['maxLengthM'])) reasons.add(Reason('legal', '$name: 長さ制限 ${_n(d(r['maxLengthM']))} m（車両 ${_n(v.lengthM)} m）'));
  for (final rule in jList(link['timeRules'])) {
    if (rule['kind'] == 'closed' && timeRuleActive(rule, o.departAt)) reasons.add(Reason('legal', '$name: ${rule['label']}（${o.departAt} 出発）', null, true));
  }
  final cl = jOf(link['closure']);
  if (cl != null) reasons.add(Reason('closure', '$name: 通行止め（${cl['reason']}${cl['until'] != null ? '、${cl['until']} まで' : ''}）'));
  if (o.ownReports[link['id']]?.avoid == true) reasons.add(Reason('preference', '$name: あなたが通行できないと報告した道'));

  final w = resolveWidth(link, v, params);
  if (w.passLevel != null && w.hardBlocked) {
    reasons.add(Reason('physical', '$name: 幅員 ${_n(w.maxM!)} m で判定幅 ${_n(vehicleClasses[w.cls]!.judgeWidthM)} m＋${_n(d((params['hard'] as J)['minClearanceM']))} m に足りない'));
  } else if (w.passLevel != null) {
    final policy = ((params['narrow'] as J)['policy'] as J)[o.narrowPolicy] as J;
    if (w.passLevel! >= (policy['excludeFrom'] as num)) {
      final atEnd = o.endpoints.contains(link['from']) || o.endpoints.contains(link['to']);
      if (atEnd) {
        notes.add('$name: 狭路レベル ${w.passLevel} だが出発地・目的地に接するため通す');
      } else {
        reasons.add(Reason('physical', '$name: 狭路レベル ${w.passLevel}（${policy['label']}の設定では使わない）'));
      }
    }
  }
  if (link['etcOnly'] == true && !o.hasEtc) reasons.add(Reason('physical', '$name: ETC 専用の出入口（ETC なしの設定）'));
  if (link['expressway'] == true && !o.useExpressway) reasons.add(Reason('preference', '$name: 高速道路を使わない設定'));
  if (link['tollRoad'] == true && o.tollPolicy == 'never' && !(link['expressway'] == true && !o.useExpressway)) reasons.add(Reason('preference', '$name: 有料道路を使用しない設定'));
  return (passable: reasons.isEmpty, reasons: reasons, notes: notes);
}

class RoadLoad {
  RoadLoad({required this.points, required this.perKm, required this.level, required this.confidence, required this.width, required this.unknown, required this.parts});
  final double points, perKm;
  final int level;
  final String confidence;
  final WidthRes width;
  final List<String> unknown;
  final Map<String, double> parts;
}

/// Road Score の点だけ。探索は全部の区間を見るので、内訳は残さない
double roadPoints(J link, Vehicle v, RouteOptions o, J params) => roadLoad(link, v, o, params).points;

/// Road Score: リンクの運転負荷（点）と内訳
RoadLoad roadLoad(J link, Vehicle v, RouteOptions o, J params) {
  final p = params['road'] as J;
  final km = d(link['lengthM']) / 1000;
  final w = resolveWidth(link, v, params);
  final narrow = params['narrow'] as J;
  final policy = (narrow['policy'] as J)[o.narrowPolicy] as J;
  final conf = confidenceOf(link, w, o, params);
  final pen = narrow['penaltyPerKm'] as List;
  final widthPer = (w.level >= 5 ? d(pen[4]) * 2 : d(pen[w.level])) * d(policy['factor']);
  final curve = p['curve'] as J, grade = p['grade'] as J;
  final parts = <String, double>{
    'width': widthPer,
    'residential': link['residential'] == true ? d(p['residentialPerKm']) : 0,
    'curve': isNum(link['curveRadiusM']) ? d(curve['weight']) * _clamp01((d(curve['gentleRadiusM']) - d(link['curveRadiusM'])) / (d(curve['gentleRadiusM']) - d(curve['tightRadiusM']))) : 0,
    'grade': isNum(link['gradePct']) ? d(grade['weight']) * _clamp01((d(link['gradePct']).abs() - d(grade['mildPct'])) / (d(grade['steepPct']) - d(grade['mildPct']))) : 0,
    'visibility': numOrNull((p['visibilityPerKm'] as J)[link['visibility']]) ?? 0,
    'confidence': d((p['confidencePerKm'] as J)[conf]),
  };
  final perKm = math.min(parts.values.fold(0.0, (a, b) => a + b), d(p['capPerKm']));
  final unknown = <String>[if (!isNum(link['curveRadiusM'])) '曲率', if (!isNum(link['gradePct'])) '勾配'];
  return RoadLoad(points: perKm * km, perKm: perKm, level: w.level, confidence: conf, width: w, unknown: unknown, parts: parts.map((k, v) => MapEntry(k, v * km)));
}

/// 交差点での曲がり方を v0.9 §10 の順位に当てはめる
String turnRank(RoadGraph g, Arc inArc, Arc outArc, Turn turn, Vehicle v, J params) {
  final node = g.node(inArc.to);
  if (turn.maneuver == 'straight') return 'straight';
  if (turn.angleDeg.abs() > 135) return 'very-sharp';
  final lvIn = resolveWidth(inArc.link, v, params).level, lvOut = resolveWidth(outArc.link, v, params).level;
  if (!turn.maneuver.startsWith('slight') && math.max(lvIn, lvOut) >= lengthRule(v, params).narrowTurnFromLevel) return 'narrow-turn';
  if (turn.maneuver.endsWith('right')) return node['signal'] == true ? 'signal-right' : 'unsignal-right';
  return 'easy-left';
}

class InterLoad {
  InterLoad(this.points, this.rank, this.items, this.visibilityUnknown);
  final double points;
  final String rank;
  final List<(String, double)> items;
  final bool visibilityUnknown;
}

/// Intersection Score: ノードでの曲がり方の負荷（点）
InterLoad intersectionLoad(RoadGraph g, Arc inArc, Arc outArc, Turn turn, Vehicle v, J params) {
  final p = params['intersection'] as J;
  final node = g.node(inArc.to);
  final rank = turnRank(g, inArc, outArc, turn, v, params);
  var pts = d((p['rank'] as J)[rank]);
  if (rank == 'narrow-turn') pts *= v.minTurnRadiusM / 5.0;
  if (rank == 'narrow-turn' || rank == 'very-sharp') pts *= lengthRule(v, params).turnFactor;
  if (turn.maneuver.startsWith('slight') && rank != 'narrow-turn') pts *= 0.5;
  if ((rank == 'signal-right' || rank == 'unsignal-right') && node['rightTurnLane'] == true) pts *= numOrNull(p['rightTurnLaneFactor']) ?? 1;
  final items = <(String, double)>[if (pts != 0) (rank, pts)];
  if (rank != 'straight') {
    final cx = numOrNull(jOf(p['complexity'])?[node['complexity']]) ?? 0;
    if (cx != 0) {
      pts += cx;
      items.add(('複雑な交差点', cx));
    }
    final legs = g.legCount(node['id'] as String);
    if (p['multiLegFrom'] != null && legs >= (p['multiLegFrom'] as num)) {
      pts += d(p['multiLegPts']);
      items.add(('$legs 差路', d(p['multiLegPts'])));
    }
  }
  final vis = numOrNull((p['visibility'] as J)[node['visibility']]) ?? 0;
  if (vis != 0 && rank != 'straight') {
    pts += vis;
    items.add(('見通し', vis));
  }
  pts = math.min(pts, d(p['capPerNode']));
  return InterLoad(pts, rank, items, node['visibility'] == null);
}

double linkTimeS(J link) => d(link['lengthM']) / (d(link['speedKmh']) / 3.6) + (numOrNull(link['delayS']) ?? 0) + (numOrNull(link['trafficS']) ?? 0);

double turnDelayS(RoadGraph g, Arc inArc, Turn turn, J params) {
  final node = g.node(inArc.to);
  final t = params['time'] as J;
  var s = numOrNull((t['turnDelayS'] as J)[turn.maneuver]) ?? 0;
  if (node['signal'] == true) s += d(t['signalDelayS']) * (numOrNull(node['signalShare']) ?? 1);
  return s;
}

double tollYen(J link, RouteOptions o) {
  final t = jOf(link['toll']);
  if (t == null) return 0;
  return o.hasEtc && isNum(t['etcYen']) ? d(t['etcYen']) : (numOrNull(t['cashYen']) ?? 0);
}

typedef _TollRate = ({String group, double? flatYen, double? lengthKm, double baseYen, double perKmYen, double? minYen, double? maxYen});

_TollRate? _tollRate(J link, RouteOptions o, J params) {
  if (link['tollSys'] == null || link['toll'] != null) return null;
  final sys = jOf((params['tollSystems'] as J?)?[link['tollSys']]);
  if (sys == null) return null;
  final r = (!o.hasEtc ? jOf(sys['cash']) : null) ?? jOf(sys['etc'])!;
  return (
    group: sys['group'] as String, flatYen: numOrNull(r['flatYen']), lengthKm: numOrNull(r['lengthKm']),
    baseYen: numOrNull(r['baseYen']) ?? 0, perKmYen: numOrNull(r['perKmYen']) ?? 0, minYen: numOrNull(r['minYen']), maxYen: numOrNull(r['maxYen']),
  );
}

double _taxRate(J params) => d((params['tollSystems'] as J)['taxRate']);

/// 探索に使う料金（円）: 区間の長さぶん。固定の額の区間料金があればそれ、なければ体系の単価 × 距離（DEC-032）
double tollCostYen(J link, RouteOptions o, J params) {
  final r = _tollRate(link, o, params);
  if (r == null) return tollYen(link, o);
  final km = d(link['lengthM']) / 1000;
  if (r.flatYen != null) return r.lengthKm != null ? (r.flatYen! * km) / r.lengthKm! : 0;
  return r.perKmYen * km * _taxRate(params);
}

/// 探索に使う料金（円）: 料金の体系に新しく入るときの固定額。prev は直前の区間（なければ null）
double tollEntryYen(J? prev, J link, RouteOptions o, J params) {
  final r = _tollRate(link, o, params);
  if (r == null || (prev != null && _tollRate(prev, o, params)?.group == r.group)) return 0;
  if (r.flatYen != null) return r.lengthKm != null ? 0 : r.flatYen!;
  return r.baseYen * _taxRate(params);
}

/// 長い距離の割引（DEC-039）: km を続けて走ったときの、距離に比例する料金にかける割合
double _taperOf(String group, double km, J params) {
  final t = jOf((params['tollSystems'] as J)['taper']);
  if (t == null || t['group'] != group || km <= 0) return 1;
  var sum = 0.0, from = 0.0;
  for (final s in (t['steps'] as List).cast<List>()) {
    final to = s[0] == null ? double.infinity : d(s[0]), end = km < to ? km : to;
    if (end > from) sum += (end - from) * d(s[1]);
    from = to;
  }
  return sum / km;
}

/// 経路の料金の合計。体系の料金は、続けて走った分をまとめて下限・上限を当て、10 円単位にする
double routeTollYen(Iterable<J> links, RouteOptions o, J params) {
  var total = 0.0, perKm = 0.0, km = 0.0;
  _TollRate? run;
  final paid = <String>{}; // 額の決まった有料道路は、印の途切れがあっても 1 回だけ取る（DEC-034）
  void close() {
    final r = run;
    if (r == null) return;
    if (r.flatYen != null && !paid.add(r.group)) {
      run = null;
      perKm = km = 0;
      return;
    }
    var y = r.flatYen ?? (r.baseYen + perKm * _taperOf(r.group, km, params)) * _taxRate(params);
    if (r.minYen != null && y < r.minYen!) y = r.minYen!;
    if (r.maxYen != null && y > r.maxYen!) y = r.maxYen!;
    total += (y / 10 + 0.5).floor() * 10;
    run = null;
    perKm = km = 0;
  }

  for (final link in links) {
    final r = _tollRate(link, o, params);
    if (run?.group != r?.group) close();
    if (r == null) {
      total += tollYen(link, o);
      continue;
    }
    run ??= r;
    perKm += (r.perKmYen * d(link['lengthM'])) / 1000;
    km += d(link['lengthM']) / 1000;
  }
  close();
  return total;
}

int starsOf(double loadPerKm, J params) => ((params['stars'] as List).cast<Map>().firstWhere((s) => loadPerKm <= (s['maxPerKm'] as num))['stars'] as num).toInt();

// ---------------------------------------------------------------------------
// 利用者の報告（engine/reports.js のうち、経路計算に要るところ）
// ---------------------------------------------------------------------------

const reportKinds = {
  'narrow': ('道が狭い', true, true, false),
  'impassable': ('通行できない', true, true, true),
  'construction': ('工事中', true, true, true),
  'hard_to_drive': ('この道は走りにくい', true, true, false),
  'wrong_guidance': ('案内がおかしい', false, false, false),
  'better_route': ('このルートの方がよい', false, false, false),
}; // (label, perLink, flags, avoidOwn)

String? reportNote(J link, OwnReport? own) {
  final parts = <String>[];
  final f = jOf(link['reportFlags']);
  if (f?['needsCheck'] == true) {
    final kinds = (jOf(f!['kinds']) ?? {}).keys.map((k) => reportKinds[k]?.$1 ?? k).join('・');
    parts.add('利用者から「$kinds」の報告が ${f['count']} 件（未確認）');
  }
  if (own != null) parts.add('あなたの報告「${own.kinds.map((k) => reportKinds[k]?.$1 ?? k).join('・')}」');
  return parts.isEmpty ? null : '${linkName(link)}: ${parts.join('、')}';
}

/// 自分の報告を、自分の経路計算用の形にする
Map<String, OwnReport> ownReportEffects(List<J> reports, String today, {int windowDays = 90, int ownAvoidDays = 30}) {
  final out = <String, OwnReport>{};
  final t = DateTime.parse(today);
  for (final r in reports) {
    final k = reportKinds[r['kind']];
    if (r['linkId'] == null || k == null || !k.$3) continue;
    final age = t.difference(DateTime.parse(r['reportedOn'] as String)).inDays;
    if (age < 0) continue;
    final e = out[r['linkId'] as String] ??= OwnReport();
    if (k.$4 && age <= ownAvoidDays) e.avoid = true;
    if (age <= windowDays) e.lowConfidence = true;
    if (!e.kinds.contains(r['kind'])) e.kinds.add(r['kind'] as String);
  }
  return out;
}
