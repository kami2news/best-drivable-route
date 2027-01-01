// 一方通行の向きの誤りを直す（DEC-071）。REGION=<id> node --max-old-space-size=11000 tools/fix-direction.mjs [--dry] [--list]
// 元の規制データ（JARTIC）は「点の並びが、通れる向きか禁止の向きか」をコードで示す。福岡県と群馬県はこのコードが実際と逆で、宮城県などは混じっている（tools/check-jartic-dir.mjs で確かめられる）。
//   1. 国道・県道: 同じ番号の一方通行を、交差点をまたいでたどったひと続きごとに、OpenStreetMap の向きと、左側通行の決まり（上下の線が並ぶ道では、反対側の線は進む向きの右にある）で決める。両方が食い違うひと続きは触らない
//   2. 番号のない道: 1 区間ずつ、OSM の向きで決める
//   3. OSM で決められない区間: 福岡県・群馬県の規制データを正しい向きに読み直して決める。時間帯の一方通行も同じ
// tools/fix-oneway.mjs は、両方の向きが同じくらい長いと決められずに残していた。区画（c・m）を書き換える。何度流しても同じ結果になる（3 は「元の規制データが直っている」ことが前提）
import fs from 'node:fs';
import { readChunk, writeChunk } from './chunk-io.mjs';
import zlib from 'node:zlib';
import { DIR, F } from './region.mjs';
import { osmOneways, jarticOneways } from '../prep/osm-dir.js';
import { decodeCompactJartic } from '../prep/fusion.js';

const DRY = process.argv.includes('--dry'), LIST = process.argv.includes('--list'), FIXED = { fukuoka: 'fukuoka', shutoken: 'gumma' };
const index = JSON.parse(fs.readFileSync(`${DIR}/index.json`));
const keys = (l) => [...`${l.ref ?? ''}`.matchAll(/(国道|[都道府県]道)(\d+)号/g)].map((m) => (m[1] === '国道' ? 'n' : 'p') + m[2]);
// 高速の分類の区間は、高速の差し替え（expressway.json.gz）で消えるので見ない。一般道として残す区間（keep）は見る
const keep = new Set(Object.values(JSON.parse(zlib.gunzipSync(fs.readFileSync(F('expressway.json.gz')))).keep ?? {}).flat().map(String));
const isHw = (l) => (/^(motorway|expressway)$/.test(l.roadClass) || l.tollRoad) && !keep.has(l.id);
const N = new Map(), L = new Map(), DONE = new Set(); // DONE: fix-direction-ends.mjs が決めた区間。触らない
for (const k of index.chunks) { const c = readChunk(`${DIR}/c/${k}.json.gz`), nn = new Map(c.nodes.map((n) => [n.id, n])); for (const l of c.links) { if (!l.oneway || isHw(l) || L.has(l.id)) continue; const ks = keys(l); if (!ks.length) { ks.push(/^(national|prefectural|major_local)$/.test(l.roadClass) ? 'x幹線' : 'x市道'); } if (l.sources?.oneway === '修正（行き止まり）') DONE.add(l.id); L.set(l.id, { id: l.id, from: l.from, to: l.to, m: l.lengthM, ks, shape: l.shape }); for (const d of [l.from, l.to]) if (!N.has(d)) { const n = nn.get(d); N.set(d, [n.x, n.y, n.lon, n.lat]); } } }

// 反対側の線がどちらにあるか。60 m の升目に、番号ごとの線の点を入れる
const CELL = 60, cells = new Map(), pts = (l) => { const p = [N.get(l.from), ...(l.shape ?? []), N.get(l.to)], o = []; for (let i = 1; i < p.length; i++) { const dx = p[i][0] - p[i - 1][0], dy = p[i][1] - p[i - 1][1], s = Math.hypot(dx, dy); if (s < 0.5) continue; const n = Math.max(1, Math.round(s / 10)); for (let q = 0; q < n; q++) o.push([p[i - 1][0] + (dx * (q + 0.5)) / n, p[i - 1][1] + (dy * (q + 0.5)) / n, dx / s, dy / s, s / n]); } return o; };
for (const l of L.values()) for (const [x, y, ux, uy] of pts(l)) { const k = `${Math.floor(x / CELL)},${Math.floor(y / CELL)}`; (cells.get(k) ?? cells.set(k, []).get(k)).push([x, y, ux, uy, l]); }
/** その向きで走るとして、反対側の線が右だけにある長さ、左だけにある長さ */
function side(l) {
  let r = 0, f = 0;
  for (const [x, y, ux, uy, m] of pts(l)) {
    let R = false, F = false; const cx = Math.floor(x / CELL), cy = Math.floor(y / CELL);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const [X, Y, vx, vy, o] of cells.get(`${cx + a},${cy + b}`) ?? []) { if (o === l || Math.abs(ux * vx + uy * vy) < 0.94 || !o.ks.some((k) => l.ks.includes(k))) continue; const dx = X - x, dy = Y - y, al = dx * ux + dy * uy, c = ux * dy - uy * dx; if (Math.abs(al) > 8 || Math.abs(c) < 4 || Math.abs(c) > 45) continue; if (c < 0) R = true; else F = true; }
    if (R !== F) R ? (r += m) : (f += m);
  }
  return [r, f];
}
// OpenStreetMap の一方通行の向き（別の証拠）と、規制データの向き
const gz = (f) => JSON.parse(zlib.gunzipSync(fs.readFileSync(f))), ptsOf = (l) => [N.get(l.from), ...(l.shape ?? []), N.get(l.to)];
const voteOsm = osmOneways(gz(F('osmroads.json.gz')), index.origin), osmSide = (l) => voteOsm(ptsOf(l), l.ks[0][0] === 'x' ? 8 : 12);
const jar = FIXED[process.env.REGION ?? 'shutoken'], voteJar = jar ? jarticOneways(decodeCompactJartic(gz(F(`jartic-${jar}.json.gz`))), index.origin) : null;
// 同じ番号の一方通行の、ちょうど 2 本がつながる点でつないだひと続き
const at = new Map(); for (const l of L.values()) for (const d of [l.from, l.to]) (at.get(d) ?? at.set(d, []).get(d)).push(l);
const next = (l, n) => { const o = at.get(n).filter((x) => x !== l && x.ks.some((k) => l.ks.includes(k))); return o.length === 1 && at.get(n).filter((x) => x.ks.some((k) => l.ks.includes(k))).length === 2 ? o[0] : null; };
const STAT = process.argv.includes('--stat'), stat = [], mix = {}, kinds0 = {}, blind = [], conf = [[0, 0], [0, 0], [0, 0]], seen = new Set(), flip = new Set(), rows = []; let all = 0, wrong = 0, R0 = 0, F0 = 0;
for (const s of L.values()) {
  if (seen.has(s)) continue;
  // 番号のない道は、交差点ごとに一方通行の向きが変わることがあるので、1 区間ずつ、OSM の向きだけで決める
  if (s.ks[0][0] === 'x') { const [g, b] = osmSide(s), c = mix[s.ks[0]] ??= [0, 0]; c[0] += g; c[1] += b; if (STAT) { const q = N.get(s.from).slice(2); stat.push([...q.map((v) => +v.toFixed(4)), Math.round(g), Math.round(b)]); } if (b >= s.m * 0.8 && g < s.m * 0.05) { flip.add(s.id); kinds0[s.ks[0]] = (kinds0[s.ks[0]] ?? 0) + s.m; } else if (g + b < s.m * 0.3) blind.push(s); continue; }
  const walk = (n) => { const o = []; let l = s; for (;;) { const x = next(l, n); if (!x || x === s || o.some(([y]) => y === x)) break; const f = x.from === n; o.push([x, f]); l = x; n = f ? x.to : x.from; } return o; };
  const fw = walk(s.to), bk = walk(s.from).filter(([x]) => !fw.some(([y]) => y === x)), ch = [...bk.map(([x, f]) => [x, !f]).reverse(), [s, true], ...fw]; for (const [x] of ch) seen.add(x);
  const dirs = new Set(ch.map(([, d]) => d)), total = ch.reduce((a, [x]) => a + x.m, 0); let e = 0, known = 0, oe = 0, ok2 = 0;
  for (const [x, d] of ch) { const [r, f] = side(x); R0 += r; F0 += f; known += r + f; e += (r - f) * (d ? 1 : -1); const [g, b] = osmSide(x); ok2 += g + b; oe += (g - b) * (d ? 1 : -1); const c = conf[r > f * 3 ? 0 : f > r * 3 ? 1 : 2]; c[0] += g; c[1] += b; }
  const conflict = dirs.size > 1, sg = (v) => (v > 0 ? '右' : '左'), byOsm = ok2 >= total * 0.5 && Math.abs(oe) >= ok2 * 0.8 ? oe > 0 : null, byLeft = known >= total * 0.5 && Math.abs(e) >= known * 0.6 ? e > 0 : null;
  const now = conflict ? null : [...dirs][0], dir = byOsm ?? (conflict ? byLeft : null), bad = dir === null ? [] : ch.filter(([, d]) => d !== dir), what = `${s.ks[0]} 全体 ${Math.round(total)} m・逆 ${Math.round(bad.reduce((a, [x]) => a + x.m, 0))} m・左右 ${Math.round(e)}/${Math.round(known)}・OSM ${Math.round(oe)}/${Math.round(ok2)} ${N.get(s.from).slice(2).reverse().map((v) => v.toFixed(5)).join(',')}`;
  if (conflict) all++;
  if (dir === null) { if (conflict) rows.push(['決められない', what]); continue; }
  if (!bad.length) continue;
  // 側道が並ぶ道（国道 464 号 印西など）では、隣の線が同じ向きの側道のことがあり、左右では決められない。1 km 以上の全部で OSM が逆と言うときだけ、OSM に合わせる
  if (byLeft !== null && byLeft !== dir && !(total >= 1000 && Math.abs(oe) >= total * 0.95)) { rows.push([conflict ? '食い違い（ぶつかる）' : '食い違い', what]); continue; }
  rows.push([conflict ? '直す（ぶつかる）' : byLeft === null ? '直す（OSM だけ）' : '直す（全体）', what]); for (const [x] of bad) flip.add(x.id);
}
// OSM で決められない区間
let byJar = 0; if (voteJar) for (const l of blind) { const [g, b] = voteJar(ptsOf(l), 8, l.time); if (b >= l.m * 0.6 && g < l.m * 0.1) { flip.add(l.id); byJar++; } }
if (voteJar) console.log(`OSM で決められない ${blind.length} 区間のうち、規制データで逆 ${byJar}`);
if (STAT) fs.writeFileSync(`/tmp/v10/stat-${process.env.REGION}.json`, JSON.stringify(stat));
console.log('番号のない道: OSM と [同じ, 逆] m', mix, '逆にする m', kinds0);
const kinds = {}; for (const [k] of rows) kinds[k] = (kinds[k] ?? 0) + 1;
for (const id of flip) if (DONE.has(id)) flip.delete(id);
console.log(`${process.env.REGION ?? 'shutoken'}: 番号の道の一方通行 ${L.size}、反対側の線が右 ${Math.round(R0 / 1000)} km・左 ${Math.round(F0 / 1000)} km。向きを逆にする ${flip.size} 区間・${([...flip].reduce((a, i) => a + L.get(i).m, 0) / 1000).toFixed(1)} km`, kinds);
console.log('OpenStreetMap と [同じ, 逆] km: 右にある線', conf[0].map((v) => +(v / 1000).toFixed(1)), '左', conf[1].map((v) => +(v / 1000).toFixed(1)), '判断なし', conf[2].map((v) => +(v / 1000).toFixed(1)));
if (LIST) for (const r of rows) console.log(r.join(' '));
if (DRY) process.exit(0);
let files = 0, timed = 0;
const swapTime = (l) => { if (l.timeRules) l.timeRules = l.timeRules.map((r) => (r.kind === 'oneway' ? { ...r, allowed: r.allowed === 'f' ? 'r' : 'f' } : r)); };
for (const kind of ['c', 'm']) for (const f of fs.readdirSync(`${DIR}/${kind}`)) {
  const file = `${DIR}/${kind}/${f}`, c = readChunk(file), nd = new Map(c.nodes.map((n) => [n.id, n])); let hit = 0;
  for (const l of c.links) {
    if (flip.has(l.id)) { [l.from, l.to] = [l.to, l.from]; l.shape = [...(l.shape || [])].reverse(); if (Number.isFinite(l.gradePct)) l.gradePct = -l.gradePct + 0; swapTime(l); l.sources = { ...(l.sources ?? {}), oneway: '修正（向きの照合）' }; hit++; }
    // 時間帯の一方通行
    if (voteJar && l.timeRules?.some((r) => r.kind === 'oneway')) { const A = nd.get(l.from), B = nd.get(l.to), [g, b] = voteJar([[A.x, A.y], ...(l.shape ?? []), [B.x, B.y]], 8), want = g > 3 * b ? 'f' : b > 3 * g ? 'r' : null; if (want && l.timeRules.some((r) => r.kind === 'oneway' && r.allowed !== want)) { l.timeRules = l.timeRules.map((r) => (r.kind === 'oneway' ? { ...r, allowed: want } : r)); hit++; timed++; } }
  }
  if (hit) { writeChunk(file, c); files++; }
}
console.log(`書き換えた区画 ${files}・時間帯の一方通行 ${timed}`);
