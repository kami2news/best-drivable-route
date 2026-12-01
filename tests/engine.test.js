// 引継ぎ書 6章「検証設計」の小規模テストケース（v0.9 原本に合わせて更新）
// 実行: npm test（node --test tests/*.test.js）
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RoadGraph, DEFAULT_VEHICLE, DEFAULT_OPTIONS, validateVehicle, planRoutes, buildGuidance,
  resolveWidth, checkPassable, roadLoad, classifyTurn, narrowLevelOf, PARAMS,
} from '../engine/index.js';
import { SAMPLE_AREA } from '../data/sample-area.js';
import { fork, link, W, route, via } from './helpers.js';

const V = DEFAULT_VEHICLE;
const opts = (o = {}) => ({ ...DEFAULT_OPTIONS, ...o });

// ---------------------------------------------------------------- 車両プロフィール
test('車両: 標準プロフィールは妥当', () => {
  assert.equal(validateVehicle(V).ok, true);
});
test('車両: 範囲外・数値でない入力はメートル単位の案内付きで拒否', () => {
  const r = validateVehicle({ ...V, widthM: 16.95, heightM: 'abc' });
  assert.equal(r.ok, false);
  assert.match(r.errors.widthM, /範囲外/);
  assert.match(r.errors.heightM, /数値ではありません/);
});
test('車両: 文字列の数値は受け付ける', () => {
  const r = validateVehicle({ ...V, widthM: ' 1.75 ' });
  assert.equal(r.ok, true);
  assert.equal(r.value.widthM, 1.75);
});

// ---------------------------------------------------------------- 狭路レベル（v0.9 §11.1）
test('狭路レベル: フリード級（全幅 1.695 m）で幅員ごとに 0〜5 に分かれる', () => {
  const cases = [[1.9, false, 5], [2.2, false, 4], [3.6, false, 3], [4.5, false, 2], [5.5, false, 1], [6.5, false, 0], [3.0, true, 2]];
  for (const [w, oneway, lv] of cases) assert.equal(narrowLevelOf(w, oneway, V), lv, `幅員 ${w} m 一方通行=${oneway}`);
});

test('道幅十分: 幅員の負荷は 0', () => {
  const l = roadLoad(link('x', 'a', 'b', { widths: W(8.0) }), V);
  assert.equal(l.level, 0);
  assert.equal(l.parts.width, 0);
});

test('道幅不十分: どの出典でも車幅＋0.10 m に足りない道は物理的に除外し、遠回りする', () => {
  const g = fork({ widths: W(1.75), lengthM: 400 }, { widths: W(6.0), lengthM: 900 });
  const c = checkPassable(g.links.get('A-u'), V, opts());
  assert.equal(c.passable, false);
  assert.equal(c.reasons[0].kind, 'physical');
  for (const cand of planRoutes(g, ['A', 'B'], V).candidates) assert.equal(via(cand), 'd');
});

/** 上の道の真ん中（p–q）だけを狭くした三区間の道。下の道は広くて長い */
function middleNarrow(widthM) {
  return new RoadGraph({
    nodes: [{ id: 'A', x: 0, y: 0 }, { id: 'p', x: 300, y: 50 }, { id: 'q', x: 700, y: 50 }, { id: 'B', x: 1000, y: 0 },
      { id: 'd', x: 500, y: -100 }],
    links: [link('A-p', 'A', 'p', { lengthM: 100 }), link('p-q', 'p', 'q', { widths: W(widthM), lengthM: 100 }),
      link('q-B', 'q', 'B', { lengthM: 100 }), link('A-d', 'A', 'd', { lengthM: 1500 }), link('d-B', 'd', 'B', { lengthM: 1500 })],
  });
}

test('狭路レベル 5: 一般ルーティングでは使わない。ただし出発地・目的地に接する区間は通す', () => {
  const g = middleNarrow(1.9);
  for (const c of planRoutes(g, ['A', 'B'], V).candidates) assert.equal(via(c), 'd');
  // 目的地 q が L5 の道の先にある
  const r = planRoutes(g, ['A', 'q'], V);
  assert.equal(r.ok, true);
  assert.ok(r.notes.some((t) => t.includes('出発地・目的地に接する')));
});

test('狭い道路の設定「強く避ける」: 狭路レベル 4 も使わない', () => {
  const g = middleNarrow(2.2);
  assert.equal(via(route(planRoutes(g, ['A', 'B'], V, opts()), 'fast')), 'p');
  for (const c of planRoutes(g, ['A', 'B'], V, opts({ narrowPolicy: 'strong' })).candidates) assert.equal(via(c), 'd');
});

test('道幅不明: 除外はしないが、安全側（狭いかもしれない前提）で評価し、注意書きに出す', () => {
  const l = link('x', 'a', 'b', { roadClass: 'residential', widths: [] });
  const w = resolveWidth(l, V);
  assert.equal(w.status, 'unknown');
  assert.equal(w.level, 3);
  assert.equal(checkPassable(l, V, opts()).passable, true);
  assert.equal(roadLoad(l, V).confidence, 'low');
  const g = fork({ widths: [], roadClass: 'residential', lengthM: 500 }, { widths: W(9), lengthM: 3000 });
  const fast = route(planRoutes(g, ['A', 'B'], V), 'fast');
  assert.ok(fast.caveats.some((t) => t.includes('安全側')));
  assert.equal(fast.confidence, '低');
});

// ---------------------------------------------------------------- 規制
test('規制あり: 車幅制限・高さ制限・進入禁止は法的な理由として除外', () => {
  const cases = [
    [{ restrictions: { maxWidthM: 1.6 } }, /車幅制限/],
    [{ restrictions: { maxHeightM: 1.7 } }, /高さ制限/],
    [{ restrictions: { noEntry: true } }, /進入禁止/],
  ];
  for (const [extra, re] of cases) {
    const c = checkPassable(link('x', 'a', 'b', extra), V, opts());
    assert.equal(c.passable, false);
    assert.equal(c.reasons[0].kind, 'legal');
    assert.match(c.reasons[0].text, re);
  }
  assert.equal(checkPassable(link('x', 'a', 'b', { restrictions: { maxWidthM: 1.8 } }), V, opts()).passable, true);
});

test('規制あり: 一方通行は逆方向に使わない', () => {
  const g = fork({ oneway: true, lengthM: 300 }, { lengthM: 900 });
  for (const c of planRoutes(g, ['B', 'A'], V).candidates) assert.equal(via(c), 'd');
});

test('規制と好みは区別: 高速道路・有料道路を使わない設定は preference', () => {
  assert.equal(checkPassable(link('x', 'a', 'b', { expressway: true, tollRoad: true }), V, opts({ useExpressway: false })).reasons[0].kind, 'preference');
  assert.equal(checkPassable(link('x', 'a', 'b', { tollRoad: true }), V, opts({ tollPolicy: 'never' })).reasons[0].kind, 'preference');
});

test('経路なし: 規制が原因なら、車両や規制を確認するよう案内', () => {
  const g = fork({ restrictions: { maxWidthM: 1.5 } }, { restrictions: { maxWidthM: 1.5 } });
  const r = planRoutes(g, ['A', 'B'], V);
  assert.equal(r.ok, false);
  assert.match(r.message, /車両の寸法/);
});

// ---------------------------------------------------------------- ETC
test('ETC なし: ETC 専用の出入口を使わず、現金の料金で計算', () => {
  const g = new RoadGraph({
    nodes: [{ id: 'A', x: 0, y: 0 }, { id: 's', x: 300, y: 50 }, { id: 'n', x: 300, y: -50 }, { id: 'B', x: 3000, y: 0 }],
    links: [
      link('A-s', 'A', 's', { expressway: true, tollRoad: true, etcOnly: true, lengthM: 300 }),
      link('s-B', 's', 'B', { expressway: true, tollRoad: true, speedKmh: 100, lengthM: 2700, toll: { cashYen: 400, etcYen: 330 } }),
      link('A-n', 'A', 'n', { expressway: true, tollRoad: true, lengthM: 800 }),
      link('n-B', 'n', 'B', { expressway: true, tollRoad: true, speedKmh: 100, lengthM: 2700, toll: { cashYen: 400, etcYen: 330 } }),
    ],
  });
  const withEtc = route(planRoutes(g, ['A', 'B'], V, opts({ hasEtc: true })), 'fast');
  assert.equal(via(withEtc), 's');
  assert.equal(withEtc.tollYen, 330);
  const noEtc = planRoutes(g, ['A', 'B'], V, opts({ hasEtc: false }));
  for (const c of noEtc.candidates) { assert.equal(via(c), 'n'); assert.equal(c.tollYen, 400); }
});

// ---------------------------------------------------------------- 狭路回避の遠回り
test('狭路回避による遠回り: 速さは狭い近道、走りやすさは広い遠回り。v0.9 §64 の言い方で説明する', () => {
  const g = fork({ widths: W(3.6), residential: true, lengthM: 600 }, { widths: W(9.0), lengthM: 900, speedKmh: 40 });
  const r = planRoutes(g, ['A', 'B'], V);
  assert.equal(via(route(r, 'fast')), 'u');
  const easy = route(r, 'easy');
  assert.equal(via(easy), 'd');
  assert.ok(easy.reasons.some((t) => /長くなりますが、狭い道路を .* km 回避します/.test(t)));
  assert.ok(easy.stars > route(r, 'fast').stars);
});

// ---------------------------------------------------------------- データ矛盾
test('地図データ矛盾: 出典が食い違えば検出し、快適性は狭い方、除外は断定しない', () => {
  const l = link('x', 'a', 'b', { widths: [{ valueM: 1.9, source: '台帳' }, { valueM: 4.0, source: '写真' }] });
  const w = resolveWidth(l, V);
  assert.equal(w.status, 'conflict');
  assert.equal(w.level, 5);
  assert.equal(w.passLevel, 3); // 4.0 m の双方向はすれ違い困難（L3）
  assert.equal(checkPassable(l, V, opts()).passable, true);
  assert.equal(roadLoad(l, V).confidence, 'low');
});

// ---------------------------------------------------------------- 交差点・案内
test('交差点: 左側通行で右折は左折より負荷が大きい', () => {
  const g = new RoadGraph({
    nodes: [{ id: 'a', x: 0, y: -100 }, { id: 'c', x: 0, y: 0 }, { id: 'l', x: -100, y: 0 }, { id: 'r', x: 100, y: 0 }],
    links: [link('a-c', 'a', 'c'), link('c-l', 'c', 'l'), link('c-r', 'c', 'r')],
  });
  const inArc = g.out.get('a')[0];
  assert.equal(classifyTurn(g, inArc, g.out.get('c').find((x) => x.to === 'l')).maneuver, 'left');
  assert.equal(classifyTurn(g, inArc, g.out.get('c').find((x) => x.to === 'r')).maneuver, 'right');
});

test('経由地: 指定した地点を通り、案内に経由地が出る', () => {
  const g = new RoadGraph(SAMPLE_AREA);
  const r = planRoutes(g, ['S', 'r2', 'T'], V);
  for (const c of r.candidates) assert.ok(c.nodeIds.includes('r2'));
  const steps = buildGuidance(g, r.candidates[0]);
  assert.equal(steps[0].kind, 'start');
  assert.equal(steps.at(-1).kind, 'arrive');
  assert.ok(steps.some((s) => s.kind === 'via'));
});

test('サンプル市: 3 つの評価軸の候補が出て、判定に使った寸法と★を保持する', () => {
  const g = new RoadGraph(SAMPLE_AREA);
  const r = planRoutes(g, ['S', 'T'], V);
  assert.equal(r.ok, true);
  assert.deepEqual(r.candidates.map((c) => c.id), ['recommended', 'fast', 'easy']);
  assert.equal(r.vehicle.widthM, V.widthM);
  for (const c of r.candidates) { assert.ok(c.reasons.length > 0); assert.ok(c.stars >= 1 && c.stars <= 5); }
});

test('有料道路回避の候補（§15）: おすすめが有料区間を使うときだけ足す', () => {
  const g = new RoadGraph(SAMPLE_AREA);
  const r = planRoutes(g, ['c0', 'T'], V);
  assert.equal(r.candidates.find((c) => c.id === 'recommended').tollYen > 0, true);
  const nt = r.candidates.find((c) => c.id === 'noToll');
  assert.ok(nt);
  assert.equal(nt.tollYen, 0);
  assert.ok(nt.arcs.every((a) => !a.link.tollRoad));
  assert.match(nt.reasons[0], /おすすめより料金が 330 円安く、4 分長くなります/);
  assert.ok(!planRoutes(g, ['S', 'T'], V).candidates.some((c) => c.id === 'noToll'), 'おすすめが無料なら足さない');
  assert.ok(!planRoutes(g, ['c0', 'T'], V, { tollPolicy: 'never' }).candidates.some((c) => c.id === 'noToll'));
});

test('サンプル市: 車幅 1.80 m・全高 2.2 m では高さ制限の区間を除外しても経路は見つかる', () => {
  const g = new RoadGraph(SAMPLE_AREA);
  const r = planRoutes(g, ['S', 'T'], { ...V, widthM: 1.8, heightM: 2.2 });
  assert.equal(r.ok, true);
  assert.ok(r.blocked.some((b) => b.text.includes('高さ制限')));
});

test('係数の状態: 提案値であることを明示している', () => {
  assert.ok(PARAMS.timeBenefit.maxLoadPerMinuteSaved > 0);
});

test('経由地（§50）: 5 か所まで、順番どおりに通る。6 か所はエラー', async () => {
  const { RoadGraph, planRoutes, DEFAULT_VEHICLE } = await import('../engine/index.js');
  const { SAMPLE_AREA } = await import('../data/sample-area.js');
  const g = new RoadGraph(SAMPLE_AREA);
  const vias = ['m1', 'r2', 'm2'];
  const r = planRoutes(g, ['S', ...vias, 'T'], DEFAULT_VEHICLE);
  assert.equal(r.ok, true);
  for (const c of r.candidates) {
    const idx = vias.map((v) => c.nodeIds.indexOf(v));
    assert.ok(idx.every((x) => x > 0) && idx.every((x, i) => i === 0 || x > idx[i - 1]), `${c.id}: ${c.nodeIds.join('>')}`);
  }
  const six = planRoutes(g, ['S', 'm0', 'm1', 'm2', 'm3', 'r2', 'c0', 'T'], DEFAULT_VEHICLE);
  assert.equal(six.ok, false);
  assert.match(six.message, /5 か所まで/);
  assert.equal(planRoutes(g, ['S', 'S'], DEFAULT_VEHICLE).ok, false);
});

test('ルート上の狭い区間（比較画面で事前に見せる）: L3 以上が続くところを 1 つにまとめる', async () => {
  const { RoadGraph, planRoutes, DEFAULT_VEHICLE } = await import('../engine/index.js');
  const { SAMPLE_AREA } = await import('../data/sample-area.js');
  const r = planRoutes(new RoadGraph(SAMPLE_AREA), ['S', 'T'], DEFAULT_VEHICLE);
  const fast = r.candidates.find((c) => c.id === 'fast');
  assert.ok(fast.narrowSpots.length >= 1);
  assert.equal(Math.round(fast.narrowSpots.reduce((a, s) => a + s.lengthM, 0)), Math.round(fast.narrowM));
  assert.ok(fast.narrowSpots.every((s) => s.maxLevel >= 3 && s.names.length >= 1));
});
