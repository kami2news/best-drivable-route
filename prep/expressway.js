// 高速道路の差し替え（DEC-032）。国土地理院の道路中心線（2015 年版）の高速道路は、
//   - 2015 年 11 月より後の路線（横浜北線・北西線、外環の千葉県区間など）がない
//   - 上下線が 1 本の線で、出入口の向きが分からない。高架の下の一般道の一方通行・名前を拾って、途中で通れなくなる
// ため、OpenStreetMap の高速道路（上下線が別の線で、向き・最高速度・有料の別がある）に置き換える。
// 差し替えのデータは tools/gen-expressway.mjs が data/regions/shutoken-expressway.json.gz に作り、
// 道路網を読むとき（app/loader.js の loadRegionChunks）に applyExpressway で重ねる。区画ファイルは書き換えない。
import { curveRadiusOf } from './curve.js';

const M_LAT = 111320;
const mLonOf = (origin) => M_LAT * Math.cos((origin[1] * Math.PI) / 180);
const r1 = (v) => Math.round(v * 10) / 10;

/** 路線ごとに額が決まっている地方の有料道路（DEC-034）。額は engine/params.js の tollSystems */
const TOLL_ROADS = [[/関越トンネル/, 'kanetsuTunnel'], [/日光宇都宮/, 'nikko'], [/皆野寄居/, 'minanoYorii'], [/新見沼大橋/, 'shinMinuma'], [/三郷流山橋/, 'misatoNagareyama'], [/若草大橋/, 'wakakusa'], [/水海道有料/, 'mitsukaido'], [/雁坂トンネル/, 'karisaka'], [/常陸那珂有料/, 'hitachinaka'], [/日立有料/, 'hitachi']];
export const tollSysByName = (name) => TOLL_ROADS.find(([re]) => re.test(name ?? ''))?.[1] ?? null;

/** 車線数から高速道路の幅の範囲を推定する（車線 3.25〜3.5 m ＋ 路肩）。実測ではないので「区分」として持つ */
export function laneWidthRange(lanes, ramp) {
  const n = Number.isFinite(lanes) && lanes > 0 ? lanes : ramp ? 1 : 2;
  return { minM: r1(n * 3.25 + 1.25), maxM: r1(n * 3.5 + 3), label: `車線数（${n} 車線）からの推定`, source: 'OpenStreetMap の車線数から推定' };
}

/**
 * 圧縮形を区間の形に戻す。bbox（[西, 南, 東, 北]）にかかる区間だけを返す。tag は区間の ID に入れる都市圏の印、use は使う区間を番号で選ぶ関数（DEC-039）。
 * 高速道路の節の ID は、都市圏が違っても同じ場所なら同じになるよう、経緯度（1e-5 度）から付け直す
 * 形式: { meta:{base,scale,origin}, strings:[], nodes:[[id, x, y, 1（国土地理院の道路網の交差点のとき）]], links:[[from, to, kind, name, ref, speed, speedGiven, lanes, tollSys, structure, [dx,dy…]]],
 *         limits:{区間の ID: [車幅 m, 高さ m, 長さ m]（ない所は null）},
 *         jogs:[同じ番号のまっすぐな道のあいだの、短い横道の ID],
 *         drop:[差し替えで消す区間の ID], free:[無料になった区間の ID], keep:[高速の分類だが一般道として残す区間の ID], fix:{高架の下の一般道の ID: [名前, 路線番号, 両方向に戻すとき 1]}, splits:{区間の ID: [[位置（0〜1）, 節の番号]]} }
 */
export function decodeExpressway(json, bbox = null, tag = '', use = null) {
  const { base: [L0, A0], scale: K, origin, date } = json.meta;
  const mLon = mLonOf(origin), S = (i) => (i < 0 ? null : json.strings[i]);
  const X0 = Math.round(L0 * K), Y0 = Math.round(A0 * K);
  const idAt = ([id, x, y, gsi]) => (gsi !== 1 && /^[hs]/.test(id) ? `${id[0]}${(x + X0).toString(36)}.${(y + Y0).toString(36)}` : id);
  const nodeAt = (i) => {
    const [, x, y, gsi] = json.nodes[i], id = idAt(json.nodes[i]), lon = L0 + x / K, lat = A0 + y / K;
    return { id, name: null, x: r1((lon - origin[0]) * mLon), y: r1((lat - origin[1]) * M_LAT), signal: null, visibility: null, lon, lat, ...(id.startsWith('h') && gsi !== 1 ? { hw: true } : {}) };
  };
  const nodes = new Map(), links = [];
  json.links.forEach(([a, b, kind, name, ref, speed, given, lanes, sys, structure, d], i) => {
    if (use && !use(i)) return;
    const A = json.nodes[a], B = json.nodes[b];
    if (bbox) {
      const w = L0 + Math.min(A[1], B[1]) / K, e = L0 + Math.max(A[1], B[1]) / K, s = A0 + Math.min(A[2], B[2]) / K, n = A0 + Math.max(A[2], B[2]) / K;
      if (e < bbox[0] || w > bbox[2] || n < bbox[1] || s > bbox[3]) return;
    }
    const ia = idAt(A), ib = idAt(B);
    if (!nodes.has(ia)) nodes.set(ia, nodeAt(a));
    if (!nodes.has(ib)) nodes.set(ib, nodeAt(b));
    const na = nodes.get(ia), nb = nodes.get(ib);
    let x = A[1], y = A[2];
    const shape = [];
    for (let k = 0; k < d.length; k += 2) { x += d[k]; y += d[k + 1]; shape.push([r1((L0 + x / K - origin[0]) * mLon), r1((A0 + y / K - origin[1]) * M_LAT)]); }
    const pts = [[na.x, na.y], ...shape, [nb.x, nb.y]];
    let lengthM = 0;
    for (let k = 1; k < pts.length; k++) lengthM += Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]);
    const ramp = kind === 1, tollSys = S(sys), refT = S(ref);
    // 2015 年より後にできた一般道（DEC-034）。2〜4 は一方通行、5〜7 は両方向の国道・県道・市道
    const surface = kind >= 2 ? [['national', '国道'], ['prefectural', '県道'], ['municipal', '市道']][(kind - 2) % 3] : null;
    links.push({
      id: `hw${tag}${i}`, from: ia, to: ib, name: S(name) ?? (surface ? refT ?? surface[1] : ramp ? '高速道路の連絡路' : '高速道路'), ...(refT ? { ref: refT } : {}),
      // 無料の自動車専用道路（保土ヶ谷バイパスなど）は「高速道路」とは分ける（「高速道路を使わない」設定でも通れる）
      ...(surface ? { roadClass: surface[0], newRoad: true } : tollSys ? { roadClass: 'expressway', expressway: true } : { roadClass: 'motorway' }), residential: false, ramp, oneway: kind < 5, lengthM: Math.max(1, r1(lengthM)), speedKmh: speed,
      ...(given ? { speedLimitKmh: speed } : {}), ...(lanes ? { laneCount: lanes } : {}),
      widths: [], widthRange: { ...laneWidthRange(lanes, ramp), date }, confidence: 'medium',
      curveRadiusM: curveRadiusOf(pts), gradePct: null, visibility: null,
      tollRoad: !!tollSys, ...(tollSys ? { tollSys } : {}), ...(structure ? { structure: structure === 1 ? 'bridge' : 'tunnel' } : {}),
      shape, sources: { name: 'OSM', oneway: 'OSM', ...(given ? { speedLimit: 'OSM' } : {}), ...(lanes ? { lanes: 'OSM' } : {}), curve: 'shape' },
    });
  });
  return { nodes, links, idAt };
}

/** 区間を、始点からの割合 t の位置（小さい順）で分ける。新しい節は at に渡したものを使う */
export function splitLink(link, a, b, cuts) {
  const pts = [[a.x, a.y], ...(link.shape || []), [b.x, b.y]];
  const seg = [];
  let total = 0;
  for (let i = 1; i < pts.length; i++) { const d = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); seg.push(d); total += d; }
  const out = [];
  let from = link.from, cur = [], acc = 0, i = 0, prevT = 0;
  const push = (to, t) => { out.push({ ...link, id: `${link.id}~${out.length + 1}`, from, to, shape: cur, lengthM: Math.max(1, r1(link.lengthM * (t - prevT))) }); from = to; cur = []; prevT = t; };
  for (const { t, node } of cuts) {
    const s = t * total;
    while (i < seg.length && acc + seg[i] < s) { acc += seg[i]; i++; cur.push(pts[i]); }
    push(node.id, t);
  }
  while (i < seg.length - 1) { i++; cur.push(pts[i]); }
  push(link.to, 1);
  return out;
}

const limitsOf = ([w, h, l]) => ({ ...(w ? { maxWidthM: w } : {}), ...(h ? { maxHeightM: h } : {}), ...(l ? { maxLengthM: l } : {}) });

/**
 * 読み込んだ道路網（区画の寄せ集め）の高速道路を差し替える。nodes・links は Map<ID, 値>（その場で書き換える）。
 * @returns {{dropped:number, added:number, split:number}}
 */
export function applyExpressway(nodes, links, json, bbox = null, tag = '') {
  const drop = (json._drop ??= new Set(json.drop));
  let dropped = 0, split = 0;
  const keep = (json._keep ??= new Set(json.keep));
  for (const [id, l] of links) {
    if (keep.has(id)) links.set(id, { ...l, roadClass: 'national', tollRoad: false, speedKmh: Math.min(l.speedKmh, 60) });
    else if ((l.roadClass === 'expressway' && !l.expressway) || drop.has(id)) { links.delete(id); dropped++; }
  }
  for (const id of json.free || []) { const l = links.get(id); if (l?.tollRoad) links.set(id, { ...l, tollRoad: false }); }
  for (const [id, [name, ref, twoWay]] of Object.entries(json.fix || {})) {
    const l = links.get(id);
    if (!l) continue;
    const { ref: _r, ...rest } = l;
    links.set(id, { ...rest, name, ...(ref ? { ref } : {}), ...(twoWay ? { oneway: false } : {}) });
  }
  // 残った有料の道（九十九里有料道路など）は料金の体系がないので「地方の有料道路」とみなす
  for (const l of links.values()) if (l.tollRoad && !l.tollSys && !l.toll) l.tollSys = tollSysByName(l.name) ?? 'local';
  const dec = decodeExpressway(json, bbox, tag);
  for (const [id, n] of dec.nodes) if (!nodes.has(id)) nodes.set(id, n);
  for (const l of dec.links) links.set(l.id, l);
  // 出入口が一般道の区間の途中につながるところ: その区間を分ける
  for (const [id, cuts] of Object.entries(json.splits)) {
    const l = links.get(id);
    if (!l) continue;
    const at = cuts.map(([t, k]) => ({ t, node: nodes.get(dec.idAt(json.nodes[k])) })).filter((c) => c.node);
    if (!at.length) continue;
    links.delete(id);
    for (const p of splitLink(l, nodes.get(l.from), nodes.get(l.to), at)) links.set(p.id, p);
    split++;
  }
  // 道路中心線のずれでできた短い横道（DEC-059）。同じ番号の道で通り抜けるとき、案内で曲がると言わない
  for (const id of json.jogs || []) { const l = links.get(id); if (l) links.set(id, { ...l, jog: true }); }
  // 車幅・高さ・長さの制限（DEC-086、tools/fix-limits.mjs）。[車幅 m, 高さ m, 長さ m]
  for (const [id, lim] of Object.entries(json.limits || {})) { const l = links.get(id); if (l) links.set(id, { ...l, restrictions: { ...l.restrictions, ...limitsOf(lim) } }); }
  return { dropped, added: dec.links.length, split };
}
