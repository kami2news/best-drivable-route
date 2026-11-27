// テスト用の小さな道路網
import { RoadGraph } from '../engine/index.js';

export const W = (v) => [{ valueM: v, source: 'テスト', date: '2026-11-01' }];

/** 標準のリンク: 幅 6 m（フリード級で狭路レベル 1）、30 km/h、直線・平坦、道路台帳の値（Confidence medium） */
export const link = (id, from, to, extra = {}) => ({
  id, from, to, name: id, roadClass: 'municipal', lengthM: 1000, speedKmh: 30,
  widths: W(6.0), curveRadiusM: 1000, gradePct: 0, ...extra,
});

/**
 * 二股の道: A→B を「上の道（u 経由）」と「下の道（d 経由）」で結ぶ。
 * 分かれ方は浅く、どちらも直進扱い（右左折の負荷が入らない）。
 * up / down: 各枝の 2 本のリンクに共通で足す属性。lengthM は枝全体の長さ（半分ずつに分ける）。
 * upLinks / downLinks: 2 本を別々に指定したいとき [前半, 後半]
 */
export function fork(up = {}, down = {}, { upLinks, downLinks } = {}) {
  const half = (o) => ({ ...o, lengthM: (o.lengthM ?? 2000) / 2 });
  const [u1, u2] = upLinks || [half(up), half(up)];
  const [d1, d2] = downLinks || [half(down), half(down)];
  return new RoadGraph({
    nodes: [{ id: 'A', x: 0, y: 0 }, { id: 'u', x: 500, y: 100 }, { id: 'd', x: 500, y: -100 }, { id: 'B', x: 1000, y: 0 }],
    links: [link('A-u', 'A', 'u', u1), link('u-B', 'u', 'B', u2), link('A-d', 'A', 'd', d1), link('d-B', 'd', 'B', d2)],
  });
}

export const route = (r, id) => r.candidates.find((c) => c.id === id);
export const via = (c) => c.nodeIds[1];

/** 所要時間（分）から 30 km/h での長さ（m）を求める */
export const metersFor = (minutes, kmh = 30) => (minutes * 60 * kmh) / 3.6;
