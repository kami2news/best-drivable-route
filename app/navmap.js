// ナビ用の地図（MapLibre GL ＋ 国土地理院ベクトルタイルを運転向けに描き直したもの。DEC-018）
// 画面側（live.js）はこのモジュールの関数だけを使う。座標はすべて [経度, 緯度]。
import { navStyle, isNight } from './navstyle.js';

const ml = globalThis.maplibregl;
const EMPTY = { type: 'FeatureCollection', features: [] };
const line = (coords, props = {}) => ({ type: 'Feature', properties: props, geometry: { type: 'LineString', coordinates: coords } });
const point = (c, props = {}) => ({ type: 'Feature', properties: props, geometry: { type: 'Point', coordinates: c } });

const COLORS = {
  day: { route: '#5b5fc7', routeCase: '#ffffff', alt: '#8a8886', altCase: '#ffffff', closed: '#c50f1f', timed: '#bc4b09', oneway: '#5b5fc7', narrow: '#e3008c', region: '#5b5fc7', from: '#107c10', to: '#c50f1f' },
  night: { route: '#8f93ff', routeCase: '#0f1115', alt: '#8a8886', altCase: '#0f1115', closed: '#ff6b6b', timed: '#f0a060', oneway: '#9ea2ff', narrow: '#ff5cc8', region: '#9ea2ff', from: '#54b054', to: '#ff6b6b' },
};

export async function createNavMap(container, { center, zoom, region, onClick, onUserMove }) {
  const anno = await (await fetch(new URL('./vendor/gsi/anno-layers.json', import.meta.url))).json();
  let dark = isNight();
  const data = { region: EMPTY, detail: EMPTY, regs: EMPTY, narrow: EMPTY, alts: EMPTY, route: EMPTY, pins: EMPTY };
  const map = new ml.Map({
    container, style: navStyle({ dark, anno }), center, zoom, minZoom: 9, maxZoom: 19.5, maxPitch: 60,
    attributionControl: false, dragRotate: true, pitchWithRotate: true, hash: false,
  });
  map.addControl(new ml.NavigationControl({ visualizePitch: true }), 'top-right');
  map.addControl(new ml.AttributionControl({ compact: true, customAttribution: '規制：JARTIC／信号・施設：© OpenStreetMap contributors' }), 'bottom-right');
  map.addControl(new ml.ScaleControl({ unit: 'metric' }), 'bottom-left');

  const [w, s, e, n] = region;
  data.region = { type: 'FeatureCollection', features: [line([[w, s], [e, s], [e, n], [w, n], [w, s]])] };

  function addOverlays() {
    const C = dark ? COLORS.night : COLORS.day;
    addDetailImages(map);
    for (const [id, d] of Object.entries(data)) if (!map.getSource(id)) map.addSource(id, { type: 'geojson', data: d });
    const add = (l) => { if (!map.getLayer(l.id)) map.addLayer(l); };
    add({ id: 'region', type: 'line', source: 'region', paint: { 'line-color': C.region, 'line-width': 1.5, 'line-dasharray': [3, 3], 'line-opacity': 0.7 } });
    add({ id: 'narrow', type: 'line', source: 'narrow', minzoom: 15, layout: { 'line-cap': 'round' },
      paint: { 'line-color': C.narrow, 'line-opacity': 0.55, 'line-width': ['interpolate', ['linear'], ['zoom'], 15, ['case', ['>=', ['get', 'lv'], 5], 3, 2], 18, ['case', ['>=', ['get', 'lv'], 5], 8, 5]] } });
    for (const [kind, color, dash] of [['closed', C.closed, [2, 1]], ['timed', C.timed, [1, 1]]])
      add({ id: `reg-${kind}`, type: 'line', source: 'regs', minzoom: 13, filter: ['==', ['get', 'kind'], kind],
        paint: { 'line-color': color, 'line-width': ['interpolate', ['linear'], ['zoom'], 13, 2, 18, 6], 'line-dasharray': dash } });
    add({ id: 'oneway', type: 'symbol', source: 'regs', minzoom: 15.5, filter: ['==', ['get', 'kind'], 'oneway'],
      layout: { 'symbol-placement': 'line', 'symbol-spacing': 80, 'text-field': '→', 'text-font': ['NotoSansJP-Regular'], 'text-size': ['interpolate', ['linear'], ['zoom'], 15.5, 12, 19, 22], 'text-keep-upright': false, 'text-allow-overlap': true },
      paint: { 'text-color': C.oneway, 'text-halo-color': dark ? '#000' : '#fff', 'text-halo-width': 1.5 } });
    // ---- 独自の描き込み（DEC-021）: 信号・一時停止・最高速度・交差点名
    add({ id: 'd-speed', type: 'symbol', source: 'detail', minzoom: 15.5, filter: ['==', ['get', 'kind'], 'speed'],
      layout: { 'icon-image': 'nav-speed', 'icon-size': 0.9, 'text-field': ['to-string', ['get', 'speed']], 'text-font': ['NotoSansJP-Regular'], 'text-size': 11, 'icon-padding': 20, 'text-allow-overlap': false },
      paint: { 'text-color': '#1a1a1a' } });
    add({ id: 'd-stop', type: 'symbol', source: 'detail', minzoom: 16, filter: ['==', ['get', 'kind'], 'stop'],
      layout: { 'icon-image': 'nav-stop', 'icon-size': ['interpolate', ['linear'], ['zoom'], 16, 0.7, 18, 1], 'icon-allow-overlap': true, 'icon-ignore-placement': true } });
    add({ id: 'd-signal', type: 'symbol', source: 'detail', minzoom: 15, filter: ['in', ['get', 'kind'], ['literal', ['signal', 'signal-est']]],
      layout: { 'icon-image': 'nav-signal', 'icon-size': ['interpolate', ['linear'], ['zoom'], 15, 0.6, 18, 1], 'icon-allow-overlap': true, 'icon-ignore-placement': true },
      paint: { 'icon-opacity': ['match', ['get', 'kind'], 'signal-est', 0.45, 1] } });
    add({ id: 'd-isec', type: 'symbol', source: 'detail', minzoom: 15, filter: ['==', ['get', 'kind'], 'isec'],
      layout: { 'icon-image': 'nav-isec', 'icon-text-fit': 'both', 'icon-text-fit-padding': [3, 6, 3, 6], 'text-field': ['get', 'name'], 'text-font': ['NotoSansJP-Regular'],
        'text-size': ['interpolate', ['linear'], ['zoom'], 15, 10, 18, 13], 'text-anchor': 'bottom', 'text-offset': [0, -1.1], 'text-padding': 6 },
      paint: { 'text-color': '#ffffff' } });
    add({ id: 'alts-case', type: 'line', source: 'alts', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': C.altCase, 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 6, 17, 14] } });
    add({ id: 'alts', type: 'line', source: 'alts', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': C.alt, 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 3.5, 17, 9] } });
    add({ id: 'route-case', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': C.routeCase, 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 8, 17, 18] } });
    add({ id: 'route', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': C.route, 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 5, 17, 12] } });
    add({ id: 'pins', type: 'circle', source: 'pins',
      paint: { 'circle-radius': 9, 'circle-color': ['match', ['get', 'kind'], 'from', C.from, C.to], 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 3 } });
  }
  let narrowOn = true;
  map.on('style.load', () => { addOverlays(); map.setLayoutProperty('narrow', 'visibility', narrowOn ? 'visible' : 'none'); });
  await new Promise((r) => map.once('load', r));

  map.on('click', (ev) => onClick?.([ev.lngLat.lng, ev.lngLat.lat], ev));
  map.on('click', 'alts', (ev) => { const id = ev.features?.[0]?.properties?.id; if (id) api.onAltClick?.(id); });
  for (const t of ['dragstart', 'rotatestart', 'pitchstart']) map.on(t, (ev) => { if (ev.originalEvent) onUserMove?.(); });

  const set = (id, d) => { data[id] = d; map.getSource(id)?.setData(d); };
  let me = null, popup = null;

  const api = {
    map,
    get dark() { return dark; },
    setDark(v) { if (v === dark) return; dark = v; map.setStyle(navStyle({ dark, anno }), { diff: false }); },
    setPins(from, to) { set('pins', { type: 'FeatureCollection', features: [from && point(from, { kind: 'from' }), to && point(to, { kind: 'to' })].filter(Boolean) }); },
    setDetail(feats) { set('detail', { type: 'FeatureCollection', features: feats }); },
    setRegulations(feats) { set('regs', { type: 'FeatureCollection', features: feats.map((f) => line(f.coords, { kind: f.kind, tip: f.tip })) }); },
    setNarrow(feats) { set('narrow', { type: 'FeatureCollection', features: feats.map((f) => line(f.coords, { lv: f.lv })) }); },
    setRoutes(alts, sel) {
      set('alts', { type: 'FeatureCollection', features: alts.map((a) => line(a.coords, { id: a.id })) });
      set('route', sel ? { type: 'FeatureCollection', features: [line(sel)] } : EMPTY);
    },
    fit(coords, pad = 48) {
      if (!coords.length) return;
      const b = coords.reduce((bb, c) => bb.extend(c), new ml.LngLatBounds(coords[0], coords[0]));
      map.fitBounds(b, { padding: pad, maxZoom: 17, bearing: 0, pitch: 0, duration: 600 });
    },
    popup(at, el) { popup?.remove(); popup = new ml.Popup({ closeButton: true, maxWidth: '260px' }).setLngLat(at).setDOMContent(el).addTo(map); },
    closePopup() { popup?.remove(); popup = null; },
    /** 現在地（向き付き）。follow なら進行方向を上にして追う */
    setMe(pos, bearing, follow, zoom = 17) {
      if (!pos) { me?.remove(); me = null; return; }
      if (!me) { const el = document.createElement('div'); el.className = 'me-arrow'; me = new ml.Marker({ element: el, rotationAlignment: 'map', pitchAlignment: 'map' }).setLngLat(pos).addTo(map); }
      me.setLngLat(pos).setRotation(bearing ?? 0);
      if (follow) map.easeTo({ center: pos, bearing: bearing ?? map.getBearing(), pitch: 50, zoom, padding: { top: Math.round(map.getContainer().clientHeight * 0.25), bottom: 0, left: 0, right: 0 }, duration: 600 });
    },
    /** 走行中は、経路の外の「狭い道」の色を消す（経路上の狭い道は注意として出す） */
    setNarrowVisible(v) { narrowOn = v; if (map.getLayer('narrow')) map.setLayoutProperty('narrow', 'visibility', v ? 'visible' : 'none'); },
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
  // 信号機（日本の横型）: 青・黄・赤
  map.addImage('nav-signal', canvas(30, 14, (g) => {
    g.fillStyle = '#2b2b2b'; g.strokeStyle = '#ffffff'; g.lineWidth = 1.5;
    g.beginPath(); g.roundRect(1, 1, 28, 12, 4); g.fill(); g.stroke();
    [['#1fbf6a', 7], ['#ffc21a', 15], ['#ff3b30', 23]].forEach(([c, x]) => { g.fillStyle = c; g.beginPath(); g.arc(x, 7, 3.2, 0, Math.PI * 2); g.fill(); });
  }), { pixelRatio: 2 });
  // 一時停止（逆三角の「止まれ」）
  map.addImage('nav-stop', canvas(26, 23, (g) => {
    g.fillStyle = '#ffffff'; g.beginPath(); g.moveTo(1, 1); g.lineTo(25, 1); g.lineTo(13, 22); g.closePath(); g.fill();
    g.fillStyle = '#d4202c'; g.beginPath(); g.moveTo(3.5, 2.5); g.lineTo(22.5, 2.5); g.lineTo(13, 19.5); g.closePath(); g.fill();
    g.fillStyle = '#ffffff'; g.font = '600 6.5px sans-serif'; g.textAlign = 'center'; g.fillText('止まれ', 13, 9.5);
  }), { pixelRatio: 2 });
  // 最高速度（赤い輪。数字は文字で重ねる）
  map.addImage('nav-speed', canvas(24, 24, (g) => {
    g.fillStyle = '#ffffff'; g.beginPath(); g.arc(12, 12, 11, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#d4202c'; g.lineWidth = 3; g.beginPath(); g.arc(12, 12, 9.5, 0, Math.PI * 2); g.stroke();
  }), { pixelRatio: 2 });
  // 交差点名（青い案内標識。文字の長さに合わせて伸ばす）
  map.addImage('nav-isec', canvas(24, 24, (g) => {
    g.fillStyle = '#1554b8'; g.strokeStyle = '#ffffff'; g.lineWidth = 1.5;
    g.beginPath(); g.roundRect(1, 1, 22, 22, 4); g.fill(); g.stroke();
  }), { pixelRatio: 2, stretchX: [[6, 18]], stretchY: [[6, 18]], content: [5, 5, 19, 19] });
}
