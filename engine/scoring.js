// 通行可否（ハード）と快適性コスト（ソフト）を分けて評価する（v0.9 §8〜§13・§27・§46）
import { PARAMS } from './params.js';
import { VEHICLE_CLASSES, CLASS_ORDER, LENGTH_CLASSES, LENGTH_ORDER, classOfWidth, lengthClassOf } from './vehicle.js';

const clamp01 = (v) => Math.max(0, Math.min(1, v));

/** 幅員と車幅から狭路レベル 0〜5 を求める（v0.9 §11.1） */
export function narrowLevelOf(widthM, oneway, vehicle, params = PARAMS) {
  const n = params.narrow;
  const m = widthM - vehicle.widthM;
  const p = oneway ? Infinity : widthM - 2 * vehicle.widthM;
  if (m < n.level5MaxSingleM) return 5;
  if (m < n.level4MaxSingleM) return 4;
  if (m < n.level3.single || p < n.level3.passing) return 3;
  if (m < n.level2.single || p < n.level2.passing) return 2;
  if (m < n.level1.single || p < n.level1.passing) return 1;
  return 0;
}

/**
 * 車幅ごとに「この幅員未満なら狭路レベル k」となる境目を返す（対面通行と一方通行）。
 * narrowLevelOf の逆算。車種ごとの説明・調査表に使う。
 * @returns {{level:number, twoWayM:number, onewayM:number}[]} L5→L1 の順
 */
export function narrowThresholds(vehicle, params = PARAMS) {
  const n = params.narrow, v = vehicle.widthM;
  // cm 単位に切り上げ（表示した値以上なら確実にそのレベルを抜ける）
  const r = (x) => Math.ceil(x * 100 - 1e-6) / 100;
  const rows = [
    [5, n.level5MaxSingleM, -Infinity],
    [4, n.level4MaxSingleM, -Infinity],
    [3, n.level3.single, n.level3.passing],
    [2, n.level2.single, n.level2.passing],
    [1, n.level1.single, n.level1.passing],
  ];
  return rows.map(([level, single, passing]) => ({
    level,
    onewayM: r(v + single),
    twoWayM: r(Math.max(v + single, 2 * v + passing)),
  }));
}

/**
 * 幅員を区分ごとに解決する（DB に前計算して溜める値と同じもの）。
 * - measured: 出典が 1 つ、または出典どうしの差が 1.0 m 以内（小さい方を使う）
 * - conflict: 出典の差が 1.0 m を超える。快適性は小さい方（安全側）、除外の判定は大きい方（断定しない）
 * - unknown: データなし。道路種別ごとに「この程度に狭いかもしれない」レベルとみなす（安全側）
 * hardBlocked: どの出典でも「判定幅＋余裕」に足りない（物理的に入らない）
 */
export function resolveWidthByClass(link, clsId, params = PARAMS) {
  const cls = VEHICLE_CLASSES[clsId];
  const jv = { widthM: cls.judgeWidthM };
  // 有効幅員（路肩・常時の駐車などを除いた幅、v0.9 §26 effective_width）があればそれを優先する
  // 上限・下限の手がかり（DEC-015）: 上限＝建物のすき間（道はこれより広くない）、下限＝バス路線など（少なくともこれだけある）
  const upper = Number.isFinite(link.widthBounds?.upperM) ? link.widthBounds.upperM : Infinity;
  const lower = Number.isFinite(link.widthBounds?.lowerM) ? link.widthBounds.lowerM : 0;
  const raw = Number.isFinite(link.effectiveWidthM)
    ? [link.effectiveWidthM]
    : (link.widths || []).map((w) => w.valueM).filter((v) => Number.isFinite(v));
  // 建物のすき間より広い観測は、歩道や空き地まで含んでいるとみて上限で抑える
  const values = raw.map((v) => Math.min(v, upper));
  const capped = raw.some((v) => v > upper);
  // 幅員が区分（範囲）でしか分からない道（国土地理院の道路中心線の幅員区分など）:
  // 快適性は範囲の下限（安全側）、除外の判定は上限（断定しない）。食い違いと同じ考え方（v0.9 §46）
  // 上限・下限の手がかりがあれば範囲を狭める（ただし下限 ≦ 上限を保つ）
  if (values.length === 0 && link.widthRange && Number.isFinite(link.widthRange.minM) && Number.isFinite(link.widthRange.maxM)) {
    let { minM, maxM } = link.widthRange;
    const notes = [];
    if (lower > minM && lower <= maxM) { minM = lower; notes.push(`下限 ${lower} m（${link.widthBounds.lowerSource ?? '手がかり'}）`); }
    if (upper < maxM && upper >= minM) { maxM = Math.round(upper * 100) / 100; notes.push(`上限 ${maxM} m（${link.widthBounds.upperSource ?? '手がかり'}）`); }
    return { cls: clsId, status: 'range', level: narrowLevelOf(minM, link.oneway, jv, params), passLevel: narrowLevelOf(maxM, link.oneway, jv, params),
      widthM: minM, maxM, hardBlocked: maxM < cls.judgeWidthM + params.hard.minClearanceM,
      note: `幅員区分 ${link.widthRange.label ?? `${link.widthRange.minM}〜${link.widthRange.maxM} m`}${notes.length ? `、${notes.join('、')}` : ''}（安全側に ${minM} m で評価）` };
  }
  if (values.length === 0) {
    const level = params.unknownWidthLevel[link.roadClass] ?? 4; // 種別も不明なら細街路と同じ扱い
    return { cls: clsId, status: 'unknown', level, passLevel: null, widthM: null, maxM: null, hardBlocked: false,
      note: `幅員不明（安全側に狭路レベル ${level} とみなす）` };
  }
  const min = Math.min(...values), max = Math.max(...values);
  const level = narrowLevelOf(min, link.oneway, jv, params);
  const hardBlocked = max < cls.judgeWidthM + params.hard.minClearanceM;
  if (max - min > 1.0) {
    return { cls: clsId, status: 'conflict', level, passLevel: narrowLevelOf(max, link.oneway, jv, params), widthM: min, maxM: max, hardBlocked,
      note: `出典により幅員が ${min}〜${max} m と食い違う（安全側に ${min} m で評価）` };
  }
  return { cls: clsId, status: 'measured', level, passLevel: level, widthM: min, maxM: max, hardBlocked,
    note: `幅員 ${min} m${capped ? `（建物のすき間 ${upper} m で抑えた）` : ''}` };
}

const widthMemo = new WeakMap();
/**
 * 車両に対して幅員を解決する。狭路の判定は車両の区分（判定幅）で行う。
 * リンクに DB から読んだ区分別の値（classLevels）があり、係数の版が同じならそれを使う。
 */
export function resolveWidth(link, vehicle, params = PARAMS) {
  const clsId = classOfWidth(vehicle.widthM).id;
  const stored = link.classLevels;
  if (stored && stored.version === params.version && stored[clsId]) return stored[clsId];
  if (params !== PARAMS) return resolveWidthByClass(link, clsId, params);
  // 1 回の経路計算で同じ区間を何度も見るので、もとの値が変わらないあいだは覚えておく（DEC-051）
  const m = widthMemo.get(link);
  if (m && m.cls === clsId && m.widths === link.widths && m.range === link.widthRange && m.bounds === link.widthBounds && m.eff === link.effectiveWidthM && m.oneway === link.oneway && m.road === link.roadClass) return m.value;
  const value = resolveWidthByClass(link, clsId, params);
  widthMemo.set(link, { cls: clsId, widths: link.widths, range: link.widthRange, bounds: link.widthBounds, eff: link.effectiveWidthM, oneway: link.oneway, road: link.roadClass, value });
  return value;
}

/** 全長の区分の補正（係数に lengthClass がなければ補正なし） */
export function lengthRule(vehicle, params = PARAMS) {
  const id = lengthClassOf(vehicle.lengthM).id;
  const r = params.intersection.lengthClass?.[id];
  return { lengthCls: id, turnFactor: r?.turnFactor ?? 1, narrowTurnFromLevel: r?.narrowTurnFromLevel ?? params.intersection.narrowTurnFromLevel };
}

/** 長さの区分ごとの補正（DB の length_rules に入れる表） */
export function lengthRules(params = PARAMS) {
  return LENGTH_ORDER.map((id) => ({ lengthCls: id, label: LENGTH_CLASSES[id].label, maxLengthM: LENGTH_CLASSES[id].maxLengthM,
    ...lengthRule({ lengthM: LENGTH_CLASSES[id].maxLengthM }, params) }));
}

/** 区分ごとの閾値（DB の class_thresholds に入れる表） */
export function classThresholds(params = PARAMS) {
  return CLASS_ORDER.map((id) => {
    const c = VEHICLE_CLASSES[id];
    return { cls: id, label: c.label, judgeWidthM: c.judgeWidthM,
      hardMinWidthM: Math.round((c.judgeWidthM + params.hard.minClearanceM) * 100) / 100,
      levels: narrowThresholds({ widthM: c.judgeWidthM }, params) };
  });
}

/** 道路の Confidence（v0.9 §27）。データに明示があればそれを使う */
export function confidenceOf(link, width, options = {}) {
  // 利用者の報告がたまっている道（未確認）と、自分が報告した道は安全側に「低」（v0.9 §27・§28）
  if (link.reportFlags?.needsCheck || options.ownReports?.get(link.id)?.lowConfidence) return 'low';
  const base = link.confidence || (width.status !== 'measured' ? 'low' : link.verified ? 'high' : 'medium');
  return isOutdated(link, options.today, options.params) ? ({ high: 'medium', medium: 'low', low: 'low' })[base] : base;
}

/** 幅員の観測がすべて古いか（v0.9 §61）。today を渡さなければ判定しない */
export function isOutdated(link, today, params = PARAMS) {
  if (!today) return false;
  const dates = (link.widths || []).map((w) => w.date).filter(Boolean);
  if (!dates.length) return false;
  const latest = dates.sort().at(-1);
  const years = (Date.parse(today) - Date.parse(latest)) / (365.25 * 86400000);
  return years > (params?.freshness?.staleYears ?? PARAMS.freshness.staleYears);
}

/**
 * 時間帯規制（JARTIC の一方通行・通行止めのうち時間が決まっているもの、DEC-015）が、時刻 at（'HH:MM'）に効いているか。
 * 曜日つきの規制は、曜日を扱えるまでは効いていると断定しない（注意書きにとどめる）。
 */
export function timeRuleActive(rule, at) {
  if (!at) return false;
  const t = Number(String(at).replace(':', ''));
  return (rule.windows || []).some((w) => {
    if (w.weekday) return false;
    const a = Number(w.from), b = Number(w.to);
    return a <= b ? t >= a && t < b : t >= a || t < b;
  });
}

/** 時間帯の規制が、出発（'HH:MM'）の fromS〜toS 秒後のどこかで効いているか（DEC-079） */
export function timeRuleWithin(rule, departAt, fromS, toS) {
  if (!departAt) return false;
  const [h, m] = String(departAt).split(':').map(Number), D = 86400, a0 = h * 3600 + m * 60 + fromS, a1 = h * 3600 + m * 60 + toS;
  const sec = (v) => Math.floor(Number(v) / 100) * 3600 + (Number(v) % 100) * 60;
  return (rule.windows || []).some((w) => {
    if (w.weekday) return false;
    const a = sec(w.from), b = sec(w.to) + (sec(w.to) <= a ? D : 0); // 日をまたぐ時間帯
    for (let d = -D; d <= a1; d += D) if (a0 < b + d && a1 >= a + d) return true;
    return false;
  });
}
/** 出発から enterS 秒後に入り、leaveS 秒後に出る見込みの道で、規制に当たるか。見込みのずれ（2 割早い〜3 割と 5 分遅い）もみる（DEC-079） */
export const timeRuleAhead = (rule, departAt, enterS, leaveS = enterS) => timeRuleWithin(rule, departAt, enterS * 0.8, leaveS * 1.3 + 300);

/**
 * 通行可否。規制（legal）・物理（physical）・設定（preference）を分けて理由を返す。
 * options.endpoints: 出発地・経由地・目的地のノード。狭路レベル 5 の道でも、これに接する区間は例外として通す。
 */
export function checkPassable(link, vehicle, options, params = PARAMS) {
  const reasons = [];
  const notes = [];
  const r = link.restrictions || {};
  if (r.noEntry) reasons.push({ kind: 'legal', text: `${link.name}: 車両進入禁止` });
  if (Number.isFinite(r.maxWidthM) && vehicle.widthM > r.maxWidthM)
    reasons.push({ kind: 'legal', text: `${link.name}: 車幅制限 ${r.maxWidthM} m（車両 ${vehicle.widthM} m）` });
  if (Number.isFinite(r.maxHeightM) && vehicle.heightM > r.maxHeightM)
    reasons.push({ kind: 'legal', text: `${link.name}: 高さ制限 ${r.maxHeightM} m（車両 ${vehicle.heightM} m）` });
  if (Number.isFinite(r.maxLengthM) && vehicle.lengthM > r.maxLengthM)
    reasons.push({ kind: 'legal', text: `${link.name}: 長さ制限 ${r.maxLengthM} m（車両 ${vehicle.lengthM} m）` });

  // 通行止め（運営が確認した報告や規制情報、v0.9 §62・§63）
  // 時間帯規制（出発時刻 departAt を指定したときだけ効かせる。一方通行の向きは探索の側で見る）
  for (const rule of link.timeRules || []) {
    if (rule.kind === 'closed' && timeRuleActive(rule, options.departAt))
      reasons.push({ kind: 'legal', timed: true, text: `${link.name}: ${rule.label}（${options.departAt} 出発）` });
  }
  if (link.closure) reasons.push({ kind: 'closure', text: `${link.name}: 通行止め（${link.closure.reason}${link.closure.until ? `、${link.closure.until} まで` : ''}）` });
  // 自分が「通行不可・工事中」と報告した道は、自分の経路では避ける
  if (options.ownReports?.get(link.id)?.avoid) reasons.push({ kind: 'preference', text: `${link.name}: あなたが通行できないと報告した道` });

  const w = resolveWidth(link, vehicle, params);
  // 物理的に入らない（どの出典でも全幅＋余裕に足りない）
  if (w.passLevel !== null && w.hardBlocked) {
    reasons.push({ kind: 'physical', text: `${link.name}: 幅員 ${w.maxM} m で判定幅 ${VEHICLE_CLASSES[w.cls].judgeWidthM} m＋${params.hard.minClearanceM} m に足りない` });
  } else if (w.passLevel !== null) {
    const policy = params.narrow.policy[options.narrowPolicy || 'standard'];
    if (w.passLevel >= policy.excludeFrom) {
      const atEnd = options.endpoints && (options.endpoints.has(link.from) || options.endpoints.has(link.to));
      if (atEnd) notes.push(`${link.name}: 狭路レベル ${w.passLevel} だが出発地・目的地に接するため通す`);
      else reasons.push({ kind: 'physical', text: `${link.name}: 狭路レベル ${w.passLevel}（${policy.label}の設定では使わない）` });
    }
  }

  if (link.etcOnly && !options.hasEtc)
    reasons.push({ kind: 'physical', text: `${link.name}: ETC 専用の出入口（ETC なしの設定）` });
  if (link.expressway && options.useExpressway === false)
    reasons.push({ kind: 'preference', text: `${link.name}: 高速道路を使わない設定` });
  if (link.tollRoad && options.tollPolicy === 'never' && !(link.expressway && options.useExpressway === false))
    reasons.push({ kind: 'preference', text: `${link.name}: 有料道路を使用しない設定` });

  return { passable: reasons.length === 0, reasons, notes };
}

/** Road Score の内訳（1 km あたりの点） */
function roadParts(link, w, conf, options, params) {
  const p = params.road, policy = params.narrow.policy[options.narrowPolicy || 'standard'];
  return {
    width: (w.level >= 5 ? params.narrow.penaltyPerKm[4] * 2 : params.narrow.penaltyPerKm[w.level]) * policy.factor,
    residential: link.residential ? p.residentialPerKm : 0,
    curve: Number.isFinite(link.curveRadiusM)
      ? p.curve.weight * clamp01((p.curve.gentleRadiusM - link.curveRadiusM) / (p.curve.gentleRadiusM - p.curve.tightRadiusM)) : 0,
    grade: Number.isFinite(link.gradePct)
      ? p.grade.weight * clamp01((Math.abs(link.gradePct) - p.grade.mildPct) / (p.grade.steepPct - p.grade.mildPct)) : 0,
    visibility: p.visibilityPerKm[link.visibility] ?? 0,
    confidence: p.confidencePerKm[conf],
  };
}
const perKmOf = (x, params) => Math.min(x.width + x.residential + x.curve + x.grade + x.visibility + x.confidence, params.road.capPerKm);

/** Road Score の点だけ（roadLoad の points と同じ値）。探索は全部の区間を見るので、内訳を作らない */
export function roadPoints(link, vehicle, options = {}, params = PARAMS) {
  const w = resolveWidth(link, vehicle, params);
  return perKmOf(roadParts(link, w, confidenceOf(link, w, options.params === params ? options : { ...options, params }), options, params), params) * (link.lengthM / 1000);
}

/** Road Score: リンクの運転負荷（点）と内訳 */
export function roadLoad(link, vehicle, options = {}, params = PARAMS) {
  const km = link.lengthM / 1000;
  const w = resolveWidth(link, vehicle, params);
  const conf = confidenceOf(link, w, { ...options, params });
  const parts = roadParts(link, w, conf, options, params), perKm = perKmOf(parts, params);
  const unknown = [];
  if (!Number.isFinite(link.curveRadiusM)) unknown.push('曲率');
  if (!Number.isFinite(link.gradePct)) unknown.push('勾配');
  return {
    points: perKm * km, perKm, level: w.level, confidence: conf, width: w, unknown,
    parts: { width: parts.width * km, residential: parts.residential * km, curve: parts.curve * km, grade: parts.grade * km, visibility: parts.visibility * km, confidence: parts.confidence * km },
  };
}

/** 交差点での曲がり方を v0.9 §10 の順位に当てはめる */
export function turnRank(graph, inArc, outArc, turn, vehicle, params = PARAMS) {
  const node = graph.node(inArc.to);
  const absAngle = Math.abs(turn.angleDeg);
  if (turn.maneuver === 'straight') return 'straight';
  if (absAngle > 135) return 'very-sharp';
  const lvIn = resolveWidth(inArc.link, vehicle, params).level;
  const lvOut = resolveWidth(outArc.link, vehicle, params).level;
  if (!turn.maneuver.startsWith('slight') && Math.max(lvIn, lvOut) >= lengthRule(vehicle, params).narrowTurnFromLevel) return 'narrow-turn';
  if (turn.maneuver.endsWith('right')) return node.signal ? 'signal-right' : 'unsignal-right';
  return 'easy-left';
}

/** Intersection Score: ノードでの曲がり方の負荷（点） */
export function intersectionLoad(graph, inArc, outArc, turn, vehicle, params = PARAMS) {
  const p = params.intersection;
  const node = graph.node(inArc.to);
  const rank = turnRank(graph, inArc, outArc, turn, vehicle, params);
  let pts = p.rank[rank];
  if (rank === 'narrow-turn') pts *= vehicle.minTurnRadiusM / 5.0;
  if (rank === 'narrow-turn' || rank === 'very-sharp') pts *= lengthRule(vehicle, params).turnFactor;
  if (turn.maneuver.startsWith('slight') && rank !== 'narrow-turn') pts *= 0.5;
  if ((rank === 'signal-right' || rank === 'unsignal-right') && node.rightTurnLane === true) pts *= p.rightTurnLaneFactor ?? 1;
  const items = pts ? [[rank, pts]] : [];
  if (rank !== 'straight') {
    const cx = p.complexity?.[node.complexity] ?? 0;
    if (cx) { pts += cx; items.push(['複雑な交差点', cx]); }
    const legs = graph.legCount ? graph.legCount(node.id) : 0;
    if (p.multiLegFrom && legs >= p.multiLegFrom) { pts += p.multiLegPts; items.push([`${legs} 差路`, p.multiLegPts]); }
  }
  const vis = p.visibility[node.visibility] ?? 0;
  if (vis && rank !== 'straight') { pts += vis; items.push(['見通し', vis]); }
  pts = Math.min(pts, p.capPerNode);
  const visibilityUnknown = node.visibility === undefined || node.visibility === null;
  return { points: pts, rank, items, visibilityUnknown };
}

export function linkTimeS(link) {
  return link.lengthM / (link.speedKmh / 3.6) + (link.delayS ?? 0) + (link.trafficS ?? 0); // delayS: 踏切の待ち時間、trafficS: 混雑の遅れの見込み（DEC-033）
}

export function turnDelayS(graph, inArc, turn, params = PARAMS) {
  const node = graph.node(inArc.to);
  let s = params.time.turnDelayS[turn.maneuver] ?? 0;
  if (node.signal) s += params.time.signalDelayS * (node.signalShare ?? 1);
  return s;
}

export function tollYen(link, options) {
  if (!link.toll) return 0;
  return options.hasEtc && Number.isFinite(link.toll.etcYen) ? link.toll.etcYen : link.toll.cashYen;
}

const tollRate = (link, options, params) => {
  const sys = link.tollSys && !link.toll ? params.tollSystems?.[link.tollSys] : null;
  return sys ? { group: sys.group, ...(!options.hasEtc && sys.cash ? sys.cash : sys.etc) } : null;
};

/** 探索に使う料金（円）: 区間の長さぶん。固定の額の区間料金があればそれ、なければ体系の単価 × 距離（DEC-032） */
export function tollCostYen(link, options, params = PARAMS) {
  const r = tollRate(link, options, params);
  if (!r) return tollYen(link, options);
  const km = link.lengthM / 1000;
  if (r.flatYen) return r.lengthKm ? (r.flatYen * km) / r.lengthKm : 0;
  return r.perKmYen * km * params.tollSystems.taxRate;
}

/** 探索に使う料金（円）: 料金の体系に新しく入るときの固定額。prev は直前の区間（なければ null） */
export function tollEntryYen(prev, link, options, params = PARAMS) {
  const r = tollRate(link, options, params);
  if (!r || (prev && tollRate(prev, options, params)?.group === r.group)) return 0;
  if (r.flatYen) return r.lengthKm ? 0 : r.flatYen;
  return r.baseYen * params.tollSystems.taxRate;
}

/** 長い距離の割引（DEC-039）: km を続けて走ったときの、距離に比例する料金にかける割合 */
const taperOf = (group, km, params) => {
  const t = params.tollSystems.taper;
  if (!t || t.group !== group || !(km > 0)) return 1;
  let sum = 0, from = 0;
  for (const [to, rate] of t.steps) { const end = Math.min(km, to ?? Infinity); if (end > from) sum += (end - from) * rate; from = to ?? Infinity; }
  return sum / km;
};

/** 経路の料金の合計。体系の料金は、続けて走った分をまとめて下限・上限を当て、10 円単位にする */
export function routeTollYen(links, options, params = PARAMS) {
  let total = 0, run = null;
  const paid = new Set(); // 額の決まった有料道路は、印の途切れ（橋の 40 m など）があっても 1 回だけ取る（DEC-034）
  const close = () => {
    if (!run) return;
    if (run.flat !== null) { if (paid.has(run.group)) { run = null; return; } paid.add(run.group); }
    let y = run.flat ?? (run.base + run.perKm * taperOf(run.group, run.km, params)) * params.tollSystems.taxRate;
    if (run.min) y = Math.max(y, run.min);
    if (run.max) y = Math.min(y, run.max);
    total += Math.round(y / 10) * 10;
    run = null;
  };
  for (const link of links) {
    const r = tollRate(link, options, params);
    if (run?.group !== r?.group) close();
    if (!r) { total += tollYen(link, options); continue; }
    run ??= { group: r.group, base: r.baseYen ?? 0, perKm: 0, km: 0, flat: r.flatYen ?? null, min: r.minYen, max: r.maxYen };
    run.perKm += ((r.perKmYen ?? 0) * link.lengthM) / 1000;
    run.km += link.lengthM / 1000;
  }
  close();
  return total;
}

/** 走りやすさの★（v0.9 §16） */
export function starsOf(loadPerKm, params = PARAMS) {
  return params.stars.find((s) => loadPerKm <= s.maxPerKm).stars;
}
