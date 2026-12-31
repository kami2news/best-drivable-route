// サービスエリアの入口・出口の点検（DEC-044）: 各組で「手前の本線 → 入口 → 出口 → 先の本線」の道のりを、通り過ぎる道のりと比べる
// 使い方: node tools/check-service-areas.mjs [表の JSON]
import fs from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { decodeExpressway } from '../prep/expressway.js';
const D = decodeExpressway(JSON.parse(gunzipSync(fs.readFileSync('data/regions/japan-expressway.json.gz')))), T = JSON.parse(fs.readFileSync(process.argv[2] ?? 'data/regions/japan-sapa.json'));
const inn = new Map(), out = new Map(), add = (m, k, v) => (m.get(k) ?? m.set(k, []).get(k)).push(v);
for (const l of D.links) { add(out, l.from, [l.to, l]); add(inn, l.to, [l.from, l]); if (!l.oneway) { add(out, l.to, [l.from, l]); add(inn, l.from, [l.to, l]); } }
const byPos = new Map([...D.nodes.values()].map((n) => [`${n.lon.toFixed(5)},${n.lat.toFixed(5)}`, n.id]));
const far = (id, m, lim) => { const d = new Map([[id, 0]]), q = [[0, id]]; while (q.length) { q.sort((a, b) => a[0] - b[0]); const [c, k] = q.shift(); if (c > d.get(k)) continue; for (const [v, l] of m.get(k) ?? []) { const n = c + l.lengthM; if (n > lim || n >= (d.get(v) ?? Infinity)) continue; d.set(v, n); q.push([n, v]); } } return d; };
let ok = 0; const bad = [], none = [];
for (const [, , name, road, sides] of T) if (name !== '海ほたるPA') for (const [a, b, c, d] of sides) {
  const i = byPos.get(`${a.toFixed(5)},${b.toFixed(5)}`), o = byPos.get(`${c.toFixed(5)},${d.toFixed(5)}`), gap = Math.hypot((a - c) * 90000, (b - d) * 111000);
  const up = far(i, inn, 9000), dn = far(o, out, 9000);
  // 入口まで 4〜9 km 手前の本線の節 s と、出口から先 4〜9 km の本線の節 e のうち、本線だけで s → e が行ける組の遠回りの最小
  const main = (m) => [...m].filter(([k, v]) => v > 1500 && (out.get(k) ?? []).some(([, l]) => !l.ramp)).sort((x, y) => x[1] - y[1]);
  let best = Infinity; const S = main(up); const pick = S.filter((_, n) => n % Math.max(1, Math.floor(S.length / 6)) === 0);
  for (const [s, us] of pick) { const f = far(s, out, 20000); for (const [e, de] of main(dn)) if (f.has(e)) best = Math.min(best, us + gap + de - f.get(e)); }
  if (best === Infinity) none.push(`${name}(${road})`); else if (best > 1200) bad.push(`${name}+${Math.round(best)}m`); else ok++;
}
console.log(`寄っても 1.2 km 以内の遠回り ${ok} 組、それより遠い ${bad.length} 組: ${bad.join('、')}`);
console.log(`本線で確かめられない ${none.length} 組: ${none.join('、')}`);
