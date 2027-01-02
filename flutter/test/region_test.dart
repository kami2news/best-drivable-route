// 都市圏の道路データ（data/regions/）の読み込みの検証。
//   1) 決まりごと（tests/sanity.test.js などを移したもの）
//   2) ページ版（JavaScript）と同じ道路網・同じ経路になるか。見本は node tools/export-region-golden.mjs で作る（CI では毎回作る）
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:navi/engine/core.dart';
import 'package:navi/engine/router.dart';
import 'package:navi/engine/scoring.dart';
import 'package:navi/guide/drive.dart';
import 'package:navi/guide/exits.dart';
import 'package:navi/guide/plan.dart';
import 'package:navi/guide/stops.dart';
import 'package:navi/guide/voice.dart';
import 'package:navi/region/closures.dart';
import 'package:navi/region/expressway.dart';
import 'package:navi/region/loader.dart';
import 'package:navi/region/pack.dart';
import 'package:navi/region/regions.dart';
import 'package:navi/region/sanity.dart';
import 'package:navi/region/source.dart';
import 'package:navi/region/traffic.dart';
import 'package:navi/region/trip.dart';
import 'package:navi/region/util.dart';

final params = loadParams(File('assets/data/params.json').readAsStringSync());
final regions = Regions((jsonDecode(File('assets/data/regions.json').readAsStringSync()) as List).cast<J>());
Future<({int status, Uint8List body})> fromDisk(Uri u) async {
  final f = File('../data/${u.path.split('/data/').last}');
  return f.existsSync() ? (status: 200, body: f.readAsBytesSync()) : (status: 404, body: Uint8List(0));
}

RegionSource disk() => RegionSource(get: fromDisk, waits: const []);
J link([J o = const {}]) => {'id': 'a', 'from': 'p', 'to': 'q', 'name': '道', 'roadClass': 'prefectural', 'lengthM': 500, 'speedKmh': 40, 'widthRange': {'minM': 3, 'maxM': 5.5}, 'curveRadiusM': 5000, ...o};

// ---- 見本との照合（tools/export-region-golden.mjs の LINK・NODE と同じ項目・同じ順番）
Object n(dynamic v) => v is num && v.isFinite ? jsRound(v * 100) : '';
String s(dynamic v) => v == null ? '' : '$v';
int b(dynamic v) => v == true ? 1 : 0;
int len(dynamic v) => (v as List?)?.length ?? 0;
final Map<String, List<Object> Function(J)> linkItems = {
  'つながり': (l) => [l['from'], l['to'], b(l['oneway'])],
  '種別と名前': (l) => [l['roadClass'], s(l['name']), s(l['ref']), b(l['residential']), b(l['ramp']), b(l['expressway'])],
  '長さと速さ': (l) => [n(l['lengthM']), n(l['speedKmh']), n(l['speedLimitKmh']), n(l['delayS'])],
  '幅': (l) => [((l['widths'] as List?) ?? []).map((w) => n((w as Map)['valueM'])).join('/'), n((l['widthRange'] as Map?)?['minM']), n((l['widthRange'] as Map?)?['maxM']), s(l['confidence'])],
  '形': (l) => [len(l['shape']), for (final q in (l['shape'] as List?) ?? []) for (final v in q as List) jsRound((v as num) * 10), n(l['curveRadiusM']), n(l['gradePct'])],
  '料金': (l) => [b(l['tollRoad']), s(l['tollSys'])],
  '規制': (l) => [b((l['restrictions'] as Map?)?['noEntry']), len(l['regulations']), len(l['timeRules']), s(l['seasonal'])],
  '大きさの制限': (l) => [for (final k in const ['maxWidthM', 'maxHeightM', 'maxLengthM']) n((l['restrictions'] as Map?)?[k])],
  '横道の印': (l) => [b(l['jog'])],
  '混雑': (l) => [n(l['trafficS'])],
};
List<Object> nodeItems(J x) => [n(x['x']), n(x['y']), s(x['name']), b(x['signal']), n(x['signalShare']), b(x['hw'])];
int fnv(String t) {
  var h = 0x811c9dc5;
  for (final c in t.codeUnits) {
    h = ((h ^ c) * 16777619) & 0xffffffff;
  }
  return h;
}

int sum(List<J> rows, List<Object> Function(J) f) => rows.fold(0, (a, x) => (a + fnv([x['id'], ...f(x)].join('|'))) & 0xffffffff);

void main() {
  group('都市圏', () {
    test('地点から都市圏を選ぶ。都市圏の外は outside', () {
      expect(regions.all.length, 6);
      expect(regions.forPoints(const [LonLat(139.70, 35.68), LonLat(139.55, 35.47)]).regions.map((r) => r.id), ['shutoken']);
      expect(regions.forPoints(const [LonLat(136.88, 35.17), LonLat(135.49, 34.70)]).regions.map((r) => r.id), ['nagoya', 'kansai']);
      expect(regions.forPoints(const [LonLat(140.47, 37.4)]).outside.length, 1);
    });
    test('北海道と本州・範囲の外は、分かる文で断る', () async {
      final loader = RegionLoader(regions, disk());
      expect(loader.fetchNet(const [LonLat(141.35, 43.06), LonLat(139.7, 35.68)], date: DateTime(2027)), throwsA(isA<RegionException>().having((e) => e.message, '文', contains('フェリー'))));
      expect(loader.fetchNet(const [LonLat(133.0, 35.4), LonLat(133.1, 35.4)], date: DateTime(2027)), throwsA(isA<RegionException>().having((e) => e.message, '文', contains('使えるのは'))));
    });
  });

  group('通信', () {
    test('一瞬切れても読み直し、同じものは 1 回だけ読む。404 は null', () async {
      var calls = 0;
      final src = RegionSource(
        waits: const [0, 0],
        get: (u) async {
          calls++;
          if (calls == 1) throw const SocketException('切れた');
          if (calls == 2) return (status: 503, body: Uint8List(0));
          return u.path.endsWith('nai.json') ? (status: 404, body: Uint8List(0)) : (status: 200, body: Uint8List.fromList(utf8.encode('{"a":1}')));
        },
      );
      expect(decodeJson((await src.bytes('x.json'))!), {'a': 1});
      await src.bytes('x.json');
      expect(calls, 3);
      expect(await src.bytes('nai.json'), isNull);
    });
    test('ずっとつながらなければ、日本語の文で止める', () {
      final src = RegionSource(waits: const [0], get: (_) async => throw const SocketException('切れた'));
      expect(src.bytes('x.json'), throwsA(isA<RegionException>().having((e) => e.message, '文', networkMessage)));
    });
  });

  group('今はない古い道（DEC-047・052）', () {
    test('表にある区間だけを外す', () {
      final links = <String, J>{'a': {'id': 'a'}, 'b': {'id': 'b'}};
      expect(removeGone(links, {'ids': [['a', 139.5, 35.5], ['ない', 139, 35]]}), 1);
      expect(links.keys, ['b']);
      expect(removeGone(links, null), 0);
    });
    test('6 都市圏とも、表の区間が区画に入っていて、読み込むと道路網から消える', () async {
      for (final r in regions.all) {
        expect(r.hasGone, isTrue, reason: r.id);
        final ids = (jsonDecode(File('../data/regions/${r.id}-gone.json').readAsStringSync()) as J)['ids'] as List;
        final [id, lon, lat] = ids.first as List;
        final p = LonLat(d(lon), d(lat)), input = await RegionLoader(regions, disk()).fetchNet([p], date: DateTime(2027));
        bool has(Uint8List x) => unpackChunk(decodeJson(x)).links.any((l) => l['id'] == id);
        expect(input.parts.any((q) => q.detail.any(has)), isTrue, reason: '${r.id} $id が区画にない');
        final net = buildNet(input), gone = {for (final e in ids) (e as List)[0]};
        expect(net.stats['gone'], greaterThan(0), reason: r.id);
        expect(net.links.where((l) => gone.contains((l['id'] as String).split('~').first)), isEmpty, reason: r.id);
      }
    });
  });

  group('値の点検（DEC-033・034・056）', () {
    const src = '国土地理院 地理院地図Vector の道路縁から計算';
    test('幅: 記号の太さは捨て、区分の上限で抑え、広い区分の狭すぎる幅は上げる', () {
      final range = {'minM': 3, 'maxM': 5.5};
      expect(checkWidths([<String, dynamic>{'valueM': 10.04, 'source': src}], range), isEmpty);
      expect((checkWidths([<String, dynamic>{'valueM': 8.3, 'source': src}], range).single as Map)['valueM'], 6.5);
      expect((checkWidths([<String, dynamic>{'valueM': 2.24, 'source': src}], {'minM': 19.5, 'maxM': null}).single as Map)['valueM'], 19.5);
    });
    test('最高速度: 一般道の 90 km/h 以上は捨てる。元の区間は書き換えない', () {
      final l = link({'roadClass': 'national', 'speedLimitKmh': 120, 'speedKmh': 60, 'widths': const []}), x = sanitizeLink(l);
      expect(x['speedLimitKmh'], isNull);
      expect(l['speedLimitKmh'], 120);
    });
    test('通行止めの取り違えを外し、住宅地の通行止めは残す', () {
      bool no(J o) => (sanitizeLink(link({'restrictions': {'noEntry': true}, ...o}))['restrictions'] as Map)['noEntry'] == true;
      expect(no({'roadClass': 'national', 'oneway': true, 'regulations': [{'kind': '車両通行止め'}, {'kind': '一方通行'}]}), isFalse);
      expect(no({'roadClass': 'residential', 'regulations': [{'kind': '歩行者用道路'}], 'sources': {'name': 'OSM'}}), isTrue);
    });
    test('形: 飛び出して戻る所を直し、ふつうの曲がりは残す', () {
      expect(despike([(0, 0), (0, 40), (0, 10), (0, -50)]), [(0.0, 0.0), (0.0, -50.0)]);
      expect(despike([(0, 0), (10, 30), (20, 32), (30, 0)]), isNull);
    });
  });

  test('冬期閉鎖: 日付で閉まる・開く。次の季節は推定と伝える', () {
    final it = <String, dynamic>{'name': '峠', 'from': '2026-12-25T12', 'to': '2027-04-23T12', 'source': '県', 'at': [139, 36], 'ids': ['x']};
    expect(closedOn(it, DateTime.parse('2026-12-25T11:59:00+09:00')), isNull);
    expect(closedOn(it, DateTime.parse('2026-12-25T12:00:00+09:00')), (label: '12/25〜4/23 冬期閉鎖', until: '4/23', estimated: false));
    expect(closedOn(it, DateTime.parse('2028-02-01T00:00:00+09:00'))!.estimated, isTrue);
    expect(closedOn({...it, 'kind': 'closed'}, DateTime.parse('2026-12-26T00:00:00+09:00'))!.label, '12/25〜4/23 通行止め');
    expect(closedOn({...it, 'kind': 'closed'}, DateTime.parse('2027-07-01T00:00:00+09:00'))!.estimated, isTrue);
  });

  test('混雑: 路線の見出しと時間帯（祝日・年末年始は平日の朝夕にしない、DEC-060）', () {
    expect(trafficKeys({'roadClass': 'national', 'ref': '国道409号・410号'}), ['n409', 'n410', '*n']);
    expect(trafficKeys({'roadClass': 'expressway', 'name': '高速道路の連絡路', 'ramp': true}), isEmpty);
    expect(expresswayKey('高速３号渋谷線'), expresswayKey('首都高速3号渋谷線'));
    expect(periodAt(DateTime(2026, 12, 28, 8)), 'peak');
    expect(periodAt(DateTime(2027, 1, 1, 8, 55)), 'free');
    final rest = [
      for (var t = DateTime(2026); t.year == 2026; t = DateTime(t.year, t.month, t.day + 1))
        if (t.weekday < 6 && isRestDay(t)) '${t.month}/${t.day}',
    ];
    expect(rest.join(' '), '1/1 1/2 1/12 2/11 2/23 3/20 4/29 5/4 5/5 5/6 7/20 8/11 9/21 9/22 9/23 10/12 11/3 11/23 12/29 12/30 12/31');
  });

  test('高速の差し替え: 短い横道の印（jog）が付く（DEC-059）', () {
    final links = <String, J>{'a': link()};
    applyExpressway({}, links, {'meta': {'base': [139, 35], 'scale': 100000, 'origin': [139.9, 35.55], 'date': ''}, 'strings': [], 'nodes': [], 'links': [], 'drop': [], 'keep': [], 'free': [], 'fix': <String, dynamic>{}, 'splits': <String, dynamic>{}, 'jogs': ['a', 'ない']});
    expect(links['a']!['jog'], isTrue);
  });

  group('ページ版との照合', () {
    final f = File('test/fixtures/region-golden.json');
    if (!f.existsSync()) {
      test('見本', () => fail('見本がありません。リポジトリの直下で node tools/export-region-golden.mjs を流してください'));
      return;
    }
    final exits = Exits(decodeJson(File('../data/regions/japan-exits.json.gz').readAsBytesSync()));
    for (final g in jList(jsonDecode(f.readAsStringSync()))) {
      test(g['name'], () async {
        final points = [
          for (final p in jList(g['points']))
            p['sides'] == null
                ? LonLat(d(p['lon']), d(p['lat']))
                : AreaSpot(d(p['lon']), d(p['lat']), [
                    for (final s in p['sides'] as List) [for (final v in s as List) d(v)],
                  ]),
        ];
        final input = await RegionLoader(regions, disk()).fetchNet(points, date: DateTime.parse(g['date'] as String));
        final sw = Stopwatch()..start(), net = buildNet(input), built = sw.elapsedMilliseconds;
        if (Platform.environment['DUMP'] == g['name']) File('/tmp/region-dart.txt').writeAsStringSync((net.links.map((l) => [l['id'], for (final f in linkItems.values) ...f(l)].join('|')).toList()..sort()).join('\n'));
        expect((net.nodes.length, net.links.length), (g['nodes'], g['links']));
        expect(net.closures.map((c) => c.name).toList()..sort(), g['closures']);
        final o = g['options'] as J, options = RouteOptions(tollPolicy: (o['tollPolicy'] ?? 'standard') as String, departAt: o['departAt'] as String?);
        final sums = g['sums'] as J;
        var first = true;
        for (final r in jList(g['routes'])) {
          final v = r['vehicle'] as J, vehicle = Vehicle(id: '', name: '', lengthM: d(v['lengthM']), widthM: d(v['widthM']), heightM: d(v['heightM']), minTurnRadiusM: d(v['minTurnRadiusM']));
          final trip = planTrip(net, points.first, points.last, vehicle, options, params, traffic: g['traffic'] as String, vias: points.sublist(1, points.length - 1),
            stays: [
              for (final p in jList(g['points']).sublist(1, points.length - 1)) p['stayMin'] as int,
            ],
          );
          if (first) {
            expect({for (final e in linkItems.entries) e.key: sum(net.links, e.value), '交差点': sum(net.nodes, nodeItems)}, sums);
            first = false;
          }
          expect([for (final s in trip.stops) s is (String, String) ? [s.$1, s.$2] : s], r['stops'], reason: '${r['car']}');
          expect(trip.plan.ok, r['ok']);
          if (r['drive'] case final J want) {
            final m = buildDriveModel(net.graph, trip.plan.candidates.first.r, coordsIn(net.graph, net.origin), vehicle, params, viaNames: ['寄る所い', '寄る所ろ']);
            expect(m.totalM, closeTo(d(want['totalM']), 0.01));
            expect([for (final s in m.steps) s.text], want['before']);
            classifyStops(m, await loadStops(disk(), m.line));
            exits.apply(m.steps);
            expect([for (final s in m.steps) [s.kind, s.maneuver, jsRound(s.at), s.text, s.sub, s.merged ? 1 : 0]], want['steps']);
            expect([for (final h in m.hazards) [h.kind, jsRound(h.at0), jsRound(h.at1), h.mine, h.voice, h.hidden]], want['hazards']);
            final spoken = <String>{};
            final voices = [
              for (var a = 0; a < m.totalM; a += 25)
                if (nextVoice(driveState(m, a.toDouble()), spoken, speedKmh: numOrNull(m.linkAt(a.toDouble()).link['speedKmh']) ?? 40, now: '07:40') case final String t) '$a:$t',
            ];
            expect(voices, want['voices']);
            expect(m.legs.fold(0.0, (t, l) => t + l.timeS), closeTo(trip.plan.candidates.first.r.timeS, 0.01));
          }
          if (r['plan'] case final J want) {
            final legs = legsOf(net.graph, trip.plan.candidates.first.r, trip.stops, (l) => resolveWidth(l, vehicle, params).level, params), ps = jList(g['points']);
            expect(legs.length, (want['legs'] as List).length);
            for (final (i, l) in legs.indexed) {
              final w = (want['legs'] as List)[i] as List;
              expect([l.timeS, l.distanceM, l.narrowM, l.rights], [for (final v in w) closeTo(d(v), 0.5)]);
            }
            for (final t in jList(want['tables'])) {
              final tt = timetable(legs, [for (final p in ps.sublist(1, ps.length - 1)) p['stayMin'] as int], PlanWhen(t['kind'] as String, DateTime.parse(t['at'] as String).toLocal()), DateTime(2027)), x = darkDrive(tt, points.last);
              Object ms(DateTime? a) => a?.millisecondsSinceEpoch ?? -1;
              Matcher near(dynamic v, [int e = 1000]) => closeTo(d(v ?? -1), e);
              expect([ms(tt.start), ms(tt.end)], [near(t['start']), near(t['end'])]);
              expect([for (final r in tt.rows) ...[ms(r.arrive), ms(r.leave)]], [for (final r in t['rows'] as List) for (final v in r as List) near(v)]);
              expect([ms(x.sunset), ms(x.from), x.darkMin, x.earlierMin], [near(t['sunset']), near(t['from'], 60000), t['darkMin'], t['earlierMin']], reason: '${t['at']}');
            }
            if (want['order'] case final J o) {
              final got = (await bestOrder(prepare(net.graph, vehicle, trip.options, params, trip.stops), trip.stops, (_, _) async => true))!;
              for (final (a, k) in [(got.best, 'best'), (got.current, 'current')]) {
                final w = o[k] as J;
                expect(a.order, w['order']);
                expect([a.timeS, a.narrowM, a.rights, a.yen, a.cost], [for (final k in ['timeS', 'narrowM', 'rights', 'yen', 'cost']) closeTo(d(w[k]), 1)], reason: k);
              }
              expect((got.count, tradeoff(got.best, got.current)), (o['count'], o['text']));
            }
          }
          final want = jList(r['candidates']);
          expect(trip.plan.candidates.map((c) => c.id), want.map((c) => c['id']));
          for (final (i, c) in trip.plan.candidates.indexed) {
            final w = want[i], why = '${r['car']} ${c.id}';
            expect(c.r.timeS, closeTo(d(w['timeS']), 0.5), reason: why);
            expect(c.r.distanceM, closeTo(d(w['distanceM']), 1), reason: why);
            expect(c.r.load, closeTo(d(w['load']), 0.05), reason: why);
            expect(c.r.tollYen, w['tollYen'], reason: why);
            expect(c.signature, w['signature'], reason: why);
            expect(c.r.legStarts, w['legStarts'], reason: why);
            final steps = buildGuidance(net.graph, c.r, viaNames: const ['寄る所 1', '寄る所 2']);
            if (w['steps'] != null) {
              expect(steps.map((x) => x.text).toList(), w['steps'], reason: why);
            } else {
              expect(steps.where((x) => x.kind == 'via').map((x) => x.text), [for (var i = 1; i < points.length - 1; i++) '寄る所 $i に到着'.replaceFirst(' に', 'に')], reason: why);
            }
          }
        }
        // ignore: avoid_print
        print('${g['name']}: ${net.links.length} 区間、読む量 ${(input.bytes / 1e6).toStringAsFixed(1)} MB、つなぐ $built ms、経路（2 車種）${sw.elapsedMilliseconds - built} ms');
      }, timeout: const Timeout(Duration(minutes: 3)));
    }
  });
}
