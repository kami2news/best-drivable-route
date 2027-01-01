// 国道・県道・高速だけで見た行き止まり: 幹線の区間がすべて入る向き（またはすべて出る向き）で、先が住宅地の道しかない点（DEC-075）
// REGION=<id> node --max-old-space-size=9000 tools/main-ends.mjs [--data <前の版の場所>] [--list] [--fix]
// --fix: 向きを直した区間の端に残ったものについて、OSM の向きの裏付けが弱い側のひと続きを逆にする。行き止まりが減るものだけ
import fs from 'node:fs';
import zlib from 'node:zlib';
import { readChunk, writeChunk } from './chunk-io.mjs';
import { applyExpressway } from '../prep/expressway.js';
import { osmOneways } from '../prep/osm-dir.js';
const id = process.env.REGION ?? 'shutoken', i0 = process.argv.indexOf('--data'), root = i0 > 0 ? `${process.argv[i0 + 1]}/` : '', LIST = process.argv.includes('--list');
const scan = (base) => {
  const D = `${base}data/regions/${id}`, index = JSON.parse(fs.readFileSync(`${D}/index.json`)), nodes = new Map(), links = new Map();
  for (const k of index.main) { const c = readChunk(`${D}/m/${k}.json.gz`); for (const n of c.nodes) nodes.set(n.id, n); for (const l of c.links) links.set(l.id, l); }
  applyExpressway(nodes, links, JSON.parse(zlib.gunzipSync(fs.readFileSync(`${base}data/regions/${id}-expressway.json.gz`))), index.bbox);
  const io = new Map(), at = (d) => io.get(d) ?? io.set(d, { i: 0, o: 0, ls: [] }).get(d);
  for (const l of links.values()) { const a = at(l.from), b = at(l.to); a.o++; b.i++; if (!l.oneway) { a.i++; b.o++; } a.ls.push(l); b.ls.push(l); }
  const out = new Map(); for (const [d, x] of io) if (x.ls.length >= 2 && (!x.i || !x.o)) { const n = nodes.get(d); if (n) out.set(`${n.lat.toFixed(5)},${n.lon.toFixed(5)}`, { d, x }); }
  return out;
};
const now = scan(''), old = root ? scan(root) : null, add = old ? [...now].filter(([k]) => !old.has(k)) : [...now];
console.log(`${id}: 幹線だけの行き止まり ${old ? `${old.size} → ` : ''}${now.size}${old ? `、増えた点 ${add.length}` : ''}`);
if (LIST) for (const [k, { x }] of add) console.log(' ', k, x.o ? '入れない' : '出られない', x.ls.map((l) => `${l.id.split('#')[1] ?? l.id} ${l.ref ?? l.name ?? l.roadClass} ${Math.round(l.lengthM)}m ${l.sources?.oneway ?? ''}`).join(' | '));

if (process.argv.includes('--fix')) {
  // FLIP: 行き止まりの数では見つからないが、地図で確かめた区間。大野城出口の先の国道 3 号（北行きの本線。出口は南行きへつなぐ）と、門司 IC 前の県道 25 号（西側の線が北行き）
  const FLIP = { fukuoka: ['46968-12078-i-1887#z8vr23n', '46968-12078-i-1887#26w4lo2', '47148-12213-i-970#aw4mqny', '47148-12213-i-971#19jr0ju', '47148-12213-i-982#1bl1pby'] }[id] ?? [];
  const D = `data/regions/${id}`, gz = (f) => JSON.parse(zlib.gunzipSync(fs.readFileSync(f))), index = JSON.parse(fs.readFileSync(`${D}/index.json`)), exp = gz(`${D}-expressway.json.gz`), osm = gz(`${D}-osmroads.json.gz`), keep = new Set(exp.keep), DONE = '修正（行き止まり）';
  const N = new Map(), links = new Map(); for (const k of index.chunks) { const c = readChunk(`${D}/c/${k}.json.gz`); for (const n of c.nodes) N.set(n.id, n); for (const l of c.links) links.set(l.id, l); }
  const mine = new Set(links.keys()); applyExpressway(N, links, exp, index.bbox);
  const io = new Map(), at = (d) => io.get(d) ?? io.set(d, { i: 0, o: 0, ri: 0, ro: 0, two: 0, ls: [], all: [] }).get(d), R = (l) => /resid|service/.test(l.roadClass), rev = new Map();
  const A = (l) => (rev.get(l.id) ? l.to : l.from), B = (l) => (rev.get(l.id) ? l.from : l.to), add1 = (l, s) => { const a = at(A(l)), b = at(B(l)); if (R(l)) { a.ro += s; b.ri += s; if (!l.oneway) { a.ri += s; b.ro += s; } } else { a.o += s; b.i += s; if (!l.oneway) { a.i += s; b.o += s; } } };
  for (const l of links.values()) { add1(l, 1); for (const d of [l.from, l.to]) if (!R(l)) { at(d).ls.push(l); if (!l.oneway) at(d).two = 1; } }
  const hw = (l) => !mine.has(l.id) || (/^(motorway|expressway)$/.test(l.roadClass) && !keep.has(l.id)), can = (l) => l.oneway && !hw(l), bad = (d) => { const x = io.get(d); return (x.ls.length >= 2 && (!x.i || !x.o) ? 1 : 0) + (!(x.i + x.ri) || !(x.o + x.ro) ? 1 : 0); };
  const vote = osmOneways(osm, index.origin), memo = new Map(), ev = (l) => memo.get(l.id) ?? memo.set(l.id, vote([[N.get(l.from).x, N.get(l.from).y], ...(l.shape ?? []), [N.get(l.to).x, N.get(l.to).y]], 8)).get(l.id);
  const run = (l, n) => { const o = [l]; let u = l.from === n ? l.to : l.from, c = l; for (let k = 0; k < 40; k++) { const x = io.get(u); if (x.two || x.ls.length !== 2) break; const nx = x.ls[0] === c ? x.ls[1] : x.ls[0]; if (!can(nx) || o.includes(nx) || (A(nx) === u) === (A(c) === u)) break; o.push(nx); c = nx; u = nx.from === u ? nx.to : nx.from; } return o; };
  const turn = (ls) => { for (const l of ls) { add1(l, -1); rev.set(l.id, !rev.get(l.id)); add1(l, 1); } };
  turn(FLIP.map((i) => links.get(i)).filter((l) => l && l.sources?.oneway !== '修正（行き止まり・確認）'));
  const left = []; let did = 0;
  for (let pass = 0; pass < 4; pass++) { let k = 0; left.length = 0;
    for (const [d, x] of io) { if (x.ls.length < 2 || (x.i && x.o) || !x.ls.some((l) => /^修正/.test(l.sources?.oneway ?? ''))) continue;
      const opts = []; for (const l of x.ls) { if (!can(l) || FLIP.includes(l.id)) continue; const r = run(l, d), e = new Set(r.flatMap((q) => [q.from, q.to])), c = () => [...e].reduce((a, q) => a + bad(q), 0), m = r.reduce((a, q) => a + q.lengthM, 0), g = r.reduce((a, q) => a + ev(q)[rev.get(q.id) ? 1 : 0] - ev(q)[rev.get(q.id) ? 0 : 1], 0), c0 = c(); turn(r); const gain = c0 - c(); turn(r); if (gain > 0 && (g <= m * 0.35 || m <= 25)) opts.push({ r, s: gain * 100 - (100 * g) / m - m / 20 }); }
      if (!opts.length) { left.push(d); continue; } turn(opts.sort((a, b) => b.s - a.s)[0].r); k++; }
    did += k; if (!k) break; }
  const ch = [...rev].filter(([, v]) => v).map(([i]) => links.get(i));
  console.log(`${id}: 直した点 ${did}、残り ${left.length}、逆にする区間 ${ch.length}（${Math.round(ch.reduce((a, l) => a + l.lengthM, 0))} m）`);
  if (LIST) for (const l of ch) console.log('  逆', l.id, l.ref ?? l.name, Math.round(l.lengthM), 'm', ev(l).map(Math.round).join('/'));
  const S = new Set(ch.map((l) => l.id));
  if (S.size) for (const kind of ['c', 'm']) for (const f of fs.readdirSync(`${D}/${kind}`)) { const file = `${D}/${kind}/${f}`, c = readChunk(file); let hit = 0;
    for (const l of c.links) { if (!S.has(l.id)) continue; hit++; [l.from, l.to] = [l.to, l.from]; l.shape = [...(l.shape || [])].reverse(); if (Number.isFinite(l.gradePct)) l.gradePct = -l.gradePct + 0; if (l.timeRules) l.timeRules = l.timeRules.map((r) => (r.kind === 'oneway' ? { ...r, allowed: r.allowed === 'f' ? 'r' : 'f' } : r)); l.sources = { ...(l.sources ?? {}), oneway: FLIP.includes(l.id) ? '修正（行き止まり・確認）' : DONE }; }
    if (hit) writeChunk(file, c); }
}
