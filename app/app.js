// ナビ試作の画面（検索 → 目的地決定 → ルートの条件と候補 → 案内中 → 到着）
// 要件 2-1: 目的地を決めても自動では案内を始めず、必ず条件と候補の画面を挟む。
// 要件 2-2: 条件を変えたら再計算するまで案内を始められない。
import {
  RoadGraph, DEFAULT_VEHICLE, DEFAULT_OPTIONS, VEHICLE_LIMITS, VEHICLE_CLASSES, classOfWidth, lengthClassOf, validateVehicle, describeVehicle,
  planRoutes, buildGuidance, MAX_VIAS, PARAMS_STATUS, PARAMS, REPORT_KINDS, REPORT_RULES, validateReport, ownReportEffects, resolveWidth,
} from '../engine/index.js';
import { SAMPLE_AREA } from '../data/sample-area.js';
import { TSURUGAMINE_AREA } from '../data/tsurugamine-area.js';
import { VEHICLE_SPECS, vehicleFromSpec, specName } from '../data/vehicles.js';
import { icon } from './icons.js';

// 道路網（エリア）。サンプル市は施設名で探す。鶴ヶ峰は国土地理院の実データで、施設名がないので地図で地点を選ぶ
const AREAS = {
  sample: { label: 'サンプル市（架空データ）', data: SAMPLE_AREA, origin: 'S', attribution: 'サンプル市（架空データ）・地図表示は試作の模式図' },
  tsurugamine: { label: '鶴ヶ峰駅周辺（国土地理院の実データ）', data: TSURUGAMINE_AREA, origin: null, pickOnMap: true,
    attribution: '出典：国土地理院（道路中心線・道路縁・建物・空中写真）、PLATEAU（国土交通省）、JARTIC 交通規制情報、地物 © OpenStreetMap contributors。規制は一部だけで、実際の案内には使えません' },
};
let graph = new RoadGraph(SAMPLE_AREA);
let pois = [];
const STORE_KEY = 'navi-proto.vehicle.v1';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const km = (m) => (m / 1000).toFixed(1);
const fmtDist = (m) => (m >= 1000 ? `${km(m)} km` : `${Math.round(m / 10) * 10} m`);
const clock = (date) => `${date.getHours()}:${String(date.getMinutes()).padStart(2, '0')}`;
const nodeName = (id) => {
  if (!id) return '';
  const n = graph.node(id);
  if (n.name) return n.name;
  const place = pois.find((p) => p.id === id);
  if (place) return `${place.name} 付近`;
  return state.area === 'sample' ? '名前のない交差点' : `地図で選んだ地点（北緯 ${n.lat?.toFixed(4)}、東経 ${n.lon?.toFixed(4)}）`;
};

function loadVehicle() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) { const r = validateVehicle(JSON.parse(raw)); if (r.ok) return r.value; }
  } catch { /* 保存できない環境では標準を使う */ }
  return { ...DEFAULT_VEHICLE };
}
function saveVehicle(v) { try { localStorage.setItem(STORE_KEY, JSON.stringify(v)); } catch { /* 無視 */ } }

// ユーザー報告（v0.9 §28）。試作では送信せず、この端末に保存して自分の経路にだけ反映する
const REPORT_KEY = 'navi-proto.reports.v1';
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
function loadReports() {
  try { const r = JSON.parse(localStorage.getItem(REPORT_KEY) || '[]'); return Array.isArray(r) ? r.filter((x) => validateReport(x).ok) : []; } catch { return []; }
}
function saveReports(list) { try { localStorage.setItem(REPORT_KEY, JSON.stringify(list)); } catch { /* 無視 */ } }

const state = {
  screen: 'search',
  area: 'sample', pick: 'dest', showNarrow: false,
  origin: 'S', dest: null, vias: [], query: '',
  vehicle: loadVehicle(),
  options: { ...DEFAULT_OPTIONS },
  calc: null, // 最後に計算したときの条件 {vehicle, options, stops}
  result: null,
  selected: 'recommended',
  editing: false, draft: null, errors: {},
  guide: null, // {route, steps, idx}
  timer: null,
  announce: '',
  reports: loadReports(),
  reportDraft: { kind: '', linkId: '', comment: '' },
  reportErrors: [],
};

function setArea(id) {
  const a = AREAS[id];
  state.area = id;
  graph = new RoadGraph(a.data);
  // 施設名で探せる場所: サンプル市は施設のノード、実データは地物（いちばん近い交差点に着く）
  pois = a.pickOnMap
    ? graph.pois.filter((p) => p.nodeId).map((p) => ({ id: p.nodeId, name: p.name, city: `${p.kind}・交差点まで約 ${p.distM} m`, kind: p.kind }))
    : [...graph.nodes.values()].filter((n) => n.poi);
  Object.assign(state, { origin: a.origin, dest: null, vias: [], query: '', result: null, calc: null, guide: null, pick: a.origin ? 'dest' : 'origin', showNarrow: !a.origin });
}
setArea('sample');

// ------------------------------------------------------------------ 計算
function stops() { return [state.origin, ...state.vias.filter(Boolean), state.dest]; }

function isStale() {
  if (!state.calc) return true;
  return JSON.stringify(state.calc) !== JSON.stringify({ vehicle: state.vehicle, options: state.options, stops: stops(), reports: state.reports.length });
}
function recalc() {
  state.result = planRoutes(graph, stops(), state.vehicle, { ...state.options, today: today(), ownReports: ownReportEffects(state.reports, today()) });
  state.calc = { vehicle: { ...state.vehicle }, options: { ...state.options }, stops: stops(), reports: state.reports.length };
  if (state.result.ok && !state.result.candidates.some((c) => c.id === state.selected)) state.selected = state.result.candidates[0].id;
  state.announce = state.result.ok
    ? `再計算しました。候補 ${uniqueCands().length} 件です。`
    : '条件に合う経路が見つかりません。';
}
function uniqueCands() { return state.result?.ok ? state.result.candidates : []; }
function selectedRoute() { return uniqueCands().find((c) => c.id === state.selected) || null; }

// ------------------------------------------------------------------ 地図
// 狭路レベルの色（KM1 の状態色）。L0〜1 は色を付けない
const NARROW_COLOR = { 2: 'var(--warning-ink)', 3: 'var(--danger)', 4: 'var(--danger-ink)', 5: 'var(--ink)' };

function mapSvg() {
  const nodes = [...graph.nodes.values()];
  const xs = nodes.map((n) => n.x), ys = nodes.map((n) => -n.y);
  const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  const k = span / 3600; // 線の太さ・文字の大きさの倍率（サンプル市が 1）
  const pad = 300 * k, padRight = (state.area === 'sample' ? 760 : 300) * k; // サンプル市は右側に地名の文字の分を取る
  const vb = [Math.min(...xs) - pad, Math.min(...ys) - pad, Math.max(...xs) - Math.min(...xs) + pad + padRight, Math.max(...ys) - Math.min(...ys) + pad * 2];
  const P = (id) => { const n = graph.node(id); return [n.x, -n.y]; };
  const linkPts = (l, dir = 'f') => { const pts = [P(l.from), ...(l.shape || []).map(([x, y]) => [x, -y]), P(l.to)]; return dir === 'f' ? pts : pts.reverse(); };
  const d = (pts) => pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join('');
  const width = { expressway: 30, motorway: 30, national: 34, major_local: 34, prefectural: 24, municipal: 18, residential: 14, alley: 10 };
  const v = state.vehicle;
  const roads = [...graph.links.values()].map((l) => {
    const path = d(linkPts(l));
    const w = (width[l.roadClass] || 16) * k;
    const unknown = !(l.widths && l.widths.length) && !l.widthRange;
    let out = `<path class="road road-casing" d="${path}" stroke-width="${w + 10 * k}"/>` +
      `<path class="road road-fill" d="${path}" stroke-width="${w}"${l.expressway ? ' style="stroke:var(--surface-sunken)"' : ''}/>`;
    if (state.showNarrow) {
      const lv = resolveWidth(l, v).level;
      if (NARROW_COLOR[lv]) out += `<path class="road" d="${path}" stroke-width="${w * 0.6}" style="stroke:${NARROW_COLOR[lv]}"/>`;
    }
    // 規制（JARTIC）: 終日の一方通行は矢印、終日の通行止めは赤の点線、時間帯規制は橙の点線
    if (l.oneway) out += `<path class="road road-oneway" d="${path}" style="stroke-width:${3 * k};stroke-dasharray:${4 * k} ${40 * k}"/>` + onewayArrow(linkPts(l), k);
    if (l.restrictions?.noEntry) out += `<path class="road road-closed" d="${path}" style="stroke-width:${7 * k};stroke-dasharray:${8 * k} ${10 * k}"/>`;
    else if (l.timeRules?.length) out += `<path class="road road-timed" d="${path}" style="stroke-width:${6 * k};stroke-dasharray:${14 * k} ${12 * k}"><title>${esc(l.timeRules.map((r) => r.label).join('、'))}</title></path>`;
    if (unknown) out += `<path class="road road-unknown" d="${path}" style="stroke-width:${6 * k};stroke-dasharray:${10 * k} ${18 * k}"/>`;
    return out;
  }).join('');

  let routes = '', blocked = '', marks = '';
  const sel = state.screen === 'guide' || state.screen === 'arrive' ? state.guide?.route : (isStale() ? null : selectedRoute());
  const routePath = (c) => d(c.arcs.flatMap((a, i) => { const pts = linkPts(a.link, a.from === a.link.from ? 'f' : 'r'); return i ? pts.slice(1) : pts; }));
  if (state.screen === 'compare' && state.result?.ok && !isStale()) {
    const seen = new Set();
    for (const c of state.result.candidates) {
      if (c.id === state.selected || c.sameAs || seen.has(c.signature)) continue;
      seen.add(c.signature);
      routes += `<path class="route-alt" d="${routePath(c)}" style="stroke-width:${16 * k};stroke-dasharray:${36 * k} ${26 * k}"/>`;
      const mid = c.nodeIds[Math.floor(c.nodeIds.length / 2)];
      const [mx, my] = P(mid);
      routes += `<g transform="translate(${mx} ${my - 70 * k}) scale(${k})"><rect x="-130" y="-34" width="260" height="56" rx="8" fill="var(--surface)" stroke="var(--stroke-strong)" stroke-width="3"/><text class="alt-label" text-anchor="middle" y="6" style="font-size:34px">${esc(c.label)}</text></g>`;
    }
    const ids = blockedIds();
    for (const l of graph.links.values()) if (ids.has(l.id)) blocked += `<path class="blocked" d="${d(linkPts(l))}" style="stroke-width:${10 * k};stroke-dasharray:${12 * k} ${14 * k}"/>`;
  }
  if (sel) {
    const path = routePath(sel);
    routes += `<path class="route-sel-halo" d="${path}" style="stroke-width:${44 * k}"/><path class="route-sel" d="${path}" style="stroke-width:${26 * k}"/>`;
    if (state.guide && state.screen === 'guide') {
      const step = state.guide.steps[state.guide.idx];
      const upto = sel.nodeIds.indexOf(step.nodeId);
      if (upto > 0) routes += `<path class="route-done" d="${routePath({ arcs: sel.arcs.slice(0, upto) })}" style="stroke-width:${26 * k}"/>`;
      const [vx, vy] = P(step.nodeId);
      marks += `<g transform="translate(${vx} ${vy}) scale(${k})"><circle r="46" fill="var(--surface)" stroke="var(--brand)" stroke-width="10"/><circle r="22" fill="var(--brand)"/></g>`;
    }
  }
  // 地名
  let labels = '';
  const pinned = new Set([state.origin, ...state.vias, state.dest].filter(Boolean));
  for (const n of nodes) {
    if (!n.name) continue;
    const major = n.poi;
    const below = pinned.has(n.id); // 旗と重ならないよう、旗のある地点は下に書く
    labels += `<text class="node-label${major ? '' : ' node-label--minor'}" x="${n.x + 40 * k}" y="${-n.y + (below ? 90 : -40) * k}" style="font-size:${(major ? 56 : 44) * k}px;stroke-width:${14 * k}px">${esc(n.name)}</text>`;
  }
  // 信号（実データ。OpenStreetMap）
  if (graph.pois.length) for (const n of nodes) if (n.signal) labels += `<rect x="${n.x - 10 * k}" y="${-n.y - 10 * k}" width="${20 * k}" height="${20 * k}" rx="${4 * k}" class="signal-mark"><title>信号${n.name ? `（${esc(n.name)}）` : ''}</title></rect>`;
  // 信号の推定（観測ではない。JARTIC 規制・航空写真・道路種別から。案内の「◯つ目の信号」には数えない）
  if (graph.pois.length) for (const n of nodes) if (n.signalEstimate) labels += `<rect x="${n.x - 10 * k}" y="${-n.y - 10 * k}" width="${20 * k}" height="${20 * k}" rx="${4 * k}" class="signal-mark signal-mark--est" style="stroke-width:${4 * k}"><title>信号（推定 ${Math.round(n.signalEstimate.p * 100)}%：${esc(n.signalEstimate.why.join('・'))}）</title></rect>`;
  // 地物（目印）。実データのエリアだけ。駅・役所・コンビニは名前も出す
  if (graph.pois.length) {
    const named = new Set(['駅', '役所', 'コンビニ', 'ガソリンスタンド']);
    for (const p of graph.pois) {
      labels += `<circle cx="${p.x}" cy="${-p.y}" r="${9 * k}" class="poi-dot${named.has(p.kind) ? ' poi-dot--major' : ''}"><title>${esc(p.name)}（${esc(p.kind)}）</title></circle>`;
      if (named.has(p.kind)) labels += `<text class="node-label node-label--minor" x="${p.x + 14 * k}" y="${-p.y + 6 * k}" style="font-size:${30 * k}px;stroke-width:${10 * k}px">${esc(p.name)}</text>`;
    }
  }
  const pin = (id, text) => {
    if (!id) return '';
    const [x, y] = P(id);
    return `<g transform="translate(${x} ${y}) scale(${k})"><rect x="-74" y="-118" width="148" height="70" rx="8" fill="var(--brand)"/><path d="M-18 -50L0 -18L18 -50Z" fill="var(--brand)"/><text class="pin-text" text-anchor="middle" y="-71" style="font-size:38px">${text}</text></g>`;
  };
  marks += pin(state.origin, '出発') + state.vias.map((vi, i) => pin(vi, state.vias.length > 1 ? `経由${i + 1}` : '経由')).join('') + pin(state.dest, '目的地');

  const picking = state.screen === 'search' && !!AREAS[state.area].pickOnMap;
  const label = sel ? `地図。選んだ経路は ${sel.nodeIds.length} か所の交差点を通ります。` : `地図。${AREAS[state.area].label}の道路網です。${picking ? '押した場所にいちばん近い交差点を選びます。' : ''}`;
  return `<svg class="mapsvg${picking ? ' mapsvg--pick' : ''}" viewBox="${vb.join(' ')}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="${esc(label)}">${roads}${blocked}${routes}${labels}${marks}</svg>`;
}

/** 一方通行の向きの矢印（リンクの中ほどに 1 つ） */
function onewayArrow(pts, k) {
  let total = 0;
  const seg = pts.slice(1).map((p, i) => { const L = Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]); total += L; return L; });
  let acc = 0;
  for (let i = 0; i < seg.length; i++) {
    if (acc + seg[i] >= total / 2 && seg[i] > 0) {
      const t = (total / 2 - acc) / seg[i];
      const [x1, y1] = pts[i], [x2, y2] = pts[i + 1];
      const x = x1 + (x2 - x1) * t, y = y1 + (y2 - y1) * t, a = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI;
      return `<path class="oneway-arrow" d="M-14 -10L10 0L-14 10Z" transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${a.toFixed(0)}) scale(${k})"><title>一方通行（JARTIC）</title></path>`;
    }
    acc += seg[i];
  }
  return '';
}

function blockedIds() {
  // 条件で通れないリンク（選択中の条件に基づく）
  return new Set(state.result?.blocked?.map((b) => b.linkId).filter(Boolean) || []);
}

function legend() {
  const sw = (style) => `<svg width="28" height="10" aria-hidden="true"><line x1="2" y1="5" x2="26" y2="5" ${style}/></svg>`;
  const items = [
    [sw('stroke="var(--brand)" stroke-width="5" stroke-linecap="round"'), '選んだ経路（実線）'],
  ];
  if (state.screen === 'compare') {
    items.push([sw('stroke="var(--ink-tertiary)" stroke-width="3" stroke-dasharray="6 4"'), 'ほかの候補（破線）']);
    items.push([sw('stroke="var(--danger)" stroke-width="2" stroke-dasharray="2 3"'), '条件で除外（点線）']);
  }
  if (state.showNarrow) {
    items.push([sw('stroke="var(--warning-ink)" stroke-width="4"'), 'やや狭い（L2）']);
    items.push([sw('stroke="var(--danger)" stroke-width="4"'), 'すれ違い困難（L3）']);
    items.push([sw('stroke="var(--danger-ink)" stroke-width="4"'), '非常に狭い（L4）']);
    items.push([sw('stroke="var(--ink)" stroke-width="4"'), '通れない（L5）']);
  }
  if (graph.pois.length) {
    items.push(['<svg width="14" height="14" aria-hidden="true"><rect x="2" y="2" width="10" height="10" rx="2" class="signal-mark"/></svg>', '信号']);
    items.push(['<svg width="14" height="14" aria-hidden="true"><rect x="2" y="2" width="10" height="10" rx="2" class="signal-mark signal-mark--est"/></svg>', '信号（推定）']);
    items.push(['<svg width="28" height="10" aria-hidden="true"><path class="oneway-arrow" d="M8 1L20 5L8 9Z"/></svg>', '一方通行']);
    items.push([sw('stroke="var(--danger)" stroke-width="3" stroke-dasharray="3 3"'), '通行止め']);
    items.push([sw('stroke="var(--warning-ink)" stroke-width="3" stroke-dasharray="6 4"'), '時間帯の規制']);
  }
  items.push([sw('stroke="var(--ink-tertiary)" stroke-width="1.5" stroke-dasharray="1 3"'), '幅員データなし']);
  // 狭い画面では折りたたむ（地図が隠れないように）。開閉の状態は覚えておく
  const open = state.legendOpen ?? (typeof window !== 'undefined' && window.innerWidth >= 700);
  return `<details class="legend" ${open ? 'open' : ''} data-legend><summary>凡例</summary><div class="legend__items">${items.map(([sv, t]) => `<span>${sv}${t}</span>`).join('')}</div></details>`;
}

// ------------------------------------------------------------------ 画面
function narrowSwitch() {
  return `<label class="f2-switch" for="o-showNarrow">
      <input id="o-showNarrow" type="checkbox" role="switch" class="f2-switch__track" data-input="showNarrow" ${state.showNarrow ? 'checked' : ''}>
      <span>道の狭さを色で表示（いまの車両で判定）</span><span class="f2-switch__state" aria-hidden="true">${state.showNarrow ? 'オン' : 'オフ'}</span>
    </label>`;
}

function areaSection() {
  return `
      <section class="section" aria-labelledby="h-area">
        <h3 id="h-area">エリア</h3>
        <div class="f2-field">
          <label class="f2-label" for="area">道路データ</label>
          <select id="area" class="f2-select" data-input="area">
            ${Object.entries(AREAS).map(([id, a]) => `<option value="${id}" ${state.area === id ? 'selected' : ''}>${esc(a.label)}</option>`).join('')}
          </select>
        </div>
        ${narrowSwitch()}
      </section>`;
}

function pickSection() {
  const place = (id, kind) => `<div class="place">${icon('location')}<div><div class="place__kind">${kind}</div><div class="place__name">${id ? esc(nodeName(id)) : '<span class="muted">まだ選んでいません</span>'}</div></div></div>`;
  return `
      <section class="section" aria-labelledby="h-pick">
        <h3 id="h-pick">出発地と目的地</h3>
        <p class="small muted">このエリアには施設名のデータがないので、地図を押して選びます（押した場所にいちばん近い交差点になります）。</p>
        <fieldset class="f2-radiogroup">
          <legend class="f2-radiogroup__legend">地図を押したときに設定するもの</legend>
          <label class="f2-radio"><input class="f2-radio__dot" type="radio" name="pick" value="origin" data-input="pick" ${state.pick === 'origin' ? 'checked' : ''}>出発地</label>
          <label class="f2-radio"><input class="f2-radio__dot" type="radio" name="pick" value="dest" data-input="pick" ${state.pick === 'dest' ? 'checked' : ''}>目的地</label>
        </fieldset>
        ${place(state.origin, '出発地')}
        ${place(state.dest, '目的地')}
      </section>`;
}

function screenSearch() {
  const q = state.query.trim();
  const list = pois.filter((n) => n.id !== state.origin && (!q || n.name.includes(q) || (n.kind && n.kind.includes(q))));
  const canGo = !!state.dest && !!state.origin;
  if (AREAS[state.area].pickOnMap) {
    return {
      body: `
      <div>
        <h2 class="screen-title" tabindex="-1">出発地と目的地を選ぶ</h2>
        <p class="lead">目的地を決めると、案内を始める前にルートの条件と候補を確認する画面に進みます。</p>
      </div>
      ${areaSection()}
      ${pickSection()}
      <section class="section" aria-labelledby="h-to">
        <h3 id="h-to">施設名で目的地を探す</h3>
        <div class="f2-field">
          <label class="f2-label" for="q">施設名</label>
          <span class="f2-hint" id="q-hint">コンビニ・駅・役所・スーパーなど（OpenStreetMap の登録分）。いちばん近い交差点を目的地にします。</span>
          <input id="q" class="f2-input" type="search" value="${esc(state.query)}" placeholder="例: ローソン、駅、総合庁舎" aria-describedby="q-hint" autocomplete="off" data-input="query">
        </div>
        ${q ? (list.length ? `<ul class="results" aria-label="検索結果">${list.slice(0, 8).map((n) => `
          <li><button type="button" data-action="pick" data-id="${n.id}" aria-pressed="${state.dest === n.id}">
            ${icon(state.dest === n.id ? 'check' : 'location')}
            <span><span>${esc(n.name)}</span><span class="sub">${esc(n.city)}</span></span>
          </button></li>`).join('')}</ul>` : '<p class="muted">該当する施設がありません。別の言葉で探すか、地図で選んでください。</p>') : ''}
      </section>`,
      foot: `
      <span class="grow"></span>
      <button type="button" class="f2-btn f2-btn--primary" data-action="decide" ${canGo ? '' : 'aria-disabled="true" aria-describedby="decide-why"'}>${icon('flag')}目的地に決定</button>
      ${canGo ? '' : '<span class="f2-hint" id="decide-why">地図で出発地と目的地を選ぶと決定できます。</span>'}`,
    };
  }
  return {
    body: `
      <div>
        <h2 class="screen-title" tabindex="-1">目的地を探す</h2>
        <p class="lead">目的地を決めると、案内を始める前にルートの条件と候補を確認する画面に進みます。</p>
      </div>
      ${areaSection()}
      <section class="section" aria-labelledby="h-from">
        <h3 id="h-from">出発地</h3>
        <div class="place">${icon('location')}<div><div class="place__kind">現在地</div><div class="place__name">${esc(nodeName(state.origin))}</div></div></div>
      </section>
      <section class="section" aria-labelledby="h-to">
        <h3 id="h-to">目的地</h3>
        <div class="f2-field">
          <label class="f2-label" for="q">施設名で探す</label>
          <span class="f2-hint" id="q-hint">サンプル市の施設だけを検索できます。</span>
          <input id="q" class="f2-input" type="search" value="${esc(state.query)}" placeholder="例: モール" aria-describedby="q-hint" autocomplete="off" data-input="query">
        </div>
        ${list.length ? `<ul class="results" aria-label="検索結果">${list.map((n) => `
          <li><button type="button" data-action="pick" data-id="${n.id}" aria-pressed="${state.dest === n.id}">
            ${icon(state.dest === n.id ? 'check' : 'location')}
            <span><span>${esc(n.name)}</span><span class="sub">${esc(n.city)}</span></span>
          </button></li>`).join('')}</ul>`
          : '<p class="muted">該当する施設がありません。別の言葉で探してください。</p>'}
      </section>
      <section class="section" aria-labelledby="h-via">
        <h3 id="h-via">経由地（任意、${MAX_VIAS} か所まで）</h3>
        ${state.vias.map((v, i) => {
          const opts = pois.filter((n) => n.id !== state.origin && n.id !== state.dest && (n.id === v || !state.vias.includes(n.id)));
          return `<div class="f2-field">
            <label class="f2-label" for="via-${i}">経由地 ${i + 1}</label>
            <div class="row">
              <select id="via-${i}" class="f2-select grow" data-input="via" data-index="${i}">
                <option value="">選んでください</option>
                ${opts.map((n) => `<option value="${n.id}" ${v === n.id ? 'selected' : ''}>${esc(n.name)}</option>`).join('')}
              </select>
              ${i > 0 ? `<button type="button" class="f2-btn f2-btn--subtle" data-action="via-up" data-index="${i}" aria-label="経由地 ${i + 1} を前へ">${icon('arrow-up')}</button>` : ''}
              <button type="button" class="f2-btn f2-btn--subtle" data-action="via-remove" data-index="${i}" aria-label="経由地 ${i + 1} を外す">${icon('dismiss')}</button>
            </div>
          </div>`;
        }).join('')}
        ${state.vias.length < MAX_VIAS
          ? `<div class="row"><button type="button" class="f2-btn f2-btn--outline" data-action="via-add">${icon('add')}経由地を追加</button></div>`
          : `<p class="small muted">経由地は ${MAX_VIAS} か所までです。</p>`}
      </section>`,
    foot: `
      <span class="grow"></span>
      <button type="button" class="f2-btn f2-btn--primary" data-action="decide" ${canGo ? '' : 'aria-disabled="true" aria-describedby="decide-why"'}>${icon('flag')}目的地に決定</button>
      ${canGo ? '' : '<span class="f2-hint" id="decide-why">目的地を選ぶと決定できます。</span>'}`,
  };
}

function vehicleSection() {
  if (!state.editing) {
    return `
      <section class="section" aria-labelledby="h-veh">
        <div class="row"><h3 id="h-veh" style="margin:0;font:600 16px/22px var(--font-sans)">車両</h3><span class="f2-badge f2-badge--subtle">${esc(state.vehicle.name)}</span></div>
        <dl class="dims">
          <dt>全長</dt><dd>${state.vehicle.lengthM} m</dd>
          <dt>全幅</dt><dd>${state.vehicle.widthM} m</dd>
          <dt>全高</dt><dd>${state.vehicle.heightM} m</dd>
          <dt>最小回転半径</dt><dd>${state.vehicle.minTurnRadiusM} m</dd>
        </dl>
        <p class="small" style="margin:0">判定区分: <strong>${esc(classOfWidth(state.vehicle.widthM).label)}</strong>・<strong>${esc(lengthClassOf(state.vehicle.lengthM).label)}</strong>（狭い道は全幅 ${classOfWidth(state.vehicle.widthM).judgeWidthM.toFixed(2)} m の車として判定${lengthClassOf(state.vehicle.lengthM).id === 'long' ? '。長尺のため狭い交差点の曲がりを重く見ます' : ''}）</p>
        ${state.vehicle.id === DEFAULT_VEHICLE.id ? '<p class="small muted" style="margin:0">標準の寸法で判定しています。車種を選ぶと、狭い道の判定がお使いの車に合います。</p>' : ''}
        <div class="row"><button type="button" class="f2-btn f2-btn--outline" data-action="edit-vehicle">${icon('edit')}車両を編集</button></div>
      </section>`;
  }
  const d = state.draft;
  const field = (key) => {
    const lim = VEHICLE_LIMITS[key], err = state.errors[key];
    return `<div class="f2-field">
      <label class="f2-label" for="v-${key}">${lim.label}（m）</label>
      <span class="f2-hint" id="v-${key}-hint">${lim.min}〜${lim.max} m</span>
      <input id="v-${key}" class="f2-input" inputmode="decimal" value="${esc(d[key])}" data-draft="${key}"
        aria-describedby="v-${key}-hint${err ? ` v-${key}-error` : ''}" ${err ? 'aria-invalid="true"' : ''}>
      ${err ? `<span class="f2-hint f2-hint--error" id="v-${key}-error">${esc(err)}</span>` : ''}
    </div>`;
  };
  const errs = Object.entries(state.errors);
  return `
    <section class="section" aria-labelledby="h-veh">
      <h3 id="h-veh">車両を編集</h3>
      ${errs.length ? `<div class="f2-errsum" role="alert" style="padding:var(--space-md);border:1px solid var(--danger);border-radius:var(--radius-lg);background:var(--danger-tint)">
        <p style="margin:0;font-weight:600;color:var(--danger-ink)">入力に ${errs.length} 件の問題があります</p>
        <ul style="margin:var(--space-xs) 0 0;padding-left:20px">${errs.map(([k, t]) => `<li><a class="f2-link" href="#v-${k}">${esc(t)}</a></li>`).join('')}</ul></div>` : ''}
      <div class="f2-field">
        <label class="f2-label" for="v-spec">車種から選ぶ</label>
        <span class="f2-hint" id="v-spec-hint">メーカー諸元の最大値（グレード違いで最も大きい値）を入れます。</span>
        <select id="v-spec" class="f2-select" data-input="spec" aria-describedby="v-spec-hint">
          <option value="">標準（フリード級）</option>
          ${Object.entries(VEHICLE_CLASSES).map(([cls, c]) => `<optgroup label="${esc(c.label)}">${VEHICLE_SPECS.filter((x) => x.cls === cls)
            .map((x) => `<option value="${x.id}" ${d.specId === x.id ? 'selected' : ''}>${esc(specName(x))}（幅 ${(x.widthMm / 1000).toFixed(3)} m）</option>`).join('')}</optgroup>`).join('')}
        </select>
      </div>
      <div class="vform">${['lengthM', 'widthM', 'heightM', 'minTurnRadiusM'].map(field).join('')}</div>
      <p class="small muted">車検証の寸法が分かる場合は、その値に直してください（車検証の値が最も確かです）。</p>
      <div class="row">
        <button type="button" class="f2-btn f2-btn--outline" data-action="save-vehicle">${icon('check')}保存</button>
        <button type="button" class="f2-btn f2-btn--subtle" data-action="reset-vehicle">標準に戻す</button>
        <button type="button" class="f2-btn f2-btn--transparent" data-action="cancel-vehicle">キャンセル</button>
      </div>
    </section>`;
}

function optionsSection() {
  const sw = (key, label) => `
    <label class="f2-switch" for="o-${key}">
      <input id="o-${key}" type="checkbox" role="switch" class="f2-switch__track" data-option="${key}" ${state.options[key] ? 'checked' : ''}>
      <span>${label}</span><span class="f2-switch__state" aria-hidden="true">${state.options[key] ? 'オン' : 'オフ'}</span>
    </label>`;
  const sel = (key, label, choices) => `
    <div class="f2-field">
      <label class="f2-label" for="o-${key}">${label}</label>
      <select id="o-${key}" class="f2-select" data-option="${key}">
        ${Object.entries(choices).map(([v, c]) => `<option value="${v}" ${state.options[key] === v ? 'selected' : ''}>${esc(c.label)}</option>`).join('')}
      </select>
    </div>`;
  return `
    <section class="section" aria-labelledby="h-opt">
      <h3 id="h-opt">道路の条件</h3>
      <div class="vform">
        ${sel('tollPolicy', '有料道路', PARAMS.toll)}
        ${sel('narrowPolicy', '狭い道路', PARAMS.narrow.policy)}
        <div class="f2-field">
          <label class="f2-label" for="o-departAt">出発時刻（時間帯の規制に使う）</label>
          <input id="o-departAt" class="f2-input" type="time" data-option="departAt" value="${esc(state.options.departAt ?? '')}" aria-describedby="o-departAt-hint">
          <span id="o-departAt-hint" class="f2-hint">空欄なら時間帯の規制は注意書きだけにします</span>
        </div>
      </div>
      <div class="switches">
        ${sw('useExpressway', '高速道路を使う')}
        ${sw('hasEtc', 'ETC 車載器あり')}
        ${narrowSwitch()}
      </div>
    </section>`;
}

function candCard(c, stale, maxLoad) {
  const arrive = new Date(Date.now() + c.timeS * 1000);
  const conf = { 高: 'success', 中: 'warning', 低: 'danger' }[c.confidence];
  const pct = Math.max(4, Math.round((c.load / Math.max(maxLoad, 1)) * 100));
  const same = c.sameAs ? uniqueCands().find((x) => x.id === c.sameAs) : null;
  return `
    <label class="cand" data-stale="${stale}">
      <input type="radio" name="cand" value="${c.id}" ${state.selected === c.id ? 'checked' : ''} data-action="select">
      <span class="cand__head">
        <span class="cand__name">${esc(c.label)}</span>
        ${c.usesExpressway ? '<span class="f2-badge f2-badge--outline">高速道路</span>' : ''}
        <span class="f2-badge f2-badge--${conf}" title="幅員などの実測データの割合">データの確度 ${c.confidence}</span>
        <span class="cand__sel">${icon('check', 20)}選択中</span>
      </span>
      ${same ? `<span class="small muted" style="display:block;margin-top:var(--space-xs)">「${esc(same.label)}」と同じ経路です。</span>` : ''}
      <span class="cand__nums">
        <span><span class="num__label">所要時間</span><span class="num__value">${c.timeMin}</span><span class="num__unit">分</span><span class="num__label">${clock(arrive)} 着</span></span>
        <span><span class="num__label">距離</span><span class="num__value">${km(c.distanceM)}</span><span class="num__unit">km</span></span>
        <span><span class="num__label">料金${c.tollYen ? (state.calc.options.hasEtc ? '（ETC）' : '（現金）') : ''}</span><span class="num__value">${c.tollYen.toLocaleString('ja-JP')}</span><span class="num__unit">円</span></span>
        <span><span class="num__label">運転負荷</span><span class="num__value">${c.load.toFixed(1)}</span><span class="num__unit">点</span>
          <span class="meter" aria-hidden="true"><span class="meter__track"><span class="meter__bar" style="width:${pct}%;display:block"></span></span></span></span>
      </span>
      <span class="cand__sub">
        <span><span class="num__label">走りやすさ</span><span class="stars" aria-label="5 段階中 ${c.stars}">${'★'.repeat(c.stars)}<span class="stars__off">${'★'.repeat(5 - c.stars)}</span></span></span>
        <span><span class="num__label">狭路量（レベル 3 以上）</span><span class="cand__narrow">${km(c.narrowM)} km</span></span>
      </span>
      ${c.narrowSpots?.length ? `<details class="small" style="margin-top:var(--space-xs)"><summary>狭い区間 ${c.narrowSpots.length} か所（合計 ${fmtDist(c.narrowM)}）</summary>
        <ul style="margin:var(--space-xs) 0 0;padding-left:20px">${[...c.narrowSpots].sort((a, b) => b.maxLevel - a.maxLevel || b.lengthM - a.lengthM).slice(0, 6).map((sp) =>
          `<li>${esc(sp.names.join('・'))}　${fmtDist(sp.lengthM)}、${{ 3: 'すれ違い困難', 4: '非常に狭い', 5: '通れないおそれ' }[sp.maxLevel]}（L${sp.maxLevel}）${sp.minWidthM ? `、幅 ${sp.minWidthM.toFixed(1)} m${sp.unknownWidth ? ' 以上と推定' : ''}` : '、幅は不明'}</li>`).join('')}</ul></details>` : ''}
      ${c.reportedM ? `<span class="small" style="display:block;margin-top:var(--space-xs)"><span class="f2-badge f2-badge--warning">報告のある道 ${fmtDist(c.reportedM)}</span> ${c.reportNotes.map(esc).join('。')}</span>` : ''}
      <ul class="reasons" aria-label="推奨の根拠">${c.reasons.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>
      ${c.caveats.length ? `<ul class="caveats" aria-label="データについての注意">${c.caveats.map((t) => `<li>${icon('status-info')}<span>${esc(t)}</span></li>`).join('')}</ul>` : ''}
    </label>`;
}

function screenCompare() {
  const stale = isStale();
  const r = state.result;
  const route = stops().map(nodeName).join(' → ');
  let cands = '';
  if (r && !r.ok) {
    cands = `<div class="f2-alert f2-alert--danger" role="alert">${icon('status-error')}<div class="f2-alert__body">
      <p class="f2-alert__title"><span class="f2-alert__kind">エラー：</span>${esc(r.message)}</p></div></div>`;
  } else if (r) {
    const maxLoad = Math.max(...r.candidates.map((c) => c.load));
    cands = `<fieldset class="cands"><legend>候補の比較</legend>${r.candidates.map((c) => candCard(c, stale, maxLoad)).join('')}</fieldset>`;
  }
  const blocked = r?.blocked?.length ? `
    <details class="blocked-list"><summary>条件で除外した区間（${r.blocked.length}）</summary>
      <ul>${r.blocked.map((b) => `<li>${esc(b.text)} <span class="kind">${{ legal: '規制', physical: '物理的な制限・狭路', preference: '設定による回避', closure: '通行止め' }[b.kind]}</span></li>`).join('')}</ul>
    </details>` : '';
  const staleAlert = stale && state.result ? `
    <div class="f2-alert f2-alert--warning" role="alert">${icon('status-warning')}<div class="f2-alert__body">
      <p class="f2-alert__title"><span class="f2-alert__kind">注意：</span>条件が変わりました。</p>
      <div class="f2-alert__text">再計算すると、候補と所要時間に反映されます。案内は再計算のあとに始められます。</div></div></div>` : '';
  const canStart = !stale && r?.ok && !state.editing;
  const why = state.editing ? '車両の編集を保存するかキャンセルしてから案内を始められます。'
    : stale ? '条件を変えたため、再計算してから案内を始められます。'
      : !r?.ok ? '経路がないため、案内を始められません。' : '';
  return {
    body: `
      <div>
        <h2 class="screen-title" tabindex="-1">ルートの条件と候補</h2>
        <p class="lead">${esc(route)}</p>
      </div>
      ${vehicleSection()}
      ${optionsSection()}
      ${staleAlert}
      ${cands}
      ${blocked}
      <p class="small muted">判定に使った車両: ${esc(describeVehicle(state.calc?.vehicle || state.vehicle))}。運転負荷の係数は${PARAMS_STATUS}です。</p>`,
    foot: `
      <button type="button" class="f2-btn f2-btn--secondary" data-action="back">${icon('arrow-left')}戻る</button>
      <button type="button" class="f2-btn ${stale ? 'f2-btn--outline' : 'f2-btn--subtle'}" data-action="recalc" ${state.editing ? 'aria-disabled="true"' : ''}>${icon('refresh')}再計算</button>
      <span class="grow"></span>
      <button type="button" class="f2-btn f2-btn--primary" data-action="start" ${canStart ? '' : 'aria-disabled="true" aria-describedby="start-why"'}>${icon('play')}案内開始</button>
      ${canStart ? '' : `<span class="f2-hint" id="start-why">${esc(why)}</span>`}`,
  };
}

const ARROW = { straight: 'arrow-up', 'slight-left': 'arrow-left', left: 'arrow-left', 'sharp-left': 'arrow-left', 'slight-right': 'arrow-right', right: 'arrow-right', 'sharp-right': 'arrow-right' };

function screenGuide() {
  const g = state.guide, steps = g.steps, i = g.idx;
  const next = steps[Math.min(i + 1, steps.length - 1)];
  const cur = steps[i];
  const remainM = steps.slice(i + 1).reduce((s, x) => s + x.distanceM, 0);
  const ratio = 1 - remainM / g.route.distanceM;
  const remainS = g.route.timeS * (1 - ratio);
  const arrive = new Date(Date.now() + remainS * 1000);
  const nextIcon = next.kind === 'arrive' ? 'flag' : ARROW[next.maneuver] || 'arrow-up';
  return {
    body: `
      <h2 class="screen-title" tabindex="-1">案内中</h2>
      <div class="maneuver" aria-live="polite">
        ${icon(nextIcon, 24)}
        <div><div class="maneuver__dist">${fmtDist(next.distanceM)} 先</div><div class="maneuver__text">${esc(next.text)}</div></div>
      </div>
      <dl class="facts">
        <div><dt>現在の道路</dt><dd>${esc(cur.roadName)}</dd></div>
        ${cur.city ? `<div><dt>市区町村</dt><dd>${esc(cur.city)}</dd></div>` : ''}
        <div><dt>残りの距離</dt><dd>${km(remainM)} km</dd></div>
        <div><dt>到着予定</dt><dd>${clock(arrive)}</dd></div>
      </dl>
      <div class="f2-progress">
        <div class="f2-progress__head"><span class="f2-progress__label" id="pg">目的地までの進み具合</span><span class="f2-progress__value">${Math.round(ratio * 100)}%</span></div>
        <div class="f2-progress__track" role="progressbar" aria-labelledby="pg" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(ratio * 100)}"><div class="f2-progress__bar" style="width:${ratio * 100}%"></div></div>
      </div>
      <section class="section" aria-labelledby="h-steps">
        <h3 id="h-steps">案内の一覧（${esc(g.route.label)}）</h3>
        <ol class="steps">${steps.map((s, k) => `<li ${k === i + 1 ? 'aria-current="step"' : ''} data-done="${k <= i}"><span>${esc(s.text)}</span><span class="d">${k ? fmtDist(s.distanceM) : ''}</span></li>`).join('')}</ol>
      </section>
      <p class="small muted">試作のため、案内地点ごとに位置を進めて再現しています。交差点拡大図・車線案内・音声案内・トンネル内の推測は仕様が決まっていないため未実装です。</p>`,
    foot: `
      <button type="button" class="f2-btn f2-btn--subtle" data-action="end">案内を終了</button>
      <span class="grow"></span>
      <button type="button" class="f2-btn f2-btn--secondary" data-action="auto" aria-pressed="${!!state.timer}">${icon(state.timer ? 'pause' : 'play')}${state.timer ? '試走を一時停止' : '自動で試走'}</button>
      <button type="button" class="f2-btn f2-btn--primary" data-action="next">${icon('arrow-right')}次の案内地点へ</button>`,
  };
}

function reportSection(r) {
  const d = state.reportDraft;
  const kind = REPORT_KINDS[d.kind];
  const roads = [];
  for (const a of r.arcs) if (!roads.some((x) => x.id === a.link.id)) roads.push(a.link);
  const errs = state.reportErrors;
  const mine = state.reports.length;
  return `
    <section class="section" aria-labelledby="h-rep">
      <h3 id="h-rep">道路を報告する</h3>
      <p class="small muted">報告は道路の情報の改善に使います。走ったルートや時刻は送りません。試作では送信せず、この端末に保存して、あなたの経路にだけ反映します（「通行できない」「工事中」はその道を ${REPORT_RULES.ownAvoidDays} 日間避けます）。</p>
      ${errs.length ? `<div class="f2-errsum" role="alert" style="padding:var(--space-md);border:1px solid var(--danger);border-radius:var(--radius-lg);background:var(--danger-tint)">
        <p style="margin:0;font-weight:600;color:var(--danger-ink)">報告に ${errs.length} 件の問題があります</p>
        <ul style="margin:var(--space-xs) 0 0;padding-left:20px">${errs.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></div>` : ''}
      <fieldset class="f2-radiogroup">
        <legend class="f2-radiogroup__legend">報告の種類</legend>
        ${Object.entries(REPORT_KINDS).map(([k, v]) => `<label class="f2-radio"><input class="f2-radio__dot" type="radio" name="rkind" value="${k}" data-input="rkind" ${d.kind === k ? 'checked' : ''}>${esc(v.label)}</label>`).join('')}
      </fieldset>
      ${kind?.perLink ? `<div class="f2-field">
        <label class="f2-label" for="r-link">どの道ですか</label>
        <select id="r-link" class="f2-select" data-input="rlink">
          <option value="">選んでください</option>
          ${roads.map((l) => `<option value="${esc(l.id)}" ${d.linkId === l.id ? 'selected' : ''}>${esc(l.name)}（${fmtDist(l.lengthM)}）</option>`).join('')}
        </select>
      </div>` : kind ? '<p class="small muted">この報告は、今回のルート全体についてのものとして保存します。</p>' : ''}
      <div class="f2-field">
        <label class="f2-label" for="r-comment">コメント（任意）</label>
        <span class="f2-hint" id="r-comment-hint">${REPORT_RULES.commentMaxChars} 文字まで。名前や連絡先は書かないでください。</span>
        <textarea id="r-comment" class="f2-input f2-textarea" data-input="rcomment" aria-describedby="r-comment-hint r-count" maxlength="${REPORT_RULES.commentMaxChars + 50}">${esc(d.comment)}</textarea>
        <span class="f2-hint f2-count" id="r-count">${d.comment.trim().length} / ${REPORT_RULES.commentMaxChars}</span>
      </div>
      <div class="row">
        <button type="button" class="f2-btn f2-btn--outline" data-action="send-report">${icon('send')}報告を保存</button>
        ${mine ? `<span class="small muted">この端末に保存した報告 ${mine} 件</span>
        <button type="button" class="f2-btn f2-btn--transparent" data-action="clear-reports">報告をすべて消す</button>` : ''}
      </div>
    </section>`;
}

function screenArrive() {
  const r = state.guide.route;
  return {
    body: `
      <div class="empty">
        ${icon('flag', 24)}
        <h2 class="screen-title" tabindex="-1">${esc(nodeName(state.dest))}に到着しました</h2>
        <p class="lead">${esc(r.label)}の経路で ${km(r.distanceM)} km、約 ${r.timeMin} 分、料金 ${r.tollYen.toLocaleString('ja-JP')} 円、運転負荷 ${r.load.toFixed(1)} 点でした。</p>
      </div>
      ${reportSection(r)}`,
    foot: `<span class="grow"></span><button type="button" class="f2-btn f2-btn--primary" data-action="new">${icon('search')}新しい目的地を探す</button>`,
  };
}

// ------------------------------------------------------------------ 描画
let lastScreen = null;
function render() {
  const view = { search: screenSearch, compare: screenCompare, guide: screenGuide, arrive: screenArrive }[state.screen]();
  const focusId = document.activeElement?.id;
  const sel = document.activeElement && 'selectionStart' in document.activeElement ? document.activeElement.selectionStart : null;
  const badge = document.getElementById('data-badge');
  if (badge) badge.textContent = state.area === 'sample' ? '架空データ' : '実データ（試験）';
  document.getElementById('map').innerHTML = mapSvg() + legend() + `<span class="attribution">${esc(AREAS[state.area].attribution)}</span>`;
  document.getElementById('panel').innerHTML = `<div class="panel__scroll" id="scroll">${view.body}</div><div class="panel__foot">${view.foot}</div>`;
  document.getElementById('live').textContent = state.announce;
  state.announce = '';
  if (lastScreen !== state.screen) {
    lastScreen = state.screen;
    document.getElementById('scroll').scrollTop = 0;
    document.querySelector('.screen-title')?.focus();
  } else if (focusId) {
    const el = document.getElementById(focusId);
    if (el) { el.focus(); if (sel !== null && el.setSelectionRange) try { el.setSelectionRange(sel, sel); } catch { /* 種類によっては不可 */ } }
  }
}

function go(screen) { stopAuto(); state.screen = screen; render(); }
function stopAuto() { if (state.timer) { clearInterval(state.timer); state.timer = null; } }
function advance() {
  const g = state.guide;
  if (g.idx < g.steps.length - 2) { g.idx++; render(); } else { stopAuto(); g.idx = g.steps.length - 1; go('arrive'); }
}

// 地図を押して地点を選ぶ（施設名のないエリア）
document.getElementById('map').addEventListener('click', (e) => {
  const svg = e.target.closest('svg.mapsvg--pick');
  if (!svg) return;
  const pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY;
  const p = pt.matrixTransform(svg.getScreenCTM().inverse());
  let best = null, bd = Infinity;
  for (const n of graph.nodes.values()) { const dd = Math.hypot(n.x - p.x, -n.y - p.y); if (dd < bd) { bd = dd; best = n; } }
  if (!best) return;
  if (state.pick === 'origin') { state.origin = best.id; if (state.dest === best.id) state.dest = null; state.pick = 'dest'; state.announce = '出発地を選びました。次に目的地を選んでください。'; }
  else { if (best.id === state.origin) { state.announce = '出発地と同じ地点です。別の場所を選んでください。'; render(); return; } state.dest = best.id; state.announce = '目的地を選びました。'; }
  render();
});

document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-action]');
  if (!t || t.dataset.action === 'select') return;
  if (t.getAttribute('aria-disabled') === 'true') { e.preventDefault(); return; }
  const a = t.dataset.action;
  if (a === 'pick') { state.dest = t.dataset.id; state.vias = state.vias.map((v) => (v === state.dest ? '' : v)); render(); }
  else if (a === 'via-add') { if (state.vias.length < MAX_VIAS) state.vias = [...state.vias, '']; render(); document.getElementById(`via-${state.vias.length - 1}`)?.focus(); }
  else if (a === 'via-remove') { const i = +t.dataset.index; state.vias = state.vias.filter((_, j) => j !== i); state.announce = `経由地 ${i + 1} を外しました。`; render(); }
  else if (a === 'via-up') { const i = +t.dataset.index, v = [...state.vias]; [v[i - 1], v[i]] = [v[i], v[i - 1]]; state.vias = v; state.announce = `経由地を ${i} 番目にしました。`; render(); document.querySelector(`[data-action=via-up][data-index="${i - 1}"]`)?.focus(); }
  else if (a === 'decide') { state.calc = null; state.result = null; state.selected = 'recommended'; recalc(); state.announce = ''; go('compare'); }
  else if (a === 'back') { state.editing = false; go('search'); }
  else if (a === 'recalc') { recalc(); render(); }
  else if (a === 'edit-vehicle') { state.editing = true; state.draft = { ...state.vehicle, specId: vehicleFromSpec(state.vehicle.id) ? state.vehicle.id : '' }; state.errors = {}; render(); document.getElementById('v-lengthM')?.focus(); }
  else if (a === 'cancel-vehicle') { state.editing = false; state.errors = {}; render(); }
  else if (a === 'reset-vehicle') { state.draft = { ...DEFAULT_VEHICLE, specId: '' }; state.errors = {}; render(); }
  else if (a === 'save-vehicle') {
    const v = validateVehicle(state.draft);
    if (!v.ok) { state.errors = v.errors; render(); document.querySelector('.f2-errsum a')?.focus(); return; }
    const base = (state.draft.specId && vehicleFromSpec(state.draft.specId)) || DEFAULT_VEHICLE;
    const changed = ['lengthM', 'widthM', 'heightM', 'minTurnRadiusM'].some((k) => v.value[k] !== base[k]);
    const { specId, ...rest } = v.value;
    state.vehicle = changed
      ? { ...rest, id: 'custom', name: '編集した寸法', note: `${base.name} をもとに編集` }
      : { ...rest, id: base.id, name: base.name, note: base.note };
    saveVehicle(state.vehicle);
    state.editing = false; state.errors = {};
    state.announce = isStale() ? '車両を保存しました。再計算してください。' : '車両を保存しました。';
    render();
  }
  else if (a === 'start') {
    const route = selectedRoute();
    state.guide = { route, steps: buildGuidance(graph, route), idx: 0 };
    go('guide');
  }
  else if (a === 'next') advance();
  else if (a === 'auto') {
    if (state.timer) stopAuto(); else state.timer = setInterval(advance, 1800);
    render();
  }
  else if (a === 'end') { state.guide = null; go('compare'); }
  else if (a === 'send-report') {
    const d = state.reportDraft, r = state.guide.route, v = state.vehicle;
    const draft = { kind: d.kind, reportedOn: today(), comment: d.comment,
      widthClass: classOfWidth(v.widthM).id, lengthClass: lengthClassOf(v.lengthM).id,
      ...(REPORT_KINDS[d.kind]?.perLink ? { linkId: d.linkId || null } : { routeSignature: r.signature }) };
    const res = validateReport(draft);
    if (!res.ok) { state.reportErrors = res.errors; render(); document.querySelector('.f2-errsum')?.focus(); return; }
    state.reports = [...state.reports, res.value]; saveReports(state.reports);
    state.reportDraft = { kind: '', linkId: '', comment: '' }; state.reportErrors = [];
    state.announce = `「${REPORT_KINDS[res.value.kind].label}」の報告を保存しました。次に経路を計算するときから反映します。`;
    render();
  }
  else if (a === 'clear-reports') { state.reports = []; saveReports([]); state.announce = 'この端末の報告をすべて消しました。'; render(); }
  else if (a === 'new') { state.dest = null; state.vias = []; state.query = ''; if (AREAS[state.area].pickOnMap) state.pick = 'dest'; state.result = null; state.calc = null; state.guide = null; go('search'); }
});

document.addEventListener('input', (e) => {
  const t = e.target;
  if (t.dataset.input === 'query') { state.query = t.value; render(); }
  else if (t.dataset.draft) { state.draft[t.dataset.draft] = t.value; }
  else if (t.dataset.input === 'rcomment') {
    state.reportDraft.comment = t.value;
    const n = t.value.trim().length, el = document.getElementById('r-count');
    if (el) { el.textContent = `${n} / ${REPORT_RULES.commentMaxChars}`; el.classList.toggle('f2-hint--error', n > REPORT_RULES.commentMaxChars); }
  }
});
document.addEventListener('toggle', (e) => { if (e.target.matches?.('[data-legend]')) state.legendOpen = e.target.open; }, true);

document.addEventListener('change', (e) => {
  const t = e.target;
  if (t.dataset.input === 'area') { setArea(t.value); state.announce = `${AREAS[t.value].label}に切り替えました。`; render(); return; }
  if (t.dataset.input === 'showNarrow') { state.showNarrow = t.checked; render(); return; }
  if (t.dataset.input === 'pick') { state.pick = t.value; render(); return; }
  if (t.dataset.input === 'via') { const v = [...state.vias]; v[+t.dataset.index] = t.value; state.vias = v; render(); }
  else if (t.dataset.input === 'rkind') { state.reportDraft.kind = t.value; state.reportErrors = []; render(); }
  else if (t.dataset.input === 'rlink') { state.reportDraft.linkId = t.value; }
  else if (t.dataset.input === 'spec') {
    const v = t.value ? vehicleFromSpec(t.value) : DEFAULT_VEHICLE;
    state.draft = { ...v, specId: t.value }; state.errors = {};
    state.announce = `${v.name} の寸法を入れました。保存すると判定に使います。`;
    render(); document.getElementById('v-spec')?.focus();
  }
  else if (t.dataset.option) { state.options[t.dataset.option] = t.type === 'checkbox' ? t.checked : t.value; render(); }
  else if (t.name === 'cand') { state.selected = t.value; render(); }
});

render();
