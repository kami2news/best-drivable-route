// ナビ用の地図（MapLibre GL ＋ 国土地理院ベクトルタイルを運転向けに描き直したもの。DEC-018）
// 画面側（live.js）はこのモジュールの関数だけを使う。座標はすべて [経度, 緯度]。
import { fetchData } from './net.js';
import { navStyle, isNight } from './navstyle.js';
import { checkSenyo, senyoStyle, senyoFont, senyoPoiFilter, wantSenyo, SENYO_URL } from './senyo.js';
import { partsProtocol } from './vendor/navi-map/web/parts.mjs';
import { attachSigns, mergeJunctions } from './signs.js';
import { DRIVE_TEXT_PX, DRIVE_SIGN_SCALE } from './drivelabels.js';

const ml = globalThis.maplibregl;
const EMPTY = { type: 'FeatureCollection', features: [] };
const line = (coords, props = {}) => ({ type: 'Feature', properties: props, geometry: { type: 'LineString', coordinates: coords } });
const point = (c, props = {}) => ({ type: 'Feature', properties: props, geometry: { type: 'Point', coordinates: c } });

// 実際の幅の道路の色（navstyle の道路の色と合わせる）
const REAL_DAY = { highway: '#2f9a4e', highwayCase: '#1d6b34', national: '#e4572e', nationalCase: '#a8381a', pref: '#f6c945', prefCase: '#b98c12',
  wide: '#ffffff', wideCase: '#8a8478', normal: '#ffffff', normalCase: '#9c958a', narrow: '#ffffff', narrowCase: '#aaa398' };
const REAL_NIGHT = { highway: '#48745b', highwayCase: '#101b2e', national: '#94573f', nationalCase: '#101b2e', pref: '#806d3c', prefCase: '#101b2e',
  wide: '#6c6c68', wideCase: '#101b2e', normal: '#696965', normalCase: '#101b2e', narrow: '#4b4b48', narrowCase: '#101b2e' };

const COLORS = {
  day: { route: '#10218b', routeCase: '#ffffff', alt: '#8a8886', altCase: '#ffffff', closed: '#c50f1f', timed: '#bc4b09', oneway: '#10218b', narrow: '#e3008c', region: '#10218b', from: '#107c10', to: '#c50f1f', pick: '#008575', pickCase: '#ffffff' },
  night: { route: '#b3dbd7', routeCase: '#0f1115', alt: '#8a8886', altCase: '#0f1115', closed: '#ff6b6b', timed: '#f0a060', oneway: '#7b8cff', narrow: '#ff5cc8', region: '#7b8cff', from: '#54b054', to: '#ff6b6b', pick: '#ffe45c', pickCase: '#0f1115' },
};

export async function createNavMap(container, { center, zoom, region, onClick, onUserMove }) {
  const anno = await (await fetchData(new URL('./vendor/gsi/anno-layers.json', import.meta.url).href)).json();
  let dark = isNight();
  const freshProtocol = () => ml.addProtocol('pmtiles', partsProtocol(SENYO_URL).tile); // 読めなかったあとは、返事を待ったままの読み込みを引き継がない
  freshProtocol();
  // 関東は専用マップ、ほかは今までの地図（DEC-068）。senyo は今どちらか、senyoOff は専用マップを読めなかったので使わない時刻まで
  let senyo = wantSenyo({ center, zoom, now: false }), senyoOff = 0, senyoWait = 30000, senyoOk = 0, checking = null, drivingStyle = false;
  const baseStyle = () => (senyo ? senyoStyle({ dark, driving: drivingStyle }) : navStyle({ dark, anno }));
  const data = { real: EMPTY, region: EMPTY, detail: EMPTY, regs: EMPTY, narrow: EMPTY, alts: EMPTY, route: EMPTY, pick: EMPTY, pins: EMPTY, signs: EMPTY, drive: EMPTY, ics: EMPTY };
  const map = new ml.Map({
    container, style: baseStyle(), center, zoom, minZoom: 5, maxZoom: 19.5, maxPitch: 60,
    attributionControl: false, dragRotate: true, pitchWithRotate: true, hash: false,
    locale: { 'Map.Title': '地図', 'NavigationControl.ZoomIn': '拡大', 'NavigationControl.ZoomOut': '縮小', 'NavigationControl.ResetBearing': '北を上に戻す', 'Popup.Close': '閉じる', 'Marker.Title': '現在地', 'AttributionControl.ToggleAttribution': '出典を開く・閉じる', 'AttributionControl.MapFeedback': '地図の誤りを知らせる' },
  });
  attachSigns(map);
  map.addControl(new ml.NavigationControl({ visualizePitch: true }), 'top-right');
  map.addControl(new ml.AttributionControl({ compact: false, customAttribution: '規制：JARTIC' }), 'bottom-right');
  map.addControl(new ml.ScaleControl({ unit: 'metric' }), 'bottom-left');

  data.region = { type: 'FeatureCollection', features: region.map((l) => line(l)) }; // 使える都市圏の輪郭（DEC-039）

  function addOverlays() {
    const C = dark ? COLORS.night : COLORS.day;
    addDetailImages(map);
    for (const [id, d] of Object.entries(data)) if (!map.getSource(id)) map.addSource(id, { type: 'geojson', data: d });
    // 専用マップでは、経路の線などを最初の文字の層の下に差し込む。書体は専用マップが持つものに替える
    const firstText = senyo ? map.getStyle().layers.find((l) => l.type === 'symbol')?.id : null;
    const add = (l, before) => { const at = senyo && before === 'road-name' ? firstText : before; if (!map.getLayer(l.id)) map.addLayer(senyo ? senyoFont(l) : l, at && map.getLayer(at) ? at : undefined); };
    // ---- 実際の幅の道路（16 以上。DEC-025）: 地図の道路より上、建物の立体・文字より下に入れる
    // MapLibre の 512 px タイルでは、緯度 35.47° の 1 px は 63,745 / 2^z m。幅 (m) をその値で割って px にする（札幌では 1 割ほど細く出る）
    const mpp = (z) => 63745 / 2 ** z;
    const wpx = (extra) => ['interpolate', ['exponential', 2], ['zoom'], 16, ['+', ['/', ['get', 'w'], mpp(16)], extra], 21, ['+', ['/', ['get', 'w'], mpp(21)], extra * 2]];
    const RC = (k) => (dark ? REAL_NIGHT : REAL_DAY)[k];
    const byCls = (key) => ['match', ['get', 'cls'], 'highway', RC('highway' + key), 'national', RC('national' + key), 'pref', RC('pref' + key), 'wide', RC('wide' + key), 'normal', RC('normal' + key), RC('narrow' + key)];
    if (!senyo) add({ id: 'real-case', type: 'line', source: 'real', minzoom: 16, layout: { 'line-cap': 'round', 'line-join': 'round', 'line-sort-key': ['/', ['get', 'w'], 1] },
      paint: { 'line-color': byCls('Case'), 'line-width': wpx(3), 'line-opacity': 1 } }, 'bldg-3d');
    if (!senyo) add({ id: 'real-fill', type: 'line', source: 'real', minzoom: 16, layout: { 'line-cap': 'round', 'line-join': 'round', 'line-sort-key': ['/', ['get', 'w'], 1] },
      paint: { 'line-color': byCls(''), 'line-width': wpx(0), 'line-opacity': 1 } }, 'bldg-3d');
    add({ id: 'region', type: 'line', source: 'region', paint: { 'line-color': C.region, 'line-width': 1.5, 'line-dasharray': [3, 3], 'line-opacity': 0.7 } });
    add({ id: 'narrow', type: 'line', source: 'narrow', minzoom: 15, layout: { 'line-cap': 'round' },
      paint: { 'line-color': C.narrow, 'line-opacity': 0.55, 'line-width': ['interpolate', ['linear'], ['zoom'], 15, ['case', ['>=', ['get', 'lv'], 5], 3, 2], 18, ['case', ['>=', ['get', 'lv'], 5], 8, 5]] } });
    for (const [kind, color, dash] of [['closed', C.closed, [2, 1]], ['timed', C.timed, [1, 1]]])
      add({ id: `reg-${kind}`, type: 'line', source: 'regs', minzoom: 13, filter: ['==', ['get', 'kind'], kind],
        paint: { 'line-color': color, 'line-width': ['interpolate', ['linear'], ['zoom'], 13, 2, 18, 6], 'line-dasharray': dash } });
    // ---- 標識（DEC-038）。経路の線より上に出す（経路の線は、この後で道路名の下に差し込む）
    const N = dark ? '@n' : '';
    add({ id: 'closed-sign', type: 'symbol', source: 'regs', minzoom: 14.5, filter: ['==', ['get', 'kind'], 'closed-sign'],
      layout: { 'icon-image': `jp-closed${N}`, 'icon-size': ['interpolate', ['linear'], ['zoom'], 14.5, 0.55, 18, 0.95], 'icon-allow-overlap': true, 'icon-ignore-placement': true } });
    add({ id: 'oneway', type: 'symbol', source: 'regs', minzoom: 15.5, filter: ['==', ['get', 'kind'], 'oneway'],
      layout: { 'symbol-placement': 'line', 'symbol-spacing': 170, 'icon-image': `jp-oneway${N}`, 'icon-size': ['interpolate', ['linear'], ['zoom'], 15.5, 0.62, 18, 1], 'icon-rotation-alignment': 'map', 'icon-keep-upright': false, 'icon-padding': 6 } });
    // ---- 独自の描き込み（DEC-021）: 信号・一時停止・最高速度・交差点名
    add({ id: 'd-speed', type: 'symbol', source: 'detail', minzoom: 15.5, filter: ['==', ['get', 'kind'], 'speed'],
      layout: { 'icon-image': ['concat', 'speed-', ['to-string', ['get', 'speed']], N], 'icon-size': ['interpolate', ['linear'], ['zoom'], 15.5, 0.8, 18, 1.05], 'icon-padding': 26 } });
    add({ id: 'd-stop', type: 'symbol', source: 'detail', minzoom: 16.8, filter: ['==', ['get', 'kind'], 'stop'],
      layout: { 'icon-image': `jp-stop${N}`, 'icon-size': ['interpolate', ['linear'], ['zoom'], 16, 0.8, 18, 1.1], 'icon-allow-overlap': true, 'icon-ignore-placement': true } });
    add({ id: 'd-signal', type: 'symbol', source: 'detail', minzoom: 15, filter: ['in', ['get', 'kind'], ['literal', ['signal', 'signal-est']]],
      layout: { 'icon-image': 'nav-signal', 'icon-size': ['interpolate', ['linear'], ['zoom'], 15, 0.6, 18, 1], 'icon-allow-overlap': true, 'icon-ignore-placement': true },
      paint: { 'icon-opacity': ['match', ['get', 'kind'], 'signal-est', 0.45, 1] } });
    // 道路番号: 縮尺が大きくなるほど間隔を詰める（置き場所は prep/roadsigns.js が前もって決めたもの）
    add({ id: 'road-shield', type: 'symbol', source: 'signs', minzoom: 9, filter: ['<=', ['get', 'z'], ['zoom']],
      layout: { 'icon-image': ['concat', 'sign-', ['get', 'sign'], N], 'icon-size': ['interpolate', ['linear'], ['zoom'], 9, 0.72, 13, 0.86, 16, 1], 'icon-padding': 10, 'symbol-sort-key': ['get', 'o'] } });
    // いちばん拡大したときは画面に 1 つも入らないことがあるので、道に沿って足す（前もって決めた点が優先）
    add({ id: 'road-shield-near', type: 'symbol', minzoom: 16.4, ...(senyo ? { source: 'labels', 'source-layer': 'names', filter: ['all', ['has', 'num'], ['in', ['get', 'kind'], ['literal', ['nat', 'pref']]]] }
      : { source: 'o', 'source-layer': 'transportation_name', filter: ['all', ['has', 'ref'], ['<=', ['get', 'ref_length'], 3], ['in', ['get', 'class'], ['literal', ['trunk', 'primary', 'secondary']]]] }),
      layout: { 'symbol-placement': 'line', 'symbol-spacing': 380, 'icon-image': senyo ? ['concat', 'sign-', ['get', 'kind'], '-', ['get', 'num'], N] : ['concat', 'sign-', ['match', ['get', 'class'], 'trunk', 'nat-', 'pref-'], ['get', 'ref'], N], 'icon-rotation-alignment': 'viewport', 'icon-padding': 40 } }, 'road-shield');
    // IC・JCT・SA・PA の名前（国土地理院の注記）。全角の「ＩＣ」を半角にそろえる
    const T = ['get', 'vt_text'], ends = [['ＰＡＳＩＣ', ' PA スマートIC'], ['ＳＡＳＩＣ', ' SA スマートIC'], ['ＳＩＣ', ' スマートIC'], ['ＪＣＴ', ' JCT'], ['ＩＣ', ' IC'], ['ＳＡ', ' SA'], ['ＰＡ', ' PA']];
    const nameOf = ['case', ...ends.flatMap(([z, h]) => [['all', ['>', ['length', T], z.length], ['==', ['slice', T, ['-', ['length', T], z.length]], z]], ['concat', ['slice', T, 0, ['-', ['length', T], z.length]], h]]), T];
    add({ id: 'ic-name', type: 'symbol', minzoom: 10.5, ...(senyo ? { source: 'ics' } : { source: 'v', 'source-layer': 'Anno', filter: ['in', ['get', 'vt_code'], ['literal', [2941, 2942, 2943, 2944, 2945]]] }),
      layout: { 'icon-image': `plate-green${N}`, 'icon-text-fit': 'both', 'icon-text-fit-padding': [1, 3, 1, 3], 'text-field': senyo ? ['get', 'name'] : nameOf, 'text-font': ['Noto Sans Bold'],
        'text-size': ['interpolate', ['linear'], ['zoom'], 10.5, 10, 14, 12], 'text-max-width': 20, 'text-padding': 8 },
      paint: { 'text-color': dark ? '#f0ece0' : '#ffffff' } });
    add({ id: 'd-isec', type: 'symbol', source: 'detail', minzoom: 15, filter: ['==', ['get', 'kind'], 'isec'],
      layout: { 'icon-image': `plate-blue${N}`, 'icon-text-fit': 'both', 'icon-text-fit-padding': [1, 3, 1, 3], 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Bold'],
        'text-size': ['interpolate', ['linear'], ['zoom'], 15, 10.5, 18, 13], 'text-anchor': 'bottom', 'text-offset': [0, -1.15], 'text-max-width': 20, 'text-padding': 6 },
      paint: { 'text-color': dark ? '#f0ece0' : '#ffffff' } });
    add({ id: 'd-crossing', type: 'symbol', source: 'detail', minzoom: 15.5, filter: ['==', ['get', 'kind'], 'crossing'],
      layout: { 'icon-image': 'nav-crossing', 'icon-size': ['interpolate', ['linear'], ['zoom'], 14.5, 0.7, 18, 1], 'icon-allow-overlap': true, 'icon-ignore-placement': true } });
    add({ id: 'd-landmark', type: 'symbol', source: 'detail', minzoom: 14, filter: ['==', ['get', 'kind'], 'landmark'],
      layout: { 'icon-image': 'nav-landmark', 'icon-size': 0.9, 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Regular'], 'text-size': 12,
        'text-anchor': 'left', 'text-offset': [0.9, 0], 'text-optional': true, 'icon-allow-overlap': true },
      paint: { 'text-color': dark ? '#ffd27a' : '#7a4a00', 'text-halo-color': dark ? '#000' : '#fff', 'text-halo-width': 2 } });
    // ---- 走行中だけの名前と番号（DEC-040）: 経路の上と曲がる先。文字は 16 px 以上
    add({ id: 'drive-road', type: 'symbol', source: 'drive', minzoom: 14, filter: ['==', ['get', 'kind'], 'road'],
      layout: { visibility: 'none', 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Bold'], 'text-size': DRIVE_TEXT_PX, 'text-max-width': 20, 'text-variable-anchor': ['left', 'right', 'top', 'bottom'], 'text-radial-offset': 0.9 },
      paint: { 'text-color': dark ? '#f0ece0' : '#2b2a28', 'text-halo-color': dark ? '#0b1322' : '#ffffff', 'text-halo-width': 2.4 } });
    add({ id: 'drive-sign', type: 'symbol', source: 'drive', minzoom: 14, filter: ['all', ['==', ['get', 'kind'], 'sign'], ['any', ['get', 'far'], ['>=', ['zoom'], 15.5]]],
      layout: { visibility: 'none', 'icon-image': ['concat', 'sign-', ['get', 'sign'], N], 'icon-size': DRIVE_SIGN_SCALE, 'icon-padding': 4, 'symbol-sort-key': ['case', ['get', 'turn'], 0, 1] } });
    add({ id: 'alts-case', type: 'line', source: 'alts', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': C.altCase, 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 6, 17, 14] } }, 'road-name');
    add({ id: 'alts', type: 'line', source: 'alts', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': C.alt, 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 3.5, 17, 9] } }, 'road-name');
    add({ id: 'route-case', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': C.routeCase, 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 8, 17, 18] } }, 'road-name');
    add({ id: 'route', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': C.route, 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 5, 17, 12] } }, 'road-name');
    // 押した道路（道路の詳しい情報を出している区間）: 経路より上、地点の印より下
    add({ id: 'pick-case', type: 'line', source: 'pick', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': C.pickCase, 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 9, 17, 20] } }, 'road-name');
    add({ id: 'pick', type: 'line', source: 'pick', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': C.pick, 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 4, 17, 10], 'line-dasharray': [1.2, 0.8] } }, 'road-name');
    add({ id: 'pins', type: 'circle', source: 'pins',
      paint: { 'circle-radius': ['match', ['get', 'kind'], 'via', 12, 9], 'circle-color': ['match', ['get', 'kind'], 'from', C.from, 'via', '#ffffff', C.to], 'circle-stroke-color': ['match', ['get', 'kind'], 'via', C.to, '#ffffff'], 'circle-stroke-width': 3 } });
    // 寄る所は回る順の番号で示す（DEC-036）
    add({ id: 'pins-no', type: 'symbol', source: 'pins', filter: ['==', ['get', 'kind'], 'via'],
      layout: { 'text-field': ['get', 'no'], 'text-font': ['Noto Sans Regular'], 'text-size': 15, 'text-allow-overlap': true, 'text-ignore-placement': true }, paint: { 'text-color': '#1f1f1f', 'text-halo-color': '#1f1f1f', 'text-halo-width': 0.4 } });
  }
  // 走行中に大きくする文字と標識: [層, 項目, いつも, 走行中]
  const ramp = (...a) => ['interpolate', ['linear'], ['zoom'], ...a];
  const DRIVE_LAYOUT = [
    ['d-isec', 'text-size', ramp(15, 10.5, 18, 13), DRIVE_TEXT_PX],
    ['ic-name', 'text-size', ramp(10.5, 10, 14, 12), DRIVE_TEXT_PX],
    ['d-landmark', 'text-size', 12, DRIVE_TEXT_PX],
    ['label-suburb', 'text-size', ramp(9, 13, 13, 17), ramp(9, DRIVE_TEXT_PX, 13, 18)],
    ['road-shield', 'icon-size', ramp(9, 0.72, 13, 0.86, 16, 1), DRIVE_SIGN_SCALE],
  ];
  let narrowOn = true;
  // 表示の切り替え（走行中・速さ・設定）。地図の配色を変えたあとも同じ状態に戻す
  const mode = { driving: false, highway: false, poiKinds: ['fuel', 'grocery'], north: false, b3d: false };
  const vis = (id, on) => { if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none'); };
  function applyMode() {
    const { driving } = mode;
    vis('narrow', narrowOn);
    // 走行中は建物を平面に（立体は画面を見る回数を増やす。docs/map-elements-research.md）
    const flat = driving || !mode.b3d;
    vis('bldg-3d', !flat);
    if (map.getLayer('bldg')) map.setLayerZoomRange('bldg', 14, flat ? 24 : 16);
    // 施設アイコン: 走行中は出さない（目印は経路の上のものだけを別に出す）。止まっているときは設定した種類だけ
    vis('poi-drive', !driving && mode.poiKinds.some((k) => k !== 'parking'));
    vis('poi-parking', !driving && mode.poiKinds.includes('parking'));
    if (map.getLayer('poi-drive')) {
      const kinds = mode.poiKinds.filter((k) => k !== 'parking');
      map.setFilter('poi-drive', senyo ? senyoPoiFilter(kinds) : ['any', ['all', ['==', ['get', 'class'], 'fuel'], ['literal', kinds.includes('fuel')]],
        ['all', ['in', ['get', 'subclass'], ['literal', ['convenience', 'supermarket']]], ['literal', kinds.includes('grocery')]]]);
    }
    // 走行中の名前と番号は、経路の上と曲がる先だけ（DEC-040）。周りの道の名前・町名・駅・店の名前は消す
    for (const id of ['label-quarter', 'water-name', 'road-name', ...(senyo ? [] : ['station']), 'poi-info', 'road-shield-near', 'd-speed', 'closed-sign']) vis(id, !driving);
    for (const id of ['drive-road', 'drive-sign']) vis(id, driving);
    vis('ic-name', !driving || mode.highway); // IC・JCT・SA・PA の名前は、高速を走っているときだけ
    vis('oneway', !(driving && mode.highway)); // 高速の本線はどこも一方通行なので出さない
    // 細い道（幅 5.5 m 未満）は、走行中に縮めたら消す（自工会の指針: 1/5,000 より広い範囲では、細い道を原則出さない。16 = 約 1/6,000）
    for (const src of ['', 'n']) for (const [kind, min] of [['normal', src ? 13 : 12.5], ['narrow', 14.5]]) for (const c of ['', '-case'])
      if (map.getLayer(`${src}road-${kind}${c}`)) map.setLayerZoomRange(`${src}road-${kind}${c}`, driving ? 16 : min, 24);
    // 縮めて見渡すとき（14 未満）は、大きな地名と主な番号を残す
    if (map.getLayer('road-shield')) map.setLayerZoomRange('road-shield', 9, driving ? 14 : 24);
    for (const [id, k, day, drive] of DRIVE_LAYOUT) if (map.getLayer(id)) map.setLayoutProperty(id, k, driving ? drive : day);
  }
  let hideBaseRoads = false;
  const applyBaseRoads = () => {
    for (const l of map.getStyle()?.layers ?? []) {
      if (!/^n?road-(highway|national|pref|wide|normal|narrow)(-case)?$/.test(l.id)) continue;
      map.setPaintProperty(l.id, 'line-opacity', hideBaseRoads ? ['step', ['zoom'], 1, 16, 0] : 1);
    }
  };
  /** 地図の土台を今の場所・場面に合わせる。重ねた経路や印は data に持っているので、描き直したあとに同じものを載せる */
  const restyle = () => map.setStyle(baseStyle(), { diff: false });
  // 専用マップを読めないとき: 今までの地図に戻す。次に試すまでの時間は 1 分から始め、続けて読めないたびに倍にする（30 分まで）
  const senyoFailed = () => {
    if (Date.now() < senyoOff) return;
    senyoWait = Math.min(senyoWait * 2, 1800000); senyoOff = Date.now() + senyoWait; senyoOk = 0; freshProtocol();
    if (senyo) { senyo = false; setTimeout(restyle); }
  };
  const check = () => (checking ??= checkSenyo().then(() => { senyoOk = Date.now(); senyoWait = 30000; return true; }, (e) => { console.warn('専用マップ', e.message); senyoFailed(); return false; }).finally(() => { checking = null; }));
  const chooseBase = () => {
    const b = map.getBounds(), c = map.getCenter(), want = Date.now() >= senyoOff && wantSenyo({ center: [c.lng, c.lat], bounds: [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()], zoom: map.getZoom(), now: senyo });
    if (want === senyo) return;
    // 専用マップへは、読めると分かってから替える。先に替えると、読めないときに今の地図と経路の線まで消える（DEC-070）
    if (want && Date.now() - senyoOk > 600000) { if (!checking) check().then((ok) => { if (ok) chooseBase(); }); return; }
    senyo = want; restyle();
  };
  if (senyo) check(); // 開いたときは待たずに専用マップで描き始め、読めなければ戻す
  map.on('moveend', chooseBase);
  // 表示中の見張り: 道路か背景が 8 秒そろわない、または 1 枚でも読めなかったら、確かめ直す。読めなければ今までの地図に戻る。
  // 遅いだけで届いているときは戻さず、次に確かめるのは 1 分後。圏外では、今までの地図も読めないので何もしない
  let filledAt = Date.now(), tileLost = false, nextWatch = 0;
  setInterval(() => {
    const now = Date.now();
    if (!senyo || document.hidden || !map.getSource('roads') || (map.isSourceLoaded('roads') && map.isSourceLoaded('base') && !tileLost)) { filledAt = now; return; }
    if (now < nextWatch || checking || navigator.onLine === false || (!tileLost && now - filledAt < 8000)) return;
    tileLost = false; nextWatch = now + 60000; check();
  }, 2000);
  // 1 枚だけの失敗では戻さない
  map.on('error', (e) => {
    console.warn('地図', e.sourceId ?? '', e.error?.message ?? e);
    if (senyo && e.tile && ['base', 'roads'].includes(e.sourceId)) tileLost = true;
    if (senyo && !e.tile && ['base', 'roads', 'labels'].includes(e.sourceId)) senyoFailed();
  });
  map.on('style.load', () => { if (senyo !== !!map.getSource('roads')) return; /* 読み込みの途中で土台を替えた。次の style.load で載せる */ addOverlays(); if (senyo) for (const id of ['ic-name', 'ward-wide', 'ward']) map.moveLayer(id, 'road-shield'); /* 場所を取る順: 道路番号、市と区の名前、IC などの名前 */ applyMode(); applyBaseRoads(); });
  // 'load' は外の地図サーバーのタイルがそろうまで来ない。つながらないと操作画面まで出なくなるので、層の準備ができたら先へ進む（DEC-048）
  await new Promise((r) => map.once('style.load', r));
  // 出典の表示は、狭い画面で地図を覆うので畳んだ状態から始める
  container.querySelector?.('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');
  document.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');

  map.on('click', (ev) => onClick?.([ev.lngLat.lng, ev.lngLat.lat], ev));
  map.getCanvas().setAttribute('aria-describedby', 'map-help');
  let safe = {};
  // 指やマウスを使わずに、地図の真ん中の場所を選ぶ（DEC-045）
  map.getCanvas().addEventListener('keydown', (ev) => { if (ev.key !== 'Enter' || ev.repeat) return; ev.preventDefault(); const c = map.getCenter(); onClick?.([c.lng, c.lat], ev); });
  map.on('click', 'alts', (ev) => { const id = ev.features?.[0]?.properties?.id; if (id) api.onAltClick?.(id); });
  for (const t of ['dragstart', 'rotatestart', 'pitchstart']) map.on(t, (ev) => { if (ev.originalEvent) onUserMove?.(); });

  const set = (id, d) => { data[id] = d; map.getSource(id)?.setData(d); };
  let me = null, popup = null;

  const api = {
    map,
    get dark() { return dark; },
    /** いまの地図の線の色（凡例を地図と同じ色にするため） */
    get colors() { return dark ? COLORS.night : COLORS.day; },
    setDark(v) { if (v === dark) return; dark = v; restyle(); },
    setPins(from, to, vias = []) { set('pins', { type: 'FeatureCollection', features: [from && point(from, { kind: 'from' }), ...vias.map((v, i) => point(v, { kind: 'via', no: String(i + 1) })), to && point(to, { kind: 'to' })].filter(Boolean) }); },
    setDetail(feats) { set('detail', { type: 'FeatureCollection', features: mergeJunctions(feats) }); },
    /** 専用マップに出す IC・JCT・SA・PA の名前（exits.js の placeNames） */
    setPlaces(list) { set('ics', { type: 'FeatureCollection', features: list.map((p) => point([p.lon, p.lat], { name: p.name })) }); },
    /** 道路番号の標識（unpackSigns の結果） */
    setSigns(fc) { set('signs', fc); },
    setRealRoads(feats) {
      set('real', { type: 'FeatureCollection', features: feats });
      // 実際の幅の道路があるところでは、16 ちょうどで中心線の道路（幅が記号の太さ）と入れ替える。重ねて薄く切り替えると灰色ににじむので、切り替えは一度に
      hideBaseRoads = feats.length > 0;
      applyBaseRoads();
    },
    setRegulations(feats) {
      // 通行止めの標識は、区間の真ん中に 1 つ（短い区間は線に沿って置けない）。ほかの記号に負けて消えないよう必ず出し、60 m 以内に並ぶ分は 1 つにする
      const mid = (c) => (c.length % 2 ? c[(c.length - 1) / 2] : [0, 1].map((k) => (c[c.length / 2 - 1][k] + c[c.length / 2][k]) / 2));
      const signs = [], cells = new Map(); // 1 マス約 60 m
      for (const f of feats) {
        if (f.kind !== 'closed' || f.coords.length < 2) continue;
        const c = mid(f.coords), i = Math.floor(c[0] / 66e-5), j = Math.floor(c[1] / 54e-5), near = [-1, 0, 1].some((a) => [-1, 0, 1].some((b) => (cells.get(`${i + a},${j + b}`) ?? []).some((s) => Math.hypot((s[0] - c[0]) * 91000, (s[1] - c[1]) * 111000) < 60)));
        if (near) continue;
        signs.push(c); cells.set(`${i},${j}`, [...(cells.get(`${i},${j}`) ?? []), c]);
      }
      set('regs', { type: 'FeatureCollection', features: [...feats.map((f) => line(f.coords, { kind: f.kind, tip: f.tip })),
        ...signs.map((c) => point(c, { kind: 'closed-sign' }))] });
    },
    /** 押した道路を目立たせる（null で消す） */
    setPicked(coords) { set('pick', coords ? { type: 'FeatureCollection', features: [line(coords)] } : EMPTY); },
    setNarrow(feats) { set('narrow', { type: 'FeatureCollection', features: feats.map((f) => line(f.coords, { lv: f.lv })) }); },
    setRoutes(alts, sel) {
      set('alts', { type: 'FeatureCollection', features: alts.map((a) => line(a.coords, { id: a.id })) });
      set('route', sel ? { type: 'FeatureCollection', features: [line(sel)] } : EMPTY);
    },
    fit(coords, pad = 48) {
      if (!coords.length) return;
      const b = coords.reduce((bb, c) => bb.extend(c), new ml.LngLatBounds(coords[0], coords[0]));
      // 走行中は、上に重なる帯を除いた所に収める。地図がすでに持っている余白は足し算になるので引く
      const cur = map.getPadding(), side = (k) => Math.max(0, pad + (safe[k] ?? 0) - (cur[k] ?? 0));
      map.fitBounds(b, { padding: { top: side('top'), bottom: side('bottom'), left: side('left'), right: side('right') }, maxZoom: 17, bearing: 0, pitch: 0, duration: 600 });
    },
    popup(at, el, { maxWidth = '260px', onClose, anchor } = {}) { popup?.remove(); popup = new ml.Popup({ closeButton: true, maxWidth, ...(anchor ? { anchor } : {}) }).setLngLat(at).setDOMContent(el).addTo(map); if (onClose) popup.on('close', onClose); },
    closePopup() { const had = !!popup?.isOpen(); popup?.remove(); popup = null; return had; }, // 閉じるものがあったか
    /** 帯が重なって見えない幅（上下左右の px）。現在地や経路を、見えている所に置くため */
    setSafe(v) { safe = v; },
    /** 現在地（向き付き）。follow なら進行方向を上にして追う */
    setMe(pos, bearing, follow, zoom = 17) {
      if (!pos) { me?.remove(); me = null; return; }
      if (!me) { const el = document.createElement('div'); el.className = 'me-arrow'; el.setAttribute('role', 'img'); me = new ml.Marker({ element: el, rotationAlignment: 'map', pitchAlignment: 'map' }).setLngLat(pos).addTo(map); }
      me.setLngLat(pos).setRotation(bearing ?? 0);
      if (!follow) return;
      // 車は、上下の帯を除いた「見えている所」の、下から 3 割ほどに置く（帯の下に隠れないように）
      const h = map.getContainer().clientHeight, t = safe.top ?? 0, bt = safe.bottom ?? 0, y = t + (h - t - bt) * 0.7;
      map.easeTo({ center: pos, bearing: mode.north ? 0 : (bearing ?? map.getBearing()), pitch: mode.north ? 0 : 25, zoom, padding: { top: Math.max(0, Math.round(2 * y - h + bt)), bottom: Math.round(bt), left: safe.left ?? 0, right: 0 }, duration: 600 });
    },
    /** 走行中は、経路の外の「狭い道」の色を消す（経路上の狭い道は注意として出す） */
    setNarrowVisible(v) { narrowOn = v; if (map.getLayer('narrow')) map.setLayoutProperty('narrow', 'visibility', v ? 'visible' : 'none'); },
    /** 走行中の表示に切り替える */
    setDriving(on) { const changed = on !== drivingStyle; mode.driving = on; mode.highway = false; drivingStyle = on; if (senyo && changed) restyle(); else applyMode(); },
    /** 高速道路の上を走っているか（IC などの名前を出すかを決める） */
    setOnHighway(on) { if (on === mode.highway) return; mode.highway = on; applyMode(); },
    /** 走行中に出す名前と番号（driveLabels の結果） */
    setDriveLabels(list) { set('drive', { type: 'FeatureCollection', features: list.map(({ lonlat, at, ...p }) => point(lonlat, p)) }); },
    /** 設定: 施設アイコンの種類（fuel・grocery・parking）、北を上、立体の建物 */
    setOptions(o) { Object.assign(mode, o); applyMode(); },
    /** 交差点の拡大図（小窓）を作る */
    createInset(el) { return createInset(el, () => ({ key: `${dark}|${senyo}`, dark, style: senyo ? senyoStyle({ dark }) : navStyle({ dark, anno }) })); },
    resetView() { map.easeTo({ bearing: 0, pitch: 0, padding: { top: 0, bottom: 0, left: 0, right: 0 }, duration: 500 }); },
    onAltClick: null,
  };
  return api;
}

// ---------------------------------------------------------------- 独自の記号（画面に描いて地図に登録する）
function canvas(w, h, draw) {
  const r = 2, c = document.createElement('canvas');
  c.width = w * r; c.height = h * r;
  const g = c.getContext('2d');
  g.scale(r, r);
  draw(g);
  return g.getImageData(0, 0, w * r, h * r);
}
function addDetailImages(map) {
  if (map.hasImage('nav-signal')) return;
  // 踏切（警戒標識の形: 黄色のひし形に汽車）
  map.addImage('nav-crossing', canvas(24, 24, (g) => {
    g.translate(12, 12); g.rotate(Math.PI / 4);
    g.fillStyle = '#ffd400'; g.strokeStyle = '#1a1a1a'; g.lineWidth = 1.6;
    g.beginPath(); g.rect(-7.5, -7.5, 15, 15); g.fill(); g.stroke();
    g.rotate(-Math.PI / 4);
    g.fillStyle = '#1a1a1a'; g.fillRect(-5, -1, 9, 4); g.fillRect(1, -4, 3, 3); g.fillRect(-5, 3.2, 2, 1.6); g.fillRect(1, 3.2, 2, 1.6);
  }), { pixelRatio: 2 });
  // 目印（経路の上の施設）
  map.addImage('nav-landmark', canvas(18, 18, (g) => {
    g.fillStyle = '#ffb900'; g.strokeStyle = '#ffffff'; g.lineWidth = 2;
    g.beginPath(); g.arc(9, 9, 7, 0, Math.PI * 2); g.fill(); g.stroke();
    g.fillStyle = '#ffffff'; g.beginPath(); g.arc(9, 9, 2.5, 0, Math.PI * 2); g.fill();
  }), { pixelRatio: 2 });
  // 信号機（日本の横型）: 青・黄・赤
  map.addImage('nav-signal', canvas(30, 14, (g) => {
    g.fillStyle = '#2b2b2b'; g.strokeStyle = '#ffffff'; g.lineWidth = 1.5;
    g.beginPath(); g.roundRect(1, 1, 28, 12, 4); g.fill(); g.stroke();
    [['#1fbf6a', 7], ['#ffc21a', 15], ['#ff3b30', 23]].forEach(([c, x]) => { g.fillStyle = c; g.beginPath(); g.arc(x, 7, 3.2, 0, Math.PI * 2); g.fill(); });
  }), { pixelRatio: 2 });
}

// ---------------------------------------------------------------- 交差点の拡大図（小窓）
// 曲がる交差点を真上から拡大し、入ってくる向きを下にして経路を描く。車線の絵の代わり（車線のデータはまだない）
function createInset(el, styleOf) {
  let m = null, ready = null, lastKey = null;
  const ensure = () => {
    const { dark, style, key } = styleOf();
    if (m && lastKey === key) return ready;
    m?.remove();
    lastKey = key;
    m = new ml.Map({ container: el, style, interactive: false, attributionControl: false, center: [139.5, 35.47], zoom: 18, fadeDuration: 0 });
    ready = new Promise((r) => m.once('style.load', () => {
      m.setLayoutProperty('bldg-3d', 'visibility', 'none');
      m.setLayerZoomRange('bldg', 14, 24);
      for (const l of m.getStyle().layers) if (l.type === 'symbol' && (key.endsWith('|true') || l.id.startsWith('label') || l.id.startsWith('poi') || l.id === 'road-name' || l.id === 'station')) m.setLayoutProperty(l.id, 'visibility', 'none');
      m.addSource('r', { type: 'geojson', data: EMPTY });
      m.addLayer({ id: 'r-case', type: 'line', source: 'r', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': dark ? '#0f1115' : '#ffffff', 'line-width': 16 } });
      m.addLayer({ id: 'r', type: 'line', source: 'r', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': dark ? '#b3dbd7' : '#10218b', 'line-width': 10 } });
      // 行き先の矢じり（三角形の面で描く）
      m.addSource('h', { type: 'geojson', data: EMPTY });
      m.addLayer({ id: 'h-case', type: 'line', source: 'h', paint: { 'line-color': dark ? '#0f1115' : '#ffffff', 'line-width': 3 } });
      m.addLayer({ id: 'h', type: 'fill', source: 'h', paint: { 'fill-color': dark ? '#b3dbd7' : '#10218b' } });
      r();
    }));
    return ready;
  };
  return {
    async show({ center, bearing, coords, end, endBearing }) {
      el.hidden = false;
      await ensure();
      m.resize();
      m.getSource('r').setData({ type: 'FeatureCollection', features: [line(coords)] });
      m.getSource('h').setData({ type: 'FeatureCollection', features: end ? [arrowHead(end, endBearing)] : [] });
      m.jumpTo({ center, bearing, zoom: el.clientWidth > 200 ? 16.9 : 16.5, pitch: 0, padding: { top: 0, bottom: Math.round(el.clientHeight * 0.3), left: 0, right: 0 } });
    },
    hide() { el.hidden = true; },
  };
}

/** 矢じりの三角形（先端 = end、向き = bearing 度、大きさ m） */
function arrowHead([lon, lat], bearing, size = 16) {
  const mLon = 111320 * Math.cos((lat * Math.PI) / 180), r = (bearing * Math.PI) / 180;
  const off = (fwd, side) => [lon + (Math.sin(r) * fwd + Math.cos(r) * side) / mLon, lat + (Math.cos(r) * fwd - Math.sin(r) * side) / 111320];
  const ring = [off(0, 0), off(-size, size * 0.7), off(-size * 0.6, 0), off(-size, -size * 0.7), off(0, 0)];
  return { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring] } };
}
