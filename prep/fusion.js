// 複数の無料データを道路網に重ねる（DEC-015）。
// どの値も「観測」として出典・日付と一緒に持ち、断定に使うのは公式の規制（JARTIC）だけ。
// 推定（信号の有無など）は estimate として別に持ち、案内の数え上げには使わない。
//
// 入力はすべて data/real/ のテキスト（ブラウザで取得し、ハッシュを確かめて移したもの）。

const M_LAT = 111320;
export const projector = (origin) => {
  const [lon0, lat0] = origin;
  const mLon = M_LAT * Math.cos((lat0 * Math.PI) / 180);
  return ([lon, lat]) => [(lon - lon0) * mLon, (lat - lat0) * M_LAT];
};

const rows = (text) => text.split('\n').filter((l) => l && !l.startsWith('#'));
const parsePts = (s) => (s ? s.split('/').map((seg) => seg.split(';').map((p) => p.trim().split(/\s+/).map(Number)).filter((p) => p.length === 2 && p.every(Number.isFinite))) : []);

/** リンクの形（両端の交差点を含む）。shape は途中の点だけを持つ */
export function linkGeom(area, link) {
  const n = area._nodeMap ?? (area._nodeMap = new Map(area.nodes.map((x) => [x.id, x])));
  const a = n.get(link.from), b = n.get(link.to);
  return [[a.x, a.y], ...(link.shape || []), [b.x, b.y]];
}

function nearestOnPolyline(geom, [px, py]) {
  let best = { d: Infinity };
  for (let k = 0; k + 1 < geom.length; k++) {
    const [x1, y1] = geom[k], [x2, y2] = geom[k + 1];
    const dx = x2 - x1, dy = y2 - y1, L2 = dx * dx + dy * dy;
    if (L2 < 1e-9) continue;
    const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / L2));
    const d = Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
    if (d < best.d) { const L = Math.sqrt(L2); best = { d, ux: dx / L, uy: dy / L }; }
  }
  return best;
}

function resample(pts, stepM) {
  const out = [];
  for (let k = 0; k + 1 < pts.length; k++) {
    const [x1, y1] = pts[k], [x2, y2] = pts[k + 1];
    const L = Math.hypot(x2 - x1, y2 - y1);
    if (L < 1e-6) continue;
    const ux = (x2 - x1) / L, uy = (y2 - y1) / L;
    for (let s = 0; s < L; s += stepM) out.push({ x: x1 + ux * s, y: y1 + uy * s, ux, uy });
  }
  return out;
}

/**
 * 線の規制・バス路線などを、向きを含めてリンクに当てはめる。
 * 線に沿って 4 m ごとに点を取り、maxM 以内で向きが 30° 以内のリンクに数える。
 * 戻り値: [{link, dir:'f'|'r', share}]（share = リンクのうち覆われた割合）
 */
export function matchLine(area, ptsXY, { maxM = 10, stepM = 4, minShare = 0.4 } = {}) {
  const samples = resample(ptsXY, stepM);
  const hit = new Map();
  for (const s of samples) {
    let best = null;
    for (const link of linksNear(area, s.x, s.y, maxM)) {
      const g = link._geom ?? (link._geom = linkGeom(area, link));
      const r = nearestOnPolyline(g, [s.x, s.y]);
      if (r.d > maxM) continue;
      const cos = r.ux * s.ux + r.uy * s.uy;
      if (Math.abs(cos) < Math.cos(Math.PI / 6)) continue;
      if (!best || r.d < best.r.d) best = { link, r, cos };
    }
    if (!best) continue;
    const h = hit.get(best.link) ?? { f: 0, r: 0 };
    h[best.cos > 0 ? 'f' : 'r']++;
    hit.set(best.link, h);
  }
  const out = [];
  for (const [link, h] of hit) {
    const share = Math.min(1, ((h.f + h.r) * stepM) / Math.max(link.lengthM, stepM));
    if (share < minShare && h.f + h.r < 3) continue;
    out.push({ link, dir: h.f >= h.r ? 'f' : 'r', share: Math.round(share * 100) / 100 });
  }
  return out;
}

// 格子に分けた索引（道路網ごとに一度だけ作る。広い範囲でも照合が速くなる）
const GRID_M = 60;
const gridCache = new WeakMap();
function gridOf(area) {
  let g = gridCache.get(area);
  if (g && g.nLinks === area.links.length && g.nNodes === area.nodes.length) return g;
  g = { nLinks: area.links.length, nNodes: area.nodes.length, links: new Map(), nodes: new Map() };
  const put = (m, i, j, v) => { const k = i + ',' + j; let a = m.get(k); if (!a) m.set(k, (a = [])); a.push(v); };
  for (const link of area.links) {
    const pts = link._geom ?? (link._geom = linkGeom(area, link));
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of pts) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    for (let i = Math.floor(x0 / GRID_M); i <= Math.floor(x1 / GRID_M); i++) for (let j = Math.floor(y0 / GRID_M); j <= Math.floor(y1 / GRID_M); j++) put(g.links, i, j, link);
  }
  for (const n of area.nodes) put(g.nodes, Math.floor(n.x / GRID_M), Math.floor(n.y / GRID_M), n);
  gridCache.set(area, g);
  return g;
}
function near(map, x, y, r) {
  const out = new Set();
  for (let i = Math.floor((x - r) / GRID_M); i <= Math.floor((x + r) / GRID_M); i++)
    for (let j = Math.floor((y - r) / GRID_M); j <= Math.floor((y + r) / GRID_M); j++) for (const v of map.get(i + ',' + j) || []) out.add(v);
  return out;
}
export const linksNear = (area, x, y, r) => near(gridOf(area).links, x, y, r);
export const nodesNear = (area, x, y, r) => near(gridOf(area).nodes, x, y, r);

function nearestNode(area, [x, y], maxM) {
  let best = null;
  for (const n of nodesNear(area, x, y, maxM)) {
    const d = Math.hypot(n.x - x, n.y - y);
    if (d <= maxM && (!best || d < best.d)) best = { n, d };
  }
  return best?.n ?? null;
}

// ---------------------------------------------------------------- JARTIC

export const JARTIC_KINDS = {
  1: '歩行者用道路', 3: '自転車及び歩行者用道路', 5: '車両通行止め', 11: '一方通行', 12: '指定方向外進行禁止',
  63: '一時停止', 85: '横断歩道', 112: '最高速度', 115: '駐車禁止',
};

/** data/real/tsurugamine-jartic.tsv（拡張版標準フォーマット k_2.1 の一部の列）を読む */
export function parseJartic(text) {
  const [head, ...body] = rows(text);
  const cols = head.split('\t');
  return body.map((line) => {
    const v = Object.fromEntries(line.split('\t').map((x, i) => [cols[i], x]));
    const windows = [];
    for (const [a, b, wd, veh] of [['c43', 'c44', 'c45', 'c46'], ['c52', 'c53', 'c54', 'c55']]) {
      if (v[a] && v[b]) windows.push(jarticWindow(v[a], v[b], v[wd], v[veh]));
    }
    return {
      code: Number(v.c12), kind: JARTIC_KINDS[Number(v.c12)] ?? `種別${v.c12}`, key: v.c21,
      segments: parsePts(v.c24), approach: parsePts(v.c35).flat(), dirCode: v.c40 || null,
      windows, lengthM: Number(v.c133) || null, speedKmh: Number(v.c138) || null, place: v.c154 || null,
    };
  });
}

/**
 * 規制の時間帯。時刻は 4 桁にそろえる。0–0 は終日。曜日コード 9 は曜日の指定なし（愛知県は終日の一方通行もすべて 9）。
 * コード 1（朝の通学路など）は、曜日が分からない計算でも避ける側に倒し、someDays に印を残す。ほかのコード（日曜の歩行者天国など）は注意書きにとどめる
 */
function jarticWindow(from, to, weekday, vehicle) {
  const p = (t) => `${t}`.padStart(4, '0'), a = p(from), b = p(to), wd = weekday && weekday !== '9' ? weekday : null;
  return { from: a, to: a === '0000' && b === '0000' ? '2400' : b, weekday: wd === '1' ? null : wd, vehicle: vehicle || null, ...(wd === '1' ? { someDays: true } : {}) };
}

/** 一日中かどうか（0000–2400 で曜日の指定なし） */
export const isAllDay = (windows) => !windows.length || windows.some((w) => w.from === '0000' && w.to === '2400' && !w.weekday && !w.someDays);
export const windowLabel = (ws) => ws.map((w) => `${w.from.slice(0, 2)}:${w.from.slice(2)}–${w.to.slice(0, 2)}:${w.to.slice(2)}${w.weekday || w.someDays ? '（曜日の指定あり）' : ''}`).join('・');

function reverseLink(link) {
  [link.from, link.to] = [link.to, link.from];
  if (link.shape) link.shape = [...link.shape].reverse();
  delete link._geom;
}

/**
 * JARTIC の規制を道路網に当てはめる。
 * - 一方通行（終日）: oneway にして、許される向きが from→to になるようリンクの向きをそろえる
 * - 一方通行・通行止め（時間帯）: timeRules（出発時刻を指定したときだけ効く。指定がなければ注意書き）
 * - 車両通行止め・歩行者用道路（終日）: restrictions.noEntry
 * - 最高速度: speedLimitKmh（走行速度の見積もりも上限で抑える）
 * - 一時停止・横断歩道: 交差点の手がかり（regulationHints）
 */
export function applyJartic(area, recs, { origin, date }) {
  const P = projector(origin);
  const src = () => ({ source: 'JARTIC', date });
  const stats = { oneway: 0, onewayTimed: 0, closed: 0, closedTimed: 0, speed: 0, stop: 0, crosswalk: 0, unmatched: 0, turnBan: 0 };
  for (const r of recs) {
    // 車両通行止め・一方通行は、対象車両コード A が「1」（車両すべて）のときだけ全車に効かせる。
    // B〜D だけのもの（大型車など特定の車種）は、車種の対応表を確かめるまでは注意書きにとどめる
    const allVehicles = r.allVehicles ?? (r.code === 1 || r.code === 3 || r.code === 112 || r.windows.some((w) => w.vehicle === '1'));
    if ((r.code === 5 || r.code === 11) && !allVehicles) {
      for (const seg of r.segments) {
        if (seg.length < 2) continue;
        for (const m of matchLine(area, seg.map(P), { maxM: 8 }))
          (m.link.regulations ??= []).push({ kind: `${r.kind}（特定の車種）`, ...src(r), windows: isAllDay(r.windows) ? null : windowLabel(r.windows), vehicleSpecific: true });
      }
      stats.vehicleSpecific = (stats.vehicleSpecific ?? 0) + 1;
      continue;
    }
    if (r.code === 11 || r.code === 5 || r.code === 1 || r.code === 3 || r.code === 112) {
      // 指定・禁止方向コード 2 は「通行できる向き」に、1 は「禁止の向き」（逆）に点が並ぶ
      const forwardIsAllowed = r.dirCode !== '1';
      let any = false;
      for (const seg of r.segments) {
        if (seg.length < 2) continue;
        for (const m of matchLine(area, seg.map(P), { maxM: 8 })) {
          any = true;
          const L = m.link;
          (L.regulations ??= []).push({ kind: r.kind, ...src(r), windows: isAllDay(r.windows) ? null : windowLabel(r.windows) });
          if (r.code === 112) { if (!(r.speedKmh >= 5)) continue; L.speedLimitKmh = r.speedKmh; L.speedKmh = Math.min(L.speedKmh, r.speedKmh); stats.speed++; continue; }
          if (r.code === 11) {
            const allowed = (m.dir === 'f') === forwardIsAllowed ? 'f' : 'r';
            if (isAllDay(r.windows)) {
              if (allowed === 'r') reverseLink(L);
              L.oneway = true; stats.oneway++;
            } else {
              (L.timeRules ??= []).push({ kind: 'oneway', allowed, windows: r.windows, label: `${windowLabel(r.windows)} は一方通行` });
              stats.onewayTimed++;
            }
          } else if (isAllDay(r.windows)) {
            (L.restrictions ??= {}).noEntry = true; stats.closed++;
          } else {
            (L.timeRules ??= []).push({ kind: 'closed', windows: r.windows, label: `${windowLabel(r.windows)} は${r.kind}` });
            stats.closedTimed++;
          }
        }
      }
      if (!any) stats.unmatched++;
    } else if (r.code === 63 || r.code === 85 || r.code === 12) {
      const p = r.segments.flat()[0];
      if (!p) continue;
      const n = nearestNode(area, P(p), r.code === 85 ? 20 : 15);
      if (!n) { stats.unmatched++; continue; }
      const h = (n.regulationHints ??= { stop: 0, crosswalk: 0, turnBan: 0 });
      if (r.code === 63) { h.stop++; stats.stop++; }
      else if (r.code === 85) { if (r.place !== '単路') { h.crosswalk++; stats.crosswalk++; } }
      else { h.turnBan++; stats.turnBan++; }
    }
  }
  return stats;
}

// ---------------------------------------------------------------- 幅の手がかり

/** linkId → 列 の表（# で始まる行は注記） */
export function parseLinkTable(text, names) {
  const out = new Map();
  for (const l of rows(text)) {
    const [id, ...rest] = l.split('\t');
    out.set(id, Object.fromEntries(names.map((k, i) => [k, Number(rest[i])])));
  }
  return out;
}

/** OpenStreetMap のバス路線と width/lanes タグ（data/real/tsurugamine-osm-bus-width.tsv） */
export function parseOsmBusWidth(text) {
  return rows(text).map((l) => {
    const [kind, wayId, tags, coords] = l.split('\t');
    return { kind, wayId, tags, pts: coords.split(';').map((p) => p.split(' ').map(Number)) };
  });
}

/**
 * 幅の手がかりを重ねる。
 * - PLATEAU の道路の面（LOD1）からの幅: widths に観測として足す（p20、3 点以上）
 * - 建物のすき間: 上限 widthBounds.upperM（p20、3 点以上。家の塀や庭の分だけ実際の道より広い）
 * - バス路線: 下限 widthBounds.lowerM = バスの幅 2.5 m ＋ 余裕 0.3 m（バスが通れるなら少なくともこれだけある）
 * - OpenStreetMap の width タグ: 観測。lanes ≥ 2 は下限（1 車線 2.5 m として）
 */
export function applyWidthEvidence(area, { plateau, gaps, osm, origin, dates }) {
  const P = projector(origin);
  const byId = new Map(area.links.map((l) => [l.id, l]));
  const stats = { plateau: 0, upper: 0, bus: 0, osmWidth: 0, osmLanes: 0 };
  for (const [id, v] of plateau) {
    const L = byId.get(id);
    if (!L || v.hits < 3 || !(v.p20 >= 1.5)) continue;
    (L.widths ??= []).push({ valueM: v.p20, source: 'PLATEAU 横浜市 道路モデル LOD1 の面から計算', date: dates.plateau });
    stats.plateau++;
  }
  for (const [id, v] of gaps) {
    const L = byId.get(id);
    if (!L || v.hits < 3 || !(v.p20 > 0)) continue;
    L.widthBounds = { ...L.widthBounds, upperM: v.p20, upperSource: `国土地理院 建物の外形のすき間（${dates.gaps}）` };
    stats.upper++;
  }
  const busNames = new Map();
  for (const w of osm) {
    const ms = matchLine(area, w.pts.map(P), { maxM: 12, minShare: 0.5 });
    for (const { link: L } of ms) {
      if (w.kind === 'bus') {
        L.widthBounds = { ...L.widthBounds, lowerM: Math.max(L.widthBounds?.lowerM ?? 0, 2.8), lowerSource: 'OpenStreetMap のバス路線（バスの幅 2.5 m ＋ 0.3 m）' };
        busNames.set(L.id, w.tags);
        L.busRoute = true;
      } else {
        const t = Object.fromEntries(w.tags.split(',').map((kv) => kv.split('=')));
        const wm = parseFloat(t.width ?? t.est_width);
        if (Number.isFinite(wm) && wm >= 1.5 && wm <= 40) {
          (L.widths ??= []).push({ valueM: wm, source: 'OpenStreetMap width タグ', date: dates.osm });
          stats.osmWidth++;
        }
        const lanes = parseInt(t.lanes, 10);
        if (lanes >= 2) {
          L.widthBounds = { ...L.widthBounds, lowerM: Math.max(L.widthBounds?.lowerM ?? 0, lanes * 2.5), lowerSource: `OpenStreetMap lanes=${lanes}（1 車線 2.5 m として）` };
          stats.osmLanes++;
        }
      }
    }
  }
  stats.bus = busNames.size;
  return stats;
}

// ---------------------------------------------------------------- 信号の推定（7: 航空写真 × 8: 路上写真の検出 × 規制）

/**
 * 交差点ごとに「信号がありそうか」を手がかりの足し算（ロジット）で見積もる。
 * 重みは手で決めた値で、OpenStreetMap の信号（15 か所）で確かめるだけに使う（合わせ込まない）。
 * - 一時停止の規制がある交差点は、信号がないことが多い（強い負の手がかり）
 * - 横断歩道の規制、国道・県道どうしの交差、バス路線は正の手がかり
 * - 航空写真: 停止線らしい白い横一列（rowMax）
 * - 路上写真の検出（Mapillary の traffic light 地物）: あれば強い正の手がかり。利用者のトークンが要るので、いまは未取得
 */
export const SIGNAL_WEIGHTS = Object.freeze({ base: -3.0, majorEach: 1.2, crosswalk: 1.0, stop: -2.0, bus: 0.6, rowMax: 3.0, mapillary: 3.0, legs4: 0.4 });

export function signalFeatures(area, ortho) {
  const inc = new Map(area.nodes.map((n) => [n.id, []]));
  for (const L of area.links) { inc.get(L.from).push(L); inc.get(L.to).push(L); }
  return new Map(area.nodes.map((n) => {
    const ls = inc.get(n.id);
    const major = ls.filter((l) => l.roadClass === 'national' || l.roadClass === 'prefectural').length;
    const o = ortho.get(n.id);
    return [n.id, {
      legs: ls.length, major, bus: ls.some((l) => l.busRoute),
      stop: n.regulationHints?.stop ?? 0, crosswalk: n.regulationHints?.crosswalk ?? 0,
      rowMax: o?.rowMax ?? 0, mapillary: n.mapillarySignal ?? null,
    }];
  }));
}

export function signalLogit(f, w = SIGNAL_WEIGHTS) {
  let z = w.base + w.majorEach * Math.min(f.major, 3) + (f.crosswalk ? w.crosswalk : 0) + (f.stop ? w.stop : 0)
    + (f.bus ? w.bus : 0) + w.rowMax * f.rowMax + (f.legs >= 4 ? w.legs4 : 0);
  if (f.mapillary === true) z += w.mapillary;
  return z;
}

/** 推定を付ける。OpenStreetMap で信号が分かっている交差点には付けない（観測を優先） */
export function attachSignalEstimates(area, ortho, { threshold = 0.6 } = {}) {
  const feats = signalFeatures(area, ortho);
  let n = 0;
  for (const node of area.nodes) {
    const f = feats.get(node.id);
    if (f.legs < 3 || node.signal) continue;
    const p = 1 / (1 + Math.exp(-signalLogit(f)));
    if (p < threshold) continue;
    const why = [];
    if (f.major >= 2) why.push('国道・県道どうしの交差');
    if (f.crosswalk) why.push('横断歩道の規制');
    if (f.bus) why.push('バス路線');
    if (f.rowMax >= 0.3) why.push('航空写真に停止線らしい白線');
    node.signalEstimate = { p: Math.round(p * 100) / 100, why, source: '推定（JARTIC 規制・航空写真・道路種別から）' };
    n++;
  }
  return n;
}

/** 推定の当たり具合（OpenStreetMap の信号を正解として、3 本以上の交差点で） */
export function evaluateSignals(area, ortho) {
  const feats = signalFeatures(area, ortho);
  const xs = area.nodes.filter((n) => feats.get(n.id).legs >= 3).map((n) => ({ y: !!n.signal, z: signalLogit(feats.get(n.id)) }));
  const pos = xs.filter((x) => x.y), neg = xs.filter((x) => !x.y);
  let s = 0;
  for (const p of pos) for (const q of neg) s += p.z > q.z ? 1 : p.z === q.z ? 0.5 : 0;
  const top = [...xs].sort((a, b) => b.z - a.z).slice(0, pos.length);
  return { n: xs.length, positives: pos.length, auc: Math.round((s / (pos.length * neg.length)) * 1000) / 1000,
    precisionAtK: Math.round((top.filter((x) => x.y).length / pos.length) * 100) / 100 };
}

// ---------------------------------------------------------------- 8: 路上写真の検出（Mapillary）

/**
 * Mapillary API v4 の地物（map_features）の応答から、信号機の検出を交差点に付ける。
 * 取得には利用者が作ったアクセストークンが要る（開発者ページで作る。こちらでは入力しない）。
 * 例: GET https://graph.mapillary.com/map_features?access_token=…&fields=id,object_value,geometry,last_seen_at&bbox=…
 *     object_value が object--traffic-light-- で始まるもの（車両用の信号）
 * 利用規約上、地物の位置は「手がかり」として使い、画像そのものは保存しない。
 */
export function attachMapillarySignals(area, json, { origin, maxM = 25 }) {
  const P = projector(origin);
  const feats = (json?.data || []).filter((f) => /^object--traffic-light--(general|other)/.test(f.object_value || '') && f.geometry?.type === 'Point');
  let n = 0;
  for (const f of feats) {
    const node = nearestNode(area, P(f.geometry.coordinates), maxM);
    if (!node) continue;
    if (!node.mapillarySignal) n++;
    node.mapillarySignal = true;
    (node.mapillarySeen ??= []).push(f.last_seen_at ? new Date(f.last_seen_at).toISOString().slice(0, 10) : null);
  }
  return { features: feats.length, nodes: n };
}

// ---------------------------------------------------------------- 広い範囲の JARTIC（data/regions/*-jartic.json.gz）

/**
 * 圧縮形式の JARTIC（tools で切り出したもの）を parseJartic と同じ形の記録にする。
 * 形式: {meta:{base:[lon0,lat0], scale}, recs:[[code, coords, dirCode, allVehicles, windows, speedKmh, atIntersection, approach]]}
 * coords は区間を '/'、点を ';' で区切り、各区間の最初の点は基準からの差、以降は直前からの差（scale 分の 1 度）。
 * bbox [西, 南, 東, 北] を渡すと、どれかの点がその中にある記録だけを返す。
 */
export function decodeCompactJartic(json, bbox = null) {
  const [L0, A0] = json.meta.base, K = json.meta.scale;
  const dec = (s) => (s ? s.split('/').map((seg) => { let x = 0, y = 0; return seg.split(';').map((p) => { const [dx, dy] = p.split(',').map(Number); x += dx; y += dy; return [L0 + x / K, A0 + y / K]; }); }) : []);
  const inBox = (segs) => !bbox || segs.some((seg) => seg.some(([x, y]) => x >= bbox[0] && x <= bbox[2] && y >= bbox[1] && y <= bbox[3]));
  const out = [];
  for (const [code, coords, dirCode, allVeh, wins, speed, atIsec, approach] of json.recs) {
    const segments = dec(coords);
    if (!inBox(segments)) continue;
    const windows = (wins ? wins.split(',') : []).map((w) => {
      const m = /^(\d{1,4})-(\d{1,4})(?:w(.+))?$/.exec(w); // 先頭の 0 が落ちた時刻（730-900、0-2400）も読む（DEC-077）
      return m ? jarticWindow(m[1], m[2], m[3], allVeh ? '1' : null) : null;
    }).filter(Boolean);
    if (allVeh && !windows.length) windows.push({ from: '0000', to: '2400', weekday: null, vehicle: '1' });
    out.push({ code, kind: JARTIC_KINDS[code] ?? `種別${code}`, segments, approach: dec(approach).flat(), dirCode: dirCode || null,
      windows, lengthM: null, speedKmh: speed || null, place: atIsec ? '交差点' : '単路', allVehicles: !!allVeh, blank: !wins });
  }
  return out;
}
