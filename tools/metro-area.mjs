// 関東（1 都 6 県、島しょ部を除く）の範囲と、作る区画（z12 タイル）の一覧を作る（DEC-029。茨城・栃木・群馬・埼玉は DEC-034）
// 使い方: node tools/metro-area.mjs <Overpass の都県境界 JSON> → data/regions/shutoken-blocks.json
// 境界は OpenStreetMap の都県の関係（ISO3166-2: JP-08〜JP-14）。島しょ部（北緯 34.88 度より南の島）は除く。
import fs from 'node:fs';

export const BLOCK_Z = 12;
const raw = JSON.parse(fs.readFileSync(process.argv[2]));

function rings(ways) {
  const segs = ways.map((w) => w.map((p) => [p.lon, p.lat])).filter((w) => w.length > 1);
  const out = [];
  const k = (p) => `${p[0].toFixed(7)},${p[1].toFixed(7)}`;
  while (segs.length) {
    let ring = segs.shift();
    let grew = true;
    while (k(ring[0]) !== k(ring.at(-1)) && grew) {
      grew = false;
      for (let i = 0; i < segs.length; i++) {
        const s = segs[i], end = k(ring.at(-1));
        if (k(s[0]) === end) ring = ring.concat(s.slice(1));
        else if (k(s.at(-1)) === end) ring = ring.concat(s.slice(0, -1).reverse());
        else continue;
        segs.splice(i, 1); grew = true; break;
      }
    }
    if (ring.length >= 4 && k(ring[0]) === k(ring.at(-1))) out.push(ring);
  }
  return out;
}
const inRing = (r, [x, y]) => {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i], [xj, yj] = r[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
};

const polys = [];
for (const rel of raw.elements.filter((e) => e.type === 'relation')) {
  const outer = rings(rel.members.filter((m) => m.type === 'way' && m.role === 'outer' && m.geometry).map((m) => m.geometry));
  for (const r of outer) {
    const lat = r.reduce((s, p) => s + p[1], 0) / r.length;
    if (lat < 34.88) continue; // 伊豆諸島・小笠原
    polys.push({ pref: rel.tags['ISO3166-2'], ring: r });
  }
}
const tx = (lon) => Math.floor(((lon + 180) / 360) * 2 ** BLOCK_Z);
const ty = (lat) => { const r = (lat * Math.PI) / 180; return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** BLOCK_Z); };
const lonOf = (x) => (x / 2 ** BLOCK_Z) * 360 - 180;
const latOf = (y) => { const n = Math.PI - (2 * Math.PI * y) / 2 ** BLOCK_Z; return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n))); };
let bb = [180, 90, -180, -90];
for (const { ring } of polys) for (const [x, y] of ring) bb = [Math.min(bb[0], x), Math.min(bb[1], y), Math.max(bb[2], x), Math.max(bb[3], y)];
const blocks = [], added = [], redo = [];
const NEW = new Set(['JP-08', 'JP-09', 'JP-10', 'JP-11']);
const PREV = 'data/regions/shutoken-blocks.json', old = new Set(fs.existsSync(PREV) ? JSON.parse(fs.readFileSync(PREV)).blocks.map((b) => b.join('-')) : []);
for (let x = tx(bb[0]); x <= tx(bb[2]); x++) for (let y = ty(bb[3]); y <= ty(bb[1]); y++) {
  // 区画の中の 9×9 点のどれかが都県の中にあれば作る（境界線の頂点が中にある場合も）
  const w = lonOf(x), e = lonOf(x + 1), n = latOf(y), s = latOf(y + 1);
  let hit = false;
  for (let i = 0; i <= 8 && !hit; i++) for (let j = 0; j <= 8 && !hit; j++) {
    const p = [w + ((e - w) * i) / 8, s + ((n - s) * j) / 8];
    hit = polys.some((q) => inRing(q.ring, p));
  }
  if (!hit) hit = polys.some((q) => q.ring.some(([px, py]) => px >= w && px <= e && py >= s && py <= n));
  if (hit) blocks.push([x, y]);
  if (hit && !old.has(`${x}-${y}`)) added.push([x, y]);
  // すでにある区画のうち、足した県にかかるもの（規制などが県境までしか入っていないので作り直す）
  else if (hit && polys.some((q) => NEW.has(q.pref) && (q.ring.some(([px, py]) => px >= w && px <= e && py >= s && py <= n) || inRing(q.ring, [(w + e) / 2, (s + n) / 2])))) redo.push([x, y]);
}
const out = { z: BLOCK_Z, bbox: bb.map((v) => Math.round(v * 1e5) / 1e5), blocks, source: 'OpenStreetMap contributors (ODbL)', date: raw.osm3s.timestamp_osm_base.slice(0, 10) };
fs.writeFileSync('data/regions/shutoken-blocks.json', JSON.stringify(out));
fs.mkdirSync('/tmp/metro', { recursive: true });
fs.writeFileSync('/tmp/metro/kanto-new.json', JSON.stringify({ added, redo }));
console.log(`足す区画 ${added.length}・作り直す区画 ${redo.length}`);
console.log(`区画 ${blocks.length} 個、範囲 ${out.bbox.join(', ')}、境界の輪 ${polys.length} 個`);
