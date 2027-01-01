// 動画なしで、国道・県道の「つながり」を全部判定する（DEC-066）。基準は data/eval/criteria.json の road、考え方は docs/verification.md
// 使い方: REGION=<id> node --max-old-space-size=8000 tools/road-judge.mjs --muni muni.json [--data <別の版のリポジトリ>] [--roads n171,…] [--out x.json]
//   1. 同じ番号の道を、向きを無視してたどり、1 km ごとに点を置く
//   2. 2 km はなれた 2 点を、両方の向きに、通れる道だけで結ぶ。道なりの 1.25 倍 ＋500 m を超えたら「つながりが疑わしい」
//   3. 同じ番号の道が 300 m 以内でとぎれ、回り道が要るところも「切れ目の疑い」
//   4. 市区町村 × 番号ごとに、データの欠け・狭さなどの特徴を出す（時間の判定に使う）
import fs from 'node:fs';
import zlib from 'node:zlib';
import { readChunk } from './chunk-io.mjs';
import { applyExpressway } from '../prep/expressway.js';
import { sanitizeNetwork } from '../prep/sanity.js';
import { largestComponent } from '../prep/gsi-rdcl.js';
import { applyTraffic } from '../prep/traffic.js';
import { RoadGraph, DEFAULT_VEHICLE, DEFAULT_OPTIONS, PARAMS } from '../engine/index.js';
import { prepare } from '../engine/router.js';
import { linkTimeS, resolveWidth } from '../engine/scoring.js';
import { featuresOf } from './road-features.mjs';
import { DIR, F, EVAL } from './region.mjs';

const arg = (k, d = null) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const C = JSON.parse(fs.readFileSync('data/eval/criteria.json')).road, base = arg('--data', '.'), only = arg('--roads')?.split(',');
const gz = (f) => JSON.parse(zlib.gunzipSync(fs.readFileSync(`${base}/${f}`)));
const index = JSON.parse(fs.readFileSync(`${base}/${DIR}/index.json`)), traffic = gz(F('traffic.json.gz'));
const nodes = new Map(), all = new Map();
for (const k of index.main) { const c = readChunk(`${base}/${DIR}/m/${k}.json.gz`); for (const n of c.nodes) if (!nodes.has(n.id) || n.signal) nodes.set(n.id, n); for (const l of c.links) all.set(l.id, l); }
applyExpressway(nodes, all, gz(F('expressway.json.gz')), index.bbox);
sanitizeNetwork(nodes, all);
// 基準の試験（--inject 件数）: 両方向の国道・県道を無作為に選び、片方向にする（半分は通れなくする）。見つけられるかを数える
const injected = [];
if (arg('--inject')) { let sd = 12345; const rnd = () => (sd = (sd * 1103515245 + 12345) % 2147483648) / 2147483648, two = [...all.values()].filter((l) => !l.oneway && !l.tollRoad && l.lengthM >= 5 && l.lengthM <= 400 && /(国道|[都道府県]道)\d+号/.test(l.ref ?? '') && l.roadClass !== 'motorway' && l.roadClass !== 'expressway'); for (let i = 0; i < +arg('--inject'); i++) { const l = two[Math.floor(rnd() * two.length)], cut = i % 2; if (injected.some((x) => x.l === l)) continue; if (cut) all.delete(l.id); else all.set(l.id, { ...l, oneway: true }); injected.push({ l, cut }); } }
const area = largestComponent({ meta: {}, nodes: [...nodes.values()], links: [...all.values()] });
// 有料の道は通らない。無料の自動車専用道（国道のバイパスなど）は通る
const g = new RoadGraph(area), ctx = prepare(g, DEFAULT_VEHICLE, { ...DEFAULT_OPTIONS, narrowPolicy: 'standard' }, PARAMS);
const usable = (a) => ctx.pass.get(a.link.id) && !ctx.arcBlocked?.has(a.id) && !a.link.tollRoad;
const isHw = (l) => l.roadClass === 'expressway' || l.roadClass === 'motorway' || l.tollRoad;
const keys = (l) => [...`${l.ref ?? ''}`.matchAll(/(国道|[都道府県]道)(\d+)号/g)].map((m) => (m[1] === '国道' ? 'n' : 'p') + m[2]);

/** 小さい順に取り出すヒープ */
class Heap { a = []; push(k, v) { const a = this.a; let i = a.push([k, v]) - 1; while (i) { const p = (i - 1) >> 1; if (a[p][0] <= a[i][0]) break; [a[p], a[i]] = [a[i], a[p]]; i = p; } } pop() { const a = this.a, r = a[0], x = a.pop(); if (a.length) { a[0] = x; let i = 0; for (;;) { let m = i; for (const c of [2 * i + 1, 2 * i + 2]) if (c < a.length && a[c][0] < a[m][0]) m = c; if (m === i) break; [a[m], a[i]] = [a[i], a[m]]; i = m; } } return r; } get size() { return this.a.length; } }
/** 出発の点の集まりから、通れる道だけで、着く点の集まりのどれかまでの最短の長さ。max を超えたら null */
function shortest(from, to, max) {
  const D = new Map(from.map((n) => [n, 0])), q = new Heap(), goal = new Set(to);
  for (const n of from) q.push(0, n);
  while (q.size) { const [d, n] = q.pop(); if (d > D.get(n)) continue; if (goal.has(n)) return d; if (d > max) return null; for (const a of g.out.get(n)) if (usable(a)) { const e = d + a.link.lengthM; if (e < (D.get(a.to) ?? Infinity)) { D.set(a.to, e); q.push(e, a.to); } } }
  return null;
}

// 市区町村（名前は video-points.mjs と同じ決め方）
const cells = new Map();
for (const f of JSON.parse(fs.readFileSync(arg('--muni'))).features) {
  if (!f.geometry || !EVAL.prefs.test(f.properties.N03_007 ?? '')) continue;
  const p = f.properties, name = p.N03_003 && /市$/.test(p.N03_003) ? p.N03_003 : p.N03_004;
  for (const poly of f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates) { const r = poly[0], xs = r.map((q) => q[0]), ys = r.map((q) => q[1]), b = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], e = { name, pref: p.N03_001, r, b }; for (let x = Math.floor(b[0] * 20); x <= b[2] * 20; x++) for (let y = Math.floor(b[1] * 20); y <= b[3] * 20; y++) (cells.get(`${x},${y}`) ?? cells.set(`${x},${y}`, []).get(`${x},${y}`)).push(e); }
}
const muniAt = (x, y) => { for (const { name, pref, r, b } of cells.get(`${Math.floor(x * 20)},${Math.floor(y * 20)}`) ?? []) { if (x < b[0] || x > b[2] || y < b[1] || y > b[3]) continue; let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if (r[i][1] > y !== r[j][1] > y && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) c = !c; if (c) return `${pref} ${name}`; } return null; };

const P = (id) => g.node(id);
// 走れる線の格子。点の近くの線を引くため
const SG = 100, segs = new Map();
for (const as of g.out.values()) for (const a of as) { if (!usable(a)) continue; const A = P(a.from), B = P(a.to), pts = [[A.x, A.y], ...(a.dir === 'f' ? a.link.shape ?? [] : [...(a.link.shape ?? [])].reverse()), [B.x, B.y]]; for (let i = 1; i < pts.length; i++) { const [x1, y1] = pts[i - 1], [x2, y2] = pts[i], L = Math.hypot(x2 - x1, y2 - y1), n = Math.max(1, Math.ceil(L / SG)); if (L < 0.5) continue; const e = [x1, y1, x2, y2, L, a], ks = new Set(); for (let k = 0; k <= n; k++) ks.add(`${Math.floor((x1 + ((x2 - x1) * k) / n) / SG)},${Math.floor((y1 + ((y2 - y1) * k) / n) / SG)}`); for (const k of ks) (segs.get(k) ?? segs.set(k, []).get(k)).push(e); } }
/** 点から C.nearM 以内を通る、走れる弧。上下の線が離れていて、点が片方の線にしかないときも、反対の線を使えるように */
const arcsNear = (id) => { const n = P(id), o = new Map(), cx = Math.floor(n.x / SG), cy = Math.floor(n.y / SG); for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const [p, q, p2, q2, L, arc] of segs.get(`${cx + a},${cy + b}`) ?? []) { const t = Math.max(0, Math.min(1, ((n.x - p) * (p2 - p) + (n.y - q) * (q2 - q)) / (L * L))); if (Math.hypot(p + (p2 - p) * t - n.x, q + (q2 - q) * t - n.y) <= C.nearM) o.set(arc, [(p2 - p) / L, (q2 - q) / L]); } return o; };
/** 近くに、反対どうしの向きの走れる線がそろっているか。上下の線が離れた所から測ると、反対の線へ移る U ターンの長さまで回り道に見えるので、点はそろっている所に置く */
const bothMemo = new Map(), both = (id) => { if (!bothMemo.has(id)) { const v = [...arcsNear(id).values()]; bothMemo.set(id, v.some((p, i) => v.some((q, j) => j > i && p[0] * q[0] + p[1] * q[1] < -0.82))); } return bothMemo.get(id); };
/** 点 a の近くから点 b の近くまで、走れる道だけでの長さ。lim を超えたら、どれだけかかるかを max まで調べる（なければ -1） */
function trip(a, b, lim) {
  const A = arcsNear(a), B = arcsNear(b), dx = P(b).x - P(a).x, dy = P(b).y - P(a).y;
  for (const [arc, [u, v]] of A) if (B.has(arc) && u * dx + v * dy > 0) return 0; // 同じ線の上を、その向きに走れる
  return shortest([a, ...[...A.keys()].map((x) => x.to)], [b, ...[...B.keys()].map((x) => x.from)], lim);
}
const byRoad = new Map();
for (const l of area.links) if (!isHw(l)) for (const k of keys(l)) if (!only || only.includes(k)) (byRoad.get(k) ?? byRoad.set(k, []).get(k)).push(l);
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y), out = [], pairs = [], gaps = [], ones = [];
// 番号の付いていない国道・県道の短い区間。番号の道の途中にあると、たどれなくなるので補う
const bare = new Map(); for (const l of area.links) if (!isHw(l) && /national|prefectural|major_local/.test(l.roadClass) && !keys(l).length) for (const n of [l.from, l.to]) (bare.get(n) ?? bare.set(n, []).get(n)).push(l);
const withBare = (links) => { const o = new Set(links); let f = new Set(links.flatMap((l) => [l.from, l.to])); for (let k = 0; k < 4; k++) { const nx = new Set(); for (const n of f) for (const l of bare.get(n) ?? []) if (!o.has(l)) { o.add(l); nx.add(l.from); nx.add(l.to); } f = nx; } return o; };
for (const [road, links] of byRoad) {
  // 向きを無視した、番号の道だけのつながり
  const adj = new Map(); for (const l of withBare(links)) { for (const [a, b] of [[l.from, l.to], [l.to, l.from]]) (adj.get(a) ?? adj.set(a, []).get(a)).push([b, l.lengthM]); }
  // 近くの点（上下の線が離れている所で、どちらの線の点も使うため）
  const S = 60, grid = new Map(); for (const id of adj.keys()) { const n = P(id), k = `${Math.floor(n.x / S)},${Math.floor(n.y / S)}`; (grid.get(k) ?? grid.set(k, []).get(k)).push(id); }
  const near = (id, r) => { const n = P(id), o = [], R = Math.ceil(r / S), x = Math.floor(n.x / S), y = Math.floor(n.y / S); for (let i = -R; i <= R; i++) for (let j = -R; j <= R; j++) for (const m of grid.get(`${x + i},${y + j}`) ?? []) if (dist(P(m), n) <= r) o.push(m); return o; };
  const tree = (root) => { const D = new Map([[root, [0, null]]]), q = new Heap(); q.push(0, root); let last = root; while (q.size) { const [d, n] = q.pop(); if (d > D.get(n)[0]) continue; last = n; for (const [b, m] of adj.get(n)) if (d + m < (D.get(b)?.[0] ?? Infinity)) { D.set(b, [d + m, n]); q.push(d + m, b); } } return { D, last }; };
  const comp = new Map(), roots = [], STEP = C.stepM;
  for (const id of adj.keys()) {
    if (comp.has(id)) continue;
    const t0 = tree(id), { D } = tree(t0.last), c = roots.length; for (const n of D.keys()) comp.set(n, c);
    roots.push({ nodes: D, len: Math.max(...[...D.values()].map((v) => v[0])) });
    if (roots[c].len < C.minLenM) continue;
    // 根から STEP ごとの点。枝ごとに、1 つ手前の点と組にする
    const kids = new Map(), marks = new Map([[t0.last, [t0.last, 0, null]]]); for (const [n, [, p]] of D) if (p) (kids.get(p) ?? kids.set(p, []).get(p)).push(n);
    const order = [...D].sort((a, b) => a[1][0] - b[1][0]), far = new Map(); for (const [n, [d]] of [...order].reverse()) { far.set(n, Math.max(far.get(n) ?? d, d)); const p = D.get(n)[1]; if (p) far.set(p, Math.max(far.get(p) ?? 0, far.get(n))); }
    const done = new Set();
    for (const [n, [d, p]] of order) {
      if (!p) continue;
      const mk = marks.get(p), end = !(kids.get(n) ?? []).length;
      // STEP の半分ごとに点を置き、2 つ手前の点と組にする（組の継ぎ目に当たった不具合を見落とさないよう、半分ずつ重ねる）。枝の終わりは 800 m より長いときだけ
      const add = (q) => { if (!q || !both(q[0]) || !both(n) || d - q[1] < C.minLenM) return; const key = [q[0], n].map((x) => `${Math.round(P(x).x / 150)},${Math.round(P(x).y / 150)}`).sort().join('|'); if (!done.has(key)) { done.add(key); pairs.push({ road, a: q[0], b: n, d: d - q[1] }); } };
      if (d - mk[1] >= STEP / 2 && (both(n) || d - mk[1] >= 3 * STEP)) { marks.set(n, [n, d, mk]); add(mk[2] ?? (end ? mk : null)); } else { marks.set(n, mk); if (end) add(mk[2] ?? mk); }
    }
  }
  // 一方通行の 1 本ごとに、その前後 C.windowM の点の間を逆向きに走れるか。輪になった所は上の組では見落とすため
  const walk = (s0, skip) => { let n = s0, d = 0, prev = skip; while (d < C.windowM || (!both(n) && d < C.windowMaxM)) { const nx = (adj.get(n) ?? []).filter(([x]) => x !== prev).sort((p, q) => turn(prev, n, p[0]) - turn(prev, n, q[0]))[0]; if (!nx) break; prev = n; d += nx[1]; n = nx[0]; } return [n, d]; };
  const turn = (a, b, c) => { const A = P(a), B = P(b), D = P(c), x = Math.atan2(B.y - A.y, B.x - A.x), y = Math.atan2(D.y - B.y, D.x - B.x); return Math.abs(((((y - x) * 180) / Math.PI + 540) % 360) - 180); };
  for (const l of links) { if (!l.oneway || l.lengthM < 2) continue; const [u, du] = walk(l.from, l.to), [v, dv] = walk(l.to, l.from), d = du + dv + l.lengthM; if (u !== v && both(u) && both(v) && dist(P(u), P(v)) > 0.5 * d) ones.push({ road, a: v, b: u, l, d }); }
  // 短い切れ目: 番号の道の端から 300 m 以内に、同じ番号の道の別の点があるのに、番号の道をたどると 1 km 以上はなれている
  const own = new Map(); for (const l of links) for (const n of [l.from, l.to]) own.set(n, (own.get(n) ?? 0) + 1);
  const along = (from, to, max) => { const D = new Map([[from, 0]]), q = new Heap(); q.push(0, from); while (q.size) { const [d, n] = q.pop(); if (d > max) return false; if (n === to) return true; if (d > D.get(n)) continue; for (const [b, m] of adj.get(n)) if (d + m < (D.get(b) ?? Infinity)) { D.set(b, d + m); q.push(d + m, b); } } return false; };
  const seen = []; for (const [id, k] of own) { if (k !== 1 || roots[comp.get(id)].len < C.minLenM) continue; for (const m of near(id, C.gapM).filter((x) => x !== id).sort((x, y) => dist(P(x), P(id)) - dist(P(y), P(id)))) { if (roots[comp.get(m)].len < C.minLenM || along(id, m, 1000)) continue; if (!seen.some((x) => dist(x, P(id)) < C.gapM)) { seen.push(P(id)); gaps.push({ road, a: id, b: m, d: dist(P(id), P(m)) }); } break; } }
}
const at = (id) => [+P(id).lon.toFixed(5), +P(id).lat.toFixed(5)], R = new Map(), rec = (road, id) => { const q = at(id), m = muniAt(q[0], q[1]); if (!m) return null; const k = `${road} ${m}`; return R.get(k) ?? R.set(k, { road, muni: m, pairs: 0, bad: [], links: [] }).get(k); };
const bad = (d, lim) => d === null || d > lim, far = (a, b, d, lim) => Math.round(bad(d, lim) ? trip(a, b, 40000) ?? -1 : d);
for (const p of gaps) { // 切れ目は、端の点そのものから測る（近くの線を使うと、切れ目を飛び越えてしまう）
  const r = rec(p.road, p.a); if (!r) continue;
  const lim = p.d * C.detour + C.gapDetourM, go = shortest([p.a], [p.b], lim), back = shortest([p.b], [p.a], lim), f = (x, y, d) => Math.round(bad(d, lim) ? shortest([x], [y], 40000) ?? -1 : d);
  // 片方だけ大回りになるのは、上下の線が分かれる所の端。両方なら切れ目とみる
  if (bad(go, lim) && bad(back, lim)) r.bad.push({ kind: '切れ目', d: Math.round(p.d), go: f(p.a, p.b, go), back: f(p.b, p.a, back), at: [at(p.a), at(p.b)] });
}
for (const p of pairs) {
  const r = rec(p.road, p.a); if (!r) continue;
  const lim = p.d * C.detour + C.detourM, go = trip(p.a, p.b, lim), back = trip(p.b, p.a, lim);
  r.pairs++;
  if (bad(go, lim) || bad(back, lim)) r.bad.push({ kind: '回り道', d: Math.round(p.d), go: far(p.a, p.b, go, lim), back: far(p.b, p.a, back, lim), at: [at(p.a), at(p.b)] });
}
const said = new Map();
for (const p of ones) {
  const r = rec(p.road, p.l.from); if (!r) continue;
  const lim = p.d * C.detour + C.detourM, go = trip(p.a, p.b, lim); if (!bad(go, lim)) continue;
  const n = P(p.l.from), near = (said.get(p.road) ?? said.set(p.road, []).get(p.road)); if (near.some((m) => dist(m, n) < C.windowM)) continue; near.push(n); // 続く区間は 1 つにまとめる
  r.bad.push({ kind: '片側だけ', d: Math.round(p.d), go: far(p.a, p.b, go, lim), back: Math.round(p.d), at: [at(p.a), at(p.b)], link: [at(p.l.from), at(p.l.to)] });
}
for (const [road, links] of byRoad) for (const l of links) { const a = P(l.from), b = P(l.to), m = muniAt((a.lon + b.lon) / 2, (a.lat + b.lat) / 2); if (!m) continue; const k = `${road} ${m}`; (R.get(k) ?? R.set(k, { road, muni: m, pairs: 0, bad: [], links: [] }).get(k)).links.push(l); }
const T = {}; for (const per of ['free', 'day', 'peak']) { applyTraffic(area, index.origin, traffic, per); for (const r of R.values()) (T[per] ??= new Map()).set(r, r.links.reduce((s, l) => s + linkTimeS(l) + (l.trafficS ?? 0), 0)); }
for (const r of R.values()) {
  const m = r.links.reduce((s, l) => s + l.lengthM, 0); if (m < 300) continue;
  // 信号は、番号の道の線の終わりの点で数える（上下別の線は長さも 2 倍なので、割合は変わらない）
  const sig = new Set(r.links.flatMap((l) => [l.from, l.to])); let n = 0; for (const id of sig) if (P(id).signal) n += P(id).signalShare ?? 1;
  out.push({ road: r.road, muni: r.muni, m: Math.round(m), sigPerKm: +(n / (m / 1000)).toFixed(2), driveKmh: +((m / T.free.get(r)) * 3.6).toFixed(1), delayDay: +((T.day.get(r) - T.free.get(r)) / (m / 1000)).toFixed(0), delayPeak: +((T.peak.get(r) - T.free.get(r)) / (m / 1000)).toFixed(0), feat: featuresOf(r.links, P, index.origin, traffic, (l) => resolveWidth(l, DEFAULT_VEHICLE).level >= 3), pairs: r.pairs, bad: r.bad });
}
if (arg('--out')) fs.writeFileSync(arg('--out'), JSON.stringify(out));
const B = out.filter((r) => r.bad.length);
console.log(`${process.env.REGION ?? 'shutoken'}: 番号の道 ${byRoad.size}・市区町村ごとの区間 ${out.length}・${Math.round(out.reduce((s, r) => s + r.m, 0) / 1000)} km、組 ${pairs.length}・切れ目の候補 ${gaps.length}・一方通行 ${ones.length}、疑わしい区間 ${B.length}（国道 ${B.filter((r) => r.road[0] === 'n').length}）`);
if (injected.length) {
  const bads = out.flatMap((r) => r.bad.map((b) => ({ road: r.road, b }))), D = (p, n) => Math.hypot((p[0] - n.lon) * 90600, (p[1] - n.lat) * 111000), T = { 片方向: [0, 0], 切断: [0, 0] }, miss = [];
  for (const { l, cut } of injected) {
    if (!g.nodes.has(l.from) || !g.nodes.has(l.to)) continue;
    const back = shortest([l.to], [l.from], 40000); if (back !== null && back < l.lengthM * C.detour + 1500) continue; // すぐ横に代わりの道があり、走りに響かない
    const n = P(l.from), hit = bads.some(({ road, b }) => keys(l).includes(road) && b.at.some((p) => D(p, n) < 2500)), t = T[cut ? '切断' : '片方向']; t[1]++; if (hit) t[0]++; else miss.push(`${l.ref} ${n.lat.toFixed(5)},${n.lon.toFixed(5)} ${cut ? '切断' : '片方向'} ${Math.round(l.lengthM)}m 戻り ${Math.round(back ?? -1)}`);
  }
  console.log('試験: 入れた不具合のうち、回り道が 1.5 km を超えるもの', JSON.stringify(T)); for (const m of miss.slice(0, 12)) console.log('   見落とし', m);
}
