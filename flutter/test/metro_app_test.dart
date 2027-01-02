// 都市圏の画面の通し確認: 場所を探す → 候補 → 案内 → 到着。道路データは通信せず、リポジトリの data/regions/ から読む
import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart' hide Step;
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:navi/engine/router.dart';
import 'package:navi/engine/scoring.dart';
import 'package:navi/guide/controller.dart';
import 'package:navi/guide/device.dart';
import 'package:navi/guide/plan.dart';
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
import 'package:navi/senyo/host_io.dart';
import 'package:navi/senyo/senyo_map.dart';
import 'package:navi/state.dart';
import 'package:navi/ui/map_view.dart';
import 'package:navi/ui/senyo_view.dart';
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

  Future<void> pump(WidgetTester t, RegionSource src, [Size size = const Size(1366, 2400), bool senyo = false]) async {
    SharedPreferences.setMockInitialValues({});
    t.view.physicalSize = size;
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    await t.pumpWidget(ProviderScope(overrides: [bundleProvider.overrideWith((ref) async => bundle), regionSourceProvider.overrideWithValue(src), positionProvider.overrideWithValue(() => gps.stream), speakerProvider.overrideWithValue(speaker), keepAwakeProvider.overrideWithValue((_) async {}), senyoOnProvider.overrideWithValue(senyo), senyoHostProvider.overrideWithValue(({onResult}) => Completer<SenyoHost>().future)], child: const NaviApp()));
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
    await t.tap(find.textContaining('関東（1').first);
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

  testWidgets('行程: いる時間と出る時刻で着く時刻が変わり、回る順番を比べ、地図を押して足せる', (t) async {
    await pump(t, RegionSource(get: fromDisk, waits: const []));
    final n = store(t)..setArea('metro');
    Future<void> settled() async {
      await t.pump();
      await until(t, () => state(t).loading == null && state(t).order?.text == null);
      await t.pumpAndSettle();
      expect((t.takeException(), state(t).error), (null, null));
    }

    n.setPick('origin');
    n.setGeo(const GeoPlace('札幌駅', '', 141.3508, 43.0686));
    n.setGeo(const GeoPlace('小樽駅', '', 140.9936, 43.1975));
    for (final p in const [GeoPlace('手稲', '', 141.2450, 43.1220), GeoPlace('円山', '', 141.3180, 43.0550)]) {
      n.setPick('via');
      n.setGeo(p);
    }
    n.decide();
    await settled();
    // 冬の夕方（日本の 15 時に出る）の計画。夜の運転を前もって知らせる
    final day = DateTime.now().add(const Duration(days: 3));
    n.setWhen(PlanWhen('depart', DateTime.utc(day.year, 12, 20, 6).toLocal()));
    await settled();
    Timetable tt() => state(t).timetableOf(state(t).selectedRoute, DateTime.now())!;
    final before = tt();
    expect((before.rows.length, before.stayMin), (4, 30));
    expect(before.end.difference(before.start).inSeconds, closeTo(before.driveS + 1800, 2));
    expect(find.textContaining('日の入り（'), findsOneWidget);
    // いる時間を変えると着く時刻が変わり、そのあとの道の規制の時間も変わるので、経路も出し直す（DEC-080）
    final trip = state(t).trip;
    await t.tap(find.text('15 分いる').first);
    await t.pumpAndSettle();
    await t.tap(find.text('1 時間いる').last);
    await settled();
    expect(identical(state(t).trip, trip), isFalse);
    expect(tt().end.difference(before.end).inMinutes, closeTo(45, 3));
    // 着く時刻から決めると、見込みでなく、求めた出発の時刻で規制を見る
    n.setWhen(PlanWhen('arrive', DateTime.utc(day.year, 12, 20, 9).toLocal()));
    await settled();
    final at = state(t).result!.options.departAt!.split(':').map(int.parse).toList(), from = tt().start;
    expect((at[0] * 60 + at[1] - from.hour * 60 - from.minute).abs(), lessThanOrEqualTo(4));
    n.setWhen(PlanWhen('depart', DateTime.utc(day.year, 12, 20, 6).toLocal()));
    await settled();
    // 「通るだけ」にすると、経路も出し直す
    n.setStay(1, 0);
    await settled();
    expect(identical(state(t).trip, trip), isFalse);
    expect(state(t).stale, isFalse);
    n.setStay(1, 15);
    await settled();
    // 順番の比べ
    await t.ensureVisible(find.text('回る順番を比べる'));
    await t.tap(find.text('回る順番を比べる'));
    await settled();
    expect((state(t).order!.reply!.count, state(t).order!.reply!.best.order.join()), (2, '21'));
    expect(find.textContaining('円山 → 手稲 の順がおすすめです'), findsOneWidget);
    await t.ensureVisible(find.text('この順番にする'));
    await t.tap(find.text('この順番にする'));
    await settled();
    expect(state(t).geoVias.map((p) => (p.name, p.stayMin)), [('円山', 15), ('手稲', 60)]);
    expect(state(t).order, isNull);
    // 比べている途中で条件を変えたら、古い結果は出さない
    unawaited(n.findOrder());
    await t.pump();
    n.setWhen(const PlanWhen.now());
    await settled();
    expect((state(t).order, state(t).result?.ok), (null, true));
    // スマホの大きさでも崩れない
    t.view.physicalSize = const Size(390, 844);
    await t.pumpAndSettle();
    expect(t.takeException(), isNull);
    // 地図を押して寄る所に足す
    await t.tapAt(t.getCenter(find.byType(MapView)));
    await t.pumpAndSettle();
    await t.tap(find.text('ここに寄る'));
    await settled();
    expect(state(t).geoVias.length, 3);
    final p = state(t).geoVias.last;
    expect(p.lon, inInclusiveRange(140.95, 141.45));
    expect(p.lat, inInclusiveRange(43.0, 43.25));
    expect(state(t).trip!.stops.length, 5);
  });

  testWidgets('関東では専用マップに経路・印・現在地を渡し、押して選べる。読めないときと関東の外では模式図にする（DEC-074）', (t) async {
    await pump(t, RegionSource(get: fromDisk, waits: const []), const Size(1366, 2400), true);
    final n = store(t);
    expect(find.byType(SenyoMap), findsNothing);
    n.setArea('metro');
    await t.pump();
    SenyoMap map() => t.widget<SenyoMap>(find.byType(SenyoMap));
    Finder schematic() => find.byType(InteractiveViewer);
    // 経路を出す前でも、地図を押して選べる
    map().onStatus!(SenyoStatus.ready, null);
    await t.pump();
    map().onTap!(const SenyoTap([139.5455, 35.4745], Offset(10, 10), 20));
    await t.pumpAndSettle();
    await t.tap(find.text('出発地にする'));
    await t.pumpAndSettle();
    expect(state(t).geoFrom!.lon, 139.5455);
    map().onTap!(const SenyoTap([139.5190, 35.4634], Offset(10, 10), 20));
    await t.pumpAndSettle();
    await t.tap(find.text('目的地にする'));
    await until(t, () => state(t).result != null && state(t).loading == null);
    await t.pumpAndSettle();
    expect(state(t).result!.ok, isTrue);
    expect(schematic(), findsNothing);
    final o = map().overlay;
    expect(o.route.length, greaterThan(10));
    for (final (p, q) in [(o.route.first, [139.5455, 35.4745]), (o.route.last, [139.5190, 35.4634])]) {
      expect((p[0] - q[0]).abs() + (p[1] - q[1]).abs(), lessThan(0.005));
    }
    expect(o.marks.map((m) => m.label), ['出', '着']);
    // 道路を押すと、その道路の情報が出て、地図で目立つ。ほかの線は送り直さない
    final mid = o.route[o.route.length ~/ 2];
    map().onTap!(SenyoTap(mid, Offset.zero, 20));
    await t.pumpAndSettle();
    expect(find.text('ここに寄る'), findsOneWidget);
    expect(map().overlay.highlight, hasLength(1));
    expect(map().overlay.route, same(o.route));
    Navigator.pop(t.element(find.text('ここに寄る')));
    await t.pumpAndSettle();
    expect(map().overlay.highlight, isEmpty);
    // 走行中は現在地を渡し、指で動かしたら追うのをやめる
    n.start();
    ProviderScope.containerOf(t.element(find.byType(NaviHome))).read(driveProvider.notifier).begin();
    await t.pump();
    gps.add(DriveFix(LonLat(o.route[3][0], o.route[3][1]), speed: 8));
    await t.pump();
    await t.pump();
    expect(map().driving, isTrue);
    expect(map().position!.value, isNotNull);
    expect(map().overlay.route, same(o.route));
    map().onUserMove!();
    await t.pump();
    await t.tap(find.text('現在地に合わせる'));
    await t.pump();
    expect(find.text('現在地に合わせる'), findsNothing);
    ProviderScope.containerOf(t.element(find.byType(NaviHome))).read(driveProvider.notifier).end();
    await t.pumpAndSettle();
    expect(map().position!.value, isNull);
    // 読めなくなったら模式図を重ね、また読めたら戻す
    map().onStatus!(SenyoStatus.failed, '試験');
    await t.pumpAndSettle();
    expect(schematic(), findsOneWidget);
    map().onStatus!(SenyoStatus.ready, null);
    await t.pumpAndSettle();
    expect(schematic(), findsNothing);
    // 関東の外の地点を選んだら、専用マップは使わない
    n.back();
    n.setPick('dest');
    n.setGeo(const GeoPlace('大阪', '', 135.4959, 34.7025));
    await t.pumpAndSettle();
    expect(find.byType(SenyoMap), findsNothing);
    expect(t.takeException(), isNull);
  });

  testWidgets('専用マップを開けなかったら、間をあけて作り直す', (t) async {
    await pump(t, RegionSource(get: fromDisk, waits: const []), const Size(390, 844), true);
    store(t).setArea('metro');
    await t.pump();
    final first = t.state(find.byType(SenyoMap));
    t.widget<SenyoMap>(find.byType(SenyoMap)).onStatus!(SenyoStatus.failed, '試験');
    await t.pump();
    expect(find.textContaining('出発地と目的地を決めると'), findsOneWidget);
    await t.pump(const Duration(seconds: 61));
    expect(t.state(find.byType(SenyoMap)), isNot(same(first)));
    expect(find.textContaining('出発地と目的地を決めると'), findsNothing);
    expect(t.takeException(), isNull);
  });

  testWidgets('計画のリンクをコピーし、貼って開ける。ほかの地図のリンクも貼れる（DEC-093）', (t) async {
    String? copied;
    t.binding.defaultBinaryMessenger.setMockMethodCallHandler(SystemChannels.platform, (c) async {
      if (c.method == 'Clipboard.setData') copied = (c.arguments as Map)['text'] as String;
      return null;
    });
    addTearDown(() => t.binding.defaultBinaryMessenger.setMockMethodCallHandler(SystemChannels.platform, null));
    await pump(t, RegionSource(get: fromDisk, waits: const []));
    final n = store(t)..setArea('metro');
    await t.pumpAndSettle();
    // ほかの地図のリンク
    await search(t, 'https://www.google.com/maps/place/%E9%B6%B4%E3%83%B6%E5%B3%B0/@35.4,139.5,17z/data=!3d35.4745!4d139.5455');
    await t.tap(find.widgetWithText(Km1ListItem, '鶴ヶ峰').first);
    await t.pumpAndSettle();
    expect((state(t).geoFrom?.name, state(t).geoFrom?.lon), ('鶴ヶ峰', 139.5455));
    await search(t, 'https://maps.app.goo.gl/abc');
    expect(find.textContaining('この短いリンクからは場所を読めません'), findsOneWidget);
    await search(t, 'https://kami2news.github.io/x#plan=xxxx');
    expect(find.textContaining('計画のリンクを読めませんでした'), findsOneWidget);
    expect(state(t).geoFrom!.name, '鶴ヶ峰');
    await search(t, '24.34, 124.16');
    expect(find.textContaining('使える範囲の外'), findsOneWidget);
    await search(t, '35.4300, 139.4000');
    await t.tap(find.widgetWithText(Km1ListItem, '座標の地点（35.4300, 139.4000）').first);
    await t.pumpAndSettle();
    final area = (await t.runAsync(() => ProviderScope.containerOf(t.element(find.byType(NaviHome))).read(regionServiceProvider).search(state(t).b.regions.all.firstWhere((r) => r.id == 'shutoken'), '海老名SA')))!.first;
    n.setPick('via');
    n.setGeo(area.withStay(30));
    n.decide();
    await until(t, () => state(t).loading == null);
    await t.pumpAndSettle();
    await t.ensureVisible(find.text('計画のリンクをコピー'));
    await t.tap(find.text('計画のリンクをコピー'));
    await t.pumpAndSettle();
    expect(copied, startsWith('https://kami2news.github.io/best-drivable-route/app/live.html#plan='));
    final before = state(t).selectedRoute!.signature;
    // 別の端末で開くのと同じに、初めから貼る
    n.setArea('sample');
    n.setArea('metro');
    n.setGeo(const GeoPlace('別の所', '', 139.6, 35.5));
    await t.pumpAndSettle();
    await t.enterText(find.byType(TextField).first, '見て $copied');
    await t.tap(find.text('探す'));
    await t.pump();
    await until(t, () => state(t).screen == Screen.compare && state(t).loading == null);
    await t.pumpAndSettle();
    expect((state(t).geoFrom!.name, state(t).geoVias.single.stayMin, state(t).geoVias.single.sides == null), ('鶴ヶ峰', 30, false));
    expect(state(t).selectedRoute!.signature, before);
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
