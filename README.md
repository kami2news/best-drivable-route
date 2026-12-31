# ナビ試作（Best Drivable Route）

「普通乗用車で実際に走りやすい経路」（Best Drivable Route）を評価する日本向けカーナビの試作です。基準は [要件定義 v0.9](docs/requirements-v0.9.md)（原本）で、「ナビ開発｜詳細引継ぎ書」v1.0 と食い違うときは原本を優先します。

> **この試作の位置づけ**
> - 道路データは **架空の「サンプル市」** です。実在の道路・規制ではありません。
> - 評価の係数は **提案値 v3（ユーザー未承認）** です（`docs/score-spec-proposal.md`）。
> - 地図は模式図です。Google Maps などの API は使っていません（規約・費用が未確認のため）。

## 中身

```
engine/            経路エンジン（依存なしの JavaScript、ブラウザと Node.js の両方で動く）
  vehicle.js       車両プロフィール（標準＝フリード級、妥当性検査）
  params.js        評価の係数（提案値）— 変えるのはここだけ
  graph.js         道路グラフ、交差点での曲がり方の分類（左側通行）
  scoring.js       通行可否／Road Score／Intersection Score／幅員の不明・食い違いの扱い
  router.js        候補生成（おすすめ・速さ・走りやすさ）、推奨理由、案内の手順
  schema.js        道路データの形式チェック（docs/data-model.md）
  reports.js       ユーザー報告の検査・集計・自分の報告の反映（v0.9 §28）
prep/              データの下ごしらえ（道路縁から幅員を計算、国土地理院の道路中心線を道路網に変換、
                   OpenStreetMap の道路名・車線・一方通行の当てはめ（enrich.js）、標高タイルからの勾配（dem.js）とカーブの半径（curve.js）、
                   高速道路の差し替え（expressway.js））
data/sample-area.js  架空の検証用道路網
data/real/          実データ（国土地理院の道路中心線と道路縁からの幅員、OpenStreetMap の地物。鶴ヶ峰駅周辺）
data/tsurugamine-area.js  画面試作用に変換した道路網（node tools/gen-real-area.mjs で作り直す）
data/vehicles.js     日本車 27 項目の寸法（メーカー諸元、出典つき）
db/                schema.sql（道路・車両 DB の表）、store.mjs（読み書き）。npm run db で data/navi.sqlite を作る
app/               画面試作（KM1 準拠。検索（経由地 5 か所まで）→ 条件と候補 → 案内中 → 到着・道路の報告）
                   live.html が実地図版。roadinfo.js は道路の詳しい情報（道路を押したとき・通る道路・走行中の道路。DEC-031）
tests/             検証ケース、v0.9 の例の校正、データ形式、幅員計算、A* の検証、車種データ、車格の区分、DB、ユーザー報告、交差点・鮮度、実データ、1 ファイル版の構文、案内の目印（81 件）
tools/             1 ファイル化・画面の通し確認・アイコン抽出・車種ごとの狭路の境目の表
docs/              要件定義 v0.9（原本）、決定の記録、評価モデルの仕様案（N-04）、トレーサビリティ表（N-02）、
                   道路データモデル、データ調査表（N-03）、日本車の車幅調査、車格の区分と DB の設計
dist/navi-prototype.html  1 ファイルにまとめた画面試作（ダブルクリックで開ける）
```

## 動かし方

Node.js 22.5 以上（DB に組み込みの node:sqlite を使うため）。外部パッケージは不要です。GitHub Actions でも push のたびに `npm test` を実行します。

```bash
npm test                 # エンジンのテスト（node --test）
npm run db               # 道路・車両 DB（data/navi.sqlite）を作る／更新する
npm run build            # dist/navi-prototype.html を作り直す
npm run serve            # http://localhost:8080/app/ で開発用の画面を開く
python3 tools/smoke.py dist/navi-prototype.html shots/   # 画面の通し確認（Playwright が必要）
```

## 道路の詳しい情報（DEC-031）

- **地図の道路を押す**と、その区間の道路名・路線番号・種別・道幅（出典つき）・車線・最高速度・一方通行・規制・坂・カーブ・橋とトンネル・踏切と、車の大きさの 5 区分ごとの通りやすさを出します。案内中も押せます。
- **通る道路**（経路の候補の下）: 経路を同じ道路ごとの区間に分け、幅・車線・最高速度と、狭い所・規制・急な坂・急なカーブ・踏切をまとめます。押すと地図でその区間を示します。
- **案内中**: 走っている道路（名前・車線・幅・坂）と次に入る道路を下に出し、一覧に「通る道路」を出します。10 % 以上の坂は「この先の注意」に出ます。
- データは `tools/gen-metro-osm-roads.mjs`（OpenStreetMap の道路を取る）→ `tools/enrich-roads.mjs`（関東の区画に足す。標高タイルも取る）で作ります。画面試作用の鶴ヶ峰の道路網は `tools/enrich-area.mjs`。

## 高速道路の差し替えと経路の質（DEC-032）

- 高速道路・自動車専用道路は OpenStreetMap の線を使います（国土地理院の道路中心線は 2015 年版で、横浜北西線などがないため）。`node --max-old-space-size=8000 tools/gen-expressway.mjs` が `data/regions/shutoken-expressway.json.gz` を作り、読み込むときに重ねます。
- 料金は普通車の目安です（割引・時間帯別料金は入れていません）。係数は `engine/params.js` の `tollSystems`。
- 経路の質は `node tools/route-quality.mjs`（首都圏の 40 組を OSRM の経路と比べる）で確かめます。`--only 千葉駅-横浜駅 --detail` で 1 組の通る道を出します。

## 値の点検と混雑の見込み（DEC-033）

- 道幅・速さ・信号・踏切の値は、区画を読むときに `prep/sanity.js` が点検して直します（区画ファイルは書き換えません）。
- 混雑の見込みは、国土交通省「令和 3 年度 全国道路・街路交通情勢調査 一般交通量調査」（https://www.mlit.go.jp/road/census/r3/ ）を加工した表です。`node --max-old-space-size=8000 tools/gen-traffic.mjs <CSV と muni.json の場所>` で作り直します。市区町村の境界は国土数値情報（行政区域）を加工したものです。いまの渋滞ではありません。
- 出発地・目的地の付け方と経路の計算は `app/trip.js`（画面と道具で共通）です。
- `node tools/route-scan.mjs`（102 通りで不自然な所を拾う）、`node tools/time-check.mjs`（車載動画の時間と比べる）。どちらも `--traffic free|day|peak` で時間帯を変えられます。

## 関東全域のデータ（DEC-034）

`data/regions/shutoken/` は名前はそのままで、中身は関東 1 都 6 県です。区画は小さい形式（`prep/pack.js`）で、`tools/chunk-io.mjs` の `readChunk` で開きます。作り直す順番:

1. `tools/metro-area.mjs`（範囲を決める）→ `tools/gen-metro-osm.mjs --add`・`tools/gen-metro-osm-roads.mjs --add`（OpenStreetMap）→ `tools/gen-jartic.py`（規制）
2. `tools/build-metro.mjs --add --no-db`（区画を作る）→ `tools/enrich-roads.mjs --touched`（道路の情報と標高）
3. `tools/fix-oneway.mjs` → `tools/fix-joins.mjs`（一方通行とつながりの誤りを直す。それぞれ約 10 分。必ずこの順）
   - 続けて `tools/fix-seams.mjs`（国道・県道の数 m の切れ目をつなぐ、DEC-054）。`gen-expressway.mjs` を流したあとは `tools/fix-new-joins.mjs`（新しい道のつなぎ目、DEC-057）と `tools/fix-kinks.mjs`（つなぎ目の折れ、DEC-058）、`tools/mark-jogs.mjs`（まっすぐな道の途中の短い横道の印、DEC-059）
4. `tools/find-new-roads.mjs`（2015 年より後の一般道）→ `tools/gen-expressway.mjs` → `tools/gen-traffic.mjs` → `tools/gen-metro-search.mjs`
5. `tools/gen-closures.mjs`（冬期閉鎖。**毎年 10〜11 月に県の発表を見て、道具の中の表を書き換えて流す**）

`node tools/route-scan.mjs` は 102 通りです。メモリを使うので `--shard 0/6` のように分け、同時に 2 つまでにします。`--date 2027-07-01` で日付を変えられます。

## 6 つの都市圏と全国の高速道路（DEC-039）

使える範囲は**札幌・仙台・関東・名古屋・関西・福岡**の都市圏と、それをつなぐ全国の高速道路です。一覧は `app/regions.js`、範囲は `data/regions/coverage.js`、データは都市圏ごとに `data/regions/<id>/` と `data/regions/<id>-*` です。

- 都市圏の中は一般道まで、都市圏の外は高速道路（自動車専用道路）だけで経路を出します。となり合う名古屋と関西は一般道でもつながります。北海道と本州の間は道路がないので、理由を出して止めます。
- 都市圏をまたぐ経路は、出発地・目的地から 25 km の道と、方角の合う高速道路だけを読みます（`app/loader.js` の `loadAcross`）。

データを作る道具は、環境変数 `REGION`（`sapporo`・`sendai`・`shutoken`・`nagoya`・`kansai`・`fukuoka`）で都市圏を選びます。

1. `node tools/region-area.mjs <muni.json> <府の境界>`（範囲を決める。市区町村の一覧は道具の中）
2. `python3 tools/osm-extract.py <id> <地方の .osm.pbf>`（OpenStreetMap。https://download.openstreetmap.fr/extracts/asia/japan/ ）、`REGION=<id> python3 tools/gen-jartic.py …`（規制）、`REGION=<id> node tools/gsi-prefetch.mjs`（地理院タイルの先読み。間隔をあけて取る）
3. `tools/build-all.sh <id> <都道府県境> <交通量調査の場所>`（区画づくりから一方通行・抜け・高速・混雑まで。止まっても続きから）
4. `REGION=<id> node tools/gen-closures.mjs`（冬期閉鎖）、`REGION=<id> node tools/gen-road-signs.mjs`（標識）、`node tools/region-area.mjs …` をもう一度（使える印を付ける）
5. 全国の高速道路: `python3 tools/osm-extract.py japan …` → `node tools/gen-japan-expressway.mjs …` → `REGION=japan node tools/gen-traffic.mjs …` → `REGION=japan node tools/gen-road-signs.mjs`。探す索引は `node tools/gen-japan-search.mjs`

## エリアの判断基準（DEC-037）

「このエリアは大丈夫」と言えるかを、車載動画・実際の所要時間・エリア内の経路で判定します。決まりと使い方は [docs/verification.md](docs/verification.md)。道路データを作り直したら `tools/video-check.mjs`・`tools/area-pairs.mjs`・`tools/area-verdict.mjs` を流してください。

## 画面の流れ（要件 2・4.3）

1. **目的地を探す**：出発地（現在地）、目的地、経由地（任意）。目的地を選ぶまで「目的地に決定」は押せません。
2. **ルートの条件と候補**（必ず通る）：車両の寸法、高速道路・有料道路・ETC を確認・変更。条件を変えると候補が薄くなり、**再計算するまで「案内開始」は押せません**。候補ごとに所要時間・距離・料金・運転負荷・データの確度・推奨理由・注意書きを表示し、条件で除外した区間も理由つきで見られます。
3. **案内中**：次の案内（距離・曲がり方・道路名）、現在の道路名、市区町村、残りの距離、到着予定。位置は案内地点ごとに進める模擬です。
4. **到着**

## エンジンの考え方（v0.9 §8〜§16・§46）

- **通行可否と快適性を分ける**。規制（legal）・物理的な制限と狭路（physical）・設定による回避（preference）を区別して理由を残します。
- **狭路レベル 0〜5**（§11.1）で幅員と車幅を評価し、レベル 5 は一般ルーティングで使いません（出発地・目的地に接する区間だけ例外）。
- **データが不足しているときは安全側**（§46）。幅員不明の生活道路は「すれ違い困難かもしれない」とみなし、Confidence を Low にします。除外はしません。
- **右左折は §10 の順位どおり**に点を付けます（直進 < 容易な左折 < 信号付き右折 < 信号なし右折 < 狭路への右左折 < 非常に鋭角）。
- **Time Benefit**（§13）：1 分の短縮のために受け入れる負荷の上限（提案 2.0 点/分）から、おすすめの重みを決めます。v0.9 の例（30 秒・5 分・20 分、25 分 vs 23 分、1,000 円で 5 分・30 分）は `tests/calibration.test.js` で再現しています。
- 交差点の曲がり方を評価するため、有向リンクを状態にした A* で探索します（§44）。

## 進み具合（引継ぎ書 9章）

| 番号 | 状態 | 記録 |
|---|---|---|
| N-01 | 完了 | 要件定義 v0.9 の原本を受領・保存（`docs/requirements-v0.9.md`）。Codex の過去の作業は探さず新しく作る（DEC-005） |
| N-02 | 更新済み | `docs/traceability.md`（v0.9 の節ごと） |
| N-03 | 第 1 回調査 | `docs/data-survey.md`（候補ごとの利用条件、データの組み立て方の案、G1 の基準案） |
| N-04 | 提案 v2 | `docs/score-spec-proposal.md`、承認待ち |
| N-05 | 架空データで実施 | `tests/` |
| N-06 | 試作済 | `app/`（Web） |
| N-07・N-08 | 未着手 | — |

決めたことと未決は `docs/decisions.md` にまとめています。

エンジンを本番でどの言語・どこで動かすか（端末内／サーバー）はまだ決めていません。この試作の JavaScript は、ロジックを確かめるためのものです。

## 帰属

画面の部品・トークン・アイコンは KM1（MIT、A.Kamiya）。KM1 のアイコンのもとにした絵は Fluent System Icons（Microsoft、MIT）。`app/vendor/km1/` にライセンスを同梱しています。
