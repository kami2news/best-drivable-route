// 動画なしで道を判定するための、区間の特徴（DEC-066）。車載動画の区間（video-check.mjs）と、全部の国道・県道（road-judge.mjs）で同じ計算を使う
import { trafficKeys, trafficCell } from '../prep/traffic.js';

/** 長さで重みを付けた割合。narrow は区間 ID の集合（狭路レベル 3 以上） */
export function featuresOf(links, nodeOf, origin, table, isNarrow) {
  const T = Math.max(1, links.reduce((s, l) => s + l.lengthM, 0)), share = (f) => +(links.reduce((s, l) => s + (f(l) ? l.lengthM : 0), 0) / T).toFixed(3);
  const survey = (l) => { const cell = table.cells[trafficCell(nodeOf(l.from), nodeOf(l.to), origin, table.z)], ks = trafficKeys(l), k = cell && ks.find((x) => cell[x] !== undefined); return k ? { own: k[0] !== '*', d: table.groups[cell[k]] } : null; };
  return {
    noLimit: share((l) => !l.speedLimitKmh), // 規制速度のデータがない
    noSurvey: share((l) => !survey(l)?.own), // 交通調査が、その道そのものではない（市区町村の平均か、なし）
    zeroDelay: share((l) => { const s = survey(l); return s?.own && s.d[1] === 0; }), // 調査の速さが、空いているときの見積もり以上（見積もりが長すぎるかもしれない）
    narrow: share(isNarrow),
    curve: share((l) => (l.curveRadiusM ?? 1e9) < 150),
    steep: share((l) => Math.abs(l.gradePct ?? 0) >= 6),
  };
}
