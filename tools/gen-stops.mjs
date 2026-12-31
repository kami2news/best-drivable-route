// 一時停止の標識がある向きのデータ（DEC-041）。道路網には「交差点に一時停止がある」ことしか入っておらず、横道の一時停止まで読み上げていたため、
// JARTIC の記録にある点（流入の点 c35。なければ標識の点 c24）を、案内のときに読める形で 0.1 度ごとに分けて置く。
// 使い方: node tools/gen-stops.mjs → data/stops/<経度×10>_<緯度×10>.json.gz（中身は [dx, dy, dx, dy, …]、1e-5 度の差分）
import fs from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';
import { decodeCompactJartic } from '../prep/fusion.js';

const dir = new URL('../data/regions/', import.meta.url), out = new URL('../data/stops/', import.meta.url), K = 1e5;
const cells = new Map();
let n = 0, withApproach = 0;
for (const f of fs.readdirSync(dir).filter((x) => /-jartic-.+\.json\.gz$/.test(x)).sort()) {
  for (const r of decodeCompactJartic(JSON.parse(gunzipSync(fs.readFileSync(new URL(f, dir)))))) {
    if (r.code !== 63) continue;
    const p = r.approach[0] ?? r.segments.flat()[0];
    if (!p) continue;
    const x = Math.round(p[0] * K), y = Math.round(p[1] * K), key = `${Math.floor(x / 1e4)}_${Math.floor(y / 1e4)}`;
    if (!cells.has(key)) cells.set(key, new Set());
    const c = cells.get(key), id = `${x},${y}`;
    if (!c.has(id)) { c.add(id); n++; if (r.approach[0]) withApproach++; }
  }
}
fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true });
let bytes = 0;
for (const [key, set] of cells) {
  const [gx, gy] = key.split('_').map(Number), pts = [...set].map((s) => s.split(',').map(Number)).sort((a, b) => a[0] - b[0] || a[1] - b[1]), flat = [];
  let px = gx * 1e4, py = gy * 1e4;
  for (const [x, y] of pts) { flat.push(x - px, y - py); px = x; py = y; }
  const z = gzipSync(JSON.stringify(flat), { level: 9 });
  bytes += z.length; fs.writeFileSync(new URL(`${key}.json.gz`, out), z);
}
fs.writeFileSync(new URL('index.json', out), JSON.stringify([...cells.keys()].sort()));
console.log(`${n} 点（流入の点あり ${withApproach}）、${cells.size} 個、${(bytes / 1e6).toFixed(1)} MB、いちばん大きいもの ${Math.max(...[...cells.keys()].map((k) => fs.statSync(new URL(`${k}.json.gz`, out)).size)) / 1000} KB`);
