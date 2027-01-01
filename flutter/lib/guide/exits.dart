// 高速道路の分岐・出口に、IC・JCT の名前と「○○方面」を付ける（app/exits.js、DEC-055）。データは data/regions/japan-exits.json.gz。
// データが読めないときや合うものがないときは、「出口」「分岐」のまま
import 'dart:math' as math;

import 'package:unorm_dart/unorm_dart.dart' show nfkc;

import '../engine/core.dart';
import '../region/util.dart';
import 'drive.dart';

/// 分岐の先の道。rivals は同じ所から出るほかの道の線、split はここまでに通った分かれ目の数
class ForkLine {
  const ForkLine({required this.pts, this.name, this.m = 0, this.split = 0, this.rivals = const []});
  final List<LonLat> pts;
  final String? name;
  final double m;
  final int split;
  final List<List<LonLat>> rivals;
}

const _cell = 20; // 1e-5 度の 20 倍（約 20 m）の升目

class Exits {
  Exits(J json) : _lon = d((json['base'] as List)[0]), _lat = d((json['base'] as List)[1]), _scale = d(json['scale']) {
    final names = (json['names'] as List).cast<String>();
    for (final j in (json['junctions'] as List).cast<List>()) {
      (_names[_key(j[0] as num, j[1] as num)] ??= []).add((d(j[0]), d(j[1]), names[j[2] as int]));
    }
    for (final r in (json['dest'] as List).cast<List>()) {
      final road = r.length > 5 ? r[5] as int? : null;
      (_dest[_key(r[0] as num, r[1] as num)] ??= []).add((d(r[0]), d(r[1]), d(r[2]), d(r[3]), names[r[4] as int], road == null ? null : names[road]));
    }
  }
  final double _lon, _lat, _scale;
  final _names = <(int, int), List<(double, double, String)>>{};
  final _dest = <(int, int), List<(double, double, double, double, String, String?)>>{};
  static (int, int) _key(num x, num y) => ((x / _cell).floor(), (y / _cell).floor());

  List<T> _near<T>(Map<(int, int), List<T>> grid, (double, double) Function(T) at, LonLat p) {
    final x = (p.lon - _lon) * _scale, y = (p.lat - _lat) * _scale, kx = 1.1132 * math.cos(p.lat * deg);
    final (cx, cy) = _key(x, y);
    final out = <(double, int, T)>[];
    for (var i = -1; i <= 1; i++) {
      for (var j = -1; j <= 1; j++) {
        for (final r in grid[(cx + i, cy + j)] ?? <T>[]) {
          final (rx, ry) = at(r);
          final dist = hyp((rx - x) * kx, (ry - y) * 1.1132);
          if (dist <= 4) out.add((dist, out.length, r));
        }
      }
    }
    out.sort((a, b) => a.$1 != b.$1 ? a.$1.compareTo(b.$1) : a.$2 - b.$2);
    return [for (final o in out) o.$3];
  }

  String? nameAt(LonLat p) => _near(_names, (r) => (r.$1, r.$2), p).firstOrNull?.$3;

  /// 道の行き先。次の点がこの道の線の上にあるものを選ぶ。分かれ始めは道どうしが 1 m ほどしか離れていないので、道の名前でも確かめ、決まらなければ付けない
  String? destOf(ForkLine l) {
    final hits = <({double off, String text, bool sure, int i})>[], own = l.name == null ? null : nfkc(l.name!);
    for (final (x, y, dx, dy, text, road) in _near(_dest, (r) => (r.$1, r.$2), l.pts.first)) {
      final p = LonLat(_lon + (x + dx) / _scale, _lat + (y + dy) / _scale), off = _offLine(l.pts, p);
      if (off > 1.6 || (road != null && own != null && own != '' && road != own)) continue;
      final sure = road != null && road == own;
      if (sure || l.rivals.every((r) => _offLine(r, p) > off + 0.3)) hits.add((off: off, text: text, sure: sure, i: hits.length));
    }
    hits.sort((a, b) => a.sure != b.sure ? (a.sure ? -1 : 1) : (a.off != b.off ? a.off.compareTo(b.off) : a.i - b.i));
    if (hits.isEmpty) return null;
    final h = hits.first, k = hits.length > 1 ? hits[1] : null;
    return k != null && k.text != h.text && k.sure == h.sure && k.off - h.off < 0.3 ? null : h.text;
  }

  /// 案内に名前と行き先を付ける。付けた数を返す
  int apply(List<DriveStep> steps) {
    var n = 0;
    for (final st in steps) {
      if (st.lines.isEmpty) continue;
      final name = st.highway ? nameAt(st.lines.first.pts.first) : null;
      if (name != null) st.where = st.where == '出口' && !RegExp(r'(出口|JCT|SA|PA|TB)$').hasMatch(name) ? '$name出口' : name;
      st.dest = _pick(st.lines);
      if (name != null || st.dest != null) n++;
    }
    return n;
  }

  /// 分岐の行き先を選ぶ。分かれ目の直前の短い連絡路には、先で分かれるもう一方の道の行き先が付いていることがある（高針JCT の「伊勢湾岸道」は 12 m の区間）。
  /// 入った所に書かれた行き先を使い、それが 50 m より短い区間か、少し先の区間のものなら、次の分かれ目で進む道の行き先と食い違うときは、そちらにする
  String? _pick(List<ForkLine> lines) {
    final found = [
      for (final l in lines)
        if (destOf(l) case final String t) (l: l, text: t),
    ];
    final a = found.where((f) => f.l.split == 0).firstOrNull, b = found.where((f) => f.l.split != 0).firstOrNull;
    if (a == null) return null;
    final weak = !identical(a.l, lines.first) || a.l.m < 50, shares = b != null && a.text.split('・').any(b.text.split('・').contains);
    return weak && b != null && !shares ? b.text : a.text;
  }
}

/// 点 p から線 pts までの距離（m）
double _offLine(List<LonLat> pts, LonLat p) {
  final mx = mLonAt(p.lat);
  var off = double.infinity;
  for (var i = 1; i < pts.length; i++) {
    final ax = (pts[i - 1].lon - p.lon) * mx, ay = (pts[i - 1].lat - p.lat) * mLat, vx = (pts[i].lon - p.lon) * mx - ax, vy = (pts[i].lat - p.lat) * mLat - ay;
    final l2 = vx * vx + vy * vy, t = (-(ax * vx + ay * vy) / (l2 == 0 ? 1 : l2)).clamp(0.0, 1.0);
    off = math.min(off, hyp(ax + vx * t, ay + vy * t));
  }
  return off;
}
