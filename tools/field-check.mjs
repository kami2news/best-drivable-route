// 現地での答え合わせに使う道のリスト（docs/field-check.md）を作る
// 区分と道路縁の幅の組み合わせが偏らないよう、区分ごと・幅の帯ごとに選ぶ。長さ 30 m 以上の区間だけ。
import fs from 'node:fs';
import { TSURUGAMINE_AREA as A } from '../data/tsurugamine-area.js';
const node = new Map(A.nodes.map((n) => [n.id, n]));
const bands = [[0, 2.5], [2.5, 3.5], [3.5, 4.5], [4.5, 6], [6, 99]];
const picked = [];
for (const rank of [1, 2, 3]) for (const [lo, hi] of bands) {
  const c = A.links.filter((l) => l.gsi?.rank === rank && l.lengthM >= 30 && l.widths?.length && l.widths[0].valueM >= lo && l.widths[0].valueM < hi)
    .sort((a, b) => b.lengthM - a.lengthM);
  picked.push(...c.slice(0, rank === 3 ? 1 : 2));
}
const rows = picked.slice(0, 24).map((l, i) => {
  const a = node.get(l.from), b = node.get(l.to);
  const lat = ((a.lat + b.lat) / 2).toFixed(5), lon = ((a.lon + b.lon) / 2).toFixed(5);
  return `| ${i + 1} | ${l.widthRange?.label ?? '—'} | ${l.widths[0].valueM.toFixed(2)} m | ${Math.round(l.lengthM)} m | [${lat}, ${lon}](https://maps.gsi.go.jp/#18/${lat}/${lon}/) |  |  |  |`;
});
const md = `# 現地での答え合わせ（鶴ヶ峰駅周辺）

目的：道路縁から計算した幅（道路の全幅）と、実際に車が使える幅（有効幅員）の関係を確かめ、狭い道の判定に使う幅の求め方を決める（G1）。

## 測り方

- 区間の**真ん中あたり**で、次の 2 つを測る（メジャーか、歩幅でおおよそでもよい）。
  1. **全幅**：道路の端から端（側溝のふた・路肩を含む。塀や生け垣の手前まで）
  2. **車が通れる幅**：側溝・電柱・常に止まっている車などを除いて、車が実際に通れる幅
- 歩道があれば「歩道あり」とメモする。写真を 1 枚撮っておくと後で確かめやすい（人や車のナンバーが写らないように）。
- 安全第一。交通量の多い道は無理に測らない。

## 測る道（${rows.length} か所）

位置は区間の中心（地理院地図が開く）。「区分」は国土地理院の幅員区分、「道路縁の幅」は計算した値（20 パーセンタイル）。

| No | 区分 | 道路縁の幅 | 長さ | 位置 | 全幅（測定） | 通れる幅（測定） | メモ |
|---|---|---:|---:|---|---|---|---|
${rows.join('\n')}

測ったら、この表に書き込んで送ってください（数字だけでも大丈夫です）。
`;
fs.writeFileSync(new URL('../docs/field-check.md', import.meta.url), md);
console.log(rows.length, 'rows');
