import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { timeWeak } from '../tools/road-verdict.mjs';

test('時間の根拠が弱い道だけ、理由を出す（DEC-066）', () => {
  const ok = { narrow: 0, noSurvey: 0.1, zeroDelay: 0, steep: 0 };
  assert.deepEqual(timeWeak(ok), []);
  assert.deepEqual(timeWeak({ ...ok, narrow: 0.2, steep: 0.6 }), ['狭い道が多い', '急な坂が多い']);
});

test('つながりに疑いのある区間は「要確認」になっている（DEC-066）', () => {
  const { rows } = JSON.parse(fs.readFileSync('data/eval/road-verdict-2027-01-01.json'));
  assert.equal(rows.length, 9497);
  assert.ok(rows.every((r) => (r[4] === '要確認') === !!r[6]));
});
