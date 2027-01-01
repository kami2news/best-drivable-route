import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { readChunk } from '../tools/chunk-io.mjs';
import { osmOneways, jarticOneways } from '../prep/osm-dir.js';

const gz = (f) => JSON.parse(gunzipSync(fs.readFileSync(f)));

test('線の向きを、OpenStreetMap の一方通行と比べる。反対側の線と迷う所は数えない', () => {
  const way = (c) => { const w = []; w[5] = 1; w[9] = c; return w; }; // 東へ 200 m ほど。もう 1 本は北側 20 m を西へ
  const vote = osmOneways({ meta: { base: [0, 0], scale: 100000 }, ways: [way([0, 0, 200, 0]), way([200, 18, -200, 0])] }, [0, 0]);
  const [g, b] = vote([[0, 1], [200, 1]], 8); assert.ok(g > 190 && b === 0);
  const [g2, b2] = vote([[200, 1], [0, 1]], 8); assert.ok(g2 === 0 && b2 > 190);
  assert.deepEqual(vote([[0, 10], [200, 10]], 12), [0, 0]); // 2 本の真ん中
});

test('規制データの向き: コード 2 は点の並び、1 はその逆', () => {
  const rec = (dirCode) => [{ code: 11, dirCode, segments: [[[130, 33], [130.002, 33]]] }], line = [[0, 0], [180, 0]];
  assert.ok(jarticOneways(rec('2'), [130, 33])(line, 8)[0] > 170);
  assert.ok(jarticOneways(rec('1'), [130, 33])(line, 8)[1] > 170);
});

test('福岡・前橋の上下が分かれた国道は、左側通行の向きになっている（DEC-070）', () => {
  for (const [region, road, box] of [['fukuoka', '国道3号', [130.44, 33.55, 130.48, 33.59]], ['shutoken', '国道17号', [139.3, 36.15, 139.41, 36.21]]]) {
    const ix = JSON.parse(fs.readFileSync(`data/regions/${region}/index.json`)), n = 2 ** ix.z, X = (lon) => Math.floor(((lon + 180) / 360) * n), Y = (lat) => { const r = (lat * Math.PI) / 180; return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n); };
    const vote = osmOneways(gz(`data/regions/${region}-osmroads.json.gz`), ix.origin); let g = 0, b = 0; const seen = new Set();
    for (const k of ix.chunks) { const [x, y] = k.split('-').map(Number); if (x < X(box[0]) || x > X(box[2]) || y < Y(box[3]) || y > Y(box[1])) continue; const c = readChunk(`data/regions/${region}/c/${k}.json.gz`), nd = new Map(c.nodes.map((q) => [q.id, q])); for (const l of c.links) { if (!l.oneway || l.tollRoad || !`${l.ref}`.includes(road) || seen.has(l.id)) continue; seen.add(l.id); const A = nd.get(l.from), B = nd.get(l.to), v = vote([[A.x, A.y], ...(l.shape ?? []), [B.x, B.y]], 12); g += v[0]; b += v[1]; } }
    assert.ok(g > 3000, `${road} 比べた長さ ${g}`); assert.ok(b < g * 0.01, `${road} 逆 ${b}`);
  }
});
