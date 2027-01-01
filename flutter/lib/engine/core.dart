// 経路エンジン（engine/*.js を Dart に移したもの）。
// 道路データ・係数は JSON（Map）のまま扱う。データの形は docs/data-model.md、係数の正本は engine/params.js。
// 係数は tools/export-flutter-data.mjs が assets/data/params.json に書き出したものを読む（値を二重に持たない）。
import 'dart:convert';
import 'dart:math' as math;

typedef J = Map<String, dynamic>;

// ---------------------------------------------------------------------------
// 小さな道具
// ---------------------------------------------------------------------------

double? numOrNull(dynamic v) => v is num && v.isFinite ? v.toDouble() : null;
bool isNum(dynamic v) => v is num && v.isFinite;
double d(dynamic v) => (v as num).toDouble();
J? jOf(dynamic v) => v is J ? v : (v is Map ? v.cast<String, dynamic>() : null); // JSON の入れ物はそのまま返す（包み直すと、広い道路網で遅い）
List<J> jList(dynamic v) => v is List
    ? [
        for (final x in v)
          if (x is Map) x is J ? x : x.cast<String, dynamic>(),
      ]
    : const [];

dynamic _fixInf(dynamic v) {
  if (v == 'Infinity') return double.infinity;
  if (v is Map) return <String, dynamic>{for (final e in v.entries) e.key.toString(): _fixInf(e.value)};
  if (v is List) return [for (final x in v) _fixInf(x)];
  return v;
}

/// 係数を読む（params.json。Infinity は文字列 'Infinity' で書かれている）
J loadParams(String json) => _fixInf(jsonDecode(json)) as J;

// ---------------------------------------------------------------------------
// 車両（engine/vehicle.js）
// ---------------------------------------------------------------------------

class Vehicle {
  const Vehicle({required this.id, required this.name, required this.lengthM, required this.widthM, required this.heightM, required this.minTurnRadiusM, this.note = ''});
  final String id, name, note;
  final double lengthM, widthM, heightM, minTurnRadiusM;

  Vehicle copyWith({double? widthM}) => Vehicle(id: id, name: name, lengthM: lengthM, widthM: widthM ?? this.widthM, heightM: heightM, minTurnRadiusM: minTurnRadiusM, note: note);
}

/// 標準プロフィール（5 ナンバー上限の幅。フリード AIR FF の諸元、2026-12-01 確認）
const defaultVehicle = Vehicle(id: 'standard-freed-class', name: '標準（フリード級）', lengthM: 4.31, widthM: 1.695, heightM: 1.755, minTurnRadiusM: 5.2, note: 'フリード AIR（FF）の諸元。車種を選ぶか、車検証の寸法で上書きしてください。');

class VehicleClass {
  const VehicleClass(this.id, this.label, this.judgeWidthM);
  final String id, label;
  final double judgeWidthM;
}

/// 車幅の 5 区分（DEC-010・DEC-011）。狭路の判定は区分の「判定幅」で行う
const vehicleClasses = {
  'kei': VehicleClass('kei', '軽自動車', 1.48),
  'compact': VehicleClass('compact', '小型（5ナンバー）', 1.70),
  'mid': VehicleClass('mid', '普通（全幅 1.80 m まで）', 1.80),
  'large': VehicleClass('large', '大型（全幅 1.90 m まで）', 1.90),
  'xlarge': VehicleClass('xlarge', '特大（全幅 1.90 m 超）', 2.00),
};
const classOrder = ['kei', 'compact', 'mid', 'large', 'xlarge'];
const lengthClasses = {'standard': ('standard', '標準（全長 4.8 m まで）', 4.8), 'long': ('long', '長尺（全長 4.8 m 超）', 5.5)};
const lengthOrder = ['standard', 'long'];

VehicleClass classOfWidth(double widthM) => vehicleClasses[classOrder.firstWhere((c) => widthM <= vehicleClasses[c]!.judgeWidthM + 1e-9, orElse: () => 'xlarge')]!;
String lengthClassOf(double lengthM) => lengthOrder.firstWhere((c) => lengthM <= lengthClasses[c]!.$3 + 1e-9, orElse: () => 'long');

const vehicleLimits = {'lengthM': (2.5, 5.5, '全長'), 'widthM': (1.3, 2.0, '全幅'), 'heightM': (1.0, 2.8, '全高'), 'minTurnRadiusM': (3.5, 7.5, '最小回転半径')};

/// 入力値を検査する。エラーは「何が起きたか＋どうすればよいか」の 1 文
({bool ok, Map<String, String> errors, Vehicle? value}) validateVehicle(Map<String, String> v, {String name = '入力した寸法'}) {
  final errors = <String, String>{};
  final out = <String, double>{};
  vehicleLimits.forEach((key, lim) {
    final raw = (v[key] ?? '').trim();
    final n = double.tryParse(raw);
    if (raw.isEmpty || n == null || !n.isFinite) {
      errors[key] = '${lim.$3}が数値ではありません。メートル単位の数値で入力してください。';
      return;
    }
    if (n < lim.$1 || n > lim.$2) {
      errors[key] = '${lim.$3} $n m は対象の範囲外です。${lim.$1}〜${lim.$2} m の値を入力してください。';
      return;
    }
    out[key] = (n * 1000).round() / 1000;
  });
  if (errors.isNotEmpty) return (ok: false, errors: errors, value: null);
  return (ok: true, errors: errors, value: Vehicle(id: 'custom', name: name, lengthM: out['lengthM']!, widthM: out['widthM']!, heightM: out['heightM']!, minTurnRadiusM: out['minTurnRadiusM']!));
}

String describeVehicle(Vehicle v) => '全長 ${_m(v.lengthM)} m／全幅 ${_m(v.widthM)} m／全高 ${_m(v.heightM)} m／最小回転半径 ${_m(v.minTurnRadiusM)} m';
String _m(double x) => x == x.roundToDouble() ? x.toStringAsFixed(1) : x.toString();

/// 日本車の寸法（data/vehicles.js）
class VehicleSpec {
  VehicleSpec(this.j);
  final J j;
  String get id => j['id'] as String;
  String get name => '${j['maker']} ${j['model']}${j['variant'] != null ? '（${j['variant']}）' : ''}';
  String get cls => j['cls'] as String;
  Vehicle toVehicle(String checked) => Vehicle(
    id: id,
    name: name,
    lengthM: d(j['lengthMm']) / 1000,
    widthM: d(j['widthMm']) / 1000,
    heightM: d(j['heightMm']) / 1000,
    minTurnRadiusM: d(j['minTurnRadiusM']),
    note: 'メーカー諸元（最大値のグレード、$checked 確認）',
  );
}

// ---------------------------------------------------------------------------
// 道路グラフ（engine/graph.js）
// ---------------------------------------------------------------------------

class Arc {
  Arc(this.link, this.from, this.to, this.dir, [this.i = 0]);
  final J link;
  final String from, to, dir;
  late final String id = '${link['id']}:$dir'; // 使うときだけ作る（広い道路網では、ほとんど使わない）
  final int i; // 弧の通し番号（探索で配列を引くため）
  (double, double)? headings; // 始まりと終わりの向き（1 度計算したら持っておく）
  bool? naturalExit, naturalEntry; // 折り返さずに先へ進める・ここへ入れる道があるか（isHairpin で使う）
  String get linkId => link['id'] as String;
  String get name => (link['name'] ?? '名前のない道') as String;
}

class RoadGraph {
  RoadGraph({required List<J> nodes, required List<J> links, J? meta, List<J>? pois}) : meta = meta ?? {}, pois = pois ?? [] {
    for (final n in nodes) {
      this.nodes[n['id'] as String] = n;
      out[n['id'] as String] = [];
    }
    for (final l in links) {
      this.links[l['id'] as String] = l;
      if (!this.nodes.containsKey(l['from']) || !this.nodes.containsKey(l['to'])) {
        throw StateError('リンク ${l['id']} の端点が見つかりません。ノードの ID を確認してください。');
      }
      out[l['from']]!.add(Arc(l, l['from'] as String, l['to'] as String, 'f', arcCount++));
      if (l['oneway'] != true) out[l['to']]!.add(Arc(l, l['to'] as String, l['from'] as String, 'r', arcCount++));
    }
    maxSpeedMps = links.map((l) => d(l['speedKmh']) / 3.6).fold(0.0, math.max);
    var ratio = 1.0;
    for (final l in links) {
      final a = node(l['from'] as String), b = node(l['to'] as String);
      final dist = _hyp(d(a['x']) - d(b['x']), d(a['y']) - d(b['y']));
      if (dist > 0) ratio = math.min(ratio, d(l['lengthM']) / dist);
    }
    lengthRatio = ratio;
  }

  factory RoadGraph.fromJson(J area) => RoadGraph(nodes: jList(area['nodes']), links: jList(area['links']), meta: jOf(area['meta']), pois: jList(area['pois']));

  final J meta;
  final List<J> pois;
  final Map<String, J> nodes = {};
  final Map<String, J> links = {};
  final Map<String, List<Arc>> out = {};
  int arcCount = 0;
  late final double maxSpeedMps, lengthRatio;
  Map<String, int>? _legs;
  Map<String, List<Arc>>? _into;

  /// 交差点に入ってくる弧
  List<Arc> into(String nodeId) {
    if (_into == null) {
      _into = {};
      for (final arcs in out.values) {
        for (final a in arcs) {
          (_into![a.to] ??= []).add(a);
        }
      }
    }
    return _into![nodeId] ?? const [];
  }

  J node(String id) => nodes[id] ?? (throw StateError('地点 $id が見つかりません。'));

  double lowerBoundS(String a, String b) {
    final p = node(a), q = node(b);
    return _hyp(d(p['x']) - d(q['x']), d(p['y']) - d(q['y'])) * lengthRatio / maxSpeedMps;
  }

  int legCount(String nodeId) {
    if (_legs == null) {
      _legs = {};
      for (final l in links.values) {
        for (final n in [l['from'] as String, l['to'] as String]) {
          _legs![n] = (_legs![n] ?? 0) + 1;
        }
      }
    }
    return _legs![nodeId] ?? 0;
  }

  /// 交差点の目印になる地物（maxM 以内。優先度の高い種類、近いものの順）
  J? landmarkNear(String nodeId, Map<String, int> priority, [double maxM = 40]) {
    final n = node(nodeId);
    J? best;
    var key = double.infinity;
    for (final p in pois) {
      final dist = _hyp(d(p['x']) - d(n['x']), d(p['y']) - d(n['y']));
      if (dist > maxM) continue;
      final k = (priority[p['kind']] ?? 10) * 1000 + dist;
      if (k < key) {
        key = k;
        best = {...p, 'distM': dist.round()};
      }
    }
    return best;
  }
}

double _hyp(double a, double b) => math.sqrt(a * a + b * b);

class Turn {
  const Turn(this.maneuver, this.angleDeg);
  final String maneuver;
  final int angleDeg;
}

/// 向きを測る長さ（m）: 交差点の前後この長さの形で、入る向き・出る向きを決める（DEC-032）
const headingSpanM = 25.0;

(double, double) _pointAlong(List<(double, double)> pts) {
  var acc = 0.0;
  for (var i = 1; i < pts.length; i++) {
    final (ax, ay) = pts[i - 1];
    final (bx, by) = pts[i];
    final len = _hyp(bx - ax, by - ay);
    if (acc + len >= headingSpanM) {
      final t = (headingSpanM - acc) / len;
      return (ax + (bx - ax) * t, ay + (by - ay) * t);
    }
    acc += len;
  }
  return pts.last;
}

/// 弧の始まりと終わりの向き（ラジアン）。区間の形（shape）があれば形から、なければ両端を結んだ向き
(double, double) _headings(RoadGraph g, Arc arc) => arc.headings ??= () {
  final p = g.node(arc.from), q = g.node(arc.to);
  final a = (d(p['x']), d(p['y'])), b = (d(q['x']), d(q['y']));
  final shape = (arc.link['shape'] as List?) ?? const [];
  if (shape.isEmpty) {
    final h = math.atan2(b.$2 - a.$2, b.$1 - a.$1);
    return (h, h);
  }
  final mid = [for (final s in shape) (d((s as List)[0]), d(s[1]))];
  final pts = [a, ...(arc.dir == 'f' ? mid : mid.reversed), b];
  final s = _pointAlong(pts), e = _pointAlong(pts.reversed.toList());
  return (math.atan2(s.$2 - a.$2, s.$1 - a.$1), math.atan2(b.$2 - e.$2, b.$1 - e.$1));
}();

/// 進入する弧 a から退出する弧 b への曲がり方（左側通行、y は北が正）
Turn classifyTurn(RoadGraph g, Arc a, Arc b) {
  final h1 = _headings(g, a).$2, h2 = _headings(g, b).$1;
  var deg = (h2 - h1) * 180 / math.pi;
  while (deg > 180) {
    deg -= 360;
  }
  while (deg <= -180) {
    deg += 360;
  }
  final abs = deg.abs();
  final side = deg > 0 ? 'left' : 'right';
  final String m;
  if (abs < 30) {
    m = 'straight';
  } else if (abs < 60) {
    m = 'slight-$side';
  } else if (abs < 135) {
    m = side;
  } else {
    m = 'sharp-$side';
  }
  return Turn(m, _jsRound(deg));
}

final _refNo = RegExp(r'(国道|[都道府県]道)\d+号');
Set<String> _refNos(J l) => _refNo.allMatches('${l['ref'] ?? ''}').map((m) => m.group(0)!).toSet();

/// 短い横道（link の jog）をはさんだ弧 a と c が、同じ番号の道のまっすぐな続きか
bool _goesOn(RoadGraph g, Arc a, Arc c) {
  if (identical(a.link, c.link) || _refNos(a.link).intersection(_refNos(c.link)).isEmpty) return false;
  var deg = (_headings(g, c).$1 - _headings(g, a).$2) * 180 / math.pi;
  while (deg > 180) {
    deg -= 360;
  }
  while (deg <= -180) {
    deg += 360;
  }
  return deg.abs() <= 35;
}

/// 負荷と時間を数えるための曲がり方（DEC-060）。engine/graph.js の drivenTurn と同じ
Turn drivenTurn(RoadGraph g, Arc a, Arc b) {
  final through =
      (b.link['jog'] == true && g.out[b.to]!.any((c) => !identical(c.link, b.link) && _goesOn(g, a, c))) ||
      (a.link['jog'] == true && g.into(a.from).any((c) => !identical(c.link, a.link) && _goesOn(g, c, b)));
  return through ? const Turn('straight', 0) : classifyTurn(g, a, b);
}

/// JavaScript の Math.round と同じ丸め（.5 は +∞ 側）
int _jsRound(double x) => (x + 0.5).floor();

bool _isHighway(J l) => l['roadClass'] == 'expressway' || l['roadClass'] == 'motorway';

/// 上下線が分かれた国道・県道（片方の線）
bool _isCarriageway(J l) => l['oneway'] == true && const {'national', 'prefectural', 'major_local'}.contains(l['roadClass']);

/// 走れない折り返しか（DEC-049）。engine/graph.js の isHairpin と同じ
bool isHairpin(RoadGraph g, Arc a, Arc b) {
  final hwA = _isHighway(a.link), hwB = _isHighway(b.link);
  final ha = hwA || _isCarriageway(a.link), hb = hwB || _isCarriageway(b.link);
  if (!ha && !hb) return false;
  final signal = g.node(a.to)['signal'] == true;
  final limit = hwA && hwB ? 120 : ((hwA || hwB) && !signal ? 135 : 150);
  if (classifyTurn(g, a, b).angleDeg.abs() <= limit) return false;
  return (ha && _hasNaturalExit(g, a)) || (hb && _hasNaturalEntry(g, b));
}

/// 走れない折り返しに足す重さ（秒）。禁止にはしない（engine/graph.js の hairpinCostS と同じ）
double hairpinCostS(RoadGraph g, Arc a, Arc b) => !isHairpin(g, a, b)
    ? 0
    : _isHighway(a.link) || _isHighway(b.link)
    ? 900
    : 300;

const _naturalDeg = 110;
bool _hasNaturalExit(RoadGraph g, Arc a) =>
    a.naturalExit ??= g.out[a.to]!.any((b) => !identical(b.link, a.link) && classifyTurn(g, a, b).angleDeg.abs() <= _naturalDeg);
bool _hasNaturalEntry(RoadGraph g, Arc b) =>
    b.naturalEntry ??= g.into(b.from).any((a) => !identical(a.link, b.link) && classifyTurn(g, a, b).angleDeg.abs() <= _naturalDeg);

const maneuverLabel = {'straight': '直進', 'slight-left': '左方向', 'slight-right': '右方向', 'left': '左折', 'right': '右折', 'sharp-left': '鋭角に左折', 'sharp-right': '鋭角に右折'};
