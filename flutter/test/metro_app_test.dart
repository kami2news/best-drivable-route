// 都市圏の画面の通し確認: 場所を探す → 候補 → 案内 → 到着。道路データは通信せず、リポジトリの data/regions/ から読む
import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter/material.dart' hide Step;
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:navi/engine/router.dart';
import 'package:navi/engine/scoring.dart';
import 'package:navi/guide/controller.dart';
import 'package:navi/guide/device.dart';
import 'package:navi/guide/session.dart';
import 'package:navi/km1/km1_widgets.dart';
import 'package:navi/main.dart';
import 'package:navi/region/job.dart';
import 'package:navi/region/loader.dart';
import 'package:navi/region/search.dart';
import 'package:navi/region/service.dart';
import 'package:navi/region/source.dart';
import 'package:navi/region/trip.dart';
import 'package:navi/region/util.dart';
import 'package:navi/state.dart';
import 'package:shared_preferences/shared_preferences.dart';

Future<({int status, Uint8List body})> fromDisk(Uri u) async {
  if (u.host == 'msearch.gsi.go.jp') return (status: 200, body: Uint8List.fromList(utf8.encode('[]')));
  final f = File('../data/${u.path.split('/data/').last}');
  return f.existsSync() ? (status: 200, body: f.readAsBytesSync()) : (status: 404, body: Uint8List(0));
}

class FakeSpeaker extends Speaker {
  final said = <String>[];
  @override
  bool get talking => false;
  @override
  Future<void> say(String text) async => said.add(text);
  @override
  Future<void> stop() async {}
}

void main() {
  late Bundle bundle;
  late StreamController<DriveFix> gps;
  late FakeSpeaker speaker;
  setUp(() {
    gps = StreamController<DriveFix>.broadcast();
    speaker = FakeSpeaker();
  });
  setUpAll(() async => bundle = await loadBundle((p) async => File(p).readAsStringSync()));

  Future<void> pump(WidgetTester t, RegionSource src, [Size size = const Size(1366, 2400)]) async {
    SharedPreferences.setMockInitialValues({});
    t.view.physicalSize = size;
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    await t.pumpWidget(ProviderScope(overrides: [bundleProvider.overrideWith((ref) async => bundle), regionSourceProvider.overrideWithValue(src), positionProvider.overrideWithValue(() => gps.stream), speakerProvider.overrideWithValue(speaker), keepAwakeProvider.overrideWithValue((_) async {})], child: const NaviApp()));
    await t.pumpAndSettle();
  }

  /// 別の isolate の仕事を、本当の時間で待つ
  Future<void> until(WidgetTester t, bool Function() done) async {
    for (var i = 0; i < 600 && !done(); i++) {
      await t.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 100)));
      await t.pump();
    }
    expect(done(), isTrue);
  }

  NaviStore store(WidgetTester t) => ProviderScope.containerOf(t.element(find.byType(NaviHome))).read(naviProvider.notifier);
  NaviState state(WidgetTester t) => ProviderScope.containerOf(t.element(find.byType(NaviHome))).read(naviProvider)!;

  Future<void> search(WidgetTester t, String q) async {
    await t.enterText(find.byType(TextField).first, q);
    await t.tap(find.text('探す'));
    await t.pump();
    await until(t, () => find.text('探しています').evaluate().isEmpty && find.text('探す').evaluate().isNotEmpty);
    await t.pumpAndSettle();
  }

  testWidgets('札幌駅から小樽駅まで、探して案内して到着する', (t) async {
    await pump(t, RegionSource(get: fromDisk, waits: const []));
    store(t).setArea('metro');
    await t.pumpAndSettle();
    await t.tap(find.textContaining('関東').first);
    await t.pumpAndSettle();
    await t.tap(find.textContaining('札幌').last);
    await t.pumpAndSettle();
    await search(t, '札幌駅');
    await t.tap(find.widgetWithText(Km1ListItem, '札幌駅').first);
    await t.pumpAndSettle();
    expect(state(t).geoFrom?.name, '札幌駅');
    await search(t, '小樽駅');
    await t.tap(find.widgetWithText(Km1ListItem, '小樽駅').first);
    await t.pumpAndSettle();
    expect(state(t).geoTo?.name, '小樽駅');
    // 途中に寄る所を足す
    await t.tap(find.text('寄る所を足す'));
    await t.pumpAndSettle();
    await search(t, '手稲駅');
    await t.tap(find.widgetWithText(Km1ListItem, '手稲駅').first);
    await t.pumpAndSettle();
    expect(state(t).geoVias.map((p) => p.name), ['手稲駅']);
    await t.tap(find.text('目的地に決定'));
    await t.pump();
    await until(t, () => state(t).loading == null);
    await t.pumpAndSettle();
    expect(state(t).error, isNull);
    expect(state(t).result?.ok, isTrue);
    expect(find.text('札幌駅 → 手稲駅 → 小樽駅'), findsOneWidget);
    expect(find.text('おすすめ'), findsWidgets);
    // スマホの大きさでも、比べる画面と案内の画面が崩れない
    t.view.physicalSize = const Size(390, 844);
    await t.pumpAndSettle();
    expect(t.takeException(), isNull);
    await t.tap(find.text('案内開始'));
    await t.pumpAndSettle();
    expect(t.takeException(), isNull);
    expect(state(t).guide!.steps.where((x) => x.kind == 'via').map((x) => x.text), ['手稲駅に到着']);
    expect(speaker.said.first, startsWith('おすすめの経路で案内を開始します。次は'));
    DriveView drive() => ProviderScope.containerOf(t.element(find.byType(NaviHome))).read(driveProvider)!;
    // GPS: 経路の上を進む
    final m = drive().session.model;
    for (var a = 0.0; a < 300; a += 50) {
      gps.add(DriveFix(m.pointAt(a).pos, speed: 10));
      await t.pump(const Duration(seconds: 1));
    }
    expect(drive().session.along, closeTo(250, 5));
    expect(find.text('36 km/h'), findsOneWidget);
    expect(t.takeException(), isNull);
    // 経路から外れたまま 6 秒続くと、現在地から探し直す
    final far = m.pointAt(2500).pos, away = DriveFix(LonLat(far.lon + 0.004, far.lat + 0.004));
    gps.add(away);
    await t.pump();
    await t.pump();
    expect(find.textContaining('経路から外れています'), findsOneWidget);
    drive().session.offSince = DateTime.now().subtract(const Duration(seconds: 7));
    gps.add(away);
    await t.pump();
    await t.pump();
    expect(find.textContaining('現在地から探し直しています'), findsOneWidget);
    await until(t, () => !identical(drive().session.model, m));
    await t.pump();
    expect((state(t).geoFrom!.name, drive().rerouting, speaker.said.last), ('現在地', false, 'ルートを探し直しました'));
    expect(state(t).geoVias.map((p) => p.name), ['手稲駅']);
    // 試走で、寄る所を通って目的地まで
    await t.tap(find.text('試走'));
    for (var i = 0; i < 2000 && find.text('案内中').evaluate().isNotEmpty; i++) {
      await t.pump(const Duration(milliseconds: 500));
    }
    expect(speaker.said, containsAllInOrder(['手稲駅に着きました', '目的地へ向かいます', '目的地に到着しました。案内を終了します']));
    expect(find.textContaining('小樽駅に到着しました'), findsOneWidget);
    expect(t.takeException(), isNull);
  });

  testWidgets('通信が切れたら、分かる文を出して止まる。途中で戻ったら古い結果を出さない', (t) async {
    await pump(t, RegionSource(get: (u) async => throw const SocketException('切れた'), waits: const []), const Size(375, 2400));
    final n = store(t);
    n.setArea('metro');
    n.setGeo(const GeoPlace('あ', '', 141.35, 43.06));
    n.setPick('dest');
    n.setGeo(const GeoPlace('い', '', 141.0, 43.19));
    n.decide();
    await until(t, () => state(t).loading == null);
    await t.pumpAndSettle();
    expect(find.textContaining(networkMessage), findsOneWidget);
    n.recalc();
    n.back();
    await t.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 300)));
    await t.pumpAndSettle();
    expect((state(t).screen, state(t).error, state(t).result), (Screen.search, null, null));
    expect(t.takeException(), isNull);
  });

  test('サービスエリアは、どの都市圏で探しても名前で見つかり、進む向きの側に寄る', () async {
    final service = RegionService(bundle.regions, RegionSource(get: fromDisk, waits: const []));
    addTearDown(service.dispose);
    final kanto = bundle.regions.all.firstWhere((x) => x.id == 'shutoken');
    final ebina = (await service.search(kanto, '海老名サービスエリア')).first;
    expect((ebina.name, ebina.sub), ('海老名SA', 'サービスエリア・東名高速道路'));
    final r = await service.plan(
      from: const GeoPlace('鶴ヶ峰', '', 139.5455, 35.4745),
      to: const GeoPlace('厚木', '', 139.3650, 35.4430),
      vias: [ebina],
      vehicle: bundle.specs.first.toVehicle(bundle.checked),
      options: const RouteOptions(),
      params: bundle.params,
      start: DateTime(2027, 1, 12, 10),
      say: (_) {},
      stale: () => false,
    );
    expect(r.plan.ok, isTrue);
    expect(r.stops[1], isA<(String, String)>());
    expect(r.groups, [
      [0],
      <int>[],
    ]);
  });

  test('地図用に減らした道路網でも、案内の文は全体の道路網と同じ', () async {
    final loader = RegionLoader(bundle.regions, RegionSource(get: fromDisk, waits: const []));
    for (final (a, b) in const [(LonLat(141.35, 43.068), LonLat(141.0, 43.19)), (LonLat(139.70, 35.69), LonLat(139.62, 35.47))]) {
      final net = buildNet(await loader.fetchNet([a, b], date: DateTime(2027, 1, 12)));
      final trip = planTrip(net, a, b, bundle.specs.first.toVehicle(bundle.checked), const RouteOptions(), bundle.params), g = displayGraph(net, trip);
      expect(trip.plan.ok, isTrue);
      expect(g.links.length, lessThanOrEqualTo(12000));
      for (final c in trip.plan.candidates) {
        String say(List<Step> x) => x.map((s) => '${s.kind}|${s.text}|${s.nodeId}|${s.distanceM}').join('\n');
        expect(say(buildGuidance(g, c.r)), say(buildGuidance(net.graph, c.r)));
      }
    }
  });
}
