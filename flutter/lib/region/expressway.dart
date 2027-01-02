// 高速道路の差し替え（prep/expressway.js、DEC-032）と、短い横道の印（DEC-059）。
// 区画の高速道路（2015 年版）を外し、OpenStreetMap から作った線に置き換える
import '../engine/core.dart';
import 'curve.dart';
import 'util.dart';

final _tollRoads = [
  (RegExp('関越トンネル'), 'kanetsuTunnel'),
  (RegExp('日光宇都宮'), 'nikko'),
  (RegExp('皆野寄居'), 'minanoYorii'),
  (RegExp('新見沼大橋'), 'shinMinuma'),
  (RegExp('三郷流山橋'), 'misatoNagareyama'),
  (RegExp('若草大橋'), 'wakakusa'),
  (RegExp('水海道有料'), 'mitsukaido'),
  (RegExp('雁坂トンネル'), 'karisaka'),
  (RegExp('常陸那珂有料'), 'hitachinaka'),
  (RegExp('日立有料'), 'hitachi'),
];
String? tollSysByName(String? name) => _tollRoads.where((e) => e.$1.hasMatch(name ?? '')).firstOrNull?.$2;

/// 車線数から高速道路の幅の範囲を推定する
J laneWidthRange(dynamic lanes, bool ramp) {
  final n = isNum(lanes) && (lanes as num) > 0 ? lanes : (ramp ? 1 : 2);
  return {'minM': r1(n * 3.25 + 1.25), 'maxM': r1(n * 3.5 + 3), 'label': '車線数（$n 車線）からの推定', 'source': 'OpenStreetMap の車線数から推定'};
}

class Expressway {
  Expressway(this.nodes, this.links, this.idAt);
  final Map<String, J> nodes;
  final List<J> links;
  final String Function(List) idAt;
}

/// 圧縮形を区間の形に戻す。bbox にかかる区間だけ。tag は区間の番号に入れる都市圏の印、use は使う区間を番号で選ぶ関数（DEC-039）
Expressway decodeExpressway(J json, {Bbox? bbox, String tag = '', bool Function(int i)? use}) {
  final meta = json['meta'] as J, base = meta['base'] as List, org = meta['origin'] as List, strings = json['strings'] as List, jn = json['nodes'] as List;
  final l0 = d(base[0]), a0 = d(base[1]), k = d(meta['scale']), ox = d(org[0]), oy = d(org[1]), mLon = mLonAt(oy);
  final x0 = jsRound(l0 * k), y0 = jsRound(a0 * k);
  String? str(dynamic i) => (i as int) < 0 ? null : strings[i] as String?;
  bool gsi(List n) => n.length > 3 && n[3] == 1;
  String idAt(List n) {
    final id = n[0] as String;
    return !gsi(n) && (id.startsWith('h') || id.startsWith('s')) ? '${id[0]}${((n[1] as int) + x0).toRadixString(36)}.${((n[2] as int) + y0).toRadixString(36)}' : id;
  }

  J nodeAt(List n) {
    final id = idAt(n), lon = l0 + (n[1] as int) / k, lat = a0 + (n[2] as int) / k;
    return {
      'id': id,
      'name': null,
      'x': r1((lon - ox) * mLon),
      'y': r1((lat - oy) * mLat),
      'signal': null,
      'visibility': null,
      'lon': lon,
      'lat': lat,
      if (id.startsWith('h') && !gsi(n)) 'hw': true,
    };
  }

  final nodes = <String, J>{}, links = <J>[], jl = json['links'] as List;
  for (var i = 0; i < jl.length; i++) {
    if (use != null && !use(i)) continue;
    final q = jl[i] as List, a = jn[q[0] as int] as List, b = jn[q[1] as int] as List;
    final ax = a[1] as int, ay = a[2] as int, bx = b[1] as int, by = b[2] as int;
    if (bbox != null) {
      final w = l0 + (ax < bx ? ax : bx) / k, e = l0 + (ax > bx ? ax : bx) / k, s = a0 + (ay < by ? ay : by) / k, n = a0 + (ay > by ? ay : by) / k;
      if (e < bbox[0] || w > bbox[2] || n < bbox[1] || s > bbox[3]) continue;
    }
    final kind = q[2] as int, name = str(q[3]), ref = str(q[4]), speed = q[5], given = truthy(q[6]), lanes = q[7], tollSys = str(q[8]), structure = q[9], dd = q[10] as List;
    final ia = idAt(a), ib = idAt(b);
    final na = nodes.putIfAbsent(ia, () => nodeAt(a)), nb = nodes.putIfAbsent(ib, () => nodeAt(b));
    var x = ax, y = ay;
    final shape = <List<double>>[];
    for (var j = 0; j < dd.length; j += 2) {
      x += dd[j] as int;
      y += dd[j + 1] as int;
      shape.add([r1((l0 + x / k - ox) * mLon), r1((a0 + y / k - oy) * mLat)]);
    }
    final pts = [xyOf(na), for (final s in shape) (s[0], s[1]), xyOf(nb)];
    var len = 0.0;
    for (var j = 1; j < pts.length; j++) {
      len += hyp(pts[j].$1 - pts[j - 1].$1, pts[j].$2 - pts[j - 1].$2);
    }
    final ramp = kind == 1, hasToll = truthy(tollSys);
    // 2015 年より後にできた一般道（DEC-034）。2〜4 は一方通行、5〜7 は両方向の国道・県道・市道
    final surface = kind >= 2 ? const [('national', '国道'), ('prefectural', '県道'), ('municipal', '市道')][(kind - 2) % 3] : null;
    links.add({
      'id': 'hw$tag$i',
      'from': ia,
      'to': ib,
      'name': name ?? (surface != null ? ref ?? surface.$2 : (ramp ? '高速道路の連絡路' : '高速道路')),
      if (truthy(ref)) 'ref': ref,
      if (surface != null) ...{'roadClass': surface.$1, 'newRoad': true} else if (hasToll) ...{'roadClass': 'expressway', 'expressway': true} else 'roadClass': 'motorway',
      'residential': false,
      'ramp': ramp,
      'oneway': kind < 5,
      'lengthM': r1(len) < 1 ? 1.0 : r1(len),
      'speedKmh': speed,
      if (given) 'speedLimitKmh': speed,
      if (truthy(lanes)) 'laneCount': lanes,
      'widths': const <J>[],
      'widthRange': {...laneWidthRange(lanes, ramp), 'date': meta['date']},
      'confidence': 'medium',
      'curveRadiusM': curveRadiusOf(pts),
      'gradePct': null,
      'visibility': null,
      'tollRoad': hasToll,
      if (hasToll) 'tollSys': tollSys,
      if (truthy(structure)) 'structure': structure == 1 ? 'bridge' : 'tunnel',
      'shape': shape,
      'sources': {'name': 'OSM', 'oneway': 'OSM', if (given) 'speedLimit': 'OSM', if (truthy(lanes)) 'lanes': 'OSM', 'curve': 'shape'},
    });
  }
  return Expressway(nodes, links, idAt);
}

/// 区間を、始点からの割合 t の位置（小さい順）で分ける
List<J> splitLink(J link, J a, J b, List<(double, J)> cuts) {
  final pts = [xyOf(a), ...shapeOf(link), xyOf(b)], seg = <double>[];
  var total = 0.0;
  for (var i = 1; i < pts.length; i++) {
    final x = hyp(pts[i].$1 - pts[i - 1].$1, pts[i].$2 - pts[i - 1].$2);
    seg.add(x);
    total += x;
  }
  final out = <J>[];
  var from = link['from'] as String, cur = <List<double>>[], acc = 0.0, i = 0, prevT = 0.0;
  void push(String to, double t) {
    final len = r1(d(link['lengthM']) * (t - prevT));
    out.add({...link, 'id': '${link['id']}~${out.length + 1}', 'from': from, 'to': to, 'shape': cur, 'lengthM': len < 1 ? 1.0 : len});
    from = to;
    cur = [];
    prevT = t;
  }

  for (final (t, node) in cuts) {
    final s = t * total;
    while (i < seg.length && acc + seg[i] < s) {
      acc += seg[i];
      i++;
      cur.add([pts[i].$1, pts[i].$2]);
    }
    push(node['id'] as String, t);
  }
  while (i < seg.length - 1) {
    i++;
    cur.add([pts[i].$1, pts[i].$2]);
  }
  push(link['to'] as String, 1);
  return out;
}

/// 読み込んだ道路網の高速道路を差し替える（その場で書き換える）。今はない道を外す処理（removeGone）より後に行う
({int dropped, int added, int split}) applyExpressway(Map<String, J> nodes, Map<String, J> links, J json, {Bbox? bbox, String tag = ''}) {
  final drop = {...?(json['drop'] as List?)}, keep = {...?(json['keep'] as List?)};
  var dropped = 0, split = 0;
  for (final id in links.keys.toList()) {
    final l = links[id]!;
    if (keep.contains(id)) {
      links[id] = {...l, 'roadClass': 'national', 'tollRoad': false, 'speedKmh': d(l['speedKmh']) < 60 ? l['speedKmh'] : 60};
    } else if ((l['roadClass'] == 'expressway' && l['expressway'] != true) || drop.contains(id)) {
      links.remove(id);
      dropped++;
    }
  }
  for (final id in (json['free'] as List?) ?? const []) {
    final l = links[id];
    if (l != null && l['tollRoad'] == true) links[id as String] = {...l, 'tollRoad': false};
  }
  (json['fix'] as J? ?? const {}).forEach((id, f) {
    final l = links[id];
    if (l == null) return;
    final q = f as List, ref = q.length > 1 ? q[1] : null, twoWay = q.length > 2 && truthy(q[2]);
    final next = {...l, 'name': q[0]}..remove('ref');
    if (truthy(ref)) next['ref'] = ref;
    if (twoWay) next['oneway'] = false;
    links[id] = next;
  });
  // 残った有料の道は料金の体系がないので「地方の有料道路」とみなす
  for (final l in links.values) {
    if (l['tollRoad'] == true && !truthy(l['tollSys']) && !truthy(l['toll'])) l['tollSys'] = tollSysByName(l['name'] as String?) ?? 'local';
  }
  final dec = decodeExpressway(json, bbox: bbox, tag: tag);
  dec.nodes.forEach((id, n) => nodes.putIfAbsent(id, () => n));
  for (final l in dec.links) {
    links[l['id'] as String] = l;
  }
  // 出入口が一般道の区間の途中につながるところ: その区間を分ける
  final jn = json['nodes'] as List;
  (json['splits'] as J? ?? const {}).forEach((id, cuts) {
    final l = links[id];
    if (l == null) return;
    final at = <(double, J)>[];
    for (final c in cuts as List) {
      final n = nodes[dec.idAt(jn[(c as List)[1] as int] as List)];
      if (n != null) at.add((d(c[0]), n));
    }
    if (at.isEmpty) return;
    links.remove(id);
    for (final p in splitLink(l, nodes[l['from']]!, nodes[l['to']]!, at)) {
      links[p['id'] as String] = p;
    }
    split++;
  });
  // 道路中心線のずれでできた短い横道（DEC-059）。同じ番号の道で通り抜けるとき、曲がると数えない
  for (final id in (json['jogs'] as List?) ?? const []) {
    final l = links[id];
    if (l != null) links[id as String] = {...l, 'jog': true};
  }
  // 車幅・高さ・長さの制限（DEC-086）。[車幅 m, 高さ m, 長さ m]
  ((json['limits'] as Map?) ?? const {}).forEach((id, v) {
    final l = links[id], m = v as List;
    if (l == null) return;
    links[id as String] = {
      ...l,
      'restrictions': <String, dynamic>{
        ...?(l['restrictions'] as Map?)?.cast<String, dynamic>(),
        for (final (i, k) in const ['maxWidthM', 'maxHeightM', 'maxLengthM'].indexed)
          if (m[i] != null) k: m[i],
      },
    };
  });
  return (dropped: dropped, added: dec.links.length, split: split);
}
