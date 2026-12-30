// 道路網のつながりの誤りを直す（DEC-037）。tools/fix-oneway.mjs の後に流す。何度流しても同じ結果になる。
// 使い方: node --max-old-space-size=12500 tools/fix-joins.mjs [--dry]
//  1. 図郭の境のずれ: 道路中心線は基準地域メッシュ（緯度 30 秒・経度 45 秒）ごとに作られていて、境で同じ道の端が 1〜3 m ずれ、つながっていない所がある。
//     境の両側から来ている 2 つの交差点が 3.5 m 以内にあれば、1 つにする
//     片方が行き止まりなら、もう片方が境をまたいで続いていてもつなぐ
//  1b. 座標を丸めたときに隣の番号になった、1.6 m 以内の同じ交差点（区間で直接つながっていないもの）も 1 つにする
//  1c. tools/fix-oneway.mjs で逆にした区間が、隣の区間と食い違って「入るだけ・出るだけ」の交差点を作っていたら、元の向きに戻す
//  2. 出る道だけ・入る道だけの交差点: 国道・県道の一方通行だけが集まり、どれも出る向き（または入る向き）なら、どれかの向きが誤り。
//     OpenStreetMap で上下別の線・両方向になっている区間を両方向に戻す
//  3. 反対向きに走れない幹線: 国道・県道の一方通行で、終わりから始まりへ幹線だけで戻ると大回り（長さの 3 倍か ＋800 m を超える）になり、
//     OpenStreetMap では上下別の線か両方向になっているもの（中心線が 1 本しかないのに、片側ぶんの一方通行が付いた所）を、両方向に戻す
//  4. 幹線だけの区画（m）の切れ目: 国道・県道の端どうしが、40 m までの市道でつながっている所（環八の練馬など）。遠くへの経路は m だけを読むので、その市道も m に入れる
//  5. それでも先のない・入口のない国道・県道の一方通行を data/regions/shutoken-ends.json に書く（中心線の抜け。tools/find-new-roads.mjs が OpenStreetMap の道で補う）
import fs from 'node:fs';
import zlib from 'node:zlib';
import { readChunk, writeChunk } from './chunk-io.mjs';
import { OsmRoadIndex, matchLink } from '../prep/enrich.js';
import { DIR, F } from './region.mjs';

const DRY = process.argv.includes('--dry'), index = JSON.parse(fs.readFileSync(`${DIR}/index.json`));
const MAJOR = /^(national|prefectural|major_local)$/, my = 111320, mx = my * Math.cos((index.origin[1] * Math.PI) / 180);
const turned = new Map(), twin = new Map(), nodes = new Map(), links = new Set(); // 交差点 → { x, y, lat, lon, 境の種類ごとの側, 国道・県道の区間 }
const lineOf = (lat, lon) => { const out = [], a = lat * 120, b = lon * 80; if (Math.abs(a - Math.round(a)) / 120 * my < 4) out.push(['y', Math.round(a)]); if (Math.abs(b - Math.round(b)) / 80 * mx < 4) out.push(['x', Math.round(b)]); return out; };
for (const k of index.chunks) {
  const c = readChunk(`${DIR}/c/${k}.json.gz`), nd = new Map(c.nodes.map((n) => [n.id, n]));
  const cell = new Map(), direct = new Set(c.links.flatMap((l) => [`${l.from}|${l.to}`, `${l.to}|${l.from}`]));
  for (const n of c.nodes) { const k2 = Math.floor(n.x / 2) * 1e6 + Math.floor(n.y / 2); (cell.get(k2) ?? cell.set(k2, []).get(k2)).push(n); }
  for (const n of c.nodes) for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const o of cell.get((Math.floor(n.x / 2) + i) * 1e6 + Math.floor(n.y / 2) + j) ?? []) if (n.id < o.id && Math.hypot(n.x - o.x, n.y - o.y) < 1.6 && !direct.has(`${n.id}|${o.id}`)) twin.set(o.id, [n.id, n, o]);
  for (const l of c.links) {
    if (links.has(l.id)) continue;
    links.add(l.id);
    const A = nd.get(l.from), B = nd.get(l.to), major = MAJOR.test(l.roadClass), p = [[A.x, A.y], ...(l.shape || []), [B.x, B.y]];
    for (const [n, q, out] of [[A, p[1], true], [B, p.at(-2), false]]) {
      const ln = lineOf(n.lat, n.lon);
      if (!ln.length && !major) continue;
      let e = nodes.get(n.id);
      if (!e) nodes.set(n.id, (e = { x: n.x, y: n.y, lat: n.lat, lon: n.lon, ln, side: { x: 0, y: 0 }, bad: { x: false, y: false }, arcs: [] }));
      for (const [ax, m] of ln) { const v = ax === 'x' ? q[0] - (m / 80 - index.origin[0]) * mx : q[1] - (m / 120 - index.origin[1]) * my, s = Math.sign(v); if (Math.abs(v) < 0.5) continue; if (e.side[ax] && e.side[ax] !== s) e.bad[ax] = true; else e.side[ax] = s; }
      e.arcs.push([l.id, out, !!l.oneway, major]);
      if (l.oneway && l.sources?.oneway === '修正（向き）') turned.set(l.id, [l.from, l.to]);
    }
  }
}
// ---- 1. 図郭の境
const grid = new Map(), pairs = [];
for (const [id, e] of nodes) for (const [ax, m] of e.ln) if (e.side[ax]) { const k = `${ax}${m}:${Math.floor((ax === 'x' ? e.y : e.x) / 5)}`; (grid.get(k) ?? grid.set(k, []).get(k)).push([id, e]); }
for (const [k, v] of grid) { const [h, c] = k.split(':'), ax = h[0], around = [...v, ...(grid.get(`${h}:${+c + 1}`) ?? []), ...(grid.get(`${h}:${c - 1}`) ?? [])]; for (const [i, a] of v) for (const [j, b] of around) if (i !== j && !a.bad[ax] && b.bad[ax] ? a.arcs.length === 1 && Math.hypot(a.x - b.x, a.y - b.y) < 3.5 && pairs.push([10 + Math.hypot(a.x - b.x, a.y - b.y), j, i]) && false : i !== j && !a.bad[ax] && a.side[ax] === -b.side[ax] && !b.bad[ax]) { const d = Math.hypot(a.x - b.x, a.y - b.y); if (d < 3.5) pairs.push([d, i, j]); } }
pairs.sort((a, b) => a[0] - b[0]);
const into = new Map(), used = new Set();
let maj = 0;
for (const [, a, b] of pairs) { if (used.has(a) || used.has(b)) continue; used.add(a); used.add(b); into.set(b, a); if (nodes.get(a).arcs.some((x) => x[3]) && nodes.get(b).arcs.some((x) => x[3])) maj++; }
let tw = 0;
for (const [b, [a, na, nb]] of twin) { if (used.has(a) || used.has(b)) continue; used.add(a); used.add(b); into.set(b, a); tw++; for (const [id, n] of [[a, na], [b, nb]]) if (!nodes.has(id)) nodes.set(id, { x: n.x, y: n.y, lat: n.lat, lon: n.lon, ln: [], arcs: [] }); }
for (const [b, a] of into) nodes.get(a).arcs.push(...nodes.get(b).arcs);
console.log(`1 m 違いの同じ交差点 ${tw} 組`);
console.log(`図郭の境でつなぐ交差点 ${into.size} 組（うち国道・県道どうし ${maj}）`);
// ---- 1c. 逆にした向きの食い違い
// 戻すと隣とも食い違うときは順に戻していく。最後まで食い違いが消えないなら、その並びは戻さない（国道 322 号 金辺トンネルの南で、戻しかけて向きがぶつかったままになっていた）
const undo = new Set(), root = (id) => into.get(id) ?? id;
const clash = (e) => { const M = e?.arcs.filter((a) => a[3]) ?? []; return M.length >= 2 && M.every((a) => a[2]) && (M.every((a) => a[1]) || M.every((a) => !a[1])) ? M : null; };
const flipArc = (id) => { for (const n of turned.get(id).map(root)) for (const a of nodes.get(n)?.arcs ?? []) if (a[0] === id) a[1] = !a[1]; };
let kept = 0;
for (const start of new Set([...turned.values()].flat().map(root))) {
  const mine = [], queue = [start];
  let stuck = false;
  while (queue.length && !stuck) {
    const M = clash(nodes.get(queue.pop()));
    if (!M) continue;
    const F = M.filter((a) => turned.has(a[0]) && !undo.has(a[0]));
    if (!F.length || F.length === M.length) { stuck = mine.length > 0; continue; }
    for (const f of F) { undo.add(f[0]); mine.push(f[0]); flipArc(f[0]); queue.push(...turned.get(f[0]).map(root)); }
  }
  if (stuck) { for (const id of mine) { undo.delete(id); flipArc(id); } kept++; }
}
if (kept) console.log(`戻しても食い違いが消えないので、逆にしたままの並び ${kept}`);
console.log(`逆にした向きを元に戻す ${undo.size} 区間（逆にした区間 ${turned.size}）`);
// ---- 2. 出る道だけ・入る道だけの交差点
const suspect = new Map(); // 区間 → その交差点
let conflict = 0;
for (const [id, e] of nodes) { if (into.has(id)) continue; const M = e.arcs.filter((a) => a[3]); if (M.length < 2 || !M.every((a) => a[2])) continue; if (M.every((a) => a[1]) || M.every((a) => !a[1])) { conflict++; for (const a of M) suspect.set(a[0], id); } }
const osm = JSON.parse(zlib.gunzipSync(fs.readFileSync(F('osmroads.json.gz')))), roads = new OsmRoadIndex(osm, index.origin), both = new Set(), seen = new Set();
let m0 = 0;
for (const k of index.chunks) {
  const c = readChunk(`${DIR}/c/${k}.json.gz`), hit = c.links.filter((l) => suspect.has(l.id) && !seen.has(l.id));
  if (!hit.length) continue;
  const nd = new Map(c.nodes.map((n) => [n.id, n])), xs = hit.flatMap((l) => [nd.get(l.from).x, nd.get(l.to).x]), ys = hit.flatMap((l) => [nd.get(l.from).y, nd.get(l.to).y]);
  const g = roads.localGrid([Math.min(...xs) - 400, Math.min(...ys) - 400, Math.max(...xs) + 400, Math.max(...ys) + 400]);
  for (const l of hit) { seen.add(l.id); const A = nd.get(l.from), B = nd.get(l.to), m = matchLink([[A.x, A.y], ...(l.shape || []), [B.x, B.y]], l, roads, g); if (m && m.share >= 0.5 && (m.divided || !m.way.oneway)) { both.add(l.id); m0 += l.lengthM; } }
}
console.log(`矛盾した交差点 ${conflict}・つながる国道・県道 ${suspect.size} 区間 → 両方向に戻す ${both.size} 区間（${(m0 / 1000).toFixed(1)} km）`);
if (!DRY) {
let files = 0;
for (const kind of ['c', 'm']) for (const f of fs.readdirSync(`${DIR}/${kind}`)) {
  const file = `${DIR}/${kind}/${f}`, c = readChunk(file);
  let hit = 0;
  for (const l of c.links) {
    if (into.has(l.from)) { l.from = into.get(l.from); hit++; }
    if (into.has(l.to)) { l.to = into.get(l.to); hit++; }
    if (undo.has(l.id)) { [l.from, l.to] = [l.to, l.from]; l.shape = [...(l.shape || [])].reverse(); if (Number.isFinite(l.gradePct)) l.gradePct = -l.gradePct + 0; l.sources = { ...l.sources, oneway: 'JARTIC' }; hit++; }
    if (both.has(l.id) && l.oneway) { delete l.oneway; l.sources = { ...(l.sources ?? {}), oneway: '修正（両方向）' }; hit++; }
  }
  if (!hit) continue;
  const out = new Map();
  for (const n of c.nodes) { const t = into.get(n.id); if (!t) { out.set(n.id, { ...n, signal: n.signal ?? out.get(n.id)?.signal ?? null }); continue; } const e = nodes.get(t), o = out.get(t); if (o) o.signal ??= n.signal; else out.set(t, { ...n, id: t, x: e.x, y: e.y, lon: e.lon, lat: e.lat }); }
  c.nodes = [...out.values()];
  for (const p of c.pois ?? []) if (into.has(p.nodeId)) p.nodeId = into.get(p.nodeId);
  writeChunk(file, c); files++;
}
console.log(`書き換えた区画 ${files}`);
}
nodes.clear(); grid.clear();
// ---- 3. 反対向きに走れない幹線
const cache = new Map(), keysM = new Set(index.main), wrong = new Set(), tested = new Set();
const chunkM = (k) => { let c = cache.get(k); if (!c) { c = readChunk(`${DIR}/m/${k}.json.gz`); cache.set(k, c); if (cache.size > 60) cache.delete(cache.keys().next().value); } return c; };
let km = 0, far = 0;
for (const k of index.main) {
  const [X, Y] = k.split('-').map(Number), nd = new Map(), ls = new Map(), out = new Map();
  for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const q = `${X + a}-${Y + b}`; if (!keysM.has(q)) continue; const c = chunkM(q); for (const n of c.nodes) nd.set(n.id, n); for (const l of c.links) ls.set(l.id, l); }
  const push = (n, t, m) => (out.get(n) ?? out.set(n, []).get(n)).push([t, m]);
  for (const l of ls.values()) { push(l.from, l.to, l.lengthM); if (!l.oneway) push(l.to, l.from, l.lengthM); }
  const back = (from, to, max) => { const dist = new Map([[from, 0]]), heap = [[0, from]]; while (heap.length) { let bi = 0; for (let i = 1; i < heap.length; i++) if (heap[i][0] < heap[bi][0]) bi = i; const [d, n] = heap.splice(bi, 1)[0]; if (n === to) return true; if (d > dist.get(n)) continue; for (const [t, m] of out.get(n) ?? []) { const v = d + m; if (v <= max && v < (dist.get(t) ?? Infinity)) { dist.set(t, v); heap.push([v, t]); } } } return false; };
  const cand = chunkM(k).links.filter((l) => l.oneway && MAJOR.test(l.roadClass) && !tested.has(l.id) && (tested.add(l.id), !back(l.to, l.from, Math.max(3 * l.lengthM, l.lengthM + 800))));
  far += cand.length;
  if (!cand.length) continue;
  const xs = cand.flatMap((l) => [nd.get(l.from).x, nd.get(l.to).x]), ys = cand.flatMap((l) => [nd.get(l.from).y, nd.get(l.to).y]), g = roads.localGrid([Math.min(...xs) - 400, Math.min(...ys) - 400, Math.max(...xs) + 400, Math.max(...ys) + 400]);
  for (const l of cand) { const A = nd.get(l.from), B = nd.get(l.to), m = matchLink([[A.x, A.y], ...(l.shape || []), [B.x, B.y]], l, roads, g); if (m && m.share >= 0.5 && (m.divided || !m.way.oneway)) { wrong.add(l.id); km += l.lengthM / 1000; if (process.argv.includes('--list') && l.lengthM > 150) console.log('片方向', l.name, l.ref, l.lengthM, A.lat.toFixed(5), A.lon.toFixed(5)); } }
}
// 残る「先のない一方通行」: 国道・県道の一方通行が入ったきり、どの道にも出られない交差点（中心線の抜け）。直さずに数だけ出す
// 手で直す一覧（data/regions/manual-roads.json）
const MAN = JSON.parse(fs.readFileSync('data/regions/manual-roads.json')).both, same = (n, p) => Math.abs(n.lat - p[0]) < 2e-5 && Math.abs(n.lon - p[1]) < 2e-5;
for (const k of index.main) { const c = readChunk(`${DIR}/m/${k}.json.gz`), nd = new Map(c.nodes.map((n) => [n.id, n])); for (const l of c.links) if (l.oneway && MAN.some((m) => (same(nd.get(l.from), m.at[0]) && same(nd.get(l.to), m.at[1])) || (same(nd.get(l.from), m.at[1]) && same(nd.get(l.to), m.at[0])))) wrong.add(l.id); }
console.log(`反対向きに走ると大回りになる幹線の一方通行 ${far} 区間 → OSM では両方向に走れるので戻す ${wrong.size} 区間（${km.toFixed(1)} km）`);
if (!DRY && wrong.size) for (const kind of ['c', 'm']) for (const f of fs.readdirSync(`${DIR}/${kind}`)) { const file = `${DIR}/${kind}/${f}`, c = readChunk(file); let hit = 0; for (const l of c.links) if (wrong.has(l.id) && l.oneway) { delete l.oneway; l.sources = { ...(l.sources ?? {}), oneway: '修正（両方向）' }; hit++; } if (hit) writeChunk(file, c); }
// ---- 4・5
cache.clear();
const E = new Map(), done4 = new Set(), minor = new Map(); // 交差点 → [出る, 入る, 国道・県道の本数, x, y, lat, lon, 一方通行の道の名前]
const hwEnds = new Set();
{ const { decodeExpressway } = await import('../prep/expressway.js'); for (const l of decodeExpressway(JSON.parse(zlib.gunzipSync(fs.readFileSync(F('expressway.json.gz'))))).links) if (!l.newRoad) { hwEnds.add(l.from); hwEnds.add(l.to); } }
for (const k of index.chunks) {
  const c = readChunk(`${DIR}/c/${k}.json.gz`), nd = new Map(c.nodes.map((n) => [n.id, n]));
  for (const l of c.links) {
    if (done4.has(l.id) || l.roadClass === 'expressway' || l.roadClass === 'motorway') continue;
    done4.add(l.id);
    const major = MAJOR.test(l.roadClass), wide = major || (l.widthRange?.minM ?? 3) >= 3;
    for (const [id, out] of [[l.from, true], [l.to, false]]) {
      if (!major && !E.has(id) && !wide) continue;
      const n = nd.get(id), e = E.get(id) ?? E.set(id, [0, 0, 0, n.x, n.y, n.lat, n.lon, null]).get(id);
      if (wide) { if (!l.oneway || out) e[0]++; if (!l.oneway || !out) e[1]++; }
      if (major) { e[2]++; if (l.oneway) e[7] = l.ref ?? l.name; }
    }
    if (!major && wide && l.lengthM <= 40 && !l.restrictions?.noEntry) for (const [a, b] of [[l.from, l.to], [l.to, l.from]]) (minor.get(a) ?? minor.set(a, []).get(a)).push([b, l.lengthM, l.id]);
  }
}
const conn = new Set();
for (const [id, e] of E) {
  if (e[2] !== 1 || !minor.has(id)) continue; // 国道・県道の端
  const best = new Map([[id, 0]]), via = new Map(), q = [id];
  while (q.length) { const n = q.shift(); for (const [t, m, lid] of minor.get(n) ?? []) { const d = best.get(n) + m; if (d <= 40 && d < (best.get(t) ?? 1e9)) { best.set(t, d); via.set(t, [n, lid]); q.push(t); } } }
  for (const t of best.keys()) if (t !== id && E.get(t)?.[2] >= 1) for (let x = t; x !== id; x = via.get(x)[0]) conn.add(via.get(x)[1]);
}
const add = new Map();
for (const k of index.chunks) { const c = readChunk(`${DIR}/c/${k}.json.gz`), nd = new Map(c.nodes.map((n) => [n.id, n])); for (const l of c.links) if (conn.has(l.id)) add.set(l.id, [l, nd.get(l.from), nd.get(l.to)]); }
let put = 0;
if (!DRY) for (const k of index.main) { const file = `${DIR}/m/${k}.json.gz`, c = readChunk(file), nd = new Set(c.nodes.map((n) => n.id)), have = new Set(c.links.map((l) => l.id)); let hit = 0; for (let again = true; again;) { again = false; for (const [id, [l, a, b]] of add) if (!have.has(id) && (nd.has(l.from) || nd.has(l.to))) { have.add(id); c.links.push(l); for (const n of [a, b]) if (!nd.has(n.id)) { nd.add(n.id); c.nodes.push(n); again = true; } hit++; } } if (hit) { writeChunk(file, c); put += hit; } }
console.log(`幹線だけの区画に足す短い市道 ${conn.size}（足した ${put}）`);
const ends = [];
for (const [id, e] of E) if (e[7] && !hwEnds.has(id) && (e[0] === 0 || e[1] === 0)) ends.push([e[0] === 0 ? 'out' : 'in', e[7], +e[5].toFixed(5), +e[6].toFixed(5)]);
if (!DRY) fs.writeFileSync(F('ends.json'), JSON.stringify(ends) + '\n');
console.log(`先のない・入口のない国道・県道の一方通行 ${ends.length}（番号のある道 ${ends.filter((e) => /号/.test(e[1])).length}）`);
