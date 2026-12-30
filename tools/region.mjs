// 道具が扱う都市圏を選ぶ（DEC-039）。環境変数 REGION に都市圏の名前（app/regions.js の id）を入れて流す。なければ関東（shutoken）。
//   例: REGION=nagoya node tools/build-metro.mjs --minutes 9
import fs from 'node:fs';
import { REGIONS } from '../app/regions.js';
import { inRing } from '../prep/enrich.js';

/** 全国の高速道路だけのデータ（tools/gen-japan-expressway.mjs）。gen-traffic.mjs を流すときに選ぶ */
const JAPAN = { id: 'japan', name: '全国の高速道路', origin: [136, 36], pref: '県' };
export const REGION = [...REGIONS, JAPAN].find((r) => r.id === (process.env.REGION ?? 'shutoken'));
if (!REGION) throw new Error(`知らない都市圏です: ${process.env.REGION}（${REGIONS.map((r) => r.id).join('・')}）`);
export const ID = REGION.id;
/** 区画（c・m）と index.json を置く所 */
export const DIR = `data/regions/${ID}`;
/** 都市圏ごとのデータ（例: F('traffic.json.gz')） */
export const F = (name) => `data/regions/${ID}-${name}`;
/** 作業用の取り置き。タイルや OSM の取り置き（/tmp/metro/gsi など）は位置で名前が決まるので、都市圏どうしで共有する */
export const TMP = ID === 'shutoken' ? '/tmp/metro' : `/tmp/metro/${ID}`;
fs.mkdirSync(TMP, { recursive: true });

/** 動画での点検に使うファイル（DEC-037・038）。関東の外は、動画の一覧とエリア分けを 1 つのファイルにまとめてある */
export const EVAL = ID === 'shutoken'
  ? { videos: 'data/eval/videos.txt', points: 'data/eval/video-points.json', areas: () => Object.fromEntries(Object.entries(JSON.parse(fs.readFileSync('data/eval/areas.json')).areas)), prefs: /^(07|08|09|1[0-5]|19|20|22)/ }
  : { videos: 'data/eval/metro-videos.txt', points: `data/eval/${ID}-video-points.json`, areas: () => Object.fromEntries(Object.entries(JSON.parse(fs.readFileSync('data/eval/metro-areas.json')).areas).filter(([, a]) => a.region === ID).map(([k, a]) => [k, a.munis])),
    prefs: { sapporo: /^01/, sendai: /^04/, nagoya: /^(21|23|24)/, kansai: /^(2[4-9]|30)/, fukuoka: /^4[01]/ }[ID] };

/** 都道・道道・府道・県道の呼び分け。関東は東京都の本土、ほかは data/regions/<id>-pref.json の形（府の範囲） */
export const prefOf = (() => {
  if (REGION.pref) return () => REGION.pref; // 全域が同じ（札幌は「道」、仙台・名古屋・福岡は「県」）
  const { word, rings } = ID === 'shutoken' ? { word: '都', rings: [JSON.parse(fs.readFileSync('data/regions/tokyo-mainland.json')).ring] } : JSON.parse(fs.readFileSync(F('pref.json')));
  return (lon, lat) => (rings.some((r) => inRing(r, lon, lat)) ? word : '県');
})();
