// 画面の通し確認：目的地を探す → 条件と候補 → 案内中 → 到着（サンプル市）と、実データのエリアへの切り替え
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:navi/main.dart';
import 'package:navi/state.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  late Bundle bundle;
  setUpAll(() async {
    bundle = await loadBundle((p) async => File(p).readAsStringSync());
  });

  Future<void> pump(WidgetTester tester, Size size) async {
    SharedPreferences.setMockInitialValues({});
    tester.view.physicalSize = size;
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(ProviderScope(overrides: [bundleProvider.overrideWith((ref) async => bundle)], child: const NaviApp()));
    await tester.pumpAndSettle();
  }

  testWidgets('サンプル市：みなと駅前モールまで案内して到着する', (tester) async {
    await pump(tester, const Size(1366, 900));
    expect(find.text('目的地を探す'), findsOneWidget);
    await tester.tap(find.text('みなと駅前モール'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('目的地に決定'));
    await tester.pumpAndSettle();
    expect(find.text('ルートの条件と候補'), findsOneWidget);
    expect(find.text('おすすめ'), findsWidgets);
    expect(find.text('速さ優先'), findsWidgets);
    await tester.tap(find.text('案内開始'));
    await tester.pumpAndSettle();
    expect(find.text('案内中'), findsOneWidget);
    for (var i = 0; i < 40 && find.text('案内中').evaluate().isNotEmpty; i++) {
      await tester.tap(find.text('次の案内地点へ'));
      await tester.pumpAndSettle();
    }
    expect(find.textContaining('に到着しました'), findsOneWidget);
    expect(find.text('道路を報告する'), findsOneWidget);
  });

  testWidgets('狭い画面でも組み立てられ、実データのエリアに切り替えられる', (tester) async {
    await pump(tester, const Size(375, 812));
    expect(find.text('目的地を探す'), findsOneWidget);
    await tester.tap(find.text('サンプル市（架空データ）'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('鶴ヶ峰駅周辺（国土地理院の実データ）').last);
    await tester.pumpAndSettle();
    expect(find.text('出発地と目的地を選ぶ'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
