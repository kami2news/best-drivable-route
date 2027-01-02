// 道路網の値の点検・混雑の遅れ・起終点の付け方（DEC-033）
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { despike, checkWidths, widthSpeedCap, curveSpeed, crossingDelay, sanitizeLink, sanitizeNetwork } from '../prep/sanity.js';
import { applyTraffic, expresswayKey, isRestDay, periodAt, trafficKeys } from '../prep/traffic.js';
import { loadRegionChunks } from '../app/loader.js';
import { applyClosures, closedOn, closureKey } from '../prep/closures.js';
import { removeGone } from '../app/loader.js';
import { REGIONS } from '../app/regions.js';
import { closerTrip, needsWider, planTrip } from '../app/trip.js';
import { RoadGraph, DEFAULT_VEHICLE } from '../engine/index.js';
import { linkTimeS } from '../engine/scoring.js';

const SRC = '国土地理院 地理院地図Vector の道路縁から計算（20 パーセンタイル）';
const range = { minM: 3, maxM: 5.5 };
const link = (o = {}) => ({ id: 'a', from: 'p', to: 'q', name: '道', roadClass: 'prefectural', lengthM: 500, speedKmh: 40, widthRange: range, curveRadiusM: 5000, ...o });

test('幅の点検: 道路記号の太さは捨て、区分の上限を大きく超える幅は抑える', () => {
  assert.deepEqual(checkWidths([{ valueM: 10.04, source: SRC }], range), []);
  assert.equal(checkWidths([{ valueM: 8.3, source: SRC }], range)[0].valueM, 6.5);
  assert.equal(checkWidths([{ valueM: 8.3, source: SRC }], range)[0].rawM, 8.3);
  const ok = [{ valueM: 5.02, source: SRC }];
  assert.equal(checkWidths(ok, range), ok); // 区分の中なら 5 m でもそのまま
  const osm = [{ valueM: 10, source: 'OpenStreetMap' }];
  assert.equal(checkWidths(osm, range), osm);
});

test('幅の点検: 広い区分の道の、狭すぎる幅は下限まで上げる。狭い区分はそのまま（安全側）', () => {
  assert.equal(checkWidths([{ valueM: 2.24, source: SRC }], { minM: 19.5, maxM: null })[0].valueM, 19.5);
  assert.equal(checkWidths([{ valueM: 3, source: SRC }], { minM: 5.5, maxM: 13 })[0].rawM, 3);
  const w = [{ valueM: 2.2, source: SRC }];
  assert.equal(checkWidths(w, range), w);
});

test('通行止めの取り違え: 一方通行の逆向き・並行する歩道の規制は外し、住宅地の道と本当の通行止めは残す', () => {
  const reg = (...k) => k.map((kind) => ({ kind }));
  const no = (o) => !!sanitizeLink(link({ restrictions: { noEntry: true }, ...o })).restrictions.noEntry;
  assert.equal(no({ roadClass: 'national', oneway: true, regulations: reg('車両通行止め', '一方通行') }), false);
  assert.equal(no({ regulations: reg('自転車及び歩行者用道路'), sources: { ref: 'OSM' } }), false);
  assert.equal(no({ regulations: reg('車両通行止め'), sources: { name: 'OSM' } }), true);
  assert.equal(no({ roadClass: 'residential', regulations: reg('歩行者用道路'), sources: { name: 'OSM' } }), true);
});

test('形: 1 点だけ飛び出して戻る所を直し、ふつうの曲がり・ヘアピンは残す', () => {
  assert.deepEqual(despike([[0, 0], [0, 40], [0, 10], [0, -50]].map(([x, y]) => [x, y])), [[0, 0], [0, -50]]);
  assert.equal(despike([[0, 0], [10, 30], [20, 32], [30, 0]]), null);
});

test('速さ: 規制の速さを使い、狭い幅・きついカーブで落とす', () => {
  assert.equal(sanitizeLink(link({ roadClass: 'national', speedLimitKmh: 60, widths: [{ valueM: 6, source: 'x' }] })).speedKmh, 60);
  assert.equal(widthSpeedCap(link({ widths: [{ valueM: 2.8 }] })), 15);
  assert.equal(widthSpeedCap(link({ widths: [{ valueM: 3.6 }], oneway: true })), Infinity);
  assert.ok(curveSpeed(link({ curveRadiusM: 15, lengthM: 100 }), 40) < 28);
  assert.equal(curveSpeed(link(), 40), 40);
});

test('踏切: 近くの点は 1 か所とみて待ちを足し、開かずの踏切は長めにする', () => {
  assert.equal(crossingDelay(link({ levelCrossings: [[139.9, 35.7], [139.9001, 35.7001]] })), 30);
  assert.equal(crossingDelay(link({ levelCrossings: [[139.5460, 35.4745]] })), 90);
  assert.equal(linkTimeS({ lengthM: 100, speedKmh: 36, delayS: 30, trafficS: 5 }), 45);
});

test('信号: 35 m 以内でつながる信号は待ち時間を分け合う', () => {
  const nodes = new Map([['p', { id: 'p', signal: true }], ['q', { id: 'q', signal: true }], ['r', { id: 'r', signal: true }]]);
  sanitizeNetwork(nodes, new Map([['a', link({ lengthM: 20 })], ['b', link({ id: 'b', from: 'q', to: 'r', lengthM: 200 })]]));
  assert.equal(nodes.get('p').signalShare, 0.5);
  assert.equal(nodes.get('r').signalShare, undefined);
});

test('混雑: 路線の見出し・高速の名前の対応・時間帯', () => {
  assert.deepEqual(trafficKeys({ roadClass: 'national', ref: '国道409号・410号' }), ['n409', 'n410', '*n']);
  assert.deepEqual(trafficKeys({ roadClass: 'prefectural', ref: '都道311号' }), ['p311', '*p']);
  assert.deepEqual(trafficKeys({ roadClass: 'residential', ref: '' }), ['*p']);
  assert.deepEqual(trafficKeys({ roadClass: 'expressway', name: '高速道路の連絡路', ramp: true }), []);
  for (const [a, b] of [['高速３号渋谷線', '首都高速3号渋谷線'], ['高速神奈川１号横羽線', '首都高速神奈川1号横羽線'], ['一般国道４０９号（アクアライン）', '東京湾アクアライン'], ['一般国道４６８号（圏央道）', '首都圏中央連絡自動車道'], ['中央自動車道富士吉田線', '中央自動車道']]) assert.equal(expresswayKey(a), expresswayKey(b), b);
  assert.notEqual(expresswayKey('新東名高速道路'), expresswayKey('東名高速道路'));
  assert.equal(periodAt(new Date(2026, 11, 28, 8)), 'peak');
  assert.equal(periodAt(new Date(2026, 11, 28, 12)), 'day');
  assert.equal(periodAt(new Date(2026, 11, 28, 22)), 'free');
  assert.equal(periodAt(new Date(2026, 11, 27, 12)), 'day'); // 日曜の日中（DEC-037）
  assert.equal(periodAt(new Date(2026, 11, 27, 7)), 'free');
});

const fetchFn = async (u) => { try { return new Response(fs.readFileSync(new URL(u))); } catch { return new Response('', { status: 404 }); } };
async function trip(a, b, traffic, opt = {}) {
  const P = [a, b].map(([lon, lat]) => ({ lon, lat })), net = await loadRegionChunks(P, { fetchFn, base: new URL('../', import.meta.url).href, ...opt });
  net.graph = new RoadGraph(net.area);
  return { net, P, go: (t) => planTrip(net, P[0], P[1], DEFAULT_VEHICLE, {}, { traffic: t }), first: planTrip(net, P[0], P[1], DEFAULT_VEHICLE, {}, { traffic }) };
}
const best = (t) => t.res.candidates.find((c) => c.id === 'fast');

test('実データ: 車で入れない路地の奥を選ばず、経路が見つかる（向島→立石）', async () => {
  const t = await trip([139.8165, 35.7215], [139.8480, 35.7385], 'free');
  assert.equal(t.first.res.ok, true);
});

test('実データ: 近くの幹線（箱根新道）を使う。混雑は空いている＜昼間＜朝夕で、戻すと元に戻る', async () => {
  const t = await trip([139.1055, 35.2330], [139.0260, 35.1920], 'free');
  assert.equal(t.first.res.ok, true);
  assert.ok(best(t.first).arcs.some((a) => /箱根新道/.test(a.link.name)));
  const u = await trip([139.9855, 35.7018], [140.0205, 35.6910], 'free'), [f, d, p, f2] = ['free', 'day', 'peak', 'free'].map((k) => best(u.go(k)).timeS);
  assert.ok(f < d && d < p, `${f} ${d} ${p}`);
  assert.equal(f2, f);
  assert.ok(best(u.go('peak')).caveats.some((c) => c.includes('ふだんの混雑の見込み')));
  assert.equal(applyTraffic(u.net.area, u.net.origin, null, 'peak'), 0);
});

test('実データ（関東、DEC-034）: いろは坂を上って下りられる。国道 299 号で飯能から秩父へ遠回りせずに行ける', async () => {
  const up = await trip([139.6190, 36.7475], [139.4920, 36.7400], 'free'), f = best(up.first);
  assert.ok(f.arcs.some((a) => /第二いろは坂/.test(a.link.name)) && f.distanceM < 24000, `${f.distanceM}`);
  const down = await trip([139.4920, 36.7400], [139.6190, 36.7475], 'free');
  assert.ok(best(down.first).arcs.some((a) => /第一いろは坂/.test(a.link.name)));
  assert.ok(best(down.first).arcs.every((a) => !/第二いろは坂/.test(a.link.name)));
  const c = await trip([139.3190, 35.8505], [139.0850, 35.9905], 'free');
  assert.ok(best(c.first).distanceM < 40000);
});

test('冬期閉鎖: 日付で閉まる・開く。次の季節は同じ月日で代え、推定と伝える', () => {
  const it = { name: '峠', from: '2026-12-25T12', to: '2027-04-23T12', source: '県', at: [139, 36], ids: ['x'] };
  assert.equal(closedOn(it, new Date('2026-12-25T11:59:00+09:00')), null);
  assert.deepEqual(closedOn(it, new Date('2026-12-25T12:00:00+09:00')), { label: '12/25〜4/23 冬期閉鎖', until: '4/23', estimated: false });
  assert.equal(closedOn(it, new Date('2027-07-01T00:00:00+09:00')), null);
  assert.equal(closedOn({ ...it, kind: 'closed' }, new Date('2026-12-26T00:00:00+09:00')).label, '12/25〜4/23 通行止め');
  assert.equal(closedOn({ ...it, kind: 'closed' }, new Date('2027-07-01T00:00:00+09:00')).estimated, true); // 期限を過ぎても閉めておく（DEC-090）
  assert.equal(closedOn(it, new Date('2028-02-01T00:00:00+09:00')).estimated, true);
  const links = new Map([['x~1', { id: 'x~1' }], ['y', { id: 'y' }]]);
  assert.equal(applyClosures(links, { checkedOn: '2026-12-30', items: [it] }, new Date('2027-01-10T00:00:00+09:00')).length, 1);
  assert.ok(links.get('x~1').restrictions.noEntry && !links.get('y').restrictions);
});

test('冬期閉鎖: 日付を変えると閉まっている所の印が変わる（DEC-090）', () => {
  const t = [JSON.parse(fs.readFileSync(new URL('../data/regions/kansai-closures.json', import.meta.url)))], k = (d) => closureKey(t, new Date(d));
  assert.equal(k('2027-01-15T10:00:00+09:00'), k('2027-01-16T12:00:00+09:00'));
  assert.notEqual(k('2027-01-15T10:00:00+09:00'), k('2027-08-15T10:00:00+09:00'));
});

test('実データ: 閉鎖で道が限られる集落にも着く。範囲の端で道路データがなければ、そう伝える（DEC-090）', async () => {
  const pts = [{ lon: 136.3705, lat: 35.3606 }, { lon: 136.4473, lat: 35.2529 }], date = new Date('2027-01-15T10:00:00+09:00');
  const net = await loadRegionChunks(pts, { fetchFn, base: new URL('../', import.meta.url).href, date, wide: true });
  net.graph = new RoadGraph(net.area);
  const r = planTrip(net, ...pts, DEFAULT_VEHICLE, {}, { traffic: 'free' });
  assert.ok(r.res.ok && r.snap.to < 400, `${r.snap.to}`);
  await assert.rejects(loadRegionChunks([{ lon: 136.4893, lat: 35.4919 }, { lon: 136.49, lat: 35.5146 }], { fetchFn, base: new URL('../', import.meta.url).href }), /道路データがありません/);
});

test('実データ: 閉鎖の周りで離れた道に着くときは、さらに広く読む。境目ではもう片方の都市圏でも試す（DEC-091）', async () => {
  const date = new Date('2027-01-15T10:00:00+09:00'), go = async (a, b, wide) => {
    const pts = [{ lon: a[1], lat: a[0] }, { lon: b[1], lat: b[0] }], net = await loadRegionChunks(pts, { fetchFn, base: new URL('../', import.meta.url).href, date, wide });
    net.graph = new RoadGraph(net.area); net.wide = wide;
    return { net, trip: planTrip(net, ...pts, DEFAULT_VEHICLE, {}, { traffic: 'free' }) };
  };
  for (const [a, b] of [[[35.2032, 136.3189], [35.2249, 136.3856]], [[38.8893, 140.7667], [38.8564, 140.7137]]]) {
    const one = await go(a, b, 1), two = await go(a, b, 2);
    assert.ok(needsWider(one.net, one.trip) && !needsWider(two.net, two.trip));
    assert.ok(closerTrip(one.trip, two.trip) && Math.max(two.trip.snap.from, two.trip.snap.to) < 500);
  }
});

test('広く読んだ結果は、両端の離れの合計で選ぶ。都市圏をまたぐときは 1 段まで（DEC-092）', () => {
  const t = (from, to, ok = true) => ({ res: { ok }, snap: { from, to }, closedAt: null }), net = { closures: [{}] };
  assert.ok(closerTrip(t(1280, 1166), t(1280, 121)) && !closerTrip(t(1280, 121), t(1280, 1166)));
  assert.ok(closerTrip(t(1, 1, false), t(5000, 5000)) && !closerTrip(t(5000, 5000), t(1, 1, false)));
  assert.ok(needsWider({ ...net, wide: 1 }, t(0, 1200)) && !needsWider({ ...net, wide: 2 }, t(0, 1200)));
  assert.ok(needsWider({ ...net, regions: ['a', 'b'] }, t(0, 1200)) && !needsWider({ ...net, regions: ['a', 'b'], wide: 1 }, t(0, 1200)));
});

test('冬期閉鎖の表: 奥琵琶湖パークウェイは閉まり、海津大崎の県道557号は閉めない（DEC-089）', () => {
  const { items } = JSON.parse(fs.readFileSync(new URL('../data/regions/kansai-closures.json', import.meta.url)));
  const on = (k, d) => items.some((i) => i.name.includes(k) && closedOn(i, new Date(d)));
  for (const k of ['県道512号', '県道513号']) assert.ok(on(k, '2027-01-15T12:00:00+09:00') && !on(k, '2026-08-15T12:00:00+09:00'), k);
  assert.ok(!items.some((i) => i.name.includes('県道557号')));
});

test('実データ: 渋峠は、冬は天狗山ゲートの手前まで、夏は峠まで（DEC-034）', async () => {
  const w = await trip([138.5965, 36.6225], [138.5344, 36.6664], 'free', { date: new Date('2026-12-30T10:00:00+09:00') });
  assert.match(w.first.closedAt.to.name, /292/);
  assert.ok(best(w.first).distanceM < 4000, `${best(w.first).distanceM}`);
  const s = await trip([138.5965, 36.6225], [138.5344, 36.6664], 'free', { date: new Date('2026-07-30T10:00:00+09:00') });
  assert.equal(s.first.closedAt, null);
  assert.ok(best(s.first).distanceM > 15000);
});

test('名前のない短い通行止め: 両端が同じ番号の県道に続いていれば外す。続いていなければ残す（DEC-037）', () => {
  const nodes = new Map(['a', 'b', 'c', 'd'].map((id, i) => [id, { id, x: i * 50, y: 0 }]));
  const L = (id, from, to, o = {}) => [id, link({ id, from, to, lengthM: 50, ...o })];
  const net = (ref2) => new Map([L('1', 'a', 'b', { ref: '都道2号' }), L('2', 'b', 'c', { name: '県道', restrictions: { noEntry: true } }), L('3', 'c', 'd', { ref: ref2 })]);
  const ok = net('都道2号'), ng = net('県道45号');
  sanitizeNetwork(nodes, ok); sanitizeNetwork(nodes, ng);
  assert.equal(ok.get('2').restrictions.noEntry, undefined);
  assert.equal(ng.get('2').restrictions.noEntry, true);
});

test('今はない道（DEC-047）: 表にある区間だけを道路網から外す', () => {
  const links = new Map([['a', { id: 'a' }], ['b', { id: 'b' }]]);
  assert.equal(removeGone(links, { ids: [['a', 139.5, 35.5], ['ない', 139, 35]] }), 1);
  assert.deepEqual([...links.keys()], ['b']);
  assert.equal(removeGone(links, null), 0);
});

test('今はない道の表: 6 都市圏にあり、番号が重ならず範囲の中で、高速の出入口がつながる道を含まない（DEC-047・052）', () => {
  const read = (f) => fs.readFileSync(new URL(`../data/regions/${f}`, import.meta.url));
  for (const r of REGIONS) {
    const t = JSON.parse(read(`${r.id}-gone.json`)), hw = JSON.parse(zlib.gunzipSync(read(`${r.id}-expressway.json.gz`))), [w, s, e, n] = JSON.parse(read(`${r.id}/index.json`)).bbox;
    assert.ok(t.ids.length > 10 && new Set(t.ids.map((v) => v[0])).size === t.ids.length, r.id);
    assert.ok(t.ids.every(([, x, y]) => x > w - 0.1 && x < e + 0.1 && y > s - 0.1 && y < n + 0.1), r.id);
    // 表は高速の差し替えより先に当てる。「ID~番号」は効かず、splits の道を外すと出入口が切れる
    assert.deepEqual(t.ids.filter(([id]) => id.includes('~') || id in hw.splits), [], r.id);
  }
});

test('Flutter 版に載せた道路データの範囲に、今はない道はない（DEC-052）', () => {
  const pts = JSON.parse(fs.readFileSync(new URL('../flutter/assets/data/tsurugamine-area.json', import.meta.url))).nodes;
  const gone = REGIONS.flatMap((r) => JSON.parse(fs.readFileSync(new URL(`../data/regions/${r.id}-gone.json`, import.meta.url))).ids);
  // アプリに入れた鶴ヶ峰のデータには removeGone を通さない。都市圏の区画は flutter/lib/region/ が通信で読み、そこで外す（DEC-063）
  assert.deepEqual(gone.filter(([, x, y]) => pts.some((n) => Math.hypot((n.lon - x) * 91000, (n.lat - y) * 111000) < 1000)), []);
});

test('最高速度: 一般道の 90 km/h 以上は、近くの高速の規制の取り違えとみて捨てる（国道296号、DEC-056）', () => {
  const L = (o) => ({ id: 'x', from: 'a', to: 'b', lengthM: 133, roadClass: 'national', speedKmh: 60, speedLimitKmh: 120, widths: [], ...o });
  const a = sanitizeLink(L({}));
  assert.equal(a.speedLimitKmh, undefined); assert.equal(a.speedKmh, 50);
  assert.equal(sanitizeLink(L({ speedLimitKmh: 80 })).speedLimitKmh, 80);
  assert.equal(sanitizeLink(L({ roadClass: 'expressway', speedKmh: 100 })).speedLimitKmh, 120);
});

test('祝日・振替休日・年末年始は、平日の朝夕の混雑にしない（DEC-060）', () => {
  assert.equal(periodAt(new Date(2027, 0, 1, 8, 55)), 'free'); // 元日（金）
  const rest = (y) => { const out = []; for (let d = new Date(y, 0, 1); d.getFullYear() === y; d = new Date(y, d.getMonth(), d.getDate() + 1)) if (![0, 6].includes(d.getDay()) && isRestDay(d)) out.push(`${d.getMonth() + 1}/${d.getDate()}`); return out.join(' '); };
  assert.equal(rest(2026), '1/1 1/2 1/12 2/11 2/23 3/20 4/29 5/4 5/5 5/6 7/20 8/11 9/21 9/22 9/23 10/12 11/3 11/23 12/29 12/30 12/31');
  assert.equal(rest(2027), '1/1 1/11 2/11 2/23 3/22 4/29 5/3 5/4 5/5 7/19 8/11 9/20 9/23 10/11 11/3 11/23 12/29 12/30 12/31');
});

test('車が通れない印の付いた道（OpenStreetMap の motor_vehicle=no など）を、足した道に含まない（DEC-081）', async () => {
  const { decodeExpressway } = await import('../prep/expressway.js'), C = 8;
  for (const r of REGIONS) {
    const url = (f) => new URL(`../data/${f}`, import.meta.url), D = decodeExpressway(JSON.parse(zlib.gunzipSync(fs.readFileSync(url(`regions/${r.id}-expressway.json.gz`)))));
    const N = D.nodes instanceof Map ? D.nodes : new Map(D.nodes.map((n) => [n.id, n])), [ox, oy] = JSON.parse(fs.readFileSync(url(`regions/${r.id}/index.json`))).origin, mx = 111320 * Math.cos((oy * Math.PI) / 180), cells = new Set();
    const walk = (p, f) => { for (let i = 1; i < p.length; i++) { const [a, b] = [p[i - 1], p[i]], m = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 4)); for (let k = 0; k <= m; k++) f(a[0] + ((b[0] - a[0]) * k) / m, a[1] + ((b[1] - a[1]) * k) / m); } };
    const num = (l) => `${l.ref ?? ''}`.match(/\d+/)?.[0];
    for (const w of JSON.parse(fs.readFileSync(url(`eval/noaccess-${r.id}.json`))).ways) if (w.tags.ref) walk(w.geom.map(([x, y]) => [(x - ox) * mx, (y - oy) * 111320]), (x, y) => { for (const q of w.tags.ref.split(';')) cells.add(`${q}|${Math.round(x / C)},${Math.round(y / C)}`); });
    const bad = D.links.filter((l) => {
      const a = N.get(l.from), b = N.get(l.to), q = num(l); if (!a || !b || !q || !/^(national|prefectural|major_local)$/.test(l.roadClass)) return false;
      let t = 0, n = 0; walk([[a.x, a.y], ...(l.shape ?? []), [b.x, b.y]], (x, y) => { t++; if (cells.has(`${q}|${Math.round(x / C)},${Math.round(y / C)}`)) n++; });
      return n > t * 0.8 && l.lengthM > 60;
    });
    assert.deepEqual(bad.map((l) => `${l.ref} ${N.get(l.from).lat.toFixed(5)},${N.get(l.from).lon.toFixed(5)}`), [], r.id);
    // 番号のない足した道も、印の付いた線（3 m 以内・同じ向き）に 7 割より多く重ならない（DEC-083）
    const G = new Map(), K = 20;
    for (const w of JSON.parse(fs.readFileSync(url(`eval/noaccess-${r.id}.json`))).ways) if (w.block || (/^(trunk|primary|secondary|tertiary)/.test(w.tags.highway))) { const p = w.geom.map(([x, y]) => [(x - ox) * mx, (y - oy) * 111320]); for (let i = 1; i < p.length; i++) { const [u, v] = [p[i - 1], p[i]], m = Math.hypot(v[0] - u[0], v[1] - u[1]); if (m < 0.1) continue; const g = { u, m, c: [(v[0] - u[0]) / m, (v[1] - u[1]) / m], w }; for (let d = 0; ; d += 10) { const e = Math.min(d, m), k = `${Math.floor((u[0] + g.c[0] * e) / K)},${Math.floor((u[1] + g.c[1] * e) / K)}`; (G.get(k) ?? G.set(k, new Set()).get(k)).add(g); if (d >= m) break; } } }
    const over = D.links.filter((l) => {
      const a = N.get(l.from), b = N.get(l.to), q = num(l); if (!a || !b || !l.newRoad || q) return false;
      const p = [[a.x, a.y], ...(l.shape ?? []), [b.x, b.y]]; let t = 0, n = 0;
      for (let i = 1; i < p.length; i++) { const [u, v] = [p[i - 1], p[i]], m = Math.hypot(v[0] - u[0], v[1] - u[1]); if (m < 0.1) continue; const c = [(v[0] - u[0]) / m, (v[1] - u[1]) / m]; for (let d = 2; d < m; d += 5) { t++; const x = [u[0] + c[0] * d, u[1] + c[1] * d]; let hit = false; for (let gx = -1; gx < 2 && !hit; gx++) for (let gy = -1; gy < 2 && !hit; gy++) for (const g of G.get(`${Math.floor(x[0] / K) + gx},${Math.floor(x[1] / K) + gy}`) ?? []) { const f = Math.max(0, Math.min(g.m, (x[0] - g.u[0]) * g.c[0] + (x[1] - g.u[1]) * g.c[1])); if (Math.abs(g.c[0] * c[0] + g.c[1] * c[1]) > 0.9 && Math.hypot(g.u[0] + g.c[0] * f - x[0], g.u[1] + g.c[1] * f - x[1]) < 3) { hit = true; break; } } if (hit) n++; } }
      return n > t * 0.7 && l.lengthM > 8;
    });
    assert.deepEqual(over.map((l) => `${l.ref ?? ''}${l.name ?? ''} ${Math.round(l.lengthM)} m ${N.get(l.from).lat.toFixed(5)},${N.get(l.from).lon.toFixed(5)}`), [], r.id);
  }
});
