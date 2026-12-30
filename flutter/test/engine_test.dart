// 経路エンジンの検証（tests/engine.test.js・tests/calibration.test.js を Dart に移したもの）。
// JavaScript 版と同じ結果になることを確かめる。係数は assets/data/params.json（engine/params.js から書き出したもの）。
import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:navi/engine/core.dart';
import 'package:navi/engine/router.dart';
import 'package:navi/engine/scoring.dart';

final params = loadParams(File('assets/data/params.json').readAsStringSync());
J area(String name) => jsonDecode(File('assets/data/$name.json').readAsStringSync()) as J;
const v = defaultVehicle;
const o = RouteOptions();

List<J> w(double x) => [{'valueM': x, 'source': 'テスト', 'date': '2026-11-01'}];
J link(String id, String from, String to, [J extra = const {}]) =>
    {'id': id, 'from': from, 'to': to, 'name': id, 'roadClass': 'municipal', 'lengthM': 1000, 'speedKmh': 30, 'widths': w(6.0), 'curveRadiusM': 1000, 'gradePct': 0, ...extra};

RoadGraph fork({J up = const {}, J down = const {}, List<J>? upLinks, List<J>? downLinks}) {
  J half(J x) => {...x, 'lengthM': ((x['lengthM'] as num?) ?? 2000) / 2};
  final u = upLinks ?? [half(up), half(up)], dd = downLinks ?? [half(down), half(down)];
  return RoadGraph(nodes: [
    {'id': 'A', 'x': 0, 'y': 0}, {'id': 'u', 'x': 500, 'y': 100}, {'id': 'd', 'x': 500, 'y': -100}, {'id': 'B', 'x': 1000, 'y': 0},
  ], links: [link('A-u', 'A', 'u', u[0]), link('u-B', 'u', 'B', u[1]), link('A-d', 'A', 'd', dd[0]), link('d-B', 'd', 'B', dd[1])]);
}

Candidate route(Plan p, String id) => p.candidates.firstWhere((c) => c.id == id);
String via(Candidate c) => c.r.nodeIds[1];
double metersFor(double minutes, [double kmh = 30]) => minutes * 60 * kmh / 3.6;
Plan plan(RoadGraph g, List<String> s, [RouteOptions opt = o, Vehicle veh = v]) => planRoutes(g, s, veh, opt, params);

void main() {
  group('車両', () {
    test('範囲外・数値でない入力はメートル単位の案内付きで拒否', () {
      final r = validateVehicle({'lengthM': '4.31', 'widthM': '16.95', 'heightM': 'abc', 'minTurnRadiusM': '5.2'});
      expect(r.ok, isFalse);
      expect(r.errors['widthM'], contains('範囲外'));
      expect(r.errors['heightM'], contains('数値ではありません'));
    });
    test('文字列の数値は受け付ける', () {
      final r = validateVehicle({'lengthM': '4.31', 'widthM': ' 1.75 ', 'heightM': '1.755', 'minTurnRadiusM': '5.2'});
      expect(r.ok, isTrue);
      expect(r.value!.widthM, 1.75);
    });
  });

  test('狭路レベル: フリード級で幅員ごとに 0〜5 に分かれる', () {
    for (final c in [(1.9, false, 5), (2.2, false, 4), (3.6, false, 3), (4.5, false, 2), (5.5, false, 1), (6.5, false, 0), (3.0, true, 2)]) {
      expect(narrowLevelOf(c.$1, c.$2, v.widthM, params), c.$3, reason: '幅員 ${c.$1}');
    }
  });

  test('道幅不十分: 物理的に除外し、遠回りする', () {
    final g = fork(up: {'widths': w(1.75), 'lengthM': 400}, down: {'widths': w(6.0), 'lengthM': 900});
    final c = checkPassable(g.links['A-u']!, v, o, params);
    expect(c.passable, isFalse);
    expect(c.reasons.first.kind, 'physical');
    for (final cand in plan(g, ['A', 'B']).candidates) {
      expect(via(cand), 'd');
    }
  });

  RoadGraph middleNarrow(double width) => RoadGraph(nodes: [
        {'id': 'A', 'x': 0, 'y': 0}, {'id': 'p', 'x': 300, 'y': 50}, {'id': 'q', 'x': 700, 'y': 50}, {'id': 'B', 'x': 1000, 'y': 0}, {'id': 'd', 'x': 500, 'y': -100},
      ], links: [
        link('A-p', 'A', 'p', {'lengthM': 100}), link('p-q', 'p', 'q', {'widths': w(width), 'lengthM': 100}), link('q-B', 'q', 'B', {'lengthM': 100}),
        link('A-d', 'A', 'd', {'lengthM': 1500}), link('d-B', 'd', 'B', {'lengthM': 1500}),
      ]);

  test('狭路レベル 5 は一般ルーティングでは使わない。出発地・目的地に接する区間は通す', () {
    final g = middleNarrow(1.9);
    for (final c in plan(g, ['A', 'B']).candidates) {
      expect(via(c), 'd');
    }
    final r = plan(g, ['A', 'q']);
    expect(r.ok, isTrue);
    expect(r.notes.any((t) => t.contains('出発地・目的地に接する')), isTrue);
  });

  test('「強く避ける」は狭路レベル 4 も使わない', () {
    final g = middleNarrow(2.2);
    expect(via(route(plan(g, ['A', 'B']), 'fast')), 'p');
    for (final c in plan(g, ['A', 'B'], const RouteOptions(narrowPolicy: 'strong')).candidates) {
      expect(via(c), 'd');
    }
  });

  test('道幅不明は除外しないが安全側で評価し、注意書きに出す', () {
    final l = link('x', 'a', 'b', {'roadClass': 'residential', 'widths': []});
    final r = resolveWidth(l, v, params);
    expect(r.status, 'unknown');
    expect(r.level, 3);
    expect(checkPassable(l, v, o, params).passable, isTrue);
    expect(roadLoad(l, v, o, params).confidence, 'low');
    final g = fork(up: {'widths': [], 'roadClass': 'residential', 'lengthM': 500}, down: {'widths': w(9), 'lengthM': 3000});
    final fast = route(plan(g, ['A', 'B']), 'fast');
    expect(fast.caveats.any((t) => t.contains('安全側')), isTrue);
    expect(fast.r.confidence, '低');
  });

  test('規制: 車幅制限・高さ制限・進入禁止は法的な理由として除外', () {
    for (final c in [({'maxWidthM': 1.6}, '車幅制限'), ({'maxHeightM': 1.7}, '高さ制限'), ({'noEntry': true}, '進入禁止')]) {
      final r = checkPassable(link('x', 'a', 'b', {'restrictions': c.$1}), v, o, params);
      expect(r.passable, isFalse);
      expect(r.reasons.first.kind, 'legal');
      expect(r.reasons.first.text, contains(c.$2));
    }
    expect(checkPassable(link('x', 'a', 'b', {'restrictions': {'maxWidthM': 1.8}}), v, o, params).passable, isTrue);
  });

  test('一方通行は逆方向に使わない', () {
    for (final c in plan(fork(up: {'oneway': true, 'lengthM': 300}, down: {'lengthM': 900}), ['B', 'A']).candidates) {
      expect(via(c), 'd');
    }
  });

  test('経路なし: 規制が原因なら車両や規制を確認するよう案内', () {
    final r = plan(fork(up: {'restrictions': {'maxWidthM': 1.5}}, down: {'restrictions': {'maxWidthM': 1.5}}), ['A', 'B']);
    expect(r.ok, isFalse);
    expect(r.message, contains('車両の寸法'));
  });

test('料金: 長い距離の割引と都市高速（JavaScript 版と同じ額、DEC-039）', () {
    J hw(double km, String sys) => {'lengthM': km * 1000, 'tollSys': sys};
    double yen(List<J> l) => routeTollYen(l, o, params);
    expect(yen([hw(100, 'nexco')]), 2870);
    expect(yen([hw(200, 'nexco')]), 4900);
    expect(yen([hw(35, 'nexcoUrban'), hw(290.5, 'nexco')]), 7430);
    expect(yen([hw(1, 'hanshin')]), 310);
    expect(yen([hw(80, 'hanshin')]), 1950);
    expect(yen([hw(3, 'fukuokaExp'), hw(9, 'fukuokaExp')]), 630);
  });

    test('ETC なし: ETC 専用の出入口を使わず、現金の料金で計算', () {
    final g = RoadGraph(nodes: [
      {'id': 'A', 'x': 0, 'y': 0}, {'id': 's', 'x': 300, 'y': 50}, {'id': 'n', 'x': 300, 'y': -50}, {'id': 'B', 'x': 3000, 'y': 0},
    ], links: [
      link('A-s', 'A', 's', {'expressway': true, 'tollRoad': true, 'etcOnly': true, 'lengthM': 300}),
      link('s-B', 's', 'B', {'expressway': true, 'tollRoad': true, 'speedKmh': 100, 'lengthM': 2700, 'toll': {'cashYen': 400, 'etcYen': 330}}),
      link('A-n', 'A', 'n', {'expressway': true, 'tollRoad': true, 'lengthM': 800}),
      link('n-B', 'n', 'B', {'expressway': true, 'tollRoad': true, 'speedKmh': 100, 'lengthM': 2700, 'toll': {'cashYen': 400, 'etcYen': 330}}),
    ]);
    final withEtc = route(plan(g, ['A', 'B']), 'fast');
    expect(via(withEtc), 's');
    expect(withEtc.r.tollYen, 330);
    for (final c in plan(g, ['A', 'B'], const RouteOptions(hasEtc: false)).candidates) {
      expect(via(c), 'n');
      expect(c.r.tollYen, 400);
    }
  });

  test('狭路回避の遠回り: 速さは狭い近道、走りやすさは広い遠回り', () {
    final r = plan(fork(up: {'widths': w(3.6), 'residential': true, 'lengthM': 600}, down: {'widths': w(9.0), 'lengthM': 900, 'speedKmh': 40}), ['A', 'B']);
    expect(via(route(r, 'fast')), 'u');
    final easy = route(r, 'easy');
    expect(via(easy), 'd');
    expect(easy.reasons.any((t) => RegExp(r'長くなりますが、狭い道路を .* km 回避します').hasMatch(t)), isTrue);
    expect(easy.r.stars, greaterThan(route(r, 'fast').r.stars));
  });

  test('出典の食い違い: 快適性は狭い方、除外は断定しない', () {
    final l = link('x', 'a', 'b', {'widths': [{'valueM': 1.9, 'source': '台帳'}, {'valueM': 4.0, 'source': '写真'}]});
    final r = resolveWidth(l, v, params);
    expect(r.status, 'conflict');
    expect(r.level, 5);
    expect(r.passLevel, 3);
    expect(checkPassable(l, v, o, params).passable, isTrue);
  });

  test('交差点: 左側通行で右と左を見分ける', () {
    final g = RoadGraph(nodes: [{'id': 'a', 'x': 0, 'y': -100}, {'id': 'c', 'x': 0, 'y': 0}, {'id': 'l', 'x': -100, 'y': 0}, {'id': 'r', 'x': 100, 'y': 0}],
        links: [link('a-c', 'a', 'c'), link('c-l', 'c', 'l'), link('c-r', 'c', 'r')]);
    final inArc = g.out['a']!.first;
    expect(classifyTurn(g, inArc, g.out['c']!.firstWhere((x) => x.to == 'l')).maneuver, 'left');
    expect(classifyTurn(g, inArc, g.out['c']!.firstWhere((x) => x.to == 'r')).maneuver, 'right');
  });

  group('サンプル市', () {
    final g = RoadGraph.fromJson(area('sample-area'));
    test('3 つの評価軸の候補と★', () {
      final r = plan(g, ['S', 'T']);
      expect(r.ok, isTrue);
      expect(r.candidates.map((c) => c.id).toList(), ['recommended', 'fast', 'easy']);
      for (final c in r.candidates) {
        expect(c.reasons, isNotEmpty);
        expect(c.r.stars, inInclusiveRange(1, 5));
      }
    });
    test('経由地を通り、案内に経由地が出る', () {
      final r = plan(g, ['S', 'r2', 'T']);
      for (final c in r.candidates) {
        expect(c.r.nodeIds, contains('r2'));
      }
      final steps = buildGuidance(g, r.candidates.first.r);
      expect(steps.first.kind, 'start');
      expect(steps.last.kind, 'arrive');
      expect(steps.any((s) => s.kind == 'via'), isTrue);
    });
    test('有料道路回避の候補はおすすめが有料のときだけ（JavaScript 版と同じ文）', () {
      final r = plan(g, ['T', 'c0']);
      expect(route(r, 'recommended').r.tollYen, greaterThan(0));
      final nt = route(r, 'noToll');
      expect(nt.r.tollYen, 0);
      expect(nt.reasons.first, matches(RegExp('おすすめより料金が 330 円安く、4 分長くなります')));
      expect(plan(g, ['S', 'T']).candidates.any((c) => c.id == 'noToll'), isFalse);
      expect(plan(g, ['T', 'c0'], const RouteOptions(tollPolicy: 'never')).candidates.any((c) => c.id == 'noToll'), isFalse);
    });
    test('全高 2.2 m では高さ制限の区間を除外しても経路は見つかる', () {
      final r = plan(g, ['S', 'T'], o, const Vehicle(id: 'x', name: 'x', lengthM: 4.31, widthM: 1.8, heightM: 2.2, minTurnRadiusM: 5.2));
      expect(r.ok, isTrue);
      expect(r.blocked.any((b) => b.text.contains('高さ制限')), isTrue);
    });
    test('経由地は 5 か所まで、順番どおり', () {
      final vias = ['m1', 'r2', 'm2'];
      final r = plan(g, ['S', ...vias, 'T']);
      expect(r.ok, isTrue);
      for (final c in r.candidates) {
        final idx = vias.map((x) => c.r.nodeIds.indexOf(x)).toList();
        expect(idx.every((x) => x > 0), isTrue);
        for (var i = 1; i < idx.length; i++) {
          expect(idx[i], greaterThan(idx[i - 1]));
        }
      }
      final six = plan(g, ['S', 'm0', 'm1', 'm2', 'm3', 'r2', 'c0', 'T']);
      expect(six.ok, isFalse);
      expect(six.message, contains('5 か所まで'));
      expect(plan(g, ['S', 'S']).ok, isFalse);
    });
    test('狭い区間を 1 つにまとめる', () {
      final fast = route(plan(g, ['S', 'T']), 'fast');
      expect(fast.r.narrowSpots, isNotEmpty);
      expect(fast.r.narrowSpots.fold(0.0, (a, s) => a + s.lengthM).round(), fast.r.narrowM.round());
    });
  });

  group('v0.9 の例（calibration）', () {
    final wide = {'widths': w(9.0), 'roadClass': 'national'};
    RoadGraph shortcut(double saveMin, J problem, [double totalMin = 10]) {
      final up = metersFor(totalMin), down = metersFor(totalMin + saveMin);
      return fork(upLinks: [{...wide, 'lengthM': up - 1000}, {'lengthM': 1000, ...problem}], downLinks: [{...wide, 'lengthM': down / 2}, {...wide, 'lengthM': down / 2}]);
    }

    String rec(RoadGraph g, [RouteOptions opt = o]) => via(route(plan(g, ['A', 'B'], opt), 'recommended'));
    final l3 = {'widths': w(3.6), 'residential': true, 'roadClass': 'residential'};
    final l4 = {'widths': w(2.2), 'residential': true, 'roadClass': 'residential'};
    test('§13 30 秒短縮 → 狭路へ入らない', () => expect(rec(shortcut(0.5, l3)), 'd'));
    test('§13 5 分短縮 → 条件次第', () {
      expect(rec(shortcut(5, l3)), 'u');
      expect(rec(shortcut(5, l4)), 'd');
    });
    test('§13 20 分短縮 → 狭路を含むルートがおすすめになる', () => expect(rec(shortcut(20, l4)), 'u'));
    test('§12 幹線 25 分・住宅街 23 分 → 道が狭ければ 25 分', () => expect(rec(shortcut(2, l3, 23)), 'd'));
    test('§12 住宅街の道が広ければショートカット', () => expect(rec(shortcut(2, {'widths': w(5.5), 'residential': true, 'roadClass': 'residential'}, 23)), 'u'));
    test('§46 幅員不明の細街路より主要道路', () {
      expect(rec(shortcut(2, {'widths': [], 'residential': true, 'roadClass': 'residential'})), 'd');
      expect(rec(shortcut(2, {'widths': w(7.0), 'roadClass': 'municipal'})), 'u');
    });
    RoadGraph tollFork(double saveMin) {
      final free = metersFor(30), tollM = metersFor(30 - saveMin);
      return fork(upLinks: [
        {...wide, 'lengthM': tollM / 2, 'tollRoad': true, 'toll': {'cashYen': 1000, 'etcYen': 1000}},
        {...wide, 'lengthM': tollM / 2, 'tollRoad': true},
      ], downLinks: [{...wide, 'lengthM': free / 2}, {...wide, 'lengthM': free / 2}]);
    }

    test('§14.1 5 分短縮 / 1,000 円 → 有料を選ばない', () => expect(rec(tollFork(5)), 'd'));
    test('§14.1 25 分短縮 / 1,000 円 → 有料を選ぶ', () => expect(rec(tollFork(25)), 'u'));
    test('§47 積極利用・使用しない', () {
      expect(rec(tollFork(5), const RouteOptions(tollPolicy: 'active')), 'u');
      for (final c in plan(tollFork(25), ['A', 'B'], const RouteOptions(tollPolicy: 'never')).candidates) {
        expect(via(c), 'd');
      }
    });
    test('§16 広い道だけは★5、狭い住宅街を含むと★が下がる', () {
      final r = plan(shortcut(5, l3), ['A', 'B']);
      expect(route(r, 'easy').r.stars, 5);
      expect(r.candidates.firstWhere((c) => via(c) == 'u').r.stars, lessThan(5));
    });
  });

  test('鶴ヶ峰（実データ）: 経路が見つかり、A* とダイクストラ法のコストが同じ', () {
    final g = RoadGraph.fromJson(area('tsurugamine-area'));
    final ids = g.nodes.keys.toList();
    final r = plan(g, [ids.first, ids[ids.length ~/ 2]]);
    expect(r.ok, isTrue);
    final c = prepare(g, v, o, params, [ids.first, ids[ids.length ~/ 2]]);
    final a = findPath(c, [ids.first, ids[ids.length ~/ 2]], (params['profiles'] as J)['recommended'] as J)!;
    final b = findPath(c, [ids.first, ids[ids.length ~/ 2]], (params['profiles'] as J)['recommended'] as J, useHeuristic: false)!;
    expect(summarize(c, a).timeS, closeTo(summarize(c, b).timeS, 1e-6));
  });

  group('料金の体系: JavaScript 版と同じ結果（DEC-032）', () {
    final f = jsonDecode(File('test/fixtures/toll-golden.json').readAsStringSync()) as J;
    final g = RoadGraph.fromJson(f['area'] as J);
    for (final gc in (f['cases'] as List).cast<J>()) {
      final oj = gc['options'] as J;
      test('${gc['stops']} $oj', () {
        final opt = RouteOptions(hasEtc: (oj['hasEtc'] as bool?) ?? true, tollPolicy: (oj['tollPolicy'] as String?) ?? 'standard', useExpressway: (oj['useExpressway'] as bool?) ?? true);
        final r = plan(g, (gc['stops'] as List).cast<String>(), opt);
        expect(r.ok, gc['ok']);
        final want = (gc['candidates'] as List).cast<J>();
        expect(r.candidates.map((c) => c.id).toList(), [for (final c in want) c['id']]);
        for (var k = 0; k < want.length; k++) {
          final c = r.candidates[k];
          expect(c.signature, want[k]['signature']);
          expect(c.r.tollYen, d(want[k]['tollYen']));
          expect(c.r.timeS, closeTo(d(want[k]['timeS']), 1e-6));
          expect(c.r.load, closeTo(d(want[k]['load']), 1e-6));
          expect(c.reasons, want[k]['reasons']);
          expect(c.caveats, want[k]['caveats']);
        }
      });
    }
  });

  group('JavaScript 版と同じ結果（tools/export-flutter-golden.mjs の見本）', () {
    final golden = jsonDecode(File('test/fixtures/js-golden.json').readAsStringSync()) as List;
    final graphs = <String, RoadGraph>{};
    for (var i = 0; i < golden.length; i++) {
      final gc = golden[i] as J;
      test('${gc['area']} ${gc['stops']} ${(gc['vehicle'] as J)['name']} ${gc['options']}', () {
        final g = graphs[gc['area'] as String] ??= RoadGraph.fromJson(area(gc['area'] as String));
        final vj = gc['vehicle'] as J;
        final veh = Vehicle(id: vj['id'], name: vj['name'], lengthM: d(vj['lengthM']), widthM: d(vj['widthM']), heightM: d(vj['heightM']), minTurnRadiusM: d(vj['minTurnRadiusM']));
        final oj = gc['options'] as J;
        final r = plan(g, [for (final s in gc['stops'] as List) s as String], RouteOptions(narrowPolicy: (oj['narrowPolicy'] as String?) ?? 'standard'), veh);
        expect(r.ok, gc['ok']);
        if (!r.ok) {
          expect(r.message, gc['message']);
          return;
        }
        final want = gc['candidates'] as List;
        expect(r.candidates.map((c) => c.id).toList(), [for (final c in want) (c as J)['id']]);
        for (var k = 0; k < want.length; k++) {
          final wc = want[k] as J, c = r.candidates[k];
          expect(c.signature, wc['signature']);
          expect(c.r.distanceM, closeTo(d(wc['distanceM']), 1e-6));
          expect(c.r.timeS, closeTo(d(wc['timeS']), 1e-6));
          expect(c.r.load, closeTo(d(wc['load']), 1e-6));
          expect(c.r.stars, wc['stars']);
          expect(c.r.narrowM, closeTo(d(wc['narrowM']), 1e-6));
          expect(c.r.confidence, wc['confidence']);
          expect(c.reasons, wc['reasons']);
          expect(c.caveats, wc['caveats']);
          expect(buildGuidance(g, c.r).map((s) => s.text).toList(), wc['steps']);
        }
      });
    }
  });
}
