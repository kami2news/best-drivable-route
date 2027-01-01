// 道路網の値の点検（prep/sanity.js、DEC-033）。幅・走る速さ・通行止めの取り違え・信号の待ち・踏切・最高速度を、読み込むときに直す。
// 直し方の理由は prep/sanity.js に書いてある。値を変えるときは両方を直す
import 'dart:math' as math;

import '../engine/core.dart';
import 'util.dart';

const _maxSurfaceKmh = 80;
const _crossingS = 30, _longCrossingS = 90;
const _longCrossings = [
  [139.5325, 35.4620, 139.5660, 35.4800], // 相鉄本線 西谷〜二俣川（開かずの踏切）
];

/// 踏切の待ち時間の見込み（秒）
int crossingDelay(J link) {
  final at = <Pt>[];
  for (final p in (link['levelCrossings'] as List?) ?? const []) {
    final lon = d((p as List)[0]), lat = d(p[1]);
    if (!at.any((q) => hyp((q.$1 - lon) * 90600, (q.$2 - lat) * mLat) < 40)) at.add((lon, lat));
  }
  return at.fold(0, (s, p) => s + (_longCrossings.any((b) => p.$1 >= b[0] && p.$1 <= b[2] && p.$2 >= b[1] && p.$2 <= b[3]) ? _longCrossingS : _crossingS));
}

const _symbolM = [5, 10, 20], _symbolTol = 0.15, _overM = 1.0;

/// 測った幅を点検する。直すところがなければ同じ一覧を返す
List checkWidths(List widths, J? range) {
  if (widths.isEmpty || range == null) return widths;
  final maxM = numOrNull(range['maxM']), minM = numOrNull(range['minM']) ?? 0;
  final limit = maxM != null && maxM < 19.5 ? maxM + _overM : double.infinity;
  final floor = minM >= 5.5 ? minM * 0.7 : 0.0;
  var changed = false;
  final out = <J>[];
  for (final x in widths) {
    final w = x as J, v = d(w['valueM']), thin = v < floor;
    if (!'${w['source'] ?? ''}'.contains('道路縁') || !(thin || v > limit)) {
      out.add(w);
      continue;
    }
    changed = true;
    if (thin) {
      out.add({...w, 'valueM': range['minM'], 'rawM': w['valueM'], 'note': '幅員区分の下限まで上げた'});
      continue;
    }
    if (_symbolM.any((s) => (v - s).abs() <= _symbolTol)) continue;
    out.add({...w, 'valueM': limit, 'rawM': w['valueM'], 'note': '幅員区分の上限で抑えた'});
  }
  return changed ? out : widths;
}

/// すれ違いにくい幅で落ちる速さ（km/h）
double widthSpeedCap(J link) {
  final r = jOf(link['widthRange']), ws = (link['widths'] as List?) ?? const [];
  double? w;
  if (ws.isNotEmpty) {
    w = ws.map((x) => d((x as Map)['valueM'])).reduce(math.min);
  } else if (r != null && isNum(r['maxM'])) {
    w = (d(r['minM']) + d(r['maxM'])) / 2;
  }
  if (w == null) return double.infinity;
  if (link['oneway'] == true) return w < 3 ? 15 : (w < 3.5 ? 25 : double.infinity);
  return w < 3 ? 15 : (w < 4 ? 25 : (w < 5.5 ? 30 : double.infinity));
}

/// きついカーブで落とした、区間を通しての速さ（km/h）
double curveSpeed(J link, double speedKmh) {
  final r = numOrNull(link['curveRadiusM']), len = d(link['lengthM']);
  if (r == null || r >= 60 || !(len > 0)) return speedKmh;
  final vc = math.max(12.0, 3.6 * math.sqrt(2.5 * r));
  if (vc >= speedKmh) return speedKmh;
  final s = math.min(len, 80.0);
  return len / ((len - s) / speedKmh + s / vc);
}

const _flow = {'national': 50.0, 'prefectural': 40.0, 'major_local': 40.0, 'municipal': 30.0};
double _flowSpeed(J link) {
  final base = _flow[link['roadClass']];
  if (base == null) return d(link['speedKmh']);
  final limit = numOrNull(link['speedLimitKmh']);
  return limit != null ? math.min(60, limit) : base;
}

bool _isArterial(J l) => const {'national', 'prefectural', 'major_local'}.contains(l['roadClass']);

/// 通行止めの取り違えとみるもの（広い道だけ）
bool _closureDoubt(J l) {
  final arterial = _isArterial(l);
  if (!arterial && l['roadClass'] != 'municipal') return false;
  final kinds = [for (final r in (l['regulations'] as List?) ?? const []) '${(r as Map)['kind']}'];
  if (l['oneway'] == true && kinds.contains('一方通行') && kinds.contains('車両通行止め')) return true;
  final src = l['sources'] as Map?;
  final osmRoad = src?['name'] == 'OSM' || src?['ref'] == 'OSM' || src?['lanes'] == 'OSM';
  if (osmRoad && !kinds.contains('車両通行止め') && kinds.any((k) => k.contains('歩行者用道路'))) return true;
  return arterial && d(l['lengthM']) < 200 && src?['name'] == 'OSM';
}

/// 1 点だけ飛び出して戻る形を直す。直せば新しい形、なければ null
List<Pt>? despike(List<Pt> pts) {
  final out = [...pts];
  var hit = false;
  for (var i = 1; i < out.length - 1; i++) {
    final (ax, ay) = out[i - 1];
    final (bx, by) = out[i];
    final (cx, cy) = out[i + 1];
    final ux = bx - ax, uy = by - ay, vx = cx - bx, vy = cy - by, l = hyp(ux, uy) * hyp(vx, vy);
    if (l > 0 && (ux * vx + uy * vy) / l < -0.94) {
      out.removeAt(i);
      hit = true;
      i = math.max(0, i - 2);
    }
  }
  return hit ? out : null;
}

J _withoutNoEntry(J l) => {...l, 'restrictions': {...(l['restrictions'] as Map).cast<String, dynamic>()}..remove('noEntry'), 'closureDoubt': true};
bool _noEntry(J l) => (l['restrictions'] as Map?)?['noEntry'] == true;

/// 区間を点検したものを返す（直すところがなければ同じもの）
J sanitizeLink(J link) {
  final highway = link['roadClass'] == 'expressway' || link['roadClass'] == 'motorway';
  var l = link;
  J own() => identical(l, link) ? l = {...link} : l; // 元の区間は書き換えない
  if (!highway && (numOrNull(link['speedLimitKmh']) ?? 0) > _maxSurfaceKmh) own().remove('speedLimitKmh');
  if (!highway) {
    final ws = (link['widths'] as List?) ?? const [], widths = checkWidths(ws, jOf(link['widthRange']));
    if (!identical(widths, ws)) {
      own()['widths'] = widths;
      l.remove('classLevels');
    }
  }
  final speed = r1(curveSpeed(l, highway ? d(l['speedKmh']) : math.min(_flowSpeed(l), widthSpeedCap(l))));
  if (speed != d(l['speedKmh'])) own()['speedKmh'] = speed;
  if (_noEntry(l) && !truthy(l['noMotor']) && _closureDoubt(l)) l = _withoutNoEntry(l);
  final delay = highway ? 0 : crossingDelay(l);
  if (delay > 0) own()['delayS'] = delay;
  return l;
}

final _digits = RegExp(r'\d+');

/// 道路網をまとめて点検する。直した数を返す
({int changed, int signalGroups}) sanitizeNetwork(Map<String, J> nodes, Map<String, J> links) {
  var changed = 0;
  for (final id in links.keys.toList()) {
    final l = links[id]!;
    var s = sanitizeLink(l);
    final a = nodes[l['from']], b = nodes[l['to']];
    if (a != null && b != null && ((s['shape'] as List?) ?? const []).isNotEmpty) {
      final p = despike([xyOf(a), ...shapeOf(s), xyOf(b)]);
      if (p != null) {
        var m = 0.0;
        for (var i = 1; i < p.length; i++) {
          m += hyp(p[i].$1 - p[i - 1].$1, p[i].$2 - p[i - 1].$2);
        }
        s = {
          ...s,
          'shape': [
            for (final q in p.sublist(1, p.length - 1)) [q.$1, q.$2],
          ],
          'lengthM': math.max(1.0, r1(m)),
        };
      }
    }
    if (!identical(s, l)) {
      links[id] = s;
      changed++;
    }
  }
  // 番号のある国道・県道の途中にある、名前の付いていない 200 m 未満の通行止め（DEC-037）
  final gaps = [
    for (final l in links.values)
      if (_noEntry(l) && !truthy(l['seasonal']) && !truthy(l['noMotor']) && d(l['lengthM']) < 200 && _isArterial(l) && !truthy(l['ref'])) l,
  ];
  if (gaps.isNotEmpty) {
    final ends = <String, Set<String>>{
      for (final l in gaps) ...{l['from'] as String: {}, l['to'] as String: {}},
    };
    for (final l in links.values) {
      if (!truthy(l['ref']) || _noEntry(l)) continue;
      for (final id in [l['from'], l['to']]) {
        ends[id]?.addAll(_digits.allMatches('${l['ref']}').map((m) => m[0]!));
      }
    }
    for (final l in gaps) {
      if (ends[l['from']]!.intersection(ends[l['to']]!).isEmpty) continue;
      links[l['id'] as String] = _withoutNoEntry(l);
      changed++;
    }
  }
  // 35 m 以内でつながる信号どうしは、1 つの交差点とみて待ち時間を分け合う
  final mates = <String, Set<String>>{};
  for (final l in links.values) {
    final a = l['from'] as String, b = l['to'] as String;
    if (d(l['lengthM']) > 35 || nodes[a]?['signal'] != true || nodes[b]?['signal'] != true) continue;
    (mates[a] ??= {}).add(b);
    (mates[b] ??= {}).add(a);
  }
  mates.forEach((id, m) => nodes[id] = {...nodes[id]!, 'signalShare': r2(1 / (1 + m.length))});
  return (changed: changed, signalGroups: mates.length);
}
