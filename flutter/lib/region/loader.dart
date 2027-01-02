// 都市圏の道路網の読み込み（app/loader.js の loadRegionChunks・loadAcross、DEC-017・029・032・039・047・052）。
//   1) fetchNet: 地点を囲む区画などを読む（通信だけ）
//   2) buildNet: 読んだものをつないで道路網にする（計算だけ。別の isolate で動かせるよう、入力は送れる値だけにする）
// 差し替えの順番: 区画をつなぐ → 今はない古い道を外す → 高速道路を差し替える（短い横道の印も）→ 値の点検 → 冬期閉鎖
import 'dart:math' as math;
import 'dart:typed_data';

import '../engine/core.dart';
import 'closures.dart';
import 'expressway.dart';
import 'pack.dart';
import 'regions.dart';
import 'row.dart';
import 'sanity.dart';
import 'source.dart';
import 'util.dart';

/// 都市圏の中で、一般道も含めて道を選ぶ範囲。これより遠くは高速道路だけを使う
const _nearM = 25000.0;

/// 直線でこの距離までの都市圏どうしは、間の幹線も読んで一般道でも行けるようにする
const _linkedM = 130000.0;
const _maxDetail = 48;

class PartInput {
  PartInput({required this.region, required this.index, required this.bbox, required this.detail, required this.main, required this.mainKeys, this.expressway, this.traffic, this.closures, this.gone});
  final ({String id, String tag}) region;
  final ({List<double> origin, String name, String? note, String? builtOn, int mainZ}) index;
  final Bbox bbox;
  final List<Uint8List> detail, main;
  final List<String> mainKeys;
  final Uint8List? expressway, traffic, closures, gone;
}

class NetInput {
  NetInput({required this.points, required this.parts, required this.own, required this.date, required this.wide, required this.across, this.origin, this.japan, this.japanTraffic});
  final List<LonLat> points;
  final List<PartInput> parts;
  final List<bool> own; // 地点ごとに、どこかの都市圏に入っているか
  final DateTime date;
  final int wide; // 読む広さ 0〜2（DEC-091）
  final bool across;
  final List<double>? origin;
  final Uint8List? japan, japanTraffic;
  int get bytes => [for (final p in parts) ...[...p.detail, ...p.main, ?p.expressway, ?p.traffic], ?japan, ?japanTraffic].fold(0, (s, b) => s + b.length);
}

/// 読み込んだ道路網
class RegionNet {
  RegionNet({required this.nodes, required this.links, required this.pois, required this.origin, required this.traffic, required this.closures, required this.regions, required this.bbox, required this.wide, required this.across, required this.stats});
  final List<J> nodes, links, pois;
  final List<double> origin;
  final J? traffic;
  final List<Closure> closures;
  final List<String> regions;
  final Bbox bbox;
  final int wide; // 読む広さ 0〜2（DEC-091）
  final bool across;
  final Map<String, int> stats;
  late final RoadGraph graph = RoadGraph(nodes: nodes, links: links, pois: pois);
  /// 高速道路の連絡路の端。スマート IC で一般道とつながる側は、高速道路の節ではなく一般道の交差点になっている
  late final List<J> hwEnds = [
    for (final id in {
      for (final l in links)
        if (l['ramp'] == true) ...[l['from'] as String, l['to'] as String],
    })
      graph.node(id),
  ];
  final Set<String> core = {}; // 行き来できる節（markCore）
  String? coreKey;
  String trafficPeriod = 'free';
}

/// 地点を囲む範囲（度）。marginM だけ広げ、limit の外は切る
Bbox boundsFor(List<LonLat> points, double marginM, Bbox limit) {
  final w = points.map((p) => p.lon).reduce(math.min), e = points.map((p) => p.lon).reduce(math.max);
  final s = points.map((p) => p.lat).reduce(math.min), n = points.map((p) => p.lat).reduce(math.max);
  final dLat = marginM / mLat, dLon = marginM / mLonAt((s + n) / 2);
  return [math.max(limit[0], w - dLon), math.max(limit[1], s - dLat), math.min(limit[2], e + dLon), math.min(limit[3], n + dLat)];
}

List<String> _keysIn(int z, Bbox b, Set<String> have) => [
  for (var x = tileX(z, b[0]); x <= tileX(z, b[2]); x++)
    for (var y = tileY(z, b[3]); y <= tileY(z, b[1]); y++)
      if (have.contains('$x-$y')) '$x-$y',
];

LonLat _center(String key, int z) {
  final (x, y) = parseKey(key);
  return LonLat(tileLon(z, x + 0.5), tileLat(z, y + 0.5));
}

double Function(LonLat, LonLat) _distAt(double lat) {
  final kx = mLonAt(lat);
  return (a, b) => hyp((a.lon - b.lon) * kx, (a.lat - b.lat) * mLat);
}

/// 出発地から目的地までの間にかかる幹線の区画
List<String> _corridor(J index, List<LonLat> pts, int wide) {
  final z = index['mainZ'] as int, dist = _distAt(d((index['origin'] as List)[1]));
  return [
    for (final k in (index['main'] as List).cast<String>())
      if (() {
        final c = _center(k, z);
        for (var i = 1; i < pts.length; i++) {
          final l = dist(pts[i - 1], pts[i]);
          if (dist(pts[i - 1], c) + dist(c, pts[i]) <= (wide > 0 ? l * 3.6 + 10000 : math.min(l * 1.35 + 8000, l * 2.4 + 5000))) return true;
        }
        return false;
      }())
        k,
  ];
}

class RegionLoader {
  RegionLoader(this.regions, this.source);
  final Regions regions;
  final RegionSource source;

  Never _outside() => throw RegionException('使えるのは${regions.names}と、それをつなぐ高速道路です。範囲の中の場所を選んでください。');

  /// 地点を囲む区画を読む。onProgress には読んだ数と全部の数を渡す
  Future<NetInput> fetchNet(List<LonLat> points, {required DateTime date, int wide = 0, void Function(int done, int total)? onProgress}) async {
    final hit = regions.forPoints(points, other: wide == 2); // 2 では、境目ならもう片方の都市圏のデータで試す（DEC-091）
    if (hit.regions.isEmpty) _outside();
    if (hit.regions.length > 1 && hit.regions.any((r) => r.id == 'sapporo')) {
      throw const RegionException('北海道と本州は道路でつながっていません。フェリーに乗る港までと、降りた港からの 2 回に分けて探してください。');
    }
    final across = hit.regions.length > 1 || hit.outside.isNotEmpty;
    var done = 0, total = 0;
    Future<T> count<T>(Future<T> f) async {
      total++;
      final v = await f;
      done++;
      onProgress?.call(done, total);
      return v;
    }

    List<double>? origin;
    bool Function(String, int)? Function(List<LonLat> own) keep = (_) => null;
    if (across) {
      double mean(int i) => hit.regions.fold(0.0, (s, r) => s + r.origin[i]) / hit.regions.length;
      origin = [r2(mean(0)), r2(mean(1))];
      final dist = _distAt(origin[1]);
      keep = (own) => (k, z) {
        final c = _center(k, z);
        if (own.any((p) => dist(p, c) <= (wide > 0 ? _nearM * 3 : _nearM))) return true;
        for (var j = 1; j < points.length; j++) {
          final a = points[j - 1], b = points[j], l = dist(a, b);
          if (l <= _linkedM && dist(a, c) + dist(c, b) <= l * 1.25 + 8000) return true;
        }
        return false;
      };
    }
    final japan = across ? count(source.need('japan-expressway.json.gz', '全国の高速道路のデータ')) : null;
    final japanTraffic = across ? count(source.bytes('japan-traffic.json.gz')) : null;
    final parts = Future.wait([
      for (final r in hit.regions)
        () {
          final own = across ? points.where((p) => regions.at(p).contains(r)).toList() : points;
          return _fetchPart(r, own, keep(own), wide, count);
        }(),
    ]);
    // 片方が失敗したときに、もう片方の誤りが宙に浮かないよう、まとめて待つ
    final all = await Future.wait<Object?>([parts, ?japan, ?japanTraffic]);
    return NetInput(
      points: points,
      parts: all[0] as List<PartInput>,
      own: [for (final p in points) regions.at(p).isNotEmpty],
      date: date,
      wide: wide,
      across: across,
      origin: origin,
      japan: across ? all[1] as Uint8List : null,
      japanTraffic: across ? all[2] as Uint8List? : null,
    );
  }

  Future<PartInput> _fetchPart(Region r, List<LonLat> points, bool Function(String, int)? far, int wide, Future<T> Function<T>(Future<T>) count) async {
    final index = decodeJson(await count(source.need('${r.id}/index.json', '道路データの一覧')));
    final origin = [for (final v in index['origin'] as List) d(v)], z = index['z'] as int, have = {...(index['chunks'] as List).cast<String>()};
    final main = (index['main'] as List?) ?? const [], mainZ = (index['mainZ'] ?? z) as int;
    final bbox = boundsFor(points, 1500, r.bbox);
    // 閉鎖で回り込むときは 8 km、それでも足りなければ 14 km。3 km では、山の中の集落から幹線までの道が途中で切れることがある（DEC-090）
    List<String> near() => {for (final p in points) ..._keysIn(z, boundsFor([p], const [3000.0, 8000.0, 14000.0][wide], r.bbox), have)}.toList();
    var keys = far != null ? near() : _keysIn(z, bbox, have), mainKeys = <String>[];
    if (wide > 0 && far == null) keys = {...keys, ...near()}.toList();
    // 遠くへの経路: 細かい区画が多すぎるときは地点の近く（3 km）だけにし、間は幹線だけの区画を読む（DEC-029・032・033）
    final span = hyp((bbox[2] - bbox[0]) * mLonAt(r.origin[1]), (bbox[3] - bbox[1]) * mLat) - 4200;
    if (far != null) {
      mainKeys = main.cast<String>().where((k) => far(k, mainZ)).toList();
    } else if (main.isNotEmpty && points.length > 1 && (keys.length > _maxDetail || span > 2000)) {
      if (keys.length > _maxDetail) keys = near();
      mainKeys = _corridor(index, points, wide);
    }
    Future<Uint8List> chunk(String kind, String k) => count(source.need('${r.id}/$kind/$k.json.gz', '道路データの区画'));
    final files = await Future.wait<Object?>([
      count(source.bytes('${r.id}-expressway.json.gz')),
      count(source.bytes('${r.id}-traffic.json.gz')),
      count(source.bytes('${r.id}-closures.json')),
      r.hasGone ? count(source.bytes('${r.id}-gone.json')) : Future.value(),
      _pool([for (final k in keys) () => chunk('c', k)]),
      _pool([for (final k in mainKeys) () => chunk('m', k)]),
    ]);
    return PartInput(
      region: (id: r.id, tag: r.tag),
      index: (origin: origin, name: '${index['name']}', note: index['note'] as String?, builtOn: index['builtOn'] as String?, mainZ: mainZ),
      bbox: bbox,
      expressway: files[0] as Uint8List?,
      traffic: files[1] as Uint8List?,
      closures: files[2] as Uint8List?,
      gone: files[3] as Uint8List?,
      detail: files[4] as List<Uint8List>,
      main: files[5] as List<Uint8List>,
      mainKeys: mainKeys,
    );
  }

  /// 同時に読むのは 6 つまで
  static Future<List<Uint8List>> _pool(List<Future<Uint8List> Function()> jobs) async {
    final out = List<Uint8List?>.filled(jobs.length, null);
    var i = 0;
    await Future.wait([
      for (var w = 0; w < math.min(6, jobs.length); w++)
        () async {
          while (i < jobs.length) {
            final k = i++;
            out[k] = await jobs[k]();
          }
        }(),
    ]);
    return out.cast<Uint8List>();
  }
}

// ---------------------------------------------------------------------------
// つなぐ（計算だけ）
// ---------------------------------------------------------------------------

typedef _Part = ({PartInput input, Map<String, J> nodes, Map<String, J> links, Map<String, J> pois, List<Closure> closures, J? traffic, int gone, int jogs});

_Part _buildPart(PartInput p, DateTime date, bool across) {
  final nodes = <String, J>{}, links = <String, J>{}, pois = <String, J>{};
  for (final b in p.detail.followedBy(p.main)) {
    final c = unpackChunk(decodeJson(b));
    for (final n in c.nodes) {
      final id = n['id'] as String;
      if (!nodes.containsKey(id) || n['signal'] == true) nodes[id] = n;
    }
    for (final l in c.links) {
      links[l['id'] as String] = l;
    }
    for (final q in c.pois) {
      pois[q['id'] as String] = q;
    }
  }
  final gone = removeGone(links, p.gone == null ? null : decodeJson(p.gone!)); // 高速の差し替えより先に
  final hw = p.expressway;
  if (hw != null) {
    Bbox? area;
    if (!across) {
      area = [...p.bbox];
      for (final k in p.mainKeys) {
        final (x, y) = parseKey(k);
        final z = p.index.mainZ;
        area = [math.min(area![0], tileLon(z, x)), math.min(area[1], tileLat(z, y + 1)), math.max(area[2], tileLon(z, x + 1)), math.max(area[3], tileLat(z, y))];
      }
    }
    applyExpressway(nodes, links, decodeJson(hw), bbox: area, tag: p.region.tag);
  }
  sanitizeNetwork(nodes, links);
  final closures = applyClosures(links, p.closures == null ? null : decodeJson(p.closures!), date);
  packAll(nodes, Row.of);
  packAll(links, packLink);
  return (input: p, nodes: nodes, links: links, pois: pois, closures: closures, traffic: p.traffic == null ? null : decodeJson(p.traffic!), gone: gone, jogs: links.values.where((l) => l['jog'] == true).length);
}

RegionNet buildNet(NetInput q) {
  final parts = [for (final p in q.parts) _buildPart(p, q.date, q.across)];
  if (q.across) return _join(q, parts);
  final p = parts.single;
  return _finish(q, p.nodes, p.links, p.pois, p.input.index.origin, p.traffic, p.closures, parts, p.input.bbox);
}

RegionNet _finish(NetInput q, Map<String, J> nodes, Map<String, J> links, Map<String, J> pois, List<double> origin, J? traffic, List<Closure> closures, List<_Part> parts, Bbox bbox) {
  final net = largestComponent(nodes.values.toList(), links.values.toList());
  if (!net.nodes.any((n) => n['hw'] != true)) throw const RegionException('選んだ場所の近くの道路データがありません。使える範囲の端なので、別の場所を選んでください。');
  final keep = {for (final n in net.nodes) n['id']};
  return RegionNet(
    nodes: net.nodes,
    links: net.links,
    pois: [
      for (final p in pois.values)
        if (p['nodeId'] == null || keep.contains(p['nodeId'])) p,
    ],
    origin: origin,
    traffic: traffic,
    closures: closures,
    regions: [for (final p in parts) p.input.region.id],
    bbox: bbox,
    wide: q.wide,
    across: q.across,
    stats: {
      'chunks': parts.fold(0, (s, p) => s + p.input.detail.length),
      'mainChunks': parts.fold(0, (s, p) => s + p.input.main.length),
      'gone': parts.fold(0, (s, p) => s + p.gone),
      'jogs': parts.fold(0, (s, p) => s + p.jogs),
      'nodes': net.nodes.length,
      'links': net.links.length,
    },
  );
}

/// 都市圏をまたぐ道路網（DEC-039）。原点が違うので、座標を真ん中の原点に取り直す。区間の長さは元のまま使う
RegionNet _join(NetInput q, List<_Part> parts) {
  final origin = q.origin!, kx = mLonAt(origin[1]), dist = _distAt(origin[1]), points = q.points;
  final nodes = <String, J>{}, links = <String, J>{}, pois = <String, J>{}, closures = <Closure>[];
  void put(List<double> o, Map<String, J> pn, Iterable<J> pl, Map<String, J> pp) {
    final fx = kx / mLonAt(o[1]), dx = (o[0] - origin[0]) * kx, dy = (o[1] - origin[1]) * mLat;
    double x(dynamic v) => r1(d(v) * fx + dx);
    double y(dynamic v) => r1(d(v) + dy);
    // 写しを作らず、その場で直す（都市圏ごとの道路網は、この後使わない）
    pn.forEach((id, n) {
      final had = nodes[id];
      if (had == null) {
        n['x'] = x(n['x']);
        n['y'] = y(n['y']);
        nodes[id] = Row.of(n);
      } else if (n['signal'] == true && had['signal'] != true) {
        had['signal'] = true;
        if (truthy(n['signalShare'])) had['signalShare'] = n['signalShare'];
      }
    });
    for (final l in pl) {
      links.putIfAbsent(l['id'] as String, () {
        final s = (l['shape'] as List?) ?? const [];
        if (s.isNotEmpty) {
          l['shape'] = Shape.of([
            for (final v in s) [x((v as List)[0]), y(v[1])],
          ]);
        }
        return packLink(l);
      });
    }
    pp.forEach((id, p) => pois.putIfAbsent(id, () => {...p, 'x': x(p['x']), 'y': y(p['y'])}));
  }

  for (final p in parts) {
    put(p.input.index.origin, p.nodes, p.links.values, p.pois);
    p.nodes.clear();
    p.links.clear();
    p.pois.clear();
    closures.addAll(p.closures.where((c) => !closures.any((x) => x.name == c.name)).toList()); // 境目の道は両方の表にある
  }
  // 片方の都市圏だけで分けてある区間（ID~番号）があれば、分けていない元の区間は使わない
  for (final id in links.keys.toList()) {
    final i = id.indexOf('~');
    if (i > 0) links.remove(id.substring(0, i));
  }
  final japan = decodeJson(q.japan!), meta = japan['meta'] as J, ids = meta['regions'] as List;
  var inUse = 0;
  for (final p in parts) {
    final i = ids.indexOf(p.input.region.id);
    if (i >= 0) inUse |= 1 << i;
  }
  final l0 = d((meta['base'] as List)[0]), a0 = d((meta['base'] as List)[1]), k = d(meta['scale']);
  final jn = japan['nodes'] as List, jl = japan['links'] as List, cover = japan['cover'] as List;
  // 行き先と反対側の高速道路は使わない（回り込みは直線の 1.3 倍＋40 km まで）
  bool onWay(LonLat c) {
    for (var j = 1; j < points.length; j++) {
      if (dist(points[j - 1], c) + dist(c, points[j]) <= dist(points[j - 1], points[j]) * (q.wide > 0 ? 2 : 1.3) + 40000) return true;
    }
    return false;
  }

  final dec = decodeExpressway(
    japan,
    tag: 'J',
    use: (i) {
      if (((i < cover.length ? cover[i] as int? : null) ?? 0) & inUse != 0) return false;
      final n = jn[(jl[i] as List)[0] as int] as List;
      return onWay(LonLat(l0 + (n[1] as int) / k, a0 + (n[2] as int) / k));
    },
  );
  // どの都市圏にも入らない地点は、高速道路のそばだけ
  final jo = [for (final v in meta['origin'] as List) d(v)], mx = mLonAt(jo[1]);
  for (var i = 0; i < points.length; i++) {
    if (q.own[i]) continue;
    final x = (points[i].lon - jo[0]) * mx, y = (points[i].lat - jo[1]) * mLat, lim = 3000 * math.cos(jo[1] * deg) / math.cos(points[i].lat * deg);
    final close = dec.links.any((l) {
      final pts = [xyOf(dec.nodes[l['from']]!), ...shapeOf(l), xyOf(dec.nodes[l['to']]!)];
      for (var i = 1; i < pts.length; i++) {
        if (distToSegment((x, y), pts[i - 1], pts[i]) < lim) return true;
      }
      return false;
    });
    if (!close) throw const RegionException('都市圏の外では、高速道路のそばの場所だけを選べます。都市圏の中か、高速道路の近くの場所を選んでください。');
  }
  put(jo, dec.nodes, dec.links, const {});
  // 混雑の表を 1 つに（先に全国の高速、その上に都市圏ごとの表）
  final groups = <dynamic>[], cells = <String, Map<String, int>>{};
  for (final t in [q.japanTraffic == null ? null : decodeJson(q.japanTraffic!), ...parts.map((p) => p.traffic)]) {
    if (t == null) continue;
    final at = groups.length;
    groups.addAll(t['groups'] as List);
    (t['cells'] as Map).forEach((cell, m) => (m as Map).forEach((key, v) => (cells[cell as String] ??= {})[key as String] = (v as int) + at));
  }
  return _finish(q, nodes, links, pois, origin, {'z': 14, 'groups': groups, 'cells': cells}, closures, parts, boundsFor(points, 1500, const [-180, -85, 180, 85]));
}

double distToSegment(Pt p, Pt a, Pt b) {
  final vx = b.$1 - a.$1, vy = b.$2 - a.$2, l2 = vx * vx + vy * vy;
  final t = l2 == 0 ? 0.0 : (((p.$1 - a.$1) * vx + (p.$2 - a.$2) * vy) / l2).clamp(0.0, 1.0);
  return hyp(a.$1 + vx * t - p.$1, a.$2 + vy * t - p.$2);
}

/// いちばん大きいつながりだけを残す（prep/gsi-rdcl.js の largestComponent）
({List<J> nodes, List<J> links}) largestComponent(List<J> nodes, List<J> links) {
  final n = nodes.length, idx = <String, int>{for (var i = 0; i < n; i++) nodes[i]['id'] as String: i};
  final up = Int32List(n), size = Int32List(n)..fillRange(0, n, 1);
  for (var i = 0; i < n; i++) {
    up[i] = i;
  }
  int root(int i) {
    while (up[i] != i) {
      up[i] = up[up[i]];
      i = up[i];
    }
    return i;
  }

  for (final l in links) {
    var a = root(idx[l['from']]!), b = root(idx[l['to']]!);
    if (a == b) continue;
    if (size[a] < size[b]) (a, b) = (b, a);
    up[b] = a;
    size[a] += size[b];
  }
  var best = -1;
  for (var i = 0; i < n; i++) {
    final r = root(i);
    if (best < 0 || size[r] > size[best]) best = r;
  }
  if (best >= 0 && size[best] == n) return (nodes: nodes, links: links);
  return (
    nodes: [
      for (var i = 0; i < n; i++)
        if (root(i) == best) nodes[i],
    ],
    links: [
      for (final l in links)
        if (root(idx[l['from']]!) == best) l,
    ],
  );
}
