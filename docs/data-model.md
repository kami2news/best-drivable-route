# 道路データモデル（Road Graph）

状態：初版（2026-11-27）。v0.9 §26「独自道路 DB」の項目を、エンジンが読む形に決めたもの。
形式チェック：`engine/schema.js` の `validateArea()`。実データを変換したら、エンジンに入れる前に必ず通す。

## 基本の考え方

- **ノード**＝交差点・道路の端・施設の入口。**リンク**＝ノードとノードの間の道路区間。
- リンクは双方向が基本で、一方通行は `oneway: true`（from → to の向きだけ）。
- **値が分からないときは `null` にする**（推測で埋めない）。エンジンは `null` を「不明」として安全側で扱う（v0.9 §46）。
- **幅員は出典ごとに持つ**。出典どうしの食い違いを見つけるため、1 つにまとめない。
- **Road Score は保存しない**。係数を変えるたびに作り直すので、エンジンがその場で計算する。
- ただし**狭路レベルは車格 4 区分ごとに DB に前計算して溜める**（係数の版と組、DEC-010、`docs/db-design.md`）。リンクの `classLevels` に読み込んで使う。
- 単位はメートル・km/h・%・円。

## v0.9 §26 との対応

| v0.9 §26 | このモデル | 型・単位 | 備考 |
|---|---|---|---|
| road_id | `link.id` | 文字列 | 出典の ID とは別に振る。出典の ID は `sources` に残す |
| geometry | `from`・`to`（ノード）＋`shape` | ノードは `x`・`y` | P0 は架空の平面座標（m）。実データの座標系は P1 で決める（未決） |
| road_class | `roadClass` | 下の 8 種 | 幅員不明のときの安全側の推定だけに使い、機械的な優先には使わない（§8） |
| lane_count | `laneCount` | 整数 | 片側ではなく合計 |
| road_width | `widths[]` | `{valueM, source, date}` の配列 | 出典が複数なら全部 |
| effective_width | `effectiveWidthM` | m | あれば `widths` より優先して狭路レベルを決める |
| center_line | `centerLine` | true / false / null | |
| sidewalk | `sidewalk` | none / one-side / both / null | |
| speed_limit | `speedLimitKmh` | km/h | 規制速度。所要時間には別の `speedKmh`（実勢の推計）を使う |
| gradient | `gradePct` | % | 区間内の最大の勾配。上り下りは符号 |
| curvature | `curveRadiusM` | m | 区間内の最小の曲率半径。直線は大きな値（例 1000） |
| visibility | `visibility` | good / normal / poor / very-poor / null | §8 の 4 段階。交差点はノードにも持つ |
| intersection_complexity | `node.complexity` | simple / normal / complex / null | ノード側に持つ。complex は右左折に +0.5 点（v3） |
| （§9 右折レーン） | `node.rightTurnLane` | true / false / null | ある交差点の右折は 0.8 倍（v3）。何差路かはリンクの本数から数える（5 差路以上で +0.5 点） |
| residential_level | `residential` | true / false | 初版は 2 値。段階が必要になったら増やす |
| vehicle_restriction | `restrictions` | `{noEntry, maxWidthM, maxHeightM, maxLengthM}` | 法的な規制だけ。好みの回避は入れない |
| road_score | （保存しない） | — | エンジンが計算 |
| confidence | `confidence` | high / medium / low / null | null ならエンジンが幅員の状態から決める |
| updated_at | `widths[].date` ほか各出典の日付 | YYYY-MM-DD | 項目ごとに鮮度が違うため、出典ごとに持つ |

v0.9 §26 にない項目で持つもの：`name`（道路名、案内文用）、`lengthM`、`speedKmh`、`oneway`、`tollRoad`・`toll {cashYen, etcYen}`（区間ごとの固定額）・`tollSys`（料金の体系。`engine/params.js` の `tollSystems`、DEC-032）・`etcOnly`・`expressway`・`ramp`（高速道路の連絡路）、`verified`（実走で確認済み）。

読み込むときに付ける項目（DEC-033、区画ファイルにはない）：`delayS`（踏切の待ち時間の見込み、秒）・`trafficS`（混雑の遅れの見込み、秒。時間帯で変わる）・`widths[].rawM`（区分の上限で抑える前の幅）・`closureDoubt`（取り違えとみて外した通行止め）、交差点の `signalShare`（近くの信号と待ち時間を分け合う割合）。

データの融合（DEC-015）で足した項目：

| 項目 | 型 | 備考 |
|---|---|---|
| `widthRange` | `{minM, maxM, label}` | 幅員の区分（国土地理院の道路中心線など）。観測がないときだけ使う |
| `widthBounds` | `{upperM, upperSource, lowerM, lowerSource}` | 上限（建物のすき間）・下限（バス路線、車線数）。区分の範囲を狭め、建物のすき間より広い観測を抑える |
| `timeRules` | `[{kind: 'oneway' \| 'closed', allowed?: 'f' \| 'r', windows: [{from, to, weekday, vehicle}], label}]` | 時間帯の規制。出発時刻 `departAt` を指定したときだけ効く |
| `regulations` | `[{kind, source, date, windows, vehicleSpecific?}]` | 当てはめた規制の記録（JARTIC）。特定の車種だけのものは注意書き |
| `busRoute` | true | バス路線（OpenStreetMap） |

道路の詳しい情報（DEC-031）で足した項目：

| 項目 | 型 | 備考 |
|---|---|---|
| `name` | 文字列 | OpenStreetMap の道路名（例「八王子街道」）。なければ路線番号、それもなければ地理院の種別（「市道」など） |
| `ref` | 文字列 | 路線番号（「国道16号」「県道40号」「都道311号」、高速は「E1」など）。都道と県道は東京都の本土の外周（`data/regions/tokyo-mainland.json`）で呼び分ける |
| `laneCount` | 整数 | OpenStreetMap の車線数。上下線が分かれた道は両方の合計 |
| `speedLimitKmh` | km/h | JARTIC がない区間だけ OpenStreetMap の maxspeed で補う（`sources.speedLimit`） |
| `oneway` | true | JARTIC がない区間だけ OpenStreetMap で補う。区間の 80 % 以上が重なり、30 m 以上で、上下線が分かれた道・中央分離帯のある道ではないときだけ |
| `structure` | `'bridge'` / `'tunnel'` | 地理院の道路中心線の「状態」。なければ OpenStreetMap |
| `structureName` | 文字列 | 橋・トンネルの名前（OpenStreetMap）。道路名にはしない |
| `gradePct` | % | 国土地理院の標高タイル（DEM5A、なければ DEM10B）を 10 m ごとに引き、50 m の幅で見たいちばん急な所。始点→終点の向きの符号。橋・トンネルと 30 m 未満の区間は持たない |
| `curveRadiusM` | m | 道路の形から推定したいちばん小さい半径（前後 15 m の 3 点、両端 8 m は除く）。まっすぐは 5000 |
| `sources` | `{name, ref, lanes, speedLimit, oneway, structure, grade, curve}` | 項目ごとの出典（`OSM`・`JARTIC`・`GSI`・`DEM5A`・`DEM10B`・`shape`）。DB には `link_attr_observations` に出典・日付ごとに溜める |

## 道路種別（v0.9 §8 の 8 種）

| 値 | 意味 | 幅員不明のときにみなす狭路レベル |
|---|---|---|
| expressway | 高速道路 | 0 |
| motorway | 自動車専用道路 | 0 |
| national | 国道 | 1 |
| major_local | 主要地方道 | 1 |
| prefectural | 都道府県道 | 2 |
| municipal | 一般市道 | 3 |
| residential | 生活道路 | 3 |
| alley | 細街路 | 4 |

## ノードの項目

| 項目 | 型 | 備考 |
|---|---|---|
| `id` | 文字列 | |
| `x`・`y` | 数値 | 座標 |
| `name` | 文字列 / null | 交差点名。案内文（§18）に使う |
| `city` | 文字列 | 市区町村。案内中の表示（§17）に使う |
| `signal` | true / false / null | 信号の有無（観測） |
| `signalEstimate` | `{p, why[], source}` / なし | 信号の推定（DEC-015）。観測ではないので案内の数え上げには使わない |
| `regulationHints` | `{stop, crosswalk, turnBan}` | JARTIC の一時停止・横断歩道・指定方向外進行禁止の数 |
| `mapillarySignal` | true / なし | 路上写真の信号機の検出（Mapillary） |
| `visibility` | 上と同じ 4 段階 / null | 交差点の見通し |
| `complexity` | simple / normal / complex / null | 交差点の複雑さ |

## 区画ファイルの小さい形式（DEC-034）

`data/regions/shutoken/{c,m}/*.json.gz` は `v: 2`。同じ項目を列にまとめ、文字は辞書の番号、座標は差分で持つ（`prep/pack.js` の `packChunk` / `unpackChunk`）。車の大きさごとのレベル（`classLevels`）は区画に入れず、読むときに計算する。

| 項目 | 意味 |
|---|---|
| `link.sources.oneway` | 一方通行の出どころ。`JARTIC` のほか、`修正（両方向）`・`修正（向き）`・`修正（続きの区間から）`（`tools/fix-oneway.mjs`）、`修正（向きの照合）`（`tools/fix-direction.mjs`） 向きの照合のあとに残った食い違いを直した区間は `修正（行き止まり）`（`tools/fix-direction-ends.mjs`・`tools/main-ends.mjs`、DEC-072） |
| `link.id` が `brk#…` | 国道・県道の短い切れ目（70 m 以下）をつないだ道（`tools/fix-breaks.mjs`、DEC-072） |
| `link.newRoad` | 2015 年 11 月版の道路中心線になく、OpenStreetMap から足した一般道 |
| `link.seasonal` | 冬期閉鎖。名前・始まり・終わり（`data/regions/shutoken-closures.json`）。その日に閉まっていれば通さない |
