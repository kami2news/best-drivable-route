# 実データ（検証用）

出典：国土地理院（地理院タイル）、地物は © OpenStreetMap contributors（ODbL）、規制は JARTIC 交通規制情報（公益財団法人 日本道路交通情報センター）、道路の面は PLATEAU（国土交通省、CC BY 4.0）
- `tsurugamine-rdcl.txt`：道路中心線（ベクトルタイル提供実験 `experimental_rdcl`、z16）。横浜市旭区 鶴ヶ峰駅周辺 約 1.2 × 1.0 km（経度 139.5375〜139.5505、緯度 35.4700〜35.4790）、徒歩道を除く 820 区間。データの整備日は 2014〜2015 年。
- `tsurugamine-edge-widths.txt`：上の各区間について、地理院地図Vector（`optimal_bvmap-v1`、z16）の道路縁（`RdEdg`）から `prep/width-from-edges.js` と同じ方法で計算した幅員（20 パーセンタイル・中央値・被覆率）。被覆率 0.5 未満と、交差点付近を除くと測る部分が残らない短い区間は入っていない。

- `tsurugamine-poi.txt`：同じ範囲の地物（コンビニ・駅・役所・スーパーなど 107 件、名前のあるものだけ）。OpenFreeMap のベクトルタイル（OpenStreetMap、2026-11-22 版、z14 の poi 層）から。Overpass API はつながらなかった。タイルの端に寄せられた点は `prep/poi.js` で落とし、同じ名前で 80 m 以内のものは 1 つにまとめる。SHA-256 `c61724c9f3d2ef8d`。
- `tsurugamine-osm-signals.txt`：信号（交差点名つき）と一方通行の道（OpenStreetMap API 0.6 の map、2026-12-01）。信号は 25 m 以内のノードに付け（15 ノード、うち交差点名 9）、横断歩道の信号は交差点の 15 m 以内のものだけ使う。一方通行は道路中心線との突き合わせ（上下線が分かれた国道など）が要るので、まだ使っていない。SHA-256 `3045d29c3a75783b`。

### 2026-12-02 追加（データの融合、[docs/data-fusion.md](../../docs/data-fusion.md)）

- `tsurugamine-jartic.tsv`：JARTIC 交通規制情報（神奈川県、2026 年 10 月分、拡張版標準フォーマット k_2.1）のうち、規制場所の座標が範囲（少し広げた 139.5345〜139.5535、35.4680〜35.4810）にかかる 438 件と、使う列だけ。列名は説明書の項目番号（c12＝共通規制種別コード、c24＝規制場所の経度緯度 など）。JARTIC の利用規約では、数値データは著作権の対象外で自由に使える。SHA-256 `d01fff9cf2c4cfe1`。
- `tsurugamine-osm-bus-width.tsv`：OpenStreetMap API 0.6 の map（2026-12-02）から、バス路線（route=bus、47 系統）の道 42 本と、width・lanes などのタグのある道 27 本。SHA-256 `a1721ef085a854e9`。
- `tsurugamine-plateau-widths.tsv`：PLATEAU 横浜市 交通（道路）モデル LOD1（2024 年度版の MVT、z16）の道路の面から、リンクごとに計算した幅。SHA-256 `e070148e33298046`。
- `tsurugamine-building-gaps.tsv`：地理院地図Vector の建物（`BldA`、z16）から、リンクごとに計算した建物のすき間（幅の上限）。SHA-256 `f06d2a9c567c6f6d`。
- `tsurugamine-ortho-lines.tsv`：シームレス空中写真（z18）から、交差点ごとに計算した白線のスコア。SHA-256 `772b575deb5ecd35`。

この 3 つ（PLATEAU・建物・航空写真）は、`data/tsurugamine-area.js` のリンク・交差点の ID（l0…、n0…）で書いてある。道路網を作り直して ID が変わったら、計算し直す。

取得：2026-12-01、Claude in Chrome（利用者の Chrome）で上記タイルを読み、ブラウザ内で圧縮・計算してから作業環境へ移した（作業環境からは国土地理院に直接つながらないため）。ブラウザ側と作業環境側で SHA-256 の先頭 16 桁が一致することを確かめた（rdcl `4af65f41e528b645`、edge-widths `7e947c1e4f70bd94`）。

形式：`prep/gsi-rdcl.js` の冒頭のコメントを参照。変換は `rdclToArea()`、DB への取り込みは `npm run db`（エリア ID `tsurugamine`）。

注意：規制は JARTIC のうち当てはめられたものだけで、すべてではない。道路縁の幅は道路の全幅で、歩道や側溝を含むことがある（有効幅員ではない）。実際の案内には使えない。
