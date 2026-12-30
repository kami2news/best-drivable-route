// 前の形の区画ファイルを、小さい形式に書き換える（DEC-034）。使い方: node tools/pack-chunks.mjs
// 書いたものを読み戻し、省いた項目（classLevels・gsi.index）のほかが元と同じことを 1 つずつ確かめる
import fs from 'node:fs';
import zlib from 'node:zlib';
import assert from 'node:assert/strict';
import { readChunk, writeChunk } from './chunk-io.mjs';

let before = 0, after = 0, n = 0;
for (const kind of ['c', 'm']) for (const f of fs.readdirSync(`data/regions/shutoken/${kind}`)) {
  const file = `data/regions/shutoken/${kind}/${f}`, raw = fs.readFileSync(file), old = JSON.parse(zlib.gunzipSync(raw));
  before += raw.length;
  if (old.v !== 2) {
    writeChunk(file, old);
    const got = readChunk(file);
    for (const l of old.links) { delete l.classLevels; if (l.gsi) delete l.gsi.index; }
    assert.deepEqual(got.nodes, old.nodes); assert.deepEqual(got.links, old.links); assert.deepEqual(got.pois, old.pois ?? []);
    n++;
  }
  after += fs.statSync(file).size;
}
console.log(`書き換え ${n} 個、${(before / 1e6).toFixed(0)} MB → ${(after / 1e6).toFixed(0)} MB`);
