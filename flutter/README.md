# ナビ試作 — Flutter 版 / Flutter app

ナビ試作（Best Drivable Route）の Flutter 版。Android・iOS を主な対象にし、同じコードで Web・Windows・macOS にも出す（DEC-027）。デザインは [KM1](https://github.com/kami2news/km1-design-system)（`lib/km1/` に写して使う）。

## 中身 / Layout

```
lib/engine/      経路エンジン（engine/*.js を Dart に移したもの）。道路データと係数は JSON（Map）のまま扱う
  core.dart        車両・車幅と全長の区分・道路グラフ・曲がり方の分類
  scoring.dart     幅員の解決・狭路レベル・通行可否・Road Score・Intersection Score・報告の反映
  router.dart      A* の探索・候補の比較・推奨理由・案内の手順
lib/region/      都市圏の道路データ（data/regions/）を通信で読み、つないで経路を出す（app/loader.js などを移したもの、DEC-063）
lib/senyo/       専用マップ（関東）の部品（DEC-073）。画面へつなぐのは lib/ui/senyo_view.dart（DEC-074）
lib/state.dart   画面の状態（Riverpod）。目的地を探す → 条件と候補 → 案内中 → 到着
lib/ui/          地図（CustomPaint で道路網を描く）とパネル
assets/data/     data/ と engine/params.js から書き出した JSON（直接編集しない）
test/            エンジンの検証（tests/*.test.js を移したもの）、JavaScript 版との照合、画面の通し確認
```

## データとエンジンの正本 / Source of truth

係数・車種・道路データの正本は、リポジトリの `engine/params.js` と `data/`。直したら書き出し直す。

```powershell
node tools/export-flutter-data.mjs     # flutter/assets/data/ を作り直す
node tools/export-flutter-golden.mjs   # JavaScript 版の結果の見本（flutter/test/fixtures/js-golden.json）を作り直す
node tools/export-roadinfo-golden.mjs  # 道路の情報の見本（flutter/test/fixtures/roadinfo-golden.json）を作り直す
node tools/export-flutter-senyo.mjs    # 専用マップのスタイル（flutter/assets/map/）を作り直す
node tools/export-region-golden.mjs    # 都市圏の道路網と経路の見本（約 1 分。大きいのでリポジトリには入れない。flutter test の前に流す）
```

`flutter test` は、Dart のエンジンが見本と同じ候補・所要時間・距離・運転負荷・★・推奨理由・注意書き・案内の文を出すかを確かめる（いまは 32 件すべて一致）。

## 動かし方 / Run

```powershell
cd flutter
flutter pub get
flutter run                 # つないだ端末・エミュレーターで
flutter run -d chrome       # Web で
flutter test
```

## 専用マップの部品 / Map component

`SenyoMap`（`lib/senyo/senyo_map.dart`）。座標は `[経度, 緯度]`（度）、向きは北が 0 で時計回り。部品だけを見るには `flutter run -t tool/senyo_demo.dart`。

- `overlay`（経路・候補・除外・狭い道・目立たせる道・印）は、変わった項目だけを送る。**変えない項目には同じ List をそのまま渡す**。中身を書き換えず、新しい List を作って渡す
- `position` は `ValueNotifier`。位置が届くたびに値を替えるだけで、線は送り直さない
- 地図を動かすのは `SenyoMapController` の `fit` と `moveTo`。1 px が 3 m の縮尺は `senyoZoomFor(3, 緯度)` だが、走行中のスタイルではこの縮尺だと細い道が出ない。画面では、一般道は 0.9 m、高速道路は 3 m にしている
- `onUserMove` は人が指で動かしたときだけ呼ぶ。追従を止めるのに使う
- `onStatus` が `failed` になったら模式図に替える。開く前の失敗は部品の中では試し直さないので、1 分ほどあけて新しい `key` で作り直す
- 使えるのは `SenyoMap.supported` が true で、地点が関東の区画（`Regions` の `shutoken`）に入っているとき
- 地図を閉じ開きすると端末の中のサーバーも作り直すので、画面の切り替えで何度も作り直さない

## 進み具合 / Status

| 機能 | Flutter 版 |
|---|---|
| 経路エンジン（通行可否・狭路レベル・負荷・A*・候補・推奨理由・案内・報告の反映） | ○（JavaScript 版と一致） |
| 画面：エリアの切り替え（サンプル市・鶴ヶ峰）、施設名で探す、地図で選ぶ、経由地 5 か所 | ○ |
| 画面：車種と寸法、道路の条件、候補の比較、除外した区間、狭路の色分け | ○ |
| 画面：案内（案内地点ごとに進める試走）、到着、道路の報告（端末に保存して自分の経路に反映） | ○ |
| 道路の詳しい情報（DEC-031）：地図の道路を押して見る・通る道路（区間ごとの説明）・案内中の「いま走っている道路」 | ○（`lib/roadinfo.dart`。JavaScript 版と一致を `test/roadinfo_test.dart` で確認） |
| 都市圏で、GPS で現在地を追う案内・音声・経路から外れたときの探し直し・試走（DEC-066） | ○（`lib/guide/`。案内と声の文はページ版と一致を確認。実機では未確認） |
| 実際の地図（専用マップ、関東） | ○（`lib/senyo/`・`lib/ui/senyo_view.dart`、DEC-073・074。関東の外と、読めないときは模式図。実機では未確認） |
| 交差点拡大図 | 次の段階（`app/live.html` から移す） |
| 都市圏の道路データ（`data/regions/` の区画）の読み込み、今はない古い道を外す処理（DEC-052）、高速の差し替え、短い横道の印、冬期閉鎖、混雑 | ○（ページ版と一致を `test/region_test.dart` で確認。通信が必要、DEC-063） |
| 都市圏での行程の時刻・出る時刻と着く時刻・夜の運転の知らせ・回る順番の比べ（DEC-072） | ○（`lib/guide/plan.dart`。ページ版と一致を確認） |
| 計画のリンク（コピーと、貼って開く）、ほかの地図のリンク・座標の貼り付け（DEC-093） | ○（`lib/guide/share.dart`。ページ版と同じ形。リンクを押すとページ版が開く。アプリを直接開くことと、共有先としての受け取りは未対応） |
| 都市圏の地図を押して、寄る所・目的地・出発地を選ぶ（DEC-072） | ○（関東はいつでも。ほかの都市圏は、経路を出したあとの地図だけ） |
| 都市圏での寄る所 5 か所、サービスエリアの検索と上下線の選び分け（DEC-065） | ○（ページ版と一致を `test/region_test.dart` で確認） |
| 道路・車両 DB（`db/`） | 次の段階 |
