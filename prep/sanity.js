// 道路網の値の点検（DEC-033）。区画ファイルは書き換えず、読み込むときに直す。
//
// 1) 幅: 道路縁（地理院地図Vector）から測った幅のうち、
//    - 山間部などは、元の地図（2 万 5 千分 1）の道路記号の太さ（5・10・20 m ちょうど）を測ってしまっている。実際の幅ではないので捨て、幅員区分に戻す
//    - 幅員区分の上限を 1 m より大きく超えるものは、歩道・空き地・隣の道を含んでいるとみて「上限＋1 m」で抑える
//    例: 神奈川県道 70 号（ヤビツ峠の北側）は区分 3〜5.5 m なのに「実測 10 m」だった。車載動画で見ると 1〜1.5 車線
// 2) 走る速さ: 国道・県道・広い市道は規制の速度（なければ種別ごとの値）で流れるとみて、すれ違いにくい幅・きついカーブで落とす（規制の表示 speedLimitKmh は変えない）。
//    前は「種別ごとの仮の値（40 km/h など）と規制の小さい方」だったので、規制 50〜60 km/h の幹線も 40 km/h になり、一般道の所要時間が実際の約 1.5 倍だった
// 3) 通行止め: 国道・県道の途中の 1 区間だけに付いた終日の通行止めは、並行する歩道・側道の規制の取り違えとみて外す（OpenStreetMap で車の道と確かめられるときだけ）
// 4) 信号: 大きな交差点には信号の点がいくつもある。1 つの交差点で何度も待たないよう、待ち時間を分け合う（signalShare）

// 5) 踏切: 待ち時間の見込みを足す（delayS）。1 時間に 40 分以上閉まる「開かずの踏切」の区間は長めにする
//    鶴ヶ峰駅付近（西谷〜二俣川）: 横浜市の資料で 10 か所中 9 か所が開かずの踏切。地下化は 2033 年度の予定なので、それまでの間

// 6) 最高速度: 一般道の 90 km/h 以上は、上を通る・交差する高速道路の規制の取り違えとみて捨てる（国道296号 成田市の 133 m に 120 km/h が付いていた、DEC-056）。
//    一般道の指定は 80 km/h まで
const MAX_SURFACE_KMH = 80;

/** 踏切 1 か所の待ち時間の見込み（秒）。ふだんの踏切は、止まる手間 10 秒＋たまに閉まっている分 */
const CROSSING_S = 30, LONG_CROSSING_S = 90;
const LONG_CROSSINGS = [{ name: '相鉄本線 西谷〜二俣川', bbox: [139.5325, 35.4620, 139.5660, 35.4800] }];
export function crossingDelay(link) {
  // 線路ごとに点があるので、40 m 以内は 1 つの踏切とみる
  const at = [];
  for (const [lon, lat] of link.levelCrossings || []) if (!at.some(([x, y]) => Math.hypot((x - lon) * 90600, (y - lat) * 111320) < 40)) at.push([lon, lat]);
  return at.reduce((s, [lon, lat]) => s + (LONG_CROSSINGS.some(({ bbox: b }) => lon >= b[0] && lon <= b[2] && lat >= b[1] && lat <= b[3]) ? LONG_CROSSING_S : CROSSING_S), 0);
}

const SYMBOL_M = [5, 10, 20], SYMBOL_TOL = 0.15, OVER_M = 1;

/** 測った幅を点検する。直すところがなければ同じ配列を返す */
export function checkWidths(widths, range) {
  if (!widths?.length || !range) return widths;
  const limit = Number.isFinite(range.maxM) && range.maxM < 19.5 ? range.maxM + OVER_M : Infinity;
  // 5.5 m 以上の区分なのに、その 7 割もない幅: 中央分離帯・橋の縁などの間を測ったもの（新 4 号国道の橋が 2.2 m、DEC-034）。狭い区分では安全側に、測った値を使う
  const floor = range.minM >= 5.5 ? range.minM * 0.7 : 0;
  let changed = false;
  const out = [];
  for (const w of widths) {
    const thin = w.valueM < floor;
    if (!/道路縁/.test(w.source ?? '') || !(thin || w.valueM > limit)) { out.push(w); continue; }
    changed = true;
    if (thin) { out.push({ ...w, valueM: range.minM, rawM: w.valueM, note: '幅員区分の下限まで上げた' }); continue; }
    if (SYMBOL_M.some((s) => Math.abs(w.valueM - s) <= SYMBOL_TOL)) continue;
    out.push({ ...w, valueM: limit, rawM: w.valueM, note: '幅員区分の上限で抑えた' });
  }
  return changed ? out : widths;
}

/** すれ違いにくい幅で落ちる速さ（km/h）。幅が分からなければ区分の中ほどで見る */
export function widthSpeedCap(link) {
  const r = link.widthRange, w = link.widths?.length ? Math.min(...link.widths.map((x) => x.valueM)) : r && Number.isFinite(r.maxM) ? (r.minM + r.maxM) / 2 : null;
  if (w == null) return Infinity;
  if (link.oneway) return w < 3 ? 15 : w < 3.5 ? 25 : Infinity;
  return w < 3 ? 15 : w < 4 ? 25 : w < 5.5 ? 30 : Infinity; // 県道 70 号（1〜1.5 車線の山道）の車載動画の平均が約 30 km/h
}

/** きついカーブを通る 80 m ぶんだけ、横方向の加速度 2.5 m/s² までの速さに落とした、区間を通しての速さ（km/h） */
export function curveSpeed(link, speedKmh) {
  const R = link.curveRadiusM;
  if (!Number.isFinite(R) || R >= 60 || !(link.lengthM > 0)) return speedKmh;
  const vc = Math.max(12, 3.6 * Math.sqrt(2.5 * R));
  if (vc >= speedKmh) return speedKmh;
  const s = Math.min(link.lengthM, 80);
  return link.lengthM / ((link.lengthM - s) / speedKmh + s / vc);
}

/** 流れの速さ（km/h）。規制があればその速さ（上限 60）、なければ種別ごとの値 */
const FLOW = { national: 50, prefectural: 40, major_local: 40, municipal: 30 };
function flowSpeed(link) {
  const base = FLOW[link.roadClass];
  if (!base) return link.speedKmh;
  return Number.isFinite(link.speedLimitKmh) ? Math.min(60, link.speedLimitKmh) : base;
}

/**
 * 通行止めの取り違えとみるもの（広い道だけ。住宅地の道の通行止めはそのまま信じる）
 *  - 一方通行と終日の車両通行止めが重なる: 逆向きの進入禁止を区間全体に付けたもの（新 4 号国道の側道など、DEC-034）
 *  - OpenStreetMap で車の道と分かっている国道・県道・広い市道の、終日の歩行者用道路・自転車歩行者用道路: 並行する歩道の規制（DEC-034）
 *  - 国道・県道の途中の 200 m 未満の通行止め（DEC-033）
 */
function closureDoubt(l) {
  const arterial = /^(national|prefectural|major_local)$/.test(l.roadClass);
  if (!arterial && l.roadClass !== 'municipal') return false;
  const kinds = (l.regulations || []).map((r) => r.kind);
  if (l.oneway && kinds.includes('一方通行') && kinds.includes('車両通行止め')) return true;
  const osmRoad = l.sources?.name === 'OSM' || l.sources?.ref === 'OSM' || l.sources?.lanes === 'OSM';
  if (osmRoad && !kinds.includes('車両通行止め') && kinds.some((k) => /歩行者用道路/.test(k))) return true;
  return arterial && l.lengthM < 200 && l.sources?.name === 'OSM';
}

/** 1 点だけ飛び出して戻る形を直す（切れ端の重なり。そのままだと、まっすぐな道が折り返しに見える）。直せば新しい形、なければ null */
export function despike(pts) {
  const out = pts.slice();
  let hit = false;
  for (let i = 1; i < out.length - 1; i++) {
    const [ax, ay] = out[i - 1], [bx, by] = out[i], [cx, cy] = out[i + 1], ux = bx - ax, uy = by - ay, vx = cx - bx, vy = cy - by, L = Math.hypot(ux, uy) * Math.hypot(vx, vy);
    if (L > 0 && (ux * vx + uy * vy) / L < -0.94) { out.splice(i, 1); hit = true; i = Math.max(0, i - 2); }
  }
  return hit ? out : null;
}

/** 区間を点検したものを返す（直すところがなければ同じもの）。区分別の狭路レベルは、幅を直した区間だけ計算し直させる */
export function sanitizeLink(link) {
  if (link._ok) return link;
  const highway = link.roadClass === 'expressway' || link.roadClass === 'motorway';
  let l = link;
  if (!highway && link.speedLimitKmh > MAX_SURFACE_KMH) { l = { ...link }; delete l.speedLimitKmh; } // 6)
  if (!highway) {
    const widths = checkWidths(link.widths, link.widthRange);
    if (widths !== link.widths) { l = { ...l, widths }; delete l.classLevels; }
  }
  const speed = Math.round(curveSpeed(l, highway ? l.speedKmh : Math.min(flowSpeed(l), widthSpeedCap(l))) * 10) / 10;
  if (speed !== l.speedKmh) l = l === link ? { ...link, speedKmh: speed } : Object.assign(l, { speedKmh: speed });
  if (l.restrictions?.noEntry && !l.noMotor && closureDoubt(l)) { // noMotor: 車が通れない印を OpenStreetMap で確かめた道（DEC-081）
    const { noEntry, ...rest } = l.restrictions;
    l = { ...l, restrictions: rest, closureDoubt: true };
  }
  const delayS = highway ? 0 : crossingDelay(l);
  if (delayS) l = { ...l, delayS };
  return l === link ? link : Object.assign(l, { _ok: true });
}

/** 道路網（節と区間の Map）をまとめて点検する。直した数を返す */
export function sanitizeNetwork(nodes, links) {
  let changed = 0;
  for (const [id, l] of links) {
    let s = sanitizeLink(l);
    const a = nodes.get(l.from), b = nodes.get(l.to);
    if (a && b && s.shape?.length && !s._spike) {
      const p = despike([[a.x, a.y], ...s.shape, [b.x, b.y]]);
      if (p) { let m = 0; for (let i = 1; i < p.length; i++) m += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); s = { ...s, shape: p.slice(1, -1), lengthM: Math.max(1, Math.round(m * 10) / 10), _spike: true }; }
    }
    if (s !== l) { links.set(id, s); changed++; }
  }
  // 番号のある国道・県道の途中にある、名前の付いていない 200 m 未満の通行止め（丸子橋の 43 m など）: 両端が番号のある道に続いていれば、並行する歩道の規制の取り違えとみて外す（DEC-037）
  const gaps = [...links.values()].filter((l) => l.restrictions?.noEntry && !l.seasonal && !l.noMotor && l.lengthM < 200 && /^(national|prefectural|major_local)$/.test(l.roadClass) && !l.ref);
  if (gaps.length) {
    const ends = new Map(gaps.flatMap((l) => [[l.from, new Set()], [l.to, new Set()]]));
    for (const l of links.values()) if (l.ref && !l.restrictions?.noEntry) for (const id of [l.from, l.to]) for (const r of ends.has(id) ? `${l.ref}`.match(/\d+/g) ?? [] : []) ends.get(id).add(r);
    for (const l of gaps) if ([...ends.get(l.from)].some((r) => ends.get(l.to).has(r))) { const { noEntry, ...rest } = l.restrictions; links.set(l.id, { ...l, restrictions: rest, closureDoubt: true }); changed++; }
  }
  // 35 m 以内でつながる信号どうしは、1 つの交差点とみて待ち時間を分け合う
  const mates = new Map();
  for (const l of links.values()) {
    if (l.lengthM > 35 || !nodes.get(l.from)?.signal || !nodes.get(l.to)?.signal) continue;
    for (const [a, b] of [[l.from, l.to], [l.to, l.from]]) { if (!mates.has(a)) mates.set(a, new Set()); mates.get(a).add(b); }
  }
  for (const [id, m] of mates) nodes.set(id, { ...nodes.get(id), signalShare: Math.round(100 / (1 + m.size)) / 100 });
  return { changed, signalGroups: mates.size };
}
