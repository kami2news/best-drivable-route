// 向きを直したあとに残る、入るだけ・出るだけの点をなくす（DEC-071）。REGION=<id> node --max-old-space-size=11000 tools/fix-direction-ends.mjs [--dry] [--list]
// fix-direction.mjs は区間ごとに向きを決めるので、決められなかった隣の区間や、数 m の切れ端とぶつかることがある。ぶつかった点ごとに、次の順に試し、行き止まりが減るものを選ぶ
//   1. 高速の出入口の点では、直した区間のほうを元の向きに戻す（出口から出られる・入口に入れることを優先する）
//   2. OSM の向きの裏付けが弱い側のひと続き（交差点から交差点まで）の向きを逆にする
//   3. OSM では両方向の道なら、両方向に戻す
// 直した区間には「修正（行き止まり）」と記し、fix-direction.mjs はその区間を触らない。何度流しても同じ結果になる
import fs from 'node:fs';
import zlib from 'node:zlib';
import { readChunk, writeChunk } from './chunk-io.mjs';
import { applyExpressway } from '../prep/expressway.js';
import { osmOneways } from '../prep/osm-dir.js';
import { DIR, F } from './region.mjs';

const DRY = process.argv.includes('--dry'), LIST = process.argv.includes('--list'), MARK = '修正（向きの照合）', DONE = '修正（行き止まり）';
const index = JSON.parse(fs.readFileSync(`${DIR}/index.json`)), gz = (f) => JSON.parse(zlib.gunzipSync(fs.readFileSync(f))), exp = gz(F('expressway.json.gz')), osm = gz(F('osmroads.json.gz'));
const keep = new Set(exp.keep), isHw = (l) => (/^(motorway|expressway)$/.test(l.roadClass) || l.tollRoad) && !keep.has(l.id);
const L = new Map(), N = new Map(), io = new Map();
for (const k of index.chunks) { const c = readChunk(`${DIR}/c/${k}.json.gz`), nd = new Map(c.nodes.map((n) => [n.id, n])); for (const l of c.links) { if (!l.oneway || isHw(l) || L.has(l.id)) continue; L.set(l.id, { id: l.id, from: l.from, to: l.to, m: l.lengthM, shape: l.shape, ref: l.ref ?? l.name ?? l.roadClass, src: l.sources?.oneway, rev: 0, two: 0 }); for (const d of [l.from, l.to]) if (!N.has(d)) { const n = nd.get(d); N.set(d, n); io.set(d, { i: 0, o: 0, hi: 0, ho: 0, ls: [] }); } } }
for (const l of L.values()) { io.get(l.from).o++; io.get(l.to).i++; io.get(l.from).ls.push(l); io.get(l.to).ls.push(l); }
{ const seen = new Set(); for (const k of index.chunks) for (const l of readChunk(`${DIR}/c/${k}.json.gz`).links) { if (l.oneway || isHw(l) || seen.has(l.id)) continue; if (!io.has(l.from) && !io.has(l.to)) continue; seen.add(l.id); for (const d of [l.from, l.to]) { const x = io.get(d); if (x) { x.i++; x.o++; x.two = 1; } } } }
// 高速の差し替え（出入口の道）
{ const nodes = new Map(), links = new Map(); for (const k of index.main) { const c = readChunk(`${DIR}/m/${k}.json.gz`); for (const n of c.nodes) nodes.set(n.id, n); for (const l of c.links) links.set(l.id, l); } const before = new Set(links.keys()); applyExpressway(nodes, links, exp, index.bbox); for (const l of links.values()) if (!before.has(l.id)) { const a = io.get(l.from), b = io.get(l.to); if (a) { a.o++; a.ho++; if (!l.oneway) { a.i++; a.hi++; } } if (b) { b.i++; b.hi++; if (!l.oneway) { b.o++; b.ho++; } } } }
const vote = osmOneways(osm, index.origin), pts = (l) => { const p = [[N.get(l.from).x, N.get(l.from).y], ...(l.shape ?? []), [N.get(l.to).x, N.get(l.to).y]]; return p; }, memo = new Map();
const ev = (l) => memo.get(l.id) ?? memo.set(l.id, vote(pts(l), 8)).get(l.id); // 今の向きと [同じ, 逆]
const both = osmOneways({ meta: osm.meta, ways: osm.ways.filter((w) => !w[5]).map((w) => { const q = [...w]; q[5] = 1; return q; }) }, index.origin), isTwo = (l) => { const t = both(pts(l), 8), o = ev(l); return t[0] + t[1] >= l.m * 0.7 && o[0] + o[1] < l.m * 0.2; };
const bad = (x) => (!x.i || !x.o ? 1 : 0), A = (l) => (l.rev ? l.to : l.from), B = (l) => (l.rev ? l.from : l.to), other = (l, n) => (l.from === n ? l.to : l.from);
/** n から l の側へ、ほかの道と交わらない点をたどったひと続き */
const run = (l, n) => { const o = [l]; let u = other(l, n), c = l; for (let k = 0; k < 40; k++) { const x = io.get(u); if (x.two || x.hi || x.ho || x.ls.length !== 2) break; const nx = x.ls[0] === c ? x.ls[1] : x.ls[0]; if (nx === l || o.includes(nx) || nx.two || (A(nx) === u) === (A(c) === u)) break; o.push(nx); c = nx; u = other(nx, u); } return o; };
const turn = (ls) => { for (const l of ls) { io.get(A(l)).o--; io.get(B(l)).i--; l.rev ^= 1; io.get(A(l)).o++; io.get(B(l)).i++; } };
const ends = (ls) => new Set(ls.flatMap((l) => [l.from, l.to])), count = (s) => { let n = 0; for (const d of s) n += bad(io.get(d)); return n; };
const touched = new Set(); for (const l of L.values()) if (l.src === MARK) { touched.add(l.from); touched.add(l.to); }
const st = { 出入口で戻す: 0, 続きを逆に: 0, 両方向に: 0, 残り: 0 }, total0 = [...touched].filter((d) => bad(io.get(d))).length;
for (let pass = 0; pass < 6; pass++) {
  let did = 0;
  for (const n of [...touched]) {
    const x = io.get(n); if (!bad(x)) continue;
    const opts = [];
    for (const l of x.ls) {
      if (l.two) continue;
      const r = run(l, n), s = ends(r), c0 = count(s), m = r.reduce((a, q) => a + q.m, 0), g = r.reduce((a, q) => a + (ev(q)[q.rev ? 1 : 0]), 0), fixed = r.filter((q) => q.src === MARK).reduce((a, q) => a + q.m, 0);
      turn(r); const gain = c0 - count(s); turn(r);
      const ramp = (x.hi || x.ho) && fixed >= m * 0.5 && m <= 400;
      if (gain > 0 && (ramp || g <= m * 0.35 || m <= 25)) opts.push({ r, s, score: (ramp ? 1000 : 0) + gain * 100 - (100 * g) / m, how: ramp ? '出入口で戻す' : '続きを逆に' });
    }
    if (!opts.length) for (const l of x.ls) if (!l.two && isTwo(l)) opts.push({ two: l, score: 0, how: '両方向に' });
    if (!opts.length) continue;
    const o = opts.sort((a, b) => b.score - a.score)[0]; did++; st[o.how]++;
    if (o.two) { const l = o.two; l.two = 1; for (const d of [l.from, l.to]) { const q = io.get(d); if (A(l) === d) q.i++; else q.o++; q.two = 1; touched.add(d); } } else { turn(o.r); for (const d of o.s) touched.add(d); }
  }
  if (!did) break;
}
const left = [...touched].filter((d) => bad(io.get(d))); st.残り = left.length;
const ch = [...L.values()].filter((l) => l.rev || l.two);
console.log(`${process.env.REGION ?? 'shutoken'}: 向きを直した区間の端で、行き止まり ${total0} → ${left.length}`, st, `変える区間 ${ch.length}（${Math.round(ch.reduce((a, l) => a + l.m, 0))} m）`);
if (LIST) { for (const l of ch) if (io.get(l.from).hi + io.get(l.from).ho + io.get(l.to).hi + io.get(l.to).ho) console.log('出入口', l.id, l.ref, l.m, l.two ? '両方向' : '逆', N.get(l.from).lat.toFixed(5), N.get(l.from).lon.toFixed(5)); for (const d of left) console.log('残り', io.get(d).i ? '出られない' : '入れない', N.get(d).lat.toFixed(5), N.get(d).lon.toFixed(5), io.get(d).hi + io.get(d).ho ? '出入口' : '', io.get(d).ls.map((l) => `${l.ref} ${l.m} ${l.src} ${ev(l).map(Math.round)}`).join(' | ')); }
if (!DRY && ch.length) {
  let files = 0;
  for (const kind of ['c', 'm']) for (const f of fs.readdirSync(`${DIR}/${kind}`)) {
    const file = `${DIR}/${kind}/${f}`, c = readChunk(file); let hit = 0;
    for (const l of c.links) { const q = L.get(l.id); if (!q || !(q.rev || q.two)) continue; hit++; if (q.two) delete l.oneway; if (q.rev) { [l.from, l.to] = [l.to, l.from]; l.shape = [...(l.shape || [])].reverse(); if (Number.isFinite(l.gradePct)) l.gradePct = -l.gradePct + 0; if (l.timeRules) l.timeRules = l.timeRules.map((r) => (r.kind === 'oneway' ? { ...r, allowed: r.allowed === 'f' ? 'r' : 'f' } : r)); } l.sources = { ...(l.sources ?? {}), oneway: DONE }; }
    if (hit) { writeChunk(file, c); files++; }
  }
  console.log(`書き換えた区画 ${files}`);
}
