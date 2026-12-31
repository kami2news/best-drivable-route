// 案内の声が何回鳴るかを、実際の経路を道路の速さで走ったことにして数える（DEC-041）
// 使い方: node --max-old-space-size=3500 tools/voice-count.mjs [--only 近所] [--show 名前] [--out x.json]
import fs from 'node:fs';
import { planTrip } from '../app/trip.js';
import { loadRegionChunks, toLonLat } from '../app/loader.js';
import { RoadGraph, DEFAULT_VEHICLE, DEFAULT_OPTIONS } from '../engine/index.js';
import * as G from '../app/guidance.js';
import { loadStops, classifyStops } from '../app/stops.js';

const arg = (k, d = null) => { const i = process.argv.indexOf(k); return i > 0 ? (process.argv[i + 1] ?? true) : d; };
const P = { 鶴ヶ峰: [139.5455, 35.4745], 二俣川: [139.5323, 35.4633], 瀬谷: [139.4988, 35.4732], ズーラシア: [139.5265, 35.4950], 東戸塚: [139.5575, 35.4310], みなとみらい: [139.6320, 35.4575], 江の島: [139.4810, 35.3015], 箱根湯本: [139.1055, 35.2330], 若葉台: [139.5185, 35.4925], 中山: [139.5395, 35.5147], センター南: [139.5745, 35.5455] };
const CASES = [
  ['鶴ヶ峰〜ズーラシア', '近所', P.鶴ヶ峰, P.ズーラシア], ['二俣川〜瀬谷', '近所', P.二俣川, P.瀬谷], ['鶴ヶ峰〜東戸塚', '近所', P.鶴ヶ峰, P.東戸塚], ['中山〜センター南', '近所', P.中山, P.センター南], ['鶴ヶ峰〜若葉台', '近所', P.鶴ヶ峰, P.若葉台],
  ['保土ケ谷の坂の町', '狭い道', [139.5953, 35.4465], [139.6135, 35.4500]], ['世田谷 経堂〜用賀', '狭い道', [139.6365, 35.6510], [139.6340, 35.6265]], ['中野〜高円寺', '狭い道', [139.6655, 35.7060], [139.6495, 35.7055]], ['川口 蕨〜鳩ヶ谷', '狭い道', [139.6903, 35.8280], [139.7360, 35.8290]],
  ['武蔵小杉〜溝の口', '市街地', [139.6595, 35.5760], [139.6105, 35.5995]], ['大宮駅〜浦和駅', '市街地', [139.6240, 35.9064], [139.6570, 35.8586]], ['東京駅〜スカイツリー', '市街地', [139.7671, 35.6812], [139.8107, 35.7101]], ['船橋〜津田沼', '市街地', [139.9855, 35.7018], [140.0205, 35.6910]],
  ['鶴ヶ峰〜みなとみらい', '出かける', P.鶴ヶ峰, P.みなとみらい], ['鶴ヶ峰〜江の島', '出かける', P.鶴ヶ峰, P.江の島], ['鶴ヶ峰〜箱根湯本', '出かける', P.鶴ヶ峰, P.箱根湯本], ['新宿〜羽田空港', '出かける', [139.7005, 35.6896], [139.7857, 35.5494]],
  ['箱根湯本〜芦ノ湖', '山道', P.箱根湯本, [139.0265, 35.2005]], ['飯能〜秩父', '山道', [139.3190, 35.8505], [139.0850, 35.9905]],
];
const root = new URL('../', import.meta.url).href;
const fetchFn = async (u) => { try { return new Response(fs.readFileSync(new URL(u))); } catch { return new Response('', { status: 404 }); } };
const kindOf = (t) => (/一時停止/.test(t) && !/左|右/.test(t) ? '一時停止' : /踏切/.test(t) ? '踏切' : /狭い道/.test(t) ? '狭い道' : /規制/.test(t) ? '時間帯規制' : /坂です/.test(t) ? '坂' : /直進|まっすぐ/.test(t) ? '直進' : '曲がる・着く');
const total = {}, rows = [];
let km = 0, cut = 0, all = 0;
for (const [name, kind, A, B] of CASES.filter((c) => !arg('--only') || c[0].includes(arg('--only')) || c[1] === arg('--only'))) {
  const pts = [A, B].map(([lon, lat]) => ({ lon, lat }));
  const net = await loadRegionChunks(pts, { fetchFn, base: root }), g = new RoadGraph(net.area);
  net.graph = g;
  const { res } = planTrip(net, pts[0], pts[1], DEFAULT_VEHICLE, { ...DEFAULT_OPTIONS });
  if (!res.ok) { console.log(name, '経路なし'); continue; }
  const coordsOf = (l, dir) => { const x = g.node(l.from), y = g.node(l.to), p = [[x.lon, x.lat], ...(l.shape || []).map((s) => toLonLat(net.origin, s)), [y.lon, y.lat]]; return dir === 'f' ? p : p.reverse(); };
  const m = G.buildDriveModel(g, res.candidates[0], null, coordsOf, DEFAULT_VEHICLE);
  if (!arg('--no-points')) classifyStops(m, g, coordsOf, await loadStops(root, m.line, fetchFn));
  const spoken = new Set(), said = [];
  let busy = -1;
  for (let along = 0, t = 0; along < m.totalM; t++) {
    const la = m.linksAlong.find((x) => x.at1 >= along), v = la?.link.speedKmh ?? 40, st = G.driveState(m, along);
    const text = G.nextVoice ? G.nextVoice(st, spoken, { speedKmh: v, talking: t < busy, now: arg('--at', '10:00') }) : (G.voiceFor(st, spoken, v) ?? G.hazardVoice(st, spoken));
    if (text) { if (t < busy) { cut++; said.at(-1).cut = true; } said.push({ t, along: Math.round(along), text }); busy = t + text.length * 0.13 + 0.5; }
    along += v / 3.6;
  }
  const n = {};
  for (const s of said) { const k = kindOf(s.text); n[k] = (n[k] ?? 0) + 1; total[k] = (total[k] ?? 0) + 1; }
  const stops = m.hazards.filter((h) => h.kind === 'stop'), D = m.totalM / 1000;
  km += D; all += said.length;
  rows.push({ name, kind, km: +D.toFixed(1), voices: said.length, per: +(said.length / D).toFixed(1), ...n, stops: stops.length, mine: stops.filter((h) => h.mine === true).length, voiced: stops.filter((h) => h.voice).length, notMine: stops.filter((h) => h.mine === false).length });
  if (arg('--show') && name.includes(arg('--show'))) for (const s of said) console.log(`${String(s.along).padStart(6)} m ${s.cut ? '×' : ' '} ${s.text}`);
}
console.table(rows);
console.log(`合計 ${km.toFixed(0)} km、声 ${all} 回（1 km に ${(all / km).toFixed(2)} 回）、途中で切れた声 ${cut} 回`, total);
if (arg('--out')) fs.writeFileSync(arg('--out'), JSON.stringify({ km, all, cut, total, rows }));
