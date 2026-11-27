// 要件定義 v0.9 に書かれた「例」を、提案した係数で再現できるかを確かめる（D1 の根拠）
// 係数を変えてこのファイルが落ちたら、v0.9 の例と食い違ったということ。
import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_VEHICLE, DEFAULT_OPTIONS, planRoutes, PARAMS } from '../engine/index.js';
import { fork, W, route, via, metersFor } from './helpers.js';

const V = DEFAULT_VEHICLE;
const opts = (o = {}) => ({ ...DEFAULT_OPTIONS, ...o });
const WIDE = { widths: W(9.0), roadClass: 'national' };
const recommendedVia = (g, o) => via(route(planRoutes(g, ['A', 'B'], V, opts(o)), 'recommended'));

/**
 * 上の道: 広い道 + 最後に 1 km の「問題の区間」、下の道: 広い道だけ。
 * 上の道が saveMin 分早い。
 */
function shortcut(saveMin, problem, totalMin = 10) {
  const upTotal = metersFor(totalMin);
  const downTotal = metersFor(totalMin + saveMin);
  return fork({}, {}, {
    upLinks: [{ ...WIDE, lengthM: upTotal - 1000 }, { lengthM: 1000, ...problem }],
    downLinks: [{ ...WIDE, lengthM: downTotal / 2 }, { ...WIDE, lengthM: downTotal / 2 }],
  });
}
const L3_RESIDENTIAL = { widths: W(3.6), residential: true, roadClass: 'residential' }; // すれ違い困難な住宅街
const L4_RESIDENTIAL = { widths: W(2.2), residential: true, roadClass: 'residential' }; // 非常に狭い

// ---- §13 時間短縮価値 ------------------------------------------------------
test('§13 30 秒短縮 → 狭路へ入らない', () => {
  assert.equal(recommendedVia(shortcut(0.5, L3_RESIDENTIAL)), 'd');
});

test('§13 5 分短縮 → 条件次第（すれ違い困難 1 km なら入る、非常に狭い 1 km なら入らない）', () => {
  assert.equal(recommendedVia(shortcut(5, L3_RESIDENTIAL)), 'u');
  assert.equal(recommendedVia(shortcut(5, L4_RESIDENTIAL)), 'd');
});

test('§13 20 分短縮 → 狭路を含むルートも候補に出る（おすすめになる）', () => {
  assert.equal(recommendedVia(shortcut(20, L4_RESIDENTIAL)), 'u');
});

// ---- §12 生活道路抑制 ------------------------------------------------------
test('§12 幹線 25 分・住宅街ショートカット 23 分 → 道が狭ければ 25 分を推奨', () => {
  assert.equal(recommendedVia(shortcut(2, L3_RESIDENTIAL, 23)), 'd');
});

test('§12 同じ 2 分差でも、住宅街の道が広ければショートカットを推奨（道路条件によって変わる）', () => {
  assert.equal(recommendedVia(shortcut(2, { widths: W(5.5), residential: true, roadClass: 'residential' }, 23)), 'u');
});

// ---- §46 Safe Routing -----------------------------------------------------
test('§46 幅員不明の細街路より、情報が十分な主要道路を優先する', () => {
  const unknown = { widths: [], residential: true, roadClass: 'residential' };
  assert.equal(recommendedVia(shortcut(2, unknown)), 'd');
  // 同じ道でも幅員が分かっていて広ければ近道を使う
  assert.equal(recommendedVia(shortcut(2, { widths: W(7.0), roadClass: 'municipal' })), 'u');
});

// ---- §14.1 有料道路評価 ----------------------------------------------------
function tollFork(saveMin) {
  const free = metersFor(30);
  const tollM = metersFor(30 - saveMin);
  return fork({}, {}, {
    upLinks: [{ ...WIDE, lengthM: tollM / 2, tollRoad: true, toll: { cashYen: 1000, etcYen: 1000 } }, { ...WIDE, lengthM: tollM / 2, tollRoad: true }],
    downLinks: [{ ...WIDE, lengthM: free / 2 }, { ...WIDE, lengthM: free / 2 }],
  });
}

test('§14.1 5 分短縮 / 1,000 円 → 推奨度低（標準設定では有料を選ばない）', () => {
  assert.equal(recommendedVia(tollFork(5)), 'd');
});

test('§14.1 30 分短縮 / 1,000 円 → 推奨度高（有料を選ぶ）', () => {
  assert.equal(recommendedVia(tollFork(30 - 5)), 'u'); // 30 分 → 5 分で 25 分短縮
});

test('§47 有料道路の設定: 積極利用なら 5 分短縮でも使い、使用しないなら候補から外す', () => {
  assert.equal(recommendedVia(tollFork(5), { tollPolicy: 'active' }), 'u');
  for (const c of planRoutes(tollFork(25), ['A', 'B'], V, opts({ tollPolicy: 'never' })).candidates) assert.equal(via(c), 'd');
});

// ---- §10 右左折ペナルティの順位 --------------------------------------------
test('§10 直進 < 容易な左折 < 信号付き右折 < 信号なし右折 < 狭路への右左折 < 非常に鋭角な右左折', () => {
  const r = PARAMS.intersection.rank;
  const order = ['straight', 'easy-left', 'signal-right', 'unsignal-right', 'narrow-turn', 'very-sharp'];
  for (let i = 1; i < order.length; i++) assert.ok(r[order[i]] > r[order[i - 1]], `${order[i - 1]} < ${order[i]}`);
});

// ---- §16 走りやすさ★ -------------------------------------------------------
test('§16 広い道だけの経路は★5、狭い住宅街を含む経路は★が下がる', () => {
  const r = planRoutes(shortcut(5, L3_RESIDENTIAL), ['A', 'B'], V, opts());
  const viaU = r.candidates.find((c) => via(c) === 'u');
  const viaD = route(r, 'easy');
  assert.equal(viaD.stars, 5);
  assert.ok(viaU.stars < 5);
});
