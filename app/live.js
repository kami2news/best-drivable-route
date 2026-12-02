// 実地図版（DEC-016）: 旭区・瀬谷区・保土ケ谷区・緑区とその周辺で、実際の道路データから経路を出す。
// 流れ: 出発地（現在地・住所検索・地図をタップ）と目的地を決める → 車両を選ぶ → 経路を探す
//       → 候補を比べる（自動では案内を始めない。要件 2-1）→ 案内開始（GPS で現在地を追う）
import { RoadGraph, DEFAULT_OPTIONS, planRoutes, resolveWidth, describeVehicle, PARAMS_STATUS } from '../engine/index.js';
import { VEHICLE_SPECS, specName, specToVehicle } from '../data/vehicles.js';
import { REGION, LIVE_ATTRIBUTION, loadNetwork, loadRegionChunks, boundsFor, inRegion, nearestNode, toLonLat, searchPlaces } from './loader.js';
import { icon } from './icons.js';
import { createNavMap } from './navmap.js';
import { attachMapDetail } from './mapdetail.js';
import { loadSearchIndex, searchIndex } from './search.js';
import { buildDriveModel, snapToRoute, driveState, shortText, subText, voiceFor, hazardText, hazardVoice } from './guidance.js';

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

// ---------------------------------------------------------------- 地図（ナビ用に描き直した地理院ベクトル地図）
let follow = true;
const nm = await createNavMap('map', {
  center: [139.535, 35.475], zoom: 12.5, region: REGION.bbox,
  onClick: (at) => onMapClick(at),
  onUserMove: () => { if (state.nav && follow) { follow = false; render(); } },
});
nm.onAltClick = (id) => select(id);
globalThis.navMap = nm.map; // 確認用（開発者ツールから地図を動かす）
const detailCtl = attachMapDetail(nm, { base: BASE });
const inset = nm.createInset(document.getElementById('inset'));
// 地図の設定（施設の種類・向き・立体の建物）。docs/map-elements-research.md の 6
const mapOpts = store.get('navi-live.mapopts', { poiKinds: ['fuel', 'grocery'], north: false, b3d: true });
nm.setOptions(mapOpts);
const drawPins = () => nm.setPins(state.from && [state.from.lon, state.from.lat], state.to && [state.to.lon, state.to.lat]);

function onMapClick([lon, lat]) {
  if (state.nav) return;
  const p = { lon: +lon.toFixed(6), lat: +lat.toFixed(6) };
  const div = document.createElement('div');
  div.className = 'map-pop';
  div.innerHTML = inRegion(p)
    ? `<button type="button" class="f2-btn f2-btn--sm f2-btn--primary" data-k="to">ここを目的地に</button><button type="button" class="f2-btn f2-btn--sm f2-btn--secondary" data-k="from">ここを出発地に</button>`
    : '<span>対象の地域（点線の枠）の外です。</span>';
  div.addEventListener('click', (e2) => {
    const k = e2.target.closest('button')?.dataset.k;
    if (!k) return;
    setPoint(k, { ...p, label: `地図で選んだ地点（${p.lat.toFixed(4)}, ${p.lon.toFixed(4)}）` });
    nm.closePopup();
  });
  nm.popup([lon, lat], div);
}

function setPoint(k, p) {
  state[k] = p;
  store.set(`navi-live.${k}`, p);
  state.hits[k] = null;
  state.result = null; state.selected = null;
  nm.setRoutes([], null);
  drawPins();
  render();
  if (state.from && state.to) nm.fit([[state.from.lon, state.from.lat], [state.to.lon, state.to.lat]], 60);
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

const linkCoords = (net, link, dir = 'f') => {
  const a = net.graph.node(link.from), b = net.graph.node(link.to);
  const pts = [[a.lon, a.lat], ...(link.shape || []).map((xy) => toLonLat(net.origin, xy)), [b.lon, b.lat]];
  return dir === 'f' ? pts : pts.reverse();
};

function drawRegulations() {
  const net = state.net;
  if (!net) { nm.setRegulations([]); nm.setNarrow([]); return; }
  const v = vehicle(), regs = [], narrow = [];
  for (const l of net.area.links) {
    if (l.restrictions?.noEntry) regs.push({ kind: 'closed', coords: linkCoords(net, l) });
    else if (l.timeRules?.length) regs.push({ kind: 'timed', coords: linkCoords(net, l), tip: l.timeRules.map((r) => r.label).join('、') });
    else if (l.oneway) regs.push({ kind: 'oneway', coords: linkCoords(net, l) });
    const lv = resolveWidth(l, v).level;
    if (lv >= 4) narrow.push({ lv, coords: linkCoords(net, l) });
  }
  nm.setRegulations(regs);
  nm.setNarrow(narrow);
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

const routeCoords = (c) => c.arcs.flatMap((a, i) => { const pts = linkCoords(state.net, a.link, a.from === a.link.from ? 'f' : 'r'); return i ? pts.slice(1) : pts; });

function drawRoutes() {
  const r = state.result;
  if (!r?.ok) { nm.setRoutes([], null); return; }
  const sel = r.candidates.find((c) => c.id === state.selected);
  const alts = r.candidates.filter((c) => c !== sel && !c.sameAs).map((c) => ({ id: c.id, coords: routeCoords(c) }));
  const selCoords = sel ? routeCoords(sel) : null;
  nm.setRoutes(alts, selCoords);
  if (sel && !state.nav) nm.fit(selCoords, 60);
}

function select(id) { state.selected = id; drawRoutes(); render(); }

// ---------------------------------------------------------------- 案内（GPS で現在地を追う）

// ---------------------------------------------------------------- 走行中の案内（DEC-019）

const speech = {
  on: store.get('navi-live.voice', true),
  say(text) {
    if (!this.on || !('speechSynthesis' in globalThis) || !text) return;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'ja-JP'; u.rate = 1.05;
    const v = speechSynthesis.getVoices().find((x) => x.lang?.startsWith('ja'));
    if (v) u.voice = v;
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  },
};
let wakeLock = null;

function startNav(route = state.result?.candidates.find((x) => x.id === state.selected), { sim = false, quiet = false } = {}) {
  if (!route) return;
  const net = state.net;
  const model = buildDriveModel(net.graph, route, null, (link, dir) => linkCoords(net, link, dir), vehicle());
  const prevSim = state.nav?.sim;
  if (state.nav?.watch != null) navigator.geolocation.clearWatch(state.nav.watch);
  state.nav = { route, model, along: 0, pos: null, offM: 0, offSince: null, spoken: new Set(), watch: null, sim: null, st: driveState(model, 0), rerouting: false, showList: false };
  follow = true;
  document.querySelector('.live').classList.add('live--driving');
  nm.setNarrowVisible(false);
  nm.setDriving(true);
  detailCtl.pause(routeDetail(model, net));
  inset.hide();
  nm.map.resize();
  if (!quiet) speech.say(`${route.label}で案内を開始します。${shortText(model.steps[1] ?? model.steps[0])}まで ${Math.round(model.steps[1]?.at ?? 0)} メートルです`);
  navigator.wakeLock?.request('screen').then((l) => { wakeLock = l; }).catch(() => {});
  if (sim || prevSim) startSim();
  else if ('geolocation' in navigator) {
    state.nav.watch = navigator.geolocation.watchPosition(onPos, (err) => { if (state.nav) { state.nav.gpsError = err.message || '現在地を取得できません'; render(); } }, { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 });
  }
  render();
}

/** 走行中に地図に出す、経路の上の信号・交差点名・一時停止・踏切・目印 */
function routeDetail(model, net) {
  const f = (lon, lat, props) => ({ type: 'Feature', properties: props, geometry: { type: 'Point', coordinates: [lon, lat] } });
  const out = [];
  for (const n of model.nodesAlong) {
    const nd = net.graph.node(n.id);
    if (n.signal) out.push(f(nd.lon, nd.lat, { key: `s:${n.id}`, kind: 'signal' }));
    else if (n.stop) out.push(f(nd.lon, nd.lat, { key: `t:${n.id}`, kind: 'stop' }));
    if (n.name) out.push(f(nd.lon, nd.lat, { key: `n:${n.id}`, kind: 'isec', name: n.name }));
  }
  for (const h of model.hazards) if (h.kind === 'crossing') out.push(f(h.lonlat[0], h.lonlat[1], { key: `x:${h.at0}`, kind: 'crossing' }));
  for (const st of model.steps) if (st.landmark) { const [lon, lat] = toLonLat(net.origin, [st.landmark.x, st.landmark.y]); out.push(f(lon, lat, { key: `l:${st.landmark.id}`, kind: 'landmark', name: st.landmark.name })); }
  return out;
}

/** 曲がる交差点の拡大図: 300 m 手前から、通り過ぎるまで */
function updateInset(nav) {
  const st = nav.st, n = st.next;
  const want = n.kind === 'turn' && st.toNext < 300 && nav.offSince == null;
  if (!want) { if (nav.insetFor != null) { inset.hide(); nav.insetFor = null; } return; }
  if (nav.insetFor === n.at) return;
  nav.insetFor = n.at;
  const m = nav.model, nd = state.net.graph.node(n.nodeId);
  const i0 = m.cumLine.findIndex((c) => c >= n.at - 140), i1 = m.cumLine.findIndex((c) => c >= n.at + 90);
  const coords = m.line.slice(Math.max(0, i0), i1 < 0 ? m.line.length : i1 + 1);
  // 入ってくる向き: 交差点の 30 m 手前から交差点まで
  const at = (d) => { const k = Math.max(1, m.cumLine.findIndex((c) => c >= d)); const kk = k < 1 ? m.line.length - 1 : k; const [p0, p1] = [m.line[kk - 1], m.line[kk]]; const t = (d - m.cumLine[kk - 1]) / Math.max(1e-6, m.cumLine[kk] - m.cumLine[kk - 1]); return [p0[0] + (p1[0] - p0[0]) * t, p0[1] + (p1[1] - p0[1]) * t]; };
  const bear = (a, b) => ((Math.atan2((b[0] - a[0]) * m.mLon, (b[1] - a[1]) * 111320) * 180) / Math.PI + 360) % 360;
  const bearing = bear(at(Math.max(0, n.at - 30)), at(n.at));
  const end = at(Math.min(m.totalM, n.at + 70)), endBearing = bear(at(Math.min(m.totalM, n.at + 50)), end);
  inset.show({ center: [nd.lon, nd.lat], bearing, coords: coords.concat([end]), end, endBearing });
}

/** 試走: GPS なしで、道路の速さの 3 倍で経路を進む（家で確かめる用） */
function startSim() {
  const nav = state.nav;
  if (nav.watch != null) { navigator.geolocation.clearWatch(nav.watch); nav.watch = null; }
  let along = nav.along;
  nav.sim = setInterval(() => {
    if (!state.nav) return;
    const la = nav.model.linksAlong.find((x) => x.at1 >= along) ?? nav.model.linksAlong.at(-1);
    along = Math.min(nav.model.totalM, along + ((la.link.speedKmh ?? 30) / 3.6) * 3 * 0.5);
    const i = nav.model.cumLine.findIndex((c) => c >= along);
    const k = Math.max(1, i < 0 ? nav.model.line.length - 1 : i);
    const [a, b] = [nav.model.line[k - 1], nav.model.line[k]];
    const t = (along - nav.model.cumLine[k - 1]) / Math.max(1e-6, nav.model.cumLine[k] - nav.model.cumLine[k - 1]);
    onPos({ coords: { longitude: a[0] + (b[0] - a[0]) * t, latitude: a[1] + (b[1] - a[1]) * t, accuracy: 5, heading: null, speed: (la.link.speedKmh ?? 30) / 3.6 } });
    if (along >= nav.model.totalM) { clearInterval(nav.sim); nav.sim = 'done'; }
  }, 500);
}

function onPos(p) {
  const nav = state.nav;
  if (!nav) return;
  const { latitude: lat, longitude: lon, accuracy } = p.coords;
  nav.pos = { lat, lon, acc: accuracy };
  const snap = snapToRoute(nav.model, [lon, lat], nav.along);
  nav.offM = snap.offM;
  const off = snap.offM > Math.max(40, (accuracy || 0) * 1.5);
  if (off) nav.offSince ??= Date.now(); else nav.offSince = null;
  if (!off) nav.along = Math.max(nav.along - 30, snap.along); // GPS の揺れで少し戻るのは許すが、大きくは戻さない
  nav.st = driveState(nav.model, nav.along);
  const la = nav.model.linksAlong.find((x) => x.at1 >= nav.along);
  if (!off) speech.say(voiceFor(nav.st, nav.spoken, la?.link.speedKmh ?? 40) ?? hazardVoice(nav.st, nav.spoken));
  // 速さで地図の細かさを変える（30 km/h・60 km/h）。GPS が速さを出さないときは位置の変化から求める
  const now = Date.now();
  let mps = p.coords.speed;
  if (mps == null && nav.prev) { const dt = (now - nav.prev.t) / 1000; if (dt > 0.3) mps = Math.hypot((lon - nav.prev.lon) * nav.model.mLon, (lat - nav.prev.lat) * 111320) / dt; }
  nav.prev = { lon, lat, t: now };
  if (mps != null) { nav.kmh = mps * 3.6; nm.setSpeedLevel(nav.kmh > 60 ? 2 : nav.kmh > 30 ? 1 : 0); }
  updateInset(nav);
  // 外れて 6 秒続いたら、現在地から自動で探し直す
  if (off && nav.offSince && Date.now() - nav.offSince > 6000 && !nav.rerouting) autoReroute();
  let bearing = off ? p.coords.heading : snap.bearing;
  if (bearing == null || Number.isNaN(bearing)) bearing = snap.bearing;
  nm.setMe([lon, lat], bearing, follow, nav.st.toNext < 160 && nav.st.next.kind !== 'arrive' ? 18 : 17);
  if (nav.st.next.kind === 'arrive' && nav.st.toNext < 25) arrive();
  renderDrive();
}

function arrive() {
  const nav = state.nav;
  if (nav.arrived) return;
  nav.arrived = true;
  speech.say('目的地に到着しました。案内を終了します');
  if (nav.sim && nav.sim !== 'done') clearInterval(nav.sim);
  if (nav.watch != null) navigator.geolocation.clearWatch(nav.watch);
}

async function autoReroute() {
  const nav = state.nav, p = nav.pos;
  nav.rerouting = true;
  renderDrive();
  try {
    const net = await ensureNetwork([{ lon: p.lon, lat: p.lat }, state.to]);
    const a = nearestNode(net.area, net.origin, p), b = nearestNode(net.area, net.origin, state.to);
    const options = { ...DEFAULT_OPTIONS, ...(state.useTime ? { departAt: hhmm(new Date()) } : {}) };
    const res = planRoutes(net.graph, [a.node.id, b.node.id], vehicle(), options);
    if (!res.ok) throw new Error(res.message);
    const pick = res.candidates.find((c) => c.label === nav.route.label) ?? res.candidates[0];
    state.result = res; state.selected = pick.id;
    speech.say('ルートを探し直しました');
    startNav(pick, { quiet: true });
    drawRoutes();
  } catch (e) {
    if (state.nav) { state.nav.rerouting = false; state.nav.offSince = Date.now(); state.nav.rerouteError = String(e.message || e); renderDrive(); }
  }
}

function endNav() {
  const nav = state.nav;
  if (nav?.watch != null) navigator.geolocation.clearWatch(nav.watch);
  if (nav?.sim && nav.sim !== 'done') clearInterval(nav.sim);
  speechSynthesis?.cancel?.();
  wakeLock?.release?.().catch(() => {}); wakeLock = null;
  state.nav = null;
  document.querySelector('.live').classList.remove('live--driving');
  nm.setNarrowVisible(true);
  nm.setDriving(false);
  detailCtl.resume();
  inset.hide();
  nm.setMe(null);
  nm.resetView();
  nm.map.resize();
  drawRoutes();
  render();
}

// ---------------------------------------------------------------- 画面

const ARROW = { straight: 'arrow-up', 'slight-left': 'arrow-left', left: 'arrow-left', 'sharp-left': 'arrow-left', 'slight-right': 'arrow-right', right: 'arrow-right', 'sharp-right': 'arrow-right' };

function hitsHtml(k) {
  const hits = state.hits[k];
  if (!hits) return '';
  if (!hits.length) return '<p class="small muted">見つかりませんでした。地図をタップして選ぶこともできます。</p>';
  return `<ul class="hits">${hits.map((h, i) => `<li><button type="button" data-hit="${k}:${i}" ${h.in ? '' : 'class="out"'}>${icon('location')}<span class="hit__t"><span>${esc(h.name)}</span>
    <span class="small muted">${esc([h.sub, h.distM != null ? fmtDist(h.distM) : '', h.in ? '' : '対象の地域の外'].filter(Boolean).join('・'))}</span></span></button></li>`).join('')}</ul>`;
}
const renderHits = (k) => { const el = document.getElementById(`hits-${k}`); if (el) el.innerHTML = hitsHtml(k); };
/** 探す: 地域の索引（施設・駅・バス停）を先に、国土地理院の住所・地名検索を後に。近い順 */
const SEARCH_URL = new URL('data/regions/yokohama-west-search.json.gz', BASE).href;
function nearPoint() { const c = nm.map.getCenter(); return state.from && state.from.label !== '現在地' ? { lon: c.lng, lat: c.lat } : state.from ?? { lon: c.lng, lat: c.lat }; }
async function localHits(q) {
  try { return searchIndex(await loadSearchIndex(SEARCH_URL), q, nearPoint(), 15); } catch { return []; }
}

function pointBlock(k) {
  const p = state[k], label = k === 'from' ? '出発地' : '目的地';
  const hits = state.hits[k];
  return `
    <div class="pt">
      <span class="pt__dot pt__dot--${k}" aria-hidden="true"></span>
      <span class="pt__name">${label}：${p ? esc(p.label) : '<span class="muted">未設定</span>'}</span>
      <form class="pt__row" data-search="${k}" role="search">
        <input class="f2-input" type="search" name="q" placeholder="店名・駅・住所（例: セブン 鶴ヶ峰）" aria-label="${label}を検索" value="${esc(state.query[k])}" autocomplete="off">
        <button type="submit" class="f2-btn f2-btn--secondary">${icon('search')}検索</button>
        ${k === 'from' ? `<button type="button" class="f2-btn f2-btn--subtle" data-action="here">${icon('location')}現在地</button>` : ''}
      </form>
      <div class="hits-wrap" id="hits-${k}">${hitsHtml(k)}</div>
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
      <p class="small muted">地図の線：<span style="color:#c50f1f">━ 通行止め</span>　<span style="color:#bc4b09">┅ 時間帯規制</span>　<span style="color:#5b5fc7">→ 一方通行</span>　<span style="color:#e3008c">━ この車には狭い道</span>（規制と狭い道は拡大すると出ます）</p>
      <div class="row"><button type="button" class="f2-btn f2-btn--subtle f2-btn--sm" data-action="theme">${nm.dark ? '昼の地図にする' : '夜の地図にする'}</button></div>
    </section>
    <section class="section" aria-labelledby="h-veh"><h3 id="h-veh">車両</h3>
      <div class="f2-field"><label class="f2-label" for="veh">車種</label>
        <select class="f2-select" id="veh" data-action="vehicle">${vOpts}</select></div>
      <label class="f2-check small" style="margin-top:var(--space-sm);display:flex;gap:var(--space-xs);align-items:center">
        <input type="checkbox" data-action="usetime" ${state.useTime ? 'checked' : ''}> いまの時刻の時間帯規制（通学路の通行止めなど）を考える</label>
    </section>
    <details class="section map-opts"><summary>地図の設定</summary>
      <fieldset class="opts"><legend class="small">施設のアイコン（止まっているときだけ出します）</legend>
        ${[['fuel', 'ガソリンスタンド'], ['grocery', 'コンビニ・スーパー'], ['parking', '駐車場（名前のあるもの）']].map(([k, t]) => `<label class="f2-check small"><input type="checkbox" data-opt="poi" value="${k}" ${mapOpts.poiKinds.includes(k) ? 'checked' : ''}> ${t}</label>`).join('')}
      </fieldset>
      <fieldset class="opts"><legend class="small">案内中の地図の向き</legend>
        <label class="f2-check small"><input type="radio" name="north" data-opt="north" value="0" ${mapOpts.north ? '' : 'checked'}> 進行方向が上</label>
        <label class="f2-check small"><input type="radio" name="north" data-opt="north" value="1" ${mapOpts.north ? 'checked' : ''}> 北が上</label>
      </fieldset>
      <label class="f2-check small"><input type="checkbox" data-opt="b3d" ${mapOpts.b3d ? 'checked' : ''}> 拡大したとき建物を立体にする（案内中はいつも平面）</label>
    </details>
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
      <div class="row"><span class="grow"></span><button type="button" class="f2-btn f2-btn--secondary" data-action="sim">試走（GPS なし）</button><button type="button" class="f2-btn f2-btn--primary f2-btn--lg" data-action="start">${icon('play')}案内開始</button></div>`;
  }
  out += `<p class="small muted">判定に使った車両: ${esc(describeVehicle(vehicle()))}。運転負荷の係数は${PARAMS_STATUS}です。
    規制は JARTIC のデータで、すべてではありません。実際の運転では現地の標識に従ってください。</p>
    <p class="small muted">${esc(LIVE_ATTRIBUTION)}</p>`;
  return out;
}

const ARROW_SVG = (m, size = 64) => {
  const rot = { straight: 0, 'slight-left': -40, left: -90, 'sharp-left': -135, 'slight-right': 40, right: 90, 'sharp-right': 135 }[m] ?? 0;
  if (m === 'arrive') return `<svg width="${size}" height="${size}" viewBox="0 0 64 64" aria-hidden="true"><path d="M18 56V8M18 10h28l-6 9 6 9H18" fill="none" stroke="currentColor" stroke-width="6" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
  // 下から来て、交差点（中央）で向きを変える矢印
  const r = (rot * Math.PI) / 180, ex = 32 + Math.sin(r) * 22, ey = 30 - Math.cos(r) * 22;
  const hx = Math.sin(r), hy = -Math.cos(r), px = -hy, py = hx;
  return `<svg width="${size}" height="${size}" viewBox="0 0 64 64" aria-hidden="true"><path d="M32 60V30L${ex.toFixed(1)} ${ey.toFixed(1)}" fill="none" stroke="currentColor" stroke-width="7" stroke-linejoin="round" stroke-linecap="round"/>
    <path d="M${(ex + hx * 6).toFixed(1)} ${(ey + hy * 6).toFixed(1)}L${(ex - hx * 6 + px * 9).toFixed(1)} ${(ey - hy * 6 + py * 9).toFixed(1)}L${(ex - hx * 6 - px * 9).toFixed(1)} ${(ey - hy * 6 - py * 9).toFixed(1)}Z" fill="currentColor"/></svg>`;
};

/** 走行中の画面（上の案内カード・下の帯）。位置が変わるたびに書き換える */
function renderDrive() {
  const nav = state.nav;
  if (!nav) return;
  const st = nav.st, n = st.next;
  const banner = document.getElementById('banner'), bar = document.getElementById('drivebar');
  banner.hidden = false; bar.hidden = false;
  const off = nav.offSince != null;
  const sub = subText(n);
  banner.innerHTML = nav.arrived ? `<div class="drive__arrow">${ARROW_SVG('arrive')}</div><div class="drive__main"><div class="drive__text">目的地に到着しました</div></div>`
    : off ? `<div class="drive__main"><div class="drive__text">${nav.rerouting ? 'ルートを探し直しています…' : '経路から外れています'}</div><div class="drive__sub">${esc(nav.rerouteError ?? 'このまま進むと、現在地から探し直します')}</div></div>`
    : `<div class="drive__arrow">${ARROW_SVG(n.kind === 'arrive' ? 'arrive' : n.maneuver)}</div>
      <div class="drive__main"><div class="drive__dist">${nav.pos ? fmtDist(st.toNext) : '現在地を待っています'}</div>
        <div class="drive__text">${esc(shortText(n))}</div>${sub ? `<div class="drive__sub">${esc(sub)}</div>` : ''}</div>
      ${st.after ? `<div class="drive__then">その先<br>${ARROW_SVG(st.after.maneuver, 28)}</div>` : ''}`;
  const arriveAt = new Date(Date.now() + st.remainS * 1000);
  const late = new Date(Date.now() + st.remainS * 1.15 * 1000); // 余裕を見た到着（信号・混み具合のぶれ）
  const hz = st.ahead[0];
  bar.innerHTML = `
    ${hz ? `<div class="drive__hazard drive__hazard--${hz.kind}">${icon('status-warning')}<span>${esc(hazardText(hz))}</span></div>` : ''}
    <div class="drive__bar">
      ${st.speedLimit ? `<div class="speed-sign" title="最高速度（JARTIC）"><span>${st.speedLimit}</span></div>` : ''}
      <div class="drive__eta"><div class="drive__eta-time">${clock(arriveAt)}<span class="small">〜${clock(late)} 着</span></div>
        <div class="small">残り ${km(st.remainM)} km・${Math.max(1, Math.round(st.remainS / 60))} 分${nav.sim ? '・試走中' : ''}</div></div>
      <span class="grow"></span>
      <button type="button" class="f2-btn f2-btn--subtle f2-btn--icon" data-action="voice" aria-pressed="${speech.on}" title="音声案内">${speech.on ? '🔊' : '🔇'}</button>
      ${follow ? `<button type="button" class="f2-btn f2-btn--subtle" data-action="overview">全体</button>` : `<button type="button" class="f2-btn f2-btn--secondary" data-action="follow">${icon('location')}戻る</button>`}
      <button type="button" class="f2-btn f2-btn--subtle" data-action="list" aria-pressed="${nav.showList}">一覧</button>
      <button type="button" class="f2-btn f2-btn--subtle" data-action="theme">${nm.dark ? '昼' : '夜'}</button>
      <button type="button" class="f2-btn f2-btn--secondary" data-action="end">終了</button>
    </div>`;
  if (nav.showList) document.getElementById('panel').innerHTML = stepList();
}

function stepList() {
  const nav = state.nav;
  return `<div class="row"><h2 class="screen-title">案内の一覧（${esc(nav.route.label)}）</h2><span class="grow"></span><button type="button" class="f2-btn f2-btn--subtle" data-action="list">閉じる</button></div>
    <ol class="steps-live">${nav.model.steps.filter((x) => !x.merged).map((x) => `<li ${x === nav.st.next ? 'aria-current="step"' : ''} data-done="${x.at <= nav.along}"><span>${esc(shortText(x))}${subText(x) ? `<br><span class="small muted">${esc(subText(x))}</span>` : ''}</span><span class="d">${fmtDist(Math.max(0, x.at - nav.along))}</span></li>`).join('')}</ol>
    ${nav.model.hazards.length ? `<h3>この経路の注意</h3><ul class="steps-live">${nav.model.hazards.map((h) => `<li><span>${esc(hazardText({ ...h, inM: Math.max(0, h.at0 - nav.along) }))}</span></li>`).join('')}</ul>` : ''}`;
}

function render() {
  const panel = document.getElementById('panel');
  if (!state.nav) { document.getElementById('banner').hidden = true; document.getElementById('drivebar').hidden = true; panel.innerHTML = screenPlan(); return; }
  document.querySelector('.live').classList.toggle('live--list', state.nav.showList);
  panel.innerHTML = state.nav.showList ? stepList() : '';
  renderDrive();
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
  const [local, gsi] = await Promise.all([localHits(q), searchPlaces(q).catch(() => [])]);
  const near = nearPoint();
  const merged = [...local, ...gsi.map((h) => ({ ...h, sub: '住所・地名', distM: Math.round(Math.hypot((h.lon - near.lon) * 91000, (h.lat - near.lat) * 111000)) }))];
  state.hits[k] = merged.map((h) => ({ ...h, in: inRegion(h) })).sort((a, b) => b.in - a.in).slice(0, 25);
  renderHits(k);
});
// 打ちながら候補を出す（地域の索引だけ。住所の検索は「検索」を押したとき）
let typeTimer = null;
panel.addEventListener('input', (ev) => {
  const f = ev.target.closest('form[data-search]');
  if (!f) return;
  const k = f.dataset.search, q = ev.target.value;
  state.query[k] = q;
  clearTimeout(typeTimer);
  typeTimer = setTimeout(async () => {
    if (q.trim().length < 2) { state.hits[k] = null; renderHits(k); return; }
    state.hits[k] = (await localHits(q)).map((h) => ({ ...h, in: true }));
    renderHits(k);
  }, 180);
});
panel.addEventListener('change', (ev) => {
  const o = ev.target.dataset.opt;
  if (o === 'poi') { const k = ev.target.value; mapOpts.poiKinds = ev.target.checked ? [...new Set([...mapOpts.poiKinds, k])] : mapOpts.poiKinds.filter((x) => x !== k); }
  if (o === 'north') mapOpts.north = ev.target.value === '1';
  if (o === 'b3d') mapOpts.b3d = ev.target.checked;
  if (o) { store.set('navi-live.mapopts', mapOpts); nm.setOptions(mapOpts); return; }
  const a = ev.target.dataset.action;
  if (a === 'vehicle') { state.vehicleId = ev.target.value; store.set('navi-live.vehicle', state.vehicleId); state.result = null; nm.setRoutes([], null); drawRegulations(); render(); }
  if (a === 'usetime') { state.useTime = ev.target.checked; state.result = null; nm.setRoutes([], null); render(); }
  if (a === 'select') select(ev.target.value);
});
document.addEventListener('click', (ev) => {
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
  else if (a === 'sim') startNav(undefined, { sim: true });
  else if (a === 'voice') { speech.on = !speech.on; store.set('navi-live.voice', speech.on); if (!speech.on) speechSynthesis?.cancel?.(); renderDrive(); }
  else if (a === 'overview') { follow = false; nm.fit(state.nav.model.line, 60); renderDrive(); }
  else if (a === 'list') { state.nav.showList = !state.nav.showList; render(); nm.map.resize(); }
  else if (a === 'follow') { follow = true; if (state.nav.pos) nm.setMe([state.nav.pos.lon, state.nav.pos.lat], state.nav.bearing, true); render(); }
  else if (a === 'theme') { nm.setDark(!nm.dark); render(); }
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
if (state.from && state.to) nm.fit([[state.from.lon, state.from.lat], [state.to.lon, state.to.lat]], 60);
