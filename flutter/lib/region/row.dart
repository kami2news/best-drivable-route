// 区間・節を小さく持つ入れ物。都市圏の道路網は区間が 30 万を超え、ふつうの Map ではスマホのメモリーに入りきらない（DEC-064）。
//  - Row: 同じ項目の並びを共有し、値だけを持つ Map。使い方はふつうの Map と同じ
//  - Shape: 線の形。0.1 m 単位の整数で持ち、読むと [x, y] の並びに見える
import 'dart:collection';
import 'dart:typed_data';

import '../engine/core.dart';
import '../engine/scoring.dart';

/// 項目の並び。同じ並びは 1 つだけ作って使い回す
class _Layout {
  _Layout(this.keys);
  final List<String> keys;
  late final Map<String, int> at = HashMap.fromIterables(keys, Iterable<int>.generate(keys.length));
  final Map<String, _Layout> _next = {};
  _Layout plus(String k) => _next[k] ??= _Layout([...keys, k]);
  static final _root = _Layout(const []);
  static _Layout of(Iterable<String> keys) => keys.fold(_root, (l, k) => l.plus(k));
}

class Row extends MapBase<String, dynamic> with WidthMemo {
  Row._(this._layout, this._v);
  factory Row.of(J m) => m is Row ? m : Row._(_Layout.of(m.keys), m.values.toList(growable: false));
  _Layout _layout;
  List<dynamic> _v;

  @override
  dynamic operator [](Object? key) {
    final i = _layout.at[key];
    return i == null ? null : _v[i];
  }

  @override
  void operator []=(String key, dynamic value) {
    final i = _layout.at[key];
    if (i != null) {
      _v[i] = value;
      return;
    }
    _v = List<dynamic>.filled(_v.length + 1, value)..setRange(0, _v.length, _v);
    _layout = _layout.plus(key);
  }

  @override
  bool containsKey(Object? key) => _layout.at.containsKey(key);
  @override
  Iterable<String> get keys => _layout.keys;
  @override
  int get length => _v.length;
  @override
  dynamic remove(Object? key) {
    final i = _layout.at[key];
    if (i == null) return null;
    final had = _v[i];
    _v = [..._v.take(i), ..._v.skip(i + 1)];
    _layout = _Layout.of(_layout.keys.where((k) => k != key));
    return had;
  }

  @override
  void clear() {
    _layout = _Layout._root;
    _v = const [];
  }
}

class Shape extends ListBase<List<double>> {
  Shape(this._q);

  /// 0.1 m 単位の整数。x, y, x, y, …
  final Int32List _q;

  /// 0.1 m 単位に収まっているものだけを小さくする。収まらなければ元のまま返す
  static List of(List s) {
    if (s is Shape) return s;
    if (s.isEmpty) return const <List<double>>[];
    final q = Int32List(s.length * 2);
    for (var i = 0; i < s.length; i++) {
      for (var j = 0; j < 2; j++) {
        final v = (s[i] as List)[j] as num, n = (v * 10).round();
        if (n / 10 != v) return s;
        q[2 * i + j] = n;
      }
    }
    return Shape(q);
  }

  @override
  int get length => _q.length >> 1;
  @override
  set length(int _) => throw UnsupportedError('形は書き換えない');
  @override
  List<double> operator [](int i) => [_q[2 * i] / 10, _q[2 * i + 1] / 10];
  @override
  void operator []=(int i, List<double> v) => throw UnsupportedError('形は書き換えない');
}

/// 区間を小さくする
J packLink(J l) {
  if (l is Row && (l['shape'] is Shape || l['shape'] == null || (l['shape'] as List).isEmpty)) return l;
  if (l['shape'] != null) l['shape'] = Shape.of(l['shape'] as List);
  return Row.of(l);
}

/// まだ小さくしていないものを、その場で置き換える
void packAll(Map<String, J> m, J Function(J) pack) {
  for (final k in m.keys) {
    final v = m[k]!, p = pack(v);
    if (!identical(p, v)) m[k] = p; // 鍵は変わらないので、回している途中でも安全
  }
}
