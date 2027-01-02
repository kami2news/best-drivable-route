// 使える都市圏の一覧（app/regions.js、DEC-039）。正本は app/regions.js と data/regions/coverage.js で、
// tools/export-flutter-data.mjs が assets/data/regions.json に書き出す。
import '../engine/core.dart';
import 'util.dart';

class Region {
  Region(J j)
    : id = j['id'] as String,
      name = j['name'] as String,
      area = (j['area'] ?? '') as String,
      tag = (j['tag'] ?? '') as String,
      origin = [for (final v in j['origin'] as List) d(v)],
      center = [for (final v in j['center'] as List) d(v)],
      bbox = [for (final v in j['bbox'] as List) d(v)],
      ready = j['ready'] == true,
      hasGone = j['gone'] == true,
      blocks = _readBlocks(j['blocks'] as String);
  final String id, name, area, tag;
  final List<double> origin, center;
  final Bbox bbox;
  final bool ready, hasGone; // hasGone: 今はない古い道の表がある（DEC-047・052）
  final Set<String> blocks; // z12 の区画

  /// 'x:y0-y1,y2;…' を区画の集まりに
  static Set<String> _readBlocks(String s) => {
    for (final row in s.split(';'))
      for (final r in row.split(':')[1].split(','))
        for (var y = int.parse(r.split('-').first); y <= int.parse(r.split('-').last); y++) '${row.split(':')[0]}-$y',
  };
}

class Regions {
  Regions(List<J> list) : all = [for (final j in list) Region(j)];
  final List<Region> all;

  /// 地点が入っている都市圏（境目では 2 つになることがある）。公開しているものだけ
  List<Region> at(LonLat p) {
    final k = '${tileX(12, p.lon)}-${tileY(12, p.lat)}';
    final hit = [
      for (final r in all)
        if (r.ready && r.blocks.contains(k)) r,
    ];
    // 範囲の端で 2 つに入るときは、道路データのある側を先に（DEC-090）
    bool has(Region r) => p.lon >= r.bbox[0] && p.lon <= r.bbox[2] && p.lat >= r.bbox[1] && p.lat <= r.bbox[3];
    return [...hit.where(has), ...hit.where((r) => !has(r))];
  }

  /// 地点の並びに要る都市圏。1 つで足りればそれだけ、足りなければ地点ごとに選ぶ。どこにも入らない地点は outside
  ({List<Region> regions, List<LonLat> outside}) forPoints(List<LonLat> points, {bool other = false}) {
    final hit = [for (final p in points) at(p)];
    final inside = hit.where((a) => a.isNotEmpty).toList();
    final outside = [
      for (var i = 0; i < points.length; i++)
        if (hit[i].isEmpty) points[i],
    ];
    final both = inside.isEmpty ? <Region>[] : inside.first.where((r) => inside.every((a) => a.contains(r))).toList();
    int rank(Region r) => inside.fold(0, (s, a) => s + a.indexOf(r));
    final first = both.isEmpty ? null : both.reduce((a, b) => rank(b) < rank(a) ? b : a);
    // other: 2 つの都市圏に入るときの、もう片方（DEC-091）
    final rest = both.where((r) => r != first).toList();
    final one = other && rest.isNotEmpty ? rest.reduce((a, b) => rank(b) < rank(a) ? b : a) : first;
    if (one != null) return (regions: [one], outside: outside);
    final regions = <Region>[];
    for (final a in inside) {
      if (!a.any(regions.contains)) regions.add(a.first);
    }
    return (regions: regions, outside: outside);
  }

  String get names => all.where((r) => r.ready).map((r) => r.name).join('・');
}
