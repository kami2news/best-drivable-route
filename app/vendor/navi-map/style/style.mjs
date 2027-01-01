// 専用マップのスタイル（MapLibre のスタイル JSON を返す。Web・Android・iOS で同じものを使う）
import { COLORS, CLASSES, WEIGHT, SCALE, MINZOOM, TIGHT_M } from './tokens.mjs';
const FONT = ['BIZ UDPGothic Regular'], BOLD = ['BIZ UDPGothic Bold'];
const byCls = (o) => ['match', ['get', 'cls'], ...CLASSES.slice(1).flatMap((k) => [k, o[k]]), o.narrow];
const MPP = (z) => 63745 / 2 ** z; // 北緯 35.5 度での 1 px の長さ（m）
/** 道の太さ: 16 までは格、17.5 からは実際の幅（要件 A2・B2） */
const width = (mode, extra = 0, f = 1) => ['interpolate', ['exponential', 1.6], ['zoom'],
  ...SCALE[mode].flatMap(([z, s]) => [z, ['+', ['*', byCls(WEIGHT), s * f, ['case', ['has', 'rp'], 0.6, 1]], extra]]),
  17.5, ['+', ['max', ['*', byCls(WEIGHT), 3.6 * f, ['case', ['has', 'rp'], 0.6, 1]], ['/', ['get', 'w'], MPP(17.5)]], extra],
  20, ['+', ['max', ['*', byCls(WEIGHT), 4 * f], ['/', ['get', 'w'], MPP(20)]], extra]];

export function mapStyle({ mode = 'plan', night = false, car = 'large', url = '.', data = `${url}/data`, show = MINZOOM[mode] } = {}) {
  const C = COLORS[`${mode}-${night ? 'night' : 'day'}`], drive = mode === 'drive', S = night ? '-n' : '';
  const L = [];
  const fill = (id, layer, filter, color, more = {}) => color && L.push({ id, type: 'fill', source: 'base', 'source-layer': layer, ...(filter ? { filter } : {}), ...more, paint: { 'fill-color': color, ...(more.paint || {}) } });
  const kinds = (...k) => ['in', ['get', 'kind'], ['literal', k]];
  L.push({ id: 'ground', type: 'background', paint: { 'background-color': C.ground } });
  if (!drive) fill('built', 'landuse', kinds('commercial', 'industrial', 'school', 'university', 'college', 'hospital', 'railway', 'military', 'aerodrome'), C.built);
  fill('green', 'landuse', kinds('park', 'wood', 'forest', 'grass', 'grassland', 'garden', 'golf_course', 'cemetery', 'nature_reserve', 'national_park', 'recreation_ground', 'playground', 'pitch', 'scrub', 'meadow', 'protected_area'), C.green);
  fill('water', 'water', ['==', ['geometry-type'], 'Polygon'], C.water);
  L.push({ id: 'water-line', type: 'line', source: 'base', 'source-layer': 'water', filter: ['all', ['==', ['geometry-type'], 'LineString'], kinds('river', 'canal')], minzoom: 12, paint: { 'line-color': C.water, 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 1, 16, 4] } });
  if (C.bldg) fill('buildings', 'buildings', null, C.bldg, { minzoom: 14.5, paint: { 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 14.5, 0, 15.5, 1] } });

  // 道: トンネル → 掘割 → 地上 → 高架 1 階 → 2 階 → … の順に重ねる（要件 B5）。lv は OpenStreetMap の階層、tn はトンネル
  const RANK = Object.fromEntries(CLASSES.map((k, i) => [k, i])), lv = ['coalesce', ['get', 'lv'], 0];
  // 縮尺で出し始める格を絞る。「zoom」は filter の一番外の step にしか書けない
  const steps = [...new Set(Object.values(show))].sort((a, b) => a - b);
  const visible = (extra) => ['step', ['zoom'], false, ...steps.flatMap((z) => [z, ['all', ['in', ['get', 'cls'], ['literal', CLASSES.filter((k) => show[k] <= z)]], extra]])];
  const road = (id, on, cap, paint, minzoom) => L.push({ id, type: 'line', source: 'roads', 'source-layer': 'roads', ...(minzoom ? { minzoom } : {}), filter: visible(on), layout: { 'line-cap': cap, 'line-join': 'round', 'line-sort-key': byCls(RANK) }, paint });
  const open = ['!', ['has', 'tn']], pair = (id, on, gap) => {
    if (gap || C.case) road(`${id}-${gap ? 'gap' : 'case'}`, on, gap ? 'butt' : 'round', { 'line-color': C.case ? byCls(C.case) : C.ground, 'line-width': width(mode, gap ? (C.case ? 1.8 : 3) : 1.4) }, gap ? 12 : 0);
    road(id, on, 'round', { 'line-color': byCls(C), 'line-width': width(mode) });
  };
  road('road-tunnel', ['has', 'tn'], 'butt', { 'line-color': byCls(C), 'line-width': width(mode, 0, 0.8), 'line-opacity': 0.45, 'line-dasharray': [2, 1] });
  pair('road-low', ['all', open, ['<', lv, 0]], false);
  pair('road', ['all', open, ['==', lv, 0]], false);
  L.push({ id: 'rail', type: 'line', source: 'base', 'source-layer': 'roads', minzoom: 11, filter: ['!', ['has', 'is_tunnel']], paint: { 'line-color': C.rail, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 0.6, 14, 1.2, 17, 2.2] } });
  for (const n of [1, 2, 3]) pair(`road-up${n}`, ['all', open, ['==', lv, n]], true);
  pair('road-up4', ['all', open, ['>=', lv, 4]], true);
  if (C.tight) L.push({ id: 'tight', type: 'line', source: 'roads', 'source-layer': 'roads', minzoom: 14.5, filter: ['all', ['<', ['get', 'w'], TIGHT_M[car]], ['!', ['has', 'rp']]], layout: { 'line-cap': 'round' }, paint: { 'line-color': C.tight, 'line-width': width(mode, 0, 0.9) } });

  // 経路
  // 夜の経路線は明るいので、昼より 15 % 細くして光る面を減らす
  const k = night ? 0.85 : 1;
  const rw = (extra) => ['interpolate', ['exponential', 1.6], ['zoom'], ...[[10, 4, 1], [13, 6.5, 1], [15, 10, 1], [17, 16, 1.5], [19, 26, 2]].flatMap(([z, w, e]) => [z, w * k + extra * e])];
  for (const [id, color, extra] of [['route-case', C.routeCase, 4], ['route', C.route, 0]]) L.push({ id, type: 'line', source: 'route', filter: ['==', ['get', 'kind'], 'route'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': color, 'line-width': rw(extra) } });

  // 文字と記号
  const text = (color = C.text, halo = 1.8) => ({ 'text-color': color, 'text-halo-color': C.halo, 'text-halo-width': halo });
  const sym = (id, source, layer, minzoom, filter, layout, paint = {}) => L.push({ id, type: 'symbol', source, ...(layer ? { 'source-layer': layer } : {}), minzoom, ...(filter ? { filter } : {}), layout, paint });
  if (!drive) sym('oneway', 'roads', 'roads', 16, ['all', ['has', 'ow'], ['!=', ['get', 'cls'], 'highway']], { 'symbol-placement': 'line', 'symbol-spacing': 140, 'icon-image': `oneway${S}`, 'icon-rotation-alignment': 'map', 'icon-size': 0.8 });
  // 運転用は、名前と番号を経路の上だけに出す（DEC-040）。まわりの道の名前は出さない
  if (!drive) sym('road-name', 'labels', 'names', 14, ['has', 'name'],
    { 'symbol-placement': 'line', 'text-field': ['get', 'name'], 'text-font': drive ? BOLD : FONT, 'text-size': drive ? 16 : ['interpolate', ['linear'], ['zoom'], 14, 12, 17, 14], 'symbol-spacing': drive ? 600 : 360, ...(drive ? { 'text-rotation-alignment': 'viewport', 'text-pitch-alignment': 'viewport' } : {}), 'text-max-angle': 30, 'text-padding': drive ? 24 : 6 }, text(drive ? C.text : C.sub, 2));
  if (!drive) {
    sym('poi', 'labels', 'points', 15.5, kinds('fuel', 'convenience', 'supermarket', 'parking', 'hospital', 'police', 'townhall', 'charging_station', 'post_office'), {
      'icon-image': ['match', ['get', 'kind'], ['fuel', 'charging_station'], `fuel${S}`, 'parking', `parking${S}`, 'hospital', `hospital${S}`, ['convenience', 'supermarket'], `store${S}`, `public${S}`], 'icon-size': 0.8, 'icon-padding': 10,
      'text-field': ['step', ['zoom'], '', 16.5, ['coalesce', ['get', 'name'], '']], 'text-font': FONT, 'text-size': 12, 'text-anchor': 'top', 'text-offset': [0, 0.8], 'text-optional': true, 'text-max-width': 8 }, text(C.sub));
    sym('signal', 'labels', 'signs', 15.5, ['==', ['get', 'kind'], 'signal'], { 'icon-image': `signal${S}`, 'icon-size': 0.75, 'icon-padding': 0 });
    sym('stop', 'labels', 'signs', 16.5, ['==', ['get', 'kind'], 'stop'], { 'icon-image': `stop${S}`, 'icon-size': 0.7 });
    sym('crossing', 'labels', 'signs', 15, ['==', ['get', 'kind'], 'crossing'], { 'icon-image': `crossing${S}`, 'icon-size': 0.8 });
    sym('isec', 'labels', 'signs', 15.5, ['==', ['get', 'kind'], 'isec'], { 'text-field': ['get', 'name'], 'text-font': FONT, 'text-size': 12, 'text-anchor': 'bottom', 'text-offset': [0, -0.8] }, text(C.text));
    sym('town', 'base', 'places', 14, ['all', kinds('neighbourhood', 'macrohood')], { 'text-field': ['get', 'name'], 'text-font': FONT, 'text-size': 12, 'text-padding': 12, 'text-letter-spacing': 0.06 }, text(C.sub));
  }
  sym('shield', 'labels', 'names', 9, ['step', ['zoom'], ['all', ['has', 'num'], ['in', ['get', 'kind'], ['literal', ['exp', 'nat']]]], 12, ['has', 'num']], {
    'symbol-placement': 'line', 'symbol-spacing': drive ? 420 : 340, 'icon-image': ['concat', ['get', 'kind'], S], 'icon-size': drive ? 1.35 : 0.85, 'icon-rotation-alignment': 'viewport', 'text-rotation-alignment': 'viewport', 'icon-pitch-alignment': 'viewport', 'text-pitch-alignment': 'viewport',
    'text-field': ['get', 'num'], 'text-font': BOLD, 'text-size': ['case', ['>=', ['length', ['get', 'num']], 3], drive ? 16 : 9.5, drive ? 18 : 11.5], 'text-offset': ['match', ['get', 'kind'], 'nat', ['literal', [0, -0.18]], ['literal', [0, 0]]], 'icon-padding': 24, 'symbol-avoid-edges': true }, { 'text-color': night ? '#D6D2C8' : '#FFFFFF' });
  sym('ward', 'base', 'places', 9, ['all', kinds('locality', 'borough'), ['<=', ['to-number', ['get', 'min_zoom'], 0], 12]], { 'text-field': ['get', 'name'], 'text-font': BOLD, 'text-size': drive ? 16 : ['interpolate', ['linear'], ['zoom'], 9, 13, 13, 16], 'text-letter-spacing': 0.1, 'text-padding': 16 }, { ...text(C.text, 2), 'text-opacity': ['interpolate', ['linear'], ['zoom'], 13.5, 1, 14.5, 0] });
  sym('station', 'labels', 'points', drive ? 13 : 12, ['==', ['get', 'kind'], 'station'], { 'icon-image': `station${S}`, 'icon-size': drive ? 0.95 : 0.8, 'text-field': ['get', 'name'], 'text-font': BOLD, 'text-size': drive ? 16 : 13, 'text-anchor': 'top', 'text-offset': [0, 0.85], 'icon-padding': 8, 'text-padding': 8 }, text(C.station, 2));
  if (drive) sym('route-sign', 'route', null, 14.5, ['!=', ['get', 'kind'], 'route'], {
    'icon-image': ['match', ['get', 'kind'], 'signal', `signal${S}`, 'crossing', `crossing${S}`, 'stop', `stop${S}`, 'store', `store${S}`, 'fuel', `fuel${S}`, ''], 'icon-size': 1, 'icon-allow-overlap': ['step', ['zoom'], false, 16, true],
    'text-field': ['coalesce', ['get', 'name'], ''], 'text-font': BOLD, 'text-size': 16, 'text-anchor': 'bottom', 'text-offset': [0, -0.7], 'text-optional': true, 'icon-pitch-alignment': 'viewport' }, text(C.text, 2));
  // 運転用: 駅と番号は、縮めて見渡すとき（14 未満）だけ。近づいたら、経路の上の番号（route-shield）だけにする
  if (drive) {
    for (const id of ['station', 'shield']) L.find((l) => l.id === id).maxzoom = 14;
    L.find((l) => l.id === 'route-sign').filter = ['!', ['in', ['get', 'kind'], ['literal', ['route', 'station', 'ref']]]];
    sym('route-shield', 'route', null, 14, ['step', ['zoom'], ['all', ['==', ['get', 'kind'], 'ref'], ['get', 'far']], 16, ['==', ['get', 'kind'], 'ref']], { 'icon-image': ['concat', ['get', 'type'], S], 'icon-size': 1.35, 'icon-pitch-alignment': 'viewport', 'text-pitch-alignment': 'viewport', 'text-field': ['get', 'num'], 'text-font': BOLD,
      'text-size': ['case', ['>=', ['length', ['get', 'num']], 3], 16, 18], 'text-offset': ['match', ['get', 'type'], 'nat', ['literal', [0, -0.18]], ['literal', [0, 0]]], 'text-allow-overlap': true, 'icon-allow-overlap': true }, { 'text-color': night ? '#D8D4CA' : '#FFFFFF' });
  }
  return {
    version: 8, name: `navi-map ${mode} ${night ? 'night' : 'day'}`, glyphs: `${url}/assets/fonts/{fontstack}/{range}.pbf`, sprite: `${url}/assets/sprite`,
    sources: {
      base: { type: 'vector', url: `pmtiles://${data}/base.pmtiles`, attribution: '© OpenStreetMap contributors' },
      roads: { type: 'vector', url: `pmtiles://${data}/roads.pmtiles`, attribution: '国土地理院のデータを加工' },
      labels: { type: 'vector', url: `pmtiles://${data}/labels.pmtiles`, attribution: '規制：JARTIC' },
      route: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
    },
    layers: L,
  };
}
