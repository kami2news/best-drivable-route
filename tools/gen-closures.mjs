// 冬期閉鎖・長期の通行止めの表（data/regions/shutoken-closures.json）を作る（DEC-034）。使い方: node --max-old-space-size=6000 tools/gen-closures.mjs
// 県の発表（下の source）にある路線・区間の端・延長から、道路データの区間の ID を割り出す。延長が発表と 15 % 以上違うものは印を出す。
// 毎年 10〜12 月に県が新しい日付を出すので、SEASON の日付を直して流し直す。日付のない年は前の季節の月日で代える（prep/closures.js）。
import fs from 'node:fs';
import { readChunk } from './chunk-io.mjs';
import { ID, DIR, F } from './region.mjs';

const GUNMA = ['群馬県「令和8年度県管理道路の冬期閉鎖について」', 'https://www.pref.gunma.jp/page/11074.html'];
const OTAWARA = ['栃木県大田原土木事務所「冬期通行止め区間」', 'https://www.pref.tochigi.lg.jp/h57/system/desaki/desaki/tusukoukisei/zyuutai7.html'];
const NIKKO = ['栃木県「栃木県管理道路の冬期通行止め」', 'https://www.pref.tochigi.lg.jp/h05/documents/toukir7.pdf'];
// [名前, 路線番号, 端, 端, 発表の延長 km, 始まり, 終わり, 出典]。始まり・終わりは「年-月-日T時」
export const SEASON = [
  ['国道291号（谷川岳 一ノ倉沢）', '国道291号', [138.9675, 36.8372], [138.9572, 36.8564], 3.4, '2026-11-04T10', '2027-05-21T10', GUNMA],
  ['国道401号（戸倉〜大清水）', '国道401号', [139.2383, 36.8447], [139.3010, 36.8817], 8.4, '2026-11-05T10', '2027-04-16T10', GUNMA],
  ['県道63号 水上片品線（藤原〜津奈木橋）', '県道63号', [139.0790, 36.8700], [139.1983, 36.8722], 17.7, '2026-11-05T14', '2027-05-21T10', GUNMA],
  ['県道63号 水上片品線（津奈木橋〜戸倉）', '県道63号', [139.1983, 36.8722], [139.2400, 36.8520], 7.3, '2026-11-05T14', '2027-04-16T10', GUNMA],
  ['鳩待峠への県道', '県道260号', [139.1983, 36.8722], [139.2012, 36.8890], 3.5, '2026-11-05T14', '2027-04-16T10', GUNMA],
  ['国道292号 志賀草津道路（天狗山〜渋峠）', '国道292号', [138.5851, 36.6332], [138.5344, 36.6664], 17.9, '2026-11-11T13', '2027-04-21T10', GUNMA],
  ['県道466号 牧干俣線（万座）', '県道466号', [138.5160, 36.6320], [138.5250, 36.6420], 3.0, '2026-11-11T13', '2027-04-21T10', GUNMA],
  ['国道405号（和光原〜野反湖）', '国道405号', [138.6480, 36.6400], [138.6430, 36.7000], 12.3, '2026-11-25T15', '2027-04-21T10', GUNMA],
  ['県道124号 上野小海線（ぶどう峠）', '県道124号', [138.7000, 36.0700], [138.6425, 36.0640], 8.9, '2026-12-02T11', '2027-04-07T11', GUNMA],
  ['国道299号（十石峠）', '国道299号', [138.7100, 36.0900], [138.6476, 36.1064], 13.1, '2026-12-11T11', '2027-04-06T11', GUNMA],
  ['県道16号 大胡赤城線（赤城温泉〜小沼）', '県道16号', [139.1960, 36.4890], [139.1830, 36.5370], 9.1, '2026-12-15T10', '2027-04-05T10', GUNMA],
  ['国道120号 金精道路（日光湯元〜丸沼）', '国道120号', [139.4210, 36.8060], [139.3350, 36.8080], 17.6, '2026-12-25T12', '2027-04-23T12', GUNMA],
  ['県道251号 沼田赤城線（赤城山の北）', '県道251号', [139.1900, 36.6200], [139.1800, 36.5600], 11.1, '2027-01-04T14', '2027-03-19T10', GUNMA],
  ['県道17号 那須高原線（峠の茶屋）', '県道17号', [139.9844, 37.1212], [139.9752, 37.1282], 2.3, '2026-12-14T11', '2027-03-26T11', NIKKO],
  ['県道58号 草久足尾線（粕尾峠）', '県道58号', [139.5260, 36.6540], [139.4860, 36.6060], 11.4, '2027-01-15T12', '2027-03-19T12', NIKKO],
  ['県道250号 中宮祠足尾線（半月山）', '県道250号', [139.4860, 36.7190], [139.4754, 36.7072], 2.9, '2026-11-27T12', '2027-04-09T12', NIKKO],
  ['県道56号 塩原矢板線（八方ヶ原）', '県道56号', [139.8330, 36.9600], [139.8324, 36.9154], 11.8, '2026-12-01T11', '2027-03-26T11', OTAWARA],
  ['県道266号 塩那道路（塩原側）', '県道266号', [139.8060, 36.9880], [139.8150, 37.0060], 7, '2026-11-27T11', '2027-04-09T11', OTAWARA],
  ['県道369号 黒磯田島線（深山）', '県道369号', [139.9160, 37.0680], [139.9050, 37.0830], 1.8, '2026-12-14T11', '2027-03-26T11', OTAWARA],
  ['県道249号 黒部西川線（土呂部〜湯西川）', '県道249号', [139.5770, 36.8880], [139.5600, 36.9420], 10, '2026-12-04T12', '2027-04-16T12', NIKKO],
];
const MIYAGI = ['宮城県大河原土木事務所「道路通行止め及び通行規制のお知らせ」', 'https://www.pref.miyagi.jp/soshiki/ok-doboku/douro-kisei.html'];
const GIFU = ['岐阜県岐阜土木事務所「冬期通行規制の予定（令和8年度）」', 'https://www.pref.gifu.lg.jp/uploaded/attachment/523250.pdf'];
const MIE477 = ['三重県「一般国道477号（旧鈴鹿スカイライン）の冬期通行止め」', 'https://www.pref.mie.lg.jp/TOPICS/m0038500161.htm'];
const MIE306 = ['三重県「一般国道306号（鞍掛峠）の冬期通行止め」', 'https://www.pref.mie.lg.jp/TOPICS/m0038300096.htm'];
const SHIGA = ['滋賀県「県管理道路の冬期通行止めについて」', 'https://www.pref.shiga.lg.jp/ha08/press-release/35445.html'];
const SAPPORO = ['札幌市南区「道道小樽定山渓線（朝里峠）の夜間通行規制」', 'https://www.city.sapporo.jp/minami/s280/15974.html'];
/** 関東の外の都市圏（DEC-039）。「初雪確認時から」のものは、ことしの三重県側の開始日に合わせた。夜だけのものは最後に時刻 [始まり, 終わり] */
export const SEASONS = {
  shutoken: SEASON,
  sendai: [
    ['県道12号 蔵王エコーライン', '県道12号', [140.5100, 38.1330], [140.4437, 38.1270], 8.9, '2026-11-04T17', '2027-04-23T11', MIYAGI],
    ['県道255号 青根蔵王線（青根〜峩々）', '県道255号', [140.5351, 38.1452], [140.5097, 38.1391], 5.6, '2026-11-04T17', '2027-04-23T11', MIYAGI],
  ],
  nagoya: [
    ['国道157号（温見峠）', '国道157号', [136.6140, 35.6300], [136.4800, 35.7600], 21.8, '2026-12-04T12', '2027-04-09T12', GIFU],
    ['国道306号（鞍掛峠）', '国道306号', [136.4640, 35.1740], [136.3620, 35.2140], 12.9, '2026-12-22T14', '2027-03-31T17', MIE306],
    ['国道477号（鈴鹿スカイライン・武平峠）', '国道477号', [136.4480, 35.0160], [136.3500, 34.9960], 17.2, '2026-12-15T15', '2027-03-31T17', MIE477],
  ],
  kansai: [
    ['国道306号（鞍掛峠）', '国道306号', [136.4640, 35.1740], [136.3620, 35.2140], 12.9, '2026-12-22T14', '2027-03-31T17', MIE306],
    ['国道477号（鈴鹿スカイライン・武平峠）', '国道477号', [136.4480, 35.0160], [136.3500, 34.9960], 17.2, '2026-12-15T15', '2027-03-31T17', MIE477],
    ['県道34号 多賀永源寺線（百済寺）', '県道34号', [136.3200, 35.1900], [136.2900, 35.1300], 8.7, '2026-12-22T14', '2027-03-31T17', SHIGA],
    ['県道139号 上石津多賀線（五僧）', '県道139号', [136.3950, 35.2500], [136.3150, 35.2350], 11.6, '2026-12-22T14', '2027-03-31T17', SHIGA],
    ['県道557号 奥琵琶湖パークウェイ（塩津側）', '県道557号', [136.1220, 35.4680], [136.1450, 35.5050], 10, '2026-12-22T14', '2027-03-31T17', SHIGA],
  ],
  sapporo: [
    ['道道1号 小樽定山渓線（朝里峠）', '道道1号', [141.0520, 43.1460], [141.1640, 42.9720], 29.6, '2026-11-02T19', '2027-04-20T07', SAPPORO, 'winter', [19, 7]],
  ],
  fukuoka: [],
};
if (import.meta.filename === process.argv[1]) {
  const index = JSON.parse(fs.readFileSync(`${DIR}/index.json`)), n = 2 ** index.z;
  const tx = (lon) => Math.floor(((lon + 180) / 360) * n), ty = (lat) => { const r = (lat * Math.PI) / 180; return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n); };
  const have = new Set(index.chunks), out = [];
  for (const [name, ref, A, B, km, from, to, [source, url], kind = 'winter', hours = null] of SEASONS[ID]) {
    const links = new Map(), nodes = new Map(), pad = 0.03;
    for (let x = tx(Math.min(A[0], B[0]) - pad); x <= tx(Math.max(A[0], B[0]) + pad); x++) for (let y = ty(Math.max(A[1], B[1]) + pad); y <= ty(Math.min(A[1], B[1]) - pad); y++) if (have.has(`${x}-${y}`)) {
      const c = readChunk(`${DIR}/c/${x}-${y}.json.gz`);
      for (const q of c.nodes) nodes.set(q.id, q);
      for (const l of c.links) links.set(l.id, l);
    }
    // 番号の合う区間を優先し、番号の抜けた区間（当てはめられなかった所）は 4 倍の長さとみて通る
    const num = ref.replace(/\D+/g, ''), own = (l) => (l.ref ?? '').startsWith(ref.slice(0, 2)) && new RegExp(`(^|\\D)${num}号`).test(l.ref);
    const adj = new Map(), on = new Set();
    for (const l of links.values()) { if (own(l)) { on.add(l.from); on.add(l.to); } for (const [a, b] of [[l.from, l.to], [l.to, l.from]]) (adj.get(a) ?? adj.set(a, []).get(a)).push([b, l]); }
    const near = (P) => { let best = null, bd = Infinity; for (const id of on) { const q = nodes.get(id), d = Math.hypot((q.lon - P[0]) * 90000, (q.lat - P[1]) * 111320); if (d < bd) { bd = d; best = id; } } return [best, bd]; };
    if (!on.size) { console.log('✗', name, 'この番号の道がない'); continue; }
    const [a, da] = near(A), [b, db] = near(B), dist = new Map([[a, 0]]), prev = new Map(), open = [a];
    const done = new Set();
    while (open.length) {
      let m = 0;
      for (let k = 1; k < open.length; k++) if (dist.get(open[k]) < dist.get(open[m])) m = k;
      const u = open.splice(m, 1)[0];
      if (u === b) break;
      if (done.has(u)) continue;
      done.add(u);
      for (const [v, l] of adj.get(u)) { const d = dist.get(u) + l.lengthM * (own(l) ? 1 : 4); if (d < (dist.get(v) ?? Infinity)) { dist.set(v, d); prev.set(v, [u, l]); open.push(v); } }
    }
    const ids = [], path = [];
    let got = 0, off = 0;
    if (dist.has(b)) for (let v = b; v !== a;) { const [u, l] = prev.get(v); ids.push(l.id); got += l.lengthM / 1000; if (!own(l)) off += l.lengthM / 1000; path.push(v); v = u; }
    // 2 つ目の端（峠・トンネルなど、はっきりしている側）から測って、発表の延長より長い分は手前を外す（人の住む側まで閉じないように）
    while (ids.length > 1 && got > km * 1.02) { const l = links.get(ids.pop()); got -= l.lengthM / 1000; path.pop(); }
    const mid = nodes.get(path[path.length >> 1] ?? a);
    console.log(got && Math.abs(got - km) / km < 0.15 ? '○' : '△', name, `発表 ${km} km・データ ${got.toFixed(1)} km（番号のない所 ${off.toFixed(1)}）・区間 ${ids.length}・端までの距離 ${Math.round(da)} m / ${Math.round(db)} m`);
    if (ids.length) out.push({ name, kind, ...(hours ? { hours } : {}), from, to, source, url, at: [Math.round(mid.lon * 1e4) / 1e4, Math.round(mid.lat * 1e4) / 1e4], ids });
  }
  fs.writeFileSync(F('closures.json'), JSON.stringify({ checkedOn: ID === 'shutoken' ? '2026-12-30' : '2026-12-31', items: out }));
  console.log(`${out.length} か所、${(fs.statSync(F('closures.json')).size / 1024).toFixed(0)} KB`);
}
