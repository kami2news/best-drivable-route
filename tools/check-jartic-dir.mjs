// JARTIC の一方通行の点の並びが、都府県ごとの「指定・禁止方向コード」のとおりかを、OpenStreetMap の一方通行の向きで確かめる（DEC-070）
// 使い方: REGION=<id> node --max-old-space-size=6000 tools/check-jartic-dir.mjs → 都府県ごとに「並びが通れる向き」の割合
import fs from 'node:fs'; import zlib from 'node:zlib';
import { DIR, F } from './region.mjs'; import { osmOneways } from '../prep/osm-dir.js';
import { decodeCompactJartic } from '../prep/fusion.js';
const index = JSON.parse(fs.readFileSync(`${DIR}/index.json`)), gz = (f) => JSON.parse(zlib.gunzipSync(fs.readFileSync(f))), vote = osmOneways(gz(F('osmroads.json.gz')), index.origin);
const mLon = 111320 * Math.cos((index.origin[1] * Math.PI) / 180), id = process.env.REGION ?? 'shutoken';
for (const f of fs.readdirSync('data/regions').filter((x) => x.startsWith(`${id}-jartic-`))) {
  let g = 0, b = 0, ng = 0, nb = 0, code = {};
  for (const r of decodeCompactJartic(gz(`data/regions/${f}`))) { if (r.code !== 11) continue; code[r.dirCode] = (code[r.dirCode] ?? 0) + 1; let G = 0, B = 0; for (const s of r.segments) { const [x, y] = vote(s.map(([lo, la]) => [(lo - index.origin[0]) * mLon, (la - index.origin[1]) * 111320]), 8); G += x; B += y; } g += G; b += B; if (G > 3 * B) ng++; else if (B > 3 * G) nb++; }
  const share = (100 * ng) / (ng + nb || 1), says = Object.keys(code).length === 1 ? Object.keys(code)[0] : '混在';
  console.log(f.replace(/.*jartic-|\.json\.gz/g, ''), `コード ${says}（${says === '1' ? '禁止の向き' : '通れる向き'}に並ぶはず）`, `OSM と同じ向き ${ng}・逆 ${nb}（同じ ${share.toFixed(1)} %）`, (share > 50) === (says !== '1') ? '' : '★コードと逆');
}
