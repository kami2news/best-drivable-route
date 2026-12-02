// ナビ用の地図スタイル（DEC-018）
// もとは国土地理院「最適化ベクトルタイル」（地理院地図Vector）。地名・施設名の注記は国土地理院のスタイルをそのまま使い、
// 道路・建物・水面などの色と太さを運転向けに作り直す:
//  - 道路を主役にする（種別ごとに色を分け、縁取りを付けて太くする）
//  - 3m 未満の細い道は、ほかの道より控えめにする（この車には通りにくい道を目立たせる色は別の層で重ねる）
//  - 建物・等高線・行政界など運転に要らないものは薄くするか消す
//  - 夜（暗い配色）を用意する

export const GSI_VECTOR = 'https://cyberjapandata.gsi.go.jp/xyz/optimal_bvmap-v1/{z}/{x}/{y}.pbf';
export const GSI_ATTRIBUTION = '<a href="https://maps.gsi.go.jp/vector/" target="_blank" rel="noopener">国土地理院ベクトルタイル</a>を加工';

const PALETTE = {
  day: {
    bg: '#f2f0eb', water: '#bcd6ee', waterLine: '#9cc0e3', bldg: '#e3dfd7', bldgLine: '#d6d1c7', rail: '#a19f9a', railBg: '#ffffff',
    highway: '#f0a050', highwayCase: '#b8691f', national: '#ffd36b', nationalCase: '#c79a2d', pref: '#fff0a6', prefCase: '#c9b76a',
    wide: '#ffffff', wideCase: '#c8c3b8', normal: '#ffffff', normalCase: '#d3cec4', narrow: '#fbfaf7', narrowCase: '#dedad2',
    text: '#3b3a39', halo: '#ffffff', adm: '#b4aec6',
  },
  night: {
    bg: '#1b1f27', water: '#1d3550', waterLine: '#2a4a6b', bldg: '#252a34', bldgLine: '#2c323d', rail: '#5d636e', railBg: '#1b1f27',
    highway: '#c9773a', highwayCase: '#7a4318', national: '#b8964a', nationalCase: '#6f5a26', pref: '#8a8158', prefCase: '#4f4a33',
    wide: '#5a6170', wideCase: '#2f3440', normal: '#4b515e', normalCase: '#2c313b', narrow: '#3a3f4a', narrowCase: '#2a2e37',
    text: '#e6e6e6', halo: '#14171d', adm: '#55506a',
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

const zw = (base) => ['interpolate', ['exponential', 1.6], ['zoom'], 10, base * 0.25, 13, base * 0.7, 15, base * 1.6, 17, base * 4.2, 19, base * 12];
const WIDTH = { highway: 4.2, national: 3.8, pref: 3.2, wide: 2.6, normal: 1.8, narrow: 1.0 };
const widthExpr = (extra = 0) => ['match', ROAD_KIND, ...Object.entries(WIDTH).flatMap(([k, w]) => [k, zw(w + extra)]), zw(1)];
const ORDER = ['narrow', 'normal', 'wide', 'pref', 'national', 'highway'];

/**
 * @param {{dark?:boolean, anno:{glyphs:string, sprite:string, layers:object[]}}} opt
 */
export function navStyle({ dark = false, anno }) {
  const P = dark ? PALETTE.night : PALETTE.day;
  const road = (kind, casing) => ({
    id: `road-${kind}${casing ? '-case' : ''}`, type: 'line', source: 'v', 'source-layer': 'RdCL',
    minzoom: kind === 'narrow' ? 14 : kind === 'normal' ? 12 : 4,
    filter: ['all', DRIVABLE, ['==', ROAD_KIND, kind]],
    layout: { 'line-cap': 'round', 'line-join': 'round', 'line-sort-key': ['get', 'vt_lvorder'] },
    paint: casing
      ? { 'line-color': P[`${kind}Case`], 'line-width': widthExpr(1.1) }
      : { 'line-color': P[kind], 'line-width': widthExpr(0) },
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
    return { ...l, source: 'v', paint };
  });
  return {
    version: 8,
    name: dark ? 'ナビ用（夜）' : 'ナビ用（昼）',
    glyphs: anno.glyphs,
    sprite: anno.sprite,
    sources: { v: { type: 'vector', tiles: [GSI_VECTOR], minzoom: 4, maxzoom: 16, attribution: GSI_ATTRIBUTION } },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': P.bg } },
      { id: 'water', type: 'fill', source: 'v', 'source-layer': 'WA', paint: { 'fill-color': P.water } },
      { id: 'water-line', type: 'line', source: 'v', 'source-layer': 'WL', paint: { 'line-color': P.waterLine, 'line-width': 1 } },
      { id: 'river', type: 'line', source: 'v', 'source-layer': 'RvrCL', minzoom: 12, paint: { 'line-color': P.water, 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 1, 17, 4] } },
      { id: 'adm', type: 'line', source: 'v', 'source-layer': 'AdmBdry', maxzoom: 14, paint: { 'line-color': P.adm, 'line-width': 1, 'line-dasharray': [4, 3] } },
      { id: 'bldg', type: 'fill', source: 'v', 'source-layer': 'BldA', minzoom: 14, paint: { 'fill-color': P.bldg, 'fill-outline-color': P.bldgLine, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 14, 0, 15, 1] } },
      { id: 'rail-bg', type: 'line', source: 'v', 'source-layer': 'RailCL', minzoom: 10, filter: ['!', ['in', ['get', 'vt_railstate'], ['literal', ['トンネル', '地下', '雪覆い']]]],
        paint: { 'line-color': P.rail, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 1, 16, 4] } },
      { id: 'rail', type: 'line', source: 'v', 'source-layer': 'RailCL', minzoom: 13, filter: ['!', ['in', ['get', 'vt_railstate'], ['literal', ['トンネル', '地下', '雪覆い']]]],
        paint: { 'line-color': P.railBg, 'line-width': ['interpolate', ['linear'], ['zoom'], 13, 0.6, 16, 2.4], 'line-dasharray': [3, 3] } },
      ...ORDER.map((k) => road(k, true)),
      ...ORDER.map((k) => road(k, false)),
      ...annoLayers,
    ],
  };
}

/** 日の出・日の入りを細かく求めず、18 時〜6 時を夜とする */
export const isNight = (d = new Date()) => d.getHours() >= 18 || d.getHours() < 6;
