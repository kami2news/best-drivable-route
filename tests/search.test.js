// 名前で探す（app/search.js）
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { norm, loadSearchIndex, searchIndex } from '../app/search.js';

test('表記ゆれ: ヶ・ケ、カタカナ・ひらがな、ハイフン・空白・全角をそろえる', () => {
  assert.equal(norm('鶴ヶ峰'), norm('鶴ケ峰'));
  assert.equal(norm('セブン-イレブン'), norm('せぶんいれぶん'));
  assert.equal(norm('ＥＮＥＯＳ　二俣川'), norm('eneos二俣川'));
});

test('地域の索引: 店名＋町名、駅名、近い順', async () => {
  const fetchFn = async () => new Response(fs.readFileSync(new URL('../data/regions/yokohama-west-search.json.gz', import.meta.url)));
  const items = await loadSearchIndex('test', fetchFn);
  assert.ok(items.length > 10000);
  const near = { lon: 139.5455, lat: 35.4745 };
  const seven = searchIndex(items, 'セブンイレブン 鶴ヶ峰', near, 5);
  assert.ok(seven.length > 0 && seven.every((h) => /セブン/.test(h.name)));
  for (let i = 1; i < seven.length; i++) assert.ok(seven[i].distM >= seven[i - 1].distM - 1);
  assert.equal(searchIndex(items, '鶴ケ峰駅', near, 1)[0].sub.split('・')[0], '駅');
});

test('首都圏の索引: 「〇〇駅」で駅が先に出て、鉄道会社ごとの同じ駅は 1 つにまとまる（DEC-030）', async () => {
  const fetchFn = async () => new Response(fs.readFileSync(new URL('../data/regions/shutoken-search.json.gz', import.meta.url)));
  const items = await loadSearchIndex('test-shutoken', fetchFn);
  const near = { lon: 139.5455, lat: 35.4745 };
  for (const [q, name] of [['横浜駅', '横浜駅'], ['新宿駅', '新宿駅'], ['千葉駅', '千葉駅']]) {
    const hits = searchIndex(items, q, near, 5);
    assert.equal(hits[0].name, name);
    assert.equal(hits.filter((h) => h.name === name && h.distM === hits[0].distM).length, 1);
  }
});
