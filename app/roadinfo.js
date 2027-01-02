// 道路の詳しい情報（DEC-031）。画面に依存しない計算だけを置く（tests/roadinfo.test.js）。Flutter 版は flutter/lib/roadinfo.dart。
//  - roadInfo: 1 本の区間（リンク）の情報を、画面に出す行にまとめる（道路を押したとき・走行中）
//  - routeSections: 経路を「同じ道路」の区間に分け、狭い所・規制・坂などをまとめる（経路の区間ごとの説明）
//  - linkNear: 地図で押した位置にいちばん近い区間を探す
import { resolveWidth, resolveWidthByClass } from '../engine/scoring.js';
import { CLASS_ORDER, VEHICLE_CLASSES, classOfWidth } from '../engine/vehicle.js';

export const ROAD_CLASS_LABEL = {
  expressway: '高速道路', motorway: '自動車専用道路', national: '国道', major_local: '主要地方道', prefectural: '都道府県道',
  municipal: '市区町村道（幹線）', residential: '生活道路', alley: '路地',
};
export const LEVEL_TEXT = ['余裕あり', '問題なし', 'やや狭い', 'すれ違い困難', '非常に狭い', '通れないおそれ'];
const NARROW_PLACE = { 3: 'すれ違い困難な', 4: '非常に狭い', 5: '通れないおそれのある' };
export const LEVEL_TONE = ['success', 'success', 'warning', 'danger', 'danger', 'danger'];

const SRC_LABEL = {
  OSM: 'OpenStreetMap', JARTIC: 'JARTIC 交通規制情報', DEM5A: '国土地理院 5m 標高（計算）', DEM10B: '国土地理院 10m 標高（計算）',
  GSI: '国土地理院 道路中心線', shape: '道路の形から推定',
};
export const srcLabel = (k) => SRC_LABEL[k] ?? k ?? '';
const GENERIC = /^(市道|道路|県道|国道|高速道路)$/;
const r1 = (v) => Math.round(v * 10) / 10;

/** 道路の呼び名（実際の名前 → 路線番号 → 種別） */
export function roadTitle(link) {
  if (link.name && !GENERIC.test(link.name)) return link.name;
  if (link.ref) return link.ref;
  return ROAD_CLASS_LABEL[link.roadClass] ?? link.name ?? '道路';
}

/** 勾配の言い方。dir は進む向き（'f' = 区間の始点から終点、'r' = 逆）。null なら向きを言わない */
export function gradeText(pct, dir = null) {
  if (!Number.isFinite(pct)) return null;
  const a = Math.abs(pct);
  if (a < 3) return `ほぼ平ら（${r1(a)}%）`;
  const word = a >= 12 ? '急な坂' : a >= 8 ? '坂' : 'ゆるい坂';
  if (dir == null) return `${word}（${r1(a)}%）`;
  const up = (dir === 'r' ? -pct : pct) > 0;
  return `${up ? '上り' : '下り'}の${word}（${r1(a)}%）`;
}

/** カーブの言い方（半径の小さい所） */
export function curveText(r) {
  if (!Number.isFinite(r)) return null;
  if (r >= 300) return 'ほぼまっすぐ';
  const word = r < 25 ? '急なカーブ' : r < 60 ? 'カーブ' : 'ゆるいカーブ';
  return `${word}（半径 約 ${r < 100 ? Math.round(r / 5) * 5 : Math.round(r / 10) * 10} m）`;
}

/** 道幅の言い方（車両で解決した幅） */
export function widthText(link, w) {
  if (w.status === 'unknown') return { value: '不明', note: `データがないため、${ROAD_CLASS_LABEL[link.roadClass] ?? '道路'}として狭めに見ています` };
  if (w.status === 'range') return { value: `${w.widthM}〜${w.maxM} m`, note: '幅の区分だけ分かっています（狭い方で判定）' };
  const src = link.widths?.[0]?.source ?? (Number.isFinite(link.effectiveWidthM) ? '有効幅員' : '');
  if (w.status === 'conflict') return { value: `${r1(w.widthM)}〜${r1(w.maxM)} m`, note: '出典で食い違うため狭い方で判定' };
  return { value: `約 ${r1(w.widthM)} m`, note: src.replace(/（.*）$/, '') };
}

const speedRow = (link) => {
  if (!Number.isFinite(link.speedLimitKmh)) return null;
  const s = link.sources?.speedLimit ?? 'JARTIC';
  return { key: 'speed', label: '最高速度', value: `${link.speedLimitKmh} km/h`, note: srcLabel(s) };
};

/**
 * 1 本の区間の情報。
 * @param link 道路網の区間
 * @param vehicle 車両（狭さの判定に使う）
 * @param opts.dir 進む向き（走行中・経路の上なら 'f' / 'r'）
 * @returns {{title, ref, classLabel, rows:{key,label,value,note?,tone?}[], classes:{id,label,level,text,mine}[], notes:string[]}}
 */
export function roadInfo(link, vehicle, { dir = null } = {}) {
  const w = resolveWidth(link, vehicle);
  const title = roadTitle(link);
  const classLabel = ROAD_CLASS_LABEL[link.roadClass] ?? '道路';
  const ref = link.ref && link.ref !== title ? link.ref : null;
  const rows = [];
  rows.push({ key: 'class', label: '種別', value: [classLabel, link.tollRoad ? '有料' : null].filter(Boolean).join('・') });
  const wt = widthText(link, w);
  rows.push({ key: 'width', label: '道幅', value: wt.value, note: wt.note });
  if (Number.isFinite(link.laneCount)) rows.push({ key: 'lanes', label: '車線', value: link.laneCount >= 2 ? `${link.laneCount} 車線` : '1 車線（センターラインなし）', note: srcLabel(link.sources?.lanes ?? 'OSM') });
  const sp = speedRow(link);
  if (sp) rows.push(sp);
  if (link.oneway) rows.push({ key: 'oneway', label: '一方通行', value: dir === 'r' ? '逆向き（通れません）' : dir === 'f' ? 'この向きに一方通行' : 'あり', note: srcLabel(link.sources?.oneway ?? 'JARTIC'), tone: dir === 'r' ? 'danger' : 'info' });
  const regs = [];
  for (const r of link.timeRules || []) regs.push(r.label);
  if (link.restrictions?.noEntry) regs.push(link.seasonal ? link.regulations.at(-1).kind : '車両通行止め');
  for (const r of link.regulations || []) if (r.vehicleSpecific) regs.push(`${r.kind}${r.windows ? `（${r.windows}）` : ''}`);
  // 車の大きさの制限（DEC-086）
  const lim = [['maxWidthM', '車幅', vehicle.widthM], ['maxHeightM', '高さ', vehicle.heightM], ['maxLengthM', '長さ', vehicle.lengthM]].filter(([k]) => Number.isFinite(link.restrictions?.[k]));
  if (lim.length) rows.push({ key: 'limits', label: '大きさの制限', value: lim.map(([k, n]) => `${n} ${link.restrictions[k]} m まで`).join('、'), note: srcLabel('OSM'), tone: lim.some(([k, , v]) => v > link.restrictions[k]) ? 'danger' : 'warning' });
  if (regs.length) rows.push({ key: 'regs', label: '規制', value: [...new Set(regs)].join('、'), note: srcLabel('JARTIC'), tone: 'warning' });
  const g = gradeText(link.gradePct, dir);
  if (g) rows.push({ key: 'grade', label: '坂', value: g, note: srcLabel(link.sources?.grade), tone: Math.abs(link.gradePct) >= 10 ? 'warning' : null });
  const c = curveText(link.curveRadiusM);
  if (c && link.curveRadiusM < 300) rows.push({ key: 'curve', label: 'カーブ', value: c, note: srcLabel(link.sources?.curve ?? 'shape'), tone: link.curveRadiusM < 25 ? 'warning' : null });
  if (link.structure) rows.push({ key: 'structure', label: '構造', value: link.structure === 'tunnel' ? 'トンネル' : '橋・高架', note: srcLabel(link.sources?.structure ?? 'GSI') });
  if (link.levelCrossings?.length) rows.push({ key: 'crossing', label: '踏切', value: `${link.levelCrossings.length} か所`, note: srcLabel('OSM'), tone: 'warning' });
  rows.push({ key: 'length', label: 'この区間の長さ', value: `${Math.round(link.lengthM)} m` });
  // 車の大きさの区分ごとの通りやすさ（自分の車の区分を目立たせる）
  const mine = classOfWidth(vehicle.widthM).id, over = lim.some(([k, , v]) => v > link.restrictions[k]); // 大きさの制限で通れない（DEC-087）
  const tooWide = (id) => (id === mine ? over : VEHICLE_CLASSES[id].judgeWidthM > (link.restrictions?.maxWidthM ?? Infinity));
  const classes = CLASS_ORDER.map((id) => {
    const cw = link.classLevels?.[id] ?? resolveWidthByClass(link, id);
    return { id, label: VEHICLE_CLASSES[id].label, level: cw.level, text: cw.hardBlocked ? '入れない' : tooWide(id) ? (id === mine ? '制限で通れない' : '制限あり') : LEVEL_TEXT[cw.level], mine: id === mine, hardBlocked: !!cw.hardBlocked || tooWide(id) };
  });
  const notes = [];
  if (w.status === 'unknown') notes.push('道幅のデータがない区間です。実際より狭めに見て経路を決めています。');
  const missing = [!Number.isFinite(link.gradePct) && '坂', !Number.isFinite(link.curveRadiusM) && 'カーブ', !Number.isFinite(link.speedLimitKmh) && '最高速度'].filter(Boolean);
  if (missing.length) notes.push(`${missing.join('・')}はデータがありません。`);
  return { title, ref, classLabel, roadClass: link.roadClass, level: w.level, levelText: w.hardBlocked ? '入れない' : over ? '制限で通れない' : LEVEL_TEXT[w.level], rows, classes, notes };
}

// ---------------------------------------------------------------- 経路の区間ごとの説明

const sectionKey = (l) => `${roadTitle(l)}|${l.ref ?? ''}|${l.roadClass}`;

/**
 * 経路を同じ道路ごとの区間に分ける。
 * @param linksAlong buildDriveModel の linksAlong（{link, at0, at1, level, dir}）
 * @param vehicle 車両
 * @param opts.mergeBelowM これより短い区間は前の区間にまとめる（交差点の短い区間などで細切れにしない）
 */
export function routeSections(linksAlong, vehicle, { mergeBelowM = 60 } = {}) {
  const out = [];
  for (const la of linksAlong) {
    const l = la.link, len = la.at1 - la.at0;
    const w = resolveWidth(l, vehicle);
    const dir = la.dir ?? 'f';
    const key = sectionKey(l);
    let s = out.at(-1);
    if (!s || s.key !== key) {
      s = { key, title: roadTitle(l), ref: l.ref && l.ref !== roadTitle(l) ? l.ref : null, roadClass: l.roadClass, classLabel: ROAD_CLASS_LABEL[l.roadClass] ?? '道路',
        at0: la.at0, at1: la.at1, lengthM: 0, minWidthM: Infinity, maxWidthM: 0, unknownWidthM: 0, maxLevel: 0, narrowM: 0,
        speedLimits: new Set(), lanes: new Set(), onewayM: 0, regs: new Set(), steepest: null, tightestR: Infinity, bridges: 0, tunnels: 0, crossings: 0, tollM: 0 };
      out.push(s);
    }
    s.at1 = la.at1; s.lengthM += len;
    if (w.status === 'unknown') s.unknownWidthM += len;
    else { s.minWidthM = Math.min(s.minWidthM, w.widthM); s.maxWidthM = Math.max(s.maxWidthM, w.maxM ?? w.widthM); }
    s.maxLevel = Math.max(s.maxLevel, w.level);
    if (w.level >= 3) s.narrowM += len;
    if (Number.isFinite(l.speedLimitKmh)) s.speedLimits.add(l.speedLimitKmh);
    if (Number.isFinite(l.laneCount)) s.lanes.add(l.laneCount);
    if (l.oneway) s.onewayM += len;
    if (l.tollRoad) s.tollM += len;
    for (const r of l.timeRules || []) s.regs.add(r.label);
    for (const r of l.regulations || []) if (r.vehicleSpecific) s.regs.add(`${r.kind}${r.windows ? `（${r.windows}）` : ''}`);
    if (Number.isFinite(l.gradePct) && len >= 20) {
      const g = dir === 'r' ? -l.gradePct : l.gradePct;
      if (!s.steepest || Math.abs(g) > Math.abs(s.steepest.pct)) s.steepest = { pct: g, at: la.at0 };
    }
    if (Number.isFinite(l.curveRadiusM)) s.tightestR = Math.min(s.tightestR, l.curveRadiusM);
    if (l.structure === 'bridge') s.bridges++;
    if (l.structure === 'tunnel') s.tunnels++;
    s.crossings += l.levelCrossings?.length ?? 0;
  }
  // 同じ道路が続いたら 1 つに。短い区間（交差点の中・取り付け道路など）は前後にまとめる
  const merged = [];
  const sameRef = (p, s) => !(p.ref && s.ref && p.ref !== s.ref);
  for (const s of out) {
    const p = merged.at(-1);
    if (p && p.key === s.key) { absorb(p, s); continue; }
    if (p && s.lengthM < mergeBelowM && sameRef(p, s)) { absorb(p, s); continue; }
    if (p && p.lengthM < mergeBelowM && sameRef(p, s)) {
      absorb(p, s);
      Object.assign(p, { key: s.key, title: s.title, ref: s.ref, roadClass: s.roadClass, classLabel: s.classLabel });
      const q = merged.at(-2);
      if (q && q.key === p.key) { merged.pop(); absorb(q, p); }
      continue;
    }
    merged.push(s);
  }
  // 同じ道路に挟まれた、名前のない短い区間（交差点の前後など。200 m 未満）は、前後の道路にまとめる
  const generic = (x) => !x.ref && x.title === (ROAD_CLASS_LABEL[x.roadClass] ?? '道路');
  for (let i = merged.length - 2; i >= 1; i = Math.min(i - 1, merged.length - 2)) {
    const [a, m, b] = [merged[i - 1], merged[i], merged[i + 1]];
    if (a.key === b.key && generic(m) && m.lengthM < 200) { absorb(a, m); absorb(a, b); merged.splice(i, 2); }
  }
  return merged.map(describeSection);
}

function absorb(p, s) {
  p.at1 = s.at1; p.lengthM += s.lengthM; p.unknownWidthM += s.unknownWidthM; p.narrowM += s.narrowM; p.onewayM += s.onewayM; p.tollM += s.tollM;
  p.minWidthM = Math.min(p.minWidthM, s.minWidthM); p.maxWidthM = Math.max(p.maxWidthM, s.maxWidthM); p.maxLevel = Math.max(p.maxLevel, s.maxLevel);
  for (const k of ['speedLimits', 'lanes', 'regs']) for (const v of s[k]) p[k].add(v);
  if (s.steepest && (!p.steepest || Math.abs(s.steepest.pct) > Math.abs(p.steepest.pct))) p.steepest = s.steepest;
  p.tightestR = Math.min(p.tightestR, s.tightestR); p.bridges += s.bridges; p.tunnels += s.tunnels; p.crossings += s.crossings;
}

/** 区間の要約の文（一覧に出す） */
function describeSection(s) {
  const facts = [], cautions = [];
  if (Number.isFinite(s.minWidthM)) facts.push(s.maxWidthM - s.minWidthM >= 1 ? `幅 ${r1(s.minWidthM)}〜${r1(s.maxWidthM)} m` : `幅 約 ${r1(s.minWidthM)} m`);
  else facts.push('幅は不明');
  if (s.lanes.size) { const ls = [...s.lanes].sort((a, b) => a - b); facts.push(ls.length > 1 ? `${ls[0]}〜${ls.at(-1)} 車線` : `${ls[0]} 車線`); }
  if (s.speedLimits.size) { const v = [...s.speedLimits].sort((a, b) => a - b); facts.push(v.length > 1 ? `${v[0]}〜${v.at(-1)} km/h` : `${v[0]} km/h`); }
  if (s.tollM > s.lengthM / 2) facts.push('有料');
  if (s.maxLevel >= 3) cautions.push({ tone: 'danger', text: `${NARROW_PLACE[Math.min(s.maxLevel, 5)]}所あり（${Math.round(s.narrowM / 10) * 10} m）` });
  else if (s.maxLevel === 2) cautions.push({ tone: 'warning', text: 'やや狭い所あり' });
  if (s.unknownWidthM > s.lengthM / 2) cautions.push({ tone: 'info', text: '道幅のデータが少ない' });
  if (s.onewayM > 0) cautions.push({ tone: 'info', text: '一方通行' });
  for (const r of s.regs) cautions.push({ tone: 'warning', text: r });
  if (s.steepest && Math.abs(s.steepest.pct) >= 8) cautions.push({ tone: Math.abs(s.steepest.pct) >= 12 ? 'warning' : 'info', text: gradeText(s.steepest.pct, 'f') });
  if (s.tightestR < 25) cautions.push({ tone: 'warning', text: curveText(s.tightestR) });
  if (s.crossings) cautions.push({ tone: 'warning', text: `踏切 ${s.crossings} か所` });
  if (s.tunnels) cautions.push({ tone: 'info', text: 'トンネルあり' });
  return {
    title: s.title, ref: s.ref, classLabel: s.classLabel, roadClass: s.roadClass, at0: s.at0, at1: s.at1, lengthM: s.lengthM,
    maxLevel: s.maxLevel, minWidthM: Number.isFinite(s.minWidthM) ? s.minWidthM : null, facts, cautions,
  };
}

// ---------------------------------------------------------------- 地図で押した位置の区間

/** 点 p から線分 ab への距離と、線分の上の位置（0〜1） */
function segDist(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2));
  return Math.hypot(a[0] + dx * t - p[0], a[1] + dy * t - p[1]);
}

/**
 * 押した位置にいちばん近い区間（道路網の座標 m で計算）。
 * @param links 区間（shape は道路網の座標）
 * @param nodeXY id → [x, y]
 * @param p 押した位置 [x, y]
 * @param maxM これより遠ければ null
 */
export function linkNear(links, nodeXY, p, maxM = 25) {
  let best = null, bd = maxM;
  for (const l of links) {
    const a = nodeXY(l.from), b = nodeXY(l.to);
    if (!a || !b) continue;
    const pts = [a, ...(l.shape || []), b];
    // 端点の外に大きく離れた区間は飛ばす（速さのため）
    let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
    for (const [x, y] of pts) { if (x < minx) minx = x; if (x > maxx) maxx = x; if (y < miny) miny = y; if (y > maxy) maxy = y; }
    if (p[0] < minx - bd || p[0] > maxx + bd || p[1] < miny - bd || p[1] > maxy + bd) continue;
    for (let i = 1; i < pts.length; i++) {
      const d = segDist(p, pts[i - 1], pts[i]);
      // 同じくらいの距離なら、広い道（上位の種別）を選ぶ
      if (d < bd - 0.5 || (best && Math.abs(d - bd) <= 0.5 && rank(l) > rank(best))) { bd = d; best = l; }
    }
  }
  return best ? { link: best, distM: bd } : null;
}
const RANK = { expressway: 6, motorway: 5, national: 4, prefectural: 3, major_local: 3, municipal: 2, residential: 1, alley: 0 };
const rank = (l) => RANK[l.roadClass] ?? 0;
