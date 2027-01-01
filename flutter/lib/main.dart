// ナビ試作（Best Drivable Route）の Flutter 版
//
// 設計メモ（KM1 AGENTS.md 2.3）
//   主役:        候補の比較では「所要時間」、案内中は「次の案内（距離と曲がり方）」
//   主役の見せ方: 案内中は主役の帯（Km1Card accent）。候補は一覧の先頭（おすすめ）
//   次の一歩:     目的地に決定 → 案内開始 → 次の案内地点へ
//   画面の型:     地図＋パネル（広い画面は左右、狭い画面は上下）。フォームは車両と道路の条件
//   まとまり:     エリア・出発地・目的地・経由地／車両・道路の条件・候補の比較・除外した区間
//   使う部品:     Km1ListItem・Km1Card・Km1Badge・Km1Meter。KM1 に地図の部品はないので CustomPaint で描く（足りない）
import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'guide/controller.dart';
import 'km1/km1_theme.dart';
import 'km1/km1_widgets.dart';
import 'state.dart';
import 'ui/drive_panel.dart';
import 'ui/map_view.dart';
import 'ui/panels.dart';

void main() => runApp(const ProviderScope(child: NaviApp()));

class NaviApp extends StatelessWidget {
  const NaviApp({super.key});
  @override
  Widget build(BuildContext context) => MaterialApp(
    title: 'ナビ試作',
    debugShowCheckedModeBanner: false,
    theme: Km1Theme.light(),
    darkTheme: Km1Theme.dark(),
    themeMode: ThemeMode.system,
    locale: const Locale('ja', 'JP'),
    supportedLocales: const [Locale('ja', 'JP')],
    localizationsDelegates: GlobalMaterialLocalizations.delegates,
    home: const NaviHome(),
  );
}

class NaviHome extends ConsumerWidget {
  const NaviHome({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final b = ref.watch(bundleProvider);
    final st = ref.watch(naviProvider);
    final drive = ref.watch(driveProvider);
    final c = context.km1;
    if (b.hasError) {
      return Scaffold(
        body: Center(
          child: Padding(padding: const EdgeInsets.all(Km1Space.xxl), child: Text('道路データを読み込めませんでした（${b.error}）。アプリを入れ直してください。')),
        ),
      );
    }
    if (st == null) {
      return const Scaffold(
        body: Padding(padding: EdgeInsets.all(Km1Space.xxl), child: Km1Skeleton(lines: 5)),
      );
    }
    final panel = switch (st.screen) {
      Screen.search => SearchPanel(st: st),
      Screen.compare => ComparePanel(st: st),
      Screen.guide => drive != null ? DrivePanel(st: st, view: drive) : GuidePanel(st: st),
      Screen.arrive => ArrivePanel(st: st),
    };
    final w = MediaQuery.sizeOf(context).width;
    final head = AppBar(
      title: const Text('ナビ試作'),
      actions: [
        Padding(
          padding: const EdgeInsets.only(right: Km1Space.md),
          child: Km1Badge(st.area == 'sample' ? '架空データ' : '実データ（試験）', appearance: Km1BadgeAppearance.neutral),
        ),
      ],
    );
    if (w >= Km1Breakpoint.xl) {
      return Scaffold(
        appBar: head,
        body: Row(
          children: [
            Expanded(child: MapView(st: st)),
            Container(
              width: 460,
              decoration: BoxDecoration(
                border: Border(left: BorderSide(color: c.stroke)),
              ),
              child: panel,
            ),
          ],
        ),
      );
    }
    return Scaffold(
      appBar: head,
      body: Column(
        children: [
          SizedBox(
            height: MediaQuery.sizeOf(context).height * (st.screen == Screen.guide ? 0.45 : 0.36),
            child: MapView(st: st),
          ),
          Divider(height: 1, color: c.stroke),
          Expanded(child: panel),
        ],
      ),
    );
  }
}
