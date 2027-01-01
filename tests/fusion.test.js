// データ融合（DEC-015）: JARTIC の規制・幅の上限下限・時間帯規制・信号の推定
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  RoadGraph, DEFAULT_VEHICLE, DEFAULT_OPTIONS, planRoutes, resolveWidthByClass, timeRuleActive, validateArea, PARAMS,
} from '../engine/index.js';
import {
  parseJartic, applyJartic, matchLine, projector, isAllDay, decodeCompactJartic, signalLogit, SIGNAL_WEIGHTS, evaluateSignals, parseLinkTable,
} from '../prep/fusion.js';
import { link, W, route } from './helpers.js';

const ORIGIN = [139.5, 35.5];
const P = projector(ORIGIN);
const toLonLat = ([x, y]) => [ORIGIN[0] + x / (111320 * Math.cos((ORIGIN[1] * Math.PI) / 180)), ORIGIN[1] + y / 111320];
const ll = (pts) => pts.map(toLonLat).map(([a, b]) => `${a} ${b}`).join(';');

/** 東西にのびる 2 本の道 A–B–C（ID: AB, BC）。JARTIC の行を足して試す */
function strip() {
  return {
    nodes: [{ id: 'A', x: 0, y: 0 }, { id: 'B', x: 100, y: 0 }, { id: 'C', x: 200, y: 0 }],
    links: [link('AB', 'A', 'B', { lengthM: 100, roadClass: 'residential' }), link('BC', 'B', 'C', { lengthM: 100, roadClass: 'residential' })],
  };
}
const HEAD = 'c12\tc13\tc14\tc17\tc21\tc24\tc34\tc35\tc36\tc37\tc38\tc39\tc40\tc43\tc44\tc45\tc46\tc47\tc52\tc53\tc54\tc55\tc56\tc133\tc138\tc139\tc154\tc155\tc157';
function row(o) {
  const cols = HEAD.split('\t');
  return cols.map((c) => o[c] ?? '').join('\t');
}
const jartic = (...rs) => `# test\n${HEAD}\n${rs.map(row).join('\n')}\n`;

test('JARTIC: 行を読み、時間帯と区間を取り出す', () => {
  const [r] = parseJartic(jartic({ c12: '11', c13: '2', c21: 'k1', c24: '139.5 35.5;139.501 35.5/139.6 35.6;139.601 35.6', c40: '2', c43: '0700', c44: '0900', c46: '1' }));
  assert.equal(r.kind, '一方通行');
  assert.equal(r.segments.length, 2);
  assert.deepEqual(r.windows, [{ from: '0700', to: '0900', weekday: null, vehicle: '1' }]);
  assert.equal(isAllDay(r.windows), false);
  assert.equal(isAllDay([{ from: '0000', to: '2400', weekday: null }]), true);
});

test('線の当てはめ: 向きと覆う割合が分かる', () => {
  const area = strip();
  const m = matchLine(area, [[190, 2], [110, 2]]);
  assert.equal(m.length, 1);
  assert.equal(m[0].link.id, 'BC');
  assert.equal(m[0].dir, 'r');
  assert.equal(matchLine(area, [[150, 30], [150, 90]]).length, 0, '直交する線や離れた線は当てはめない');
});

test('一方通行（終日）: 許される向きが from→to になるようにそろえる', () => {
  const area = strip();
  // 指定方向コード 2: 点は通行できる向き（C→B）に並ぶ
  const st = applyJartic(area, parseJartic(jartic({ c12: '11', c13: '2', c21: 'k', c24: ll([[195, 1], [105, 1]]), c40: '2', c43: '0000', c44: '2400', c46: '1' })), { origin: ORIGIN, date: '2026-10' });
  const bc = area.links.find((l) => l.id === 'BC');
  assert.equal(st.oneway, 1);
  assert.equal(bc.oneway, true);
  assert.equal(bc.from, 'C');
  assert.equal(bc.to, 'B');
  assert.equal(validateArea(area).ok, true);
});

test('特定の車種だけの通行止めは、全車には効かせず注意書きにする', () => {
  const area = strip();
  const st = applyJartic(area, parseJartic(jartic({ c12: '5', c13: '2', c21: 'k', c24: ll([[10, 0], [90, 0]]), c43: '0000', c44: '2400', c47: '100' })), { origin: ORIGIN, date: '2026-10' });
  const ab = area.links.find((l) => l.id === 'AB');
  assert.equal(st.closed, 0);
  assert.equal(ab.restrictions?.noEntry, undefined);
  assert.equal(ab.regulations[0].vehicleSpecific, true);
});

test('時間帯規制: 出発時刻を指定したときだけ効き、指定がなければ注意書き', () => {
  const area = strip();
  applyJartic(area, parseJartic(jartic(
    { c12: '5', c13: '2', c21: 'k1', c24: ll([[10, 0], [90, 0]]), c43: '0730', c44: '0900', c46: '1' },
  )), { origin: ORIGIN, date: '2026-10' });
  const ab = area.links.find((l) => l.id === 'AB');
  assert.equal(ab.timeRules[0].kind, 'closed');
  assert.equal(timeRuleActive(ab.timeRules[0], '08:00'), true);
  assert.equal(timeRuleActive(ab.timeRules[0], '09:00'), false);
  assert.equal(timeRuleActive({ windows: [{ from: '2200', to: '0600' }] }, '23:30'), true, '日をまたぐ時間帯');
  assert.equal(timeRuleActive({ windows: [{ from: '0700', to: '0900', weekday: '2' }] }, '08:00'), false, '曜日つきは断定しない');
  const g = new RoadGraph(area);
  const free = planRoutes(g, ['A', 'C'], DEFAULT_VEHICLE, DEFAULT_OPTIONS);
  assert.ok(route(free, 'recommended'), '出発時刻なし: 通れる');
  assert.match(route(free, 'recommended').caveats.join(' '), /時間帯・車種による規制 1 か所/);
  const rush = planRoutes(g, ['A', 'C'], DEFAULT_VEHICLE, { ...DEFAULT_OPTIONS, departAt: '08:00' });
  assert.equal(rush.ok, false, '8:00 出発: 通行止めで経路がない');
  assert.ok(rush.blocked.some((b) => /07:30–09:00 は車両通行止め/.test(b.text)));
});

test('時間帯の一方通行: 効いている時間は逆向きの弧を使わない', () => {
  const g = new RoadGraph({
    nodes: [{ id: 'A', x: 0, y: 0 }, { id: 'B', x: 100, y: 0 }, { id: 'u', x: 50, y: 400 }],
    links: [
      link('AB', 'A', 'B', { lengthM: 100, timeRules: [{ kind: 'oneway', allowed: 'r', windows: [{ from: '0700', to: '0900' }], label: '07:00–09:00 は一方通行' }] }),
      link('Au', 'A', 'u', { lengthM: 420 }), link('uB', 'u', 'B', { lengthM: 420 }),
    ],
  });
  const at = (t) => route(planRoutes(g, ['A', 'B'], DEFAULT_VEHICLE, { ...DEFAULT_OPTIONS, departAt: t }), 'recommended').nodeIds.join('>');
  assert.equal(at('10:00'), 'A>B');
  assert.equal(at('08:00'), 'A>u>B', 'A→B 向きは 7–9 時に通れない');
  const back = route(planRoutes(g, ['B', 'A'], DEFAULT_VEHICLE, { ...DEFAULT_OPTIONS, departAt: '08:00' }), 'recommended');
  assert.equal(back.nodeIds.join('>'), 'B>A', '許された向きは通れる');
});

test('幅の上限・下限: 区分の範囲を狭め、建物のすき間より広い観測は抑える', () => {
  const range = { widthRange: { minM: 2.0, maxM: 3.0, label: '3m未満' }, widths: [] };
  const plain = resolveWidthByClass({ ...range, roadClass: 'residential' }, 'compact', PARAMS);
  const bus = resolveWidthByClass({ ...range, roadClass: 'residential', widthBounds: { lowerM: 2.8, lowerSource: 'バス' } }, 'compact', PARAMS);
  assert.equal(plain.widthM, 2.0);
  assert.equal(bus.widthM, 2.8, 'バスが通るなら下限を上げる');
  assert.ok(bus.level <= plain.level);
  assert.match(bus.note, /下限 2.8 m/);
  const upper = resolveWidthByClass({ ...range, roadClass: 'residential', widthBounds: { upperM: 2.4, upperSource: '建物' } }, 'compact', PARAMS);
  assert.equal(upper.maxM, 2.4);
  const odd = resolveWidthByClass({ widths: W(9.0), roadClass: 'residential', widthBounds: { upperM: 5.0 } }, 'compact', PARAMS);
  assert.equal(odd.widthM, 5.0);
  assert.match(odd.note, /建物のすき間/);
  const conflictLow = resolveWidthByClass({ ...range, roadClass: 'residential', widthBounds: { lowerM: 3.5 } }, 'compact', PARAMS);
  assert.equal(conflictLow.widthM, 2.0, '範囲の外の下限は使わない（食い違いとして扱わず、元の範囲のまま）');
});

test('信号の推定: 一時停止は負、国道・県道どうしと横断歩道は正の手がかり', () => {
  const base = { legs: 4, major: 0, bus: false, stop: 0, crosswalk: 0, rowMax: 0, mapillary: null };
  const z0 = signalLogit(base);
  assert.ok(signalLogit({ ...base, stop: 1 }) < z0);
  assert.ok(signalLogit({ ...base, major: 2, crosswalk: 1 }) > z0 + SIGNAL_WEIGHTS.crosswalk);
  assert.ok(signalLogit({ ...base, mapillary: true }) > z0);
});

test('実データ（鶴ヶ峰）: OpenStreetMap の信号に対して推定が十分に当たる（重みの退行を防ぐ）', async () => {
  const { TSURUGAMINE_AREA: area } = await import('../data/tsurugamine-area.js');
  const ortho = parseLinkTable(fs.readFileSync(new URL('../data/real/tsurugamine-ortho-lines.tsv', import.meta.url), 'utf8'), ['legs', 'fracMax', 'fracMean', 'rowMax', 'cMax']);
  const ev = evaluateSignals(area, ortho);
  assert.ok(ev.positives >= 10);
  assert.ok(ev.auc >= 0.9, `AUC ${ev.auc}`);
  assert.equal(validateArea(area).ok, true);
  // 推定は観測（signal）と別に持ち、観測のある交差点には付けない
  assert.ok(area.nodes.some((n) => n.signalEstimate));
  assert.ok(area.nodes.every((n) => !(n.signal && n.signalEstimate)));
});

test('Mapillary: 車両用の信号の検出だけを近くの交差点に付ける', async () => {
  const { attachMapillarySignals } = await import('../prep/fusion.js');
  const area = { nodes: [{ id: 'A', x: 0, y: 0 }, { id: 'B', x: 100, y: 0 }], links: [] };
  const json = { data: [
    { id: '1', object_value: 'object--traffic-light--general-upright', geometry: { type: 'Point', coordinates: toLonLat([5, 5]) }, last_seen_at: 1767225600000 },
    { id: '2', object_value: 'object--traffic-light--pedestrians', geometry: { type: 'Point', coordinates: toLonLat([100, 3]) } },
    { id: '3', object_value: 'object--traffic-light--general-upright', geometry: { type: 'Point', coordinates: toLonLat([300, 0]) } },
  ] };
  const r = attachMapillarySignals(area, json, { origin: ORIGIN });
  assert.deepEqual(r, { features: 2, nodes: 1 });
  assert.equal(area.nodes[0].mapillarySignal, true);
  assert.equal(area.nodes[1].mapillarySignal, undefined, '歩行者用の信号は数えない');
});

test('圧縮した規制データ: 先頭の 0 が落ちた時刻も時間帯として読む（DEC-077）', () => {
  const read = (w, all = 1) => decodeCompactJartic({ meta: { base: [139, 35], scale: 100000 }, recs: [[5, '0,0;10,10', '', all, w, 0, 0, '']] })[0].windows;
  const night = read('2200-500');
  assert.equal(isAllDay(night), false, '22 時〜5 時は終日ではない');
  assert.deepEqual([night[0].from, night[0].to], ['2200', '0500']);
  assert.equal(timeRuleActive({ windows: night }, '23:00'), true);
  assert.equal(timeRuleActive({ windows: night }, '12:00'), false, '昼は通れる');
  assert.equal(read('700-900,1200-1700').length, 2, '片方だけを読まない');
  for (const w of ['0-2400', '0-0', '0000-2400', '0-2400w9', '']) assert.equal(isAllDay(read(w)), true, `${w || '空欄'} は終日`);
  assert.equal(timeRuleActive({ windows: read('730-830w1') }, '08:00'), true, '朝の通学路は、曜日が分からなくても避ける');
  assert.equal(timeRuleActive({ windows: read('900-1800w3') }, '12:00'), true, '日曜などの規制も、意味が確かめられるまで避ける（DEC-078）');
  assert.equal(isAllDay(read('0-2400w2')), false, '曜日つきの終日は、終日と言い切らない');
});

// ---- 走行中に規制の時間へ入る道（DEC-079）
test('出発のときは通れても、着くころに始まる規制の道は避ける', () => {
  const area = {
    meta: { id: 'late' },
    nodes: [{ id: 'A', x: 0, y: 0 }, { id: 'B', x: 3000, y: 0 }, { id: 'C', x: 3300, y: 0 }, { id: 'D', x: 3150, y: 300 }],
    links: [
      link('AB', 'A', 'B', { lengthM: 3000, speedKmh: 30 }),
      link('BC', 'B', 'C', { lengthM: 300, speedKmh: 30, timeRules: [{ kind: 'closed', windows: [{ from: '0800', to: '0900' }], label: '08:00–09:00 は歩行者用道路' }] }),
      link('BD', 'B', 'D', { lengthM: 340, speedKmh: 30 }), link('DC', 'D', 'C', { lengthM: 340, speedKmh: 30 }),
    ],
  };
  const g = new RoadGraph(area), go = (t, graph = g) => planRoutes(graph, ['A', 'C'], DEFAULT_VEHICLE, { ...DEFAULT_OPTIONS, departAt: t });
  const via = (t) => route(go(t), 'recommended').nodeIds.join('>');
  assert.equal(via('07:30'), 'A>B>C', '始まるまで十分あるなら通る');
  assert.equal(via('07:57'), 'A>B>D>C', '出発の時刻には通れても、着くころに始まっている');
  assert.equal(via('08:55'), 'A>B>D>C', '早く着くと、まだ終わっていない');
  assert.equal(via('09:00'), 'A>B>C');
  const only = new RoadGraph({ ...area, links: area.links.slice(0, 2) }), res = go('07:57', only);
  assert.equal(res.ok, false);
  assert.match(res.message, /規制で通れない道/);
});
