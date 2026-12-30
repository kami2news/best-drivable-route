// 都市圏の範囲（作る区画 z12 の一覧）を、市区町村の名前から作る（DEC-039。関東は tools/metro-area.mjs）
// 使い方: node tools/region-area.mjs <muni.json> [府の境界の Overpass JSON（関西だけ）]
//   → data/regions/<id>-blocks.json、data/regions/coverage.js（アプリが読む範囲の一覧）、data/regions/kansai-pref.json
//   muni.json は国土数値情報 行政区域を加工した GeoJSON（tools/gen-traffic.mjs と同じもの）
import fs from 'node:fs';
import { REGIONS } from '../app/regions.js';
import { inRing } from '../prep/enrich.js';

/** 都道府県 → 市区町村（null は全域）。都市圏どうしが隣り合う所（三重・滋賀・奈良）は、一般道でもつながるようにすき間を作らない */
const MUNIS = {
  sapporo: { 北海道: '札幌市 小樽市 江別市 千歳市 恵庭市 北広島市 石狩市 当別町 新篠津村 南幌町 長沼町 苫小牧市 岩見沢市 余市町 仁木町 由仁町 栗山町 安平町' },
  sendai: { 宮城県: '仙台市 塩竈市 名取市 多賀城市 岩沼市 亘理町 山元町 松島町 七ヶ浜町 利府町 大和町 大郷町 富谷市 大衡村 石巻市 東松島市 大崎市 美里町 涌谷町 柴田町 大河原町 村田町 川崎町 蔵王町 白石市 角田市' },
  nagoya: { 愛知県: null, 岐阜県: '岐阜市 大垣市 多治見市 関市 羽島市 美濃加茂市 土岐市 瑞浪市 各務原市 可児市 瑞穂市 本巣市 海津市 岐南町 笠松町 養老町 垂井町 関ケ原町 神戸町 輪之内町 安八町 池田町 大野町 北方町 坂祝町 富加町 川辺町 御嵩町 美濃市 恵那市 中津川市', 三重県: '津市 四日市市 桑名市 鈴鹿市 亀山市 いなべ市 木曽岬町 東員町 菰野町 朝日町 川越町 伊賀市 名張市 松阪市' },
  kansai: { 大阪府: null, 京都府: '京都市 宇治市 亀岡市 城陽市 向日市 長岡京市 八幡市 京田辺市 木津川市 大山崎町 久御山町 井手町 宇治田原町 笠置町 和束町 精華町 南山城村', 兵庫県: '神戸市 尼崎市 西宮市 芦屋市 伊丹市 宝塚市 川西市 三田市 猪名川町 明石市 加古川市 高砂市 稲美町 播磨町 姫路市 三木市 小野市 加西市 加東市 太子町 福崎町 淡路市 洲本市 南あわじ市', 奈良県: '奈良市 大和高田市 大和郡山市 天理市 橿原市 桜井市 御所市 生駒市 香芝市 葛城市 宇陀市 五條市 山添村 平群町 三郷町 斑鳩町 安堵町 川西町 三宅町 田原本町 高取町 明日香村 上牧町 王寺町 広陵町 河合町 吉野町 大淀町 下市町', 滋賀県: '大津市 彦根市 近江八幡市 草津市 守山市 栗東市 甲賀市 野洲市 湖南市 東近江市 米原市 日野町 竜王町 愛荘町 豊郷町 甲良町 多賀町 長浜市', 和歌山県: '和歌山市 海南市 橋本市 岩出市 紀の川市 かつらぎ町 九度山町' },
  fukuoka: { 福岡県: null, 佐賀県: '佐賀市 鳥栖市 神埼市 基山町 上峰町 みやき町 吉野ヶ里町 小城市' },
};
const Z = 12;
const tx = (lon) => Math.floor(((lon + 180) / 360) * 2 ** Z);
const ty = (lat) => { const r = (lat * Math.PI) / 180; return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** Z); };
const lonOf = (x) => (x / 2 ** Z) * 360 - 180, latOf = (y) => (180 / Math.PI) * Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** Z)));
const r5 = (v) => Math.round(v * 1e5) / 1e5;

const feats = JSON.parse(fs.readFileSync(process.argv[2])).features.filter((f) => f.geometry);
for (const [id, spec] of Object.entries(MUNIS)) {
  const want = new Set(Object.entries(spec).flatMap(([p, l]) => (l ? l.split(' ').map((n) => p + n) : [])));
  const blocks = new Set();
  let b = [180, 90, -180, -90];
  for (const f of feats) {
    const { N03_001: p, N03_003: c, N03_004: n } = f.properties;
    if (!(p in spec)) continue;
    if (spec[p]) { const k = [c, n].map((v) => p + v).find((v) => spec[p].split(' ').some((m) => p + m === v)); if (!k) continue; want.delete(k); }
    for (const poly of f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates) {
      const ring = poly[0], xs = ring.map((q) => q[0]), ys = ring.map((q) => q[1]);
      const q = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
      b = [Math.min(b[0], q[0]), Math.min(b[1], q[1]), Math.max(b[2], q[2]), Math.max(b[3], q[3])];
      for (const [x, y] of ring) blocks.add(`${tx(x)}-${ty(y)}`);
      for (let x = tx(q[0]); x <= tx(q[2]); x++) for (let y = ty(q[3]); y <= ty(q[1]); y++) {
        // 区画の中の 5×5 点のどれかが市区町村の中にあれば作る
        for (let i = 0; i < 25 && !blocks.has(`${x}-${y}`); i++) if (inRing(ring, lonOf(x + (i % 5) / 4), latOf(y + Math.floor(i / 5) / 4))) blocks.add(`${x}-${y}`);
      }
    }
  }
  if (want.size) throw new Error(`${id}: 見つからない市区町村 ${[...want].join('・')}`);
  const list = [...blocks].map((k) => k.split('-').map(Number)).sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  fs.writeFileSync(`data/regions/${id}-blocks.json`, JSON.stringify({ z: Z, bbox: b.map(r5), blocks: list, source: '国土数値情報（行政区域）を加工' }) + '\n');
  console.log(id, `区画 ${list.length}`, b.map(r5).join(', '));
}

// 府の範囲（府道・県道の呼び分け）。1.5e-3 度（約 150 m）より細かい折れは省く
if (process.argv[3]) {
  const rings = [];
  for (const rel of JSON.parse(fs.readFileSync(process.argv[3])).elements.filter((e) => ['JP-26', 'JP-27'].includes(e.tags?.['ISO3166-2']))) {
    const segs = rel.members.filter((m) => m.type === 'way' && m.role === 'outer' && m.geometry).map((m) => m.geometry.map((p) => [p.lon, p.lat])), k = (p) => p.join();
    while (segs.length) {
      let r = segs.shift();
      for (let grew = true; grew && k(r[0]) !== k(r.at(-1));) {
        grew = false;
        for (let i = 0; i < segs.length; i++) {
          const s = segs[i], e = k(r.at(-1));
          if (k(s[0]) === e) r = r.concat(s.slice(1)); else if (k(s.at(-1)) === e) r = r.concat([...s].reverse().slice(1)); else continue;
          segs.splice(i, 1); grew = true; break;
        }
      }
      const thin = [r[0]];
      for (const p of r) if (Math.hypot(p[0] - thin.at(-1)[0], p[1] - thin.at(-1)[1]) > 1.5e-3) thin.push(p);
      if (thin.length > 60) rings.push(thin.map((p) => p.map(r5)));
    }
  }
  fs.writeFileSync('data/regions/kansai-pref.json', JSON.stringify({ word: '府', rings, source: '© OpenStreetMap contributors（ODbL）' }) + '\n');
  console.log('府の輪', rings.length, rings.map((r) => r.length).join('・'));
}

// アプリが読む範囲の一覧。区画のデータ（index.json）ができている都市圏だけ ready にする
const cov = {};
for (const { id } of REGIONS) {
  const f = `data/regions/${id}-blocks.json`;
  if (!fs.existsSync(f)) continue;
  const B = JSON.parse(fs.readFileSync(f)), col = new Map();
  for (const [x, y] of B.blocks) (col.get(x) ?? col.set(x, []).get(x)).push(y);
  const s = [...col].map(([x, ys]) => { const out = []; for (const y of ys.sort((a, c) => a - c)) { const l = out.at(-1); if (l && l[1] === y - 1) l[1] = y; else out.push([y, y]); } return `${x}:${out.map(([a, c]) => (a === c ? a : `${a}-${c}`)).join(',')}`; }).join(';');
  const ix = `data/regions/${id}/index.json`, i = fs.existsSync(ix) ? JSON.parse(fs.readFileSync(ix)) : null;
  cov[id] = { bbox: B.bbox, ready: !!i && i.blocksDone === i.blocksTotal && fs.existsSync(`data/regions/${id}-expressway.json.gz`), blocks: s };
}
fs.writeFileSync('data/regions/coverage.js', `// tools/region-area.mjs が作る（都市圏の範囲。区画は z12 の「x:y の範囲」）\nexport const COVERAGE = ${JSON.stringify(cov, null, 1)};\n`);
console.log('coverage.js', Object.entries(cov).map(([k, v]) => `${k}${v.ready ? '○' : '…'}`).join(' '));
