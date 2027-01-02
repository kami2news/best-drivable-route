// road-why.mjs が「線がない」と出した短い抜けを、足す道（newroads.json）に加える（DEC-082）
// 使い方: REGION=<id> node --max-old-space-size=6000 tools/add-lacks.mjs <road-why の結果>…
import fs from 'node:fs';
import zlib from 'node:zlib';
import { F, ID } from './region.mjs';

const nr = JSON.parse(fs.readFileSync(F('newroads.json'))), osm = JSON.parse(zlib.gunzipSync(fs.readFileSync(F('osmroads.json.gz')))), old = new Map(nr.ways), add = new Map(), said = new Set();
for (const f of process.argv.slice(2)) for (const o of JSON.parse(fs.readFileSync(f))) if (!o.shut) for (const [, m, a, z, segs] of o.lack) {
  for (const [w, p, q] of segs) { const g = osm.ways[w][9]; let x = 0, y = 0, prev = null; for (let k = 0; k < g.length; k += 2) { x += g[k]; y += g[k + 1]; const c = `${x},${y}`; if (prev && ((prev === p && c === q) || (prev === q && c === p))) (add.get(w) ?? add.set(w, new Set()).get(w)).add(k / 2); prev = c; } }
  if (!said.has(a + z)) { said.add(a + z); console.log(ID, o.road, o.muni, `${m} m`, a, z); }
}
for (const [i, ks] of add) { for (const [a, b] of old.get(i) ?? []) for (let k = a + 1; k <= b; k++) ks.add(k); const k = [...ks].sort((a, b) => a - b), r = []; for (let j = 0; j < k.length;) { let e = j; while (e + 1 < k.length && k[e + 1] === k[e] + 1) e++; r.push([k[j] - 1, k[e]]); j = e + 1; } old.set(i, r); }
fs.writeFileSync(F('newroads.json'), JSON.stringify({ ...nr, ways: [...old].sort((a, b) => a[0] - b[0]) }));
console.log(`${ID}: 短い抜け ${said.size} か所を加えた`);
