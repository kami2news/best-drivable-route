# 実データ（検証用）

出典：国土地理院（地理院タイル）、地物は © OpenStreetMap contributors（ODbL）
- `tsurugamine-rdcl.txt`：道路中心線（ベクトルタイル提供実験 `experimental_rdcl`、z16）。横浜市旭区 鶴ヶ峰駅周辺 約 1.2 × 1.0 km（経度 139.5375〜139.5505、緯度 35.4700〜35.4790）、徒歩道を除く 820 区間。データの整備日は 2014〜2015 年。
- `tsurugamine-edge-widths.txt`：上の各区間について、地理院地図Vector（`optimal_bvmap-v1`、z16）の道路縁（`RdEdg`）から `prep/width-from-edges.js` と同じ方法で計算した幅員（20 パーセンタイル・中央値・被覆率）。被覆率 0.5 未満と、交差点付近を除くと測る部分が残らない短い区間は入っていない。

- `tsurugamine-poi.txt`：同じ範囲の地物（コンビニ・駅・役所・スーパーなど 107 件、名前のあるものだけ）。OpenFreeMap のベクトルタイル（OpenStreetMap、2026-11-22 版、z14 の poi 層）から。Overpass API はつながらなかった。タイルの端に寄せられた点は `prep/poi.js` で落とし、同じ名前で 80 m 以内のものは 1 つにまとめる。SHA-256 `c61724c9f3d2ef8d`。

取得：2026-12-01、Claude in Chrome（利用者の Chrome）で上記タイルを読み、ブラウザ内で圧縮・計算してから作業環境へ移した（作業環境からは国土地理院に直接つながらないため）。ブラウザ側と作業環境側で SHA-256 の先頭 16 桁が一致することを確かめた（rdcl `4af65f41e528b645`、edge-widths `7e947c1e4f70bd94`）。

形式：`prep/gsi-rdcl.js` の冒頭のコメントを参照。変換は `rdclToArea()`、DB への取り込みは `npm run db`（エリア ID `tsurugamine`）。

注意：一方通行・規制・信号・速度は入っていない。道路縁の幅は道路の全幅で、歩道や側溝を含むことがある（有効幅員ではない）。実際の案内には使えない。
