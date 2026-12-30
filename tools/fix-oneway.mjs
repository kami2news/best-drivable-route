// 一方通行の取り違えを、道のつながりから直す（DEC-034）。使い方: node --max-old-space-size=9000 tools/fix-oneway.mjs [--dry]
// ほかの道と交わらない点（つながる区間が 2 本だけ）で、一方通行が始まる・終わる、向きがぶつかる、は実際にはありえない。
// 規制（JARTIC）や OpenStreetMap を区間に当てはめるときの誤りなので、次のように直す:
//   - 向きがぶつかる所 → 短いほう（150 m まで、または長いほうの半分まで）の向きを逆にする（例: 第二いろは坂のヘアピン 63 m。日光から上れなかった）
//   - 一方通行と両方向が混じるひと続き（交差点から次の交差点まで） → 長いほうにそろえる
//       まず OpenStreetMap の向きで決める（ひと続きの半分以上が OSM の道に重なるとき）。なければ長さで決める:
//       一方通行が短い: 両方向に戻す（例: 国道 299 号の橋 62 m。飯能→秩父が 2 倍の遠回りになっていた）
//       一方通行が長い: 残りも一方通行にする（印が抜けていた端で、逆走の案内になるのを防ぐ）
// 区画ファイル（c・m）を書き換える。tools/enrich-roads.mjs の後、tools/find-new-roads.mjs・gen-expressway.mjs の前に流す。
import fs from 'node:fs';
import zlib from 'node:zlib';
import { readChunk, writeChunk } from './chunk-io.mjs';
import { OsmRoadIndex, matchLink } from '../prep/enrich.js';
import { DIR, F } from './region.mjs';

const DRY = process.argv.includes('--dry'), MAX_M = 150;
const index = JSON.parse(fs.readFileSync(`${DIR}/index.json`)), have = new Set(index.chunks);
const tileOf = (n) => { const z = 2 ** index.z, r = (n.lat * Math.PI) / 180; return `${Math.floor(((n.lon + 180) / 360) * z)}-${Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * z)}`; };

/** 前にこの道具で直した区間を、直す前に戻す（何度流しても同じ結果になるように） */
function restore(l) {
  const m = /^修正（(両方向|向き|続きの区間から)）$/.exec(l.sources?.oneway ?? '')?.[1];
  if (!m) return false;
  if (m === '続きの区間から') { delete l.oneway; l.sources = { ...l.sources }; delete l.sources.oneway; return true; }
  if (m === '向き') turn(l);
  l.oneway = true; l.sources = { ...l.sources, oneway: 'JARTIC' };
  return true;
}
function turn(l) { [l.from, l.to] = [l.to, l.from]; l.shape = [...(l.shape || [])].reverse(); if (Number.isFinite(l.gradePct)) l.gradePct = -l.gradePct + 0; }

// 全部の区間のつながり（番号の配列で持つ。区間 630 万・交差点 500 万）
const nodeNo = new Map(), linkNo = new Map(), L = []; // L: [id, from, to, m, 国道・県道か, 一方通行の向き 0/1/-1]
const inside = [];
const no = (n) => { let i = nodeNo.get(n.id); if (i === undefined) { i = nodeNo.size; nodeNo.set(n.id, i); inside.push(have.has(tileOf(n)) ? 1 : 0); } return i; };
for (const k of index.chunks) {
  const c = readChunk(`${DIR}/c/${k}.json.gz`), nn = new Map(c.nodes.map((n) => [n.id, no(n)]));
  for (const l of c.links) if (!linkNo.has(l.id)) { restore(l); linkNo.set(l.id, L.length); L.push([l.id, nn.get(l.from), nn.get(l.to), l.lengthM, /^(national|prefectural|major_local)$/.test(l.roadClass), l.oneway ? 1 : 0]); }
}
const deg = new Uint8Array(nodeNo.size), adj = new Int32Array(nodeNo.size * 2).fill(-1);
L.forEach((l, i) => { for (const n of [l[1], l[2]]) { if (deg[n] < 2) adj[n * 2 + deg[n]] = i; if (deg[n] < 250) deg[n]++; } });
console.log(`区間 ${L.length}・一方通行 ${L.filter((l) => l[5]).length}`);

/** 交差点から次の交差点までのひと続き。[区間の番号, その続きの向きで from→to か] の並び */
function chainOf(i) {
  const walk = (i0, n0) => { const out = []; let i = i0, n = n0; while (deg[n] === 2 && inside[n]) { const j = adj[n * 2] === i ? adj[n * 2 + 1] : adj[n * 2]; if (j === i0 || j === i) break; const f = L[j][1] === n; out.push([j, f]); i = j; n = f ? L[j][2] : L[j][1]; } return out; };
  const fwd = walk(i, L[i][2]), back = walk(i, L[i][1]).map(([j, f]) => [j, !f]).reverse();
  return [...back, [i, true], ...fwd];
}
const off = new Set(), flip = new Set(), on = new Map(), seen = new Uint8Array(L.length), mixed = [];
for (let i = 0; i < L.length; i++) {
  if (!L[i][5] || seen[i]) continue;
  const ch = chainOf(i);
  for (const [j] of ch) seen[j] = 1;
  let f = 0, r = 0, two = 0;
  for (const [j, d] of ch) { const m = L[j][3]; if (!L[j][5]) two += m; else if (d) f += m; else r += m; }
  if ((f > 0) + (r > 0) + (two > 0) > 1) mixed.push({ ch, f, r, two });
}
// OpenStreetMap の向き: 1 = from→to だけ、-1 = to→from だけ、0 = 両方向。上下別の線が重なる所・道がない所は判断しない
const osm = JSON.parse(zlib.gunzipSync(fs.readFileSync(F('osmroads.json.gz')))), roads = new OsmRoadIndex(osm, index.origin), want = new Set(mixed.flatMap((m) => m.ch.map(([j]) => L[j][0]))), osmDir = new Map();
for (const k of index.chunks) {
  const c = readChunk(`${DIR}/c/${k}.json.gz`), hit = c.links.filter((l) => want.has(l.id) && !osmDir.has(l.id));
  if (!hit.length) continue;
  const nd = new Map(c.nodes.map((n) => [n.id, n])), xs = c.nodes.map((n) => n.x), ys = c.nodes.map((n) => n.y);
  const g = roads.localGrid([xs.reduce((a, b) => Math.min(a, b)) - 40, ys.reduce((a, b) => Math.min(a, b)) - 40, xs.reduce((a, b) => Math.max(a, b)) + 40, ys.reduce((a, b) => Math.max(a, b)) + 40]);
  for (const l of hit) { restore(l); const A = nd.get(l.from), B = nd.get(l.to), m = matchLink([[A.x, A.y], ...(l.shape || []), [B.x, B.y]], l, roads, g); osmDir.set(l.id, !m || m.share < 0.6 || m.divided ? null : m.way.oneway ? Math.sign(m.way.oneway * m.dir) : 0); }
}
let byOsm = 0;
for (const { ch, f, r, two } of mixed) {
  const total = f + r + two;
  let of = 0, or = 0, o2 = 0;
  for (const [j, d] of ch) { const v = osmDir.get(L[j][0]); if (v === 0) o2 += L[j][3]; else if (v) (v > 0) === d ? (of += L[j][3]) : (or += L[j][3]); }
  const top = Math.max(of, or, o2), sure = top >= total * 0.5;
  // 行き止まり・データの端につながる続きは、一方通行をそろえない（出られなくなる）
  const tip = ([j, d], last) => (d === last ? L[j][2] : L[j][1]);
  const closed = [tip(ch[0], false), tip(ch.at(-1), true)].some((n) => deg[n] < 2 || !inside[n]);
  let dir; // null = 両方向、true/false = 続きの向き・逆
  if (sure) { dir = top === o2 ? null : top === of; byOsm++; }
  else if (Math.max(f, r) + Math.min(f, r) <= two) dir = null; // 一方通行のほうが短い
  else if (Math.min(f, r) > MAX_M && Math.min(f, r) > Math.max(f, r) / 2) continue; // どちらの向きも同じくらい長い: 決められないので触らない（片方が半分以下なら短いほうを逆にする。例: 国道 322 号 金辺トンネルの南 259 m 対 822 m）
  else dir = f >= r;
  if (dir === null) { for (const [j] of ch) if (L[j][5]) off.add(L[j][0]); continue; }
  for (const [j, d] of ch) if (!L[j][5]) { if (!closed) on.set(L[j][0], d === dir); } else if (d !== dir) flip.add(L[j][0]);
}
console.log(`混じったひと続き ${mixed.length}（OpenStreetMap の向きで決めたもの ${byOsm}）`);
const sum = (s) => { const v = [...s].map((id) => L[linkNo.get(id)]); return `${v.length} 区間（${(v.reduce((a, l) => a + l[3], 0) / 1000).toFixed(1)} km、うち国道・県道 ${v.filter((l) => l[4]).length}）`; };
console.log(`両方向に戻す ${sum(off)}・向きを逆にする ${sum(flip)}・一方通行をそろえる ${sum(on.keys())}`);
if (process.argv.includes('--list')) for (const [n, s] of [['戻す', off], ['逆', flip], ['そろえる', on.keys()]]) for (const id of [...s].map((id) => L[linkNo.get(id)]).filter((l) => l[4]).sort((a, b) => b[3] - a[3]).slice(0, 12)) console.log(n, id[0], id[3], [...nodeNo.keys()].at?.(id[1]));

// ---- 反対向きの線がない幹線（DEC-037）。道路中心線は、中央分離帯のある国道でも 1 本のことがある。そこに片側ぶんの一方通行が付くと、反対向きに走れない。
// 国道・県道の一方通行で、3〜60 m 以内に反対向きの線がなく、OpenStreetMap では両方向に走れる（上下別の線か、両方向の道）ものを、両方向に戻す
const finalDir = (i) => { const id = L[i][0]; if (off.has(id)) return 0; if (on.has(id)) return on.get(id) ? 1 : -1; return L[i][5] ? (flip.has(id) ? -1 : 1) : 0; };
const cells = new Map(), geo = new Map(), CELL = 60; // 60 m の升目 → [x, y, 向き x, 向き y, …]
const samples = (l, A, B, sg) => { const p = [[A.x, A.y], ...(l.shape || []), [B.x, B.y]], out = []; for (let k = 1; k < p.length; k++) { const dx = p[k][0] - p[k - 1][0], dy = p[k][1] - p[k - 1][1], len = Math.hypot(dx, dy); if (len < 1e-6) continue; const m = Math.max(1, Math.round(len / 12)); for (let q = 0; q < m; q++) { const t = (q + 0.5) / m; out.push([p[k - 1][0] + dx * t, p[k - 1][1] + dy * t, (dx / len) * sg, (dy / len) * sg]); } } return out; };
for (const k of index.chunks) {
  const c = readChunk(`${DIR}/c/${k}.json.gz`), nd = new Map(c.nodes.map((n) => [n.id, n]));
  for (const l of c.links) { const i = linkNo.get(l.id); if (!L[i][4] || geo.has(i)) continue; const d = finalDir(i); if (!d) continue; restore(l); const s = samples(l, nd.get(l.from), nd.get(l.to), d); geo.set(i, s); for (const q of s) { const key = Math.floor(q[0] / CELL) * 1e6 + Math.floor(q[1] / CELL); (cells.get(key) ?? cells.set(key, []).get(key)).push(...q); } }
}
const lonely = new Set();
for (const [i, s] of geo) {
  let hit = 0;
  for (const [x, y, ux, uy] of s) {
    let ok = false;
    for (let a = -1; a <= 1 && !ok; a++) for (let b = -1; b <= 1 && !ok; b++) { const v = cells.get((Math.floor(x / CELL) + a) * 1e6 + Math.floor(y / CELL) + b); if (v) for (let q = 0; q < v.length; q += 4) if (v[q + 2] * ux + v[q + 3] * uy < -0.8) { const dx = v[q] - x, dy = v[q + 1] - y, side = Math.abs(dx * -uy + dy * ux); if (side > 3 && side < 60 && Math.abs(dx * ux + dy * uy) < 12) { ok = true; break; } } }
    if (ok) hit++;
  }
  if (hit < s.length * 0.4) lonely.add(i);
}
geo.clear(); cells.clear();
const both = new Set(), oneInOsm = new Set(), against = new Set(), done = new Set();
for (const k of index.chunks) {
  const c = readChunk(`${DIR}/c/${k}.json.gz`), hit = c.links.filter((l) => { const i = linkNo.get(l.id); return lonely.has(i) && !done.has(i); });
  if (!hit.length) continue;
  const nd = new Map(c.nodes.map((n) => [n.id, n])), xs = hit.flatMap((l) => [nd.get(l.from).x, nd.get(l.to).x]), ys = hit.flatMap((l) => [nd.get(l.from).y, nd.get(l.to).y]);
  const g = roads.localGrid([Math.min(...xs) - 300, Math.min(...ys) - 300, Math.max(...xs) + 300, Math.max(...ys) + 300]);
  for (const l of hit) { const i = linkNo.get(l.id); done.add(i); restore(l); const A = nd.get(l.from), B = nd.get(l.to), m = matchLink([[A.x, A.y], ...(l.shape || []), [B.x, B.y]], l, roads, g); if (m && m.share >= 0.5) (m.divided || !m.way.oneway ? both : oneInOsm).add(i); if (m && m.share >= 0.7 && oneInOsm.has(i) && Math.sign(m.way.oneway * m.dir) !== (restore(l), finalDir(i))) against.add(i); }
}
// ひと続きの半分以上が当てはまるときに、続きごと両方向にする
const wide = new Set(), seen2 = new Set();
for (const i of both) { if (seen2.has(i)) continue; const ch = chainOf(i); let y = 0, t = 0; for (const [j] of ch) { seen2.add(j); t += L[j][3]; if (both.has(j)) y += L[j][3]; else if (!lonely.has(j) && finalDir(j)) y -= L[j][3]; } if (y >= t * 0.4) for (const [j] of ch) if (finalDir(j)) wide.add(L[j][0]); }
console.log(`反対向きの線がない国道・県道の一方通行 ${sum([...lonely].map((i) => L[i][0]))}・うち OSM では両方向 ${sum([...both].map((i) => L[i][0]))}・OSM でも一方通行 ${sum([...oneInOsm].map((i) => L[i][0]))} → 両方向に戻す ${sum(wide)}`);
if (process.argv.includes('--list')) for (const id of [...wide].map((id) => L[linkNo.get(id)]).sort((a, b) => b[3] - a[3]).slice(0, 20)) console.log('広げる', id[0], id[3]);
// OSM では逆向きの一方通行: ひと続きの 7 割以上が逆なら、続きごと逆にする
const rev = new Set(), seen3 = new Set();
for (const i of against) { if (seen3.has(i)) continue; const ch = chainOf(i); let y = 0, t = 0; for (const [j] of ch) { seen3.add(j); if (finalDir(j)) { t += L[j][3]; if (against.has(j)) y += L[j][3]; } } if (y >= t * 0.7 && t > 15) for (const [j] of ch) if (finalDir(j) && !wide.has(L[j][0])) rev.add(L[j][0]); }
console.log(`OSM では逆向きの一方通行 ${sum(rev)}`);
for (const id of rev) { if (on.has(id)) on.set(id, !on.get(id)); else if (flip.has(id)) flip.delete(id); else flip.add(id); }
const fresh = new Set([...wide].filter((id) => !L[linkNo.get(id)][5])); // もとは両方向だった区間は、印を残さず元に戻す
for (const id of wide) { off.add(id); on.delete(id); flip.delete(id); }
if (DRY) process.exit(0);
let files = 0;
for (const kind of ['c', 'm']) for (const f of fs.readdirSync(`${DIR}/${kind}`)) {
  const file = `${DIR}/${kind}/${f}`, c = readChunk(file);
  let hit = 0;
  for (const l of c.links) {
    if (restore(l)) hit++;
    if (off.has(l.id)) { delete l.oneway; if (!fresh.has(l.id)) l.sources = { ...(l.sources ?? {}), oneway: '修正（両方向）' }; hit++; }
    else if (flip.has(l.id) || on.has(l.id)) {
      if (on.has(l.id)) l.oneway = true;
      if (on.get(l.id) === true) { l.sources = { ...(l.sources ?? {}), oneway: '修正（続きの区間から）' }; hit++; continue; }
      turn(l); l.sources = { ...(l.sources ?? {}), oneway: on.has(l.id) ? '修正（続きの区間から）' : '修正（向き）' }; hit++;
    }
  }
  if (hit) { writeChunk(file, c); files++; }
}
console.log(`書き換えた区画 ${files}`);
