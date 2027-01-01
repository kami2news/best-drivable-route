// 専用マップ（kami2news/navi-map）のスタイルと読み込みの部品を app/vendor/navi-map/ に写す（DEC-068）。直すときは navi-map を直してから、これを流す
// 使い方: node tools/sync-navi-map.mjs [navi-map の場所]
import fs from 'node:fs'; import path from 'node:path'; import { execFileSync } from 'node:child_process';
const from = path.resolve(process.argv[2] ?? '../navi-map'), to = new URL('../app/vendor/navi-map/', import.meta.url).pathname;
for (const f of ['style/style.mjs', 'style/tokens.mjs', 'web/parts.mjs', 'web/vendor/pmtiles.mjs']) { fs.mkdirSync(path.dirname(to + f), { recursive: true }); fs.copyFileSync(`${from}/${f}`, to + f); }
fs.writeFileSync(`${to}README.md`, `[navi-map](https://github.com/kami2news/navi-map) の ${execFileSync('git', ['-C', from, 'rev-parse', '--short', 'HEAD']).toString().trim()} から \`tools/sync-navi-map.mjs\` で写したもの。ここでは直さない。地図のデータ・書体・記号は navi-map の公開ページから読む。\`pmtiles.mjs\` は PMTiles（BSD-3-Clause、Protomaps LLC）。\n`);
