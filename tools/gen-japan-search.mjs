// どの都市圏からでも探せる索引（駅・空港・役所・名の通った行き先）を、都市圏ごとの索引から作る（DEC-039）
// 使い方: node tools/gen-japan-search.mjs → data/regions/japan-search.json.gz（形は都市圏ごとの索引と同じ）
import fs from 'node:fs';
import zlib from 'node:zlib';
import { REGIONS, regionById } from '../app/regions.js';

const B = [122, 24], K = 1e5, items = [], seen = new Set(), stat = {};
for (const { id } of REGIONS) {
  const f = `data/regions/${id}-search.json.gz`;
  if (!fs.existsSync(f)) continue;
  const j = JSON.parse(zlib.gunzipSync(fs.readFileSync(f))), dx = Math.round((j.meta.base[0] - B[0]) * K), dy = Math.round((j.meta.base[1] - B[1]) * K);
  for (const [x, y, name, kind, place, reading] of j.items) {
    const ok = kind === '駅' || /空港$/.test(name) || (kind === '公共施設' && /(市|区|町|村)役(所|場)$|(県|府|道|都)庁(舎)?$/.test(name))
      || (kind === '観光・宿泊' && !/ホテル|旅館|イン$|碑|像|跡/.test(name) && /(城|動物園|水族館|タワー|博物館|美術館|科学館|パーク|ランド|スタジオ.*|公園|神宮|大社)$/.test(name))
      || (/^(運動・レジャー|公園)$/.test(kind) && /(スタジアム|ドーム|球場|競技場)$/.test(name));
    if (!ok) continue;
    const key = `${name}|${Math.round((x + dx) / 500)}|${Math.round((y + dy) / 500)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    stat[id] = (stat[id] ?? 0) + 1;
    items.push([x + dx, y + dy, name, kind, [regionById(id).name, place].filter(Boolean).join(' '), ...(reading ? [reading] : [])]);
  }
}
const gz = zlib.gzipSync(JSON.stringify({ meta: { base: B, scale: K, source: 'OpenStreetMap contributors (ODbL)', builtOn: new Date().toISOString().slice(0, 10) }, items }), { level: 9 });
fs.writeFileSync('data/regions/japan-search.json.gz', gz);
console.log(`索引 ${items.length} 件・${(gz.length / 1024).toFixed(0)} KB`, stat);
