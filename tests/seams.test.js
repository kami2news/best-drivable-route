import test from 'node:test';
import assert from 'node:assert/strict';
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
