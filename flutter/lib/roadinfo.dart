// 道路の詳しい情報（DEC-031）。app/roadinfo.js を Dart に移したもの（結果は同じになるようにする）。
//  - roadInfo: 1 本の区間の情報を、画面に出す行にまとめる（道路を押したとき・案内中）
//  - routeSections: 経路を「同じ道路」の区間に分け、狭い所・規制・坂などをまとめる
import 'dart:math' as math;

import 'engine/core.dart';
import 'engine/scoring.dart';

const roadClassLabel = {
  'expressway': '高速道路', 'motorway': '自動車専用道路', 'national': '国道', 'major_local': '主要地方道', 'prefectural': '都道府県道',
  'municipal': '市区町村道（幹線）', 'residential': '生活道路', 'alley': '路地',
};
const levelText = ['余裕あり', '問題なし', 'やや狭い', 'すれ違い困難', '非常に狭い', '通れないおそれ'];
const _narrowPlace = {3: 'すれ違い困難な', 4: '非常に狭い', 5: '通れないおそれのある'};
const _srcLabel = {
  'OSM': 'OpenStreetMap', 'JARTIC': 'JARTIC 交通規制情報', 'DEM5A': '国土地理院 5m 標高（計算）', 'DEM10B': '国土地理院 10m 標高（計算）',
  'GSI': '国土地理院 道路中心線', 'shape': '道路の形から推定',
};
String srcLabel(String? k) => k == null ? '' : (_srcLabel[k] ?? k);
final _generic = RegExp(r'^(市道|道路|県道|国道|高速道路)$');
String _num(double v) => v == v.roundToDouble() ? '${v.toInt()}' : '$v';
String _r1(double v) {
  final x = (v * 10).round() / 10;
  return x == x.roundToDouble() ? x.toInt().toString() : x.toString();
}

J? _src(J l) => jOf(l['sources']);

/// 道路の呼び名（実際の名前 → 路線番号 → 種別）
String roadTitle(J l) {
  final name = l['name'] as String?;
  if (name != null && !_generic.hasMatch(name)) return name;
  final ref = l['ref'] as String?;
  if (ref != null) return ref;
  return roadClassLabel[l['roadClass']] ?? name ?? '道路';
}

/// 勾配の言い方。dir は進む向き（'f' / 'r'）、null なら向きを言わない
String? gradeText(double? pct, [String? dir]) {
  if (pct == null) return null;
  final a = pct.abs();
  if (a < 3) return 'ほぼ平ら（${_r1(a)}%）';
  final word = a >= 12 ? '急な坂' : a >= 8 ? '坂' : 'ゆるい坂';
  if (dir == null) return '$word（${_r1(a)}%）';
  final up = (dir == 'r' ? -pct : pct) > 0;
  return '${up ? '上り' : '下り'}の$word（${_r1(a)}%）';
}

/// カーブの言い方
String? curveText(double? r) {
  if (r == null) return null;
  if (r >= 300) return 'ほぼまっすぐ';
  final word = r < 25 ? '急なカーブ' : r < 60 ? 'カーブ' : 'ゆるいカーブ';
  final v = r < 100 ? (r / 5).round() * 5 : (r / 10).round() * 10;
  return '$word（半径 約 $v m）';
}

class InfoRow {
  const InfoRow(this.key, this.label, this.value, {this.note, this.tone});
  final String key, label, value;
  final String? note, tone; // tone: warning / danger / info
}

class ClassRow {
  const ClassRow(this.id, this.label, this.level, this.text, this.mine, this.hardBlocked);
  final String id, label, text;
  final int level;
  final bool mine, hardBlocked;
}

class RoadInfo {
  const RoadInfo({required this.title, required this.ref, required this.classLabel, required this.roadClass, required this.level, required this.levelText, required this.rows, required this.classes, required this.notes});
  final String title, classLabel, levelText;
  final String? ref, roadClass;
  final int level;
  final List<InfoRow> rows;
  final List<ClassRow> classes;
  final List<String> notes;
}

/// 1 本の区間の情報
RoadInfo roadInfo(J l, Vehicle v, J params, {String? dir}) {
  final w = resolveWidth(l, v, params);
  final title = roadTitle(l);
  final classLabel = roadClassLabel[l['roadClass']] ?? '道路';
  final ref = l['ref'] is String && l['ref'] != title ? l['ref'] as String : null;
  final src = _src(l) ?? const {};
  final rows = <InfoRow>[InfoRow('class', '種別', [classLabel, if (l['tollRoad'] == true) '有料'].join('・'))];
  // 道幅
  if (w.status == 'unknown') {
    rows.add(InfoRow('width', '道幅', '不明', note: 'データがないため、$classLabelとして狭めに見ています'));
  } else if (w.status == 'range') {
    rows.add(InfoRow('width', '道幅', '${_r1(w.widthM!)}〜${_r1(w.maxM!)} m', note: '幅の区分だけ分かっています（狭い方で判定）'));
  } else if (w.status == 'conflict') {
    rows.add(InfoRow('width', '道幅', '${_r1(w.widthM!)}〜${_r1(w.maxM!)} m', note: '出典で食い違うため狭い方で判定'));
  } else {
    final ws = jList(l['widths']);
    final s = ws.isNotEmpty ? (ws.first['source'] as String? ?? '') : (isNum(l['effectiveWidthM']) ? '有効幅員' : '');
    rows.add(InfoRow('width', '道幅', '約 ${_r1(w.widthM!)} m', note: s.replaceAll(RegExp(r'（.*）$'), '')));
  }
  final lanes = numOrNull(l['laneCount']);
  if (lanes != null) rows.add(InfoRow('lanes', '車線', lanes >= 2 ? '${lanes.toInt()} 車線' : '1 車線（センターラインなし）', note: srcLabel(src['lanes'] as String? ?? 'OSM')));
  final sp = numOrNull(l['speedLimitKmh']);
  if (sp != null) rows.add(InfoRow('speed', '最高速度', '${sp.toInt()} km/h', note: srcLabel(src['speedLimit'] as String? ?? 'JARTIC')));
  if (l['oneway'] == true) {
    rows.add(InfoRow('oneway', '一方通行', dir == 'r' ? '逆向き（通れません）' : dir == 'f' ? 'この向きに一方通行' : 'あり', note: srcLabel(src['oneway'] as String? ?? 'JARTIC'), tone: dir == 'r' ? 'danger' : 'info'));
  }
  final regs = <String>{
    for (final r in jList(l['timeRules'])) r['label'] as String,
    if (jOf(l['restrictions'])?['noEntry'] == true) '車両通行止め',
    for (final r in jList(l['regulations']))
      if (r['vehicleSpecific'] == true) '${r['kind']}${r['windows'] != null ? '（${r['windows']}）' : ''}',
  };
  // 車の大きさの制限（DEC-086）
  final rs = jOf(l['restrictions']) ?? const {};
  final lim = [('maxWidthM', '車幅', v.widthM), ('maxHeightM', '高さ', v.heightM), ('maxLengthM', '長さ', v.lengthM)].where((e) => isNum(rs[e.$1])).toList();
  if (lim.isNotEmpty) {
    rows.add(InfoRow('limits', '大きさの制限', lim.map((e) => '${e.$2} ${_num(d(rs[e.$1]))} m まで').join('、'), note: srcLabel('OSM'), tone: lim.any((e) => e.$3 > d(rs[e.$1])) ? 'danger' : 'warning'));
  }
  if (regs.isNotEmpty) rows.add(InfoRow('regs', '規制', regs.join('、'), note: srcLabel('JARTIC'), tone: 'warning'));
  final grade = numOrNull(l['gradePct']);
  final g = gradeText(grade, dir);
  if (g != null) rows.add(InfoRow('grade', '坂', g, note: srcLabel(src['grade'] as String?), tone: grade!.abs() >= 10 ? 'warning' : null));
  final cr = numOrNull(l['curveRadiusM']);
  if (cr != null && cr < 300) rows.add(InfoRow('curve', 'カーブ', curveText(cr)!, note: srcLabel(src['curve'] as String? ?? 'shape'), tone: cr < 25 ? 'warning' : null));
  final structure = l['structure'] as String?;
  if (structure != null) rows.add(InfoRow('structure', '構造', structure == 'tunnel' ? 'トンネル' : '橋・高架', note: srcLabel(src['structure'] as String? ?? 'GSI')));
  final lc = (l['levelCrossings'] as List?)?.length ?? 0;
  if (lc > 0) rows.add(InfoRow('crossing', '踏切', '$lc か所', note: srcLabel('OSM'), tone: 'warning'));
  rows.add(InfoRow('length', 'この区間の長さ', '${d(l['lengthM']).round()} m'));
  final mine = classOfWidth(v.widthM).id, over = lim.any((e) => e.$3 > d(rs[e.$1])); // 大きさの制限で通れない（DEC-087）
  bool tooWide(String id) => id == mine ? over : isNum(rs['maxWidthM']) && vehicleClasses[id]!.judgeWidthM > d(rs['maxWidthM']);
  final stored = jOf(l['classLevels']);
  final classes = [
    for (final id in classOrder)
      () {
        final cw = stored != null && stored['version'] == params['version'] && stored[id] != null ? _wr(jOf(stored[id])!, id) : resolveWidthByClass(l, id, params);
        return ClassRow(id, vehicleClasses[id]!.label, cw.level, cw.hardBlocked ? '入れない' : tooWide(id) ? (id == mine ? '制限で通れない' : '制限あり') : levelText[cw.level], id == mine, cw.hardBlocked || tooWide(id));
      }(),
  ];
  final notes = <String>[];
  if (w.status == 'unknown') notes.add('道幅のデータがない区間です。実際より狭めに見て経路を決めています。');
  final missing = [if (grade == null) '坂', if (cr == null) 'カーブ', if (sp == null) '最高速度'];
  if (missing.isNotEmpty) notes.add('${missing.join('・')}はデータがありません。');
  return RoadInfo(title: title, ref: ref, classLabel: classLabel, roadClass: l['roadClass'] as String?, level: w.level, levelText: w.hardBlocked ? '入れない' : over ? '制限で通れない' : levelText[w.level], rows: rows, classes: classes, notes: notes);
}

WidthRes _wr(J m, String id) => WidthRes(cls: id, status: m['status'] as String? ?? 'measured', level: (m['level'] as num).toInt(), passLevel: (m['passLevel'] as num?)?.toInt(), widthM: numOrNull(m['widthM']), maxM: numOrNull(m['maxM']), hardBlocked: m['hardBlocked'] == true, note: m['note'] as String? ?? '');

// ---------------------------------------------------------------- 経路の区間ごとの説明

class Caution {
  const Caution(this.tone, this.text);
  final String tone, text; // tone: info / warning / danger
}

class RoadSection {
  RoadSection(this.key, this.title, this.ref, this.roadClass, this.at0);
  String key, title, roadClass;
  String? ref;
  double at0, at1 = 0, lengthM = 0, minWidthM = double.infinity, maxWidthM = 0, unknownWidthM = 0, narrowM = 0, onewayM = 0, tollM = 0, tightestR = double.infinity;
  int maxLevel = 0, bridges = 0, tunnels = 0, crossings = 0;
  final speedLimits = <int>{}, lanes = <int>{};
  final regs = <String>{};
  final linkIds = <String>[];
  double? steepest;
  String get classLabel => roadClassLabel[roadClass] ?? '道路';

  void absorb(RoadSection s) {
    at1 = s.at1;
    lengthM += s.lengthM;
    unknownWidthM += s.unknownWidthM;
    narrowM += s.narrowM;
    onewayM += s.onewayM;
    tollM += s.tollM;
    minWidthM = math.min(minWidthM, s.minWidthM);
    maxWidthM = math.max(maxWidthM, s.maxWidthM);
    maxLevel = math.max(maxLevel, s.maxLevel);
    speedLimits.addAll(s.speedLimits);
    lanes.addAll(s.lanes);
    regs.addAll(s.regs);
    if (s.steepest != null && (steepest == null || s.steepest!.abs() > steepest!.abs())) steepest = s.steepest;
    tightestR = math.min(tightestR, s.tightestR);
    bridges += s.bridges;
    tunnels += s.tunnels;
    crossings += s.crossings;
    linkIds.addAll(s.linkIds);
  }

  List<String> get facts {
    final f = <String>[];
    if (minWidthM.isFinite) {
      f.add(maxWidthM - minWidthM >= 1 ? '幅 ${_r1(minWidthM)}〜${_r1(maxWidthM)} m' : '幅 約 ${_r1(minWidthM)} m');
    } else {
      f.add('幅は不明');
    }
    if (lanes.isNotEmpty) {
      final ls = lanes.toList()..sort();
      f.add(ls.length > 1 ? '${ls.first}〜${ls.last} 車線' : '${ls.first} 車線');
    }
    if (speedLimits.isNotEmpty) {
      final v = speedLimits.toList()..sort();
      f.add(v.length > 1 ? '${v.first}〜${v.last} km/h' : '${v.first} km/h');
    }
    if (tollM > lengthM / 2) f.add('有料');
    return f;
  }

  List<Caution> get cautions => [
    if (maxLevel >= 3) Caution('danger', '${_narrowPlace[math.min(maxLevel, 5)]}所あり（${(narrowM / 10).round() * 10} m）') else if (maxLevel == 2) const Caution('warning', 'やや狭い所あり'),
    if (unknownWidthM > lengthM / 2) const Caution('info', '道幅のデータが少ない'),
    if (onewayM > 0) const Caution('info', '一方通行'),
    for (final r in regs) Caution('warning', r),
    if (steepest != null && steepest!.abs() >= 8) Caution(steepest!.abs() >= 12 ? 'warning' : 'info', gradeText(steepest, 'f')!),
    if (tightestR < 25) Caution('warning', curveText(tightestR)!),
    if (crossings > 0) Caution('warning', '踏切 $crossings か所'),
    if (tunnels > 0) const Caution('info', 'トンネルあり'),
  ];
}

/// 経路の区間（arcs）を、同じ道路ごとの区間に分ける。短い区間（mergeBelowM 未満）は前後にまとめる
List<RoadSection> routeSections(List<Arc> arcs, Vehicle v, J params, {double mergeBelowM = 60}) {
  final out = <RoadSection>[];
  var at = 0.0;
  for (final a in arcs) {
    final l = a.link, len = d(l['lengthM']);
    final w = resolveWidth(l, v, params);
    final title = roadTitle(l);
    final ref = l['ref'] is String && l['ref'] != title ? l['ref'] as String : null;
    final key = '$title|${ref ?? ''}|${l['roadClass']}';
    var s = out.isEmpty ? null : out.last;
    if (s == null || s.key != key) {
      s = RoadSection(key, title, ref, l['roadClass'] as String? ?? '', at);
      out.add(s);
    }
    s.at1 = at + len;
    s.lengthM += len;
    s.linkIds.add(l['id'] as String);
    if (w.status == 'unknown') {
      s.unknownWidthM += len;
    } else {
      s.minWidthM = math.min(s.minWidthM, w.widthM!);
      s.maxWidthM = math.max(s.maxWidthM, w.maxM ?? w.widthM!);
    }
    s.maxLevel = math.max(s.maxLevel, w.level);
    if (w.level >= 3) s.narrowM += len;
    final sp = numOrNull(l['speedLimitKmh']);
    if (sp != null) s.speedLimits.add(sp.toInt());
    final ln = numOrNull(l['laneCount']);
    if (ln != null) s.lanes.add(ln.toInt());
    if (l['oneway'] == true) s.onewayM += len;
    if (l['tollRoad'] == true) s.tollM += len;
    for (final r in jList(l['timeRules'])) {
      s.regs.add(r['label'] as String);
    }
    for (final r in jList(l['regulations'])) {
      if (r['vehicleSpecific'] == true) s.regs.add('${r['kind']}${r['windows'] != null ? '（${r['windows']}）' : ''}');
    }
    final g = numOrNull(l['gradePct']);
    if (g != null && len >= 20) {
      final gg = a.dir == 'r' ? -g : g;
      if (s.steepest == null || gg.abs() > s.steepest!.abs()) s.steepest = gg;
    }
    final cr = numOrNull(l['curveRadiusM']);
    if (cr != null) s.tightestR = math.min(s.tightestR, cr);
    if (l['structure'] == 'bridge') s.bridges++;
    if (l['structure'] == 'tunnel') s.tunnels++;
    s.crossings += (l['levelCrossings'] as List?)?.length ?? 0;
    at += len;
  }
  final merged = <RoadSection>[];
  bool sameRef(RoadSection p, RoadSection s) => !(p.ref != null && s.ref != null && p.ref != s.ref);
  for (final s in out) {
    final p = merged.isEmpty ? null : merged.last;
    if (p != null && p.key == s.key) {
      p.absorb(s);
      continue;
    }
    if (p != null && s.lengthM < mergeBelowM && sameRef(p, s)) {
      p.absorb(s);
      continue;
    }
    if (p != null && p.lengthM < mergeBelowM && sameRef(p, s)) {
      p.absorb(s);
      p
        ..key = s.key
        ..title = s.title
        ..ref = s.ref
        ..roadClass = s.roadClass;
      if (merged.length >= 2 && merged[merged.length - 2].key == p.key) {
        merged.removeLast();
        merged.last.absorb(p);
      }
      continue;
    }
    merged.add(s);
  }
  // 同じ道路に挟まれた、名前のない短い区間（200 m 未満）は、前後の道路にまとめる
  bool generic(RoadSection x) => x.ref == null && x.title == (roadClassLabel[x.roadClass] ?? '道路');
  for (var i = merged.length - 2; i >= 1; i = math.min(i - 1, merged.length - 2)) {
    final a = merged[i - 1], m = merged[i], b = merged[i + 1];
    if (a.key == b.key && generic(m) && m.lengthM < 200) {
      a.absorb(m);
      a.absorb(b);
      merged.removeRange(i, i + 2);
    }
  }
  return merged;
}
