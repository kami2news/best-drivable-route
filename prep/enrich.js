// 道路網の区間に、OpenStreetMap の道路の項目・標高からの勾配・形からのカーブを足す（DEC-031）。tests/enrich.test.js
// 方針（docs/decisions.md DEC-031）:
//  - 道路名・路線番号・車線数・橋とトンネルは、区間の 60 % 以上が同じ OSM の道に重なったときだけ付ける
//  - 最高速度は JARTIC がない区間だけ OSM で補う（JARTIC が正）
//  - 一方通行は JARTIC がない区間だけ OSM で補う。ただし誤ると通れる道を塞ぐので、条件を厳しくする:
//      区間の 80 % 以上が重なる／上下線が分かれた道（地理院の中央分離帯あり・向きが逆の一方通行の道が並ぶ）は除く／
//      高速道路はランプ（_link）だけ／30 m 未満の区間（交差点の近くで隣の道を拾いやすい）は除く
//  - 勾配は橋・トンネルを除く（標高は地面の高さのため）。カーブの半径は形から推定する
import { resolveWidthByClass } from '../engine/scoring.js';
import { CLASS_ORDER } from '../engine/vehicle.js';
import { PARAMS } from '../engine/params.js';
import { gradeOf, curveRadiusOf } from './dem.js';

const F = { highway: 0, ref: 1, name: 2, lanes: 3, maxspeed: 4, oneway: 5, structure: 6, toll: 7, officialName: 8, coords: 9 };
const CELL = 20; // 細かい格子（m）
const COARSE = 500;

/** OpenStreetMap の道（tools/gen-metro-osm-roads.mjs の圧縮形）を、道路網の座標（m）で引けるようにする */
export class OsmRoadIndex {
  constructor(osm, origin, { prefOf = null } = {}) {
    const [L0, A0] = osm.meta.base, K = osm.meta.scale;
    const mLon = 111320 * Math.cos((origin[1] * Math.PI) / 180);
    this.prefOf = prefOf; // (lon, lat) => '都' | '県' など。なければ「県道」
    this.ways = [];
    this.coarse = new Map();
    for (const w of osm.ways) {
      const c = w[F.coords], xy = new Float64Array(c.length);
      let x = 0, y = 0, minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
      for (let i = 0; i < c.length; i += 2) {
        x += c[i]; y += c[i + 1];
        const X = (L0 + x / K - origin[0]) * mLon, Y = (A0 + y / K - origin[1]) * 111320;
        xy[i] = X; xy[i + 1] = Y;
        if (X < minx) minx = X; if (X > maxx) maxx = X; if (Y < miny) miny = Y; if (Y > maxy) maxy = Y;
      }
      const idx = this.ways.length;
      this.ways.push({ highway: w[F.highway], ref: w[F.ref], name: w[F.name], lanes: w[F.lanes], maxspeed: w[F.maxspeed], oneway: w[F.oneway],
        structure: w[F.structure], toll: w[F.toll], officialName: w[F.officialName], xy, bbox: [minx, miny, maxx, maxy],
        lonlat0: [L0 + c[0] / K, A0 + c[1] / K] });
      for (let gx = Math.floor(minx / COARSE); gx <= Math.floor(maxx / COARSE); gx++)
        for (let gy = Math.floor(miny / COARSE); gy <= Math.floor(maxy / COARSE); gy++) {
          const k = `${gx},${gy}`;
          if (!this.coarse.has(k)) this.coarse.set(k, []);
          this.coarse.get(k).push(idx);
        }
    }
    this.count = this.ways.length;
  }

  /** 範囲 [西, 南, 東, 北]（m）にかかる道の線分を細かい格子に入れたもの */
  localGrid(b) {
    const grid = new Map(), seen = new Set();
    for (let gx = Math.floor(b[0] / COARSE); gx <= Math.floor(b[2] / COARSE); gx++)
      for (let gy = Math.floor(b[1] / COARSE); gy <= Math.floor(b[3] / COARSE); gy++)
        for (const wi of this.coarse.get(`${gx},${gy}`) || []) {
          if (seen.has(wi)) continue;
          seen.add(wi);
          const w = this.ways[wi], xy = w.xy;
          if (w.bbox[2] < b[0] || w.bbox[0] > b[2] || w.bbox[3] < b[1] || w.bbox[1] > b[3]) continue;
          for (let i = 2; i < xy.length; i += 2) {
            const x0 = Math.min(xy[i - 2], xy[i]), x1 = Math.max(xy[i - 2], xy[i]), y0 = Math.min(xy[i - 1], xy[i + 1]), y1 = Math.max(xy[i - 1], xy[i + 1]);
            for (let cx = Math.floor(x0 / CELL); cx <= Math.floor(x1 / CELL); cx++)
              for (let cy = Math.floor(y0 / CELL); cy <= Math.floor(y1 / CELL); cy++) {
                const k = cx * 1e6 + cy;
                let a = grid.get(k);
                if (!a) grid.set(k, (a = []));
                a.push(wi, i);
              }
          }
        }
    return grid;
  }
}

/** 多角形（[[経度, 緯度]...]）の内側か（偶奇則） */
export function inRing(ring, lon, lat) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
/** 東京都の本土の外周から、都道・県道を呼び分ける関数を作る（首都圏の 3 都県だけを前提にする） */
export const prefOfTokyo = (ring) => (lon, lat) => (inRing(ring, lon, lat) ? '都' : '県');

// ---------------------------------------------------------------- 形の計算

const lenOf = (pts) => { let t = 0; for (let i = 1; i < pts.length; i++) t += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); return t; };

/** 線の上の点と向き（単位ベクトル）を s の位置で */
function pointAt(pts, s) {
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const d = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    if (acc + d >= s || i === pts.length - 1) {
      const t = d ? Math.min(1, Math.max(0, (s - acc) / d)) : 0;
      return { p: [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t], t: d ? [(pts[i][0] - pts[i - 1][0]) / d, (pts[i][1] - pts[i - 1][1]) / d] : [1, 0] };
    }
    acc += d;
  }
  return { p: pts.at(-1), t: [1, 0] };
}

const WIDE = new Set(['expressway', 'motorway', 'national', 'prefectural', 'major_local']);
const COS30 = Math.cos(Math.PI / 6);

/**
 * 区間を OSM の道に当てはめる。
 * @returns {null | {way, share, dir, divided, oppLanes}} dir: OSM の道の向きが区間の始点→終点と同じなら 1、逆なら -1
 */
export function matchLink(pts, link, roads, grid) {
  const total = lenOf(pts);
  const ss = [];
  if (total < 14) ss.push(total / 2);
  else for (let s = 6; s <= total - 6 + 1e-6; s += 10) ss.push(s);
  const R = WIDE.has(link.roadClass) ? 22 : 12;
  const votes = new Map(); // way → { n, dir }
  const near = []; // サンプルごとの近くの道（上下線の確認用）
  for (const s of ss) {
    const { p, t } = pointAt(pts, s);
    let best = -1, bd = R, bdir = 0;
    const cands = new Map();
    for (let cx = Math.floor((p[0] - R) / CELL); cx <= Math.floor((p[0] + R) / CELL); cx++)
      for (let cy = Math.floor((p[1] - R) / CELL); cy <= Math.floor((p[1] + R) / CELL); cy++) {
        const a = grid.get(cx * 1e6 + cy);
        if (!a) continue;
        for (let k = 0; k < a.length; k += 2) {
          const wi = a[k], i = a[k + 1], xy = roads.ways[wi].xy;
          const ax = xy[i - 2], ay = xy[i - 1], dx = xy[i] - ax, dy = xy[i + 1] - ay, L = Math.hypot(dx, dy);
          if (L < 1e-6) continue;
          const cos = (dx * t[0] + dy * t[1]) / L;
          if (Math.abs(cos) < COS30) continue;
          const u = Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - ay) * dy) / (L * L)));
          const d = Math.hypot(ax + dx * u - p[0], ay + dy * u - p[1]);
          if (d >= R) continue;
          const prev = cands.get(wi);
          if (!prev || d < prev.d) cands.set(wi, { d, dir: cos > 0 ? 1 : -1 });
          if (d < bd || (d === bd && wi < best)) { bd = d; best = wi; bdir = cos > 0 ? 1 : -1; }
        }
      }
    near.push(cands);
    if (best < 0) continue;
    const v = votes.get(best) ?? { n: 0, dir: 0 };
    v.n++; v.dir += bdir;
    votes.set(best, v);
  }
  let way = -1, top = null;
  for (const [wi, v] of votes) if (!top || v.n > top.n || (v.n === top.n && wi < way)) { top = v; way = wi; }
  if (way < 0) return null;
  const share = top.n / ss.length, dir = top.dir >= 0 ? 1 : -1;
  const W = roads.ways[way];
  // 上下線が分かれているか: 同じ名前・番号で、向きが逆の一方通行の道が並んでいる
  let opp = 0, oppLanes = null;
  if (W.oneway) {
    const eff = W.oneway * dir;
    for (const cands of near) {
      for (const [wi, c] of cands) {
        if (wi === way) continue;
        const O = roads.ways[wi];
        if (!O.oneway || O.oneway * c.dir !== -eff) continue;
        if ((O.ref ?? O.name ?? O.highway) !== (W.ref ?? W.name ?? W.highway)) continue;
        opp++; oppLanes ??= O.lanes;
        break;
      }
    }
  }
  return { way: W, share, dir, divided: opp >= Math.max(1, Math.ceil(ss.length * 0.3)), oppLanes };
}

const PREF_ROAD = { 都: '都道', 道: '道道', 府: '府道', 県: '県道' };
/** 路線番号の言い方（国道 16 号、県道 40 号、E1 など） */
export function refText(way, link, prefOf = null) {
  const off = way.officialName?.match(/((?:東京|北海|大阪|京都|[^\s]{2,3})?(?:都|道|府|県)道\d+号|国道\d+号)/)?.[0];
  if (off) return off.replace(/^(東京)?都道/, '都道').replace(/^.{2,3}県道/, '県道').replace(/^.{2}府道/, '府道');
  if (!way.ref) return null;
  const nums = String(way.ref).split(/[;,]/).map((s) => s.trim()).filter(Boolean);
  if (!nums.length) return null;
  if (/^motorway/.test(way.highway) || link.roadClass === 'expressway') return nums.join('・');
  if (!nums.every((n) => /^\d+$/.test(n))) return null;
  if (link.roadClass === 'national') return `国道${nums.join('号・')}号`;
  if (link.roadClass === 'prefectural' || link.roadClass === 'major_local') {
    const ll = way.lonlat0;
    const word = PREF_ROAD[prefOf?.(ll[0], ll[1]) ?? '県'] ?? '県道';
    return `${word}${nums.join('号・')}号`;
  }
  return null;
}

const speedOf = (v) => { const m = /^(\d{2,3})(\s*km\/h)?$/.exec(String(v ?? '').trim()); const n = m ? Number(m[1]) : NaN; return n >= 10 && n <= 120 ? n : null; };

function reverseLink(link) {
  [link.from, link.to] = [link.to, link.from];
  if (link.shape) link.shape = [...link.shape].reverse();
}

/**
 * 区画 1 つ分の区間に項目を足す（区画のオブジェクトをその場で書き換える）。
 * @param chunk { nodes, links }
 * @param opts.roads OsmRoadIndex（null なら OSM は使わない）
 * @param opts.elevation (lon, lat) => {h, src} | null（null なら勾配を出さない）
 * @returns 数の集計と、DB に溜める観測（observations: Map<linkId, obs[]>）
 */
export function enrichChunk(chunk, { origin, roads = null, elevation = null, date, osmDate = date, params = PARAMS }) {
  const st = { links: 0, name: 0, ref: 0, lanes: 0, speedOSM: 0, onewayOSM: 0, structure: 0, grade: 0, curve: 0 };
  const observations = new Map();
  const nodes = new Map(chunk.nodes.map((n) => [n.id, n]));
  const mLon = 111320 * Math.cos((origin[1] * Math.PI) / 180);
  const toLL = ([x, y]) => [origin[0] + x / mLon, origin[1] + y / 111320];
  const ptsOf = (l) => { const a = nodes.get(l.from), b = nodes.get(l.to); return a && b ? [[a.x, a.y], ...(l.shape || []), [b.x, b.y]] : null; };
  let grid = null;
  if (roads) {
    let b = [Infinity, Infinity, -Infinity, -Infinity];
    for (const l of chunk.links) for (const [x, y] of ptsOf(l) || []) b = [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)];
    grid = roads.localGrid([b[0] - 40, b[1] - 40, b[2] + 40, b[3] + 40]);
  }
  for (const l of chunk.links) {
    let pts = ptsOf(l);
    if (!pts) continue;
    st.links++;
    const obs = [];
    const src = (l.sources ??= {});
    // 作り直すとき: 前に OSM で付けた一方通行は外してから決め直す（向きをそろえた区間は、そのままでも両方向なので害はない）
    if (src.oneway === 'OSM') {
      delete l.oneway; delete src.oneway;
      if (l.classLevels) for (const id of CLASS_ORDER) l.classLevels[id] = resolveWidthByClass(l, id, params);
    }
    if (Number.isFinite(l.speedLimitKmh) && !src.speedLimit) src.speedLimit = 'JARTIC';
    if (l.oneway && !src.oneway) src.oneway = 'JARTIC';
    // 橋・トンネル（地理院の道路中心線の「状態」）
    if (l.gsi?.state === 1 || l.gsi?.state === 2) { l.structure = l.gsi.state === 1 ? 'bridge' : 'tunnel'; src.structure = 'GSI'; }
    // ---- OpenStreetMap
    const m = grid ? matchLink(pts, l, roads, grid) : null;
    // 幹線（高速・国道級）の道に、生活道路・市道が重なったときは、並行する側道とみて当てはめない
    const mismatch = m && /^(motorway|trunk)/.test(m.way.highway) && (l.roadClass === 'residential' || l.roadClass === 'municipal' || l.roadClass === 'alley');
    if (m && m.share >= 0.6 && !mismatch) {
      const W = m.way;
      const ref = refText(W, l, roads.prefOf);
      if (ref) { l.ref = ref; src.ref = 'OSM'; st.ref++; obs.push({ attr: 'ref', value: ref, source: 'OSM', date: osmDate }); }
      // 名前: 英語の添え書きを外す。橋・トンネルの名前は道路名にせず、構造の名前として持つ
      const raw = W.name ? W.name.replace(/\s*[（(][^）)]*[A-Za-z][^）)]*[）)]\s*$/, '').trim() : null;
      const isStructName = raw && W.structure && /(橋|トンネル|隧道|高架|陸橋|跨線橋)$/.test(raw);
      if (isStructName) { l.structureName = raw; obs.push({ attr: 'structureName', value: raw, source: 'OSM', date: osmDate }); }
      const name = raw && !isStructName && !/^(国道|県道|都道|市道)$/.test(raw) ? raw : ref;
      if (name) { l.name = name; src.name = 'OSM'; st.name++; obs.push({ attr: 'name', value: name, source: 'OSM', date: osmDate }); }
      if (Number.isFinite(W.lanes) && W.lanes >= 1) {
        const divided = m.divided || (l.gsi?.median && W.oneway);
        const lanes = divided ? W.lanes + (m.oppLanes ?? W.lanes) : W.lanes;
        if (lanes <= 12) { l.laneCount = lanes; src.lanes = 'OSM'; st.lanes++; obs.push({ attr: 'laneCount', value: lanes, source: 'OSM', date: osmDate }); }
      }
      const sp = speedOf(W.maxspeed);
      if (sp && !Number.isFinite(l.speedLimitKmh)) {
        l.speedLimitKmh = sp; l.speedKmh = Math.min(l.speedKmh ?? sp, sp); src.speedLimit = 'OSM'; st.speedOSM++;
        obs.push({ attr: 'speedLimitKmh', value: sp, source: 'OSM', date: osmDate });
      }
      if (!l.structure && W.structure) { l.structure = W.structure; src.structure = 'OSM'; obs.push({ attr: 'structure', value: W.structure, source: 'OSM', date: osmDate }); }
      // 一方通行（条件は上の方針）
      const timedOneway = (l.timeRules || []).some((r) => r.kind === 'oneway');
      const rampOk = l.roadClass !== 'expressway' || /_link$/.test(W.highway);
      if (!l.oneway && !timedOneway && W.oneway && m.share >= 0.8 && !m.divided && !l.gsi?.median && rampOk && lenOf(pts) >= 30) {
        if (W.oneway * m.dir < 0) { reverseLink(l); pts = ptsOf(l); }
        l.oneway = true; src.oneway = 'OSM'; st.onewayOSM++;
        obs.push({ attr: 'oneway', value: true, source: 'OSM', date: osmDate });
        // 一方通行かどうかで狭さの判定（すれ違い）が変わるので、区分ごとの値を計算し直す
        if (l.classLevels) for (const id of CLASS_ORDER) l.classLevels[id] = resolveWidthByClass(l, id, params);
      }
    }
    if (l.structure) st.structure++;
    // ---- カーブ（形から）
    const r = curveRadiusOf(pts);
    if (r != null) { l.curveRadiusM = r; src.curve = 'shape'; st.curve++; obs.push({ attr: 'curveRadiusM', value: r, source: 'shape', date }); }
    // ---- 勾配（標高タイルから。橋・トンネルは除く）
    if (src.grade) { delete l.gradePct; delete src.grade; } // 作り直すときは前の値を消してから
    if (elevation && !l.structure) {
      const g = gradeOf(pts.map(toLL), elevation);
      if (g) { l.gradePct = g.pct; src.grade = g.src; st.grade++; obs.push({ attr: 'gradePct', value: g.pct, source: g.src, date }); }
    }
    if (!Object.keys(src).length) delete l.sources;
    if (obs.length) observations.set(l.id, obs);
  }
  st.observations = observations;
  return st;
}
