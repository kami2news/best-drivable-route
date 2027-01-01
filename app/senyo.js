// 関東の地図を専用マップ（kami2news/navi-map）で描く（DEC-068）。国土地理院と OpenFreeMap のサーバーを使わない。
// 画面が関東に収まっているときだけ使い、ほかの都市圏と、関東の外まで見渡すときは、今までの地図（navstyle.js）のまま
import { mapStyle } from './vendor/navi-map/style/style.mjs';
import { MINZOOM } from './vendor/navi-map/style/tokens.mjs';
import { WARDS } from './wards.js';
import { regionById } from './regions.js';

export const SENYO_URL = 'https://kami2news.github.io/navi-map';
const DATA_BBOX = [138.39, 34.60, 141.13, 37.16]; // 背景のデータがある範囲（navi-map の build.yml）
const Z = 12, key = (lon, lat) => { const r = (lat * Math.PI) / 180; return `${Math.floor(((lon + 180) / 360) * 2 ** Z)}-${Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** Z)}`; };
const inKanto = (lon, lat) => regionById('shutoken').blocks.has(key(lon, lat));

/**
 * 専用マップを使うか。境目を走るときに何度も切り替わらないよう、使い始めるのは真ん中と約 2 km まわりが範囲に入ってから、やめるのは真ん中が外に出てから
 * @param {{center:[number,number], bounds?:[number,number,number,number], zoom:number, now:boolean}} v bounds は西・南・東・北、now は今使っているか
 */
export function wantSenyo({ center: [lon, lat], bounds, zoom, now }) {
  if (zoom < 7 || !inKanto(lon, lat)) return false;
  if (bounds && (bounds[0] < DATA_BBOX[0] || bounds[1] < DATA_BBOX[1] || bounds[2] > DATA_BBOX[2] || bounds[3] > DATA_BBOX[3])) return false;
  return now || [[0.022, 0], [-0.022, 0], [0, 0.018], [0, -0.018]].every(([x, y]) => inKanto(lon + x, lat + y));
}

// この画面が自分で描くもの（経路・標識・信号・交差点名など）は、専用マップの側から外す
const OWN = new Set(['tight', 'route-case', 'route', 'oneway', 'signal', 'stop', 'crossing', 'isec', 'shield', 'route-sign', 'route-shield']);
const LINK = { roads: '<a href="https://maps.gsi.go.jp/vector/" target="_blank" rel="noopener">国土地理院</a>のデータを加工して作成', base: '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a>' };
const kinds = (...k) => ['in', ['get', 'kind'], ['literal', k]];

const IS_KU = ['==', ['slice', ['coalesce', ['get', 'name'], ''], -1], '区'];

/** 専用マップのスタイルを、この画面の層の名前に合わせて返す。own は外す層（Flutter 版は標識や信号を専用マップのまま使う） */
export function senyoStyle({ dark = false, driving = false, own = OWN }) {
  const st = mapStyle({ mode: driving ? 'drive' : 'plan', night: dark, url: SENYO_URL, ...(driving ? {} : { show: { ...MINZOOM.plan, narrow: 14 } }) }); // 狭い道を 15 まで出さないと、14 では道が切れ切れに見える
  delete st.sources.route;
  st.sources.wards = { type: 'geojson', data: { type: 'FeatureCollection', features: WARDS.map(([name, lon, lat]) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [lon, lat] }, properties: { name } })) } };
  for (const [id, s] of Object.entries(st.sources)) { if (LINK[id]) s.attribution = LINK[id]; else delete s.attribution; }
  st.layers = st.layers.filter((l) => !own.has(l.id)).flatMap((l) => {
    if (l.id === 'buildings') return [{ ...l, id: 'bldg', minzoom: 14, paint: { ...l.paint, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 14.5, 0, 15.5, 1] } },
      // 建物の高さはデータにないので、立体にするときは一律の高さで描く
      { id: 'bldg-3d', type: 'fill-extrusion', source: 'base', 'source-layer': 'buildings', minzoom: 16, paint: { 'fill-extrusion-color': l.paint['fill-color'], 'fill-extrusion-height': ['interpolate', ['linear'], ['zoom'], 16, 0, 16.6, 6], 'fill-extrusion-opacity': 0.7 } }];
    // 施設は、この画面の設定（種類ごとに出す・出さない）に合わせて 3 つに分ける
    if (l.id === 'poi') return [['poi-info', 16.8, kinds('hospital', 'police', 'townhall', 'post_office')], ['poi-parking', 18, kinds('parking')], ['poi-drive', 15.5, kinds('fuel', 'charging_station', 'convenience', 'supermarket')]].map(([id, minzoom, filter]) => ({ ...l, id, minzoom, filter }));
    // 区の名前: 広い縮尺のタイルには入っていないので、13 までは手元の位置（wards.js）で、13 からはタイルのもので出す。都の名前は近くでは要らないので出さない
    if (l.id === 'ward') { const city = ['all', l.filter, ['!', IS_KU], ['!=', ['get', 'name'], '東京都']], { 'source-layer': _, filter: __, ...rest } = l;
      return [{ ...rest, id: 'ward-wide', source: 'wards', minzoom: 10.5, maxzoom: 13 }, { ...l, filter: ['step', ['zoom'], city, 13, ['any', city, IS_KU]] }]; }
    if (l.id === 'town') return [{ ...l, filter: ['all', l.filter, ['!', IS_KU]] }];
    return [l];
  });
  return st;
}
export const senyoPoiFilter = (sets) => kinds(...(sets.includes('fuel') ? ['fuel', 'charging_station'] : []), ...(sets.includes('grocery') ? ['convenience', 'supermarket'] : []));
/** 重ねる層の書体を、専用マップが持つ書体に替える */
const FONTS = { 'Noto Sans Regular': 'BIZ UDPGothic Regular', 'Noto Sans Bold': 'BIZ UDPGothic Bold' };
export const senyoFont = (l) => (l.layout?.['text-font'] ? { ...l, layout: { ...l.layout, 'text-font': l.layout['text-font'].map((f) => FONTS[f] ?? f) } } : l);

/** 専用マップを読めるか確かめる。一覧と、3 つのデータの先頭が ms 以内に届けばよい。届かないまま待たされることもあるので、時間で区切る（DEC-070） */
export async function checkSenyo({ ms = 10000, fetchFn = fetch } = {}) {
  const ac = new AbortController();
  let timer;
  const late = new Promise((_, no) => { timer = setTimeout(() => { ac.abort(); no(new Error('専用マップの返事が来ません')); }, ms); });
  const read = async (u, headers) => { const r = await fetchFn(`${SENYO_URL}/data/${u}`, { signal: ac.signal, ...(headers ? { headers } : { cache: 'no-cache' }) }); if (!r.ok) throw new Error(`専用マップを読めません（${r.status}）`); return r; };
  const all = (async () => {
    const list = await (await read('parts.json')).json();
    await Promise.all(['base', 'roads', 'labels'].map(async (n) => (await read(`parts/${list[n].dir}/0.bin`, { range: 'bytes=0-16383' })).arrayBuffer()));
  })();
  try { await Promise.race([all, late]); } finally { clearTimeout(timer); all.catch(() => {}); }
}
