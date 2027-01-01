import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchData, errorText, NETWORK_MESSAGE } from '../app/net.js';

const waits = [1, 1, 1];
const seq = (...steps) => { const f = async () => { const s = steps[Math.min(f.n++, steps.length - 1)]; if (s instanceof Error) throw s; return s(); }; f.n = 0; return f; };
const ok = () => new Response('中身', { status: 200 }), lost = new TypeError('Failed to fetch');
const cut = () => new Response(new ReadableStream({ pull(c) { c.error(new TypeError('network error')); } }));

test('つながらない・途中で切れた・503 のあとで戻れば、読み直して中身を返す', async () => {
  const f = seq(lost, cut, () => new Response('', { status: 503 }), ok);
  assert.equal(await (await fetchData('x', { fetchFn: f, waits })).text(), '中身');
  assert.equal(f.n, 4);
});
test('戻らなければ、通信の失敗だと分かる日本語で止める（別の組み立て方に移らない）', async () => {
  const f = seq(lost);
  await assert.rejects(fetchData('x', { fetchFn: f, waits }), (e) => e.message === NETWORK_MESSAGE && e.fatal && e.network);
  assert.equal(f.n, 4);
});
test('404 は読み直さない', async () => {
  const f = seq(() => new Response('', { status: 404 }));
  assert.equal((await fetchData('x', { fetchFn: f, waits })).status, 404);
  assert.equal(f.n, 1);
});
test('ブラウザの英語の誤りは日本語にし、ほかの文はそのまま出す', () => {
  for (const t of ['Failed to fetch', 'NetworkError when attempting to fetch resource.', 'Load failed']) assert.equal(errorText(new TypeError(t)), NETWORK_MESSAGE);
  assert.equal(errorText(new Error('範囲が広すぎます。')), '範囲が広すぎます。');
});
