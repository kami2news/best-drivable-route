// 実地図版（DEC-016）: 関東（DEC-029・034）と、札幌・仙台・名古屋・関西・福岡の都市圏（DEC-039）で、実際の道路データから経路を出す。
// 流れ: 出発地（現在地・住所検索・地図をタップ）と目的地を決める → 車両を選ぶ → 経路を探す
//       → 候補を比べる（自動では案内を始めない。要件 2-1）→ 案内開始（GPS で現在地を追う）
import { RoadGraph, DEFAULT_OPTIONS, resolveWidth, describeVehicle, PARAMS_STATUS } from '../engine/index.js';
import { VEHICLE_SPECS, specName, specToVehicle } from '../data/vehicles.js';
import { LIVE_ATTRIBUTION, loadNetwork, loadRegionChunks, boundsFor, inRegion, toLonLat, searchPlaces, regionIndex, chunkKeysFor, fetchMapChunk, loadRoadSigns } from './loader.js';
import { REGIONS, nearestRegion, outlineOf, regionById, regionNames, regionsAt, regionsFor } from './regions.js';
import { signName, signUrl } from './signs.js';
import { driveLabels } from './drivelabels.js';
import { unpackSigns } from '../prep/roadsigns.js';
import { planTripAsync, closuresBetween, closerTrip, needsWider } from './trip.js';
import { MAX_VIAS, STAY_MIN, tradeoff, legsOf, timetable, darkDrive, bestOrder, stopGroups, parsePlace, encodePlan, decodePlan } from './plan.js';
import { closureKey } from '../prep/closures.js';
import { TRAFFIC_PERIODS, isRestDay, periodAt } from '../prep/traffic.js';
import { roadInfo, routeSections, linkNear, roadTitle } from './roadinfo.js';
import { errorText } from './net.js';
import { createNavMap } from './navmap.js';
import { attachMapDetail } from './mapdetail.js';
import { loadSearchIndex, searchIndex } from './search.js';
import { loadServiceAreas, areaItems, isAreaLabel } from './serviceareas.js';
import { loadExits, nameExits } from './exits.js';
import { buildDriveModel, snapToRoute, driveState, shortText, subText, nextVoice, hazardText } from './guidance.js';
import { loadStops, classifyStops } from './stops.js';
import { setHtml, focusOn } from './dom.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const km = (m) => (m / 1000).toFixed(1);
const fmtDist = (m) => (m >= 1000 ? `${km(m)} km` : `${Math.max(10, Math.round(m / 10) * 10)} m`);
const clock = (d) => `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
const hhmm = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
/** 声で読む距離（「2411 メートル」のような細かい数にしない） */
const spokenDist = (m) => (m >= 995 ? `${(m / 1000).toFixed(1).replace(/\.0$/, '')} キロ` : `${Math.max(10, Math.round(m / 10) * 10)} メートル`);
/** 読み上げソフトに知らせる（同じ文でも、もう一度読まれるように入れ直す） */
let sayTimer = null;
const say = (t) => { const el = document.getElementById('sr'); el.textContent = ''; clearTimeout(sayTimer); sayTimer = setTimeout(() => { el.textContent = t; sayTimer = setTimeout(() => { el.textContent = ''; }, 10000); }, 60); }; // 古い知らせが画面の下に残って、あとから読まれないように消す
const store = { get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* 無視 */ } } };
const BASE = new URL('../', location.href).href; // リポジトリの最上位（data/regions/ を読む）

const state = {
  from: store.get('navi-live.from', null), to: store.get('navi-live.to', null),
  vias: store.get('navi-live.vias', []), // 寄る所（順番どおり。{lon, lat, label, stayMin}）
  when: { kind: 'now' }, // いつ出るか（now・depart・arrive と、その時刻）
  order: null, // 回る順番の比べ
  vehicleId: store.get('navi-live.vehicle', 'toyota-alphard'),
  useTime: true, traffic: 'auto', query: { from: '', via: '', to: '' }, hits: { from: null, via: null, to: null },
  net: null, loading: null, error: null, result: null, selected: null, snap: null,
  nav: null, // { route, steps, cum, line, watch, idx, offRoute }
};
const vehicle = () => { const s = VEHICLE_SPECS.find((x) => x.id === state.vehicleId) || VEHICLE_SPECS[0]; return specToVehicle(s); };

// ---------------------------------------------------------------- 地図（ナビ用に描き直した地理院ベクトル地図）
let follow = true;
const nm = await createNavMap('map', {
  center: [139.535, 35.475], zoom: 12.5, region: REGIONS.filter((r) => r.ready).flatMap(outlineOf),
  onClick: (at) => onMapClick(at),
  onUserMove: () => { if (state.nav && follow) { follow = false; render(); } },
});
nm.onAltClick = (id) => select(id);
// 道路番号の標識: 全国の高速道路と、地図に出ている都市圏のぶん（DEC-039）
const signSets = new Map();
const showSigns = () => {
  const b = nm.map.getBounds(), c = nm.map.getCenter(), ids = new Set(['japan', nearestRegion({ lon: c.lng, lat: c.lat }).id]);
  for (const r of REGIONS) if (r.ready && r.bbox[0] < b.getEast() && r.bbox[2] > b.getWest() && r.bbox[1] < b.getNorth() && r.bbox[3] > b.getSouth()) ids.add(r.id);
  for (const id of ids) if (!signSets.has(id)) {
    signSets.set(id, []);
    loadRoadSigns(BASE, id).then((d) => { signSets.set(id, unpackSigns(d).features); nm.setSigns({ type: 'FeatureCollection', features: [...signSets.values()].flat() }); }).catch((e) => console.warn('道路番号を読めませんでした', id, e));
  }
};
nm.map.on('moveend', showSigns);
showSigns();
loadExits(BASE).then((x) => nm.setPlaces(x.places())).catch((e) => console.warn('IC・JCT の名前を読めませんでした', e));
globalThis.navMap = nm.map; // 確認用（開発者ツールから地図を動かす）
const detailCtl = attachMapDetail(nm, { base: BASE });
const inset = nm.createInset(document.getElementById('inset'));
// 地図の設定（施設の種類・向き・立体の建物）。docs/map-elements-research.md の 6
const mapOpts = store.get('navi-live.mapopts', { poiKinds: ['fuel', 'grocery'], north: false, b3d: false });
nm.setOptions(mapOpts);
const LL = (p) => [p.lon, p.lat];
// 見出しの「地域」: 地図のある都市圏を出し、選ぶとそこへ動く（DEC-039）
const areaSel = document.getElementById('area');
areaSel.innerHTML = REGIONS.filter((r) => r.ready).map((r) => `<option value="${r.id}">${esc(r.name)}</option>`).join('');
const showArea = () => { const c = nm.map.getCenter(); areaSel.value = nearestRegion({ lon: c.lng, lat: c.lat }).id; };
areaSel.addEventListener('change', () => { nm.map.jumpTo({ center: regionById(areaSel.value).center, zoom: 11.5 }); });
nm.map.on('moveend', showArea);
showArea();
const drawPins = () => nm.setPins(state.from && LL(state.from), state.to && LL(state.to), state.vias.map(LL));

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
  const region = regionsAt({ lon, lat })[0];
  if (!region) return null;
  const { dir, index } = await regionIndex({ base: BASE, region });
  const d = tolM / 111320;
  const keys = chunkKeysFor(index, [lon - d * 1.3, lat - d, lon + d * 1.3, lat + d]).slice(0, 4);
  const chunks = await Promise.all(keys.map((k) => fetchMapChunk(BASE, dir, k, index.z, undefined, region)));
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
/** 道路番号の標識。形で国道・県道・高速が分かる。標識にできない番号は文字の札にする（DEC-038） */
const refBadge = (ref, roadClass, drive = false) => {
  if (!ref) return '';
  const id = signName(ref, roadClass), img = id && signUrl(id + (nm.dark ? '@n' : ''));
  // 走行中は、標識の中の数字も 16 px に届く大きさで（DEC-041。絵の中の数字は 1 桁 16・2 桁 15・3 桁 12.5 px ほど）
  const k = !drive ? 0.8 : /met-|exp-/.test(id ?? '') ? 1.2 : /-\d{3}/.test(id ?? '') ? 1.28 : 1.07;
  return img ? `<img class="road-sign" src="${img.url}" width="${Math.round(img.w * k)}" height="${Math.round(img.h * k)}" alt="${esc(ref)}">` : `<span class="road-ref road-ref--${roadClass === 'expressway' ? 'exp' : 'route'}">${esc(ref)}</span>`;
};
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
    ? `<div class="row map-pop__go"><button type="button" class="km1-btn km1-btn--primary" data-k="to">ここを目的地にする</button>${state.to && state.vias.length < MAX_VIAS ? '<button type="button" class="km1-btn" data-k="via">ここに寄る</button>' : ''}<button type="button" class="km1-btn" data-k="from">ここを出発地にする</button></div>`
    : '<span>使える範囲（点線の枠）の外です。</span>';
  div.innerHTML = `<div class="road-slot"><p class="note">道路を調べています…</p></div>${pickHtml}`;
  div.addEventListener('click', (e2) => {
    const k = e2.target.closest('button')?.dataset.k;
    if (!k) return;
    setPoint(k, { ...p, label: `地図で選んだ地点（${p.lat.toFixed(4)}, ${p.lon.toFixed(4)}）` });
    nm.closePopup();
  });
  if (div.querySelector('button')) say('場所を選ぶボタンと、道路の情報を出しました。');
  // 道路の情報は縦に長いので、押した所が上半分なら下へ、下半分なら上へ開く（画面の外や見出しの下に隠れないように）
  const py = nm.map.project([lon, lat]).y, ch = nm.map.getContainer().clientHeight;
  nm.popup([lon, lat], div, { maxWidth: '340px', anchor: py < ch / 2 ? 'top' : 'bottom', onClose: () => { nm.setPicked(null); if (document.activeElement === document.body) nm.map.getCanvas().focus({ preventScroll: true }); } });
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
    slot.innerHTML = `<p class="note">道路の情報を読めませんでした（${esc(errorText(e).replace(/。$/, ''))}）。</p>`;
  }
}

function setPoint(k, p) {
  if (k === 'via') {
    if (state.vias.length >= MAX_VIAS) { state.error = `寄る所は ${MAX_VIAS} か所までです。どれかを外してください。`; render(); return; }
    state.vias.push({ ...p, stayMin: 15 });
  } else { state[k] = p; store.set(`navi-live.${k}`, p); }
  state.hits[k] = null; state.query[k] = '';
  if (k === 'to') pushRecent(p);
  edit = null;
  toTop = true;
  tourChanged();
}

/** 地点・順番が変わったら、経路を出し直す */
function tourChanged() {
  store.set('navi-live.vias', state.vias);
  state.result = null; state.selected = null; state.order = null; orderSeq++; state.error = null;
  nm.setRoutes([], null);
  drawPins();
  render();
  if (state.from && state.to) { nm.fit([state.from, ...state.vias, state.to].map(LL), 60); findRoutes(); }
  else if (state.to && !state.from) useHere(); // 出発地はふだん現在地
}

/** 現在地が取れない理由（端末の英語の文は出さない） */
const geoError = (err) => ({ 1: '現在地の利用が許可されていません。ブラウザの設定で位置情報を許可するか、', 2: '電波の状態などで現在地が分かりません。', 3: '現在地を確かめるのに時間がかかりすぎました。' }[err.code] ?? '現在地を取得できませんでした。');

/** 現在地を出発地にする（取れなければ、出発地を選んでもらう） */
const toFrom = () => { const held = focusHeld(); render(); if (held) focusOn('#q-from'); }; // 現在地が使えないときは、出発地の欄へ
function useHere() {
  if (!('geolocation' in navigator)) { edit = 'from'; state.error = 'この端末では現在地を使えません。出発地を探して選んでください。'; toFrom(); return; }
  state.loading = { msg: '現在地を確かめています', ratio: 0.03 };
  render();
  navigator.geolocation.getCurrentPosition((pos) => {
    state.loading = null;
    const pt = { lon: pos.coords.longitude, lat: pos.coords.latitude, label: '現在地' };
    if (!inRegion(pt)) { edit = 'from'; state.error = `現在地が使える範囲（${regionNames()}）の外です。出発地を探して選んでください。`; toFrom(); return; }
    state.error = null;
    setPoint('from', pt);
  }, (err) => { state.loading = null; edit = 'from'; state.error = `${geoError(err)}出発地を探して選んでください。`; toFrom(); }, { enableHighAccuracy: true, timeout: 15000 });
}

// ---------------------------------------------------------------- 道路網と経路

const covers = (outer, inner) => outer[0] <= inner[0] && outer[1] <= inner[1] && outer[2] >= inner[2] && outer[3] >= inner[3];

/** date: 走る日時。閉まっている道が変わるときは読み直す（DEC-090） */
async function ensureNetwork(points, wide = 0, date = new Date()) {
  const { regions, outside } = regionsFor(points), across = regions.length !== 1 || outside.length > 0;
  // 都市圏の中は、読んだ範囲に入っていれば使い回す。都市圏をまたぐときは、読んだ地点と都市圏が同じときだけ
  const near = (p) => state.net.points.some((q) => Math.hypot((p.lon - q.lon) * 91000, (p.lat - q.lat) * 111000) < 500);
  const same = state.net?.wide && state.net.points.length === points.length && points.every((p, i) => p.lon === state.net.points[i].lon && p.lat === state.net.points[i].lat); // 広く読んだときは、同じ地点なら使い回す
  if (!wide && state.net && closureKey(state.net.closureTables, state.net.date) === closureKey(state.net.closureTables, date) && (same || (across ? !!state.net.regions && regions.every((r) => state.net.regions.includes(r.id)) && points.every(near)
    : state.net.region === regions[0].id && covers(state.net.bbox, boundsFor(points, 500, regions[0]))))) return state.net;
  state.loading = { msg: '準備中', ratio: 0.05 };
  render();
  const onProgress = (msg, ratio) => { state.loading = { msg, ratio }; renderProgress(); };
  let net;
  try { net = await loadRegionChunks(points, { base: BASE, onProgress, date, wide }); net.wide = wide; } catch (e) {
    if (e.fatal || across || regions[0].id !== 'shutoken') throw e;
    console.warn('前もって作った道路網を読めないため、その場で組み立てます', e);
    net = null;
  }
  if (!net) try { net = await loadInWorker(points, onProgress); } catch (e) {
    if (!e.workerUnavailable) throw e;
    net = await loadNetwork(points, { base: BASE, onProgress }); // モジュールのワーカーが使えない環境
  }
  console.info('道路網', net.stats);
  net.graph = new RoadGraph(net.area);
  net.points = points;
  net.date = date;
  state.net = net;
  return net; // 規制と狭い道の線は、経路を出したあとに描く（drawRegulationsLater）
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

/** 読んだ範囲の全部の道を見るので時間がかかる。経路の計算と表示を先に済ませてから描く（DEC-051） */
function drawRegulationsLater() {
  if (!state.net || state.regsNet === state.net) return;
  setTimeout(() => { if (state.regsNet !== state.net) drawRegulations(); }, 60);
}
function drawRegulations() {
  state.regsNet = state.net;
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
  const all = at ? [at] : between, guess = all.some((c) => c.estimated), snow = all.some((c) => !/通行止め/.test(c.label));
  const note = `の予定です（${guess ? (snow ? '前の冬の日付から推定' : '発表の期限を過ぎています') : '県の発表'}）。${snow ? '雪で早く閉まる・開くのが遅れることがあります。' : '開く日は変わることがあります。'}`;
  if (at) return alertHtml('warning', `${at.name}は${/通行止め/.test(at.label) ? '通行止め' : '冬期閉鎖中'}です`, `${at.label.replace(' 冬期閉鎖', '')}${note}閉鎖区間の手前までの経路を出しています。`);
  if (!between.length) return '';
  return alertHtml('info', `${between.some((c) => /通行止め/.test(c.label)) ? '閉まっている' : '冬期閉鎖の'}道を避けています`, `${between.slice(0, 3).map((c) => `${c.name} ${c.label.replace(' 冬期閉鎖', '')}`).join('、')}${note}`);
}


/** 計画の出発時刻（着く時刻から決めるときは、経路が出る前なので道のりからのおおよそ） */
function planStart() {
  const { kind, at } = state.when;
  if (kind === 'depart') return at;
  if (kind !== 'arrive' || !state.from || !state.to) return new Date();
  const pts = [state.from, ...state.vias, state.to];
  const m = pts.slice(1).reduce((d, p, i) => d + Math.hypot((p.lon - pts[i].lon) * 91000, (p.lat - pts[i].lat) * 111000), 0);
  return new Date(Math.max(Date.now(), at.getTime() - ((m * 1.4) / 8.3) * 1000 - state.vias.reduce((t, v) => t + v.stayMin, 0) * 60000));
}
/** 計算の途中で画面に戻り、進み具合と残り時間を描く。新しい計算が始まっていたら、古いほうは止める */
class Stale extends Error {}
let routeSeq = 0;
let toTop = false; // 行き先を決めたときは、結果（着く時刻と損得）から見せる。並べ替えでは今の位置のまま
function stepper(isStale, onDraw) {
  let n = 0;
  const t0 = performance.now();
  return async ({ done, total, fresh }) => {
    if (fresh) n++;
    else return;
    const per = n > 1 ? (performance.now() - t0) / (n - 1) : null;
    onDraw(done, total, per == null ? null : Math.ceil(((total - done) * per) / 1000));
    await new Promise((r) => setTimeout(r, 0));
    if (isStale()) throw new Stale();
  };
}

async function findRoutes() {
  if (!state.from || !state.to) return;
  const seq = ++routeSeq, isStale = () => seq !== routeSeq;
  const points = [state.from, ...state.vias, state.to];
  state.error = null; state.result = null; state.order = null; orderSeq++;
  say('経路を計算しています。');
  let stale = false;
  try {
    let start = planStart();
    let net = await ensureNetwork(points, 0, start);
    if (points.some((p) => isAreaLabel(p.label))) net.areas = await loadServiceAreas(BASE).catch(() => null);
    if (isStale()) throw new Stale();
    state.loading = { msg: '経路を計算中', ratio: 0.5, eta: null };
    renderProgress();
    await new Promise((r) => setTimeout(r, 20));
    const traffic = state.traffic === 'auto' ? periodAt(start) : state.traffic;
    const go = () => planTripAsync(net, state.from, state.to, vehicle(), { ...DEFAULT_OPTIONS, ...(state.useTime ? { departAt: hhmm(start) } : {}) }, { traffic, vias: state.vias },
      stepper(isStale, (done, total, eta) => { state.loading = { msg: '経路を計算中', ratio: 0.5 + (0.48 * done) / total, eta }; renderProgress(); }));
    let trip = await go();
    // 閉鎖の周りで、地点から離れた道に着くとき: 読む範囲を 2 段階で広げ、いちばん近くに着く結果を使う（DEC-091）
    let best = { net, trip };
    while (needsWider(net, trip)) {
      const areas = net.areas; net = await ensureNetwork(points, +(net.wide ?? 0) + 1, start); net.areas = areas; trip = await go();
      if (closerTrip(best.trip, trip)) best = { net, trip };
    }
    if (net !== best.net) { ({ net, trip } = best); state.net = net; }
    // 着く時刻から決めるとき: 出る時刻は経路が決まるまで見込みなので、3 分より違えば、求めた時刻で規制を見直す（DEC-080）
    if (state.when.kind === 'arrive' && state.useTime && trip.res.ok) {
      const real = new Date(Math.max(Date.now(), state.when.at.getTime() - trip.res.candidates[0].timeS * 1000 - state.vias.reduce((t, v) => t + v.stayMin, 0) * 60000));
      if (Math.abs(real - start) > 180000) { start = real; const areas = net.areas; net = await ensureNetwork(points, 0, start); net.areas = areas; trip = await go(); }
    }
    const { res, snap, facility } = trip;
    state.closed = { at: trip.closedAt?.to ?? trip.closedAt?.from ?? null, between: [...new Set(points.slice(1).flatMap((p, i) => closuresBetween(net, points[i], p)))] };
    state.trafficUsed = net.traffic ? traffic : null;
    state.snap = { ...snap, facility };
    state.trip = trip;
    if (!res.ok && net.regions) res.message = `${res.message}都市圏をまたぐ経路は、高速道路を使う設定で探してください。`;
    state.result = res;
    state.selected = res.ok ? res.candidates[0].id : null;
    say(res.ok ? `候補が ${res.candidates.filter((c) => !c.sameAs).length} 件見つかりました。` : res.message);
  } catch (e) {
    stale = e instanceof Stale;
    if (!stale) state.error = errorText(e);
  } finally {
    if (!stale) { state.loading = null; drawRoutes(); drawRegulationsLater(); render(); if (toTop) { toTop = false; document.getElementById('panel').scrollTop = 0; if (state.result?.ok && focusHeld()) focusOn('#lead-title'); } }
  }
}

/** 回る順番を全部比べて、いちばん楽な順番を出す（DEC-036） */
let orderSeq = 0;
async function findOrder() {
  if (!state.trip || state.order?.busy) return;
  const seq = ++orderSeq, isStale = () => seq !== orderSeq;
  state.order = { busy: true, text: '順番を比べています' };
  render();
  try {
    const r = await bestOrder(state.net, state.trip, stepper(isStale, (done, total, eta) => {
      state.order.text = `順番を比べています（道のり ${done} / ${total}${eta ? `、あと約 ${eta} 秒` : ''}）`;
      const el = document.getElementById('order-text'); if (el) el.textContent = state.order.text;
    }));
    if (isStale()) return;
    state.order = r ? { ...r } : { failed: true };
    say(!r ? '順番を比べられませんでした。' : r.best === r.current ? 'いまの順番のままがおすすめです。' : 'おすすめの順番が見つかりました。');
  } catch (e) { if (e instanceof Stale) return; state.order = { failed: true }; console.error(e); }
  render();
}

/** 選んだ経路の行程（区間ごとの時間と、着く・出る時刻） */
function timetableOf(c) {
  const v = vehicle();
  c.legs ??= legsOf(state.net.graph, c, state.trip.nodes, (l) => resolveWidth(l, v).level);
  return timetable(c.legs, state.vias.map((x) => x.stayMin), state.when);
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
  until: 0,
  /** 話している最中か（端末が話し終えたことを知らせないときに備え、長さから見た時間でも切る） */
  get talking() { return this.on && !!globalThis.speechSynthesis?.speaking && Date.now() < this.until; },
  say(text) {
    if (!text) return;
    if (!this.on || !('speechSynthesis' in globalThis)) { say(text); return; } // 声を切っていても、読み上げソフトには伝える
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'ja-JP'; u.rate = 1.05;
    const v = speechSynthesis.getVoices().find((x) => x.lang?.startsWith('ja'));
    if (v) u.voice = v;
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
    this.until = Date.now() + text.length * 180 + 2000;
  },
};
let wakeLock = null;

function startNav(route = state.result?.candidates.find((x) => x.id === state.selected), { sim = false, quiet = false } = {}) {
  if (!route) return;
  const groups = stopGroups(state.trip.nodes), vias = state.vias;
  route.viaNames = groups.map((g) => g.map((i) => vias[i].label.replace(/（.*）$/, '')).join('・'));
  const net = state.net;
  const model = buildDriveModel(net.graph, route, null, (link, dir) => linkCoords(net, link, dir), vehicle());
  const prevSim = state.nav?.sim;
  if (state.nav?.watch != null) navigator.geolocation.clearWatch(state.nav.watch);
  const sections = routeSections(model.linksAlong, vehicle());
  // 寄る所: 着いたら次の区間へ。残りの寄る所は、探し直すときにも引き継ぐ
  const stops = model.steps.filter((x) => x.viaNo).map((x) => ({ at: x.at, name: route.viaNames[x.viaNo - 1], idx: groups[x.viaNo - 1], stay: x.kind === 'stop', stayMin: groups[x.viaNo - 1].reduce((m, i) => m + vias[i].stayMin, 0), done: false }));
  const legs = legsOf(net.graph, route).map((l, i) => ({ timeS: l.timeS, at0: stops[i - 1]?.at ?? 0, at1: stops[i]?.at ?? model.totalM }));
  state.nav = { stops, legs, halt: null, route, model, sections, along: 0, pos: null, offM: 0, offSince: null, spoken: new Set(), watch: null, sim: null, st: driveState(model, 0), rerouting: false, showList: false };
  follow = true;
  document.querySelector('.live').classList.add('live--driving');
  nm.setNarrowVisible(false);
  nm.setDriving(true);
  detailCtl.pause(routeDetail(model, net));
  nm.setDriveLabels(driveLabels(model));
  // 一時停止の向きのデータ（DEC-041）。読めないときは、道の大小だけで見分けたまま続ける
  loadStops(BASE, model.line).then((pts) => {
    if (state.nav?.model !== model) return;
    classifyStops(model, net.graph, (link, dir) => linkCoords(net, link, dir), pts);
    detailCtl.pause(routeDetail(model, net));
  }).catch((e) => console.warn('一時停止の向きを読めませんでした', e));
  // IC・JCT の名前と方面（DEC-055）。高速を使わない経路では読まない
  if (model.steps.some((x) => x.lines)) loadExits(BASE).then((ex) => {
    if (state.nav?.model === model && nameExits(model.steps, ex)) renderDrive();
  }).catch((e) => console.warn('IC・JCT の名前を読めませんでした', e));
  inset.hide();
  nm.map.resize();
  if (!quiet) speech.say(`${route.label}の経路で案内を開始します。次は ${spokenDist(model.steps[1]?.at ?? 0)}先、${shortText(model.steps[1] ?? model.steps[0])}です`);
  navigator.wakeLock?.request('screen').then((l) => { wakeLock = l; }).catch(() => {});
  if (sim || prevSim) startSim();
  else if ('geolocation' in navigator) {
    state.nav.watch = navigator.geolocation.watchPosition(onPos, (err) => { if (state.nav) { state.nav.gpsError = geoError(err); render(); } }, { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 });
  }
  render();
}

/** 走行中に地図に出す、経路の上の信号・交差点名・一時停止・踏切・目印 */
function routeDetail(model, net) {
  const f = (lon, lat, props) => ({ type: 'Feature', properties: props, geometry: { type: 'Point', coordinates: [lon, lat] } });
  const out = [], others = new Set(model.hazards.filter((h) => h.kind === 'stop' && h.hidden).map((h) => h.nodeId)); // 横道の一時停止は出さない
  for (const n of model.nodesAlong) {
    const nd = net.graph.node(n.id);
    if (n.signal) out.push(f(nd.lon, nd.lat, { key: `s:${n.id}`, kind: 'signal' }));
    else if (n.stop && !others.has(n.id)) out.push(f(nd.lon, nd.lat, { key: `t:${n.id}`, kind: 'stop' }));
    if (n.name) out.push(f(nd.lon, nd.lat, { key: `n:${n.id}`, kind: 'isec', name: n.name }));
  }
  for (const h of model.hazards) if (h.kind === 'crossing') out.push(f(h.lonlat[0], h.lonlat[1], { key: `x:${h.at0}`, kind: 'crossing' }));
  for (const st of model.steps) if (st.landmark) { const [lon, lat] = toLonLat(net.origin, [st.landmark.x, st.landmark.y]); out.push(f(lon, lat, { key: `l:${st.landmark.id}`, kind: 'landmark', name: st.landmark.name })); }
  return out;
}

/** 曲がる交差点の拡大図: 300 m 手前から、地図の上に交差点が見えてくるまで（同じ角を 2 つ見せず、角の名前と番号も隠さない。DEC-040） */
function updateInset(nav) {
  const st = nav.st, n = st.next;
  if (n.kind === 'turn' && follow && st.toNext < 120 && nav.insetDone !== n.at) {
    const nd = state.net.graph.node(n.nodeId), y = nm.map.project([nd.lon, nd.lat]).y;
    const top = document.getElementById('banner').getBoundingClientRect().bottom - nm.map.getContainer().getBoundingClientRect().top;
    if (y > top + 44 || st.toNext < 70) nav.insetDone = n.at; // 名前の板が収まる高さ。低い画面でも 70 m で閉じる
  }
  const want = n.kind === 'turn' && follow && st.toNext < 300 && nav.offSince == null && nav.insetDone !== n.at;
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
  if (!off) nav.along = Math.max(nav.along - 30, snap.along); // GPS の揺れで少し戻るのは許すが、大きくは戻さない
  checkStop(nav, [lon, lat], off);
  if (off && !nav.halt) nav.offSince ??= Date.now(); else nav.offSince = null;
  nav.st = driveState(nav.model, nav.along);
  const la = nav.model.linksAlong.find((x) => x.at1 >= nav.along);
  if (!off && !nav.halt) speech.say(nextVoice(nav.st, nav.spoken, { speedKmh: la?.link.speedKmh ?? 40, talking: speech.talking, now: hhmm(new Date()) }));
  // GPS が速さを出さないときは位置の変化から求める
  const now = Date.now();
  let mps = p.coords.speed;
  if (mps == null && nav.prev) { const dt = (now - nav.prev.t) / 1000; if (dt > 0.3) mps = Math.hypot((lon - nav.prev.lon) * nav.model.mLon, (lat - nav.prev.lat) * 111320) / dt; }
  nav.prev = { lon, lat, t: now };
  if (mps != null) nav.kmh = mps * 3.6;
  nm.setOnHighway(/^(expressway|motorway)$/.test(la?.link.roadClass ?? ''));
  updateInset(nav);
  // 外れて 6 秒続いたら、現在地から自動で探し直す
  if (off && nav.offSince && Date.now() - nav.offSince > 6000 && !nav.rerouting) autoReroute();
  let bearing = off ? p.coords.heading : snap.bearing;
  if (bearing == null || Number.isNaN(bearing)) bearing = snap.bearing;
  nm.setMe([lon, lat], bearing, follow, nav.st.toNext < 160 && nav.st.next.kind === 'turn' ? 18 : 17);
  if (nav.st.next.kind === 'arrive' && nav.st.toNext < 25) arrive();
  renderDrive();
}

/**
 * 寄る所に着いたか。駐車場は経路の線から外れるので、外れていても近くなら着いたとみなす。
 * 着いてから離れるまでは、案内も探し直しもせず静かに待つ（DEC-036）
 */
function checkStop(nav, [lon, lat], off) {
  const dist = (a) => Math.hypot((lon - a[0]) * nav.model.mLon, (lat - a[1]) * 111320);
  // SA・PA は構内が広いので、着いた・離れたの距離を長く取る
  if (nav.halt) { if (dist(nav.halt.pos) > (isAreaLabel(nav.halt.stop.name) ? 700 : 250)) leaveStop(); return; }
  const s = nav.stops.find((x) => !x.done);
  if (!s) return;
  const there = off ? s.stay && s.idx.some((i) => dist(LL(state.vias[i])) < (isAreaLabel(state.vias[i].label) ? 500 : 120)) : nav.along >= s.at - 25;
  if (!there) return;
  s.done = true;
  if (!s.stay) return;
  nav.along = Math.max(nav.along, s.at);
  nav.halt = { stop: s, pos: [lon, lat], leave: new Date(Date.now() + s.stayMin * 60000) };
  inset.hide(); nav.insetFor = null;
  speech.say(`${s.name}に着きました`);
}
/** 寄る所を出る。経路から外れていれば、いつもの探し直しで残りの寄る所を回る経路になる */
function leaveStop() {
  const nav = state.nav;
  if (!nav?.halt) return;
  nav.halt = null;
  const next = nav.stops.find((x) => !x.done);
  speech.say(`${next ? next.name : '目的地'}へ向かいます`);
}
/** 次に着く所（寄る所か目的地）と、最後の目的地までの残り時間 */
function navEta(nav) {
  const k = nav.stops.findIndex((x) => !x.done), cur = k < 0 ? nav.legs.length - 1 : k;
  const left = (i) => { const l = nav.legs[i]; return i === cur ? l.timeS * Math.min(1, Math.max(0, l.at1 - nav.along) / Math.max(1, l.at1 - l.at0)) : l.timeS; };
  let total = nav.halt ? Math.max(0, (nav.halt.leave - Date.now()) / 1000) : 0;
  const nextS = total + left(cur);
  for (let i = cur; i < nav.legs.length; i++) total += left(i) + (i < nav.legs.length - 1 ? nav.stops[i].stayMin * 60 : 0);
  return { stop: k < 0 ? null : nav.stops[k], nextS, driveS: left(cur), nextM: Math.max(0, nav.legs[cur].at1 - nav.along), totalS: total };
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
    const vias = state.vias.filter((_, i) => !nav.stops.some((x) => x.done && x.idx.includes(i))); // 済んだ所は外す
    const net = await ensureNetwork([{ lon: p.lon, lat: p.lat }, ...vias, state.to]);
    if ([...vias, state.to].some((q) => isAreaLabel(q.label))) net.areas = await loadServiceAreas(BASE).catch(() => null);
    // 高速道路を走っている間は、高速道路の上から探し直す（下の一般道に付けない）
    const onExpressway = /^(expressway|motorway)$/.test(nav.model?.linksAlong.find((x) => x.at1 >= (nav.along ?? 0))?.link.roadClass ?? '');
    const options = { ...DEFAULT_OPTIONS, ...(state.useTime ? { departAt: hhmm(new Date()) } : {}) };
    const trip = await planTripAsync(net, { lon: p.lon, lat: p.lat }, state.to, vehicle(), options, { onExpressway, traffic: periodAt(new Date()), vias }, stepper(() => state.nav !== nav, () => {}));
    const { res } = trip;
    if (!res.ok) throw new Error(res.message);
    state.vias = vias; store.set('navi-live.vias', vias); state.trip = trip; drawPins();
    const pick = res.candidates.find((c) => c.label === nav.route.label) ?? res.candidates[0];
    state.result = res; state.selected = pick.id;
    speech.say('ルートを探し直しました');
    startNav(pick, { quiet: true });
    drawRoutes();
    drawRegulationsLater();
  } catch (e) {
    if (e instanceof Stale) return;
    if (state.nav) { state.nav.rerouting = false; state.nav.offSince = Date.now(); state.nav.rerouteError = errorText(e); renderDrive(); }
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
  nm.setSafe({});
  nm.resetView();
  nm.map.resize();
  drawRoutes();
  render();
}

// ---------------------------------------------------------------- 画面

const ARROW = { straight: 'arrow-up', 'slight-left': 'arrow-left', left: 'arrow-left', 'sharp-left': 'arrow-left', 'slight-right': 'arrow-right', right: 'arrow-right', 'sharp-right': 'arrow-right', 'uturn-left': 'arrow-left', 'uturn-right': 'arrow-right' };

/** KM1 のアイコン（B 案）。HTML の先頭に埋め込んだ記号を使う */
const ki = (name, size = 20) => `<svg class="km1-icon km1-icon--b" width="${size}" height="${size}" viewBox="0 0 20 20" focusable="false" aria-hidden="true"><use href="#km1-i-${name}"/></svg>`;
/** 音を消した記号（KM1 にまだないので、音の記号に斜線を重ねる） */
const MUTED = '<svg class="km1-icon km1-icon--b" width="20" height="20" viewBox="0 0 20 20" focusable="false" aria-hidden="true"><use href="#km1-i-volume"/><path d="M3 3l14 14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
const num = (v) => `<span class="km1-num">${v}</span>`;
const alertHtml = (kind, title, text = '') => {
  const k = { danger: ['status-error', 'エラー：'], warning: ['status-warning', '注意：'], info: ['status-info', '情報：'], success: ['status-success', '成功：'] }[kind];
  return `<div class="km1-alert km1-alert--${kind}">${ki(k[0])}<div class="km1-alert__body"><p class="km1-alert__title"><span class="km1-alert__kind">${k[1]}</span>${esc(title)}</p>${text ? `<div class="km1-alert__text">${esc(text)}</div>` : ''}</div></div>`;
};

function hitsHtml(k) {
  const hits = state.hits[k];
  if (!hits) return '';
  if (hits.note) return `<p class="note">${esc(hits.note)}</p>`;
  if (!hits.length) return '<p class="note">見つかりませんでした。別の言い方や住所で探すか、地図を押して選んでください。</p>';
  return `<ul role="list" class="km1-list km1-list--dividers" aria-label="候補の場所">${hits.map((h, i) => `<li class="km1-li"><button type="button" class="km1-li__primary" data-hit="${k}:${i}">
    <span class="km1-li__lead">${ki('location')}</span><span class="km1-li__text"><span class="km1-li__title">${esc(h.name)}</span>
    <span class="km1-li__desc">${esc([h.sub, h.in ? '' : '使える範囲の外'].filter(Boolean).join('　'))}</span></span>
    ${h.distM != null ? `<span class="km1-li__meta">${num(fmtDist(h.distM).replace(' ', '&nbsp;'))}</span>` : ''}</button></li>`).join('')}</ul>`;
}
const renderHits = (k) => {
  const el = document.getElementById(`hits-${k}`), hits = state.hits[k];
  if (!el) return;
  setHtml(el, hitsHtml(k), `#q-${k}`);
  if (hits) say(hits.note ?? (hits.length ? `候補の場所が ${hits.length} 件あります。` : '見つかりませんでした。'));
};
/** 探す: 地域の索引（施設・駅・バス停）を先に、国土地理院の住所・地名検索を後に。近い順 */
// 索引は都市圏ごと（地図の中心・選んだ地点のある所）と、全国の駅・空港・観光地（どこからでも探せるように。DEC-039）
const searchUrls = () => {
  const ids = new Set([nearPoint(), state.from, state.to].filter(Boolean).map((p) => nearestRegion(p).id));
  return [...[...ids].map((id) => `${id}-search`), ...(ids.has('shutoken') ? ['yokohama-west-search'] : []), 'japan-search'].map((f) => new URL(`data/regions/${f}.json.gz`, BASE).href);
};
function nearPoint() { const c = nm.map.getCenter(); return state.from && state.from.label !== '現在地' ? { lon: c.lng, lat: c.lat } : state.from ?? { lon: c.lng, lat: c.lat }; }
async function localHits(q) {
  const lists = await Promise.all(searchUrls().map((u) => loadSearchIndex(u).catch(() => [])));
  const areas = await loadServiceAreas(BASE).then(areaItems).catch(() => []);
  const hits = searchIndex([...lists.flat(), ...areas], q, nearPoint(), 30);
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
  if (!recent.length) return '<p class="note">例：新宿駅、セブン 鶴ヶ峰、横浜市旭区役所。地図を押して選ぶこともできます。</p>';
  return `<ul role="list" class="km1-list km1-list--dividers" aria-label="最近の目的地">
    <li class="km1-lsec"><h3 class="km1-lsec__head"><span class="km1-lsec__title">最近の目的地</span></h3>
    <ul role="list" class="km1-lsec__list">${recent.map((r, i) => `<li class="km1-li"><button type="button" class="km1-li__primary" data-recent="${i}">
      <span class="km1-li__lead">${ki('clock')}</span><span class="km1-li__text"><span class="km1-li__title">${esc(r.label)}</span></span></button></li>`).join('')}</ul></li></ul>`;
}
/** 探す欄を開いている地点（null・from・via・to）。目的地が決まるまでは、いつも目的地の欄を出す */
let edit = null;
const EDIT_LABEL = { from: '出発地を探す', via: '寄る所を探す', to: '目的地' };
const dayText = (d) => (d.toDateString() === new Date().toDateString() ? '' : `${d.getMonth() + 1}/${d.getDate()} `);
/** 損得の文を、意味の切れ目でだけ折り返す */
const phrases = (t) => t.split(/(?<=[・、]|比べて )/).map((x) => `<span class="nobr">${esc(x)}</span>`).join('');
const hoursText = (min) => (min >= 60 ? `${Math.floor(min / 60)}&nbsp;時間${min % 60 ? ` ${min % 60}&nbsp;分` : ''}` : `${min}&nbsp;分`);
const localInput = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}T${hhmm(d)}`;

function searchForm(k) {
  return `<form class="where__search" data-search="${k}" role="search">
      <label class="km1-label" for="q-${k}">${EDIT_LABEL[k]}</label>
      <div class="pt__row">
        <input id="q-${k}" class="km1-input where__input" type="search" name="q" placeholder="駅・住所・地図のリンク" value="${esc(state.query[k])}" autocomplete="off" enterkeyhint="search" aria-describedby="q-hint">
        <button type="submit" class="km1-btn">${ki('search')}探す</button>
      </div>
      <p class="km1-hint" id="q-hint">店はいつもの地図アプリで探し、共有リンクや座標をここに貼れます。地図を押して選ぶこともできます。</p>
    </form>
    <div id="hits-${k}">${state.hits[k] ? hitsHtml(k) : k === 'to' && !state.to && !state.query.to ? recentHtml() : ''}</div>`;
}

/** 行程: 出発地 → 寄る所 → 目的地。経路が出たら、着く時刻・出る時刻と区間の中身も出す（DEC-036） */
function tourCard(tt) {
  const k = edit ?? (state.to ? null : 'to'), n = state.vias.length;
  const row = (kind, no, title, time, desc, ctl = '', del = '') => `<li class="km1-tl__item km1-tl__item--stop tour__stop" style="${no > 0 ? '--km1-tl-a:var(--brand);' : ''}${kind !== 'to' && state.to ? '--km1-tl-b:var(--brand)' : ''}">
      <span class="km1-tl__time">${time ? clock(time) : ''}</span><span class="km1-tl__rail" aria-hidden="true"></span>
      <div class="km1-tl__body">${del ? `<div class="tour__head"><p class="km1-tl__title">${esc(title)}</p>${del}</div>` : `<p class="km1-tl__title">${esc(title)}</p>`}${desc ? `<p class="km1-tl__desc">${desc}</p>` : ''}${ctl}</div></li>`;
  const leg = (i) => {
    const x = tt?.rows[i];
    if (!x) return '';
    const bits = [hoursText(Math.max(1, Math.round(x.driveS / 60))), `${km(x.distanceM)}&nbsp;km`, x.narrowM >= 50 && `狭い道 ${fmtDist(x.narrowM).replace(' ', '&nbsp;')}`, x.rights && `右折 ${x.rights}&nbsp;回`].filter(Boolean);
    return `<li class="km1-tl__item km1-tl__item--leg" style="--km1-tl:var(--brand)"><span class="km1-tl__time"></span><span class="km1-tl__rail" aria-hidden="true"></span><div class="km1-tl__body"><p class="km1-tl__desc">${bits.join('・')}</p></div></li>`;
  };
  const iconBtn = (act, i, icon, label, off = false) => off ? '<span class="tour__gap" aria-hidden="true"></span>' : `<button type="button" class="km1-btn km1-btn--subtle km1-btn--icon" id="${act}-${i}" data-action="${act}" data-i="${i}" aria-label="${esc(label)}">${ki(icon)}</button>`;
  const vias = state.vias.map((v, i) => {
    const name = v.label.replace(/（.*）$/, '');
    return leg(i + 1) + row('via', i + 1, `${i + 1}. ${v.label}`, tt?.rows[i + 1].arrive, tt && v.stayMin ? `${clock(tt.rows[i + 1].leave)} に出る` : '', `<div class="tour__ctl">
        <select class="km1-select tour__stay" id="stay-${i}" data-action="stay" data-i="${i}" aria-label="${esc(name)}にいる時間">${STAY_MIN.map((m) => `<option value="${m}" ${m === v.stayMin ? 'selected' : ''}>${m ? `${hoursText(m).replaceAll('&nbsp;', ' ')}いる` : '通るだけ'}</option>`).join('')}</select>
        ${n > 1 ? iconBtn('via-up', i, 'arrow-up', `${name}を先に回る`, i === 0) + iconBtn('via-down', i, 'arrow-down', `${name}を後に回る`, i === n - 1) : ''}</div>`, iconBtn('via-del', i, 'dismiss', `${name}を行程から外す`));
  }).join('');
  const dest = state.to ? leg(n + 1) + row('to', n + 1, state.to.label, tt?.rows[n + 1].arrive, '目的地', '') : '';
  const w = state.when;
  return `<section class="km1-card where" aria-labelledby="tour-title">
    <h2 id="tour-title" class="km1-card__title" tabindex="-1">${n ? '行程' : '行き先'}</h2>
    <ol role="list" class="km1-tl tour ${tt ? '' : 'tour--plain'}">
      ${row('from', 0, state.from ? state.from.label : '現在地', tt?.rows[0].leave, '出発地')}${vias}${dest}
    </ol>
    <div class="row">
      ${state.to && n < MAX_VIAS ? `<button type="button" class="km1-btn" id="b-via" data-action="edit" data-k="via" aria-expanded="${k === 'via'}">${ki('add')}寄る所を足す</button>` : ''}
      ${n > 1 && state.result?.ok ? `<button type="button" class="km1-btn" id="b-order" data-action="order" ${state.order?.busy ? 'aria-disabled="true"' : ''}>${ki('sort')}回る順番を比べる</button>` : ''}
    </div>
    ${orderHtml()}
    ${k ? `<div class="where__edit">${k === 'from' ? `<div class="row"><button type="button" class="km1-btn" data-action="here">${ki('location')}現在地から出る</button></div>` : ''}${searchForm(k)}
      ${edit ? `<div class="row"><button type="button" class="km1-btn km1-btn--subtle" data-action="edit" data-k="">${ki('dismiss')}探す欄を閉じる</button></div>` : ''}</div>` : ''}
    ${state.from && state.to && !state.loading && !state.result ? `<div class="row"><button type="button" class="km1-btn km1-btn--primary" data-action="find">${ki('search')}この行き先で経路を出す</button></div>` : ''}
    <div class="row">
      ${k !== 'from' ? '<button type="button" class="km1-btn km1-btn--subtle" id="b-from" data-action="edit" data-k="from">出発地を変える</button>' : ''}
      ${state.to && k !== 'to' ? '<button type="button" class="km1-btn km1-btn--subtle" id="b-to" data-action="edit" data-k="to">目的地を変える</button>' : ''}
      ${state.from && state.to ? `<button type="button" class="km1-btn km1-btn--subtle" id="b-swap" data-action="swap">${ki('sync')}逆に回る</button>` : ''}
      ${state.to ? `<button type="button" class="km1-btn km1-btn--subtle" id="b-share" data-action="share">${ki('link')}${state.copied ? 'コピーしました' : '計画のリンクをコピー'}</button>` : ''}
    </div>
    ${state.to ? `<div class="tour__when"><div class="km1-field"><label class="km1-label" for="when">いつ</label><select class="km1-select" id="when" data-action="when">
        <option value="now" ${w.kind === 'now' ? 'selected' : ''}>いま出る</option><option value="depart" ${w.kind === 'depart' ? 'selected' : ''}>出る時刻を決める</option><option value="arrive" ${w.kind === 'arrive' ? 'selected' : ''}>着く時刻を決める</option></select></div>
      ${w.kind !== 'now' ? `<div class="km1-field"><label class="km1-label" for="when-at">${w.kind === 'depart' ? '出る日時' : '目的地に着く日時'}</label><input class="km1-input" id="when-at" type="datetime-local" data-action="when-at" value="${localInput(w.at)}"></div>` : ''}</div>` : ''}
  </section>`;
}

/** 順番の比べの結果 */
function orderHtml() {
  const o = state.order;
  if (!o) return '';
  if (o.busy) return `<p class="note" id="order-text" role="status">${esc(o.text)}</p>`;
  if (o.failed) return alertHtml('warning', '順番を比べられませんでした', '寄る所のどれかに、この車で行ける道がない可能性があります。');
  if (o.best === o.current) return alertHtml('success', 'いまの順番のままがおすすめです', `時間と運転の負担で、${o.count} 通りの回り方を比べました。`);
  const as = (x) => ({ timeS: x.timeS, tollYen: x.yen, narrowM: x.narrowM, rightTurns: x.rights, unsignalRight: 0 });
  return alertHtml('info', `${o.best.order.map((i) => state.vias[i - 1].label.replace(/（.*）$/, '')).join(' → ')} の順がおすすめです`, `いまの順番と比べて ${tradeoff(as(o.best), as(o.current)).text}（${o.count} 通りを比較）`)
    + `<div class="row"><button type="button" class="km1-btn km1-btn--primary" data-action="order-use">${ki('check')}この順番にする</button></div>`;
}

/** 夜の運転・間に合うかの知らせ */
function tourAlerts(tt) {
  let out = '';
  if (tt.late) { const end = new Date(Date.now() + tt.end - tt.start); out += alertHtml('warning', `${clock(state.when.at)} には間に合いません`, `いま出ると ${dayText(end)}${clock(end)} に着きます。`); }
  const d = darkDrive(tt, state.to.lat, state.to.lon);
  // はじめから夜の運転なら、本人が分かっているので言わない
  if (d.darkMin >= 10 && d.from.at - tt.start > 60000 && d.sunset > tt.start) {
    const canMove = state.when.kind !== 'now' && d.earlierMin && tt.start - d.earlierMin * 60000 > Date.now();
    out += alertHtml('info', `日の入り（${clock(d.sunset)}）のあとに ${d.darkMin} 分走ります`, canMove ? `${hoursText(d.earlierMin).replaceAll('&nbsp;', ' ')}早く出ると、明るいうちに着きます。` : state.vias.some((v) => v.stayMin) ? '寄る所にいる時間を短くすると、夜の運転を減らせます。' : '');
  }
  return out;
}

/** 料金の表示。体系から計算した額は目安なので「約」を付ける */
const yenText = (c) => (c.tollYen > 0 ? `${c.tollEstimated ? '約 ' : ''}${c.tollYen.toLocaleString('ja-JP')}&nbsp;円` : '料金なし');
/** 中身が同じ候補は 1 行にまとめ、名前を並べる */
const candLabel = (c) => [c, ...state.result.candidates.filter((x) => x.sameAs === c.id)].map((x) => x.label).join('・');
/** 速さ優先（いちばん早い候補）と比べた損得。速さ優先そのものには、おすすめが何を避けているかを返す */
function tradeOf(c) {
  const cs = state.result.candidates, fast = cs.find((x) => x.id === 'fast'), rec = cs[0];
  if (!fast || fast.sameAs || cs.length < 2) return null;
  if (c.id !== 'fast') { const t = tradeoff(c, fast); return t.same ? null : { ...t, lead: `いちばん早い経路と比べて ${t.text}`, short: t.text }; }
  return { ...tradeoff(rec, fast), lead: 'いちばん早い経路です', short: 'いちばん早い' };
}
/** 候補の一覧の 1 行（選ぶと地図の線が変わる） */
function candRow(c) {
  const conf = { 高: 'success', 中: 'warning', 低: 'danger' }[c.confidence];
  const sel = state.selected === c.id;
  return `<li class="km1-li ${sel ? 'km1-li--selected' : ''}"><button type="button" class="km1-li__primary" data-action="select" data-id="${c.id}" aria-pressed="${sel}">
    <span class="km1-li__time">${c.timeMin}&nbsp;分</span>
    <span class="km1-li__text"><span class="km1-li__title">${esc(candLabel(c))}</span>
      ${tradeOf(c) ? `<span class="cand__trade">${phrases(tradeOf(c).short)}</span>` : ''}
      <span class="km1-li__desc"><span class="km1-num">${km(c.distanceM)}</span>&nbsp;km　${yenText(c)}　狭い道&nbsp;<span class="km1-num">${fmtDist(c.narrowM)}</span>　走りやすさ&nbsp;<span class="km1-num">${c.stars}</span>/5</span></span>
    <span class="km1-li__meta"><span class="km1-badge km1-badge--${conf}">確度&nbsp;${c.confidence}</span></span></button></li>`;
}

function progressHtml() {
  const l = state.loading, pct = Math.round(l.ratio * 100);
  return `<div class="km1-progress" id="prog"><div class="km1-progress__head"><span class="km1-progress__label">${esc(l.msg)}</span><span class="km1-progress__value">${pct}%${l.eta ? `（あと約 ${l.eta} 秒）` : ''}</span></div>
    <div class="km1-progress__track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}" aria-label="${esc(l.msg)}"><div class="km1-progress__bar" style="width:${pct}%"></div></div></div>`;
}
let progressSaid = 0;
function renderProgress() {
  const el = document.getElementById('prog');
  if (!el || !state.loading) return;
  setHtml(el, progressHtml().replace(/^<div[^>]*>|<\/div>$/g, ''));
  if (state.loading.eta > 5 && Date.now() - progressSaid > 15000) { progressSaid = Date.now(); say(`${state.loading.msg}。あと約 ${state.loading.eta} 秒。`); }
}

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
  const tt = sel ? timetableOf(sel) : null;
  if (!r?.ok) out += tourCard(null);
  if (state.loading) out += progressHtml();
  if (state.error) out += alertHtml('danger', state.error);
  if (r && !r.ok) out += alertHtml('danger', r.message);
  if (r?.ok && sel) {
    const far = Math.max(state.snap.from, state.snap.to, ...state.snap.vias), byArrive = state.when.kind === 'arrive', trade = tradeOf(sel);
    out += `<section class="km1-card km1-card--accent" aria-labelledby="lead-title">
        <h2 id="lead-title" class="km1-card__title" tabindex="-1">${esc(state.to.label)}まで${state.vias.length ? `（寄る所 ${state.vias.length}）` : ''}</h2>
        <div class="lead"><p class="lead__arrive">${dayText(byArrive ? tt.start : tt.end) ? `<small class="lead__day">${dayText(byArrive ? tt.start : tt.end)}</small>` : ''}${clock(byArrive ? tt.start : tt.end)}<small>${byArrive ? 'に出る' : '着'}</small></p>
          <div><p class="lead__what">${['運転&nbsp;' + hoursText(Math.max(1, Math.round(tt.driveS / 60))).replaceAll(' ', '&nbsp;'), `${km(sel.distanceM)}&nbsp;km`, yenText(sel).replaceAll(' ', '&nbsp;')].map((x) => `<span class="nobr">${x}</span>`).join('・')}</p>
          <p class="lead__sub">${esc(sel.label)}・${byArrive ? `${clock(tt.end)} 着` : `${clock(tt.start)} 発`}${tt.stayMin ? `・寄る所に ${hoursText(tt.stayMin)}` : ''}</p></div></div>
        ${trade ? `<p class="lead__trade">${phrases(trade.lead)}</p>` : ''}
      </section>
      <div class="row plan__go">
        <button type="button" class="km1-btn km1-btn--primary" data-action="start">${ki('play')}案内を開始</button>
        <button type="button" class="km1-btn" data-action="sim">GPS なしで試走</button>
      </div>
      ${tourAlerts(tt)}
      ${tourCard(tt)}
      ${state.trafficUsed ? `<div class="km1-field"><label class="km1-label" for="traffic">混雑の見込み</label><select class="km1-select" id="traffic" data-action="traffic">
        <option value="auto" ${state.traffic === 'auto' ? 'selected' : ''}>出る時刻に合わせる：${TRAFFIC_PERIODS[periodAt(tt.start)]}</option>
        ${Object.entries(TRAFFIC_PERIODS).map(([k, t]) => `<option value="${k}" ${state.traffic === k ? 'selected' : ''}>${t}</option>`).join('')}</select>
        ${state.traffic === 'auto' && isRestDay(tt.start) ? '<p class="km1-hint">土日・祝日・年末年始の調査はないため、日中は平日の昼間、朝と夜は空いているときの時間です。混みやすい行楽地へは「平日の朝夕」が目安になります。</p>' : ''}</div>` : ''}
      ${closureHtml()}
      ${far > 120 && !state.closed?.at ? alertHtml('warning', `地点から道路まで ${Math.round(far)} m 離れています`, state.snap.facility ? '高速道路の施設の入口・出口から計算しました。' : 'この車で行き来できる、いちばん近い道路から計算しました。') : ''}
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
        <label class="km1-check"><input class="km1-check__box" type="checkbox" data-action="usetime" ${state.useTime ? 'checked' : ''}>出る時刻の時間帯規制（通学路の通行止めなど）を考える</label>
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
          <li><i class="dash" style="--legend:${nm.colors.closed}"></i>通行止め（拡大時は標識つき）</li><li><i class="dot" style="--legend:${nm.colors.timed}"></i>時間帯規制</li><li><i class="wide" style="--legend:${nm.colors.route}"></i>経路</li><li><i class="wide" style="--legend:${nm.colors.alt}"></i>ほかの候補</li><li><i style="--legend:${nm.colors.narrow}"></i>この車には狭い道（拡大時）</li>
        </ul>
      </div></div></div>
    <p class="note">${esc(regionNames())}と、それをつなぐ高速道路で使えます。判定に使った車両：${esc(describeVehicle(vehicle()))}。運転負荷の係数は${PARAMS_STATUS}です。規制は JARTIC のデータで、すべてではありません。実際の運転では現地の標識に従ってください。</p>
    <p class="note">${esc(LIVE_ATTRIBUTION)}</p>
    <p class="note">designed by KM1</p>
  </div>`;
  return out;
}
let vehOpen = false;

const ARROW_SVG = (m, size = 64) => {
  const rot = { straight: 0, 'slight-left': -40, left: -90, 'sharp-left': -135, 'slight-right': 40, right: 90, 'sharp-right': 135 }[m] ?? 0;
  if (m === 'arrive') return `<svg width="${size}" height="${size}" viewBox="0 0 64 64" aria-hidden="true"><path d="M18 56V8M18 10h28l-6 9 6 9H18" fill="none" stroke="currentColor" stroke-width="6" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
  if (/^uturn/.test(m)) return `<svg width="${size}" height="${size}" viewBox="0 0 64 64" aria-hidden="true"${m === 'uturn-left' ? ' style="transform:scaleX(-1)"' : ''}><path d="M18 60V24a14 14 0 0 1 28 0V40" fill="none" stroke="currentColor" stroke-width="7" stroke-linecap="round"/><path d="M46 56L35 40H57Z" fill="currentColor"/></svg>`;
  // 下から来て、交差点（中央）で向きを変える矢印
  const r = (rot * Math.PI) / 180, ex = 32 + Math.sin(r) * 22, ey = 30 - Math.cos(r) * 22;
  const hx = Math.sin(r), hy = -Math.cos(r), px = -hy, py = hx;
  return `<svg width="${size}" height="${size}" viewBox="0 0 64 64" aria-hidden="true"><path d="M32 60V30L${ex.toFixed(1)} ${ey.toFixed(1)}" fill="none" stroke="currentColor" stroke-width="7" stroke-linejoin="round" stroke-linecap="round"/>
    <path d="M${(ex + hx * 6).toFixed(1)} ${(ey + hy * 6).toFixed(1)}L${(ex - hx * 6 + px * 9).toFixed(1)} ${(ey - hy * 6 + py * 9).toFixed(1)}L${(ex - hx * 6 - px * 9).toFixed(1)} ${(ey - hy * 6 - py * 9).toFixed(1)}Z" fill="currentColor"/></svg>`;
};

/** 走行中の画面（上の主役の帯・下の帯）。位置が変わるたびに書き換える */
// 押している間は描き直さない（位置の更新でボタンが入れ替わると、押しても反応しないため）
let pressedAt = 0;
document.addEventListener('pointerdown', () => { pressedAt = Date.now(); }, true);
for (const t of ['pointerup', 'pointercancel']) document.addEventListener(t, () => setTimeout(() => { pressedAt = 0; renderDrive(); }, 0), true);
function renderDrive() {
  const nav = state.nav;
  if (!nav || Date.now() - pressedAt < 1000) return;
  const st = nav.st, n = st.next;
  const banner = document.getElementById('banner'), bar = document.getElementById('drivebar');
  banner.hidden = false; bar.hidden = false;
  banner.className = 'live__banner km1-card km1-card--accent';
  coverBehindList();
  const off = nav.offSince != null;
  const sub = subText(n), toSign = n.kind === 'turn' && n.toRef && signName(n.toRef, n.toClass) ? refBadge(n.toRef, n.toClass, true) : '';
  setHtml(banner, nav.arrived ? `<div class="turn"><span class="turn__arrow">${ARROW_SVG('arrive', 52)}</span><div><p class="turn__what">目的地に到着しました</p></div></div>`
    : nav.halt ? `<div class="turn turn--halt"><span class="turn__arrow">${ARROW_SVG('arrive', 52)}</span><div><p class="turn__what">${esc(nav.halt.stop.name)}に着きました</p>
        <p class="turn__sub">${clock(nav.halt.leave)} に出る計画です。車が動き出すと、案内に戻ります。</p></div>
        <button type="button" class="km1-btn" data-action="leave">次へ出発</button></div>`
    : off ? `<div class="turn"><span class="turn__arrow">${ki('sync', 28)}</span><div><p class="turn__what">${nav.rerouting ? 'ルートを探し直しています' : '経路から外れています'}</p><p class="turn__sub">${esc(nav.rerouteError ?? 'このまま進むと、現在地から探し直します。')}</p></div></div>`
    : `<div class="turn"><span class="turn__arrow">${ARROW_SVG(n.kind === 'arrive' ? 'arrive' : n.maneuver, 52)}</span>
      <div><p class="turn__dist">${nav.pos ? fmtDist(st.toNext).replace(' ', '&nbsp;') : '現在地を待っています'}</p>
        <p class="turn__what">${esc(shortText(n))}</p>${sub || toSign ? `<p class="turn__sub">${toSign}${esc(sub)}</p>` : ''}</div>
      ${st.after ? `<div class="turn__then">その先${ARROW_SVG(st.after.maneuver, 28)}</div>` : '<span></span>'}</div>`);
  // 寄る所が残っていれば、まず次に着く所。最後の目的地は小さく添える
  const eta = navEta(nav);
  const arriveAt = new Date(Date.now() + eta.nextS * 1000);
  const late = new Date(Date.now() + (eta.nextS + eta.driveS * 0.15) * 1000); // 余裕を見た到着（信号・混み具合のぶれ）
  const hz = st.ahead[0];
  setHtml(bar, `
    ${hz && !nav.halt ? alertHtml('warning', hazardText(hz)) : ''}
    ${nav.halt ? '' : roadStrip(nav)}
    <div class="bar">
      ${st.speedLimit ? `<span class="speed-sign" role="img" aria-label="最高速度 ${st.speedLimit} km/h">${st.speedLimit}</span>` : ''}
      <div class="bar__eta"><p class="bar__time">${clock(arriveAt)}<small>〜${clock(late)} 着</small></p>
        <p class="bar__rest">${eta.stop ? `${esc(eta.stop.name)}・` : '残り '}${km(eta.nextM)}&nbsp;km${eta.stop ? `・目的地 ${clock(new Date(Date.now() + eta.totalS * 1000))}` : `・${Math.max(1, Math.round(eta.nextS / 60))}&nbsp;分`}${nav.sim ? '・試走中' : ''}</p></div>
      <button type="button" class="km1-btn km1-btn--subtle" id="b-voice" data-action="voice" aria-pressed="${speech.on}" aria-label="音声の案内" title="音声の案内">${speech.on ? ki('volume') : MUTED}<span class="km1-btn__label" aria-hidden="true">音声</span></button>
      ${follow ? `<button type="button" class="km1-btn km1-btn--subtle" id="b-view" data-action="overview" aria-label="経路の全体を見る" title="経路の全体を見る">${ki('map')}<span class="km1-btn__label" aria-hidden="true">全体</span></button>` : `<button type="button" class="km1-btn km1-btn--subtle" id="b-view" data-action="follow" aria-label="現在地に戻る" title="現在地に戻る">${ki('location')}<span class="km1-btn__label" aria-hidden="true">現在地</span></button>`}
      <button type="button" class="km1-btn km1-btn--subtle" id="b-list" data-action="list" aria-expanded="${nav.showList}" aria-controls="panel" aria-label="案内の一覧" title="案内の一覧">${ki('list')}<span class="km1-btn__label" aria-hidden="true">一覧</span></button>
      <button type="button" class="km1-btn" id="b-end" data-action="end">案内を終了</button>
    </div>`);
  document.getElementById('inset').style.top = `${banner.offsetTop + banner.offsetHeight + 8}px`; // 拡大図は、いつも案内の帯のすぐ下
  // 出典は走行中も隠さない（要件 D4）: 下の帯を、出典の行の上に置く
  const credit = document.querySelector('.maplibregl-ctrl-attrib');
  if (credit) bar.style.bottom = `calc(${credit.offsetHeight + 4}px + env(safe-area-inset-bottom))`;
  document.querySelector('.live').style.setProperty('--banner-bottom', `${banner.offsetTop + banner.offsetHeight}px`);
  const wrap = document.getElementById('map').getBoundingClientRect(), bn = banner.getBoundingClientRect(), br = bar.getBoundingClientRect();
  nm.setSafe(matchMedia('(max-height: 480px)').matches ? (innerWidth >= 560 ? { left: bn.right } : {}) : { top: bn.bottom - wrap.top, bottom: wrap.bottom - br.top });
  if (nav.showList) setHtml(document.getElementById('panel'), stepList());
}

/** 走行中: いま走っている道路と、次に入る道路（DEC-031）。車線数や幅は一覧で見る（走行中は読む量を減らす。DEC-040） */
function roadStrip(nav) {
  if (nav.arrived || nav.offSince != null) return '';
  const la = nav.model.linksAlong.find((x) => x.at1 >= nav.along) ?? nav.model.linksAlong.at(-1);
  if (!la) return '';
  const l = la.link, w = resolveWidth(l, vehicle());
  const si = nav.sections.findIndex((x) => nav.along >= x.at0 && nav.along < x.at1);
  const nxt = si >= 0 ? nav.sections[si + 1] : null;
  const ref = l.ref && l.ref !== roadTitle(l) ? l.ref : null;
  return `<div class="roadstrip" role="group" aria-label="走っている道路">
    <p class="roadstrip__now"><b>${esc(roadTitle(l))}</b>${refBadge(ref, l.roadClass, true)}
      ${w.level >= 2 ? `<span class="km1-badge km1-badge--${levelTone(w.level)}">${esc(roadInfo(l, vehicle()).levelText)}</span>` : ''}</p>
    ${nxt && nxt.at0 - nav.along < 1500 ? `<p class="roadstrip__next">${fmtDist(nxt.at0 - nav.along)} 先から ${esc(nxt.title)}${nxt.maxLevel >= 3 ? '・狭い所あり' : ''}</p>` : ''}
  </div>`;
}

function stepList() {
  const nav = state.nav;
  return `<div class="km1-page">
    <header class="km1-page__head"><div><h1 class="km1-page__title" id="list-title" tabindex="-1">案内の一覧</h1><p class="km1-page__sub">${esc(nav.route.label)}　残り ${km(nav.st.remainM)}&nbsp;km</p></div>
      <div class="km1-page__actions"><button type="button" class="km1-btn km1-btn--subtle" data-action="theme">${ki(nm.dark ? 'weather-sunny' : 'eye')}${nm.dark ? '昼の地図' : '夜の地図'}</button>
      <button type="button" class="km1-btn" data-action="list">${ki('dismiss')}閉じる</button></div></header>
    ${roadDetailHtml()}
    <ol class="steps">${nav.model.steps.filter((x) => !x.merged).map((x) => `<li ${x === nav.st.next ? 'aria-current="step"' : ''} data-done="${x.at <= nav.along}"><span>${esc(shortText(x))}${subText(x) ? `<br><span class="note">${esc(subText(x))}</span>` : ''}</span><span class="d">${fmtDist(Math.max(0, x.at - nav.along))}</span></li>`).join('')}</ol>
    ${nav.model.hazards.some((h) => !h.hidden) ? `<section aria-labelledby="sec-hz"><h2 id="sec-hz" class="km1-lsec__head"><span class="km1-lsec__title">この経路の注意</span><span class="km1-lsec__count">${nav.model.hazards.filter((h) => !h.hidden).length}&nbsp;件</span></h2>
      <ul class="steps">${nav.model.hazards.filter((h) => !h.hidden).map((h) => `<li><span>${esc(hazardText({ ...h, inM: Math.max(0, h.at0 - nav.along) }))}</span></li>`).join('')}</ul></section>` : ''}
    <section aria-labelledby="sec-roads"><h2 id="sec-roads" class="km1-lsec__head"><span class="km1-lsec__title">通る道路</span><span class="km1-lsec__count">${nav.sections.length}&nbsp;区間</span></h2>
      <ol class="secs" role="list">${nav.sections.map((x, i) => sectionRow(x, i, { along: nav.along })).join('')}</ol></section>
  </div>`;
}

function render() {
  const panel = document.getElementById('panel');
  document.documentElement.dataset.theme = nm.dark ? 'dark' : 'light';
  if (state.error !== errorSaid) { errorSaid = state.error; if (state.error) say(`エラー：${state.error}`); }
  if (!state.nav) { document.getElementById('banner').hidden = true; document.getElementById('drivebar').hidden = true; coverBehindList(); setHtml(panel, screenPlan(), '#tour-title'); return; }
  document.querySelector('.live').classList.toggle('live--list', state.nav.showList);
  setHtml(panel, state.nav.showList ? stepList() : '');
  renderDrive();
}
let errorSaid = null;
/** いまの操作の場所が、画面の部品の中か、行き場をなくしているか（ほかを操作している人の場所は奪わない） */
const focusHeld = () => document.activeElement === document.body || document.getElementById('panel').contains(document.activeElement);
/** 一覧が案内の帯や地図に重なる幅では、隠れた側を操作できないようにする（見えないボタンに入らないように） */
function coverBehindList() {
  const off = !!state.nav?.showList && innerWidth < 1024;
  for (const id of ['map', 'banner', 'drivebar', 'inset']) document.getElementById(id).inert = off;
}
addEventListener('resize', coverBehindList);
function toggleList(on = !state.nav.showList) {
  state.nav.showList = on;
  render();
  nm.map.resize();
  if (on) document.getElementById('panel').scrollTop = 0;
  focusOn(on ? '#list-title' : '#b-list');
}
/** 探す欄を閉じて、開いたボタンに戻る */
function closeEdit() { const k = edit; edit = null; render(); focusOn(`#b-${k}`); }
document.addEventListener('keydown', (ev) => {
  if (ev.key !== 'Escape' || ev.isComposing) return;
  if (nm.closePopup()) return;
  if (state.nav?.showList) toggleList(false);
  else if (!state.nav && edit) closeEdit();
});

// ---------------------------------------------------------------- 操作

const panel = document.getElementById('panel');
/** 探す: その都市圏の索引（駅・町名・施設）を先に、国土地理院の住所・地名検索を後に。近い順 */
let searchSeq = 0;
async function runSearch(k, q, { gsi = true } = {}) {
  const seq = ++searchSeq;
  // ほかの地図で見つけた場所（共有リンク・座標）
  const pasted = parsePlace(q);
  if (pasted?.lat) { state.hits[k] = [{ name: pasted.label, sub: '貼った場所', lon: pasted.lon, lat: pasted.lat, in: inRegion(pasted) }]; renderHits(k); return; }
  if (pasted?.short) {
    if (!pasted.query) { state.hits[k] = { note: 'この短いリンクからは場所を読めません。店の名前か住所、または座標（35.46,139.62 の形）を貼ってください。' }; renderHits(k); return; }
    q = pasted.query;
  }
  const near = nearPoint();
  const [local, g] = await Promise.all([localHits(q), gsi ? searchPlaces(q).catch(() => []) : []]);
  if (seq !== searchSeq) return; // 打ち続けているあいだの古い答えは捨てる
  const seen = new Set(local.map((h) => `${h.name}|${Math.round(h.lon * 200)}|${Math.round(h.lat * 200)}`));
  const areaNames = new Set(local.filter((h) => isAreaLabel(h.name)).map((h) => h.name)); // 住所検索の「海老名ＳＡ」は、入口の分かる索引のほうを使う
  const addr = g.filter((h) => !areaNames.has(String(h.name).normalize('NFKC')) && !seen.has(`${h.name}|${Math.round(h.lon * 200)}|${Math.round(h.lat * 200)}`))
    .map((h) => ({ ...h, sub: '住所・地名', distM: Math.round(Math.hypot((h.lon - near.lon) * 91000, (h.lat - near.lat) * 111000)) }))
    .sort((a, b) => a.distM - b.distM);
  state.hits[k] = [...local, ...addr].map((h) => ({ ...h, in: inRegion(h) || isAreaLabel(h.name) })).sort((a, b) => b.in - a.in).slice(0, 20);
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
  if (a === 'vehicle') { state.vehicleId = ev.target.value; store.set('navi-live.vehicle', state.vehicleId); state.result = null; state.order = null; nm.setRoutes([], null); drawRegulations(); render(); }
  if (a === 'stay') {
    const v = state.vias[+ev.target.dataset.i], was = v.stayMin;
    v.stayMin = +ev.target.value;
    store.set('navi-live.vias', state.vias);
    // 「通るだけ」との切り替えは、出られる向きが変わるので経路も出し直す。時間の違いでも、そのあとの道の規制の時間が変わる（DEC-080）
    if (!was !== !v.stayMin && state.result) tourChanged(); else if (state.useTime) whenChanged(); else render();
  }
  if (a === 'when') {
    const soon = new Date(Math.ceil((Date.now() + 30 * 60000) / 600000) * 600000);
    state.when = ev.target.value === 'now' ? { kind: 'now' } : { kind: ev.target.value, at: state.when.at ?? soon };
    whenChanged();
  }
  if (a === 'when-at') { const d = new Date(ev.target.value); if (!Number.isNaN(d.getTime())) { state.when.at = d; whenChanged(); } }
  if (a === 'traffic') { state.traffic = ev.target.value; findRoutes(); }
  if (a === 'usetime') { state.useTime = ev.target.checked; state.result = null; nm.setRoutes([], null); render(); }

});
/** 時刻が変わった: 混雑の時間帯か時間帯規制が変わりうるときだけ、経路から出し直す */
function whenChanged() { if (state.result && state.from && state.to) findRoutes(); render(); }
async function sharePlan() {
  const url = `${location.href.split('#')[0]}#plan=${encodePlan(state)}`;
  try { await navigator.clipboard.writeText(url); state.copied = true; say('計画のリンクをコピーしました。'); setTimeout(() => { state.copied = false; render(); }, 3000); } catch { state.error = `コピーできませんでした。次のリンクを選んで写してください： ${url}`; }
  render();
}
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
  if (a === 'find') { toTop = true; findRoutes(); }
  else if (a === 'start') { startNav(); focusOn('#banner'); }
  else if (a === 'end') { endNav(); focusOn('[data-action="start"]'); say('案内を終了しました。'); }
  else if (a === 'sim') { startNav(undefined, { sim: true }); focusOn('#banner'); }
  else if (a === 'select') select(btn.dataset.id);
  else if (a === 'opts') { optsOpen = !optsOpen; render(); }
  else if (a === 'voice') { speech.on = !speech.on; store.set('navi-live.voice', speech.on); if (!speech.on) speechSynthesis?.cancel?.(); renderDrive(); }
  else if (a === 'overview') { follow = false; nm.fit(state.nav.model.line, 60); updateInset(state.nav); renderDrive(); }
  else if (a === 'list') toggleList();
  else if (a === 'follow') { follow = true; if (state.nav.pos) nm.setMe([state.nav.pos.lon, state.nav.pos.lat], state.nav.bearing, true); render(); }
  else if (a === 'theme') { nm.setDark(!nm.dark); render(); say(nm.dark ? '夜の地図にしました。' : '昼の地図にしました。'); }
  else if (a === 'here') useHere();
  else if (a === 'edit') { if (!btn.dataset.k || btn.dataset.k === edit) { if (edit) closeEdit(); } else { edit = btn.dataset.k; render(); focusOn(`#q-${edit}`); } }
  else if (a === 'swap') { const f = state.from; state.from = state.to; state.to = f; state.vias.reverse(); store.set('navi-live.from', state.from); store.set('navi-live.to', state.to); tourChanged(); }
  else if (a === 'via-up' || a === 'via-down') { const i = +btn.dataset.i, j = i + (a === 'via-up' ? -1 : 1); [state.vias[i], state.vias[j]] = [state.vias[j], state.vias[i]]; tourChanged(); focusOn(document.getElementById(`${a}-${j}`) ?? document.getElementById(`${a === 'via-up' ? 'via-down' : 'via-up'}-${j}`)); say(`${state.vias[j].label}を ${j + 1} 番目にしました。経路を計算しています。`); }
  else if (a === 'via-del') { const [v] = state.vias.splice(+btn.dataset.i, 1); tourChanged(); focusOn('#tour-title'); say(`${v.label}を行程から外しました。経路を計算しています。`); }
  else if (a === 'order') findOrder();
  else if (a === 'order-use') { state.vias = state.order.best.order.map((i) => state.vias[i - 1]); tourChanged(); }
  else if (a === 'share') sharePlan();
  else if (a === 'leave') { leaveStop(); renderDrive(); }
  else if (a === 'veh') { vehOpen = !vehOpen; render(); }
  else if (a === 'road-close') { roadDetail = null; nm.setPicked(null); render(); focusOn(state.nav ? '#list-title' : '#tour-title'); }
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

// 計画のリンクから開いたとき（# の後ろは送信されない）。読んだら番地から消す
const hadPlan = location.hash.startsWith('#plan=');
const linked = location.hash.startsWith('#plan=') ? decodePlan(location.hash.slice(6)) : null;
if (location.hash.startsWith('#plan=')) history.replaceState(null, '', location.pathname + location.search);
if (linked && [linked.to, ...linked.vias].every((p) => inRegion(p) || isAreaLabel(p.label))) { Object.assign(state, linked); store.set('navi-live.from', state.from); store.set('navi-live.to', state.to); tourChanged(); } else {
  if (hadPlan) state.error = '計画のリンクを読めませんでした。';
  drawPins();
  render();
  if (state.from && state.to) nm.fit([state.from, ...state.vias, state.to].map(LL), 60);
}
