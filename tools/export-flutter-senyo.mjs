// Flutter 版の地図の部品（flutter/lib/senyo/、DEC-073）が使うスタイルを書き出す。
//   node tools/export-flutter-senyo.mjs
// 正本は app/vendor/navi-map/ と app/senyo.js。flutter/assets/map/ は直接編集しない。
// タイル・文字・記号の置き場所は動かすときに決まるので、{{tiles}} {{assets}} と書いておき、アプリ側で差し替える
import { mkdirSync, writeFileSync } from 'node:fs';
import { senyoStyle, SENYO_URL } from '../app/senyo.js';

const OUT = new URL('../flutter/assets/map/', import.meta.url);
const EMPTY = { type: 'FeatureCollection', features: [] };
// 経路まわりはアプリが描く。ほか（標識・信号・交差点名）は専用マップのまま
const own = new Set(['tight', 'route-case', 'route', 'oneway', 'route-sign', 'route-shield']);
const w = (a, b) => ['interpolate', ['linear'], ['zoom'], 11, a, 17, b];
const round = { 'line-cap': 'round', 'line-join': 'round' };
const font = ['BIZ UDPGothic Bold'];

mkdirSync(OUT, { recursive: true });
for (const dark of [false, true]) for (const driving of [false, true]) {
  const C = dark // app/navmap.js の色とそろえる
    ? { route: '#b3dbd7', case: '#0f1115', alt: '#8a8886', ex: '#ff6b6b', narrow: '#ff5cc8', hl: '#ffe45c', from: '#54b054', to: '#ff6b6b', ink: '#0f1115' }
    : { route: '#10218b', case: '#ffffff', alt: '#8a8886', ex: '#c50f1f', narrow: '#e3008c', hl: '#008575', from: '#107c10', to: '#c50f1f', ink: '#ffffff' };
  const st = senyoStyle({ dark, driving, own });
  for (const [id, s] of Object.entries(st.sources)) if (s.type === 'vector') { delete s.url; s.tiles = [`{{tiles}}/${id}/{z}/{x}/{y}`]; s.minzoom = 0; s.maxzoom = 0; }
  for (const k of ['nav-narrow', 'nav-alts', 'nav-excluded', 'nav-route', 'nav-highlight', 'nav-marks', 'nav-me']) st.sources[k] = { type: 'geojson', data: EMPTY };
  const line = (id, source, color, width, extra = {}) => ({ id, type: 'line', source, layout: round, paint: { 'line-color': color, 'line-width': width, ...extra } });
  const lines = [
    line('nav-narrow', 'nav-narrow', C.narrow, ['interpolate', ['linear'], ['zoom'], 13, 1.5, 18, ['case', ['>=', ['get', 'lv'], 5], 8, 5]], { 'line-opacity': 0.55 }),
    line('nav-alts-case', 'nav-alts', C.case, w(6, 14)), line('nav-alts', 'nav-alts', C.alt, w(3.5, 9)),
    { ...line('nav-excluded', 'nav-excluded', C.ex, w(3.5, 8), { 'line-dasharray': [1, 1.6] }), layout: { 'line-join': 'round' } },
    line('nav-route-case', 'nav-route', C.case, w(8, 18)), line('nav-route', 'nav-route', C.route, w(5, 12)),
    line('nav-highlight', 'nav-highlight', C.hl, w(6, 12), { 'line-opacity': 0.85 }),
  ];
  // 経路の線は、道路より上、地名と標識より下
  const at = st.layers.findIndex((l) => l.type === 'symbol');
  st.layers.splice(at < 0 ? st.layers.length : at, 0, ...lines);
  st.layers.push(
    { id: 'nav-marks', type: 'circle', source: 'nav-marks', paint: { 'circle-radius': 13, 'circle-color': ['match', ['get', 'kind'], 'from', C.from, 'to', C.to, C.route], 'circle-stroke-color': C.case, 'circle-stroke-width': 2.5 } },
    { id: 'nav-marks-text', type: 'symbol', source: 'nav-marks', layout: { 'text-field': ['get', 'label'], 'text-font': font, 'text-size': 14, 'text-allow-overlap': true, 'text-ignore-placement': true }, paint: { 'text-color': C.ink } },
    { id: 'nav-me', type: 'symbol', source: 'nav-me', layout: { 'icon-image': 'nav-me', 'icon-rotate': ['get', 'bearing'], 'icon-rotation-alignment': 'map', 'icon-pitch-alignment': 'map', 'icon-allow-overlap': true, 'icon-ignore-placement': true } },
  );
  const text = JSON.stringify(st).replaceAll(`${SENYO_URL}/assets`, '{{assets}}');
  if (text.includes('pmtiles://')) throw new Error('pmtiles:// が残っています');
  writeFileSync(new URL(`${driving ? 'drive' : 'plan'}-${dark ? 'night' : 'day'}.json`, OUT), text + '\n');
}
console.log('flutter/assets/map/ に 4 枚のスタイルを書き出しました');
