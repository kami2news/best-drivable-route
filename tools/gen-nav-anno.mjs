// 国土地理院「最適化ベクトルタイル」の標準地図風スタイル（std.json）から、注記（地名・施設名・道路番号）の層だけを取り出す。
// ナビ用の地図（app/navstyle.js）はこの層をそのまま使い、色だけ昼・夜で差し替える。
// 使い方: node tools/gen-nav-anno.mjs  → app/vendor/gsi/anno-layers.json
import fs from 'node:fs';
const url = 'https://gsi-cyberjapan.github.io/optimal_bvmap/style/std.json';
const std = await (await fetch(url)).json();
const anno = std.layers.filter((l) => l['source-layer'] === 'Anno');
fs.mkdirSync('app/vendor/gsi', { recursive: true });
fs.writeFileSync('app/vendor/gsi/anno-layers.json', JSON.stringify({ source: url, fetchedOn: new Date().toISOString().slice(0, 10), glyphs: std.glyphs, sprite: std.sprite, layers: anno }));
console.log(`注記の層 ${anno.length} 個`);
