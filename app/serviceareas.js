// サービスエリア・パーキングエリア（DEC-042）。名前と位置は国土地理院の注記、入口・出口は高速道路の線の行き止まりから作った表（tools/gen-service-areas.mjs）
import { fetchData } from './net.js';
import { norm } from './search.js';

let cache = null;
/** 表を読む: [[経度, 緯度, 名前, 路線名, [[入口の経度, 緯度, 出口の経度, 緯度], …]], …] */
export function loadServiceAreas(base, fetchFn = fetchData) {
  cache ??= fetchFn(new URL('data/regions/japan-sapa.json', base).href).then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.json(); }).catch((e) => { cache = null; throw e; });
  return cache;
}
/** 地点の名前が SA・PA のものか（「海老名SA」「海老名サービスエリア」） */
export const isAreaLabel = (label) => /(SA|PA)$/.test(String(label ?? ''));

/** 検索の索引（search.js の searchIndex）に混ぜる形 */
export const areaItems = (areas) => areas.map(([lon, lat, name, road]) => {
  const kind = /SA$/.test(name) ? 'サービスエリア' : 'パーキングエリア';
  return { name, kind, place: road, lon, lat, key: norm(name), all: norm(`${name}${name.replace(/(SA|PA)$/, '')}${kind}${road}`) };
});

/** 地点が表のどの SA・PA か（名前が同じで 300 m 以内）。違えば null */
export function areaOf(areas, p) {
  if (!areas || !isAreaLabel(p?.label)) return null;
  return areas.find(([lon, lat, name]) => name === p.label && Math.hypot((lon - p.lon) * 90000, (lat - p.lat) * 111000) < 300) ?? null;
}

/** 入口と出口の節の組（上り・下りごと）。道路網にないものは除く */
export function areaSides(net, area) {
  if (!area) return [];
  // スマート IC で一般道とつながる側（足柄SA など）は、高速道路の節ではなく一般道の交差点になっているので、連絡路の端から探す
  net.graph._hwEnds ??= [...new Set([...net.graph.links.values()].filter((l) => l.ramp).flatMap((l) => [l.from, l.to]))].map((id) => net.graph.node(id));
  const at = (lon, lat) => { let best = null, bd = 30; for (const n of net.graph._hwEnds) { const d = Math.hypot((n.lon - lon) * 90000, (n.lat - lat) * 111000); if (d < bd) { bd = d; best = n; } } return best; };
  return area[4].map(([a, b, c, d]) => ({ in: at(a, b), out: at(c, d) })).filter((s) => s.in && s.out);
}
