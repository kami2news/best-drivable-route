// 使える都市圏の一覧（DEC-039）。道路網は data/regions/<id>/ の区画、ほかのデータは data/regions/<id>-*.json.gz。
// 都市圏ごとに原点（origin）を分ける: 1 つの原点で全国を平面にすると、札幌では東西が約 1 割ずれるため。
// 範囲（bbox と区画 z12 の一覧）は tools/region-area.mjs が data/regions/coverage.js に書く。
import { COVERAGE } from '../data/regions/coverage.js';

const LIST = [
  { id: 'sapporo', name: '札幌圏', area: '札幌・小樽・千歳・苫小牧・岩見沢', origin: [141.35, 43.06], center: [141.3545, 43.0621], pref: '道', tag: 'S' },
  { id: 'sendai', name: '仙台圏', area: '仙台・石巻・大崎・白石', origin: [140.9, 38.27], center: [140.8824, 38.2602], pref: '県', tag: 'D' },
  { id: 'shutoken', name: '関東', area: '1 都 6 県', origin: [139.9, 35.55], center: [139.535, 35.475], bbox: [138.39702, 34.61682, 141.12493, 37.15506], tag: '' },
  { id: 'nagoya', name: '名古屋圏', area: '愛知・岐阜南部・三重北中部', origin: [136.95, 35.15], center: [136.8816, 35.1709], pref: '県', tag: 'N' },
  { id: 'kansai', name: '関西圏', area: '大阪・京都・神戸・奈良・滋賀・和歌山', origin: [135.5, 34.75], center: [135.4959, 34.7025], tag: 'K' },
  { id: 'fukuoka', name: '福岡圏', area: '福岡県・佐賀・鳥栖', origin: [130.6, 33.6], center: [130.4207, 33.5902], pref: '県', tag: 'F' },
];
const Z = 12;
const tx = (lon) => Math.floor(((lon + 180) / 360) * 2 ** Z);
const ty = (lat) => { const r = (lat * Math.PI) / 180; return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** Z); };

/** 'x:y0-y1,y2;…' を区画の集まりに */
const readBlocks = (s) => new Set(s.split(';').flatMap((row) => { const [x, ys] = row.split(':'); return ys.split(',').flatMap((r) => { const [a, b = a] = r.split('-').map(Number); return Array.from({ length: b - a + 1 }, (_, i) => `${x}-${a + i}`); }); }));

export const REGIONS = LIST.map((r) => {
  const c = COVERAGE[r.id];
  let blocks = null;
  return Object.freeze({ ...r, ...(c ? { bbox: c.bbox } : {}), ready: !!c?.ready, get blocks() { return (blocks ??= c ? readBlocks(c.blocks) : new Set()); } });
});
export const regionById = (id) => REGIONS.find((r) => r.id === id) ?? null;

/** 地点が入っている都市圏（境目では 2 つになることがある）。公開しているものだけ */
export const regionsAt = ({ lon, lat }) => { const k = `${tx(lon)}-${ty(lat)}`; const out = ({ bbox: [w, s, e, n] }) => lon < w || lon > e || lat < s || lat > n; return REGIONS.filter((r) => r.ready && r.blocks.has(k)).sort((a, b) => out(a) - out(b)); }; // 範囲の端で 2 つに入るときは、道路データのある側を先に（DEC-090）

/**
 * 地点の並びに要る都市圏。1 つで足りればそれだけ、足りなければ地点ごとに選ぶ（同じ都市圏をなるべく使い回す）。
 * どの都市圏にも入らない地点（高速道路を走っている途中の現在地など）は outside に入れる
 * @returns {{regions: object[], outside: object[]}}
 */
export function regionsFor(points, other = false) {
  const at = points.map(regionsAt), inside = at.filter((a) => a.length), outside = points.filter((_, i) => !at[i].length);
  const all = inside[0]?.filter((r) => inside.every((a) => a.includes(r))).map((r) => [inside.reduce((n, a) => n + a.indexOf(r), 0), r]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
  if (all?.length) return { regions: [(other && all[1]) || all[0]], outside }; // other: 2 つの都市圏に入るときの、もう片方（DEC-091）
  const regions = [];
  for (const a of inside) if (!a.some((r) => regions.includes(r))) regions.push(a[0]);
  return { regions, outside };
}

/** いちばん近い都市圏（地図の中心がどこにあっても 1 つ選ぶ） */
export const nearestRegion = (p) => regionsAt(p)[0] ?? REGIONS.filter((r) => r.ready).map((r) => [Math.hypot((r.center[0] - p.lon) * 0.82, r.center[1] - p.lat), r]).sort((a, b) => a[0] - b[0])[0][1];

/** 使える都市圏の名前を並べた文 */
export const regionNames = () => REGIONS.filter((r) => r.ready).map((r) => r.name).join('・');

/** 都市圏の範囲の輪郭（区画の外側の辺をつないだ線） */
export function outlineOf(region) {
  const lonOf = (x) => (x / 2 ** Z) * 360 - 180, latOf = (y) => (180 / Math.PI) * Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** Z)));
  const next = new Map(); // 時計回りの辺: 始点 → 終点
  const edge = (a, b) => (next.get(`${a}`) ?? next.set(`${a}`, []).get(`${a}`)).push(b);
  for (const k of region.blocks) {
    const [x, y] = k.split('-').map(Number), has = (dx, dy) => region.blocks.has(`${x + dx}-${y + dy}`);
    if (!has(0, -1)) edge([x, y], [x + 1, y]);
    if (!has(1, 0)) edge([x + 1, y], [x + 1, y + 1]);
    if (!has(0, 1)) edge([x + 1, y + 1], [x, y + 1]);
    if (!has(-1, 0)) edge([x, y + 1], [x, y]);
  }
  const lines = [];
  for (const start of next.keys()) while (next.get(start)?.length) {
    const line = [start.split(',').map(Number)];
    for (let p = next.get(start).pop(); p; p = next.get(`${p}`)?.pop()) line.push(p);
    lines.push(line.map(([x, y]) => [lonOf(x), latOf(y)]));
  }
  return lines;
}
