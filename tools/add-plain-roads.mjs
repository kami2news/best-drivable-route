// find-missing-mains.mjs --plain → missing-detour.mjs で残った「番号のない道の抜け」を、足す道（newroads.json）に加える（DEC-082）。続けて fix-noaccess.mjs で車が通れない道を外す
// 使い方: REGION=<id> node --max-old-space-size=6000 tools/add-plain-roads.mjs <拾った物.json> <残った物.json>
import fs from 'node:fs';
import { F, ID } from './region.mjs';

const parts = JSON.parse(fs.readFileSync(process.argv[2])), keep = JSON.parse(fs.readFileSync(process.argv[3])), nr = JSON.parse(fs.readFileSync(F('newroads.json'))), old = new Map(nr.ways), add = new Map();
let m = 0;
for (const { pi } of keep) for (const [i, k, , , l] of parts[pi]) { (add.get(i) ?? add.set(i, new Set()).get(i)).add(k); m += l; }
for (const [i, ks] of add) { for (const [a, b] of old.get(i) ?? []) for (let k = a + 1; k <= b; k++) ks.add(k); const k = [...ks].sort((a, b) => a - b), r = []; for (let j = 0; j < k.length;) { let e = j; while (e + 1 < k.length && k[e + 1] === k[e] + 1) e++; r.push([k[j] - 1, k[e]]); j = e + 1; } old.set(i, r); }
fs.writeFileSync(F('newroads.json'), JSON.stringify({ ...nr, ways: [...old].sort((a, b) => a[0] - b[0]) }));
console.log(`${ID}: 番号のない道 ${keep.length} 続き・${(m / 1000).toFixed(1)} km を加えた`);
