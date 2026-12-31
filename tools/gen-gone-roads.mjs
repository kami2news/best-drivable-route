// 今はない道の表（続き、DEC-047）: OpenStreetMap にない所を、国土地理院の今の地図（最適化ベクトルタイル）でも確かめて data/regions/<id>-gone.json に書く
// 使い方: node tools/gen-gone-roads.mjs shutoken（先に tools/gen-gone-roads.py）。要 npm i --no-save @mapbox/vector-tile pbf
import fs from 'node:fs';
import { createRequire } from 'node:module';
const req = createRequire(process.env.MODULES ? `${process.env.MODULES}/x.js` : import.meta.url), { VectorTile } = await import(req.resolve('@mapbox/vector-tile')), P = await import(req.resolve('pbf')), Pbf = P.PbfReader ?? P.default;
const id = process.argv[2], L = JSON.parse(fs.readFileSync('/tmp/gone-osm.json')), n = 2 ** 16, KX = 90500, KY = 110950;
const T = (lon, lat) => { const r = lat * Math.PI / 180; return [Math.floor((lon + 180) / 360 * n), Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n)]; };
const cache = new Map(), get = (k) => cache.get(k) ?? cache.set(k, (async () => { for (let i = 0; i < 3; i++) { try { const r = await fetch(`https://cyberjapandata.gsi.go.jp/xyz/optimal_bvmap-v1/16/${k}.pbf`); if (r.status === 404) return null; if (r.ok) return new VectorTile(new Pbf(new Uint8Array(await r.arrayBuffer()))); } catch { /* もう一度 */ } await new Promise((s) => setTimeout(s, 1000)); } return null; })()).get(k);
const ids = [], c = {}, q = [...L];
await Promise.all([0, 1, 2, 3].map(async () => { while (q.length) {
  const v = q.shift(), [link, cls, x, y, , ang] = v, [tx, ty] = T(x, y); let cross = 0, any = 0;
  // 端に近い点は隣のタイルにもかかるので、まわりも見る
  const f = ([lon, lat]) => T(lon, lat).join('/'), keys = new Set([`${tx}/${ty}`, ...[[-1, -1], [1, 1], [-1, 1], [1, -1]].map(([a, b]) => f([x + a * 2e-4, y + b * 2e-4]))]);
  for (const k of keys) { const R = (await get(k))?.layers.RdCL, t = k.split('/').map(Number); for (let j = 0; R && j < R.length; j++) { const F = R.feature(j), g = F.toGeoJSON(t[0], t[1], 16).geometry; for (const l of g.type === 'LineString' ? [g.coordinates] : g.coordinates) for (let i = 1; i < l.length; i++) {
    const ax = (l[i - 1][0] - x) * KX, ay = (l[i - 1][1] - y) * KY, dx = (l[i][0] - l[i - 1][0]) * KX, dy = (l[i][1] - l[i - 1][1]) * KY, s = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
    if (Math.hypot(ax + s * dx, ay + s * dy) > 20) continue;
    any++; const e = Math.abs(Math.atan2(dy, dx) * 180 / Math.PI - ang) % 180; if (Math.min(e, 180 - e) > 30) cross++;
  } } }
  const k = cross ? '今もある' : any ? '今はない' : '確かめられない'; c[k] = (c[k] ?? 0) + 1; if (k === '今はない') ids.push([link, +x.toFixed(5), +y.toFixed(5)]);
} }));
ids.sort((a, b) => (a[0] < b[0] ? -1 : 1));
fs.writeFileSync(`data/regions/${id}-gone.json`, JSON.stringify({ checkedOn: new Date().toISOString().slice(0, 10), note: '高速道路ができて途切れた古い道（OpenStreetMap と国土地理院の今の地図の両方で確かめた）', ids }));
console.log(c, 'タイル', cache.size);
