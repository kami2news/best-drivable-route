// 混雑の遅れ（DEC-033）。国土交通省「令和 3 年度 全国道路・街路交通情勢調査 一般交通量調査」の旅行速度（平日・昼間と朝夕）と、
// 空いているときの見積もり（規制速度・幅・カーブ・信号）の差を「1 km あたりの遅れ（秒）」にした表を、区間に重ねる。
// 表は tools/gen-traffic.mjs が作る。区画ファイルは書き換えない。
//  - 路線の番号（国道 357 号・県道 45 号など）と市区町村ごと。調べた路線が見つからない国道・県道は、その市区町村の平均
//  - 広い市道は、その市区町村の県道の平均。住宅地の道はその半分（調査がないので仮の値。幹線だけ遅らせると、朝夕に生活道路の抜け道ばかり選ぶため）
//  - 上り・下りの平均で、事故・行事・季節の混雑は入っていない

export const TRAFFIC_PERIODS = Object.freeze({ free: '空いている（早朝・夜）', day: '平日の昼間', peak: '平日の朝夕（混む時間）' });

/** 高速道路の名前の対応（調査の路線名と OpenStreetMap の名前の両方に当てはまる言葉。上から順に見る） */
const EXPRESSWAYS = [
  /新東名/, /東名高速/, /富士吉田線|^中央自動車道/, /東京外環/, /新空港/, /富津館山/, /東関東/, /館山自動車道/, /常磐/, /関越/, /東北(縦貫)?自動車道/, /都心環状/, /八重洲/, /羽田線/, /台場線/, /上野線/, /横羽線/, /三ツ沢線/,
  /中央環状線/, /川口線/, /狩場線/, /大黒線/, /晴海線/, /神奈川6号川崎線/, /北西線/, /横浜北線/, /目黒線/, /渋谷線/, /新宿線/, /池袋線/, /湾岸線/, /三郷線/, /向島線/, /小松川線/, /深川線/,
  /横浜新道/, /新湘南/, /箱根新道/, /西湘/, /東金道路/, /銚子連絡/, /真鶴道路/, /京葉道路/, /保土ヶ谷/, /横浜横須賀/, /小田原厚木/, /アクアライン連絡|アクア連絡/, /アクアライン/, /第三京浜/, /圏央道|首都圏中央連絡|468号/, /三浦縦貫/,
];
export const expresswayKey = (name) => { const s = (name ?? '').normalize('NFKC'), i = EXPRESSWAYS.findIndex((re) => re.test(s)); return i < 0 ? null : `e${i}`; };

const CLASS_KEY = { national: '*n', prefectural: '*p', major_local: '*p', municipal: '*p', residential: '*p' };
/** 住宅地の道に足す割合（仮の値）。抜け道も、幹線へ出る所・横切る所で待つ */
export const RESIDENTIAL_SHARE = 0.5;

/** 区間に当てはまる表の見出し（細かい順） */
export function trafficKeys(link) {
  if (link.roadClass === 'expressway' || link.roadClass === 'motorway') { const k = link.ramp ? null : expresswayKey(link.name); return k ? [k] : []; }
  const cls = CLASS_KEY[link.roadClass];
  if (!cls) return [];
  const nums = link.roadClass === 'municipal' || link.roadClass === 'residential' ? [] : [...`${link.ref ?? ''}`.normalize('NFKC').matchAll(/(\d+)号/g)].map((m) => (/国道/.test(link.ref) ? 'n' : 'p') + Number(m[1]));
  return [...nums, cls];
}

/** 区間の真ん中がかかる区画の名前（表は区画ごとに持つ） */
export function trafficCell(a, b, origin, z) {
  const lon = origin[0] + (a.x + b.x) / 2 / (111320 * Math.cos((origin[1] * Math.PI) / 180)), lat = origin[1] + (a.y + b.y) / 2 / 111320, r = (lat * Math.PI) / 180, n = 2 ** z;
  return `${Math.floor(((lon + 180) / 360) * n)}-${Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n)}`;
}

/** 時間帯に合わせて、区間に混雑の遅れ（trafficS、秒）を付ける。free のときは外す。付けた区間の数を返す */
export function applyTraffic(area, origin, table, period = 'free') {
  const col = { day: 0, peak: 1 }[period];
  let n = 0;
  const nodes = area._nodeById ??= new Map(area.nodes.map((nd) => [nd.id, nd]));
  for (const l of area.links) {
    if (l.trafficS !== undefined) delete l.trafficS;
    if (col === undefined || !table) continue;
    const keys = trafficKeys(l);
    if (!keys.length) continue;
    const cell = table.cells[trafficCell(nodes.get(l.from), nodes.get(l.to), origin, table.z)];
    const k = cell && keys.find((x) => cell[x] !== undefined);
    const s = k ? Math.round((table.groups[cell[k]][col] * (l.roadClass === 'residential' ? RESIDENTIAL_SHARE : 1) * l.lengthM) / 100) / 10 : 0;
    if (s > 0) { l.trafficS = s; n++; }
  }
  return n;
}

/**
 * 時刻の時間帯。調査に合わせて平日の 7〜9 時・17〜19 時を朝夕、9〜17 時を昼間とみる。
 * 土日は調査がない。日中（9〜19 時）は平日の昼間とみる。前は「空いている」としていたが、根拠にした環七の動画（110 分）は信号待ちを切った長さで、
 * 投稿者の書いた実際の時間は約 3 時間（平日の昼間の見積もり 149 分・朝夕 198 分）だった（DEC-037）
 */
export function periodAt(date) {
  const h = date.getHours(), wd = date.getDay();
  if (wd === 0 || wd === 6) return h >= 9 && h < 19 ? 'day' : 'free';
  return (h >= 7 && h < 9) || (h >= 17 && h < 19) ? 'peak' : h >= 9 && h < 17 ? 'day' : 'free';
}
