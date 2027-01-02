// 計画のリンクと、ほかの地図のリンクの読み取り（tests/plan.test.js を移したもの、DEC-093）
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:navi/guide/plan.dart';
import 'package:navi/guide/share.dart';
import 'package:navi/region/search.dart';

// app/plan.js の encodePlan の結果
const js = 'eyJ2IjpbWzEzOS4zOTA4LDM1LjQ1MjYsIuWWq-iMtuOAiOajruOAiSIsNDVdLFsxMzkuNCwzNS40MzEyMywi5rW36ICB5ZCNU0EiLDBdXSwidCI6WzEzOS4xMDU1LDM1LjIzMywi566x5qC55rmv5pysIl0sImYiOlsxMzksMzUuNjgxMjQsIuadseS6rOmnhSJdLCJ3IjpbImFycml2ZSIsMTc5OTIyNjAwMDAwMF19';

void main() {
  test('計画のリンク: ページ版と同じ文字になり、読むと元に戻る', () {
    final p = (
      from: const GeoPlace('東京駅', '', 139, 35.681236),
      vias: const [GeoPlace('喫茶〈森〉', '', 139.3908, 35.4526, null, 45), GeoPlace('海老名SA', '', 139.4, 35.431234, null, 0)],
      to: const GeoPlace('箱根湯本', '', 139.1055, 35.233),
      when: PlanWhen('arrive', DateTime.fromMillisecondsSinceEpoch(1799226000000)),
    );
    expect(encodePlan(p), js);
    expect(planTextIn('見て ${planLink(p)} です'), js);
    final r = decodePlan(js)!;
    expect((r.from!.name, r.from!.lon, r.to.name, r.when.kind, r.when.at), ('東京駅', 139.0, '箱根湯本', 'arrive', p.when.at));
    expect([for (final v in r.vias) (v.name, v.stayMin)], [('喫茶〈森〉', 45), ('海老名SA', 0)]);
  });

  test('計画のリンク: 現在地は入れない。壊れたものは読まない', () {
    final r = decodePlan(encodePlan((from: const GeoPlace('現在地', '', 139.5, 35.5), vias: const [], to: const GeoPlace('あ', '', 139.6, 35.6), when: const PlanWhen.now())))!;
    expect((r.from, r.when.kind), (null, 'now'));
    expect(decodePlan('xxxx'), isNull);
    String e(Object o) => base64Url.encode(utf8.encode(jsonEncode(o)));
    expect(decodePlan(e({'v': [['a', 1, 'x']], 't': [139, 35, 'x']})), isNull);
    expect(decodePlan(e({'t': [139, 35, 'x'], 'v': [[139, 35, 'y', 7]], 'w': ['いつか', 1]}))!.vias.single.stayMin, defaultStay);
  });

  test('ほかの地図のリンク・座標を読む。場所の座標を、地図の中心より優先する', () {
    final g = parsePlace('https://www.google.com/maps/place/%E6%B5%B7%E8%80%81%E5%90%8D%E9%A7%85/@35.45,139.39,17z/data=!8m2!3d35.4526!4d139.3908')!.place!;
    expect((g.lat, g.lon, g.name), (35.4526, 139.3908, '海老名駅'));
    expect(parsePlace('35.4526, 139.3908')!.place!.lat, 35.4526);
    expect(parsePlace('https://maps.apple.com/?ll=35.1,139.2&q=Cafe')!.place!.name, 'Cafe');
    expect(parsePlace('https://www.openstreetmap.org/?mlat=35.1&mlon=139.2#map=16/35/139')!.place!.lon, 139.2);
    expect(parsePlace('海老名駅 https://maps.app.goo.gl/abc'), (place: null, query: '海老名駅'));
    expect(parsePlace('https://maps.app.goo.gl/abc'), (place: null, query: ''));
    for (final x in ['https://example.com/@35.4,139.3', '海老名駅', '10.5, 20.5', '', 'https://']) {
      expect(parsePlace(x), isNull, reason: x);
    }
  });
}
