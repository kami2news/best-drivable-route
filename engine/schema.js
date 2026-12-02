// 道路データの形式チェック（docs/data-model.md の定義どおりか）
// 実データを変換したら、エンジンに入れる前に必ずこれを通す。

export const ROAD_CLASSES = Object.freeze([
  'expressway', 'motorway', 'national', 'major_local', 'prefectural', 'municipal', 'residential', 'alley',
]);
export const VISIBILITY = Object.freeze(['good', 'normal', 'poor', 'very-poor']);
export const CONFIDENCE = Object.freeze(['high', 'medium', 'low']);
export const SIDEWALK = Object.freeze(['none', 'one-side', 'both']);
export const COMPLEXITY = Object.freeze(['simple', 'normal', 'complex']);

const RANGES = {
  lengthM: [1, 100000], speedKmh: [5, 120], speedLimitKmh: [5, 120], widthM: [1.0, 60],
  gradePct: [-30, 30], curveRadiusM: [3, 100000], laneCount: [1, 12],
};

/**
 * @returns {{ok:boolean, errors:string[], warnings:string[]}}
 *   errors: エンジンに入れられない誤り。warnings: 入れられるが確認したほうがよい点
 */
export function validateArea(area) {
  const errors = [], warnings = [];
  const err = (m) => errors.push(m), warn = (m) => warnings.push(m);
  const inRange = (where, key, v) => {
    if (v === null || v === undefined) return;
    const [lo, hi] = RANGES[key];
    if (!Number.isFinite(v) || v < lo || v > hi) err(`${where}: ${key} = ${v} は ${lo}〜${hi} の範囲外`);
  };
  const enumOf = (where, key, v, list) => {
    if (v === null || v === undefined) return;
    if (!list.includes(v)) err(`${where}: ${key} = ${JSON.stringify(v)} は ${list.join(' / ')} のどれでもない`);
  };

  if (!area || !Array.isArray(area.nodes) || !Array.isArray(area.links)) {
    return { ok: false, errors: ['nodes と links の配列が必要'], warnings };
  }
  const nodeIds = new Set();
  for (const n of area.nodes) {
    const w = `ノード ${n.id}`;
    if (!n.id) err('id のないノードがある');
    else if (nodeIds.has(n.id)) err(`${w}: id が重複`);
    nodeIds.add(n.id);
    if (!Number.isFinite(n.x) || !Number.isFinite(n.y)) err(`${w}: 座標 x, y が数値でない`);
    enumOf(w, 'visibility', n.visibility, VISIBILITY);
    enumOf(w, 'complexity', n.complexity, COMPLEXITY);
    if (n.rightTurnLane !== undefined && n.rightTurnLane !== null && typeof n.rightTurnLane !== 'boolean') err(`${w}: rightTurnLane は true / false / null`);
  }
  const linkIds = new Set();
  for (const l of area.links) {
    const w = `リンク ${l.id}`;
    if (!l.id) err('id のないリンクがある');
    else if (linkIds.has(l.id)) err(`${w}: id が重複`);
    linkIds.add(l.id);
    if (!nodeIds.has(l.from)) err(`${w}: from ${l.from} がノードにない`);
    if (!nodeIds.has(l.to)) err(`${w}: to ${l.to} がノードにない`);
    if (l.widthRange && !(Number.isFinite(l.widthRange.minM) && Number.isFinite(l.widthRange.maxM) && l.widthRange.minM <= l.widthRange.maxM)) err(`${w}: widthRange は minM ≦ maxM の数値`);
    if (l.widthBounds) {
      const { lowerM, upperM } = l.widthBounds;
      if (lowerM !== undefined) inRange(w, 'widthM', lowerM);
      if (upperM !== undefined && !(upperM > 0)) err(`${w}: widthBounds.upperM は正の数`);
    }
    for (const [i, r] of (l.timeRules || []).entries()) {
      if (r.kind !== 'oneway' && r.kind !== 'closed') err(`${w} 時間帯規制[${i}]: kind は oneway / closed`);
      if (r.kind === 'oneway' && r.allowed !== 'f' && r.allowed !== 'r') err(`${w} 時間帯規制[${i}]: allowed は f / r`);
      if (!(r.windows || []).every((x) => /^\d{4}$/.test(x.from) && /^\d{4}$/.test(x.to))) err(`${w} 時間帯規制[${i}]: windows の時刻は HHMM`);
    }
    if (l.from === l.to) err(`${w}: from と to が同じ`);
    if (!l.name) warn(`${w}: 道路名がない（案内文に使う）`);
    if (!ROAD_CLASSES.includes(l.roadClass)) err(`${w}: roadClass = ${JSON.stringify(l.roadClass)} は ${ROAD_CLASSES.join(' / ')} のどれでもない`);
    inRange(w, 'lengthM', l.lengthM);
    if (!Number.isFinite(l.lengthM)) err(`${w}: lengthM がない`);
    inRange(w, 'speedKmh', l.speedKmh);
    if (!Number.isFinite(l.speedKmh)) err(`${w}: speedKmh がない`);
    inRange(w, 'speedLimitKmh', l.speedLimitKmh);
    inRange(w, 'gradePct', l.gradePct);
    inRange(w, 'curveRadiusM', l.curveRadiusM);
    inRange(w, 'laneCount', l.laneCount);
    if (l.effectiveWidthM !== undefined) inRange(w, 'widthM', l.effectiveWidthM);
    enumOf(w, 'visibility', l.visibility, VISIBILITY);
    enumOf(w, 'confidence', l.confidence, CONFIDENCE);
    enumOf(w, 'sidewalk', l.sidewalk, SIDEWALK);
    for (const [i, x] of (l.widths || []).entries()) {
      inRange(`${w} 幅員[${i}]`, 'widthM', x.valueM);
      if (!x.source) err(`${w} 幅員[${i}]: 出典 source がない`);
      if (!x.date) warn(`${w} 幅員[${i}]: 日付 date がない（鮮度を判断できない）`);
    }
    if (!(l.widths || []).length && !Number.isFinite(l.effectiveWidthM)) warn(`${w}: 幅員なし（安全側で評価される）`);
    if (l.toll) {
      if (!Number.isFinite(l.toll.cashYen)) err(`${w}: toll.cashYen がない`);
      if (!l.tollRoad) warn(`${w}: 料金があるのに tollRoad が true でない`);
    }
    if (l.etcOnly && !l.tollRoad) warn(`${w}: ETC 専用なのに tollRoad が true でない`);
  }
  return { ok: errors.length === 0, errors, warnings };
}
