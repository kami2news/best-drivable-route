// ナビ用の地図スタイル（DEC-018）
// もとは国土地理院「最適化ベクトルタイル」（地理院地図Vector）。地名・施設名の注記は国土地理院のスタイルをそのまま使い、
// 道路・建物・水面などの色と太さを運転向けに作り直す:
//  - 道路を主役にする（種別ごとに色を分け、縁取りを付けて太くする）
//  - 3m 未満の細い道は、ほかの道より控えめにする（この車には通りにくい道を目立たせる色は別の層で重ねる）
//  - 建物・等高線・行政界など運転に要らないものは薄くするか消す
//  - 夜（暗い配色）を用意する
//  - OpenStreetMap（OpenFreeMap のベクトルタイル）から、地図の「面」と「名前」を足す（DEC-020）:
//    緑地・公園・学校・病院・商業地などの色分け、川の名前、道路名、ガソリンスタンド・駐車場・コンビニのアイコン
//  - 建物は拡大すると立体にする（地理院の建物の種類で高さを決める。正確な高さではない）

export const GSI_VECTOR = 'https://cyberjapandata.gsi.go.jp/xyz/optimal_bvmap-v1/{z}/{x}/{y}.pbf';
// 地域の中は自分で作ったタイル（tools/gen-region-tiles.mjs、DEC-028）。道路は細かい線のまま、面は OSM の元の形
export const NAV_BBOX = [139.455, 35.425, 139.625, 35.555];
export const NAV_TILES = new URL('../data/tiles/yokohama-west/', import.meta.url).href + '{z}/{x}/{y}.pbf';
const NAV_POLY = { type: 'Polygon', coordinates: [[[NAV_BBOX[0], NAV_BBOX[1]], [NAV_BBOX[2], NAV_BBOX[1]], [NAV_BBOX[2], NAV_BBOX[3]], [NAV_BBOX[0], NAV_BBOX[3]], [NAV_BBOX[0], NAV_BBOX[1]]]] };
export const OFM_TILEJSON = 'https://tiles.openfreemap.org/planet';
export const OFM_SPRITE = 'https://tiles.openfreemap.org/sprites/ofm_f384/ofm';
export const OFM_GLYPHS = 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf';
export const FONT = ['Noto Sans Regular'], FONT_B = ['Noto Sans Bold'];
export const OFM_ATTRIBUTION = '<a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> © <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">OpenMapTiles</a> Data from <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>';
export const GSI_ATTRIBUTION = '<a href="https://maps.gsi.go.jp/vector/" target="_blank" rel="noopener">国土地理院ベクトルタイル</a>を加工';

// 駅名: 元の名前が「駅」で終わっていれば足さない（「宇都宮駅駅」になっていた。DEC-035）
const STATION_RAW = ['coalesce', ['get', 'name:ja'], ['get', 'name'], ''];
const STATION_NAME = ['case', ['==', STATION_RAW, ''], '', ['==', ['slice', STATION_RAW, ['-', ['length', STATION_RAW], 1]], '駅'], STATION_RAW, ['concat', STATION_RAW, '駅']];

const PALETTE = {
  // 昼: 純正・市販カーナビ風（高速＝緑、国道＝赤、県道＝黄、一般道＝白に縁取り、建物は輪郭つき）
  day: {
    bg: '#f3efe6', water: '#a9d2f0', waterLine: '#7fb6e2', bldg: '#e4ddd0', bldgLine: '#bfb39c', rail: '#3d3d3d', railBg: '#ffffff',
    highway: '#2f9a4e', highwayCase: '#1d6b34', national: '#e4572e', nationalCase: '#a8381a', pref: '#f6c945', prefCase: '#b98c12',
    wide: '#ffffff', wideCase: '#8f8a80', normal: '#ffffff', normalCase: '#a7a197', narrow: '#ffffff', narrowCase: '#c2bcb1',
    text: '#2b2a28', halo: '#ffffff', adm: '#b4aec6',
    wood: '#cfe5bf', grass: '#d9ecc8', park: '#bfe1a8', school: '#f6e3c8', hospital: '#f7d9dc', retail: '#f4dccb', industrial: '#e3dfe8', cemetery: '#d6e2cc', pitch: '#c9e6b5', farm: '#e6ecd0', parking: '#ebe7df',
    bldg3d: '#ebe5d8', bldg3dTall: '#e2dbcc', roadName: '#3a3936', poiText: '#4a4845', placeText: '#5e5a54', stationText: '#16397a',
  },
  // 夜: 紺の地に、沈めた色の道路。経路線（明るい黄土色）との明暗差を 3:1 以上にする（DEC-035。前は 1.07〜1.44 で経路が道に埋もれていた）
  night: {
    bg: '#101b2e', water: '#1b3a5e', waterLine: '#25507d', bldg: '#1c2a42', bldgLine: '#2a3b58', rail: '#8b95a8', railBg: '#101b2e',
    highway: '#48745b', highwayCase: '#101b2e', national: '#94573f', nationalCase: '#101b2e', pref: '#806d3c', prefCase: '#101b2e',
    wide: '#6c6c68', wideCase: '#101b2e', normal: '#696965', normalCase: '#101b2e', narrow: '#4b4b48', narrowCase: '#101b2e',
    text: '#eef2f8', halo: '#0b1322', adm: '#55506a',
    wood: '#15283a', grass: '#172a3b', park: '#16303a', school: '#232a3c', hospital: '#2c2534', retail: '#2a2836', industrial: '#1e2538', cemetery: '#1a2a35', pitch: '#17303a', farm: '#162836', parking: '#18243a',
    bldg3d: '#22324d', bldg3dTall: '#2a3b5a', roadName: '#dfe6f2', poiText: '#c9d2e0', placeText: '#aeb8c8', stationText: '#a8c8ff',
  },
};

// 道路の分類（地理院の属性 vt_rdctg・vt_rnkwidth・vt_motorway）
const ROAD_KIND = ['case',
  ['any', ['==', ['get', 'vt_rdctg'], '高速自動車国道等'], ['==', ['get', 'vt_motorway'], 1]], 'highway',
  ['==', ['get', 'vt_rdctg'], '国道'], 'national',
  ['in', ['get', 'vt_rdctg'], ['literal', ['都道府県道', '主要道路']]], 'pref',
  ['in', ['get', 'vt_rnkwidth'], ['literal', ['13m-19.5m未満', '19.5m以上', '5.5m-13m未満']]], 'wide',
  ['==', ['get', 'vt_rnkwidth'], '3m-5.5m未満'], 'normal',
  'narrow'];
// 徒歩道・庭園路・石段（vt_code 2721〜2734）は車の地図には出さない
const DRIVABLE = ['!', ['in', ['get', 'vt_code'], ['literal', [2721, 2722, 2723, 2724, 2731, 2732, 2733, 2734]]]];

const zw = (base) => ['interpolate', ['exponential', 1.6], ['zoom'], 10, base * 0.3, 13, base * 0.95, 15, base * 2.0, 17, base * 4.6, 19, base * 12];
const WIDTH = { highway: 4.2, national: 3.8, pref: 3.2, wide: 2.6, normal: 1.8, narrow: 1.0 };
const ORDER = ['narrow', 'normal', 'wide', 'pref', 'national', 'highway'];
const INFO_CLASSES = ['bank', 'hospital', 'doctors', 'dentist', 'pharmacy', 'school', 'college', 'post', 'police', 'fire_station', 'town_hall', 'library',
  'restaurant', 'fast_food', 'cafe', 'bakery', 'shop', 'clothing_store', 'hairdresser', 'laundry', 'place_of_worship', 'lodging', 'car', 'museum', 'cinema'];

// 運転に要らない地図記号（畑・果樹園などの植生記号、標高点、砂礫地・雨裂、水面標高、滝）は出さない
const CLUTTER = [8103, 8105, 7101, 7102, 7103, 7201, 7221, 7601, 7621, 7701, 5801];
const NOT_CLUTTER = ['!', ['in', ['get', 'vt_code'], ['literal', CLUTTER]]];
/** 注記の層の filter（["step", ["zoom"], 条件, 16, 条件, 17, 条件] の形）の各条件に「記号を除く」を足す */
function withoutClutter(f) {
  if (!Array.isArray(f)) return f;
  if (f[0] === 'step') return f.map((x, i) => (i >= 2 && i % 2 === 0 ? ['all', x, NOT_CLUTTER] : x));
  return ['all', f, NOT_CLUTTER];
}

/**
 * @param {{dark?:boolean, anno:{glyphs:string, sprite:string, layers:object[]}}} opt
 */
export function navStyle({ dark = false, anno }) {
  const P = dark ? PALETTE.night : PALETTE.day;
  // src: 'g'＝地理院（地域の外、と地域の中の 13 未満）、'n'＝自前のタイル（地域の中の 13 以上）
  const road = (kind, casing, src = 'g') => {
    const g = src === 'g';
    const minz = kind === 'narrow' ? 14.5 : kind === 'normal' ? 12.5 : kind === 'wide' ? 10.5 : 4;
    return {
      id: `${g ? 'road' : 'nroad'}-${kind}${casing ? '-case' : ''}`, type: 'line',
      ...(g ? { source: 'v', 'source-layer': 'RdCL', filter: ['all', DRIVABLE, ['==', ROAD_KIND, kind], ['any', ['<', ['zoom'], 13], ['!', ['within', NAV_POLY]]]] }
        : { source: 'n', 'source-layer': 'roads', filter: ['==', ['get', 'cls'], kind] }),
      minzoom: g ? minz : Math.max(13, minz),
      layout: { 'line-cap': 'round', 'line-join': 'round', 'line-sort-key': g ? ['get', 'vt_lvorder'] : ['get', 'w'] },
      paint: casing
        ? { 'line-color': P[`${kind}Case`], 'line-width': zw(WIDTH[kind] + 1.1) }
        : { 'line-color': P[kind], 'line-width': zw(WIDTH[kind]) },
    };
  };
  const annoLayers = anno.layers.map((l) => {
    const paint = { ...(l.paint || {}) };
    if (l.layout?.['text-field'] !== undefined || 'text-color' in paint) {
      // 道路番号の白抜き文字はそのまま、それ以外の文字は昼・夜の文字色にそろえる
      if (l.id !== '注記道路番号') paint['text-color'] = P.text;
      paint['text-halo-color'] = P.halo;
      paint['text-halo-width'] = 1.6;
    }
    if (dark) paint['icon-opacity'] = 0.8;
    // 地理院の施設記号は、拡大すると 1.5 倍の黒い大きな記号になり目立ちすぎるため、小さく淡くする（docs/map-elements-research.md）
    let layout = l.layout;
    if (l.id.startsWith('注記シンボル付きソート順')) {
      layout = JSON.parse(JSON.stringify(l.layout).replace('["*",1.5,["var","size"]]', '["*",0.85,["var","size"]]'));
      paint['icon-opacity'] = dark ? 0.55 : 0.6;
    }
    return { ...l, layout, source: 'v', paint, filter: withoutClutter(l.filter) };
  });
  return {
    version: 8,
    name: dark ? 'ナビ用（夜）' : 'ナビ用（昼）',
    glyphs: OFM_GLYPHS,
    sprite: OFM_SPRITE,
    sources: {
      v: { type: 'vector', tiles: [GSI_VECTOR], minzoom: 4, maxzoom: 16, attribution: GSI_ATTRIBUTION },
      o: { type: 'vector', url: OFM_TILEJSON, attribution: OFM_ATTRIBUTION },
      n: { type: 'vector', tiles: [NAV_TILES], minzoom: 13, maxzoom: 16, bounds: NAV_BBOX },
    },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': P.bg } },
      // ---- 面（OpenStreetMap）: 緑と土地の使い方
      { id: 'lc-wood', type: 'fill', source: 'o', 'source-layer': 'landcover', filter: ['==', ['get', 'class'], 'wood'], paint: { 'fill-color': P.wood, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 14, 1, 17, 0.55] } },
      { id: 'lc-grass', type: 'fill', source: 'o', 'source-layer': 'landcover', filter: ['in', ['get', 'class'], ['literal', ['grass', 'farmland']]], paint: { 'fill-color': P.grass, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 14, 1, 17, 0.5] } },
      { id: 'lu', type: 'fill', source: 'o', 'source-layer': 'landuse', minzoom: 11,
        filter: ['in', ['get', 'class'], ['literal', ['school', 'college', 'university', 'kindergarten', 'hospital', 'retail', 'commercial', 'industrial', 'cemetery', 'pitch', 'stadium', 'playground']]],
        paint: { 'fill-color': ['match', ['get', 'class'], ['school', 'college', 'university', 'kindergarten'], P.school, 'hospital', P.hospital, ['retail', 'commercial'], P.retail, 'industrial', P.industrial, 'cemetery', P.cemetery, P.pitch], } },
      { id: 'park', type: 'fill', source: 'o', 'source-layer': 'park', paint: { 'fill-color': P.park } },
      // 地域の中の面（OSM の元の形。OpenFreeMap の面より細かい）
      { id: 'n-area', type: 'fill', source: 'n', 'source-layer': 'area', minzoom: 13, filter: ['!=', ['get', 'cls'], 'water'],
        paint: { 'fill-color': ['match', ['get', 'cls'], 'wood', P.wood, 'park', P.park, 'pitch', P.pitch, 'school', P.school, 'hospital', P.hospital, 'retail', P.retail,
          'industrial', P.industrial, 'cemetery', P.cemetery, 'farm', P.farm, 'parking', P.parking, P.grass], 'fill-antialias': true } },
      { id: 'n-water', type: 'fill', source: 'n', 'source-layer': 'area', minzoom: 13, filter: ['==', ['get', 'cls'], 'water'], paint: { 'fill-color': P.water } },
      { id: 'water', type: 'fill', source: 'v', 'source-layer': 'WA', paint: { 'fill-color': P.water } },
      { id: 'water-line', type: 'line', source: 'v', 'source-layer': 'WL', paint: { 'line-color': P.waterLine, 'line-width': 1 } },
      { id: 'river', type: 'line', source: 'v', 'source-layer': 'RvrCL', minzoom: 12, paint: { 'line-color': P.water, 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 1, 17, 4] } },
      { id: 'adm', type: 'line', source: 'v', 'source-layer': 'AdmBdry', maxzoom: 14, paint: { 'line-color': P.adm, 'line-width': 1, 'line-dasharray': [4, 3] } },
      { id: 'bldg', type: 'fill', source: 'v', 'source-layer': 'BldA', minzoom: 14, maxzoom: 16, paint: { 'fill-color': P.bldg, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 14, 0, 15, 1] } },
      { id: 'bldg-line', type: 'line', source: 'v', 'source-layer': 'BldA', minzoom: 15.5, paint: { 'line-color': P.bldgLine, 'line-width': ['interpolate', ['linear'], ['zoom'], 15.5, 0.5, 18, 1.2] } },
      { id: 'rail-bg', type: 'line', source: 'v', 'source-layer': 'RailCL', minzoom: 10, filter: ['!', ['in', ['get', 'vt_railstate'], ['literal', ['トンネル', '地下', '雪覆い']]]],
        paint: { 'line-color': P.rail, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 1.5, 14, 3.5, 17, 7] } },
      { id: 'rail', type: 'line', source: 'v', 'source-layer': 'RailCL', minzoom: 13, filter: ['!', ['in', ['get', 'vt_railstate'], ['literal', ['トンネル', '地下', '雪覆い']]]],
        paint: { 'line-color': P.railBg, 'line-width': ['interpolate', ['linear'], ['zoom'], 13, 1.2, 14, 2, 17, 4.6], 'line-dasharray': [5, 5] } },
      ...ORDER.flatMap((k) => [road(k, true), road(k, true, 'n')]),
      ...ORDER.flatMap((k) => [road(k, false), road(k, false, 'n')]),
      // ---- 建物の立体（地理院の建物の種類から高さを仮に決める: 堅ろう 12 m、高層 30 m、そのほか 6 m）
      { id: 'bldg-3d', type: 'fill-extrusion', source: 'v', 'source-layer': 'BldA', minzoom: 16,
        paint: {
          'fill-extrusion-color': ['match', ['get', 'vt_code'], [3102, 3103, 3112], P.bldg3dTall, P.bldg3d],
          'fill-extrusion-height': ['interpolate', ['linear'], ['zoom'], 16, 0, 16.6, ['match', ['get', 'vt_code'], 3103, 24, [3102, 3112], 9, 4.5]],
          'fill-extrusion-opacity': 0.7,
        } },
      // ---- 名前（OpenStreetMap）: 道路名・川の名前
      { id: 'road-name', type: 'symbol', source: 'o', 'source-layer': 'transportation_name', minzoom: 14,
        filter: ['all', ['has', 'name'], ['in', ['get', 'class'], ['literal', ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor']]], ['!=', ['get', 'subclass'], 'junction']],
        layout: { 'symbol-placement': 'line', 'text-field': ['coalesce', ['get', 'name:ja'], ['get', 'name']], 'text-font': FONT,
          'text-size': ['interpolate', ['linear'], ['zoom'], 14, 11, 18, 15], 'text-max-angle': 30, 'symbol-spacing': 320, 'text-padding': 4 },
        paint: { 'text-color': P.roadName, 'text-halo-color': P.halo, 'text-halo-width': 2 } },
      { id: 'water-name', type: 'symbol', source: 'o', 'source-layer': 'waterway', minzoom: 14, filter: ['all', ['has', 'name'], ['==', ['get', 'class'], 'river']],
        layout: { 'symbol-placement': 'line', 'text-field': ['get', 'name'], 'text-font': FONT, 'text-size': 11, 'symbol-spacing': 400 },
        paint: { 'text-color': dark ? '#7aa6d6' : '#3f6fa3', 'text-halo-color': P.halo, 'text-halo-width': 1.5 } },
      // ---- 地名・駅・道路番号（DEC-024: 地理院の地形図風の注記をやめ、カーナビ向けに作り直す）
      { id: 'label-quarter', type: 'symbol', source: 'o', 'source-layer': 'place', minzoom: 13.5, filter: ['in', ['get', 'class'], ['literal', ['quarter', 'neighbourhood']]],
        layout: { 'text-field': ['coalesce', ['get', 'name:ja'], ['get', 'name']], 'text-font': FONT, 'text-size': ['interpolate', ['linear'], ['zoom'], 13.5, 11.5, 17, 14], 'text-padding': 8, 'text-letter-spacing': 0.05 },
        paint: { 'text-color': P.placeText, 'text-halo-color': P.halo, 'text-halo-width': 1.8 } },
      { id: 'label-suburb', type: 'symbol', source: 'o', 'source-layer': 'place', minzoom: 9, maxzoom: 14.5, filter: ['in', ['get', 'class'], ['literal', ['suburb', 'city', 'town']]],
        layout: { 'text-field': ['coalesce', ['get', 'name:ja'], ['get', 'name']], 'text-font': FONT_B, 'text-size': ['interpolate', ['linear'], ['zoom'], 9, 13, 13, 17], 'text-letter-spacing': 0.15 },
        paint: { 'text-color': P.text, 'text-halo-color': P.halo, 'text-halo-width': 2, 'text-opacity': ['interpolate', ['linear'], ['zoom'], 13.5, 1, 14.5, 0] } },
      { id: 'road-shield', type: 'symbol', source: 'o', 'source-layer': 'transportation_name', minzoom: 11,
        filter: ['all', ['has', 'ref'], ['<=', ['get', 'ref_length'], 4], ['in', ['get', 'class'], ['literal', ['motorway', 'trunk', 'primary', 'secondary']]]],
        layout: { 'symbol-placement': 'line', 'symbol-spacing': 420, 'icon-image': ['match', ['get', 'class'], ['motorway'], 'nav-shield-e', ['secondary'], 'nav-shield-p', 'nav-shield'],
          'icon-text-fit': 'both', 'icon-text-fit-padding': [2, 5, 2, 5], 'icon-rotation-alignment': 'viewport', 'text-rotation-alignment': 'viewport',
          'text-field': ['get', 'ref'], 'text-font': FONT_B, 'text-size': 11, 'text-padding': 30 },
        paint: { 'text-color': '#ffffff' } },
      { id: 'station', type: 'symbol', source: 'o', 'source-layer': 'poi', minzoom: 12, filter: ['all', ['==', ['get', 'class'], 'railway'], ['==', ['get', 'subclass'], 'station']],
        layout: { 'icon-image': 'railway', 'icon-size': 1, 'text-field': STATION_NAME, 'text-font': FONT_B,
          'text-size': ['interpolate', ['linear'], ['zoom'], 12, 12, 16, 15], 'text-anchor': 'top', 'text-offset': [0, 0.8], 'text-optional': true, 'icon-allow-overlap': false },
        paint: { 'text-color': P.stationText, 'text-halo-color': P.halo, 'text-halo-width': 2 } },
      // ---- 運転に役立つ施設のアイコン（OpenStreetMap）: ガソリンスタンド・駐車場・コンビニ・スーパー
      { id: 'poi-drive', type: 'symbol', source: 'o', 'source-layer': 'poi', minzoom: 15,
        filter: ['any', ['==', ['get', 'class'], 'fuel'], ['in', ['get', 'subclass'], ['literal', ['convenience', 'supermarket']]]],
        layout: { 'icon-image': ['match', ['get', 'class'], 'fuel', 'fuel', 'parking', 'parking', 'grocery'], 'icon-size': 0.9,
          'text-field': ['step', ['zoom'], '', 16.5, ['get', 'name']], 'text-font': FONT, 'text-size': 11, 'text-anchor': 'top', 'text-offset': [0, 0.9], 'text-optional': true, 'icon-padding': 6 },
        paint: { 'text-color': P.poiText, 'text-halo-color': P.halo, 'text-halo-width': 1.5, 'icon-opacity': dark ? 0.85 : 1 } },
      // 純正ナビのように、拡大したら身の回りの施設を記号で出す（17.2 以上で名前も）
      { id: 'poi-info', type: 'symbol', source: 'o', 'source-layer': 'poi', minzoom: 16.8,
        filter: ['all', ['in', ['get', 'class'], ['literal', INFO_CLASSES]], ['<=', ['get', 'rank'], 20]],
        layout: { 'icon-image': ['get', 'class'], 'icon-size': 0.85, 'icon-padding': 4,
          'text-field': ['step', ['zoom'], '', 17.2, ['coalesce', ['get', 'name:ja'], ['get', 'name']]], 'text-font': FONT, 'text-size': 10.5,
          'text-anchor': 'top', 'text-offset': [0, 0.8], 'text-optional': true, 'text-max-width': 8 },
        paint: { 'text-color': P.poiText, 'text-halo-color': P.halo, 'text-halo-width': 1.5, 'icon-opacity': dark ? 0.85 : 1 } },
      // 駐車場は小さな月極まで載っていて地図が埋まるため、名前のあるものを 18 以上でだけ出す
      { id: 'poi-parking', type: 'symbol', source: 'o', 'source-layer': 'poi', minzoom: 18, filter: ['all', ['==', ['get', 'class'], 'parking'], ['has', 'name']],
        layout: { 'icon-image': 'parking', 'icon-size': 0.8, 'text-field': ['get', 'name'], 'text-font': FONT, 'text-size': 10, 'text-anchor': 'top', 'text-offset': [0, 0.9], 'text-optional': true, 'icon-padding': 8 },
        paint: { 'text-color': P.poiText, 'text-halo-color': P.halo, 'text-halo-width': 1.5 } },
    ],
  };
}

/** 日の出・日の入りを細かく求めず、18 時〜6 時を夜とする */
export const isNight = (d = new Date()) => d.getHours() >= 18 || d.getHours() < 6;
