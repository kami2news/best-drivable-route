// 線の形からカーブの半径を推定する（prep/curve.js と同じ）
import 'dart:math' as math;

import 'util.dart';

int? curveRadiusOf(List<Pt> xy, {double spanM = 15, double endM = 8, int capM = 5000, double minLenM = 20}) {
  final seg = <double>[];
  var total = 0.0;
  for (var i = 1; i < xy.length; i++) {
    final x = hyp(xy[i].$1 - xy[i - 1].$1, xy[i].$2 - xy[i - 1].$2);
    seg.add(x);
    total += x;
  }
  if (total < minLenM) return null;
  Pt at(double s) {
    var acc = 0.0;
    for (var i = 0; i < seg.length; i++) {
      if (acc + seg[i] >= s || i == seg.length - 1) {
        final t = seg[i] > 0 ? math.min(1.0, (s - acc) / seg[i]) : 0.0;
        return (xy[i].$1 + (xy[i + 1].$1 - xy[i].$1) * t, xy[i].$2 + (xy[i + 1].$2 - xy[i].$2) * t);
      }
      acc += seg[i];
    }
    return xy.last;
  }

  final end = math.min(endM, total / 4), span = math.min(spanM, (total - 2 * end) / 2);
  if (span < 5) return capM;
  var best = capM.toDouble();
  for (var s = end + span; s <= total - end - span + 1e-6; s += 5) {
    final a = at(s - span), b = at(s), c = at(s + span);
    final ab = hyp(b.$1 - a.$1, b.$2 - a.$2), bc = hyp(c.$1 - b.$1, c.$2 - b.$2), ca = hyp(a.$1 - c.$1, a.$2 - c.$2);
    final cross = ((b.$1 - a.$1) * (c.$2 - a.$2) - (b.$2 - a.$2) * (c.$1 - a.$1)).abs();
    if (cross < 1e-6) continue;
    best = math.min(best, ab * bc * ca / (2 * cross));
  }
  return math.max(3, jsRound(best));
}
