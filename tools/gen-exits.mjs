// 高速道路の IC・JCT の名前と、連絡路の行き先（方面）を、案内に使う形にする（DEC-055）。
// 使い方: node tools/gen-exits.mjs <junctions.json> → data/regions/japan-exits.json.gz
//   junctions.json: OpenStreetMap の highway=motorway_junction の点（junctions: [経度, 緯度, 名前, 番号]）と、
//   高速・連絡路のうち行き先のある道の始まり（dest: [経度, 緯度, 次の点の経度, 緯度, 種類, destination, destination:ref, name]）
import fs from 'node:fs';
import zlib from 'node:zlib';

const D = JSON.parse(fs.readFileSync(process.argv[2])), K = 1e5, base = [138, 34];
const x = (v) => Math.round((v - base[0]) * K), y = (v) => Math.round((v - base[1]) * K);

/** 名前の書き方をそろえる（インターチェンジ・I.C → IC、ジャンクション → JCT） */
export const junctionName = (s) => (s ?? '').normalize('NFKC').split(';')[0].replace(/インターチェンジ|インター$|I\.C\.?$/, 'IC').replace(/ジャンクション|J\.C\.T\.?$/, 'JCT').replace(/パーキングエリア/, 'PA').replace(/サービスエリア/, 'SA').replace(/\s+/g, '').trim();
/** 行き先の地名。道の番号・「出口」だけ・施設の名前は外し、2 つまで */
export const destNames = (s) => [...new Set((s ?? '').normalize('NFKC').split(/[;,、・]/).map((t) => t.replace(/方面$/, '').trim()).filter((t) => t && t.length <= 10 && !/^[A-Z]?\d+[A-Z]?$/.test(t) && !/(出口|入口|IC|JCT|PA|SA|料金所|一般道|高速|自動車道|道路|国道|県道|方向)/.test(t)))].slice(0, 2);

const names = new Map(), S = (t) => names.get(t) ?? names.set(t, names.size).get(t), j = new Map(), d = [], seen = new Set();
for (const [lon, lat, name] of D.junctions) { const n = junctionName(name); if (n && !/^\d+$/.test(n)) j.set(`${x(lon)},${y(lat)}`, [x(lon), y(lat), S(n)]); }
for (const [lon, lat, lon2, lat2, , dest, , road] of D.dest) {
  const t = destNames(dest), k = [x(lon), y(lat), x(lon2), y(lat2), t].join();
  if (t.length && !seen.has(k)) { seen.add(k); d.push([x(lon), y(lat), x(lon2) - x(lon), y(lat2) - y(lat), S(t.join('・')), ...(road ? [S(road.normalize('NFKC'))] : [])]); }
}
const buf = zlib.gzipSync(JSON.stringify({ source: '© OpenStreetMap contributors（ODbL）', date: '2026-12-31', base, scale: K, names: [...names.keys()], junctions: [...j.values()], dest: d }), { level: 9 });
fs.writeFileSync('data/regions/japan-exits.json.gz', buf);
console.log(`名前 ${j.size}・行き先 ${d.length}・${(buf.length / 1024).toFixed(0)} KB`);
