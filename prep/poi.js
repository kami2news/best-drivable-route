import { nodesNear } from './fusion.js';
// 地物（コンビニ・駅・役所など）を読み、案内の目印と施設検索に使う形にする
// 入力は data/real/*-poi.txt（種類|名前|経度×1e5|緯度×1e5）。出典は OpenStreetMap（ODbL）。

/** タイルの境目に寄せられた点（経度か緯度がタイルの端と同じ）は位置が不正確なので落とす */
const TILE_EDGE = { lon: new Set([13954834]), lat: new Set([3547856]) };

/** 目印としての優先度（小さいほど優先）。運転中に見つけやすいものを先にする */
export const LANDMARK_PRIORITY = {
  駅: 1, 役所: 2, コンビニ: 3, ガソリンスタンド: 3, 警察: 4, 消防署: 4, 郵便局: 4, 銀行: 5, スーパー: 5, 商業施設: 5,
  ファストフード: 6, ホームセンター: 6, 病院: 6, ドラッグストア: 7, 車の販売店: 7, 薬局: 8, 飲食店: 9,
};

export function parsePoi(text) {
  const out = [];
  for (const line of text.split('\n')) {
    if (!line || line.startsWith('#')) continue;
    const [kind, name, lon, lat] = line.split('|');
    if (TILE_EDGE.lon.has(+lon) || TILE_EDGE.lat.has(+lat)) continue;
    out.push({ kind, name, lon: +lon / 1e5, lat: +lat / 1e5 });
  }
  return out;
}

/**
 * 道路網に地物を付ける。座標は道路網と同じ原点のメートルに直し、いちばん近いノード（maxM 以内）を nodeId にする。
 * 同じ名前で maxDupM 以内のものは 1 つにまとめる（建物の形から複数の点になったもの）。
 */
export function attachPois(area, pois, { origin, maxM = 60, maxDupM = 80 } = {}) {
  const [lon0, lat0] = origin;
  const mLat = 111320, mLon = 111320 * Math.cos((lat0 * Math.PI) / 180);
  const kept = [];
  for (const p of pois) {
    const x = Math.round((p.lon - lon0) * mLon * 10) / 10, y = Math.round((p.lat - lat0) * mLat * 10) / 10;
    if (kept.some((k) => k.name === p.name && Math.hypot(k.x - x, k.y - y) < maxDupM)) continue;
    let best = null, bd = Infinity;
    for (const n of nodesNear(area, x, y, maxM)) { const d = Math.hypot(n.x - x, n.y - y); if (d < bd) { bd = d; best = n; } }
    kept.push({ id: `p${kept.length}`, kind: p.kind, name: p.name, x, y, nodeId: bd <= maxM ? best.id : null, distM: Math.round(bd) });
  }
  return { ...area, pois: kept };
}

/**
 * 信号と交差点名（OpenStreetMap の highway=traffic_signals）を道路網のノードに付ける。
 * maxM 以内のいちばん近いノードに signal: true と交差点名（ノードに名前がなければ）を入れる。
 * 横断歩道の信号は、交差点のノードの近く（crossingMaxM 以内）にあるときだけ信号として数える（区間の途中のものは今は使わない）。
 * 信号がないノードは null のまま（データにないことは「信号がない」ことを意味しない）。
 */
export function attachSignals(area, text, { origin, maxM = 25, crossingMaxM = 15 } = {}) {
  const [lon0, lat0] = origin;
  const mLat = 111320, mLon = 111320 * Math.cos((lat0 * Math.PI) / 180);
  const nodes = area.nodes.map((n) => ({ ...n }));
  let matched = 0, named = 0, skipped = 0;
  for (const line of text.split('\n')) {
    if (!line || line.startsWith('#')) continue;
    const [kind, name, lon, lat] = line.split('|');
    if (kind !== '信号' && kind !== '横断歩道の信号') continue;
    const x = (+lon / 1e5 - lon0) * mLon, y = (+lat / 1e5 - lat0) * mLat;
    let best = null, bd = Infinity;
    for (const n of nodes) { const d = Math.hypot(n.x - x, n.y - y); if (d < bd) { bd = d; best = n; } }
    if (!best || bd > (kind === '信号' ? maxM : crossingMaxM)) { skipped++; continue; }
    if (!best.signal) matched++;
    best.signal = true;
    if (name && !best.name) { best.name = name; named++; }
  }
  return { area: { ...area, nodes }, matched, named, skipped };
}
