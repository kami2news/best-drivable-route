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
export const OFM_TILEJSON = 'https://tiles.openfreemap.org/planet';
export const OFM_SPRITE = 'https://tiles.openfreemap.org/sprites/ofm_f384/ofm';
export const OFM_GLYPHS = 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf';
export const FONT = ['Noto Sans Regular'], FONT_B = ['Noto Sans Bold'];
export const OFM_ATTRIBUTION = '<a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> © <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">OpenMapTiles</a> Data from <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>';
export const GSI_ATTRIBUTION = '<a href="https://maps.gsi.go.jp/vector/" target="_blank" rel="noopener">国土地理院ベクトルタイル</a>を加工';

const PALETTE = {
  day: {
    bg: '#eeebe5', water: '#bcd6ee', waterLine: '#9cc0e3', bldg: '#dedad1', bldgLine: '#d2cdc2', rail: '#8f8b85', railBg: '#f7f5f1',
    highway: '#f0a050', highwayCase: '#b8691f', national: '#ffd36b', nationalCase: '#c79a2d', pref: '#fff3bf', prefCase: '#cdb066',
    wide: '#ffffff', wideCase: '#b0a99b', normal: '#ffffff', normalCase: '#c2bcb0', narrow: '#ffffff', narrowCase: '#d3cec4',
    text: '#3b3a39', halo: '#ffffff', adm: '#b4aec6',
    wood: '#cfe3bd', grass: '#dcebc9', park: '#cfe8c3', school: '#efe9d2', hospital: '#f6dfe3', retail: '#f3e3d6', industrial: '#e6e2ea', cemetery: '#dde5d3', pitch: '#d5e8c9',
    bldg3d: '#ebe8e2', bldg3dTall: '#e0ddd7', roadName: '#4a4845', poiText: '#5a5856', placeText: '#6b6863', stationText: '#1d3f7a',
  },
  night: {
    bg: '#1b1f27', water: '#1d3550', waterLine: '#2a4a6b', bldg: '#252a34', bldgLine: '#2c323d', rail: '#7c8390', railBg: '#1b1f27',
    highway: '#c9773a', highwayCase: '#7a4318', national: '#b8964a', nationalCase: '#6f5a26', pref: '#8a8158', prefCase: '#4f4a33',
    wide: '#5a6170', wideCase: '#2f3440', normal: '#4b515e', normalCase: '#2c313b', narrow: '#3a3f4a', narrowCase: '#2a2e37',
    text: '#e6e6e6', halo: '#14171d', adm: '#55506a',
    wood: '#1f2b24', grass: '#222d26', park: '#21302a', school: '#2a2a26', hospital: '#2e2429', retail: '#2d2722', industrial: '#26252c', cemetery: '#232a24', pitch: '#22302a',
    bldg3d: '#2b303b', bldg3dTall: '#323845', roadName: '#d6d6d6', poiText: '#c8c8c8', placeText: '#a9adb6', stationText: '#a8c8ff',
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
  const road = (kind, casing) => ({
    id: `road-${kind}${casing ? '-case' : ''}`, type: 'line', source: 'v', 'source-layer': 'RdCL',
    minzoom: kind === 'narrow' ? 14.5 : kind === 'normal' ? 12.5 : kind === 'wide' ? 10.5 : 4,
    filter: ['all', DRIVABLE, ['==', ROAD_KIND, kind]],
    layout: { 'line-cap': 'round', 'line-join': 'round', 'line-sort-key': ['get', 'vt_lvorder'] },
    paint: casing
      ? { 'line-color': P[`${kind}Case`], 'line-width': zw(WIDTH[kind] + 1.1) }
      : { 'line-color': P[kind], 'line-width': zw(WIDTH[kind]) },
  });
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
    },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': P.bg } },
      // ---- 面（OpenStreetMap）: 緑と土地の使い方
      { id: 'lc-wood', type: 'fill', source: 'o', 'source-layer': 'landcover', filter: ['==', ['get', 'class'], 'wood'], paint: { 'fill-color': P.wood, 'fill-antialias': false } },
      { id: 'lc-grass', type: 'fill', source: 'o', 'source-layer': 'landcover', filter: ['in', ['get', 'class'], ['literal', ['grass', 'farmland']]], paint: { 'fill-color': P.grass, 'fill-antialias': false } },
      { id: 'lu', type: 'fill', source: 'o', 'source-layer': 'landuse', minzoom: 11,
        filter: ['in', ['get', 'class'], ['literal', ['school', 'college', 'university', 'kindergarten', 'hospital', 'retail', 'commercial', 'industrial', 'cemetery', 'pitch', 'stadium', 'playground']]],
        paint: { 'fill-color': ['match', ['get', 'class'], ['school', 'college', 'university', 'kindergarten'], P.school, 'hospital', P.hospital, ['retail', 'commercial'], P.retail, 'industrial', P.industrial, 'cemetery', P.cemetery, P.pitch], 'fill-antialias': false } },
      { id: 'park', type: 'fill', source: 'o', 'source-layer': 'park', paint: { 'fill-color': P.park, 'fill-antialias': false } },
      { id: 'water', type: 'fill', source: 'v', 'source-layer': 'WA', paint: { 'fill-color': P.water } },
      { id: 'water-line', type: 'line', source: 'v', 'source-layer': 'WL', paint: { 'line-color': P.waterLine, 'line-width': 1 } },
      { id: 'river', type: 'line', source: 'v', 'source-layer': 'RvrCL', minzoom: 12, paint: { 'line-color': P.water, 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 1, 17, 4] } },
      { id: 'adm', type: 'line', source: 'v', 'source-layer': 'AdmBdry', maxzoom: 14, paint: { 'line-color': P.adm, 'line-width': 1, 'line-dasharray': [4, 3] } },
      { id: 'bldg', type: 'fill', source: 'v', 'source-layer': 'BldA', minzoom: 14, maxzoom: 16, paint: { 'fill-color': P.bldg, 'fill-outline-color': P.bldgLine, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 14, 0, 15, 1] } },
      { id: 'rail-bg', type: 'line', source: 'v', 'source-layer': 'RailCL', minzoom: 10, filter: ['!', ['in', ['get', 'vt_railstate'], ['literal', ['トンネル', '地下', '雪覆い']]]],
        paint: { 'line-color': P.rail, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 1.2, 14, 3, 17, 6] } },
      { id: 'rail', type: 'line', source: 'v', 'source-layer': 'RailCL', minzoom: 13, filter: ['!', ['in', ['get', 'vt_railstate'], ['literal', ['トンネル', '地下', '雪覆い']]]],
        paint: { 'line-color': P.railBg, 'line-width': ['interpolate', ['linear'], ['zoom'], 13, 1, 14, 1.6, 17, 3.4], 'line-dasharray': [4, 4] } },
      ...ORDER.map((k) => road(k, true)),
      ...ORDER.map((k) => road(k, false)),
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
        layout: { 'icon-image': 'railway', 'icon-size': 1, 'text-field': ['concat', ['coalesce', ['get', 'name:ja'], ['get', 'name']], '駅'], 'text-font': FONT_B,
          'text-size': ['interpolate', ['linear'], ['zoom'], 12, 12, 16, 15], 'text-anchor': 'top', 'text-offset': [0, 0.8], 'text-optional': true, 'icon-allow-overlap': false },
        paint: { 'text-color': P.stationText, 'text-halo-color': P.halo, 'text-halo-width': 2 } },
      // ---- 運転に役立つ施設のアイコン（OpenStreetMap）: ガソリンスタンド・駐車場・コンビニ・スーパー
      { id: 'poi-drive', type: 'symbol', source: 'o', 'source-layer': 'poi', minzoom: 15,
        filter: ['any', ['==', ['get', 'class'], 'fuel'], ['in', ['get', 'subclass'], ['literal', ['convenience', 'supermarket']]]],
        layout: { 'icon-image': ['match', ['get', 'class'], 'fuel', 'fuel', 'parking', 'parking', 'grocery'], 'icon-size': 0.9,
          'text-field': ['step', ['zoom'], '', 16.5, ['get', 'name']], 'text-font': FONT, 'text-size': 11, 'text-anchor': 'top', 'text-offset': [0, 0.9], 'text-optional': true, 'icon-padding': 6 },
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
