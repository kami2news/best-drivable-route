// 新しい道と元の道のあいだに残った抜けをつなぐ（DEC-057）。使い方: REGION=<地域> node --max-old-space-size=8000 tools/fix-new-joins.mjs [--dry]
// tools/gen-expressway.mjs の後に流す（差し替えデータの終わりに区間を足すだけ。gen-expressway を流し直したら、これも流し直す）。何度流しても同じ結果になる
// 新しい道（DEC-034）は「近くに道路中心線がない所」だけを足すので、旧道が 20〜40 m そばを通るつなぎ目が抜けることがある
// （例: 三重県伊賀市の国道422号 三田坂バイパス 263 m。ここで国道が切れ、6 km の区間が 10 km の大回りになっていた）。
// 同じ番号の道の端どうしが、同じ番号の OpenStreetMap の道でつながっていて（30〜600 m）、今の道路網では近くを通ってつながらず（番号のない細い旧道でだけつながる所も含む）、
// 間の道の半分より多くが今の道路網の同じ番号の道から 12 m より離れているときだけ、OpenStreetMap の線で足す
// 新しい道の端から 250 m 以内に同じ番号の道があり、大回りしないと行けない所（数 m のすき間や、元の道の途中へ付く所）も足す（DEC-080）
import fs from 'node:fs';
import zlib from 'node:zlib';
import { readChunk } from './chunk-io.mjs';
import { applyExpressway } from '../prep/expressway.js';
import { DIR, F } from './region.mjs';

const DRY = process.argv.includes('--dry'), LIM = { minM: 30, maxM: 600, snapM: 25, newSnapM: 50, apartM: 12, share: 0.5, bareNew: 0.3, gapM: 250 };
const gz = (f) => JSON.parse(zlib.gunzipSync(fs.readFileSync(f)));
const index = JSON.parse(fs.readFileSync(`${DIR}/index.json`)), OUT = F('expressway.json.gz'), hw = gz(OUT), osm = gz(F('osmroads.json.gz'));
const [ox, oy] = index.origin, mx = 111320 * Math.cos((oy * Math.PI) / 180), my = 111320, [L0, A0] = osm.meta.base, K = osm.meta.scale;
const nums = (l) => [...`${l.ref ?? ''}`.matchAll(/(国道|[都道府県]道)(\d+)号/g)].map((m) => (m[1] === '国道' ? 'n' : 'p') + m[2]);
const highway = (l) => l.roadClass === 'expressway' || l.roadClass === 'motorway';

// ---- 今の道路網（幹線だけの区画＋差し替え）
const nodes = new Map(), links = new Map();
for (const k of index.main) { const c = readChunk(`${DIR}/m/${k}.json.gz`); for (const n of c.nodes) if (!nodes.has(n.id)) nodes.set(n.id, n); for (const l of c.links) links.set(l.id, l); }
applyExpressway(nodes, links, hw, [0, 0, 999, 999]);
const put = (m, k, v) => (m.get(k) ?? m.set(k, []).get(k)).push(v);
const at = new Map(), out = new Map(), cells = new Map(), C = 12;
const arc = (l) => { put(out, l.from, [l.to, l.lengthM, l]); if (!l.oneway) put(out, l.to, [l.from, l.lengthM, l]); };
for (const l of links.values()) {
  if (highway(l) || l.noMotor) continue; // noMotor: 車が通れない印の付いた道（DEC-081）
  arc(l);
  const a = nodes.get(l.from), b = nodes.get(l.to), p = [[a.x, a.y], ...(l.shape ?? []), [b.x, b.y]];
  for (const q of [...nums(l), '*']) { // * は番号に関係なく全部の道
    if (q !== '*') for (const id of [l.from, l.to]) put(at, `${id}|${q}`, l);
    const s = cells.get(q) ?? cells.set(q, new Set()).get(q);
    for (let i = 1; i < p.length; i++) { const m = Math.max(1, Math.ceil(Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]) / 6)); for (let k = 0; k <= m; k++) s.add(`${Math.floor((p[i - 1][0] + ((p[i][0] - p[i - 1][0]) * k) / m) / C)},${Math.floor((p[i - 1][1] + ((p[i][1] - p[i - 1][1]) * k) / m) / C)}`); }
  }
}
const covered = (q, x, y) => { const s = cells.get(q); for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (s.has(`${Math.floor(x / C) + a},${Math.floor(y / C) + b}`)) return true; return false; };
/** from から max 以内の、つながる先までの距離 */
const spread = (g, from, max) => { const D = new Map([[from, 0]]), h = [[0, from]], via = new Map(); while (h.length) { let i = 0; for (let j = 1; j < h.length; j++) if (h[j][0] < h[i][0]) i = j; const [d, n] = h.splice(i, 1)[0]; if (d > D.get(n)) continue; for (const [t, m, w] of g.get(n) ?? []) if (d + m <= max && d + m < (D.get(t) ?? Infinity)) { D.set(t, d + m); via.set(t, [n, w]); h.push([d + m, t]); } } return { D, via }; };

// ---- OpenStreetMap の、番号ごとの線のつながり（一方通行の向きつき）
const graphs = new Map();
// 車が通れない印の付いた道（data/eval/noaccess-<id>.json）は、つなぐ道筋に使わない（DEC-081）
const banPts = new Set(JSON.parse(fs.readFileSync(`data/eval/noaccess-${process.env.REGION ?? 'shutoken'}.json`)).ways.flatMap((w) => w.geom.map(([x, y]) => `${Math.round(x * 2e4)},${Math.round(y * 2e4)}`)));
const isBan = (c) => { let x = 0, y = 0, n = 0; for (let k = 0; k < c.length; k += 2) { x += c[k]; y += c[k + 1]; const u = Math.round((L0 + x / K) * 2e4), v = Math.round((A0 + y / K) * 2e4); let hit = false; for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) hit ||= banPts.has(`${u + a},${v + b}`); if (hit) n++; } return n >= (c.length / 2) * 0.8; };
for (const w of osm.ways) {
  if (!w[1] || !/^(trunk|primary|secondary)(_link)?$/.test(w[0])) continue;
  const c = w.at(-1), one = w[5] ?? 0;
  if (isBan(c)) continue;
  for (const q of String(w[1]).split(/[;,]/).map((s) => s.trim()).filter((s) => /^\d+$/.test(s)).map((s) => (/^trunk/.test(w[0]) ? 'n' : 'p') + s)) {
    const g = graphs.get(q) ?? graphs.set(q, new Map()).get(q);
    let x = 0, y = 0, prev = null;
    const step = (px, py) => { const id = `${px},${py}`; if (!g.has(id)) g.set(id, []); if (prev && prev[0] !== id) { const m = Math.hypot(((px - prev[1]) / K) * mx, ((py - prev[2]) / K) * my); if (one >= 0) g.get(prev[0]).push([id, m, w]); if (one <= 0) g.get(id).push([prev[0], m, w]); } prev = [id, px, py]; };
    for (let k = 0; k < c.length; k += 2) { // まっすぐなトンネルなどは点が離れているので、20 m ごとに点を足す（道の途中にある端も見つけるため）
      const x0 = x, y0 = y;
      x += c[k]; y += c[k + 1];
      if (prev) { const n = Math.ceil(Math.hypot(((x - x0) / K) * mx, ((y - y0) / K) * my) / 20); for (let i = 1; i < n; i++) step(Math.round(x0 + ((x - x0) * i) / n), Math.round(y0 + ((y - y0) * i) / n)); }
      step(x, y);
    }
  }
}
const XY = (id) => { const [x, y] = id.split(',').map(Number); return [(L0 + x / K - ox) * mx, (A0 + y / K - oy) * my]; };

// ---- 端どうしの組
const ends = new Map();
for (const [k, ls] of at) if (ls.length === 1) { const [id, q] = k.split('|'); put(ends, q, { n: nodes.get(id), l: ls[0] }); }
const cand = [];
for (const [q, es] of ends) {
  const g = graphs.get(q);
  if (!g || es.length < 2) continue;
  const pts = [...g.keys()].map((id) => [id, ...XY(id)]);
  for (const e of es) { let bd = e.l.newRoad ? LIM.newSnapM : LIM.snapM; for (const [id, x, y] of pts) { const d = Math.hypot(x - e.n.x, y - e.n.y); if (d < bd) { bd = d; e.o = id; } } }
  for (const a of es) {
    if (!a.o || (a.l.oneway && a.l.to !== a.n.id)) continue; // a から出ていく向きに走れる端だけ
    const { D, via } = spread(g, a.o, LIM.maxM);
    for (const b of es) {
      if (b === a || !b.o || b.n === a.n || b.l === a.l || (b.l.oneway && b.l.from !== b.n.id) || !(D.get(b.o) >= LIM.minM)) continue;
      if (Math.hypot(a.n.x - b.n.x, a.n.y - b.n.y) < 0.6 * D.get(b.o)) continue; // 上りの終わりから下りの始まりへ回り込む組
      const path = [b.o], ways = [];
      for (let x = b.o; x !== a.o; x = via.get(x)[0]) { path.push(via.get(x)[0]); ways.push(via.get(x)[1]); }
      path.reverse();
      let n = 0, miss = 0, bare = 0;
      for (let i = 1; i < path.length; i++) { const p = XY(path[i - 1]), r = XY(path[i]), m = Math.max(1, Math.round(Math.hypot(r[0] - p[0], r[1] - p[1]) / 10)); for (let k = 0; k < m; k++) { const x = p[0] + ((r[0] - p[0]) * (k + 0.5)) / m, y = p[1] + ((r[1] - p[1]) * (k + 0.5)) / m; n++; if (!covered(q, x, y)) miss++; if (!covered('*', x, y)) bare++; } }
      if (miss / n > LIM.share) cand.push({ q, a, b, m: D.get(b.o), path, ways, bare: bare / n, one: ways.some((w) => w[5]) });
    }
  }
}
// ---- 短いものから足す。今の網（と、足した区間）で近くを通って行ける組は飛ばす
const add = [], used = new Set();
for (const c of cand.sort((x, y) => x.m - y.m)) {
  const s = spread(out, c.a.n.id, c.m * 1.5 + 200);
  if (s.D.has(c.b.n.id)) {
    // 2 車線の新しい道があるのに、番号のない細い旧道でだけつながっている所は、どの道とも重ならないときに足す（国道422号 三田坂トンネルの北の出口）
    let old = 0, all = 0;
    for (let x = c.b.n.id; x !== c.a.n.id; x = s.via.get(x)[0]) { const l = s.via.get(x)[1]; all += l.lengthM; if (!nums(l).length && (/^旧/.test(l.name ?? '') || (l.widthRange?.maxM ?? 99) <= 5.5)) old += l.lengthM; }
    if (old < all * 0.7 || c.bare <= (c.a.l.newRoad || c.b.l.newRoad ? LIM.bareNew : LIM.share) || !c.ways.every((w) => +w[3] >= 2)) continue;
    c.old = true;
  }
  const k = [c.a.n.id, c.b.n.id].sort().join('|');
  if (used.has(k) || [c.a, c.b].some((e) => used.has(`${e.n.id}|${c.q}|${c.one ? (e === c.a ? 'o' : 'i') : ''}`))) continue;
  used.add(k); for (const e of [c.a, c.b]) used.add(`${e.n.id}|${c.q}|${c.one ? (e === c.a ? 'o' : 'i') : ''}`);
  arc({ from: c.a.n.id, to: c.b.n.id, lengthM: c.m, oneway: c.one, ref: c.a.l.ref });
  add.push(c);
}
// ---- 新しい道の端の、短いすき間（DEC-080）。同じ番号の道の途中の点ともつなぐ。OpenStreetMap で続いていて、向きがそろい、今の網では大回りになる所だけ
const byQ = new Map();
for (const k of at.keys()) { const [id, q] = k.split('|'); put(byQ, q, id); }
/** 点 n から道 l に沿って 15 m ほど進んだ向き */
const head = (l, n) => { const a = nodes.get(l.from), b = nodes.get(l.to), p = [[a.x, a.y], ...(l.shape ?? []), [b.x, b.y]]; if (l.from !== n.id) p.reverse(); let t = p.at(-1); for (const q of p) if (Math.hypot(q[0] - n.x, q[1] - n.y) >= 15) { t = q; break; } const dx = t[0] - n.x, dy = t[1] - n.y, m = Math.hypot(dx, dy) || 1; return [dx / m, dy / m]; };
// 判定で要確認になった所（data/eval/road-gaps.json）の 100 m 以内では、元の道どうしのすき間も同じ条件でつなぐ（DEC-081）
const flags = JSON.parse(fs.readFileSync('data/eval/road-gaps.json')).points.filter((p) => p[0] === process.env.REGION).map(([, q, la, lo]) => [q, (lo - ox) * mx, (la - oy) * my]);
const flagged = (q, ...ns) => flags.some(([f, x, y]) => f === q && ns.some((n) => Math.hypot(n.x - x, n.y - y) < 100));
let shorts = 0; const pairs = [];
for (const [q, es] of ends) {
  const g = graphs.get(q); if (!g) continue;
  const pts = [...g.keys()].map((id) => [id, ...XY(id)]);
  const snap = (n, max) => { let bd = max, r = null; for (const [id, x, y] of pts) { const d = Math.hypot(x - n.x, y - n.y); if (d < bd) { bd = d; r = id; } } return r; };
  for (const e of es) {
    const old = !e.l.newRoad; if (old && !flags.some((f) => f[0] === q && Math.hypot(e.n.x - f[1], e.n.y - f[2]) < 360)) continue;
    const eo = snap(e.n, old ? LIM.snapM : LIM.newSnapM), h = head(e.l, e.n); if (!eo) continue;
    const near = byQ.get(q).map((id) => nodes.get(id)).map((n) => ({ n, d: Math.hypot(n.x - e.n.x, n.y - e.n.y) })).filter((b) => b.d >= 2 && b.d <= LIM.gapM && b.n.id !== e.l.from && b.n.id !== e.l.to)
      .filter((b) => (h[0] * (b.n.x - e.n.x) + h[1] * (b.n.y - e.n.y)) / b.d < 0).sort((x, y) => x.d - y.d);
    for (const dir of ['out', 'in']) { // e から出ていく向き・e へ入ってくる向き
      if (e.l.oneway && (e.l.to === e.n.id) !== (dir === 'out')) continue;
      for (const b of near) {
        // 続く道が、e から離れる向きへ走れること
        const go = at.get(`${b.n.id}|${q}`).filter((l) => !l.oneway || (l.from === b.n.id) === (dir === 'out')).filter((l) => { const v = head(l, b.n); return (v[0] * (b.n.x - e.n.x) + v[1] * (b.n.y - e.n.y)) / b.d > -0.2; });
        if (!go.length) continue;
        if (old && !flagged(q, e.n, b.n)) continue;
        const bo = snap(b.n, LIM.snapM); if (!bo) continue;
        const [f, t, fo, to] = dir === 'out' ? [e.n, b.n, eo, bo] : [b.n, e.n, bo, eo];
        if (spread(out, f.id, b.d * 2 + 60).D.has(t.id)) break; // もうつながっている
        const sp = spread(g, fo, b.d * 1.8 + 40); if (fo !== to && !sp.D.has(to)) continue;
        const path = []; if (b.d > 30 && fo !== to) { path.push(to); for (let x = to; x !== fo; x = sp.via.get(x)[0]) path.push(sp.via.get(x)[0]); path.reverse(); }
        const w = g.get(eo)?.[0]?.[2] ?? g.get(bo)?.[0]?.[2]; if (!w) continue;
        const both = !e.l.oneway && go.some((l) => !l.oneway) && !w[5];
        // 上りと下りの端が数 m で並ぶ所を、両方向に 1 本ずつでつなぐと U ターンの道になる
        if (old && !both && pairs.includes(`${t.id}|${f.id}`)) { add.splice(add.findIndex((c) => c.short && c.a.n === t && c.b.n === f), 1); shorts--; break; }
        pairs.push(`${f.id}|${t.id}`);
        arc({ from: f.id, to: t.id, lengthM: b.d, oneway: !both, ref: e.l.ref }); shorts++;
        const A = { n: f, l: dir === 'out' ? e.l : go[0], o: fo }, B = { n: t, l: dir === 'out' ? go[0] : e.l, o: to };
        add.push({ q, a: A, b: B, m: Math.max(b.d, sp.D.get(to) ?? 0), path, ways: [w], one: !both, short: true });
        break;
      }
    }
  }
}
/** 線の形から、まっすぐな途中の点（ずれ 1 m まで）を外す。両端は含めない */
const thin = (path) => { const p = path.map(XY), keep = new Set(), st = [[0, p.length - 1]]; while (st.length) { const [a, b] = st.pop(), dx = p[b][0] - p[a][0], dy = p[b][1] - p[a][1], L = Math.hypot(dx, dy) || 1; let m = 1, mi = -1; for (let i = a + 1; i < b; i++) { const d = Math.abs((p[i][0] - p[a][0]) * dy - (p[i][1] - p[a][1]) * dx) / L; if (d > m) { m = d; mi = i; } } if (mi > 0) { keep.add(mi); st.push([a, mi], [mi, b]); } } return path.filter((_, i) => keep.has(i)); };
let km = 0;
const str = (s) => { if (s == null) return -1; let i = hw.strings.indexOf(s); if (i < 0) i = hw.strings.push(s) - 1; return i; };
const byPos = new Map(hw.nodes.map(([, x, y], i) => [`${x},${y}`, i])), [H0, HA] = hw.meta.base, HK = hw.meta.scale;
const nodeIdx = (n) => { const x = Math.round((n.lon - H0) * HK), y = Math.round((n.lat - HA) * HK), i = byPos.get(`${x},${y}`); return i ?? (byPos.set(`${x},${y}`, hw.nodes.length), hw.nodes.push([n.id, x, y, 1]) - 1); };
for (const { q, a, b, m, path, ways, one, old, short } of add) {
  km += m / 1000;
  console.log(`${q}\t${Math.round(m)} m${one ? ' 一方通行' : ''}${old ? ' 旧道の代わり' : ''}${short ? ' 短いすき間' : ''}${process.argv.includes('--v') ? ` 端のずれ ${[a, b].map((e) => Math.round(Math.hypot(XY(e.o)[0] - e.n.x, XY(e.o)[1] - e.n.y))).join('/')} m` : ''}\t${a.n.lat.toFixed(5)},${a.n.lon.toFixed(5)} → ${b.n.lat.toFixed(5)},${b.n.lon.toFixed(5)}`);
  const like = a.l.newRoad || !b.l.newRoad ? a.l : b.l, i = nodeIdx(a.n), j = nodeIdx(b.n), cls = /^national/.test(like.roadClass) ? 0 : /^(prefectural|major_local)$/.test(like.roadClass) ? 1 : 2, d = [];
  const speeds = ways.map((w) => +w[4]).filter((v) => v >= 20 && v <= 80), lanes = ways.map((w) => +w[3]).filter((v) => v > 0);
  let [, x, y] = hw.nodes[i];
  for (const id of path.length ? thin(path) : []) { const [px, py] = id.split(',').map(Number), X = Math.round((L0 + px / K - H0) * HK), Y = Math.round((A0 + py / K - HA) * HK); d.push(X - x, Y - y); [x, y] = [X, Y]; }
  const st = ways.some((w) => /tunnel|2/.test(w[6] ?? '')) ? 2 : ways.some((w) => /bridge|1/.test(w[6] ?? '')) ? 1 : 0;
  hw.links.push([i, j, 2 + cls + (one ? 0 : 3), str(like.name), str(like.ref), speeds.length ? Math.min(...speeds) : [50, 40, 30][cls], speeds.length ? 1 : 0, lanes.length ? Math.min(...lanes) : 0, -1, st, d]);
}
for (const k of Object.keys(hw)) if (k[0] === '_') delete hw[k]; // applyExpressway の取り置き
if (!DRY && add.length) fs.writeFileSync(OUT, zlib.gzipSync(JSON.stringify(hw), { level: 9 }));
console.log(`つないだ所 ${add.length}（うち短いすき間 ${shorts}、${km.toFixed(1)} km、国道 ${add.filter((c) => c.q[0] === 'n').length}）`);
