import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { timeWeak } from '../tools/road-verdict.mjs';

test('時間の根拠が弱い道だけ、理由を出す（DEC-067）', () => {
  const ok = { narrow: 0, noSurvey: 0.1, zeroDelay: 0, steep: 0 };
  assert.deepEqual(timeWeak(ok), []);
  assert.deepEqual(timeWeak({ ...ok, narrow: 0.2, steep: 0.6 }), ['狭い道が多い', '急な坂が多い']);
});

test('つながりに疑いのある区間は「要確認」になっている（DEC-067）', () => {
  const { rows } = JSON.parse(fs.readFileSync('data/eval/road-verdict-2027-01-02.json'));
  assert.equal(rows.length, 9518);
  assert.ok(rows.every((r) => /^(要確認|回り道あり)$/.test(r[4]) === !!r[6]));
  // 回り道あり は、理由がすべて分かっている区間だけ（DEC-076）
  assert.ok(rows.filter((r) => r[4] === '回り道あり').every((r) => r[6].every((b) => /^(本物の一方通行|道幅|参照も同じ回り方|参照でも途切れている|通行止め)$/.test(b[6]))));
});
