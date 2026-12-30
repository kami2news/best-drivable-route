// 所要時間の見積もりを、等速・ノーカットの車載動画で分かる実際の時間と比べる（DEC-033）。
// 使い方: node --max-old-space-size=6000 tools/time-check.mjs [名前の一部] [--traffic free|day|peak]
// 動画は時間と道の様子を確かめるためだけに使い、映像や説明文はリポジトリに入れない。min は動画の目次・長さから読み取った分（編集の有無で数分の誤差がある）
import fs from 'node:fs';
import { loadRegionChunks, nearestNode } from '../app/loader.js';
import { RoadGraph, planRoutes, DEFAULT_VEHICLE } from '../engine/index.js';
const root = new URL('../', import.meta.url).href;
const fetchFn = async (u) => { try { return new Response(fs.readFileSync(new URL(u))); } catch { return new Response('', { status: 404 }); } };
// 一般道: 道なりに通るよう経由点を置く。[名前, 動画の ID, 分, 点…, 通るはずの道の名前]
export const DRIVES = [
  ['環七 葛西臨海公園→大井ふ頭（全線、昼）', 'l8Y3VK9BEpY', 115, [[139.8625, 35.6465], [139.8810, 35.7230], [139.8200, 35.7790], [139.7020, 35.7720], [139.6560, 35.6900], [139.6830, 35.6130], [139.7560, 35.5870]], /環七|環状七号/],
  ['環七 大井ふ頭→葛西臨海公園（全線、休日の昼）', 'btIIVtPNb-Y', 110, [[139.7560, 35.5870], [139.6830, 35.6130], [139.6560, 35.6900], [139.7020, 35.7720], [139.8200, 35.7790], [139.8810, 35.7230], [139.8625, 35.6465]], /環七|環状七号/],
  ['環八 羽田空港→赤羽（全線、夜）', 'lqjuKr8rJyU', 60, [[139.7560, 35.5490], [139.6980, 35.5640], [139.6320, 35.6180], [139.6150, 35.6680], [139.6260, 35.7400], [139.7230, 35.7800]], /環八|環状八号/],
  ['国道 134 号 渚橋→江の島（昼）', 'Z2WvVc_em0E', 15.7, [[139.5760, 35.2935], [139.5240, 35.3050], [139.4860, 35.3090]], /134/],
  ['国道 134 号 横須賀 三春町→大磯（全線）', '_p-CulAKEh0', 90, [[139.6860, 35.2730], [139.6640, 35.1850], [139.6230, 35.2050], [139.5760, 35.2935], [139.4860, 35.3090], [139.3170, 35.3110]], /134/],
  ['国道 16 号 八王子 大和田町→横浜町田 IC（夜）', '4CMlDMGCjEc', 39, [[139.3560, 35.6640], [139.3790, 35.5710], [139.4680, 35.5130]], /16/],
  ['県道 70 号 名古木→宮ヶ瀬（全線、山道）', 'ps1i0vdfwSo', 57, [[139.2370, 35.3800], [139.2250, 35.4290], [139.2180, 35.4600], [139.2320, 35.5170]], /秦野清川|70/],
  ['国道 357 号 検見川→羽田（休日の早朝、渋滞なし）', 'vzlyIOuUXks', 44, [[140.0560, 35.6560], [139.9870, 35.6790], [139.9100, 35.6480], [139.8440, 35.6440], [139.7890, 35.6290], [139.7750, 35.5530]], /357/],
  ['国道 357 号 千葉市→豊洲（大渋滞）', 'g5hKBZaBA40', 120, [[140.1030, 35.6060], [140.0560, 35.6560], [139.9870, 35.6790], [139.9100, 35.6480], [139.7960, 35.6500]], /357/],
  // ---- 北関東・埼玉（DEC-034）。目次の時刻から、道に入ってから出るまでを読み取った分
  ['新 4 号 越谷 下間久里→宇都宮 平出（全線、12 月）', 'hq8EudWyX3o', 102, [[139.7860, 35.9200], [139.8080, 36.0200], [139.7560, 36.1900], [139.8600, 36.3200], [139.9320, 36.5000], [139.9330, 36.5750]], /4号|新4号/],
  ['国道 50 号 水戸駅前→前橋（全線、土曜の昼）', 'K2LQOvlJC08', 243.6, [[140.4765, 36.3725], [140.2560, 36.3780], [140.0980, 36.3390], [139.9830, 36.3080], [139.8060, 36.3080], [139.5770, 36.3030], [139.4500, 36.3180], [139.3380, 36.3850], [139.0720, 36.3890]], /50号/],
  ['国道 407 号 入間 河原町→足利（全線、昼過ぎ〜夕方）', '6c6K_1Ib8Bc', 98.6, [[139.3910, 35.8420], [139.3930, 35.9330], [139.4010, 36.0400], [139.3790, 36.1470], [139.3790, 36.2600], [139.4400, 36.3180]], /407/],
  ['国道 463 号 越谷→入間（バイパス、全線）', 'rG_e_1sZnrI', 68.8, [[139.7860, 35.8960], [139.7150, 35.8800], [139.6400, 35.8650], [139.5200, 35.8200], [139.4500, 35.7950], [139.3800, 35.8130]], /463/],
  ['国道 16 号 春日部→川越（日中）', 'ilZ-7B0O1Qk', 58, [[139.7720, 35.9730], [139.6950, 35.9500], [139.6120, 35.9460], [139.5400, 35.9200], [139.4850, 35.8930]], /16号/],
  ['国道 408 号 成田 寺台→高根沢 宝積寺（全線）', '9vqc_OIFmMU', 146, [[140.3270, 35.7850], [140.2700, 35.8500], [140.1480, 35.9850], [140.1000, 36.0830], [139.9900, 36.2000], [139.9950, 36.4300], [139.9800, 36.6330]], /408|125号|294/],
  ['国道 6 号 水戸→土浦（年末）', 'EacJ15kfp50', 80.8, [[140.4600, 36.3480], [140.3550, 36.2400], [140.2800, 36.1900], [140.2020, 36.0920]], /6号/],
  ['国道 461 号 高萩→大子（山道）', 'pDbKEff26xE', 58, [[140.7000, 36.7120], [140.5230, 36.7170], [140.3560, 36.7690]], /461/],
  ['国道 120 号 沼田→日光 神橋（全線、金精峠）', '5HFJDXO752I', 125, [[139.0330, 36.6480], [139.2260, 36.7720], [139.4260, 36.8040], [139.4900, 36.7390], [139.6040, 36.7530]], /120/],
  ['国道 299 号 飯能→秩父', '98fi3MOxK1g', 40.6, [[139.3130, 35.8600], [139.1800, 35.9470], [139.0830, 35.9880]], /299/],
  ['県道 33 号 伊香保→榛名湖（ヘアピン）', 'kPw7-o5DTa4', 13.2, [[138.9270, 36.4930], [138.8790, 36.4790]], /33号|渋川松井田|伊香保榛名/],
  ['国道 292 号 草津→渋峠（山道）', '0lcOkBhrA4E', 20, [[138.5890, 36.6270], [138.5380, 36.6440]], /292/],
  ['国道 17 号 新大宮バイパス 笹目橋→さいたま市北区', '0EvkVVDKXps', 28.3, [[139.6430, 35.8100], [139.6050, 35.8800], [139.6130, 35.9380]], /17号|新大宮/],
  ['江の島→鎌倉大仏（昼）', 'hSnoE_eaKxo', 21, [[139.4840, 35.3065], [139.5357, 35.3150]], /./],
];
// 高速: 路線の区間を足して上下線で割る（起点から終点まで）。[名前, 動画の ID, 分, 路線名, 通しの km]
export const HIGHWAYS = [
  ['首都高 湾岸線 幸浦→高谷（全線）', 'DJDrJqKnEeo', 50, /^首都高速湾岸線/, 62],
  ['首都高 C2 大井→葛西（休日の昼）', 'C-Fv-sb92ZM', 39, /中央環状線/, 46.9],
  ['アクアライン 浮島→木更津金田', 'KgjmBLsYO2M', 13.6, /アクアライン$/, 15.1],
  ['関越道 練馬→高崎（6 月）', 'G9UzL9IZcBI', 53, /^関越自動車道/, 78.4],
  ['東北道 宇都宮→川口 JCT', 'GoL18fLMvIs', 77, /^東北自動車道/, 97],
  ['北関東道 高崎 JCT→水戸南（東北道経由）', '_FOT1_J3Ue4', 87, /^北関東自動車道/, 135],
  ['常磐道 三郷 JCT→水戸（夜）', '33XsRrvm-B8', 50.7, /^常磐自動車道/, 82],
  ['圏央道 つくば JCT→川島（4 月）', 'EovS52L2DjQ', 53, /^首都圏中央連絡/, 71],
  ['箱根新道 箱根峠→山崎', '7lTFByh-Cis', 15.9, /箱根新道/, 13.8],
];
if (import.meta.filename === process.argv[1]) {
  const args = process.argv.slice(2), pi = args.indexOf('--traffic'), traffic = pi >= 0 ? args.splice(pi, 2)[1] : 'free', only = args[0];
  const { applyTraffic } = await import('../prep/traffic.js');
  console.log(`混雑の見込み: ${traffic}`);
  const { decodeExpressway } = await import('../prep/expressway.js');
  const { sanitizeLink } = await import('../prep/sanity.js');
  const zlib = await import('node:zlib');
  const hw = decodeExpressway(JSON.parse(zlib.gunzipSync(fs.readFileSync(new URL('../data/regions/shutoken-expressway.json.gz', import.meta.url))))).links.map(sanitizeLink);
  if (!only) for (const [name, , min, re, km] of HIGHWAYS) {
    const ls = hw.filter((l) => re.test(l.name) && !l.ramp), m = ls.reduce((s, l) => s + l.lengthM, 0), t = ls.reduce((s, l) => s + l.lengthM / (l.speedKmh / 3.6), 0);
    const est = ((km * 1000) / (m / t)) / 60;
    console.log(`${name}: 動画 ${min} 分・見積もり ${est.toFixed(0)} 分（${(est / min).toFixed(2)} 倍）  平均 ${((m / t) * 3.6).toFixed(0)} km/h`);
  }
  for (const [name, , min, pts, re] of DRIVES) {
    if (only && !name.includes(only)) continue;
    const P = pts.map(([lon, lat]) => ({ lon, lat }));
    const net = await loadRegionChunks(P, { fetchFn, base: root, maxDetailChunks: 0 }), g = new RoadGraph(net.area);
    applyTraffic(net.area, net.origin, net.traffic, traffic);
    // その道の上の交差点に付ける
    const on = new Set(net.area.links.filter((l) => re.test(`${l.name} ${l.ref ?? ''}`)).flatMap((l) => [l.from, l.to]));
    const area = { ...net.area, nodes: net.area.nodes.filter((n) => on.has(n.id)) };
    const ids = P.map((p) => nearestNode(area, net.origin, p).node.id);
    // 経由点の間ごとに計算して足す（経由点での折り返しの制限を受けないように）
    const legs = ids.slice(1).map((id, i) => planRoutes(g, [ids[i], id], DEFAULT_VEHICLE, { useExpressway: false, tollPolicy: 'never' }));
    if (legs.some((r) => !r.ok)) { console.log(`${name}: 経路なし`); continue; }
    const cs = legs.map((r) => r.candidates.find((x) => x.id === 'fast'));
    const c = { arcs: cs.flatMap((x) => x.arcs), timeS: cs.reduce((s, x) => s + x.timeS, 0), distanceM: cs.reduce((s, x) => s + x.distanceM, 0) };
    const own = c.arcs.filter((x) => re.test(`${x.link.name} ${x.link.ref ?? ''}`)).reduce((s, x) => s + x.link.lengthM, 0);
    const sig = c.arcs.filter((x) => g.node(x.to).signal).length;
    console.log(`${name}: 動画 ${min} 分・見積もり ${Math.round(c.timeS / 60)} 分（${(c.timeS / 60 / min).toFixed(2)} 倍）  ${(c.distanceM / 1000).toFixed(1)} km・その道の上 ${Math.round((own / c.distanceM) * 100)} %・信号 ${sig}・走行だけ ${Math.round(c.arcs.reduce((s, x) => s + x.link.lengthM / (x.link.speedKmh / 3.6), 0) / 60)} 分`);
  }
}
