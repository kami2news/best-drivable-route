// いろいろな条件の場所で経路を回し、不自然な所を機械で拾う（DEC-033）。
// 使い方: node --max-old-space-size=3500 tools/route-scan.mjs [--shard 0/4] [--only 名前] [--traffic free|day|peak] [--out x.json]
// 拾うもの: 経路なし／高速を降りてすぐ乗り直す／大回りの折り返し（鋭角の曲がり）／同じ道を戻る／とても狭い道（L4 以上）／
//           生活道路が長い／短い距離に曲がりが多い／案内が細かすぎる／出発地・目的地が道路から遠い／参照（OSRM）より大きく長い
import fs from 'node:fs';
import { planTrip } from '../app/trip.js';
import { loadRegionChunks, toLonLat } from '../app/loader.js';
import { RoadGraph, DEFAULT_VEHICLE, DEFAULT_OPTIONS } from '../engine/index.js';
import { VEHICLE_SPECS, specToVehicle } from '../data/vehicles.js';
import { buildDriveModel } from '../app/guidance.js';

const arg = (k, d = null) => { const i = process.argv.indexOf(k); return i > 0 ? (process.argv[i + 1] ?? true) : d; };
// [名前, 種類, 出発地, 目的地, 車種（なければ標準）, 設定]
export const CASES = [
  ['旭区の住宅地', '狭い道・坂', [139.5455, 35.4745], [139.5185, 35.4925]],
  ['保土ケ谷の坂の町', '狭い道・坂', [139.5953, 35.4465], [139.6135, 35.4500]],
  ['保土ケ谷の坂の町（アルファード）', '狭い道・坂', [139.5953, 35.4465], [139.6135, 35.4500], 'toyota-alphard'],
  ['野毛山から山手', '狭い道・坂', [139.6255, 35.4470], [139.6490, 35.4385]],
  ['鎌倉 大仏〜鎌倉駅', '観光地・狭い道', [139.5357, 35.3168], [139.5505, 35.3190]],
  ['鎌倉 七里ヶ浜〜北鎌倉', '海沿い・切通し', [139.5140, 35.3060], [139.5452, 35.3372]],
  ['江の島〜逗子', '海沿い', [139.4810, 35.3015], [139.5790, 35.2955]],
  ['横須賀 谷戸の町', '狭い道・坂', [139.6610, 35.2905], [139.6735, 35.2700]],
  ['三浦海岸〜三崎港', '郊外', [139.6530, 35.1880], [139.6205, 35.1440]],
  ['箱根湯本〜芦ノ湖', '山道', [139.1055, 35.2330], [139.0265, 35.2005]],
  ['箱根湯本〜芦ノ湖（有料なし）', '山道', [139.1055, 35.2330], [139.0265, 35.2005], null, { tollPolicy: 'never' }],
  ['宮ヶ瀬湖〜本厚木', '山道', [139.2390, 35.5370], [139.3650, 35.4395]],
  ['ヤビツ峠 秦野〜宮ヶ瀬', '狭い山道', [139.2200, 35.3745], [139.2200, 35.5250]],
  ['丹沢湖〜新松田', '山道', [139.0480, 35.4140], [139.1395, 35.3450]],
  ['奥多摩湖〜青梅', '山道', [139.0500, 35.7905], [139.2580, 35.7905]],
  ['高尾山口〜八王子', '郊外', [139.2700, 35.6325], [139.3389, 35.6556]],
  ['世田谷の住宅地 経堂〜用賀', '一方通行・狭い道', [139.6365, 35.6510], [139.6340, 35.6265]],
  ['下北沢〜三軒茶屋', '一方通行・狭い道', [139.6670, 35.6615], [139.6705, 35.6435]],
  ['中野〜高円寺', '一方通行・狭い道', [139.6655, 35.7060], [139.6495, 35.7055]],
  ['谷中〜浅草', '下町・一方通行', [139.7665, 35.7270], [139.7965, 35.7118]],
  ['向島〜立石', '下町・踏切', [139.8060, 35.7185], [139.8480, 35.7385]],
  ['渋谷〜六本木', '都心', [139.7016, 35.6580], [139.7315, 35.6640]],
  ['渋谷〜お台場', '都心・首都高', [139.7016, 35.6580], [139.7765, 35.6265]],
  ['東京駅〜東京スカイツリー', '都心', [139.7671, 35.6812], [139.8107, 35.7101]],
  ['池袋〜箱崎', '都心・首都高', [139.7109, 35.7295], [139.7870, 35.6820]],
  ['新宿〜羽田空港', '首都高 大橋JCT', [139.7005, 35.6896], [139.7857, 35.5494]],
  ['用賀〜川口', '首都高 C2', [139.6335, 35.6265], [139.7240, 35.8020]],
  ['豊洲〜幕張メッセ', '湾岸', [139.7960, 35.6550], [140.0340, 35.6480]],
  ['川崎大師〜浮島', '工業地帯', [139.7290, 35.5345], [139.7885, 35.5215]],
  ['武蔵小杉〜溝の口', '市街地', [139.6595, 35.5760], [139.6105, 35.5995]],
  ['登戸〜百合ヶ丘', '坂・住宅地', [139.5705, 35.6210], [139.5160, 35.6030]],
  ['港北ニュータウン〜横浜青葉', '新しい町', [139.5790, 35.5530], [139.5375, 35.5520]],
  ['鶴ヶ峰〜ズーラシア', '近所', [139.5455, 35.4745], [139.5265, 35.4950]],
  ['二俣川〜三ツ境〜瀬谷', '近所', [139.5323, 35.4633], [139.4988, 35.4732]],
  ['鶴ヶ峰〜東戸塚', '近所', [139.5455, 35.4745], [139.5575, 35.4310]],
  ['中山〜センター南', '近所', [139.5395, 35.5147], [139.5745, 35.5455]],
  ['鶴ヶ峰〜江の島', '休日の行き先', [139.5455, 35.4745], [139.4810, 35.3015]],
  ['鶴ヶ峰〜みなとみらい', '休日の行き先', [139.5455, 35.4745], [139.6320, 35.4575]],
  ['鶴ヶ峰〜箱根湯本', '休日の行き先', [139.5455, 35.4745], [139.1055, 35.2330]],
  ['鶴ヶ峰〜海ほたる', '高速の施設', [139.5455, 35.4745], [139.8755, 35.4640]],
  ['鶴ヶ峰〜東京ディズニーランド', '休日の行き先', [139.5455, 35.4745], [139.8805, 35.6330]],
  ['鶴ヶ峰〜成田空港', '遠く', [139.5455, 35.4745], [140.3860, 35.7720]],
  ['鶴ヶ峰〜東邦大学 習志野', '通学', [139.5455, 35.4745], [140.0535, 35.6955]],
  ['船橋〜津田沼', '渋滞の多い市街地', [139.9855, 35.7018], [140.0205, 35.6910]],
  ['市川〜松戸', '市街地', [139.9080, 35.7290], [139.9005, 35.7845]],
  ['野田〜流山', '川を渡る', [139.8650, 35.9450], [139.9005, 35.8565]],
  ['我孫子〜印西', '川・郊外', [140.0285, 35.8730], [140.1450, 35.8010]],
  ['佐倉〜成田山', '郊外', [140.2235, 35.7235], [140.3185, 35.7855]],
  ['銚子駅〜犬吠埼', '岬', [140.8285, 35.7295], [140.8685, 35.7080]],
  ['大多喜〜鴨川', '山道', [140.2400, 35.2850], [140.1025, 35.1065]],
  ['養老渓谷〜久留里', '狭い山道', [140.1570, 35.2520], [140.0880, 35.2890]],
  ['館山〜野島崎', '海沿い', [139.8620, 34.9966], [139.8880, 34.9020]],
  ['鋸山〜富津', '海沿い', [139.8350, 35.1590], [139.8250, 35.3080]],
  ['木更津〜アウトレット', '郊外', [139.9266, 35.3817], [139.9310, 35.4340]],
  ['立川〜横田', '市街地', [139.4136, 35.6979], [139.3560, 35.7400]],
  ['町田〜相模大野', '市街地', [139.4466, 35.5420], [139.4375, 35.5325]],
];
const root = new URL('../', import.meta.url).href;
const fetchFn = async (u) => { try { return new Response(fs.readFileSync(new URL(u))); } catch { return new Response('', { status: 404 }); } };
const REF = 'data/eval/scan-ref.json';
if (process.argv.includes('--ref')) {
  const { execFileSync } = await import('node:child_process');
  const old = fs.existsSync(REF) ? JSON.parse(fs.readFileSync(REF)) : { source: 'OSRM demo server（router.project-osrm.org、© OpenStreetMap contributors, ODbL）', pairs: {} };
  for (const [name, , a, b] of CASES) {
    if (old.pairs[name]) continue;
    const j = JSON.parse(execFileSync('curl', ['-sS', '-m', '30', '--retry', '4', '--retry-all-errors', '--retry-delay', '3', `https://router.project-osrm.org/route/v1/driving/${a};${b}?overview=false`]));
    old.pairs[name] = { km: Math.round(j.routes[0].distance / 100) / 10, min: Math.round(j.routes[0].duration / 60) };
    fs.writeFileSync(REF, JSON.stringify(old, null, 1) + '\n');
    await new Promise((r) => setTimeout(r, 1100));
  }
  process.exit(0);
}
const ref = fs.existsSync(REF) ? JSON.parse(fs.readFileSync(REF)).pairs : {};
const [si, sn] = String(arg('--shard', '0/1')).split('/').map(Number), only = arg('--only');
const isHw = (l) => l.roadClass === 'expressway' || l.roadClass === 'motorway';
const rows = [];
for (const [name, kind, A, B, veh, opt] of CASES.filter((c, i) => (only ? c[0].includes(only) : i % sn === si))) {
  const pts = [A, B].map(([lon, lat]) => ({ lon, lat }));
  const net = await loadRegionChunks(pts, { fetchFn, base: root }), g = new RoadGraph(net.area);
  net.graph = g;
  const v = veh ? specToVehicle(VEHICLE_SPECS.find((s) => s.id === veh)) : DEFAULT_VEHICLE;
  const { res, snap, facility } = planTrip(net, pts[0], pts[1], v, { ...DEFAULT_OPTIONS, ...opt }, { traffic: arg('--traffic', 'free') });
  const row = { name, kind, ref: ref[name], flags: [], cands: {} };
  rows.push(row);
  const flag = (t, at) => row.flags.push(at ? `${t} @${at.lat.toFixed(5)},${at.lon.toFixed(5)}` : t);
  if (Math.max(snap.from, snap.to) > 120) flag(`${facility ? '高速の施設' : '道路から遠い'}（${Math.round(snap.from)} m・${Math.round(snap.to)} m）`);
  if (!res.ok) { flag('経路なし'); console.log(`■ ${name}\n   経路なし`); continue; }
  const coordsOf = (l, dir) => { const x = g.node(l.from), y = g.node(l.to), p = [[x.lon, x.lat], ...(l.shape || []).map((s) => toLonLat(net.origin, s)), [y.lon, y.lat]]; return dir === 'f' ? p : p.reverse(); };
  for (const c of res.candidates) row.cands[c.id] = { km: +(c.distanceM / 1000).toFixed(1), min: Math.round(c.timeS / 60), yen: c.tollYen, stars: c.stars, narrowM: Math.round(c.narrowM), l4M: Math.round(c.levelM[4] + c.levelM[5]) };
  for (const c of res.candidates.filter((x) => !x.sameAs && x.id !== 'noToll')) {
    const tag = c.label;
    // 高速を降りて 3 km 以内に乗り直す・高速を 2 km 未満だけ使う
    const runs = [];
    for (const x of c.arcs) { const h = isHw(x.link), r = runs.at(-1); if (r && r.h === h) r.m += x.link.lengthM; else runs.push({ h, m: x.link.lengthM, at: g.node(x.from), toll: 0 }); if (x.link.tollRoad) runs.at(-1).toll += x.link.lengthM; }
    runs.forEach((r, i) => { if (!r.h && i > 0 && i < runs.length - 1 && r.m < 3000) flag(`${tag}: 高速を降りて ${Math.round(r.m)} m で乗り直す`, r.at); if (r.h && r.toll > 0 && r.m < 2500) flag(`${tag}: 有料を ${Math.round(r.m)} m だけ使う`, r.at); });
    const seen = new Set();
    for (const x of c.arcs) { if (seen.has(x.link.id)) flag(`${tag}: 同じ道を戻る`, g.node(x.from)); seen.add(x.link.id); }
    for (const m of c.maneuvers) if (Math.abs(m.turn.angleDeg) > 135) flag(`${tag}: 折り返すような曲がり ${m.turn.angleDeg}°（${m.from.link.name}→${m.to.link.name}）`, g.node(m.nodeId));
    const resM = c.arcs.reduce((s, x) => s + (x.link.roadClass === 'residential' ? x.link.lengthM : 0), 0);
    if (resM > 1500) flag(`${tag}: 生活道路が ${(resM / 1000).toFixed(1)} km`);
    if (c.levelM[4] + c.levelM[5] > 60) { const w = c.arcs.find((x) => { const cl = x.link.classLevels; return cl && Object.values(cl).some((q) => q?.level >= 4); }); flag(`${tag}: とても狭い道 ${Math.round(c.levelM[4] + c.levelM[5])} m`, w && g.node(w.from)); }
    const steps = buildDriveModel(g, c, null, coordsOf, v).steps, perKm = steps.length / (c.distanceM / 1000);
    if (steps.length > 12 && perKm > 3.5) flag(`${tag}: 案内が細かい（${steps.length} 回・1 km に ${perKm.toFixed(1)} 回）`);
    const straight = steps.filter((s) => s.maneuver === 'straight' && s.kind === 'turn').length;
    if (straight > 6) flag(`${tag}: 「直進」の案内が ${straight} 回`);
    if (ref[name] && c.id === 'fast' && c.distanceM / 1000 > ref[name].km * 1.3 + 0.5) flag(`${tag}: 参照より長い（${(c.distanceM / 1000).toFixed(1)} / ${ref[name].km} km）`);
  }
  const f = (c) => (c ? `${c.km} km ${c.min} 分 ${c.yen} 円 ★${c.stars} 狭 ${c.narrowM} m` : '—');
  console.log(`■ ${name}（${kind}）参照 ${ref[name]?.km} km ${ref[name]?.min} 分\n   おすすめ ${f(row.cands.recommended)}｜速さ ${f(row.cands.fast)}｜走りやすさ ${f(row.cands.easy)}${row.flags.map((x) => `\n   ⚠ ${x}`).join('')}`);
}
if (arg('--out')) fs.writeFileSync(arg('--out'), JSON.stringify(rows));
