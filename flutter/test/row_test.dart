// 区間・節を小さく持つ入れ物（DEC-064）が、ふつうの Map・並びと同じに働くか
import 'package:flutter_test/flutter_test.dart';
import 'package:navi/engine/core.dart';
import 'package:navi/region/row.dart';

void main() {
  test('Row: 読む・書く・足す・消す・写すが Map と同じ', () {
    final J m = {'id': 'a', 'x': 1.5, 'name': null}, r = Row.of(m);
    for (final t in [m, r]) {
      t['x'] = 2.5;
      t['signal'] = true;
      t.remove('name');
      t.remove('nai');
      t['name'] = '道';
    }
    expect(r, m);
    expect(r.keys.toList(), m.keys.toList());
    expect({...r, 'y': 1}, {...m, 'y': 1});
    expect((r.containsKey('signal'), r.containsKey('nai'), r['nai'], r.length), (true, false, null, 4));
    expect(jOf(r), same(r));
    // 並びを共有していても、片方に足したものはもう片方に出ない
    final a = Row.of({'id': 'a'}), b = Row.of({'id': 'b'});
    a['jog'] = true;
    expect((a['jog'], b['jog'], b.containsKey('jog'), b['id']), (true, null, false, 'b'));
  });
  test('Shape: 0.1 m 単位の形は同じ値に戻る。収まらない形は元のまま', () {
    final s = [
      [0.1, -1234.5],
      [98765.4, 0.0],
    ];
    expect(Shape.of(s), isA<Shape>());
    expect(Shape.of(s), s);
    final fine = [
      [0.123, 1.0],
    ];
    expect(Shape.of(fine), same(fine));
  });
}
