// 上下の線に分かれた国道・県道で、一方通行の印がなく両方向に走れることになっている線を、一方通行にする（DEC-084）。REGION=<id> node --max-old-space-size=8000 tools/fix-divided.mjs [--dry] [--out x.json]
// 中央分離帯のある道は、一方通行の規制がなくても片側にしか走れない。規制データ（JARTIC）には載らないので、印が抜けていた
//   条件（すべて）: 区間の 85 % 以上が、OpenStreetMap の一方通行の線だけに 7 m 以内で重なる・両方向の線とは重ならない・
//                   区間の 80 % 以上で、60 m 以内のいちばん近い反対向きの線（OSM）の上にも、反対向きに走る国道・県道の別の線がある
//                   （1 本の中心線のまま描かれた高架などを、片側の線と取り違えないため）
//   一方通行にすると行き止まり（入るだけ・出るだけ）が増える区間は、もとに戻す。何度流しても同じ結果になる
import fs from 'node:fs';
import zlib from 'node:zlib';
import { readChunk, writeChunk } from './chunk-io.mjs';
import { applyExpressway } from '../prep/expressway.js';
import { DIR, F, ID } from './region.mjs';

const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; }, gz = (f) => JSON.parse(zlib.gunzipSync(fs.readFileSync(f)));
// --check: 規制データで一方通行と分かっている区間に同じ条件を当てて、向きが合うかを数える
const MARK = '修正（上下の線）'; // この道具が付けた印。流し直すときは、いったん両方向とみて決め直す
const CHECK = process.argv.includes('--check');
const O = JSON.parse(fs.readFileSync(`${DIR}/index.json`)).origin, mx = 111320 * Math.cos((O[1] * Math.PI) / 180), my = 111320, C = 30;
const exp = gz(F('expressway.json.gz')), keep = new Set(Object.values(exp.keep ?? {}).flat().map(String)), gone = new Set((fs.existsSync(F('gone.json')) ? JSON.stringify(JSON.parse(fs.readFileSync(F('gone.json')))).match(/"[^"]*#[^"]*"/g) ?? [] : []).map((s) => s.slice(1, -1)));
const grid = () => { const g = new Map(); return { g, put: (s) => { let last = ''; for (let d = 0; ; d += 20) { const t = Math.min(d, s.m), k = `${Math.floor((s.u[0] + s.c[0] * t) / C)},${Math.floor((s.u[1] + s.c[1] * t) / C)}`; if (k !== last) { (g.get(k) ?? g.set(k, []).get(k)).push(s); last = k; } if (d >= s.m) break; } }, *near(q, n = 1) { for (let a = -n; a <= n; a++) for (let b = -n; b <= n; b++) yield* g.get(`${Math.floor(q[0] / C) + a},${Math.floor(q[1] / C) + b}`) ?? []; } }; };
const segs = (p, x) => { const o = []; for (let i = 1; i < p.length; i++) { const u = p[i - 1], v = p[i], m = Math.hypot(v[0] - u[0], v[1] - u[1]); if (m > 0.5) o.push({ u, m, c: [(v[0] - u[0]) / m, (v[1] - u[1]) / m], ...x }); } return o; };
const off = (s, q) => { const t = (q[0] - s.u[0]) * s.c[0] + (q[1] - s.u[1]) * s.c[1], e = Math.max(0, Math.min(s.m, t)); return [Math.hypot(s.u[0] + s.c[0] * e - q[0], s.u[1] + s.c[1] * e - q[1]), t]; };

const osm = gz(F('osmroads.json.gz')), [L0, A0] = osm.meta.base, K = osm.meta.scale, OG = grid();
for (const w of osm.ways) { if (w[7] || /^motorway/.test(w[0])) continue; const p = []; let x = 0, y = 0; for (let k = 0; k < w[9].length; k += 2) { x += w[9][k]; y += w[9][k + 1]; p.push([(L0 + x / K - O[0]) * mx, (A0 + y / K - O[1]) * my]); } for (const s of segs(p, { dir: w[5] > 0 ? 1 : w[5] < 0 ? -1 : 0 })) OG.put(s); }

const N = new Map(), all = new Map(), ov = new Map(), out = new Map(), inn = new Map(), add = (m, k, v) => (m.get(k) ?? m.set(k, []).get(k)).push(v);
for (const f of fs.readdirSync(`${DIR}/c`)) { const c = readChunk(`${DIR}/c/${f}`); for (const n of c.nodes) N.set(n.id, [n.x, n.y]); for (const l of c.links) { if (all.has(l.id) || gone.has(l.id) || l.noMotor || ((/^(motorway|expressway)$/.test(l.roadClass) || l.tollRoad) && !keep.has(l.id))) continue; const main = /^(national|prefectural)$/.test(l.roadClass); all.set(l.id, main ? { id: l.id, from: l.from, to: l.to, one: !!l.oneway && l.sources?.oneway !== MARK, main, m: l.lengthM, shape: l.shape, ref: l.ref, name: l.name, timed: !!l.timeRules?.some((r) => r.kind === 'oneway') } : { from: l.from, to: l.to, one: !!l.oneway && l.sources?.oneway !== MARK }); } }
for (const [id, l] of all) { add(out, l.from, id); add(inn, l.to, id); if (!l.one) { add(out, l.to, id); add(inn, l.from, id); } }
// 高速と足した道（差し替えのファイル）は、行き止まりを数えるときだけ使う
{ const nodes = new Map([...N].map(([id, [x, y]]) => [id, { id, x, y, lon: O[0] + x / mx, lat: O[1] + y / my }])), links = new Map(); applyExpressway(nodes, links, exp, [O[0] - 5, O[1] - 5, O[0] + 5, O[1] + 5]); for (const l of links.values()) { if (all.has(l.id) || String(l.id).includes('~')) continue; if (/^(national|prefectural)$/.test(l.roadClass)) ov.set(l.id, { id: l.id, from: l.from, to: l.to, one: !!l.oneway, m: l.lengthM }); add(out, l.from, l.id); add(inn, l.to, l.id); if (!l.oneway) { add(out, l.to, l.id); add(inn, l.from, l.id); } } }
const P = (l) => N.has(l.from) && N.has(l.to) ? [N.get(l.from), ...(l.shape ?? []), N.get(l.to)] : null, samples = (l) => segs(P(l) ?? []).flatMap((s) => { const n = Math.max(1, Math.round(s.m / 10)); return Array.from({ length: n }, (_, i) => ({ q: [s.u[0] + (s.c[0] * s.m * (i + 0.5)) / n, s.u[1] + (s.c[1] * s.m * (i + 0.5)) / n], c: s.c, w: s.m / n })); });
// 1. OpenStreetMap の一方通行の線だけに重なる向き
const mains = [...all.values()].filter((l) => l.main), MG = grid();
for (const l of mains) {
  const S = samples(l); let T = 0, go = 0, back = 0, two = 0;
  if (!l.one || CHECK) { for (const { q, c, w } of S) { T += w; let b = null, t2 = false; for (const s of OG.near(q)) { const d = s.c[0] * c[0] + s.c[1] * c[1]; if (Math.abs(d) < 0.9) continue; const [e] = off(s, q); if (e > 7) continue; if (!s.dir) t2 = true; else if (!b || e < b[0]) b = [e, Math.sign(d) * s.dir]; } if (t2) two += w; else if (b) b[1] > 0 ? (go += w) : (back += w); } l.dir = T && two === 0 ? (go >= T * 0.85 ? 1 : back >= T * 0.85 ? -1 : 0) : 0; if (l.one) { l.osm = l.dir; l.dir = 1; } } else l.dir = 1;
  if (l.dir) for (const s of segs(P(l) ?? [], { l })) MG.put(s);
}
// 2. 反対向きの線が並ぶか
const SKIP = JSON.parse(fs.readFileSync('data/eval/divided-skip.json')).skip.filter((k) => k[0] === ID).map((k) => [(k[2] - O[0]) * mx, (k[1] - O[1]) * my, k[3]]), skip = (S) => { const q = S[S.length >> 1]?.q; return !!q && SKIP.some(([x, y, r]) => Math.hypot(q[0] - x, q[1] - y) < r); };
const turn = new Map(), agree = [0, 0];
for (const l of mains) { if (!l.dir || l.m < 5 || l.timed || (l.one && !l.osm)) continue; let T = 0, M = 0; for (const { q, c, w } of samples(l)) { T += w; let o = null; for (const s of OG.near(q, 2)) { const e = (s.c[0] * c[0] + s.c[1] * c[1]) * l.dir; if (Math.abs(e) < 0.9 || !s.dir || e * s.dir > 0) continue; const [d, t] = off(s, q); if (d < 60 && t > -5 && t < s.m + 5 && (!o || d < o[0])) { const v = Math.max(0, Math.min(s.m, t)); o = [d, [s.u[0] + s.c[0] * v, s.u[1] + s.c[1] * v]]; } }
    if (o) for (const s of MG.near(o[1])) { if (s.l === l || (s.c[0] * c[0] + s.c[1] * c[1]) * l.dir * s.l.dir > -0.9) continue; if (off(s, o[1])[0] > 9 || off(s, q)[0] < 5) continue; M += w; break; } } if (M < T * 0.8) continue; if (l.one) agree[l.osm > 0 ? 0 : 1] += l.m / 1000; else if (!skip(samples(l))) turn.set(l.id, l.dir); }
const first = turn.size; if (CHECK) console.log(`${ID}: 規制データで一方通行と分かっている区間で、同じ条件の向きが [合う, 逆] km`, agree.map((v) => +v.toFixed(1)));
// 3. 行き止まりが増える区間は戻す
const dir = (l) => turn.get(l.id) ?? 0, can = (l, n, o) => { const d = l.one ? 1 : dir(l); return !d || (o ? (d > 0 ? l.from : l.to) === n : (d > 0 ? l.to : l.from) === n); };
const dead = (n) => { const E = [...new Set([...(out.get(n) ?? []), ...(inn.get(n) ?? [])])]; if (E.length < 2) return false; let o = new Set(), i = new Set(); for (const id of E) { const l = all.get(id); if (!l) { if (out.get(n)?.includes(id)) o.add(id); if (inn.get(n)?.includes(id)) i.add(id); continue; } if (can(l, n, true)) o.add(id); if (can(l, n, false)) i.add(id); } return !o.size || !i.size || (o.size === 1 && i.size === 1 && [...o][0] === [...i][0]); };
const before = new Set(); { const keepT = new Map(turn); turn.clear(); for (const id of keepT.keys()) for (const n of [all.get(id).from, all.get(id).to]) if (dead(n)) before.add(n); for (const [k, v] of keepT) turn.set(k, v); }
let back = 0; for (;;) { const bad = []; for (const id of turn.keys()) { const l = all.get(id); if ([l.from, l.to].some((n) => !before.has(n) && dead(n))) bad.push(id); } if (!bad.length) break; for (const id of bad) turn.delete(id); back += bad.length; }
// 4. 上下が 1 本にまとまった道の途中の短い線: 先の両方向の道へ（または、そこから）続けて走れなくなり、80 m 以内に反対向きの線の合流もないものは戻す
const mainAt = new Map(); for (const l of [...mains, ...ov.values()]) for (const n of [l.from, l.to]) (mainAt.get(n) ?? mainAt.set(n, []).get(n)).push(l);
const two = (l) => !l.one && !turn.has(l.id), other = (l, n) => (l.from === n ? l.to : l.from);
/** n から両方向の線 u へ進む（go）、または u から n に着いて先へ進む（!go）流れが、u 自身のほかにあるか。80 m 先までの合流も見る */
const flows = (u, n, go) => { const q = [[n, u, 0]], seen = new Set([n]); while (q.length) { const [x, via, d] = q.pop(); for (const l of mainAt.get(x) ?? []) { if (l === via && x === n) continue; if (x === n && l !== u && can(l, n, !go)) return true; if (x !== n && l !== via && !two(l) && can(l, x, !go)) return true; } if (d > 80) continue; for (const l of x === n ? [u] : mainAt.get(x) ?? []) { if (!two(l)) continue; const y = other(l, x); if (!seen.has(y)) { seen.add(y); q.push([y, l, d + l.m]); } } } return false; };
let stub = 0; for (;;) { const bad = new Set(); for (const id of turn.keys()) { const l = all.get(id); for (const n of [l.from, l.to]) for (const u of mainAt.get(n)) if (u !== l && two(u) && (!flows(u, n, true) || !flows(u, n, false))) bad.add(id); } if (!bad.size) break; for (const id of bad) turn.delete(id); stub += bad.size; }
// 5. 両端とも両方向の国道・県道に続く、100 m 未満のひと続きは戻す（1 本で描かれた橋の途中の 8 m だけが一方通行になり、反対向きに通れなくなった所があった）
let bits = 0; { const seen = new Set(), ends = (l) => [l.from, l.to]; for (const id of [...turn.keys()]) { if (seen.has(id)) continue; const run = [id], q = [id]; seen.add(id); while (q.length) for (const n of ends(all.get(q.pop()))) for (const o of mainAt.get(n)) if (turn.has(o.id) && !seen.has(o.id)) { seen.add(o.id); run.push(o.id); q.push(o.id); } const L = run.reduce((a, i) => a + all.get(i).m, 0); if (L >= 100) continue; const touch = new Set(run.flatMap((i) => ends(all.get(i))).filter((n) => mainAt.get(n).some((o) => two(o)))); if (touch.size >= 2) { for (const i of run) turn.delete(i); bits += run.length; } } }
const km = [...turn.keys()].reduce((a, i) => a + all.get(i).m, 0) / 1000;
console.log(`${ID}: 上下に分かれた道で、両方向に走れた線 ${first}、行き止まりになるので戻した ${back}、まとまった道の途中なので戻した ${stub}、短いひと続きなので戻した ${bits}、一方通行にする ${turn.size}（${km.toFixed(1)} km）`);
if (arg('--out')) fs.writeFileSync(arg('--out'), JSON.stringify([...turn].map(([i, d]) => { const l = all.get(i), S = samples(l), q = S[S.length >> 1].q; return { id: i, d, m: Math.round(l.m), ref: l.ref, name: l.name, at: [+(O[1] + q[1] / my).toFixed(5), +(O[0] + q[0] / mx).toFixed(5)] }; })));
if (process.argv.includes('--dry')) process.exit(0);
let files = 0;
for (const kind of ['c', 'm']) for (const f of fs.readdirSync(`${DIR}/${kind}`)) { const file = `${DIR}/${kind}/${f}`, c = readChunk(file); let hit = 0;
  for (const l of c.links) { const d = turn.get(l.id), had = l.oneway && l.sources?.oneway === MARK; if (had && !d) { hit++; delete l.oneway; l.sources = { ...l.sources }; delete l.sources.oneway; continue; } if (!d || (l.oneway && !had) || (had && d > 0)) continue; hit++; l.oneway = true; l.sources = { ...(l.sources ?? {}), oneway: MARK }; if (d < 0) { [l.from, l.to] = [l.to, l.from]; l.shape = [...(l.shape || [])].reverse(); if (Number.isFinite(l.gradePct)) l.gradePct = -l.gradePct + 0; if (l.timeRules) l.timeRules = l.timeRules.map((r) => (r.allowed === 'f' ? { ...r, allowed: 'r' } : r.allowed === 'r' ? { ...r, allowed: 'f' } : r)); } }
  if (hit) { writeChunk(file, c); files++; } }
console.log(`書き換えた区画 ${files}`);
