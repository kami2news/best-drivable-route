// 実地図版（DEC-016）: 旭区・瀬谷区・保土ケ谷区・緑区とその周辺で、実際の道路データから経路を出す。
// 流れ: 出発地（現在地・住所検索・地図をタップ）と目的地を決める → 車両を選ぶ → 経路を探す
//       → 候補を比べる（自動では案内を始めない。要件 2-1）→ 案内開始（GPS で現在地を追う）
import { RoadGraph, DEFAULT_OPTIONS, planRoutes, buildGuidance, resolveWidth, describeVehicle, PARAMS_STATUS } from '../engine/index.js';
import { VEHICLE_SPECS, specName, specToVehicle } from '../data/vehicles.js';
import { REGION, LIVE_ATTRIBUTION, loadNetwork, loadRegionChunks, boundsFor, inRegion, nearestNode, toLonLat, searchPlaces } from './loader.js';
import { icon } from './icons.js';

const L = globalThis.L;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const km = (m) => (m / 1000).toFixed(1);
const fmtDist = (m) => (m >= 1000 ? `${km(m)} km` : `${Math.max(10, Math.round(m / 10) * 10)} m`);
const clock = (d) => `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
const hhmm = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
const say = (t) => { document.getElementById('sr').textContent = t; };
const store = { get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* 無視 */ } } };
const BASE = new URL('../', location.href).href; // リポジトリの最上位（data/regions/ を読む）

const state = {
  from: store.get('navi-live.from', null), to: store.get('navi-live.to', null),
  vehicleId: store.get('navi-live.vehicle', 'toyota-alphard'),
  useTime: true, query: { from: '', to: '' }, hits: { from: null, to: null },
  net: null, loading: null, error: null, result: null, selected: null, snap: null,
  nav: null, // { route, steps, cum, line, watch, idx, offRoute }
};
const vehicle = () => { const s = VEHICLE_SPECS.find((x) => x.id === state.vehicleId) || VEHICLE_SPECS[0]; return specToVehicle(s); };

// ---------------------------------------------------------------- 地図
const map = L.map('map', { zoomControl: true, preferCanvas: true }).setView([35.475, 139.535], 13);
L.tileLayer('https://cyberjapandata.gsi.go.jp/xyz/pale/{z}/{x}/{y}.png', {
  maxZoom: 19, maxNativeZoom: 18, minZoom: 10,
  attribution: '<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" rel="noopener">地理院タイル</a>',
}).addTo(map);
map.attributionControl.setPrefix(false);
const [w, s, e, n] = REGION.bbox;
L.rectangle([[s, w], [n, e]], { color: '#5b5fc7', weight: 1, dashArray: '4 6', fill: false, interactive: false }).addTo(map);
const canvas = L.canvas({ padding: 0.3 });
const layers = { reg: L.layerGroup().addTo(map), narrow: L.layerGroup(), routes: L.layerGroup().addTo(map), pins: L.layerGroup().addTo(map), me: L.layerGroup().addTo(map) };
const legend = L.control({ position: 'bottomleft' });
legend.onAdd = () => { const d = L.DomUtil.create('div', 'map-legend small'); d.innerHTML = '<span><i style="border-color:#c50f1f"></i>通行止め</span>　<span><i style="border-color:#bc4b09;border-top-style:dashed"></i>時間帯規制</span>　<span><i style="border-color:#5b5fc7"></i>一方通行</span>　<span><i style="border-color:#e3008c"></i>この車には狭い道（拡大時）</span>'; return d; };
legend.addTo(map);
// 狭い道の色は、拡大したときだけ出す（広く見ると地図が埋まるため）
const syncNarrow = () => { const on = map.getZoom() >= 16; if (on && !map.hasLayer(layers.narrow)) layers.narrow.addTo(map); if (!on && map.hasLayer(layers.narrow)) map.removeLayer(layers.narrow); };
map.on('zoomend', syncNarrow);

const pinIcon = (k) => L.divIcon({ className: '', html: `<div class="pin pin--${k}"></div>`, iconSize: [22, 22], iconAnchor: [11, 22] });
function drawPins() {
  layers.pins.clearLayers();
  if (state.from) L.marker([state.from.lat, state.from.lon], { icon: pinIcon('from'), title: '出発地' }).addTo(layers.pins);
  if (state.to) L.marker([state.to.lat, state.to.lon], { icon: pinIcon('to'), title: '目的地' }).addTo(layers.pins);
}

map.on('click', (ev) => {
  if (state.nav) return;
  const p = { lon: +ev.latlng.lng.toFixed(6), lat: +ev.latlng.lat.toFixed(6) };
  const div = document.createElement('div');
  div.className = 'map-pop';
  div.innerHTML = inRegion(p)
    ? `<button type="button" class="f2-btn f2-btn--sm f2-btn--primary" data-k="to">ここを目的地に</button><button type="button" class="f2-btn f2-btn--sm f2-btn--secondary" data-k="from">ここを出発地に</button>`
    : '<span>対象の地域（点線の枠）の外です。</span>';
  div.addEventListener('click', (e2) => {
    const k = e2.target.closest('button')?.dataset.k;
    if (!k) return;
    setPoint(k, { ...p, label: `地図で選んだ地点（${p.lat.toFixed(4)}, ${p.lon.toFixed(4)}）` });
    map.closePopup();
  });
  L.popup().setLatLng(ev.latlng).setContent(div).openOn(map);
});

function setPoint(k, p) {
  state[k] = p;
  store.set(`navi-live.${k}`, p);
  state.hits[k] = null;
  state.result = null; state.selected = null;
  layers.routes.clearLayers();
  drawPins();
  render();
  if (state.from && state.to) map.fitBounds([[state.from.lat, state.from.lon], [state.to.lat, state.to.lon]], { padding: [40, 40] });
}

// ---------------------------------------------------------------- 道路網と経路

const covers = (outer, inner) => outer[0] <= inner[0] && outer[1] <= inner[1] && outer[2] >= inner[2] && outer[3] >= inner[3];

async function ensureNetwork(points) {
  const need = boundsFor(points, 500);
  if (state.net && covers(state.net.bbox, need)) return state.net;
  state.loading = { msg: '準備中', ratio: 0.05 };
  render();
  const onProgress = (msg, ratio) => { state.loading = { msg, ratio }; renderProgress(); };
  let net;
  try { net = await loadRegionChunks(points, { base: BASE, onProgress }); } catch (e) {
    console.warn('前もって作った道路網を読めないため、その場で組み立てます', e);
    net = null;
  }
  if (!net) try { net = await loadInWorker(points, onProgress); } catch (e) {
    if (!e.workerUnavailable) throw e;
    net = await loadNetwork(points, { base: BASE, onProgress }); // モジュールのワーカーが使えない環境
  }
  console.info('道路網', net.stats);
  net.graph = new RoadGraph(net.area);
  state.net = net;
  drawRegulations();
  return net;
}

function loadInWorker(points, onProgress) {
  return new Promise((resolve, reject) => {
    let wk;
    try { wk = new Worker(new URL('./loader-worker.js', import.meta.url), { type: 'module' }); } catch { reject(Object.assign(new Error('worker'), { workerUnavailable: true })); return; }
    wk.onmessage = ({ data }) => {
      if (data.type === 'progress') onProgress(data.msg, data.ratio);
      else { wk.terminate(); data.type === 'done' ? resolve(data.net) : reject(new Error(data.message)); }
    };
    wk.onerror = (e) => { wk.terminate(); reject(Object.assign(new Error(e.message || 'worker'), { workerUnavailable: true })); };
    wk.postMessage({ points, base: BASE });
  });
}

const linkLatLngs = (net, link, dir = 'f') => {
  const a = net.graph.node(link.from), b = net.graph.node(link.to);
  const pts = [[a.lat, a.lon], ...(link.shape || []).map((xy) => { const [lon, lat] = toLonLat(net.origin, xy); return [lat, lon]; }), [b.lat, b.lon]];
  return dir === 'f' ? pts : pts.reverse();
};

function drawRegulations() {
  const net = state.net;
  layers.reg.clearLayers(); layers.narrow.clearLayers();
  if (!net) return;
  const v = vehicle();
  for (const l of net.area.links) {
    let style = null, tip = '';
    if (l.restrictions?.noEntry) { style = { color: '#c50f1f', weight: 4 }; tip = '通行止め（JARTIC）'; }
    else if (l.timeRules?.length) { style = { color: '#bc4b09', weight: 3, dashArray: '6 5' }; tip = l.timeRules.map((r) => r.label).join('、'); }
    else if (l.oneway) { style = { color: '#5b5fc7', weight: 2, opacity: 0.7 }; tip = '一方通行（JARTIC）'; }
    if (style) L.polyline(linkLatLngs(net, l), { ...style, renderer: canvas, interactive: !!tip }).bindTooltip(tip, { sticky: true }).addTo(layers.reg);
    const lv = resolveWidth(l, v).level;
    if (lv >= 4) L.polyline(linkLatLngs(net, l), { color: '#e3008c', weight: lv >= 5 ? 4 : 2, opacity: 0.5, renderer: canvas, interactive: false }).addTo(layers.narrow);
  }
}

async function findRoutes() {
  if (!state.from || !state.to) return;
  state.error = null; state.result = null;
  try {
    const net = await ensureNetwork([state.from, state.to]);
    const a = nearestNode(net.area, net.origin, state.from), b = nearestNode(net.area, net.origin, state.to);
    state.snap = { from: a.distM, to: b.distM };
    state.loading = { msg: '経路を計算中', ratio: 0.97 };
    renderProgress();
    await new Promise((r) => setTimeout(r, 20));
    const options = { ...DEFAULT_OPTIONS, ...(state.useTime ? { departAt: hhmm(new Date()) } : {}) };
    const res = planRoutes(net.graph, [a.node.id, b.node.id], vehicle(), options);
    state.result = res;
    state.selected = res.ok ? res.candidates[0].id : null;
    say(res.ok ? `候補が ${res.candidates.length} 件見つかりました。` : res.message);
  } catch (e) {
    state.error = String(e.message || e);
  } finally {
    state.loading = null;
    drawRoutes();
    render();
  }
}

const routeLatLngs = (c) => c.arcs.flatMap((a, i) => { const pts = linkLatLngs(state.net, a.link, a.from === a.link.from ? 'f' : 'r'); return i ? pts.slice(1) : pts; });

function drawRoutes() {
  layers.routes.clearLayers();
  const r = state.result;
  if (!r?.ok) return;
  const sel = r.candidates.find((c) => c.id === state.selected);
  for (const c of r.candidates) if (c !== sel && !c.sameAs) L.polyline(routeLatLngs(c), { color: '#8a8886', weight: 6, opacity: 0.75 }).on('click', () => select(c.id)).addTo(layers.routes);
  if (sel) {
    const ll = routeLatLngs(sel);
    L.polyline(ll, { color: '#ffffff', weight: 10, opacity: 0.9, interactive: false }).addTo(layers.routes);
    L.polyline(ll, { color: '#5b5fc7', weight: 6, interactive: false }).addTo(layers.routes);
    if (!state.nav) map.fitBounds(L.latLngBounds(ll), { padding: [40, 40] });
  }
}

function select(id) { state.selected = id; drawRoutes(); render(); }

// ---------------------------------------------------------------- 案内（GPS で現在地を追う）

/** 道路データの切れ目でできた、ごく短い「やや右・やや左」の案内を前後にまとめる */
export function tidySteps(steps) {
  const out = [];
  for (let k = 0; k < steps.length; k++) {
    const st = steps[k], nx = steps[k + 1];
    if (k > 0 && nx && nx.kind !== 'arrive' && /^slight-/.test(st.maneuver || '') && (st.distanceM < 20 || nx.distanceM < 20)) { steps[k + 1] = { ...nx, distanceM: nx.distanceM + st.distanceM }; continue; }
    out.push(st);
  }
  return out;
}

function startNav() {
  const c = state.result?.candidates.find((x) => x.id === state.selected);
  if (!c) return;
  const steps = tidySteps(buildGuidance(state.net.graph, c));
  const line = routeLatLngs(c);
  const mLon = 111320 * Math.cos((line[0][0] * Math.PI) / 180);
  const xy = line.map(([lat, lon]) => [lon * mLon, lat * 111320]);
  const cumLine = [0];
  for (let i = 1; i < xy.length; i++) cumLine.push(cumLine[i - 1] + Math.hypot(xy[i][0] - xy[i - 1][0], xy[i][1] - xy[i - 1][1]));
  let acc = 0;
  const cum = steps.map((st) => (acc += st.distanceM));
  state.nav = { route: c, steps, cum, xy, cumLine, mLon, idx: 0, pos: null, along: 0, offRoute: false, watch: null, followed: true };
  if ('geolocation' in navigator) {
    state.nav.watch = navigator.geolocation.watchPosition(onPos, (err) => { state.nav && (state.nav.gpsError = err.message || '現在地を取得できません'); render(); }, { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 });
  }
  map.on('dragstart', () => { if (state.nav) state.nav.followed = false; });
  render();
}

function onPos(p) {
  const nav = state.nav;
  if (!nav) return;
  const { latitude: lat, longitude: lon } = p.coords;
  nav.pos = { lat, lon, acc: p.coords.accuracy };
  const px = lon * nav.mLon, py = lat * 111320;
  let best = Infinity, along = 0;
  for (let i = 1; i < nav.xy.length; i++) {
    const [ax, ay] = nav.xy[i - 1], [bx, by] = nav.xy[i];
    const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L2));
    const d = Math.hypot(ax + dx * t - px, ay + dy * t - py);
    if (d < best) { best = d; along = nav.cumLine[i - 1] + Math.sqrt(L2) * t; }
  }
  nav.offRoute = best > Math.max(50, p.coords.accuracy * 1.5);
  nav.along = along;
  nav.idx = Math.max(0, nav.cum.findIndex((c) => c > along + 8) - 1);
  if (nav.idx < 0) nav.idx = nav.steps.length - 1;
  layers.me.clearLayers();
  L.marker([lat, lon], { icon: L.divIcon({ className: '', html: '<div class="me-dot"></div>', iconSize: [18, 18], iconAnchor: [9, 9] }), interactive: false }).addTo(layers.me);
  if (nav.followed) map.setView([lat, lon], Math.max(map.getZoom(), 17));
  render();
}

function endNav() {
  if (state.nav?.watch != null) navigator.geolocation.clearWatch(state.nav.watch);
  state.nav = null;
  layers.me.clearLayers();
  drawRoutes();
  render();
}

async function rerouteFromHere() {
  const p = state.nav?.pos;
  if (!p) return;
  endNav();
  setPoint('from', { lon: p.lon, lat: p.lat, label: '現在地' });
  await findRoutes();
}

// ---------------------------------------------------------------- 画面

const ARROW = { straight: 'arrow-up', 'slight-left': 'arrow-left', left: 'arrow-left', 'sharp-left': 'arrow-left', 'slight-right': 'arrow-right', right: 'arrow-right', 'sharp-right': 'arrow-right' };

function pointBlock(k) {
  const p = state[k], label = k === 'from' ? '出発地' : '目的地';
  const hits = state.hits[k];
  return `
    <div class="pt">
      <span class="pt__dot pt__dot--${k}" aria-hidden="true"></span>
      <span class="pt__name">${label}：${p ? esc(p.label) : '<span class="muted">未設定</span>'}</span>
      <form class="pt__row" data-search="${k}" role="search">
        <input class="f2-input" type="search" name="q" placeholder="住所・駅・施設名で検索" aria-label="${label}を検索" value="${esc(state.query[k])}" autocomplete="off">
        <button type="submit" class="f2-btn f2-btn--secondary">${icon('search')}検索</button>
        ${k === 'from' ? `<button type="button" class="f2-btn f2-btn--subtle" data-action="here">${icon('location')}現在地</button>` : ''}
      </form>
      ${hits ? (hits.length ? `<ul class="hits">${hits.map((h, i) => `<li><button type="button" data-hit="${k}:${i}" ${h.in ? '' : 'class="out"'}>${icon('location')}<span>${esc(h.name)}${h.in ? '' : '（対象の地域の外）'}</span></button></li>`).join('')}</ul>`
        : '<p class="small muted pt__row">見つかりませんでした。地図をタップして選ぶこともできます。</p>') : ''}
    </div>`;
}

function candCard(c, maxLoad) {
  const arrive = new Date(Date.now() + c.timeS * 1000);
  const conf = { 高: 'success', 中: 'warning', 低: 'danger' }[c.confidence];
  const pct = Math.max(4, Math.round((c.load / Math.max(maxLoad, 1)) * 100));
  const same = c.sameAs ? state.result.candidates.find((x) => x.id === c.sameAs) : null;
  return `
    <label class="cand">
      <input type="radio" name="cand" value="${c.id}" ${state.selected === c.id ? 'checked' : ''} data-action="select">
      <span class="cand__head">
        <span class="cand__name">${esc(c.label)}</span>
        <span class="f2-badge f2-badge--${conf}" title="幅員などの実測データの割合">データの確度 ${c.confidence}</span>
        <span class="cand__sel">${icon('check')}選択中</span>
      </span>
      ${same ? `<span class="small muted" style="display:block;margin-top:var(--space-xs)">「${esc(same.label)}」と同じ経路です。</span>` : ''}
      <span class="cand__nums">
        <span><span class="num__label">所要時間</span><span class="num__value">${c.timeMin}</span><span class="num__unit">分</span><span class="num__label">${clock(arrive)} 着</span></span>
        <span><span class="num__label">距離</span><span class="num__value">${km(c.distanceM)}</span><span class="num__unit">km</span></span>
        <span><span class="num__label">運転負荷</span><span class="num__value">${c.load.toFixed(1)}</span><span class="num__unit">点</span>
          <span class="meter" aria-hidden="true"><span class="meter__track"><span class="meter__bar" style="width:${pct}%;display:block"></span></span></span></span>
      </span>
      <span class="cand__sub">
        <span><span class="num__label">走りやすさ</span><span class="stars" aria-label="5 段階中 ${c.stars}">${'★'.repeat(c.stars)}<span class="stars__off">${'★'.repeat(5 - c.stars)}</span></span></span>
        <span><span class="num__label">狭い道（レベル 3 以上）</span><span class="cand__narrow">${fmtDist(c.narrowM)}</span></span>
      </span>
      <ul class="reasons" aria-label="推奨の根拠">${c.reasons.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>
      ${c.caveats.length ? `<ul class="caveats" aria-label="データについての注意">${c.caveats.map((t) => `<li>${icon('status-info')}<span>${esc(t)}</span></li>`).join('')}</ul>` : ''}
    </label>`;
}

function progressHtml() {
  const l = state.loading;
  return `<div class="f2-progress" id="prog"><div class="f2-progress__head"><span class="f2-progress__label">${esc(l.msg)}</span><span class="f2-progress__value">${Math.round(l.ratio * 100)}%</span></div>
    <div class="f2-progress__track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(l.ratio * 100)}"><div class="f2-progress__bar" style="width:${l.ratio * 100}%"></div></div></div>`;
}
function renderProgress() { const el = document.getElementById('prog'); if (el && state.loading) el.outerHTML = progressHtml(); }

function screenPlan() {
  const r = state.result;
  const ready = state.from && state.to;
  const vOpts = VEHICLE_SPECS.map((s) => `<option value="${s.id}" ${s.id === state.vehicleId ? 'selected' : ''}>${esc(specName(s))}（全幅 ${s.widthMm.toLocaleString('ja-JP')} mm）</option>`).join('');
  let out = `
    <section class="section" aria-labelledby="h-pts"><h2 id="h-pts" class="screen-title">どこへ行きますか</h2>
      ${pointBlock('from')}${pointBlock('to')}
      <p class="small muted">地図をタップしても選べます。対象は点線の枠の中（${esc(REGION.name)}）です。</p>
    </section>
    <section class="section" aria-labelledby="h-veh"><h3 id="h-veh">車両</h3>
      <div class="f2-field"><label class="f2-label" for="veh">車種</label>
        <select class="f2-select" id="veh" data-action="vehicle">${vOpts}</select></div>
      <label class="f2-check small" style="margin-top:var(--space-sm);display:flex;gap:var(--space-xs);align-items:center">
        <input type="checkbox" data-action="usetime" ${state.useTime ? 'checked' : ''}> いまの時刻の時間帯規制（通学路の通行止めなど）を考える</label>
    </section>
    <div class="row">
      <button type="button" class="f2-btn f2-btn--primary f2-btn--lg" data-action="find" ${ready && !state.loading ? '' : 'aria-disabled="true"'}>${icon('search')}経路を探す</button>
      ${ready ? '' : '<span class="f2-hint">出発地と目的地を決めてください。</span>'}
    </div>`;
  if (state.loading) out += progressHtml();
  if (state.error) out += `<div class="f2-alert f2-alert--danger" role="alert">${icon('status-error')}<div class="f2-alert__body"><p class="f2-alert__title">${esc(state.error)}</p></div></div>`;
  if (r && !r.ok) out += `<div class="f2-alert f2-alert--danger" role="alert">${icon('status-error')}<div class="f2-alert__body"><p class="f2-alert__title">${esc(r.message)}</p></div></div>`;
  if (r?.ok) {
    const maxLoad = Math.max(...r.candidates.map((c) => c.load));
    const far = Math.max(state.snap.from, state.snap.to) > 120;
    out += `${far ? `<div class="f2-alert f2-alert--warning">${icon('status-warning')}<div class="f2-alert__body"><p class="f2-alert__title">地点から道路まで ${Math.round(Math.max(state.snap.from, state.snap.to))} m 離れています。</p><div class="f2-alert__text">いちばん近い道路から計算しました。</div></div></div>` : ''}
      <fieldset class="cands"><legend>候補の比較</legend>${r.candidates.map((c) => candCard(c, maxLoad)).join('')}</fieldset>
      ${r.blocked?.length ? `<details class="blocked-list"><summary>条件で除外した区間（${r.blocked.length}）</summary><ul>${r.blocked.slice(0, 40).map((b) => `<li>${esc(b.text)}</li>`).join('')}</ul></details>` : ''}
      <div class="row"><span class="grow"></span><button type="button" class="f2-btn f2-btn--primary f2-btn--lg" data-action="start">${icon('play')}案内開始</button></div>`;
  }
  out += `<p class="small muted">判定に使った車両: ${esc(describeVehicle(vehicle()))}。運転負荷の係数は${PARAMS_STATUS}です。
    規制は JARTIC のデータで、すべてではありません。実際の運転では現地の標識に従ってください。</p>
    <p class="small muted">${esc(LIVE_ATTRIBUTION)}</p>`;
  return out;
}

function screenNav() {
  const nav = state.nav, steps = nav.steps;
  const next = steps[Math.min(nav.idx + 1, steps.length - 1)];
  const toNext = Math.max(0, nav.cum[Math.min(nav.idx + 1, steps.length - 1)] - nav.along);
  const remain = Math.max(0, nav.route.distanceM - nav.along);
  const arrive = new Date(Date.now() + nav.route.timeS * (remain / nav.route.distanceM) * 1000);
  const banner = document.getElementById('banner');
  banner.hidden = false;
  banner.innerHTML = `${icon(next.kind === 'arrive' ? 'flag' : ARROW[next.maneuver] || 'arrow-up', 24)}<div><div class="d">${nav.pos ? fmtDist(toNext) + ' 先' : '現在地を待っています'}</div><div class="t">${esc(next.text)}</div>
    <div class="s">残り ${km(remain)} km・${clock(arrive)} 着${nav.offRoute ? '・経路から外れています' : ''}</div></div>`;
  return `
    <h2 class="screen-title">案内中（${esc(nav.route.label)}）</h2>
    ${nav.gpsError ? `<div class="f2-alert f2-alert--warning">${icon('status-warning')}<div class="f2-alert__body"><p class="f2-alert__title">${esc(nav.gpsError)}</p><div class="f2-alert__text">位置情報の利用を許可してください。</div></div></div>` : ''}
    ${nav.offRoute ? `<div class="f2-alert f2-alert--warning">${icon('status-warning')}<div class="f2-alert__body"><p class="f2-alert__title">経路から外れています。</p></div></div>
      <button type="button" class="f2-btn f2-btn--primary" data-action="reroute">${icon('refresh')}現在地から探し直す</button>` : ''}
    <ol class="steps-live">${steps.map((st, k) => `<li ${k === nav.idx + 1 ? 'aria-current="step"' : ''} data-done="${k <= nav.idx}"><span>${esc(st.text)}</span><span class="d">${k ? fmtDist(st.distanceM) : ''}</span></li>`).join('')}</ol>
    <div class="row">
      <button type="button" class="f2-btn f2-btn--subtle" data-action="end">案内を終了</button><span class="grow"></span>
      ${nav.followed ? '' : `<button type="button" class="f2-btn f2-btn--secondary" data-action="follow">${icon('location')}現在地に戻る</button>`}
    </div>
    <p class="small muted">音声・車線の案内はまだありません。運転中は画面を操作しないでください。</p>`;
}

function render() {
  const panel = document.getElementById('panel');
  if (!state.nav) document.getElementById('banner').hidden = true;
  panel.innerHTML = state.nav ? screenNav() : screenPlan();
}

// ---------------------------------------------------------------- 操作

const panel = document.getElementById('panel');
panel.addEventListener('submit', async (ev) => {
  const k = ev.target.dataset.search;
  if (!k) return;
  ev.preventDefault();
  const q = ev.target.q.value.trim();
  state.query[k] = q;
  if (!q) return;
  try {
    const hits = await searchPlaces(q);
    state.hits[k] = hits.map((h) => ({ ...h, in: inRegion(h) })).sort((a, b) => b.in - a.in);
  } catch (e) { state.hits[k] = []; state.error = String(e.message || e); }
  render();
});
panel.addEventListener('input', (ev) => { const f = ev.target.closest('form[data-search]'); if (f) state.query[f.dataset.search] = ev.target.value; });
panel.addEventListener('change', (ev) => {
  const a = ev.target.dataset.action;
  if (a === 'vehicle') { state.vehicleId = ev.target.value; store.set('navi-live.vehicle', state.vehicleId); state.result = null; layers.routes.clearLayers(); drawRegulations(); render(); }
  if (a === 'usetime') { state.useTime = ev.target.checked; state.result = null; layers.routes.clearLayers(); render(); }
  if (a === 'select') select(ev.target.value);
});
panel.addEventListener('click', (ev) => {
  const hit = ev.target.closest('[data-hit]');
  if (hit) {
    const [k, i] = hit.dataset.hit.split(':');
    const h = state.hits[k][+i];
    if (!h.in) { state.error = `「${h.name}」は対象の地域の外です。`; render(); return; }
    state.error = null;
    setPoint(k, { lon: h.lon, lat: h.lat, label: h.name });
    return;
  }
  const btn = ev.target.closest('[data-action]');
  if (!btn || btn.getAttribute('aria-disabled') === 'true') return;
  const a = btn.dataset.action;
  if (a === 'find') findRoutes();
  else if (a === 'start') startNav();
  else if (a === 'end') endNav();
  else if (a === 'reroute') rerouteFromHere();
  else if (a === 'follow') { state.nav.followed = true; if (state.nav.pos) map.setView([state.nav.pos.lat, state.nav.pos.lon], 17); render(); }
  else if (a === 'here') {
    if (!('geolocation' in navigator)) { state.error = 'この端末では現在地を使えません。'; render(); return; }
    navigator.geolocation.getCurrentPosition((p) => {
      const pt = { lon: p.coords.longitude, lat: p.coords.latitude, label: '現在地' };
      if (!inRegion(pt)) { state.error = '現在地が対象の地域の外です。地図をタップするか、住所で選んでください。'; render(); return; }
      state.error = null;
      setPoint('from', pt);
    }, (err) => { state.error = `現在地を取得できませんでした（${err.message}）`; render(); }, { enableHighAccuracy: true, timeout: 15000 });
  }
});

drawPins();
render();
if (state.from && state.to) map.fitBounds([[state.from.lat, state.from.lon], [state.to.lat, state.to.lon]], { padding: [40, 40] });
