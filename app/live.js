// 実地図版（DEC-016）: 関東の 1 都 6 県（DEC-029・034）で、実際の道路データから経路を出す。
// 流れ: 出発地（現在地・住所検索・地図をタップ）と目的地を決める → 車両を選ぶ → 経路を探す
//       → 候補を比べる（自動では案内を始めない。要件 2-1）→ 案内開始（GPS で現在地を追う）
import { RoadGraph, DEFAULT_OPTIONS, resolveWidth, describeVehicle, PARAMS_STATUS } from '../engine/index.js';
import { VEHICLE_SPECS, specName, specToVehicle } from '../data/vehicles.js';
import { REGION, LIVE_ATTRIBUTION, loadNetwork, loadRegionChunks, boundsFor, inRegion, toLonLat, searchPlaces, regionIndex, chunkKeysFor, fetchMapChunk } from './loader.js';
import { planTrip, closuresBetween, needsWider } from './trip.js';
import { TRAFFIC_PERIODS, periodAt } from '../prep/traffic.js';
import { roadInfo, routeSections, linkNear, roadTitle } from './roadinfo.js';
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
  useTime: true, traffic: 'auto', query: { from: '', to: '' }, hits: { from: null, to: null },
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
const mapOpts = store.get('navi-live.mapopts', { poiKinds: ['fuel', 'grocery'], north: false, b3d: false });
nm.setOptions(mapOpts);
const drawPins = () => nm.setPins(state.from && [state.from.lon, state.from.lat], state.to && [state.to.lon, state.to.lat]);

// ---------------------------------------------------------------- 道路を押して詳しい情報を見る（DEC-031）

/** 押した位置の近くの区間を探す。経路の道路網が読み込み済みならそれを、なければ区画を 1〜4 個だけ読む */
async function findRoadAt([lon, lat]) {
  const z = nm.map.getZoom();
  const tolM = Math.min(60, Math.max(6, (156543 * Math.cos((lat * Math.PI) / 180) / 2 ** z) * 16)); // 指先の大きさ（約 16 px）
  const net = state.net;
  if (net && covers(net.bbox, [lon, lat, lon, lat])) {
    const p = [(lon - net.origin[0]) * 111320 * Math.cos((net.origin[1] * Math.PI) / 180), (lat - net.origin[1]) * 111320];
    const hit = linkNear(net.area.links, (id) => { const n = net.graph.node(id); return n && [n.x, n.y]; }, p, tolM);
    if (hit) return { link: hit.link, origin: net.origin, coords: linkCoords(net, hit.link), nodeLL: (id) => { const n = net.graph.node(id); return [n.lon, n.lat]; } };
  }
  const { dir, index } = await regionIndex({ base: BASE });
  const d = tolM / 111320;
  const keys = chunkKeysFor(index, [lon - d * 1.3, lat - d, lon + d * 1.3, lat + d]).slice(0, 4);
  const chunks = await Promise.all(keys.map((k) => fetchMapChunk(BASE, dir, k, index.z)));
  const nodes = new Map(), links = [];
  for (const c of chunks) { for (const n of c.nodes) nodes.set(n.id, n); links.push(...c.links); }
  const o = index.origin;
  const p = [(lon - o[0]) * 111320 * Math.cos((o[1] * Math.PI) / 180), (lat - o[1]) * 111320];
  const hit = linkNear(links, (id) => { const n = nodes.get(id); return n && [n.x, n.y]; }, p, tolM);
  if (!hit) return null;
  const l = hit.link, a = nodes.get(l.from), b = nodes.get(l.to);
  return { link: l, origin: o, coords: [[a.lon, a.lat], ...(l.shape || []).map((xy) => toLonLat(o, xy)), [b.lon, b.lat]] };
}

const TONE_BADGE = { success: 'success', warning: 'warning', danger: 'danger', info: 'neutral' };
const refBadge = (ref, roadClass) => (ref ? `<span class="road-ref road-ref--${roadClass === 'expressway' ? 'exp' : 'route'}">${esc(ref)}</span>` : '');
/** 1 本の道路の情報（地図の吹き出し・走行中の一覧で使う） */
let roadDetail = null; // 狭い画面で「詳しく見る」を押した道路（パネルの上に出す）
const BRIEF = new Set(['width', 'lanes', 'speed', 'oneway', 'regs', 'grade']);
function roadDetailHtml() {
  if (!roadDetail) return '';
  return `<section class="km1-card road-detail" aria-label="道路の情報">${roadInfoHtml(roadDetail)}
    <div class="row"><button type="button" class="km1-btn" data-action="road-close">${ki('dismiss')}閉じる</button></div></section>`;
}
function roadInfoHtml(info, { compact = false, brief = false } = {}) {
  const lv = info.classes.find((c) => c.mine);
  if (brief) compact = true;
  return `<div class="road-info">
    <p class="road-info__title">${esc(info.title)}${refBadge(info.ref, info.roadClass)}</p>
    <p class="road-info__sub">${info.title === info.classLabel ? '' : `${esc(info.classLabel)}　`}この車（${esc(lv.label.replace(/（.*）/, ''))}）：<span class="km1-badge km1-badge--${TONE_BADGE[info.level >= 3 || lv.hardBlocked ? 'danger' : info.level === 2 ? 'warning' : 'success']}">${esc(info.levelText)}</span></p>
    <dl class="road-info__rows">${info.rows.filter((r) => (!compact || r.key !== 'length') && (!brief || BRIEF.has(r.key))).map((r) => `<div class="road-info__row${r.tone ? ` road-info__row--${r.tone}` : ''}"><dt>${esc(r.label)}</dt><dd>${esc(r.value)}${r.note ? `<small>${esc(r.note)}</small>` : ''}</dd></div>`).join('')}</dl>
    ${compact ? '' : `<details class="road-info__more"><summary>車の大きさごとの通りやすさ</summary>
      <ul class="road-info__classes">${info.classes.map((c) => `<li${c.mine ? ' aria-current="true"' : ''}><span>${esc(c.label)}${c.mine ? '（この車）' : ''}</span><span class="km1-badge km1-badge--${c.hardBlocked || c.level >= 3 ? 'danger' : c.level === 2 ? 'warning' : 'success'}">${esc(c.text)}</span></li>`).join('')}</ul></details>`}
    ${brief ? '' : info.notes.map((t) => `<p class="note">${esc(t)}</p>`).join('')}
  </div>`;
}

async function onMapClick([lon, lat]) {
  const p = { lon: +lon.toFixed(6), lat: +lat.toFixed(6) };
  const div = document.createElement('div');
  div.className = 'map-pop';
  const pickHtml = state.nav ? '' : inRegion(p)
    ? `<div class="row map-pop__go"><button type="button" class="km1-btn km1-btn--primary" data-k="to">ここを目的地にする</button><button type="button" class="km1-btn" data-k="from">ここを出発地にする</button></div>`
    : '<span>対象の地域（点線の枠）の外です。</span>';
  div.innerHTML = `<div class="road-slot"><p class="note">道路を調べています…</p></div>${pickHtml}`;
  div.addEventListener('click', (e2) => {
    const k = e2.target.closest('button')?.dataset.k;
    if (!k) return;
    setPoint(k, { ...p, label: `地図で選んだ地点（${p.lat.toFixed(4)}, ${p.lon.toFixed(4)}）` });
    nm.closePopup();
  });
  // 道路の情報は縦に長いので、押した所が上半分なら下へ、下半分なら上へ開く（画面の外や見出しの下に隠れないように）
  const py = nm.map.project([lon, lat]).y, ch = nm.map.getContainer().clientHeight;
  nm.popup([lon, lat], div, { maxWidth: '340px', anchor: py < ch / 2 ? 'top' : 'bottom', onClose: () => nm.setPicked(null) });
  nm.setPicked(null);
  const slot = div.querySelector('.road-slot');
  if (!inRegion(p)) { slot.remove(); return; }
  try {
    const hit = await findRoadAt([lon, lat]);
    if (!hit) { slot.innerHTML = '<p class="note">近くに道路のデータがありません。もう少し拡大して道路の上を押してください。</p>'; return; }
    // 走行中で経路の上の区間なら、進む向きで坂や一方通行を言う
    const la = state.nav?.model.linksAlong.find((x) => x.link.id === hit.link.id);
    const info = roadInfo(hit.link, vehicle(), { dir: la?.dir ?? null });
    // 狭い画面では地図が小さいので、吹き出しは要点だけにし、全部はパネルに出す
    if (innerWidth < 640) {
      slot.innerHTML = roadInfoHtml(info, { brief: true }) + '<button type="button" class="km1-btn km1-btn--subtle road-more">詳しく見る</button>';
      slot.querySelector('.road-more').addEventListener('click', () => { roadDetail = info; if (state.nav) state.nav.showList = true; nm.closePopup(); nm.setPicked(hit.coords); render(); document.getElementById('panel').scrollTop = 0; });
    } else slot.innerHTML = roadInfoHtml(info);
    if (div.isConnected) nm.setPicked(hit.coords);
  } catch (e) {
    slot.innerHTML = `<p class="note">道路の情報を読めませんでした（${esc(e.message || e)}）。</p>`;
  }
}

function setPoint(k, p) {
  state[k] = p;
  store.set(`navi-live.${k}`, p);
  state.hits[k] = null;
  state.result = null; state.selected = null;
  nm.setRoutes([], null);
  if (k === 'to') { pushRecent(p); state.query.to = ''; }
  if (k === 'from') { editFrom = false; state.query.from = ''; }
  drawPins();
  render();
  if (state.from && state.to) { nm.fit([[state.from.lon, state.from.lat], [state.to.lon, state.to.lat]], 60); findRoutes(); }
  else if (k === 'to' && !state.from) useHere(); // 出発地はふだん現在地
}

/** 現在地を出発地にする（取れなければ、出発地を選んでもらう） */
function useHere() {
  if (!('geolocation' in navigator)) { editFrom = true; state.error = 'この端末では現在地を使えません。出発地を探して選んでください。'; render(); return; }
  state.loading = { msg: '現在地を確かめています', ratio: 0.03 };
  render();
  navigator.geolocation.getCurrentPosition((pos) => {
    state.loading = null;
    const pt = { lon: pos.coords.longitude, lat: pos.coords.latitude, label: '現在地' };
    if (!inRegion(pt)) { editFrom = true; state.error = `現在地が${REGION.name}の外です。出発地を探して選んでください。`; render(); return; }
    state.error = null;
    setPoint('from', pt);
  }, (err) => { state.loading = null; editFrom = true; state.error = `現在地を取得できませんでした（${err.message}）。出発地を探して選んでください。`; render(); }, { enableHighAccuracy: true, timeout: 15000 });
}

// ---------------------------------------------------------------- 道路網と経路

const covers = (outer, inner) => outer[0] <= inner[0] && outer[1] <= inner[1] && outer[2] >= inner[2] && outer[3] >= inner[3];

async function ensureNetwork(points, wide = false) {
  const need = boundsFor(points, 500);
  if (!wide && state.net && covers(state.net.bbox, need)) return state.net;
  state.loading = { msg: '準備中', ratio: 0.05 };
  render();
  const onProgress = (msg, ratio) => { state.loading = { msg, ratio }; renderProgress(); };
  let net;
  try { net = await loadRegionChunks(points, { base: BASE, onProgress, date: new Date(), wide }); net.wide = wide; } catch (e) {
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

/** 冬期閉鎖の知らせ（DEC-034） */
function closureHtml() {
  const { at, between = [] } = state.closed ?? {};
  const guess = at?.estimated || between.some((c) => c.estimated);
  const note = `の予定です（${guess ? '前の冬の日付から推定' : '県の発表'}）。雪で早く閉まる・開くのが遅れることがあります。`;
  if (at) return alertHtml('warning', `${at.name}は冬期閉鎖中です`, `${at.label.replace(' 冬期閉鎖', '')}${note}閉鎖区間の手前までの経路を出しています。`);
  if (!between.length) return '';
  return alertHtml('info', '冬期閉鎖の道を避けています', `${between.slice(0, 3).map((c) => `${c.name} ${c.label.replace(' 冬期閉鎖', '')}`).join('、')}${note}`);
}

/** 混雑の見込みの時間帯（自動なら、いまの曜日と時刻から） */
const trafficPeriod = () => (state.traffic === 'auto' ? periodAt(new Date()) : state.traffic);

async function findRoutes() {
  if (!state.from || !state.to) return;
  state.error = null; state.result = null;
  try {
    let net = await ensureNetwork([state.from, state.to]);
    state.loading = { msg: '経路を計算中', ratio: 0.97 };
    renderProgress();
    await new Promise((r) => setTimeout(r, 20));
    const options = { ...DEFAULT_OPTIONS, ...(state.useTime ? { departAt: hhmm(new Date()) } : {}) };
    const go = () => planTrip(net, state.from, state.to, vehicle(), options, { traffic: trafficPeriod() });
    let trip = go();
    if (needsWider(net, trip)) { net = await ensureNetwork([state.from, state.to], true); trip = go(); }
    const { res, snap, facility } = trip;
    state.closed = { at: trip.closedAt?.to ?? trip.closedAt?.from ?? null, between: closuresBetween(net, state.from, state.to) };
    state.trafficUsed = net.traffic ? trafficPeriod() : null;
    state.snap = { ...snap, facility };
    state.result = res;
    state.selected = res.ok ? res.candidates[0].id : null;
    say(res.ok ? `候補が ${res.candidates.filter((c) => !c.sameAs).length} 件見つかりました。` : res.message);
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

function select(id) { state.selected = id; nm.setPicked(null); drawRoutes(); render(); }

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
  const sections = routeSections(model.linksAlong, vehicle());
  state.nav = { route, model, sections, along: 0, pos: null, offM: 0, offSince: null, spoken: new Set(), watch: null, sim: null, st: driveState(model, 0), rerouting: false, showList: false };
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
  const i0 = m.cumLine.findIndex((c) => c >= n.at - 140), i1 = m.cumLine.findIndex((c) => c >= n.at + 55);
  const coords = m.line.slice(Math.max(0, i0), i1 < 0 ? m.line.length : i1);
  // 入ってくる向き: 交差点の 30 m 手前から交差点まで
  const at = (d) => { const k = Math.max(1, m.cumLine.findIndex((c) => c >= d)); const kk = k < 1 ? m.line.length - 1 : k; const [p0, p1] = [m.line[kk - 1], m.line[kk]]; const t = (d - m.cumLine[kk - 1]) / Math.max(1e-6, m.cumLine[kk] - m.cumLine[kk - 1]); return [p0[0] + (p1[0] - p0[0]) * t, p0[1] + (p1[1] - p0[1]) * t]; };
  const bear = (a, b) => ((Math.atan2((b[0] - a[0]) * m.mLon, (b[1] - a[1]) * 111320) * 180) / Math.PI + 360) % 360;
  const bearing = bear(at(Math.max(0, n.at - 30)), at(n.at));
  const end = at(Math.min(m.totalM, n.at + 55)), endBearing = bear(at(Math.min(m.totalM, n.at + 40)), end);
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
    // 高速道路を走っている間は、高速道路の上から探し直す（下の一般道に付けない）
    const onExpressway = /^(expressway|motorway)$/.test(nav.model?.linksAlong.find((x) => x.at1 >= (nav.along ?? 0))?.link.roadClass ?? '');
    const options = { ...DEFAULT_OPTIONS, ...(state.useTime ? { departAt: hhmm(new Date()) } : {}) };
    const { res } = planTrip(net, { lon: p.lon, lat: p.lat }, state.to, vehicle(), options, { onExpressway, traffic: periodAt(new Date()) });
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

/** KM1 のアイコン（B 案）。HTML の先頭に埋め込んだ記号を使う */
const ki = (name, size = 20) => `<svg class="km1-icon km1-icon--b" width="${size}" height="${size}" viewBox="0 0 20 20" focusable="false" aria-hidden="true"><use href="#km1-i-${name}"/></svg>`;
const num = (v) => `<span class="km1-num">${v}</span>`;
const alertHtml = (kind, title, text = '') => {
  const k = { danger: ['status-error', 'エラー：'], warning: ['status-warning', '注意：'], info: ['status-info', '情報：'], success: ['status-success', '成功：'] }[kind];
  return `<div class="km1-alert km1-alert--${kind}" ${kind === 'danger' ? 'role="alert"' : ''}>${ki(k[0])}<div class="km1-alert__body"><p class="km1-alert__title"><span class="km1-alert__kind">${k[1]}</span>${esc(title)}</p>${text ? `<div class="km1-alert__text">${esc(text)}</div>` : ''}</div></div>`;
};

function hitsHtml(k) {
  const hits = state.hits[k];
  if (!hits) return '';
  if (!hits.length) return '<p class="note">見つかりませんでした。地図をタップして選ぶこともできます。</p>';
  return `<ul role="list" class="km1-list km1-list--dividers" aria-label="候補の場所">${hits.map((h, i) => `<li class="km1-li"><button type="button" class="km1-li__primary" data-hit="${k}:${i}">
    <span class="km1-li__lead">${ki('location')}</span><span class="km1-li__text"><span class="km1-li__title">${esc(h.name)}</span>
    <span class="km1-li__desc">${esc([h.sub, h.in ? '' : '対象の地域の外'].filter(Boolean).join('　'))}</span></span>
    ${h.distM != null ? `<span class="km1-li__meta">${num(fmtDist(h.distM).replace(' ', '&nbsp;'))}</span>` : ''}</button></li>`).join('')}</ul>`;
}
const renderHits = (k) => { const el = document.getElementById(`hits-${k}`); if (el) el.innerHTML = hitsHtml(k); };
/** 探す: 地域の索引（施設・駅・バス停）を先に、国土地理院の住所・地名検索を後に。近い順 */
const SEARCH_URLS = ['data/regions/shutoken-search.json.gz', 'data/regions/yokohama-west-search.json.gz'].map((u) => new URL(u, BASE).href);
function nearPoint() { const c = nm.map.getCenter(); return state.from && state.from.label !== '現在地' ? { lon: c.lng, lat: c.lat } : state.from ?? { lon: c.lng, lat: c.lat }; }
async function localHits(q) {
  const lists = await Promise.all(SEARCH_URLS.map((u) => loadSearchIndex(u).catch(() => [])));
  const hits = searchIndex(lists.flat(), q, nearPoint(), 30);
  const seen = new Set();
  return hits.filter((h) => { const key = `${h.name}|${Math.round(h.lon * 500)}|${Math.round(h.lat * 500)}`; return seen.has(key) ? false : seen.add(key); }).slice(0, 12);
}

/** 行き先（DEC-030）: 目的地の検索を主役にする。出発地はふだん現在地で、変えるときだけ開く */
const recent = store.get('navi-live.recent', []);
function pushRecent(p) {
  const i = recent.findIndex((r) => r.label === p.label && Math.abs(r.lon - p.lon) < 1e-4 && Math.abs(r.lat - p.lat) < 1e-4);
  if (i >= 0) recent.splice(i, 1);
  recent.unshift({ lon: p.lon, lat: p.lat, label: p.label });
  recent.length = Math.min(recent.length, 8);
  store.set('navi-live.recent', recent);
}
function recentHtml() {
  if (!recent.length) return '<p class="note">例：新宿駅、セブン 鶴ヶ峰、横浜市旭区役所。地図をタップして選ぶこともできます。</p>';
  return `<ul role="list" class="km1-list km1-list--dividers" aria-label="最近の目的地">
    <li class="km1-lsec"><h3 class="km1-lsec__head"><span class="km1-lsec__title">最近の目的地</span></h3>
    <ul role="list" class="km1-lsec__list">${recent.map((r, i) => `<li class="km1-li"><button type="button" class="km1-li__primary" data-recent="${i}">
      <span class="km1-li__lead">${ki('clock')}</span><span class="km1-li__text"><span class="km1-li__title">${esc(r.label)}</span></span></button></li>`).join('')}</ul></li></ul>`;
}
let editFrom = false;
function searchCard() {
  const k = editFrom ? 'from' : 'to';
  const fromLabel = state.from ? state.from.label : '現在地';
  return `<section class="km1-card where" aria-label="行き先">
    <div class="where__from">
      <span class="where__tag">出発</span>
      <span class="where__name">${esc(fromLabel)}</span>
      <button type="button" class="km1-btn km1-btn--subtle" data-action="edit-from" aria-expanded="${editFrom}">${editFrom ? '出発地をそのままにする' : '変える'}</button>
      ${state.from && state.to ? `<button type="button" class="km1-btn km1-btn--subtle" data-action="swap">${ki('sync')}入れ替える</button>` : ''}
    </div>
    ${editFrom ? `<div class="row"><button type="button" class="km1-btn" data-action="here">${ki('location')}現在地を使う</button></div>` : ''}
    <form class="where__search" data-search="${k}" role="search">
      <label class="km1-label" for="q-${k}">${editFrom ? '出発地を探す' : '目的地'}</label>
      <div class="pt__row">
        <input id="q-${k}" class="km1-input where__input" type="search" name="q" placeholder="駅・店・住所で探す" value="${esc(state.query[k])}" autocomplete="off" enterkeyhint="search">
        <button type="submit" class="km1-btn">${ki('search')}探す</button>
      </div>
    </form>
    ${!editFrom && state.to && !state.query.to ? `<p class="where__to"><span class="where__tag">目的地</span><b>${esc(state.to.label)}</b></p>
      ${state.from && !state.loading && !state.result ? `<div class="row"><button type="button" class="km1-btn km1-btn--primary" data-action="find">${ki('search')}この行き先で経路を出す</button></div>` : ''}` : ''}
    <div id="hits-${k}">${state.hits[k] ? hitsHtml(k) : (!editFrom && !state.to && !state.query.to ? recentHtml() : '')}</div>
  </section>`;
}

/** 料金の表示。体系から計算した額は目安なので「約」を付ける */
const yenText = (c) => (c.tollYen > 0 ? `${c.tollEstimated ? '約 ' : ''}${c.tollYen.toLocaleString('ja-JP')}&nbsp;円` : '料金なし');
/** 中身が同じ候補は 1 行にまとめ、名前を並べる */
const candLabel = (c) => [c, ...state.result.candidates.filter((x) => x.sameAs === c.id)].map((x) => x.label).join('・');
/** 候補の一覧の 1 行（選ぶと地図の線が変わる） */
function candRow(c) {
  const conf = { 高: 'success', 中: 'warning', 低: 'danger' }[c.confidence];
  const sel = state.selected === c.id;
  return `<li class="km1-li ${sel ? 'km1-li--selected' : ''}"><button type="button" class="km1-li__primary" data-action="select" data-id="${c.id}" aria-pressed="${sel}">
    <span class="km1-li__time">${c.timeMin}&nbsp;分</span>
    <span class="km1-li__text"><span class="km1-li__title">${esc(candLabel(c))}</span>
      <span class="km1-li__desc"><span class="km1-num">${km(c.distanceM)}</span>&nbsp;km　${yenText(c)}　狭い道&nbsp;<span class="km1-num">${fmtDist(c.narrowM)}</span>　走りやすさ&nbsp;<span class="km1-num">${c.stars}</span>/5</span></span>
    <span class="km1-li__meta"><span class="km1-badge km1-badge--${conf}">確度&nbsp;${c.confidence}</span></span></button></li>`;
}

function progressHtml() {
  const l = state.loading, pct = Math.round(l.ratio * 100);
  return `<div class="km1-progress" id="prog"><div class="km1-progress__head"><span class="km1-progress__label">${esc(l.msg)}</span><span class="km1-progress__value">${pct}%（数秒）</span></div>
    <div class="km1-progress__track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}" aria-label="${esc(l.msg)}"><div class="km1-progress__bar" style="width:${pct}%"></div></div></div>`;
}
function renderProgress() { const el = document.getElementById('prog'); if (el && state.loading) el.outerHTML = progressHtml(); }

/** 経路の道のり（arcs）を、走った距離つきの区間の並びにする */
function linksAlongOf(route) {
  let at = 0;
  return route.arcs.map((a) => { const at0 = at; at += a.link.lengthM; return { link: a.link, at0, at1: at, dir: a.from === a.link.from ? 'f' : 'r' }; });
}
const sectionCache = new Map();
function sectionsOf(route) {
  const k = `${route.id}|${state.vehicleId}|${route.distanceM}`;
  if (!sectionCache.has(k)) { if (sectionCache.size > 20) sectionCache.clear(); sectionCache.set(k, routeSections(linksAlongOf(route), vehicle())); }
  return sectionCache.get(k);
}
const levelTone = (lv) => (lv >= 3 ? 'danger' : lv === 2 ? 'warning' : 'success');
/** 1 つの区間の行（経路の区間ごとの説明・走行中の一覧） */
function sectionRow(sec, i, { along = null } = {}) {
  const cur = along != null && along >= sec.at0 && along < sec.at1;
  const done = along != null && along >= sec.at1;
  const dist = along == null ? `${fmtDist(sec.at0)}〜` : done ? '通過' : cur ? '走行中' : `${fmtDist(sec.at0 - along)} 先`;
  return `<li class="sec${cur ? ' sec--current' : ''}${done ? ' sec--done' : ''}" ${cur ? 'aria-current="true"' : ''}>
    <button type="button" class="sec__btn" data-sec="${i}">
      <span class="sec__head"><span class="sec__title">${esc(sec.title)}${refBadge(sec.ref, sec.roadClass)}</span><span class="sec__len">${num(fmtDist(sec.lengthM).replace(' ', '&nbsp;'))}</span></span>
      <span class="sec__facts">${esc(sec.classLabel)}・${esc(sec.facts.join('・'))}<span class="sec__at">${esc(dist)}</span></span>
      ${sec.cautions.length ? `<span class="sec__cautions">${sec.cautions.map((c) => `<span class="km1-badge km1-badge--${TONE_BADGE[c.tone]}">${esc(c.text)}</span>`).join('')}</span>` : ''}
    </button></li>`;
}
let secOpen = false;
function sectionsHtml(route) {
  const secs = sectionsOf(route);
  const warn = secs.filter((x) => x.cautions.some((c) => c.tone !== 'info')).length;
  return `<details class="plan__roads" ${secOpen ? 'open' : ''} data-toggle="sec">
    <summary>通る道路（${secs.length}&nbsp;区間${warn ? `・注意 ${warn}` : ''}）</summary>
    <p class="note">区間を押すと地図で示します。道幅・車線・最高速度・坂は、分かっているものだけ出しています。</p>
    <ol class="secs" role="list">${secs.map((x, i) => sectionRow(x, i)).join('')}</ol>
  </details>`;
}

let optsOpen = false;
function screenPlan() {
  const r = state.result;
  const sel = r?.ok ? r.candidates.find((c) => c.id === state.selected) : null;
  const spec = VEHICLE_SPECS.find((x) => x.id === state.vehicleId) || VEHICLE_SPECS[0];
  const vOpts = VEHICLE_SPECS.map((s) => `<option value="${s.id}" ${s.id === state.vehicleId ? 'selected' : ''}>${esc(specName(s))}（全幅 ${s.widthMm.toLocaleString('ja-JP')}&nbsp;mm）</option>`).join('');
  let out = `<div class="km1-page plan">${roadDetailHtml()}`;
  // 1) 行き先（主役）。経路が出たあとは結果を先に見せ、行き先は下にたたむ
  if (!r?.ok) out += searchCard();
  if (state.loading) out += progressHtml();
  if (state.error) out += alertHtml('danger', state.error);
  if (r && !r.ok) out += alertHtml('danger', r.message);
  if (r?.ok && sel) {
    const arrive = new Date(Date.now() + sel.timeS * 1000);
    const far = Math.max(state.snap.from, state.snap.to) > 120;
    out += `<section class="km1-card km1-card--accent" aria-labelledby="lead-title">
        <h2 id="lead-title" class="km1-card__title">${esc(state.to.label)}まで</h2>
        <div class="lead"><p class="lead__arrive">${clock(arrive)}<small>着</small></p>
          <div><p class="lead__what">${sel.timeMin}&nbsp;分・${km(sel.distanceM)}&nbsp;km・${yenText(sel)}</p><p class="lead__sub">${esc(sel.label)}・${esc(state.from.label)}から</p></div></div>
      </section>
      <div class="row plan__go">
        <button type="button" class="km1-btn km1-btn--primary" data-action="start">${ki('play')}案内を開始</button>
        <button type="button" class="km1-btn" data-action="sim">GPS なしで試走</button>
        <button type="button" class="km1-btn km1-btn--subtle" data-action="change-dest">${ki('search')}行き先を変える</button>
      </div>
      ${state.trafficUsed ? `<div class="km1-field"><label class="km1-label" for="traffic">混雑の見込み</label><select class="km1-select" id="traffic" data-action="traffic">
        <option value="auto" ${state.traffic === 'auto' ? 'selected' : ''}>いまの時刻に合わせる：${TRAFFIC_PERIODS[periodAt(new Date())]}</option>
        ${Object.entries(TRAFFIC_PERIODS).map(([k, t]) => `<option value="${k}" ${state.traffic === k ? 'selected' : ''}>${t}</option>`).join('')}</select>
        ${state.traffic === 'auto' && [0, 6].includes(new Date().getDay()) ? '<p class="km1-hint">土日の調査はないため、空いているときの時間です。混みやすい行楽地へは「平日の朝夕」が目安になります。</p>' : ''}</div>` : ''}
      ${closureHtml()}
      ${far && !state.closed?.at ? alertHtml('warning', `地点から道路まで ${Math.round(Math.max(state.snap.from, state.snap.to))} m 離れています`, state.snap.facility ? '高速道路の施設の入口・出口から計算しました。' : 'この車で行き来できる、いちばん近い道路から計算しました。') : ''}
      <ul role="list" class="km1-list km1-list--dividers" aria-label="候補">
        <li class="km1-lsec"><h2 id="sec-cand" class="km1-lsec__head"><span class="km1-lsec__title">経路の候補</span><span class="km1-lsec__count">${r.candidates.filter((c) => !c.sameAs).length}&nbsp;件</span></h2>
          <ul role="list" class="km1-lsec__list" aria-labelledby="sec-cand">${r.candidates.filter((c) => !c.sameAs).map(candRow).join('')}</ul></li>
      </ul>
      ${sectionsHtml(sel)}
      <details class="plan__why"><summary>この経路にした理由と注意（${sel.reasons.length + sel.caveats.length}&nbsp;件）</summary>
        <ul class="reasons">${sel.reasons.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
        ${sel.caveats.map((t) => alertHtml('info', t)).join('')}</details>`;
  }
  // 2) 車両（いつも使う 1 台を覚えておく。変えるときだけ選ぶ）
  out += `<div class="km1-acc"><div class="km1-acc__item ${vehOpen ? 'km1-acc__item--open' : ''}">
      <h2 class="km1-acc__heading"><button type="button" class="km1-acc__btn" data-action="veh" aria-expanded="${vehOpen}" aria-controls="veh-panel"><span class="km1-acc__chev">${ki('chevron-right')}</span><span class="km1-acc__title">車両：${esc(specName(spec))}</span><span class="km1-acc__meta">全幅 ${spec.widthMm.toLocaleString('ja-JP')}&nbsp;mm</span></button></h2>
      <div id="veh-panel" class="km1-acc__panel" ${vehOpen ? '' : 'hidden'}>
        <div class="km1-field"><label class="km1-label" for="veh">車種</label><select class="km1-select" id="veh" data-action="vehicle">${vOpts}</select></div>
        <label class="km1-check"><input class="km1-check__box" type="checkbox" data-action="usetime" ${state.useTime ? 'checked' : ''}>いまの時刻の時間帯規制（通学路の通行止めなど）を考える</label>
      </div></div></div>
    <div class="km1-acc"><div class="km1-acc__item ${optsOpen ? 'km1-acc__item--open' : ''}">
      <h2 class="km1-acc__heading"><button type="button" class="km1-acc__btn" data-action="opts" aria-expanded="${optsOpen}" aria-controls="opts-panel"><span class="km1-acc__chev">${ki('chevron-right')}</span><span class="km1-acc__title">地図の設定</span></button></h2>
      <div id="opts-panel" class="km1-acc__panel" ${optsOpen ? '' : 'hidden'}>
        <div class="row"><button type="button" class="km1-btn" data-action="theme">${ki(nm.dark ? 'weather-sunny' : 'eye')}${nm.dark ? '昼の地図にする' : '夜の地図にする'}</button></div>
        <fieldset class="km1-fgroup"><legend class="km1-label">施設の記号（止まっているときだけ）</legend>
          ${[['fuel', 'ガソリンスタンド'], ['grocery', 'コンビニ・スーパー'], ['parking', '駐車場（名前のあるもの）']].map(([k, t]) => `<label class="km1-check"><input class="km1-check__box" type="checkbox" data-opt="poi" value="${k}" ${mapOpts.poiKinds.includes(k) ? 'checked' : ''}>${t}</label>`).join('')}
        </fieldset>
        <fieldset class="km1-radiogroup"><legend class="km1-radiogroup__legend">案内中の地図の向き</legend>
          <label class="km1-radio"><input class="km1-radio__dot" type="radio" name="north" data-opt="north" value="0" ${mapOpts.north ? '' : 'checked'}>進行方向が上</label>
          <label class="km1-radio"><input class="km1-radio__dot" type="radio" name="north" data-opt="north" value="1" ${mapOpts.north ? 'checked' : ''}>北が上</label>
        </fieldset>
        <label class="km1-check"><input class="km1-check__box" type="checkbox" data-opt="b3d" ${mapOpts.b3d ? 'checked' : ''}>拡大したとき建物を立体にする（案内中はいつも平面）</label>
        <ul class="legend" aria-label="地図の線">
          <li><i style="--legend:var(--red-600)"></i>通行止め</li><li><i class="dash" style="--legend:var(--orange-700)"></i>時間帯規制</li><li><i style="--legend:var(--brand)"></i>経路</li><li><i style="--legend:var(--magenta-700, var(--danger))"></i>この車には狭い道（拡大時）</li>
        </ul>
      </div></div></div>
    <p class="note">${esc(REGION.name)}で使えます。判定に使った車両：${esc(describeVehicle(vehicle()))}。運転負荷の係数は${PARAMS_STATUS}です。規制は JARTIC のデータで、すべてではありません。実際の運転では現地の標識に従ってください。</p>
    <p class="note">${esc(LIVE_ATTRIBUTION)}</p>
    <p class="note">designed by KM1</p>
  </div>`;
  return out;
}
let vehOpen = false;

const ARROW_SVG = (m, size = 64) => {
  const rot = { straight: 0, 'slight-left': -40, left: -90, 'sharp-left': -135, 'slight-right': 40, right: 90, 'sharp-right': 135 }[m] ?? 0;
  if (m === 'arrive') return `<svg width="${size}" height="${size}" viewBox="0 0 64 64" aria-hidden="true"><path d="M18 56V8M18 10h28l-6 9 6 9H18" fill="none" stroke="currentColor" stroke-width="6" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
  // 下から来て、交差点（中央）で向きを変える矢印
  const r = (rot * Math.PI) / 180, ex = 32 + Math.sin(r) * 22, ey = 30 - Math.cos(r) * 22;
  const hx = Math.sin(r), hy = -Math.cos(r), px = -hy, py = hx;
  return `<svg width="${size}" height="${size}" viewBox="0 0 64 64" aria-hidden="true"><path d="M32 60V30L${ex.toFixed(1)} ${ey.toFixed(1)}" fill="none" stroke="currentColor" stroke-width="7" stroke-linejoin="round" stroke-linecap="round"/>
    <path d="M${(ex + hx * 6).toFixed(1)} ${(ey + hy * 6).toFixed(1)}L${(ex - hx * 6 + px * 9).toFixed(1)} ${(ey - hy * 6 + py * 9).toFixed(1)}L${(ex - hx * 6 - px * 9).toFixed(1)} ${(ey - hy * 6 - py * 9).toFixed(1)}Z" fill="currentColor"/></svg>`;
};

/** 走行中の画面（上の主役の帯・下の帯）。位置が変わるたびに書き換える */
function renderDrive() {
  const nav = state.nav;
  if (!nav) return;
  const st = nav.st, n = st.next;
  const banner = document.getElementById('banner'), bar = document.getElementById('drivebar');
  banner.hidden = false; bar.hidden = false;
  banner.className = 'live__banner km1-card km1-card--accent';
  const off = nav.offSince != null;
  const sub = subText(n);
  banner.innerHTML = nav.arrived ? `<div class="turn"><span class="turn__arrow">${ARROW_SVG('arrive', 52)}</span><div><p class="turn__what">目的地に到着しました</p></div></div>`
    : off ? `<div class="turn"><span class="turn__arrow">${ki('sync', 28)}</span><div><p class="turn__what">${nav.rerouting ? 'ルートを探し直しています' : '経路から外れています'}</p><p class="turn__sub">${esc(nav.rerouteError ?? 'このまま進むと、現在地から探し直します。')}</p></div></div>`
    : `<div class="turn"><span class="turn__arrow">${ARROW_SVG(n.kind === 'arrive' ? 'arrive' : n.maneuver, 52)}</span>
      <div><p class="turn__dist">${nav.pos ? fmtDist(st.toNext).replace(' ', '&nbsp;') : '現在地を待っています'}</p>
        <p class="turn__what">${esc(shortText(n))}</p>${sub ? `<p class="turn__sub">${esc(sub)}</p>` : ''}</div>
      ${st.after ? `<div class="turn__then">その先${ARROW_SVG(st.after.maneuver, 28)}</div>` : '<span></span>'}</div>`;
  const arriveAt = new Date(Date.now() + st.remainS * 1000);
  const late = new Date(Date.now() + st.remainS * 1.15 * 1000); // 余裕を見た到着（信号・混み具合のぶれ）
  const hz = st.ahead[0];
  bar.innerHTML = `
    ${hz ? alertHtml('warning', hazardText(hz)) : ''}
    ${roadStrip(nav)}
    <div class="bar">
      ${st.speedLimit ? `<span class="speed-sign" role="img" aria-label="最高速度 ${st.speedLimit} km/h">${st.speedLimit}</span>` : ''}
      <div class="bar__eta"><p class="bar__time">${clock(arriveAt)}<small>〜${clock(late)} 着</small></p>
        <p class="bar__rest">残り ${km(st.remainM)}&nbsp;km・${Math.max(1, Math.round(st.remainS / 60))}&nbsp;分${nav.sim ? '・試走中' : ''}</p></div>
      <button type="button" class="km1-btn km1-btn--subtle" data-action="voice" aria-pressed="${speech.on}">${ki('volume')}<span class="km1-btn__label">${speech.on ? '音声あり' : '音声なし'}</span></button>
      ${follow ? `<button type="button" class="km1-btn km1-btn--subtle" data-action="overview">${ki('map')}<span class="km1-btn__label">全体</span></button>` : `<button type="button" class="km1-btn km1-btn--subtle" data-action="follow">${ki('location')}<span class="km1-btn__label">現在地</span></button>`}
      <button type="button" class="km1-btn km1-btn--subtle" data-action="list" aria-pressed="${nav.showList}">${ki('list')}<span class="km1-btn__label">一覧</span></button>
      <button type="button" class="km1-btn" data-action="end">案内を終了</button>
    </div>`;
  if (nav.showList) document.getElementById('panel').innerHTML = stepList();
}

/** 走行中: いま走っている道路と、次に入る道路（DEC-031） */
function roadStrip(nav) {
  if (nav.arrived || nav.offSince != null) return '';
  const la = nav.model.linksAlong.find((x) => x.at1 >= nav.along) ?? nav.model.linksAlong.at(-1);
  if (!la) return '';
  const l = la.link, w = resolveWidth(l, vehicle());
  const facts = [];
  if (Number.isFinite(l.laneCount)) facts.push(`${l.laneCount} 車線`);
  if (w.status === 'measured' || w.status === 'conflict') facts.push(`幅 約 ${w.widthM.toFixed(1)} m`);
  if (l.oneway) facts.push('一方通行');
  if (Number.isFinite(l.gradePct) && Math.abs(l.gradePct) >= 5) facts.push(`${(la.dir === 'r' ? -l.gradePct : l.gradePct) > 0 ? '上り' : '下り'} ${Math.abs(l.gradePct).toFixed(0)}%`);
  const si = nav.sections.findIndex((x) => nav.along >= x.at0 && nav.along < x.at1);
  const nxt = si >= 0 ? nav.sections[si + 1] : null;
  const ref = l.ref && l.ref !== roadTitle(l) ? l.ref : null;
  return `<div class="roadstrip" role="group" aria-label="走っている道路">
    <p class="roadstrip__now"><b>${esc(roadTitle(l))}</b>${refBadge(ref, l.roadClass)}<span class="roadstrip__facts">${esc(facts.join('・'))}</span>
      ${w.level >= 2 ? `<span class="km1-badge km1-badge--${levelTone(w.level)}">${esc(roadInfo(l, vehicle()).levelText)}</span>` : ''}</p>
    ${nxt && nxt.at0 - nav.along < 1500 ? `<p class="roadstrip__next">${fmtDist(nxt.at0 - nav.along)} 先から ${esc(nxt.title)}${nxt.ref ? `（${esc(nxt.ref)}）` : ''}${nxt.maxLevel >= 3 ? '・狭い所あり' : ''}</p>` : ''}
  </div>`;
}

function stepList() {
  const nav = state.nav;
  return `<div class="km1-page">
    <header class="km1-page__head"><div><h1 class="km1-page__title">案内の一覧</h1><p class="km1-page__sub">${esc(nav.route.label)}　残り ${km(nav.st.remainM)}&nbsp;km</p></div>
      <div class="km1-page__actions"><button type="button" class="km1-btn km1-btn--subtle" data-action="theme">${ki(nm.dark ? 'weather-sunny' : 'eye')}${nm.dark ? '昼の地図' : '夜の地図'}</button>
      <button type="button" class="km1-btn" data-action="list">${ki('dismiss')}閉じる</button></div></header>
    ${roadDetailHtml()}
    <ol class="steps">${nav.model.steps.filter((x) => !x.merged).map((x) => `<li ${x === nav.st.next ? 'aria-current="step"' : ''} data-done="${x.at <= nav.along}"><span>${esc(shortText(x))}${subText(x) ? `<br><span class="note">${esc(subText(x))}</span>` : ''}</span><span class="d">${fmtDist(Math.max(0, x.at - nav.along))}</span></li>`).join('')}</ol>
    ${nav.model.hazards.length ? `<section aria-labelledby="sec-hz"><h2 id="sec-hz" class="km1-lsec__head"><span class="km1-lsec__title">この経路の注意</span><span class="km1-lsec__count">${nav.model.hazards.length}&nbsp;件</span></h2>
      <ul class="steps">${nav.model.hazards.map((h) => `<li><span>${esc(hazardText({ ...h, inM: Math.max(0, h.at0 - nav.along) }))}</span></li>`).join('')}</ul></section>` : ''}
    <section aria-labelledby="sec-roads"><h2 id="sec-roads" class="km1-lsec__head"><span class="km1-lsec__title">通る道路</span><span class="km1-lsec__count">${nav.sections.length}&nbsp;区間</span></h2>
      <ol class="secs" role="list">${nav.sections.map((x, i) => sectionRow(x, i, { along: nav.along })).join('')}</ol></section>
  </div>`;
}

function render() {
  const panel = document.getElementById('panel');
  document.documentElement.dataset.theme = nm.dark ? 'dark' : 'light';
  if (!state.nav) { document.getElementById('banner').hidden = true; document.getElementById('drivebar').hidden = true; panel.innerHTML = screenPlan(); return; }
  document.querySelector('.live').classList.toggle('live--list', state.nav.showList);
  panel.innerHTML = state.nav.showList ? stepList() : '';
  renderDrive();
}

// ---------------------------------------------------------------- 操作

const panel = document.getElementById('panel');
/** 探す: 関東の索引（駅・町名・施設）と横浜市西部の詳しい索引を先に、国土地理院の住所・地名検索を後に。近い順 */
let searchSeq = 0;
async function runSearch(k, q, { gsi = true } = {}) {
  const seq = ++searchSeq;
  const near = nearPoint();
  const [local, g] = await Promise.all([localHits(q), gsi ? searchPlaces(q).catch(() => []) : []]);
  if (seq !== searchSeq) return; // 打ち続けているあいだの古い答えは捨てる
  const seen = new Set(local.map((h) => `${h.name}|${Math.round(h.lon * 200)}|${Math.round(h.lat * 200)}`));
  const addr = g.filter((h) => !seen.has(`${h.name}|${Math.round(h.lon * 200)}|${Math.round(h.lat * 200)}`))
    .map((h) => ({ ...h, sub: '住所・地名', distM: Math.round(Math.hypot((h.lon - near.lon) * 91000, (h.lat - near.lat) * 111000)) }))
    .sort((a, b) => a.distM - b.distM);
  state.hits[k] = [...local, ...addr].map((h) => ({ ...h, in: inRegion(h) })).sort((a, b) => b.in - a.in).slice(0, 20);
  renderHits(k);
}
panel.addEventListener('submit', (ev) => {
  const k = ev.target.dataset.search;
  if (!k) return;
  ev.preventDefault();
  const q = ev.target.q.value.trim();
  state.query[k] = q;
  if (q) runSearch(k, q);
});
// 打ちながら候補を出す（索引はすぐ、住所の検索は打つ手が止まってから）
let typeTimer = null;
panel.addEventListener('input', (ev) => {
  const f = ev.target.closest('form[data-search]');
  if (!f) return;
  const k = f.dataset.search, q = ev.target.value;
  state.query[k] = q;
  clearTimeout(typeTimer);
  if (q.trim().length < 1) { state.hits[k] = null; renderHits(k); return; }
  typeTimer = setTimeout(() => runSearch(k, q.trim(), { gsi: q.trim().length >= 2 }), 250);
});
panel.addEventListener('change', (ev) => {
  const o = ev.target.dataset.opt;
  if (o === 'poi') { const k = ev.target.value; mapOpts.poiKinds = ev.target.checked ? [...new Set([...mapOpts.poiKinds, k])] : mapOpts.poiKinds.filter((x) => x !== k); }
  if (o === 'north') mapOpts.north = ev.target.value === '1';
  if (o === 'b3d') mapOpts.b3d = ev.target.checked;
  if (o) { store.set('navi-live.mapopts', mapOpts); nm.setOptions(mapOpts); return; }
  const a = ev.target.dataset.action;
  if (a === 'vehicle') { state.vehicleId = ev.target.value; store.set('navi-live.vehicle', state.vehicleId); state.result = null; nm.setRoutes([], null); drawRegulations(); render(); }
  if (a === 'traffic') { state.traffic = ev.target.value; findRoutes(); }
  if (a === 'usetime') { state.useTime = ev.target.checked; state.result = null; nm.setRoutes([], null); render(); }

});
document.addEventListener('click', (ev) => {
  const rec = ev.target.closest('[data-recent]');
  if (rec) { const r = recent[+rec.dataset.recent]; if (r) setPoint('to', { ...r }); return; }
  const hit = ev.target.closest('[data-hit]');
  if (hit) {
    const [k, i] = hit.dataset.hit.split(':');
    const h = state.hits[k][+i];
    if (!h.in) { state.error = `「${h.name}」は対象の地域の外です。`; render(); return; }
    state.error = null;
    setPoint(k, { lon: h.lon, lat: h.lat, label: h.name });
    return;
  }
  const secBtn = ev.target.closest('[data-sec]');
  if (secBtn) { showSection(+secBtn.dataset.sec); return; }
  const btn = ev.target.closest('[data-action]');
  if (!btn || btn.getAttribute('aria-disabled') === 'true') return;
  const a = btn.dataset.action;
  if (a === 'find') findRoutes();
  else if (a === 'start') startNav();
  else if (a === 'end') endNav();
  else if (a === 'sim') startNav(undefined, { sim: true });
  else if (a === 'select') select(btn.dataset.id);
  else if (a === 'opts') { optsOpen = !optsOpen; render(); }
  else if (a === 'voice') { speech.on = !speech.on; store.set('navi-live.voice', speech.on); if (!speech.on) speechSynthesis?.cancel?.(); renderDrive(); }
  else if (a === 'overview') { follow = false; nm.fit(state.nav.model.line, 60); renderDrive(); }
  else if (a === 'list') { state.nav.showList = !state.nav.showList; render(); nm.map.resize(); }
  else if (a === 'follow') { follow = true; if (state.nav.pos) nm.setMe([state.nav.pos.lon, state.nav.pos.lat], state.nav.bearing, true); render(); }
  else if (a === 'theme') { nm.setDark(!nm.dark); render(); }
  else if (a === 'here') useHere();
  else if (a === 'edit-from') { editFrom = !editFrom; state.hits.from = null; render(); if (editFrom) document.getElementById('q-from')?.focus(); }
  else if (a === 'swap') { const f = state.from, t = state.to; state.from = t; state.to = f; store.set('navi-live.from', t); store.set('navi-live.to', f); state.result = null; drawPins(); render(); findRoutes(); }
  else if (a === 'change-dest') { state.result = null; state.selected = null; nm.setRoutes([], null); render(); document.getElementById('q-to')?.focus(); }
  else if (a === 'veh') { vehOpen = !vehOpen; render(); }
  else if (a === 'road-close') { roadDetail = null; nm.setPicked(null); render(); }
});

/** 区間を地図で示す（経路の線の上に重ねて、そこへ寄せる） */
function showSection(i) {
  const route = state.nav?.route ?? state.result?.candidates.find((c) => c.id === state.selected);
  if (!route) return;
  const secs = state.nav?.sections ?? sectionsOf(route);
  const sec = secs[i];
  if (!sec) return;
  const coords = [];
  for (const la of state.nav ? state.nav.model.linksAlong : linksAlongOf(route)) {
    if (la.at1 <= sec.at0 || la.at0 >= sec.at1) continue;
    const pts = linkCoords(state.net, la.link, la.dir);
    coords.push(...(coords.length ? pts.slice(1) : pts));
  }
  if (coords.length < 2) return;
  nm.setPicked(coords);
  if (state.nav) { follow = false; renderDrive(); }
  nm.fit(coords, 80);
  say(`${sec.title}、${fmtDist(sec.lengthM)}。${sec.facts.join('、')}`);
}
panel.addEventListener('toggle', (ev) => { if (ev.target.dataset?.toggle === 'sec') secOpen = ev.target.open; }, true);

drawPins();
render();
if (state.from && state.to) nm.fit([[state.from.lon, state.from.lat], [state.to.lon, state.to.lat]], 60);
