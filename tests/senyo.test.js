// 関東の専用マップ（DEC-068）: 使う範囲、層の名前、IC・JCT の名前
import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import zlib from 'node:zlib';
import { checkSenyo, wantSenyo, senyoStyle, senyoFont } from '../app/senyo.js'; import { placeNames } from '../app/exits.js';
const yokohama = { center: [139.535, 35.475], zoom: 13, now: false };
test('専用マップは関東に収まっているときだけ使う', () => {
  assert.equal(wantSenyo(yokohama), true);
  assert.equal(wantSenyo({ ...yokohama, center: [135.5, 34.7] }), false);
  assert.equal(wantSenyo({ ...yokohama, bounds: [130, 30, 145, 42], now: true }), false);
  assert.equal(wantSenyo({ ...yokohama, zoom: 6 }), false);
});
test('境目では、使い始めとやめる所をずらして、行き来で切り替わらない', () => {
  // 関東の西の端を東から西へ横切る。使っている間のほうが、外側まで使い続ける
  const last = (now) => { let x = 139.5; while (wantSenyo({ center: [x, 35.475], zoom: 13, now })) x -= 0.002; return x; };
  assert.ok(last(false) - last(true) > 0.015);
});
test('この画面が頼る層があり、重ねて描く層は外れている', () => {
  for (const dark of [false, true]) for (const driving of [false, true]) {
    const st = senyoStyle({ dark, driving }), ids = st.layers.map((l) => l.id);
    assert.equal(new Set(ids).size, ids.length);
    for (const id of ['route', 'signal', 'stop', 'crossing', 'isec', 'shield', 'route-shield']) assert.ok(!ids.includes(id), id);
    assert.ok(st.layers.every((l) => !l.source || st.sources[l.source]));
    assert.match(Object.values(st.sources).map((s) => s.attribution ?? '').join(), /国土地理院.*OpenStreetMap|OpenStreetMap.*国土地理院/s);
    if (!driving) for (const id of ['bldg', 'bldg-3d', 'road-name', 'poi-drive', 'poi-parking', 'poi-info']) assert.ok(ids.includes(id), id);
  }
  assert.deepEqual(senyoFont({ id: 'a', layout: { 'text-font': ['Noto Sans Bold'] } }).layout['text-font'], ['BIZ UDPGothic Bold']);
});
test('IC・JCT の名前は、上りと下りを 1 つにまとめる', () => {
  const list = placeNames(JSON.parse(zlib.gunzipSync(fs.readFileSync(new URL('../data/regions/japan-exits.json.gz', import.meta.url)))));
  assert.ok(list.length > 2000); assert.equal(list.filter((p) => p.name === '横浜町田IC').length, 1);
  assert.ok(list.every((p) => !/上り|下り/.test(p.name)));
});
test('専用マップの確認は、失敗でも、返事が来ないままでも、時間内に終わる', async () => {
  const list = Object.fromEntries(['base', 'roads', 'labels'].map((n) => [n, { dir: n }])), ok = async (u) => new Response(u.endsWith('.json') ? JSON.stringify(list) : 'x');
  await checkSenyo({ fetchFn: ok });
  await assert.rejects(checkSenyo({ fetchFn: async () => new Response('', { status: 503 }) }), /503/);
  await assert.rejects(checkSenyo({ ms: 30, fetchFn: () => new Promise(() => {}) }), /返事が来ません/);
  await assert.rejects(checkSenyo({ ms: 30, fetchFn: async (u) => (u.endsWith('.json') ? ok(u) : new Promise(() => {})) }), /返事が来ません/);
});
