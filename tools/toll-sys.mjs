// 高速道路の区間に、料金の体系（engine/params.js の tollSystems の名前）を当てる。tools/gen-expressway.mjs と gen-japan-expressway.mjs が使う。
import { tollSysByName } from '../prep/expressway.js';

/**
 * @param w { name, ref, highway, toll, lon, lat }（lon・lat は道の真ん中）
 * @returns 体系の名前。null: 無料。undefined: 名前のない連絡路など、となりの道から決めるもの
 */
export function tollSysOf({ name, ref, highway, toll, lon, lat }) {
  if (!toll) return /_link$/.test(highway) ? undefined : null; // 有料の印がない連絡路は、となりから決める
  const n = name ?? '', motorway = /^motorway/.test(highway);
  const own = tollSysByName(n);
  if (own) return own;
  if (/首都高速/.test(n)) return 'shutoko';
  if (/アクアライン(?!連絡道)/.test(n)) return 'aqualine';
  // ---- 関東の外（DEC-039）
  if (/阪神高速/.test(n)) return 'hanshin';
  if (/名古屋高速/.test(n)) return 'nagoyaExp';
  if (/北九州(都市)?高速/.test(n)) return 'kitakyushuExp';
  if (/福岡(都市)?高速/.test(n)) return 'fukuokaExp';
  if (/第二神明/.test(n)) return 'dainiShinmei';
  if (/知多半島道路|南知多道路|知多横断道路|セントレアライン|中部国際空港連絡道路/.test(n)) return 'chita';
  if (/箕面有料/.test(n)) return 'minoh';
  // 本四の海峡部: 明石海峡大橋・大鳴門橋・瀬戸大橋（橋の長さの見当を緯度で切る）
  if (/神戸淡路鳴門/.test(n)) return (lat > 34.599 && lat < 34.6345) || (lat > 34.2315 && lat < 34.2455) ? 'honshiSea' : 'nexco';
  if (/瀬戸中央/.test(n)) return lat > 34.349 && lat < 34.448 ? 'honshiSea' : 'nexco';
  if (/瀬戸内しまなみ|西瀬戸/.test(n)) return 'nexco';
  // 近畿・中京の大都市近郊区間（国土交通省 2017 年・2021 年の料金の整理）: 名神は大津〜西宮、中国道は吹田〜西宮北、阪和道は松原〜岸和田和泉
  if (/新名神/.test(n)) return 'nexco';
  if (/名神高速/.test(n)) return lon < 135.87 ? 'nexcoUrban' : 'nexco';
  if (/中国自動車道/.test(n)) return lon > 135.21 ? 'nexcoUrban' : 'nexco';
  if (/阪和自動車道/.test(n)) return lat > 34.43 ? 'nexcoUrban' : 'nexco';
  if (/近畿自動車道|西名阪|第二京阪|京滋バイパス|第二阪奈|南阪奈|堺泉北|関西空港自動車道|京都第二外環状|名古屋第二環状|伊勢湾岸|東海環状/.test(n)) return 'nexcoUrban';
  if (/^(B|S\d|K\d|C1|C2|\d{1,2})$/.test(ref ?? '') && !n && motorway && lon > 139 && lat < 36.2) return 'shutoko';
  if (/新湘南|白糸ハイランド|箱根|芦ノ湖|伊豆|三浦縦貫|本町山中|真鶴|銚子連絡|東富士|大橋有料|西湘/.test(n)) return 'local';
  // 首都圏の大都市近郊区間（割高の単価）と普通区間の境: 東名は厚木、中央道は八王子、東関東道は成田
  if (/東名高速/.test(n) && !/新東名/.test(n)) return lon > 139.36 ? 'nexcoUrban' : 'nexco';
  if (/中央自動車道/.test(n)) return lon > 139.31 ? 'nexcoUrban' : 'nexco';
  if (/東関東/.test(n)) return lon < 140.34 ? 'nexcoUrban' : 'nexco';
  // 関越は東松山、東北道は加須、常磐道は谷田部まで（DEC-034）
  if (/関越/.test(n)) return lat < 36.03 ? 'nexcoUrban' : 'nexco';
  if (/東北自動車道/.test(n)) return lat < 36.115 ? 'nexcoUrban' : 'nexco';
  if (/常磐/.test(n)) return lat < 36.03 ? 'nexcoUrban' : 'nexco';
  if (/外環|首都圏中央連絡|京葉道路|第三京浜|横浜新道|横浜横須賀|新空港/.test(n)) return 'nexcoUrban';
  if (n) return motorway && !/播但|琵琶湖大橋|三瀬トンネル|広島高速|名古屋瀬戸|広島南道路|府中仁保|安芸府中|第二みちのく|川平|ながさき出島|指宿|関西国際空港連絡橋/.test(n) || /小田原厚木/.test(n) ? 'nexco' : 'local';
  return undefined; // 名前のない連絡路: となりから決める
}

/** 名前のない連絡路の体系を、つながる道から決める。ways の sys（undefined のもの）を書き換える。keysOf(w) は道がつながりうる点 */
export function spreadTollSys(ways, keysOf) {
  const at = new Map();
  for (const w of ways) for (const k of keysOf(w)) (at.get(k) ?? at.set(k, []).get(k)).push(w);
  const ends = (w) => { const k = keysOf(w); return [k[0], k.at(-1)]; };
  const URBAN = new Set(['shutoko', 'aqualine', 'hanshin', 'nagoyaExp', 'fukuokaExp', 'kitakyushuExp', 'honshiSea']);
  for (let n = 1; n;) {
    n = 0;
    const set = [];
    for (const w of ways) if (w.sys === undefined) {
      const around = ends(w).flatMap((k) => at.get(k) || []).map((o) => o.sys);
      if (!w.toll && around.includes(null)) { set.push([w, null]); continue; } // 無料の道につながる連絡路は無料
      const near = around.filter(Boolean);
      if (near.length) set.push([w, near.find((s) => !URBAN.has(s)) ?? near[0]]);
    }
    for (const [w, s] of set) { w.sys = s; n++; }
  }
  for (const w of ways) if (w.sys === undefined) w.sys = w.toll ? 'nexco' : null;
}
