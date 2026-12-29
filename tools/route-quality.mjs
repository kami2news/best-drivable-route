// 首都圏の経路の質を確かめる（DEC-032）。決まった組の経路を計算し、参照の経路（OSRM の公開サーバー、OpenStreetMap）と距離・時間を比べる。
// 使い方:
//   node tools/route-quality.mjs --ref            参照の経路を取り直して data/eval/route-ref.json に書く（組を足したときだけ）
//   node tools/route-quality.mjs --out x.json     全部の組を計算して表と JSON に出す
//   node tools/route-quality.mjs --only 千葉駅-横浜駅 --detail   1 組だけ、通る道も出す
//   --shard 0/4 で 4 つに分けて並べて動かせる
// 参照は「正解」ではない（料金・狭い道・渋滞を見ない、いちばん早い経路）。大きく離れた組を見つけて理由を調べるために使う。
import fs from 'node:fs';
import { loadRegionChunks, nearestNode } from '../app/loader.js';
import { RoadGraph, planRoutes, DEFAULT_VEHICLE, DEFAULT_OPTIONS } from '../engine/index.js';

const arg = (k, d = null) => { const i = process.argv.indexOf(k); return i > 0 ? (process.argv[i + 1] ?? true) : d; };
const REF = 'data/eval/route-ref.json';

export const PLACES = {
  千葉駅: [140.1133, 35.6130], 横浜駅: [139.6224, 35.4660], 鶴ヶ峰駅: [139.5455, 35.4745], 新宿駅: [139.7005, 35.6896], 東京駅: [139.7671, 35.6812],
  八王子駅: [139.3389, 35.6556], 木更津駅: [139.9266, 35.3817], 川崎駅: [139.6970, 35.5313], 小田原駅: [139.1555, 35.2564], 成田空港: [140.3860, 35.7720],
  羽田空港: [139.7857, 35.5494], 町田駅: [139.4466, 35.5420], 立川駅: [139.4136, 35.6979], 船橋駅: [139.9855, 35.7018], 柏駅: [139.9711, 35.8622],
  藤沢駅: [139.4873, 35.3388], 横須賀中央駅: [139.6703, 35.2786], 厚木駅: [139.3645, 35.4437], 館山駅: [139.8620, 34.9966], 銚子駅: [140.8285, 35.7295],
  青梅駅: [139.2580, 35.7905], 池袋駅: [139.7109, 35.7295], 二子玉川駅: [139.6266, 35.6116], 北千住駅: [139.8049, 35.7497], 新横浜駅: [139.6176, 35.5070],
  舞浜駅: [139.8832, 35.6364], 茂原駅: [140.3042, 35.4275], 二俣川駅: [139.5323, 35.4633], 瀬谷駅: [139.4988, 35.4732], 中山駅: [139.5395, 35.5147],
};
export const PAIRS = [
  '千葉駅-横浜駅', '横浜駅-千葉駅', '鶴ヶ峰駅-新宿駅', '新宿駅-鶴ヶ峰駅', '鶴ヶ峰駅-東京駅', '鶴ヶ峰駅-羽田空港', '鶴ヶ峰駅-二俣川駅', '瀬谷駅-中山駅', '鶴ヶ峰駅-横浜駅', '鶴ヶ峰駅-新横浜駅',
  '鶴ヶ峰駅-町田駅', '鶴ヶ峰駅-藤沢駅', '鶴ヶ峰駅-小田原駅', '鶴ヶ峰駅-船橋駅', '横浜駅-東京駅', '東京駅-千葉駅', '東京駅-成田空港', '横浜駅-成田空港', '新宿駅-八王子駅', '八王子駅-横浜駅',
  '立川駅-池袋駅', '青梅駅-東京駅', '池袋駅-羽田空港', '柏駅-東京駅', '柏駅-千葉駅', '北千住駅-二子玉川駅', '川崎駅-木更津駅', '横浜駅-館山駅', '千葉駅-館山駅', '千葉駅-銚子駅',
  '船橋駅-川崎駅', '舞浜駅-新宿駅', '横浜駅-横須賀中央駅', '藤沢駅-東京駅', '厚木駅-新宿駅', '小田原駅-東京駅', '千葉駅-茂原駅', '木更津駅-千葉駅', '町田駅-川崎駅', '立川駅-横浜駅',
];

const pt = (k) => ({ lon: PLACES[k][0], lat: PLACES[k][1] });
const root = new URL('../', import.meta.url).href;
const fetchFn = async (u) => { try { return new Response(fs.readFileSync(new URL(u))); } catch { return new Response('', { status: 404 }); } };

if (process.argv.includes('--ref')) {
  const { execFileSync } = await import('node:child_process');
  const old = fs.existsSync(REF) ? JSON.parse(fs.readFileSync(REF)) : { pairs: {} };
  fs.mkdirSync('data/eval', { recursive: true });
  const save = () => fs.writeFileSync(REF, JSON.stringify({ source: 'OSRM demo server（router.project-osrm.org、© OpenStreetMap contributors, ODbL）', checkedOn: new Date().toISOString().slice(0, 10), pairs: old.pairs }, null, 1) + '\n');
  for (const p of PAIRS) {
    if (old.pairs[p]) continue;
    const [a, b] = p.split('-').map((k) => PLACES[k].join(','));
    const j = JSON.parse(execFileSync('curl', ['-sS', '-m', '30', '--retry', '4', '--retry-all-errors', '--retry-delay', '3', `https://router.project-osrm.org/route/v1/driving/${a};${b}?overview=false`]));
    old.pairs[p] = { km: Math.round(j.routes[0].distance / 100) / 10, min: Math.round(j.routes[0].duration / 60) };
    save(); // 途中で切れても続きから取れるように
    await new Promise((r) => setTimeout(r, 1100)); // 公開サーバーに負担をかけない
  }
  console.log(`参照 ${Object.keys(old.pairs).length} 組`);
  process.exit(0);
}

const ref = JSON.parse(fs.readFileSync(REF)).pairs;
const [si, sn] = String(arg('--shard', '0/1')).split('/').map(Number);
const only = arg('--only');
const detail = process.argv.includes('--detail');
const options = { ...DEFAULT_OPTIONS, ...(arg('--opt') ? JSON.parse(arg('--opt')) : {}) };
const rows = [];
for (const p of (only ? [only] : PAIRS.filter((_, i) => i % sn === si))) {
  const [A, B] = p.split('-');
  let t = performance.now();
  const net = await loadRegionChunks([pt(A), pt(B)], { fetchFn, base: root });
  const loadMs = Math.round(performance.now() - t);
  t = performance.now();
  const g = new RoadGraph(net.area);
  const a = nearestNode(net.area, net.origin, pt(A)), b = nearestNode(net.area, net.origin, pt(B));
  const res = planRoutes(g, [a.node.id, b.node.id], DEFAULT_VEHICLE, options);
  const row = { pair: p, ref: ref[p], loadMs, planMs: Math.round(performance.now() - t), links: net.area.links.length, chunks: net.stats.chunks, mainChunks: net.stats.mainChunks, snap: [Math.round(a.distM), Math.round(b.distM)], cands: {} };
  for (const c of res.ok ? res.candidates : []) {
    const tollKm = c.arcs.reduce((s, x) => s + (x.link.tollRoad ? x.link.lengthM : 0), 0) / 1000;
    const expKm = c.arcs.reduce((s, x) => s + (x.link.roadClass === 'expressway' || x.link.roadClass === 'motorway' ? x.link.lengthM : 0), 0) / 1000;
    row.cands[c.id] = { km: +(c.distanceM / 1000).toFixed(1), min: Math.round(c.timeS / 60), yen: c.tollYen, load: +c.load.toFixed(1), rights: c.rightTurns, tollKm: +tollKm.toFixed(1), expKm: +expKm.toFixed(1), narrowKm: +(c.narrowM / 1000).toFixed(2) };
    if (detail) {
      const segs = [];
      for (const x of c.arcs) {
        const n = [x.link.ref, x.link.name].filter(Boolean).join(' '), s = segs.at(-1);
        if (s && s.n === n) s.m += x.link.lengthM; else segs.push({ n, m: x.link.lengthM, p: g.node(x.from) });
      }
      console.log(`[${c.id}] ${JSON.stringify(row.cands[c.id])}\n   ${segs.filter((s) => s.m > 500).map((s) => `${s.n} ${(s.m / 1000).toFixed(1)}(${s.p.lon.toFixed(3)},${s.p.lat.toFixed(3)})`).join(' / ')}`);
    }
  }
  rows.push(row);
  const f = row.cands.fast, r = row.cands.recommended, k = ref[p]?.km;
  console.log(`${p}\t参照 ${k} km ${ref[p]?.min} 分\t${r ? `おすすめ ${r.km} km ${r.min} 分 ${r.yen} 円` : '経路なし'}\t${f ? `速さ ${f.km} km ${f.min} 分 ${f.yen} 円\t距離比 ${(f.km / k).toFixed(2)}` : ''}\t読込 ${loadMs} 計算 ${row.planMs} ms`);
}
if (arg('--out')) fs.writeFileSync(arg('--out'), JSON.stringify(rows));
