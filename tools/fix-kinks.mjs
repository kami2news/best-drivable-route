// 新しい道のつなぎ目の折れをならす（DEC-058）。使い方: REGION=<地域> node --max-old-space-size=8000 tools/fix-kinks.mjs [--dry]
// tools/fix-new-joins.mjs の後に流す。区間の形の点を減らすか、つなぐ位置を線の上へ移す。何度流しても同じ結果になる
// 新しい道（DEC-034・057）の端は、近くの元の道の交差点に結んである。交差点が新しい道の線から 10〜50 m 横にあると、まっすぐな道が端だけ横へ折れ、
// 「左折」と案内してしまう（例: 三重県伊賀市の国道422号 三田坂トンネルの北の出口、横へ 44 m で 99 度）。
// 同じ番号の道が続く節で、すぐ近く（15 m）は 45 度以上折れるのに、60〜100 m 先の向きの差は 35 度以内で、
// OpenStreetMap の同じ番号の道はそこをまっすぐ通っているときだけ、端に近い点を外して、線を交差点へななめに寄せる
import fs from 'node:fs';
import zlib from 'node:zlib';
import { readChunk } from './chunk-io.mjs';
import { applyExpressway } from '../prep/expressway.js';
import { DIR, F } from './region.mjs';

const DRY = process.argv.includes('--dry'), LIM = { nearM: 15, nearDeg: 45, farDeg: 35, offM: 8, osmM: 50, osmDeg: 35, trims: [15, 25, 40, 60, 80, 100, 130], okDeg: 30 };
const gz = (f) => JSON.parse(zlib.gunzipSync(fs.readFileSync(f)));
const index = JSON.parse(fs.readFileSync(`${DIR}/index.json`)), OUT = F('expressway.json.gz'), hw = gz(OUT), osm = gz(F('osmroads.json.gz'));
const [ox, oy] = index.origin, mx = 111320 * Math.cos((oy * Math.PI) / 180), my = 111320, [L0, A0] = osm.meta.base, K = osm.meta.scale;
const nums = (l) => [...`${l.ref ?? ''}`.matchAll(/(国道|[都道府県]道)(\d+)号/g)].map((m) => (m[1] === '国道' ? 'n' : 'p') + m[2]);
const nodes = new Map(), links = new Map();
for (const k of index.main) { const c = readChunk(`${DIR}/m/${k}.json.gz`); for (const n of c.nodes) if (!nodes.has(n.id)) nodes.set(n.id, n); for (const l of c.links) links.set(l.id, l); }
applyExpressway(nodes, links, hw, [0, 0, 999, 999]);
const put = (m, k, v) => (m.get(k) ?? m.set(k, []).get(k)).push(v);
const at = new Map();
for (const l of links.values()) for (const id of [l.from, l.to]) put(at, id, l);

// ---- 線の向き
const line = (l, id) => { const a = nodes.get(l.from), b = nodes.get(l.to), p = [[a.x, a.y], ...(l.shape ?? []), [b.x, b.y]]; return l.from === id ? p : p.reverse(); };
/** 短い区間は、同じ番号の道をいちばんまっすぐな方へ 110 m までたどってのばす（60〜100 m 先の向きを見るため） */
const extend = (l, id, qs) => {
  let p = line(l, id), end = l.from === id ? l.to : l.from, cur = l;
  for (let k = 0; k < 12 && size(p) < 110; k++) {
    const back = dir([...p].reverse(), 0, LIM.nearM), next = at.get(end).filter((o) => o !== cur && nums(o).some((q) => qs.includes(q))).map((o) => ({ o, d: bend(back, dir(line(o, end), 0, LIM.nearM)) })).sort((x, y) => x.d - y.d)[0];
    if (!next || next.d > 60) break;
    p = p.concat(line(next.o, end).slice(1)); cur = next.o; end = cur.from === end ? cur.to : cur.from;
  }
  return p;
};
const size = (p) => p.reduce((s, v, k) => (k ? s + Math.hypot(v[0] - p[k - 1][0], v[1] - p[k - 1][1]) : 0), 0);
const pt = (p, d) => { for (let i = 1; i < p.length; i++) { const m = Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); if (m >= d && m > 0) return [p[i - 1][0] + ((p[i][0] - p[i - 1][0]) * d) / m, p[i - 1][1] + ((p[i][1] - p[i - 1][1]) * d) / m]; d -= m; } return p.at(-1); };
const dir = (p, a, b) => { const u = pt(p, a), v = pt(p, b); return Math.atan2(v[1] - u[1], v[0] - u[0]); };
/** 節から出る 2 つの向きの、まっすぐからのずれ（度） */
const bend = (a, b) => { const d = ((Math.abs(a - b) * 180) / Math.PI) % 360; return 180 - (d > 180 ? 360 - d : d); };
const near = (p, q) => bend(dir(p, 0, LIM.nearM), dir(q, 0, LIM.nearM));

// ---- OpenStreetMap の同じ番号の線（60 m のます目で引く）
const osmCells = new Map(), C = 60;
for (const w of osm.ways) {
  if (!w[1] || !/^(trunk|primary|secondary)$/.test(w[0])) continue;
  const c = w.at(-1), p = [];
  let x = 0, y = 0;
  for (let k = 0; k < c.length; k += 2) { x += c[k]; y += c[k + 1]; p.push([(L0 + x / K - ox) * mx, (A0 + y / K - oy) * my]); }
  for (const s of String(w[1]).split(/[;,]/).map((v) => v.trim()).filter((v) => /^\d+$/.test(v))) {
    const q = (w[0] === 'trunk' ? 'n' : 'p') + s;
    for (let i = 1; i < p.length; i++) { const s0 = p[i - 1], s1 = p[i], n = Math.max(1, Math.ceil(Math.hypot(s1[0] - s0[0], s1[1] - s0[1]) / 5)); for (let k = 0; k < n; k++) { const u = s0[0] + ((s1[0] - s0[0]) * k) / n, v = s0[1] + ((s1[1] - s0[1]) * k) / n; put(osmCells, `${q}|${Math.floor(u / C)},${Math.floor(v / C)}`, [u, v]); } }
  }
}
/** n のそばで、OSM の q 番の道がまっすぐ通っているか。いちばん近い点から 40〜60 m 先の点が、向かい合う 2 方向にあるか */
const straight = (q, n) => {
  const cx = Math.floor(n.x / C), cy = Math.floor(n.y / C), ps = [];
  for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) ps.push(...(osmCells.get(`${q}|${cx + a},${cy + b}`) ?? []));
  let o = null, bd = LIM.osmM;
  for (const p of ps) { const d = Math.hypot(p[0] - n.x, p[1] - n.y); if (d < bd) { bd = d; o = p; } }
  if (!o) return null;
  const out = ps.filter((p) => { const d = Math.hypot(p[0] - o[0], p[1] - o[1]); return d >= 40 && d <= 60; }).map((p) => Math.atan2(p[1] - o[1], p[0] - o[0]));
  return out.some((a) => out.some((b) => bend(a, b) <= LIM.osmDeg)) ? { d: bd, o } : null;
};
/** 端 id から r m までの形の点を外した線 */
const trim = (p, r) => { let d = 0, i = 1; for (; i < p.length - 1; i++) { d += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); if (d >= r) break; } const e = pt(p, r), len = size(p); return len <= r * 1.5 ? [p[0], p.at(-1)] : [p[0], e, ...p.slice(i)]; };

const [H0, HA] = hw.meta.base, HK = hw.meta.scale;
/** 元の線 p の点が、新しい線 q からいちばん離れる距離 */
const away = (p, q) => Math.max(...p.map(([x, y]) => { let b = Infinity; for (let i = 1; i < q.length; i++) { const [u, v] = q[i - 1], dx = q[i][0] - u, dy = q[i][1] - v, t = Math.max(0, Math.min(1, ((x - u) * dx + (y - v) * dy) / (dx * dx + dy * dy || 1))); b = Math.min(b, Math.hypot(x - u - dx * t, y - v - dy * t)); } return b; }));
let done = 0, moved = 0, left = 0, skip = 0;
const touched = new Set(), gone = new Set();
for (const [id, ls] of at) for (let i = 0; i < ls.length; i++) for (let j = i + 1; j < ls.length; j++) {
  const a = ls[i], b = ls[j], qs = nums(a).filter((q) => nums(b).includes(q));
  if (gone.has(a) || gone.has(b) || (!a.newRoad && !b.newRoad) || !qs.length || (a.oneway && b.oneway && (a.to === id) === (b.to === id))) continue;
  const pa = line(a, id), pb = line(b, id), ea = extend(a, id, qs), eb = extend(b, id, qs), d0 = near(ea, eb);
  if (d0 < LIM.nearDeg || size(ea) < 80 || size(eb) < 80 || bend(dir(ea, 60, 100), dir(eb, 60, 100)) > LIM.farDeg) continue;
  const n = nodes.get(id), off = qs.map((q) => straight(q, n)).find((v) => v != null);
  if (off == null || off.d < LIM.offM) { skip++; continue; } // 線の上に交差点がある所の折れは、本当の形かもしれないので触らない
  // 交差点が 25 m 以上横にあり、両側とも新しい道なら、OSM の線の上に新しい節を置いて、そこで 2 本をつなぐ
  if (off.d >= 25 && a.newRoad && b.newRoad) {
    const via = (p) => [off.o, ...p.slice(1).filter((v, k, r) => { let d = 0; for (let t = 1; t <= k + 1; t++) d += Math.hypot(p[t][0] - p[t - 1][0], p[t][1] - p[t - 1][1]); return k === r.length - 1 || (d > off.d + 20 && Math.hypot(v[0] - off.o[0], v[1] - off.o[1]) > 20); })];
    const qa = via(pa), qb = via(pb), d = near(qa, qb);
    if (d <= LIM.okDeg) {
      const tunnel = a.structure === 'tunnel' || b.structure === 'tunnel', X = Math.round((ox + off.o[0] / mx - H0) * HK), Y = Math.round((oy + off.o[1] / my - HA) * HK), m = hw.nodes.push([`s${hw.nodes.length}`, X, Y]) - 1;
      moved++;
      console.log(`${qs[0]}\t${Math.round(d0)} → ${Math.round(d)} 度（${Math.round(off.d)} m 横の線の上でつなぐ${tunnel ? '。元の交差点とは離す' : ''}）\t${n.lat.toFixed(5)},${n.lon.toFixed(5)}`);
      let old = -1;
      for (const [l, p] of [[a, qa], [b, qb]]) { const h = hw.links[+l.id.slice(2)], e = l.from === id ? 0 : 1; old = h[e]; h[e] = m; l.shape = (e === 0 ? p : [...p].reverse()).slice(1, -1); touched.add(l); }
      if (!tunnel) hw.links.push([m, old, 7, -1, -1, 30, 0, 0, -1, 0, []]); // 元の道とのつながりは残す
      gone.add(a); gone.add(b);
      continue;
    }
  }
  let best = null;
  for (const r of LIM.trims) { const qa = a.newRoad ? trim(pa, r) : pa, qb = b.newRoad ? trim(pb, r) : pb, d = near(qa, qb); if ([[pa, qa], [pb, qb]].some(([p, q]) => away(p, q) > off.d + 5)) break; if (!best || d < best.d - 3) best = { d, r, qa, qb }; if (d <= LIM.okDeg) break; }
  if (!(best?.d < LIM.nearDeg)) { left++; if (DRY) console.log(`${qs[0]}\t直らない ${Math.round(d0)} → ${Math.round(best?.d ?? d0)} 度\t${n.lat.toFixed(5)},${n.lon.toFixed(5)}`); continue; }
  done++;
  console.log(`${qs[0]}\t${Math.round(d0)} → ${Math.round(best.d)} 度（端から ${best.r} m、線まで ${Math.round(off.d)} m）\t${n.lat.toFixed(5)},${n.lon.toFixed(5)}`);
  for (const [l, p] of [[a, best.qa], [b, best.qb]]) if (l.newRoad) { l.shape = (l.from === id ? p : [...p].reverse()).slice(1, -1); touched.add(l); }
}
for (const l of touched) {
  const h = hw.links[+l.id.slice(2)], d = [];
  let [, x, y] = hw.nodes[h[0]];
  for (const [px, py] of l.shape) { const X = Math.round((ox + px / mx - H0) * HK), Y = Math.round((oy + py / my - HA) * HK); d.push(X - x, Y - y); [x, y] = [X, Y]; }
  h[10] = d;
}
for (const k of Object.keys(hw)) if (k[0] === '_') delete hw[k]; // applyExpressway の取り置き
if (!DRY && touched.size) fs.writeFileSync(OUT, zlib.gzipSync(JSON.stringify(hw), { level: 9 }));
console.log(`ならした所 ${done}・つなぐ位置を移した所 ${moved}・折れが残る所 ${left}・OSM でもまっすぐでない所 ${skip}`);
