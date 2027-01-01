// 都市圏の道路データ（data/regions/）を読む処理で共通に使う小さな道具。JavaScript 版と同じ値になるよう、丸め方をそろえる
import 'dart:math' as math;

import '../engine/core.dart';

const mLat = 111320.0;
const deg = math.pi / 180;
double mLonAt(double lat) => mLat * math.cos(lat * deg);

/// JavaScript の Math.round と同じ丸め
int jsRound(num x) => (x + 0.5).floor();
double r1(num v) => jsRound(v * 10) / 10;
double r2(num v) => jsRound(v * 100) / 100;
double hyp(double a, double b) => math.sqrt(a * a + b * b);

/// JavaScript の真偽（0・空文字・null は偽）
bool truthy(dynamic v) => !(v == null || v == false || v == 0 || v == '' || (v is double && v.isNaN));

typedef Pt = (double, double);
List<Pt> shapeOf(J l) => [for (final s in (l['shape'] as List?) ?? const []) (d((s as List)[0]), d(s[1]))];
Pt xyOf(J node) => (d(node['x']), d(node['y']));

/// 経緯度の地点
class LonLat {
  const LonLat(this.lon, this.lat);
  final double lon, lat;
}

/// [西, 南, 東, 北]
typedef Bbox = List<double>;

/// 区画（タイル）の位置
int tileX(int z, double lon) => ((lon + 180) / 360 * math.pow(2, z)).floor();
int tileY(int z, double lat) {
  final r = lat * deg;
  return ((1 - math.log(math.tan(r) + 1 / math.cos(r)) / math.pi) / 2 * math.pow(2, z)).floor();
}

double tileLon(int z, num x) => x / math.pow(2, z) * 360 - 180;
double tileLat(int z, num y) {
  final v = math.pi * (1 - 2 * y / math.pow(2, z));
  return math.atan((math.exp(v) - math.exp(-v)) / 2) / deg;
}

(int, int) parseKey(String k) {
  final i = k.indexOf('-');
  return (int.parse(k.substring(0, i)), int.parse(k.substring(i + 1)));
}
