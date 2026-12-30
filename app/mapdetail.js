// 地図に描き込む独自の情報（DEC-021）。経路を探す前でも、拡大すると見ている範囲の区画を読んで出す。
//  - 信号機（OpenStreetMap で確かめられたもの）と、推定した信号（薄く、「推定」の印）
//  - 一時停止（JARTIC。信号のない交差点だけ）
//  - 交差点名（青い案内標識の形）
//  - 最高速度（JARTIC。区間の中ほどに標識の形で）
import { regionIndex, chunkKeysFor, fetchMapChunk, toLonLat } from './loader.js';
import { regionsAt } from './regions.js';

export const DETAIL_MINZOOM = 14.5;
export const REAL_ROAD_MINZOOM = 16;

export function attachMapDetail(nm, { base }) {
  const map = nm.map;
  let timer = null, paused = false, last = [];
  const seen = new Map(); // 区画 → 地物
  const seenRoads = new Map(); // 区画 → 実際の幅の道路
  async function update() {
    if (paused || map.getZoom() < DETAIL_MINZOOM) return;
    const b = map.getBounds(), c = map.getCenter(), box = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()];
    // 見ている範囲にかかる都市圏（境目では 2 つ）
    const regions = new Set([c, { lng: box[0], lat: box[1] }, { lng: box[2], lat: box[3] }].flatMap((p) => regionsAt({ lon: p.lng, lat: p.lat })));
    let fresh = 0;
    for (const region of regions) {
      const idx = await regionIndex({ base, region }).catch(() => null);
      if (!idx) continue;
      const keys = chunkKeysFor(idx.index, box).slice(0, 12).filter((k) => !seen.has(`${region.id}/${k}`));
      fresh += keys.length;
      await Promise.all(keys.map(async (k) => {
        try { const ch = await fetchMapChunk(base, idx.dir, k, idx.index.z, undefined, region); seen.set(`${region.id}/${k}`, featuresOf(ch, idx.index.origin)); seenRoads.set(`${region.id}/${k}`, roadsOf(ch, idx.index.origin)); } catch { /* 次に動かしたときにまた試す */ }
      }));
    }
    if (!fresh) return;
    const all = new Map();
    for (const fs of seen.values()) for (const f of fs) all.set(f.properties.key, f);
    last = [...all.values()];
    if (!paused) nm.setDetail(last);
    const roads = new Map();
    for (const fs of seenRoads.values()) for (const f of fs) roads.set(f.properties.key, f);
    nm.setRealRoads([...roads.values()]);
  }
  const schedule = () => { clearTimeout(timer); timer = setTimeout(update, 250); };
  map.on('moveend', schedule);
  schedule();
  return {
    /** 走行中は経路の上のものだけを出すため、見ている範囲の読み込みを止める */
    pause(features) { paused = true; nm.setDetail(features); },
    resume() { paused = false; nm.setDetail(last); schedule(); },
  };
}

const pt = (lon, lat, props) => ({ type: 'Feature', properties: props, geometry: { type: 'Point', coordinates: [lon, lat] } });

/** 区画の中身から、地図に出す点を作る */
export function featuresOf(chunk, origin) {
  const out = [];
  const nodes = new Map(chunk.nodes.map((n) => [n.id, n]));
  for (const n of chunk.nodes) {
    if (n.signal) out.push(pt(n.lon, n.lat, { key: `s:${n.id}`, kind: 'signal' }));
    else if ((n.signalEstimate?.p ?? 0) >= 0.6) out.push(pt(n.lon, n.lat, { key: `s:${n.id}`, kind: 'signal-est' }));
    else if ((n.regulationHints?.stop ?? 0) > 0) out.push(pt(n.lon, n.lat, { key: `t:${n.id}`, kind: 'stop' }));
    if (n.name) out.push(pt(n.lon, n.lat, { key: `n:${n.id}`, kind: 'isec', name: n.name }));
  }
  for (const l of chunk.links) {
    for (const [lon, lat] of l.levelCrossings || []) out.push(pt(lon, lat, { key: `x:${lon},${lat}`, kind: 'crossing' }));
    if (!l.speedLimitKmh || l.lengthM < 120) continue;
    const a = nodes.get(l.from), b = nodes.get(l.to);
    if (!a || !b) continue;
    const pts = [[a.lon, a.lat], ...(l.shape || []).map((xy) => toLonLat(origin, xy)), [b.lon, b.lat]];
    const [lon, lat] = pts[Math.floor(pts.length / 2)];
    out.push(pt(lon, lat, { key: `v:${l.id}`, kind: 'speed', speed: l.speedLimitKmh }));
  }
  return out;
}

/**
 * 拡大したときに、道路を実際の幅で描くための線（DEC-025）。
 * 幅は観測（地理院の道路縁から）を幅員区分の範囲に収めた値。観測がなければ区分の中ほど。国道・高速は区分がないことが多いので 10 m とする
 */
export function displayWidthM(l) {
  const r = l.widthRange, obs = l.widths?.[0]?.valueM;
  const lo = r?.minM ?? 2, hi = Number.isFinite(r?.maxM) ? r.maxM : lo + 6;
  if (Number.isFinite(obs)) return Math.round(Math.min(hi + 1, Math.max(lo, obs)) * 10) / 10;
  if (l.roadClass === 'expressway' || l.roadClass === 'national') return 10;
  return Math.round(((lo + hi) / 2) * 10) / 10;
}
export function roadsOf(chunk, origin) {
  const nodes = new Map(chunk.nodes.map((n) => [n.id, n]));
  const out = [];
  for (const l of chunk.links) {
    const a = nodes.get(l.from), b = nodes.get(l.to);
    if (!a || !b) continue;
    const w = displayWidthM(l);
    const cls = l.roadClass === 'expressway' || l.roadClass === 'motorway' ? 'highway' : l.roadClass === 'national' ? 'national' : l.roadClass === 'prefectural' ? 'pref' : w >= 5.5 ? 'wide' : w >= 3 ? 'normal' : 'narrow';
    out.push({ type: 'Feature', properties: { key: l.id, w, cls }, geometry: { type: 'LineString', coordinates: [[a.lon, a.lat], ...(l.shape || []).map((xy) => toLonLat(origin, xy)), [b.lon, b.lat]] } });
  }
  return out;
}
