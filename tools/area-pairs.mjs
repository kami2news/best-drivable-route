// エリアの中の組（data/eval/area-pairs.json）で経路を回し、参照（OSRM）と比べる（DEC-037）。判定は tools/area-verdict.mjs
// 使い方: node --max-old-space-size=5000 tools/area-pairs.mjs [--shard 0/4] [--only エリア] --out x.json
import fs from 'node:fs';
import { planTrip } from '../app/trip.js';
import { loadRegionChunks } from '../app/loader.js';
import { RoadGraph, DEFAULT_VEHICLE, DEFAULT_OPTIONS } from '../engine/index.js';

const arg = (k, d = null) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
// --car big: 全幅 1.85 m・全高 1.945 m・全長 4.995 m（アルファード）。車幅の制限を見るとき（DEC-086）
const CAR = arg('--car') === 'big' ? { ...DEFAULT_VEHICLE, widthM: 1.85, heightM: 1.945, lengthM: 4.995, minTurnRadiusM: 5.9 } : DEFAULT_VEHICLE;
// --date 2027-01-15T10:00:00+09:00: その日の冬期閉鎖を効かせる（DEC-089）
const [si, sn] = arg('--shard', '0/1').split('/').map(Number), only = arg('--only');
const root = new URL('../', import.meta.url).href, fetchFn = async (u) => { try { return new Response(fs.readFileSync(new URL(u))); } catch { return new Response('', { status: 404 }); } };
const region = arg('--region'), areaOf = region ? JSON.parse(fs.readFileSync('data/eval/metro-areas.json')).areas : null; // 関東の外: --in data/eval/metro-pairs.json --region nagoya（DEC-039）
const rows = [];
for (const [area, name, a, b, km, min] of JSON.parse(fs.readFileSync(arg('--in', 'data/eval/area-pairs.json'))).pairs.filter((p, i) => (region ? areaOf[p[0]]?.region === region : true) && (only ? p[0] === only : i >= +arg('--skip', 0) && i % sn === si))) {
  const pts = [a, b].map(([lon, lat]) => ({ lon, lat })), net = await loadRegionChunks(pts, { fetchFn, base: root, ...(arg('--date') ? { date: new Date(arg('--date')) } : {}) }), g = new RoadGraph(net.area);
  net.graph = g;
  const { res, snap } = planTrip(net, pts[0], pts[1], CAR, { ...DEFAULT_OPTIONS, tollPolicy: 'never', useExpressway: false, ...(arg('--depart') ? { departAt: arg('--depart') } : {}) }, { traffic: 'free' });
  const f = res.ok && res.candidates.find((c) => c.id === 'fast'), e = res.ok && res.candidates.find((c) => c.id === 'recommended');
  const row = { area, name, km, min, snap: [Math.round(snap?.from ?? -1), Math.round(snap?.to ?? -1)], ok: !!res.ok, ...(f ? { fast: +(f.distanceM / 1000).toFixed(1), fastMin: Math.round(f.timeS / 60), rec: +(e.distanceM / 1000).toFixed(1), narrowM: Math.round(e.narrowM), l4M: Math.round(e.levelM[4] + e.levelM[5]) } : {}) };
  rows.push(row);
  console.log(area, name, `参照 ${km} km`, row.ok ? `速い ${row.fast} km（${(row.fast / km).toFixed(2)}）${row.fastMin} 分・おすすめ ${row.rec} km` : '経路なし', `付け ${row.snap}`);
}
fs.writeFileSync(arg('--out', '/tmp/area-pairs.json'), JSON.stringify(rows));
