import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { indexExits, nameExits } from '../app/exits.js';
import { subText, voiceFor } from '../app/guidance.js';

// 0.00001 度 ≒ 0.9〜1.1 m。138, 34 を原点に、北へ進んで左右に分かれる
const DATA = { base: [138, 34], scale: 1e5, names: ['四日市東IC', '竹橋JCT', '四日市・菰野', '北池袋', '霞が関', '5号池袋線', '都心環状線'], junctions: [[0, 0, 0], [5000, 0, 1]], dest: [[0, 0, -20, 40, 2], [5000, 0, 1, 40, 3, 5], [5000, 0, 0, 40, 4, 6]] };
const ex = indexExits(DATA), P = (x, y) => [138 + x / 1e5, 34 + y / 1e5];
const step = (o) => ({ kind: 'turn', maneuver: 'slight-left', where: '出口', highway: true, toRoad: '一般道', text: '出口を左方向', ...o });

test('出口に IC の名前と方面が付く（DEC-055）', () => {
  const st = step({ lines: [{ pts: [P(0, 0), P(-20, 40), P(-60, 90)], rivals: [[P(0, 0), P(0, 100)]] }] });
  assert.equal(nameExits([st], ex), 1);
  assert.equal(st.text, '四日市東IC出口を左方向');
  assert.equal(subText(st), '四日市・菰野方面');
  const far = voiceFor({ idx: 1, next: st, after: null, toNext: 1900, ahead: [] }, new Set(), 80);
  assert.equal(far, 'およそ1.9キロ先、四日市東インター出口を左方向です。四日市・菰野方面です');
});
test('本線の側に、出口の方面を付けない', () => {
  const st = step({ where: '分岐', lines: [{ pts: [P(0, 0), P(0, 100)], rivals: [[P(0, 0), P(-20, 40)]] }] });
  nameExits([st], ex);
  assert.equal(st.dest, null);
});
test('分かれ始めが近い所は、道の名前で見分ける（竹橋JCT）。名前がなければ付けない', () => {
  const lines = (name) => [{ pts: [P(5000, 0), P(5001, 40), P(5010, 100)], name, rivals: [[P(5000, 0), P(5000, 40), P(4990, 100)]] }];
  const a = step({ where: '分岐', lines: lines('5号池袋線') }), b = step({ where: '分岐', lines: lines('都心環状線') });
  nameExits([a, b], ex);
  assert.equal(a.text, '竹橋JCTを左方向'); assert.equal(a.dest, '北池袋'); assert.equal(b.dest, '霞が関');
});
test('分かれ目の直前の短い連絡路に、もう一方の道の方面が付いていても、進む道の方面にする（高針JCT）', () => {
  const e = indexExits({ base: [138, 34], scale: 1e5, names: ['伊勢湾岸道', '上社'], junctions: [], dest: [[0, 0, 0, 12, 0], [0, 12, 5, 30, 1]] });
  const near = { pts: [P(0, -90), P(0, 0)], m: 100, split: 0, rivals: [] }, tiny = { pts: [P(0, 0), P(0, 12)], m: 12, split: 0, rivals: [] }, next = { pts: [P(0, 12), P(5, 42)], m: 800, split: 1, rivals: [[P(0, 12), P(-5, 42)]] };
  const a = step({ where: '分岐', lines: [near, tiny, next] }), b = step({ where: '分岐', lines: [near, tiny, { ...next, pts: [P(0, 12), P(-20, 42)], rivals: [[P(0, 12), P(5, 42)]] }] });
  nameExits([a, b], e);
  assert.equal(a.dest, '上社'); assert.equal(b.dest, '伊勢湾岸道');
});
test('合うものがなければ、今までの案内のまま', () => {
  const st = step({ lines: [{ pts: [P(900, 0), P(900, 50)], rivals: [] }] });
  assert.equal(nameExits([st], ex), 0); assert.equal(st.text, '出口を左方向');
});
test('全国の表: 数と、名前の書き方', () => {
  const d = JSON.parse(gunzipSync(fs.readFileSync(new URL('../data/regions/japan-exits.json.gz', import.meta.url))));
  assert.ok(d.junctions.length > 6000 && d.dest.length > 8000);
  assert.ok(!d.junctions.some(([, , i]) => /ジャンクション|インターチェンジ/.test(d.names[i])));
  assert.ok(/OpenStreetMap/.test(d.source));
});
