// 都市圏の地理院タイル（道路中心線・道路縁）を先に取っておく（DEC-039）。使い方: REGION=<id> node tools/gsi-prefetch.mjs
// tools/build-metro.mjs と同じ取り置き先・名前。区画づくりと並行して流せる
import fs from 'node:fs';
import { F } from './region.mjs';
import { politeGet } from './gsi-fetch.mjs';
const D = '/tmp/metro/gsi/';
fs.mkdirSync(D, { recursive: true });
const have = new Set(fs.readdirSync(D)), seen = new Set(), todo = [];
for (const [x, y] of JSON.parse(fs.readFileSync(F('blocks.json'))).blocks) for (let i = -2; i <= 17; i++) for (let j = -2; j <= 17; j++) seen.add(`${x * 16 + i}/${y * 16 + j}`);
for (const t of seen) for (const [k, e] of [['experimental_rdcl', 'geojson'], ['optimal_bvmap-v1', 'pbf']]) { const f = `${k}_16_${t.replace('/', '_')}.${e}`; if (!have.has(f) && !have.has(f + '.404')) todo.push([`https://cyberjapandata.gsi.go.jp/xyz/${k}/16/${t}.${e}`, f]); }
console.log(`残り ${todo.length} / ${seen.size * 2}`);
let i = 0, ng = 0;
await Promise.all(Array.from({ length: 24 }, async () => {
  while (i < todo.length) {
    const [u, f] = todo[i++], { status, body } = await politeGet(u);
    if (status === 404) fs.writeFileSync(D + f + '.404', '');
    else if (body) { fs.writeFileSync(`${D}${f}.tmp`, body); fs.renameSync(`${D}${f}.tmp`, D + f); } else ng++;
    if (i % 5000 === 0) console.log(new Date().toISOString().slice(11, 19), `${i}/${todo.length}`);
  }
}));
console.log(`おわり（取れなかったもの ${ng}）`);
