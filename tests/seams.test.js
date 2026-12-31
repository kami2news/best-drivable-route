import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { decodeExpressway } from '../prep/expressway.js';
import { findSeams, dressAs } from '../tools/fix-seams.mjs';

const R = (id, from, to, o = {}) => ({ id, from, to, lengthM: 100, roadClass: 'national', ref: '国道296号', name: '国道296号', widthRange: { minM: 5.5, label: '5.5m-13m未満' }, ...o });
const S = (id, from, to, o = {}) => ({ id, from, to, lengthM: 2.1, roadClass: 'residential', name: '市道', widthRange: { minM: 2, label: '3m未満' }, ...o });
const seams = (links) => findSeams(links, new Set(links.filter((l) => l.roadClass !== 'residential').map((l) => l.id)));

test('国道の途中の 2 m の市道は、となりの国道と同じ道としてつなぐ（DEC-054）', () => {
  const links = [R('a', 'A', 'B'), S('s', 'B', 'C'), R('b', 'C', 'D')], r = seams(links);
  assert.deepEqual(r.map((x) => x.ids), [['s']]);
  const d = dressAs(links[1], r[0].like);
  assert.equal(d.id, 's'); assert.equal(d.ref, '国道296号'); assert.equal(d.roadClass, 'national'); assert.equal(d.widthRange.minM, 5.5); assert.equal(d.lengthM, 2.1);
});
test('番号が違う道・15 m より長い市道・幹線で近くに行き着ける所は触らない', () => {
  assert.equal(seams([R('a', 'A', 'B'), S('s', 'B', 'C'), R('b', 'C', 'D', { ref: '国道51号' })]).length, 0);
  assert.equal(seams([R('a', 'A', 'B'), S('s', 'B', 'C', { lengthM: 20 }), R('b', 'C', 'D')]).length, 0);
  assert.equal(seams([R('a', 'A', 'B'), S('s', 'B', 'C'), R('b', 'C', 'D'), R('x', 'B', 'C', { ref: undefined, lengthM: 30 })]).length, 0);
});
test('上りと下りの一方通行の端が並んでいるだけの所はつながない', () => {
  assert.equal(seams([R('a', 'A', 'B', { oneway: true }), S('s', 'B', 'C'), R('b', 'D', 'C', { oneway: true })]).length, 0);
});

test('新しい道のつなぎ目: 国道422号 三田坂バイパスが、元の国道422号とつながっている（DEC-057）', () => {
  const D = decodeExpressway(JSON.parse(gunzipSync(fs.readFileSync(new URL('../data/regions/nagoya-expressway.json.gz', import.meta.url)))));
  const N = D.nodes instanceof Map ? D.nodes : new Map(D.nodes.map((n) => [n.id, n])), near = (id, lat, lon) => Math.hypot(N.get(id).lat - lat, N.get(id).lon - lon) < 2e-5;
  const l = D.links.find((x) => /422号/.test(x.ref ?? '') && [[x.from, x.to], [x.to, x.from]].some(([a, b]) => near(a, 34.79725, 136.13425) && near(b, 34.79767, 136.13161)));
  assert.ok(l && !l.oneway && l.roadClass === 'national' && l.lengthM > 240 && l.lengthM < 290);
  // トンネルの北の出口（34.81628,136.12195）から、旧道（幅 3〜5.5 m）へ外れずに国道へ戻る
  const e = D.links.find((x) => /422号/.test(x.ref ?? '') && [[x.from, x.to], [x.to, x.from]].some(([a, b]) => near(a, 34.81628, 136.12195) && near(b, 34.81798, 136.11797)));
  assert.ok(e && !e.oneway && e.roadClass === 'national' && e.lengthM > 370 && e.lengthM < 430);
});
