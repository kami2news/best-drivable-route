// 独自経路エンジン: 通行可否 → 候補生成 → コスト評価 → 比較（要件 5章）
// 交差点の曲がり方を評価するため、弧（有向リンク）を状態にしたダイクストラ法で探索する。
import { reportNote } from './reports.js';
import { PARAMS } from './params.js';
import { drivenTurn, hairpinCostS, MANEUVER_LABEL } from './graph.js';
import { checkPassable, timeRuleAhead, roadLoad, roadPoints, intersectionLoad, linkTimeS, turnDelayS, tollCostYen, tollEntryYen, routeTollYen, starsOf } from './scoring.js';

export const DEFAULT_OPTIONS = Object.freeze({ useExpressway: true, tollPolicy: 'standard', narrowPolicy: 'standard', hasEtc: true });

class MinHeap {
  constructor() { this.a = []; }
  get size() { return this.a.length; }
  push(k, v) {
    const a = this.a; a.push([k, v]);
    let i = a.length - 1;
    while (i > 0) { const p = (i - 1) >> 1; if (a[p][0] <= a[i][0]) break; [a[p], a[i]] = [a[i], a[p]]; i = p; }
  }
  pop() {
    const a = this.a, top = a[0], last = a.pop();
    if (a.length) {
      a[0] = last; let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1; let m = i;
        if (l < a.length && a[l][0] < a[m][0]) m = l;
        if (r < a.length && a[r][0] < a[m][0]) m = r;
        if (m === i) break; [a[m], a[i]] = [a[i], a[m]]; i = m;
      }
    }
    return top;
  }
}

function lambdas(profile, params, options) {
  const lambdaLoad = profile.lambdaLoad === 'fromTimeBenefit'
    ? 60 / params.timeBenefit.maxLoadPerMinuteSaved : profile.lambdaLoad;
  const perYen = params.toll[options.tollPolicy || 'standard'].secPerYen ?? 0;
  return { lambdaLoad, lambdaYen: perYen * profile.tollScale };
}

/** 探索の準備: 条件に応じた通行可否と、リンクごとの負荷をまとめて求める */
export function prepare(graph, vehicle, options = DEFAULT_OPTIONS, params = PARAMS, stops = []) {
  const opts = { ...DEFAULT_OPTIONS, ...options, stay: options.stay ? new Set(options.stay) : undefined, endpoints: new Set(stops.flat()) };
  const pass = new Map(), memo = new Map(), blocked = [], notes = [], reportNotes = new Map(), arcBlocked = new Set(), timed = new Map();
  for (const link of graph.links.values()) {
    const c = checkPassable(link, vehicle, opts, params);
    // 時間帯の規制は、出発の時刻ではなく、その道に着く見込みの時刻で見る（timed、DEC-079）
    pass.set(link.id, c.passable || c.reasons.every((r) => r.timed));
    const rn = reportNote(link, opts.ownReports?.get(link.id));
    if (rn) reportNotes.set(link.id, rn);
    if (!c.passable) blocked.push(...c.reasons.map((r) => ({ ...r, linkId: link.id })));
    notes.push(...c.notes);
    const rules = opts.departAt ? (link.timeRules || []).filter((r) => r.windows?.length) : [];
    if (rules.length) for (const [id, dir] of [[link.from, 'f'], [link.to, 'r']]) for (const a of graph.out.get(id) ?? []) {
      if (a.link !== link || a.dir !== dir) continue;
      const own = rules.filter((r) => r.kind === 'closed' || (r.kind === 'oneway' && r.allowed !== dir));
      if (own.length) timed.set(a.i, own);
    }
  }
  // 負荷の内訳は、経路に入った区間を見るときに求める（全部の区間ぶんを作ると、広い範囲で遅い。DEC-051）
  const load = { get: (id) => { let x = memo.get(id); if (!x) memo.set(id, x = roadLoad(graph.links.get(id), vehicle, opts, params)); return x; } };
  return { graph, vehicle, options: opts, params, pass, arcBlocked, timed, load, blocked, notes, reportNotes };
}

function arcCost(ctx, arc, lam) {
  const t = linkTimeS(arc.link);
  const l = ctx.load.get(arc.link.id).points;
  const y = lam.lambdaYen ? tollCostYen(arc.link, ctx.options, ctx.params) : 0;
  return t + lam.lambdaLoad * l + lam.lambdaYen * y;
}

/** 着く見込みの時刻（出発から s 秒後）に、弧 a の時間帯の規制に当たるか。当たった規制は、経路が出ないときの説明に使う */
function shutAt(ctx, a, s) {
  const r = ctx.timed.get(a.i)?.find((x) => timeRuleAhead(x, ctx.options.departAt, s, s + linkTimeS(a.link)));
  if (r) (ctx.timedHit ??= new Map()).set(a.link.id, `${a.link.name}: ${r.label}`);
  return !!r;
}

let turnS = 0; // 直前の turnCost で求めた、曲がる時間（着く見込みの時刻に足す）
function turnCost(ctx, a, b, lam) {
  const turn = drivenTurn(ctx.graph, a, b);
  const t = turnS = turnDelayS(ctx.graph, a, turn, ctx.params);
  const l = intersectionLoad(ctx.graph, a, b, turn, ctx.vehicle, ctx.params).points;
  const y = lam.lambdaYen ? tollEntryYen(a.link, b.link, ctx.options, ctx.params) : 0;
  // 走れない折り返しは重くして、ほかの道を選ばせる（DEC-049）
  return t + lam.lambdaLoad * l + lam.lambdaYen * y + hairpinCostS(ctx.graph, a, b);
}

/** 数だけの優先度つきの列（物を作らないので、広い道路網でも後片付けで止まらない） */
class NumHeap {
  constructor() { this.K = []; this.I = []; }
  get size() { return this.K.length; }
  clear() { this.K.length = 0; this.I.length = 0; }
  push(k, v) { const { K, I } = this; let i = K.length; K.push(k); I.push(v); while (i) { const p = (i - 1) >> 1; if (K[p] <= k) break; K[i] = K[p]; I[i] = I[p]; i = p; } K[i] = k; I[i] = v; }
  /** いちばん小さいものを取り出す。値は topKey、番号は戻り値 */
  pop() {
    const { K, I } = this, id = I[0];
    this.topKey = K[0];
    const k = K.pop(), v = I.pop(), n = K.length;
    if (n) {
      let i = 0;
      for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && K[c + 1] < K[c]) c++; if (K[c] >= k) break; K[i] = K[c]; I[i] = I[c]; i = c; }
      K[i] = k; I[i] = v;
    }
    return id;
  }
}

/**
 * ゴールからさかのぼって求めた「ここからゴールまで、少なくともこれだけかかる」の表（曲がる手間は 0 とみなすので、実際を超えない）。
 * A* の見積もりに使うと、余計な方向へ広がらない。答えは変わらない。必要な所まで少しずつ広げ、同じゴールの探索で使い回す（DEC-036）
 */
class GoalTable {
  constructor(ctx, toId, own) {
    const g = ctx.graph;
    if (!g._rev) { // 交差点の通し番号と、入ってくる弧の一覧
      const idx = new Map([...g.nodes.keys()].map((id, i) => [id, i])), N = idx.size, head = new Int32Array(N + 1), from = new Int32Array(g.arcCount), to = new Int32Array(g.arcCount);
      for (const as of g.out.values()) for (const a of as) { from[a.i] = idx.get(a.from); to[a.i] = idx.get(a.to); head[to[a.i] + 1]++; }
      for (let i = 0; i < N; i++) head[i + 1] += head[i];
      const at = head.slice(), list = new Int32Array(g.arcCount);
      for (let i = 0; i < g.arcCount; i++) list[at[to[i]]++] = i;
      const arcs = new Array(g.arcCount);
      for (const as of g.out.values()) for (const a of as) arcs[a.i] = a;
      // 探索の作業用。触った所だけ戻して使い回す
      g._rev = { idx, N, head, from, to, list, arcs, dist: new Float64Array(g.arcCount).fill(Infinity), prev: new Int32Array(g.arcCount), touched: [], heap: new NumHeap() };
    }
    this.rev = g._rev; this.own = own;
    this.d = new Float64Array(this.rev.N).fill(Infinity); this.done = new Uint8Array(this.rev.N);
    const goal = this.rev.idx.get(toId);
    this.heap = new NumHeap(); this.heap.push(0, goal); this.d[goal] = 0; this.radius = 0;
  }
  /** 出発地の値が決まるまで広げる */
  reach(nodeId) {
    const { rev: { idx, head, from, list }, d, done, own, heap } = this, goal = idx.get(nodeId);
    while (!done[goal] && heap.size) {
      const u = heap.pop();
      if (done[u]) continue;
      done[u] = 1; this.radius = d[u];
      for (let k = head[u]; k < head[u + 1]; k++) { const a = list[k], w = from[a], nd = d[u] + own[a]; if (nd < d[w]) { d[w] = nd; heap.push(nd, w); } }
    }
    if (!heap.size) this.radius = Infinity;
    return done[goal] === 1;
  }
  /** 弧 a の先からゴールまでの見積もり。まだ決めていない所は、決めた範囲の外なので半径を返す */
  from(a) { const n = this.rev.to[a.i]; return this.done[n] ? this.d[n] : this.radius; }
}
/** 弧ごとの時間・負荷・料金。候補（おすすめ・早い・楽・有料道路回避）ごとに重みだけ変えて使う */
function costParts(ctx) {
  if (ctx.parts) return ctx.parts;
  const n = ctx.graph.arcCount, opts = { ...ctx.options, params: ctx.params }, t = new Float64Array(n), l = new Float64Array(n), y = new Float64Array(n), ok = new Uint8Array(n), toll = new Uint8Array(n);
  for (const as of ctx.graph.out.values()) for (const a of as) {
    if (!ctx.pass.get(a.link.id) || (ctx.arcBlocked?.size && ctx.arcBlocked.has(a.id))) continue;
    ok[a.i] = 1; if (a.link.tollRoad) toll[a.i] = 1;
    t[a.i] = linkTimeS(a.link); l[a.i] = roadPoints(a.link, ctx.vehicle, opts, ctx.params); y[a.i] = tollCostYen(a.link, ctx.options, ctx.params);
  }
  return (ctx.parts = { t, l, y, ok, toll });
}
function goalTable(ctx, toId, lam, tag) {
  const t = (ctx.goals ??= new Map()), pk = `${lam.lambdaLoad}|${lam.lambdaYen}|${tag}`;
  let p = t.get(pk);
  if (!p) {
    const c = costParts(ctx), n = ctx.graph.arcCount, own = new Float64Array(n);
    for (let i = 0; i < n; i++) own[i] = c.ok[i] && !(ctx.avoidToll && c.toll[i]) ? c.t[i] + lam.lambdaLoad * c.l[i] + lam.lambdaYen * c.y[i] : Infinity;
    t.set(pk, p = { own, to: new Map() });
  }
  if (!p.to.has(toId)) p.to.set(toId, new GoalTable(ctx, toId, p.own));
  return p.to.get(toId);
}

/**
 * 1 区間の探索（A*、v0.9 §44）。startArc があれば、その弧で到着した状態から出発する（経由地の接続用）。
 * 見積もりは「直線距離を最高速度で走った時間」で、負荷や料金は 0 以上なので実際のコストを超えない。
 * useHeuristic: false でダイクストラ法（検証用）
 */
export function search(ctx, fromId, toId, lam, startArc = null, useHeuristic = true, startS = 0) {
  const { graph } = ctx, n = graph.arcCount, timed = ctx.timed?.size ? ctx.timed : null, at = timed ? new Float64Array(n) : null; // at: 弧の終わりに着く見込み（出発からの秒）
  // 弧の通し番号で引く配列にする（首都圏の道路網は弧が 40 万本を超えるので、文字列の表では遅い）
  const dist = new Float64Array(n).fill(Infinity), cost = new Float64Array(n).fill(NaN), hs = new Float64Array(n).fill(NaN);
  const prev = new Array(n), heap = new MinHeap();
  const h = (a) => { if (!useHeuristic) return 0; const v = hs[a.i]; return v === v ? v : (hs[a.i] = graph.lowerBoundS(a.to, toId)); };
  const own = (a) => { const v = cost[a.i]; return v === v ? v : (cost[a.i] = arcCost(ctx, a, lam)); };
  const usable = (a) => ctx.pass.get(a.link.id) && !ctx.arcBlocked?.has(a.id);
  ctx.expanded = 0;
  for (const arc of graph.out.get(fromId)) {
    if (!usable(arc)) continue;
    if (startArc && arc.link === startArc.link) continue; // 経由地で U ターンしない
    turnS = 0;
    const c = (startArc ? turnCost(ctx, startArc, arc, lam) : lam.lambdaYen * tollEntryYen(null, arc.link, ctx.options, ctx.params)) + own(arc);
    if (timed) { if (timed.has(arc.i) && shutAt(ctx, arc, startS + turnS)) continue; at[arc.i] = startS + turnS + linkTimeS(arc.link); }
    if (c < dist[arc.i]) { dist[arc.i] = c; prev[arc.i] = null; heap.push(c + h(arc), arc); }
  }
  while (heap.size) {
    const [f, a] = heap.pop();
    const c = dist[a.i];
    if (f > c + h(a) + 1e-9) continue;
    ctx.expanded++;
    if (a.to === toId) {
      const path = [];
      for (let x = a; x; x = prev[x.i]) path.push(x);
      return path.reverse();
    }
    for (const b of graph.out.get(a.to)) {
      if (b.link === a.link) continue; // その場での U ターンは候補にしない
      // 曲がる負荷は 0 以上なので、区間だけで今の値を超えるなら、曲がり方を調べるまでもない
      if (c + own(b) >= dist[b.i] || !usable(b)) continue;
      const nc = c + turnCost(ctx, a, b, lam) + own(b);
      if (nc < dist[b.i]) {
        if (timed) { const s = at[a.i] + turnS; if (timed.has(b.i) && shutAt(ctx, b, s)) continue; at[b.i] = s + linkTimeS(b.link); }
        dist[b.i] = nc; prev[b.i] = a; heap.push(nc + h(b), b);
      }
    }
  }
  return null;
}

/** search と同じ答えを、ゴールからの表（GoalTable）を見積もりに使って求める。広い範囲・多くの区間向け（DEC-036） */
function searchToGoal(ctx, fromId, toId, lam, startArc, goal, startS = 0) {
  if (!goal.reach(fromId)) return null;
  const { graph } = ctx, { arcs, dist, prev, touched, heap } = graph._rev, { own } = goal;
  const timed = ctx.timed?.size ? ctx.timed : null, at = timed ? (graph._rev.at ??= new Float64Array(graph.arcCount)) : null, T = timed ? costParts(ctx).t : null;
  for (const i of touched) dist[i] = Infinity;
  touched.length = 0; heap.clear();
  // s: 弧 b に入る見込み（出発からの秒）
  const relax = (b, c, from, s) => { if (c < dist[b.i]) { if (timed) { if (timed.has(b.i) && shutAt(ctx, b, s)) return; at[b.i] = s + T[b.i]; } if (dist[b.i] === Infinity) touched.push(b.i); dist[b.i] = c; prev[b.i] = from; heap.push(c + goal.from(b), b.i); } };
  for (const arc of graph.out.get(fromId)) {
    if (own[arc.i] === Infinity || (startArc && arc.link === startArc.link)) continue;
    turnS = 0;
    const c = (startArc ? turnCost(ctx, startArc, arc, lam) : lam.lambdaYen * tollEntryYen(null, arc.link, ctx.options, ctx.params)) + own[arc.i];
    relax(arc, c, -1, startS + turnS);
  }
  while (heap.size) {
    const i = heap.pop(), a = arcs[i], c = dist[i];
    if (heap.topKey > c + goal.from(a) + 1e-9) continue;
    if (a.to === toId) {
      const path = [];
      for (let x = i; x >= 0; x = prev[x]) path.push(arcs[x]);
      return path.reverse();
    }
    for (const b of graph.out.get(a.to)) {
      if (b.link === a.link || c + own[b.i] >= dist[b.i] || own[b.i] === Infinity) continue;
      const nc = c + turnCost(ctx, a, b, lam) + own[b.i];
      relax(b, nc, i, timed ? at[i] + turnS : 0);
    }
  }
  return null;
}

/** 地点は交差点 ID。高速道路の施設（SA・PA）のように入る所と出る所が違う地点は [入る所, 出る所]（DEC-036） */
export const stopIn = (s) => (Array.isArray(s) ? s[0] : s);
export const stopOut = (s) => (Array.isArray(s) ? s[1] : s);
const finish = (gen) => { let r; do r = gen.next(); while (!r.done); return r.value; };

/**
 * 経由地を含む経路を、区間ごとに求める。1 区間ごとに yield するので、画面は途中で進み具合を描ける（DEC-036）。
 *  - options.stay に入っている経由地は「止まって用事をする所」: 着いた向きに関係なく、どちらへも出られる
 *  - cache（Map）を渡すと、同じ条件で前に求めた区間を使い回す（順番の入れ替え・比べに使う）
 */
export function* pathSteps(ctx, stops, profile, { useHeuristic = true, cache = null, tag = '' } = {}) {
  const lam = lambdas(profile, ctx.params, ctx.options), stay = ctx.options.stay;
  const ends = ctx.options.endpoints ?? new Set();
  let arcs = [], startS = 0; // startS: 区間を出る見込み（出発からの秒。止まる時間 options.stayS を含む）
  const legStarts = [0];
  for (let i = 0; i < stops.length - 1; i++) {
    const from = stopOut(stops[i]), to = stopIn(stops[i + 1]);
    const free = !arcs.length || Array.isArray(stops[i]) || !!stay?.has(from);
    const startArc = free ? null : arcs[arcs.length - 1];
    const key = `${profile.label}|${tag}|${from}|${to}|${startArc?.id ?? ''}${ctx.timed?.size ? `|${Math.round(startS / 120)}` : ''}`;
    let hit = cache?.get(key);
    // 出発地・目的地の前だけ通してよい狭い道があるので、いまの地点に含まれる条件で求めたものだけを使う
    if (hit && !hit.ends.every((e) => ends.has(e))) hit = null;
    const seg = hit ? hit.seg : cache ? searchToGoal(ctx, from, to, lam, startArc, goalTable(ctx, to, lam, tag), startS) : search(ctx, from, to, lam, startArc, useHeuristic, startS);
    if (!hit) cache?.set(key, { seg, ends: [...ends] });
    yield !hit;
    if (!seg) return null;
    if (ctx.timed?.size) { seg.forEach((a, k) => { const b = k ? seg[k - 1] : startArc; startS += linkTimeS(a.link) + (b ? turnDelayS(ctx.graph, b, drivenTurn(ctx.graph, b, a), ctx.params) : 0); }); startS += ctx.options.stayS?.[String(stops[i + 1])] ?? 0; }
    arcs = arcs.concat(seg);
    if (i < stops.length - 2) legStarts.push(arcs.length);
  }
  arcs.legStarts = legStarts; // 区間の始まり（arcs の何番目か）
  arcs.freeAt = new Set(legStarts.slice(1).filter((_, k) => Array.isArray(stops[k + 1]) || stay?.has(stops[k + 1]))); // 止まってから出る所
  return arcs;
}

/** 経由地を含む経路を求める */
export function findPath(ctx, stops, profile, useHeuristic = true) {
  return finish(pathSteps(ctx, stops, profile, { useHeuristic }));
}

/** 経路を集計し、推奨理由と案内のもとになる情報を作る */
export function summarize(ctx, arcs, stops = []) {
  const { graph, vehicle, options, params } = ctx;
  let distanceM = 0, timeS = 0, roadPts = 0, interPts = 0;
  let narrowM = 0, unknownWidthM = 0, rangeWidthM = 0, conflictCount = 0, rightTurns = 0, unsignalRight = 0, visibilityUnknown = 0;
  const levelM = [0, 0, 0, 0, 0, 0];
  const confM = { high: 0, medium: 0, low: 0 };
  const unknownAttrs = new Set();
  const breakdown = { width: 0, residential: 0, curve: 0, grade: 0, visibility: 0, confidence: 0 };
  const maneuvers = [];
  const notes = [];
  const reportNotes = [];
  const regulationNotes = [], hotNotes = []; // hotNotes: 通る見込みの時刻に当たるもの。先に見せる
  const note = (t, rule, s, e) => { if (regulationNotes.includes(t)) return; regulationNotes.push(t); if (options.departAt && timeRuleAhead(rule, options.departAt, s, e)) hotNotes.push(t); };
  let goneS = 0; // 出発からここまでの見込み（寄る所で止まる時間を含む）
  let reportedM = 0;
  // ルート上の狭い区間（L3 以上が続くところを 1 つにまとめる）。比較画面で事前に見せる
  const narrowSpots = [];
  let spot = null;

  arcs.forEach((arc, i) => {
    const L = ctx.load.get(arc.link.id);
    const len = arc.link.lengthM;
    distanceM += len;
    timeS += linkTimeS(arc.link);
    if (arcs.freeAt?.has(i)) goneS += options.stayS?.[String(stops[(arcs.legStarts ?? []).indexOf(i)])] ?? 0;
    roadPts += L.points;
    for (const k of Object.keys(breakdown)) breakdown[k] += L.parts[k] || 0;
    levelM[L.level] += len;
    if (L.level >= 3) narrowM += len; // 狭路量（v0.9 §16）＝ L3 以上の長さ
    if (L.level >= 3) {
      if (!spot) { spot = { startIndex: i, names: [], lengthM: 0, maxLevel: 0, minWidthM: null, unknownWidth: false }; narrowSpots.push(spot); }
      spot.lengthM += len;
      spot.maxLevel = Math.max(spot.maxLevel, L.level);
      if (!spot.names.includes(arc.link.name)) spot.names.push(arc.link.name);
      if (Number.isFinite(L.width.widthM)) spot.minWidthM = spot.minWidthM === null ? L.width.widthM : Math.min(spot.minWidthM, L.width.widthM);
      if (L.width.status !== 'measured') spot.unknownWidth = true;
    } else spot = null;
    confM[L.confidence] += len;
    if (L.width.status === 'unknown') unknownWidthM += len;
    if (L.width.status === 'range') rangeWidthM += len;
    if (L.width.status === 'conflict') { conflictCount++; notes.push(`${arc.link.name}: ${L.width.note}`); }
    if (ctx.reportNotes?.has(arc.link.id)) { reportedM += len; if (!reportNotes.includes(ctx.reportNotes.get(arc.link.id))) reportNotes.push(ctx.reportNotes.get(arc.link.id)); }
    L.unknown.forEach((u) => unknownAttrs.add(u));
    // 時間帯の規制（出発時刻によっては通れない）と、特定の車種だけの規制は注意書きにする（DEC-015）
    for (const rule of arc.link.timeRules || []) {
      note(`${arc.link.name}: ${rule.label}`, rule, timeS - linkTimeS(arc.link) + goneS, timeS + goneS);
    }
    for (const r of arc.link.regulations || []) {
      if (!r.vehicleSpecific || (r.windows && arc.link.timeRules?.some((x) => x.vehicleUnknown && x.label.startsWith(r.windows)))) continue; // 上で同じ規制を書いた
      const windows = [...`${r.windows ?? ''}`.matchAll(/(\d\d):(\d\d)–(\d\d):(\d\d)/g)].map((m) => ({ from: m[1] + m[2], to: m[3] + m[4] }));
      note(`${arc.link.name}: ${r.kind}${r.windows ? `（${r.windows}）` : ''}の規制あり（対象の車種は未確認）`, { windows }, timeS - linkTimeS(arc.link) + goneS, timeS + goneS);
    }
    if (i > 0 && !arcs.freeAt?.has(i)) { // 止まって用事をした所の前後は、曲がる動作に数えない
      const a = arcs[i - 1];
      const turn = drivenTurn(graph, a, arc);
      const il = intersectionLoad(graph, a, arc, turn, vehicle, params);
      timeS += turnDelayS(graph, a, turn, params);
      interPts += il.points;
      if (il.visibilityUnknown && turn.maneuver !== 'straight') visibilityUnknown++;
      if (turn.maneuver === 'right' || turn.maneuver === 'sharp-right') {
        rightTurns++;
        if (!graph.node(a.to).signal) unsignalRight++;
      }
      maneuvers.push({ nodeId: a.to, turn, from: a, to: arc, load: il });
    }
  });

  // 経路の Confidence: High の区間が 8 割以上で高、High と Medium で 8 割以上なら中、それ以外は低
  const share = (m) => (distanceM ? m / distanceM : 0);
  const confidence = share(confM.high) >= 0.8 ? '高' : share(confM.high + confM.medium) >= 0.8 ? '中' : '低';
  const load = roadPts + interPts;
  return {
    arcs, stops, legStarts: arcs.legStarts ?? [0], freeAt: arcs.freeAt ?? new Set(),
    nodeIds: [arcs[0].from, ...arcs.map((a) => a.to)],
    distanceM, timeS, tollYen: routeTollYen(arcs.map((a) => a.link), options, params), tollEstimated: arcs.some((a) => a.link.tollSys && !a.link.toll),
    load, roadPts, interPts, breakdown,
    stars: starsOf(distanceM ? load / (distanceM / 1000) : 0, params),
    narrowM, levelM, unknownWidthM, rangeWidthM, conflictCount, rightTurns, unsignalRight,
    visibilityUnknown, unknownAttrs: [...unknownAttrs], reportedM, reportNotes, regulationNotes: [...hotNotes, ...regulationNotes.filter((t) => !hotNotes.includes(t))], narrowSpots,
    confidence, confidenceShare: { high: share(confM.high), medium: share(confM.medium), low: share(confM.low) }, notes,
    usesExpressway: arcs.some((a) => a.link.expressway),
    maneuvers,
  };
}

/**
 * 候補を作って比較する（v0.9 §15）。
 * @param {string[]} stops 出発地・経由地・目的地のノード ID
 */
export const MAX_VIAS = 5; // v0.9 §50

export function planRoutes(graph, stopsIn, vehicle, options = DEFAULT_OPTIONS, params = PARAMS) {
  return finish(planSteps(graph, stopsIn, vehicle, options, params));
}

/** planRoutes の中身。1 区間を求めるごとに {done, total} を返す。cache: {legs: Map, ctx}（DEC-036） */
export function* planSteps(graph, stopsIn, vehicle, options = DEFAULT_OPTIONS, params = PARAMS, cache = null) {
  // 続けて同じ地点が並んだら 1 つにまとめる
  const stops = stopsIn.filter((s, i) => i === 0 || s !== stopsIn[i - 1]);
  if (stops.length - 2 > MAX_VIAS) {
    return { ok: false, message: `経由地は ${MAX_VIAS} か所までです。経由地を減らしてください。`, blocked: [], notes: [], vehicle, options };
  }
  if (stops.length < 2) {
    return { ok: false, message: '出発地と目的地が同じです。別の目的地を選んでください。', blocked: [], notes: [], vehicle, options };
  }
  // 地点の顔ぶれが同じ（順番だけの入れ替え）なら、準備も使い回す
  const setKey = JSON.stringify([stops.flat().sort(), [...(options.stay ?? [])].sort(), options.stayS ?? 0]);
  const ctx = cache?.ctx && cache.setKey === setKey ? cache.ctx : prepare(graph, vehicle, options, params, stops);
  if (cache) { cache.ctx = ctx; cache.setKey = setKey; }
  let done = 0, total = 3 * (stops.length - 1);
  const run = function* (c, profile, tag = '') {
    const g = pathSteps(c, stops, profile, { cache: cache?.legs, tag });
    let r = g.next();
    while (!r.done) { yield { done: ++done, total, fresh: r.value }; r = g.next(); }
    return r.value;
  };
  yield { done, total, fresh: true };
  const order = ['recommended', 'fast', 'easy'];
  const found = [];
  for (const id of order) {
    const profile = params.profiles[id];
    const arcs = yield* run(ctx, profile);
    if (!arcs) continue;
    const s = summarize(ctx, arcs, stops);
    const sig = arcs.map((a) => a.id).join('>');
    const same = found.find((f) => f.signature === sig);
    found.push({ id, label: profile.label, signature: sig, sameAs: same ? same.id : null, ...s });
  }
  // 有料道路回避（v0.9 §15「必要に応じて」）: おすすめが有料区間を使うときだけ、有料区間を使わない候補を足す
  if (found.find((c) => c.id === 'recommended')?.tollYen > 0 && options.tollPolicy !== 'never') {
    const pass = { get: (id) => !graph.links.get(id).tollRoad && ctx.pass.get(id) };
    total += stops.length - 1;
    const arcs = yield* run({ ...ctx, pass, avoidToll: true }, params.profiles.recommended, 'noToll');
    if (arcs) {
      const s = summarize(ctx, arcs, stops);
      const sig = arcs.map((a) => a.id).join('>');
      const same = found.find((f) => f.signature === sig);
      found.push({ id: 'noToll', label: '有料道路回避', signature: sig, sameAs: same ? same.id : null, ...s });
    }
  }
  const opts = { ...ctx.options, endpoints: undefined };
  delete opts.stay; delete opts.stayS;
  if (found.length === 0) {
    const shut = [...(ctx.timedHit?.values() ?? [])];
    const legal = ctx.blocked.filter((b) => b.kind !== 'preference').length;
    return {
      ok: false, timeShut: shut.length > 0,
      message: shut.length
        ? `条件に合う経路が見つかりません。通る見込みの時刻に規制で通れない道があります（${[...new Set(shut)].slice(0, 2).join('、')}${new Set(shut).size > 2 ? ' ほか' : ''}）。出発の時刻を変えると通れることがあります。`
        : legal
        ? '条件に合う経路が見つかりません。車両の寸法・規制・狭い道路の設定で通れない区間があります。除外の理由を確認してください。'
        : '条件に合う経路が見つかりません。高速道路・有料道路の設定を変えて再計算してください。',
      blocked: ctx.blocked, notes: ctx.notes,
      vehicle, options: opts,
    };
  }
  addReasons(found, params);
  return { ok: true, candidates: found, blocked: ctx.blocked, notes: ctx.notes, vehicle, options: opts };
}

const fmtMin = (s) => Math.round(s / 60);
const km1 = (m) => (m / 1000).toFixed(1);

/** 推奨理由（v0.9 §64 の説明可能性）。データ不足は「不明」「安全側」と明示する */
function addReasons(cands, params) {
  const fast = cands.find((c) => c.id === 'fast');
  const minTime = Math.min(...cands.map((c) => c.timeS));
  const minLoad = Math.min(...cands.map((c) => c.load));
  const minToll = Math.min(...cands.map((c) => c.tollYen));
  for (const c of cands) {
    const r = [];
    if (fast && c !== fast && c.signature !== fast.signature) {
      const dt = (c.timeS - fast.timeS) / 60, dl = fast.load - c.load, dn = fast.narrowM - c.narrowM;
      const longer = Math.round(dt) >= 1 ? `${Math.round(dt)} 分` : '1 分足らず';
      if (dt > 0 && dn > 0) r.push(`${longer}長くなりますが、狭い道路を ${km1(dn)} km 回避します`);
      else if (dt > 0 && dl > 0) r.push(`${longer}長くなりますが、運転負荷が ${dl.toFixed(1)} 点小さくなります`);
      if (dt > 0 && dl > 0) {
        const ratio = dl / dt;
        c.timeBenefit = { minutesLonger: dt, loadSaved: dl, loadPerMinute: ratio, worth: ratio > params.timeBenefit.maxLoadPerMinuteSaved };
      }
    }
    if (c.timeS === minTime) r.push('候補の中で到着がもっとも早い');
    if (c.load === minLoad) r.push('候補の中で運転負荷がもっとも小さい');
    if (c.id === 'noToll') {
      const rec = cands.find((x) => x.id === 'recommended');
      if (rec && rec.tollYen > 0) {
        const dt = Math.round((c.timeS - rec.timeS) / 60);
        r.unshift(`おすすめより料金が ${rec.tollYen.toLocaleString('ja-JP')} 円安く、${dt > 0 ? `${dt} 分長くなります` : dt < 0 ? `${-dt} 分短くなります` : '時間はほぼ同じです'}`);
      }
    }
    if (c.tollYen > 0) r.push(`有料区間あり ${c.tollYen.toLocaleString('ja-JP')} 円`);
    else if (minToll === 0) r.push('料金なし');
    if (c.narrowM >= 50) r.push(`狭い道路（狭路レベル 3 以上）${km1(c.narrowM)} km`);
    if (c.rightTurns) r.push(`右折 ${c.rightTurns} 回（うち信号なし ${c.unsignalRight} 回）`);
    const caveats = [];
    if (c.unknownWidthM > 0) caveats.push(`幅員不明 ${km1(c.unknownWidthM)} km は安全側（狭いかもしれない前提）で評価`);
    if (c.rangeWidthM > 0) caveats.push(`幅員が区分でしか分からない区間 ${km1(c.rangeWidthM)} km は区分の下限（安全側）で評価`);
    if (c.conflictCount) caveats.push(`出典の食い違い ${c.conflictCount} か所（狭い方の値で評価）`);
    if (c.visibilityUnknown) caveats.push(`曲がる交差点の見通し ${c.visibilityUnknown} か所は不明`);
    if (c.tollEstimated) caveats.push('料金は普通車の目安（割引・時間帯で変わる）');
    const crossings = c.arcs.filter((a) => a.link.delayS > 0);
    if (crossings.length) caveats.push(`踏切 ${crossings.length} か所（待ち時間の見込み 計 ${Math.max(1, Math.round(crossings.reduce((s, a) => s + a.link.delayS, 0) / 60))} 分を含む）`);
    const jamMin = Math.round(c.arcs.reduce((s, a) => s + (a.link.trafficS ?? 0), 0) / 60);
    if (jamMin >= 1) caveats.push(`ふだんの混雑の見込み ${jamMin} 分を含む（平日の調査の平均。事故・行事・季節の混雑は含まない）`);
    if (c.regulationNotes?.length) caveats.push(`時間帯・車種による規制 ${c.regulationNotes.length} か所（${c.regulationNotes.slice(0, 2).join('、')}${c.regulationNotes.length > 2 ? ' ほか' : ''}）`);
    if (c.unknownAttrs.length) caveats.push(`${c.unknownAttrs.join('・')}のデータがない区間あり（負荷 0 として計算）`);
    c.reasons = r;
    c.caveats = caveats;
    c.timeMin = fmtMin(c.timeS);
  }
}

/** 走行中の案内の手順を作る（要件 4.3 の基本フロー） */
/** 目印の優先度（prep/poi.js と同じ。エンジンは地物の出典に依存しないよう、ここにも持つ） */
export const LANDMARK_PRIORITY = {
  駅: 1, 役所: 2, コンビニ: 3, ガソリンスタンド: 3, 警察: 4, 消防署: 4, 郵便局: 4, 銀行: 5, スーパー: 5, 商業施設: 5,
  ファストフード: 6, ホームセンター: 6, 病院: 6, ドラッグストア: 7, 車の販売店: 7, 薬局: 8, 飲食店: 9,
};

/**
 * 案内の手順。曲がる場所は「距離」だけでなく、分かりやすい目印で伝える（v0.9 §18、docs/competitor-review.md）:
 *   1. 交差点名があれば交差点名
 *   2. 信号のある交差点なら「◯つ目の信号」（前の案内から数える）
 *   3. 近く（40 m 以内）に地物があれば「◯◯のある交差点」
 */
export function buildGuidance(graph, route) {
  const steps = [];
  let sinceM = 0, signals = 0;
  const first = route.arcs[0];
  steps.push({ kind: 'start', text: `${first.link.name}を進みます`, roadName: first.link.name, nodeId: first.from, city: graph.node(first.from).city, distanceM: 0 });
  route.arcs.forEach((arc, i) => {
    if (i > 0) {
      const m = route.maneuvers[i - 1];
      const nameChanged = m.from.link.name !== arc.link.name;
      const isVia = route.stops.slice(1, -1).includes(m.nodeId);
      if (m.turn.maneuver !== 'straight' || nameChanged || isVia) {
        const node = graph.node(m.nodeId);
        const act = MANEUVER_LABEL[m.turn.maneuver];
        const landmark = graph.landmarkNear?.(m.nodeId, LANDMARK_PRIORITY) ?? null;
        const signalOrdinal = node.signal ? signals + 1 : null;
        let where = '';
        if (node.name) where = `${node.name}を`;
        else if (signalOrdinal && signalOrdinal <= 3) where = `${signalOrdinal === 1 ? '次の' : `${signalOrdinal} つ目の`}信号を`;
        else if (landmark) where = `${landmark.name}のある交差点を`;
        const hint = landmark && !where.startsWith(landmark.name) ? `（目印：${landmark.name}）` : '';
        steps.push({
          kind: isVia ? 'via' : 'turn', maneuver: m.turn.maneuver, nodeId: m.nodeId,
          text: `${where}${act}${hint}、${arc.link.name}へ${isVia ? '（経由地）' : ''}`,
          roadName: arc.link.name, city: node.city, distanceM: sinceM,
          signal: !!node.signal, signalOrdinal, landmark,
        });
        sinceM = 0; signals = 0;
      } else if (graph.node(m.nodeId).signal) signals++;
    }
    sinceM += arc.link.lengthM;
  });
  const last = route.arcs[route.arcs.length - 1];
  steps.push({ kind: 'arrive', text: `${graph.node(last.to).name || '目的地'}に到着`, nodeId: last.to, city: graph.node(last.to).city, roadName: last.link.name, distanceM: sinceM });
  return steps;
}
