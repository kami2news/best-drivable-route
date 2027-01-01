// 同じ番号のまっすぐな道が、短い横道をはさんで続く所に印を付ける（DEC-059）。使い方: REGION=<地域> node --max-old-space-size=8000 tools/mark-jogs.mjs [--dry]
// tools/fix-kinks.mjs の後に流す。差し替えデータの jogs（区間の ID の並び）を作り直すだけで、区間は変えない
// 国土地理院の道路中心線が交差点の前後で横へずれていると、12 m ほどの横道をはさんで「左折、すぐ右折」と案内してしまう
// （例: 福岡県古賀市の県道35号 33.70128,130.48479。空中写真でも OpenStreetMap でも、4 車線のまっすぐな道）。
// 15 m までの区間の両端で、同じ番号の道に反対向きに 45 度以上折れて続き、前後 60〜100 m の向きの差が 35 度以内で、
// OpenStreetMap の同じ番号の道がそこをまっすぐ（かぎ形に折れずに）通っているときだけ印を付ける。迷う所は印を付けず、案内を残す。案内（app/guidance.js）は、印の区間を同じ番号の道で通り抜けるとき、曲がると言わない
import fs from 'node:fs';
import zlib from 'node:zlib';
import { readChunk } from './chunk-io.mjs';
import { applyExpressway } from '../prep/expressway.js';
import { DIR, F } from './region.mjs';

const DRY = process.argv.includes('--dry'), LIM = { nearM: 15, nearDeg: 45, farDeg: 35, jogM: 15, tinyM: 5, wideM: 13, sharpDeg: 120, osmM: 25, osmDeg: 35 };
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
/** 短い区間は、同じ番号の道をいちばんまっすぐな方へ 110 m までたどってのばす（番号の抜けた短い区間をはさんでもよい）（60〜100 m 先の向きを見るため） */
const extend = (l, id, qs) => {
  let p = line(l, id), end = l.from === id ? l.to : l.from, cur = l;
  for (let k = 0; k < 12 && size(p) < 110; k++) {
    const back = dir([...p].reverse(), 0, LIM.nearM), next = at.get(end).filter((o) => o !== cur).map((o) => ({ o, d: bend(back, dir(line(o, end), 0, LIM.nearM)), same: nums(o).some((q) => qs.includes(q)) }))
      .filter((v) => (v.same ? v.d <= 60 : !nums(v.o).length && v.o.lengthM <= 30 && v.d <= 25)).sort((x, y) => y.same - x.same || x.d - y.d)[0]; // 番号の抜けた短い区間（交差点の中など）は、まっすぐなら通り抜ける
    if (!next) break;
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
    for (let i = 1; i < p.length; i++) { const s0 = p[i - 1], s1 = p[i], n = Math.max(1, Math.ceil(Math.hypot(s1[0] - s0[0], s1[1] - s0[1]) / 5)); for (let k = 0; k < n; k++) { const u = s0[0] + ((s1[0] - s0[0]) * k) / n, v = s0[1] + ((s1[1] - s0[1]) * k) / n; put(osmCells, `${q}|${Math.floor(u / C)},${Math.floor(v / C)}`, [u, v, Math.atan2(s1[1] - s0[1], s1[0] - s0[0])]); } }
  }
}
/** n のそばで、OSM の q 番の道がまっすぐ通っているか。いちばん近い点から 40〜60 m 先の点が、向かい合う 2 方向にあるか */
const straight = (q, n) => {
  const cx = Math.floor(n.x / C), cy = Math.floor(n.y / C), ps = [];
  for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) ps.push(...(osmCells.get(`${q}|${cx + a},${cy + b}`) ?? []));
  let o = null, bd = LIM.osmM;
  for (const p of ps) { const d = Math.hypot(p[0] - n.x, p[1] - n.y); if (d < bd) { bd = d; o = p; } }
  if (!o) return false;
  const out = ps.filter((p) => { const d = Math.hypot(p[0] - o[0], p[1] - o[1]); return d >= 40 && d <= 60; }).map((p) => Math.atan2(p[1] - o[1], p[0] - o[0]));
  if (!out.some((a) => out.some((b) => bend(a, b) <= LIM.osmDeg))) return false;
  // 途中でかぎ形に折れる道（本当の食い違い）は除く: 35 m 以内の線の向きが、どれも 25 度以内でそろっている
  return ps.every((p) => Math.hypot(p[0] - n.x, p[1] - n.y) > 35 || Math.abs(Math.sin(p[2] - o[2])) < Math.sin((25 * Math.PI) / 180));
};
const list = (l, id) => at.get(id).filter((o) => o !== l && !/^(motorway|expressway)$/.test(o.roadClass));
/** 向きの差（左が正） */
const turn = (u, v) => { const d = (((v - u) * 180) / Math.PI + 540) % 360 - 180; return d; };
const jogs = new Set();
for (const l of links.values()) {
  if (l.lengthM > LIM.jogM || /^(motorway|expressway)$/.test(l.roadClass)) continue;
  let hit = null;
  for (const [s, e] of [[l.from, l.to], [l.to, l.from]]) {
    if (l.oneway && s !== l.from) continue;
    const mid = Math.atan2(nodes.get(e).y - nodes.get(s).y, nodes.get(e).x - nodes.get(s).x);
    for (const a of list(l, s)) for (const b of list(l, e)) {
      if (a === b || (a.oneway && a.to !== s) || (b.oneway && b.from !== e)) continue;
      const qs = nums(a).filter((q) => nums(b).includes(q));
      if (!qs.length) continue;
      // 5 m より長い横道は、本当のかぎ形の交差点（県道296号 安城市など）と見分けにくい。前後のどちらかが幅 13 m 以上の広い道で、横道に別の番号が付いていない所だけ
      if (l.lengthM > LIM.tinyM && (Math.max(a.widthRange?.minM ?? 0, b.widthRange?.minM ?? 0) < LIM.wideM || nums(l).some((q) => !qs.includes(q)))) continue;
      const ea = extend(a, s, qs), eb = extend(b, e, qs);
      if (size(ea) < 80 || size(eb) < 80) continue;
      const t1 = turn(dir(ea, 0, 20) + Math.PI, mid), t2 = turn(mid, dir(eb, 0, 20));
      if (l.lengthM > LIM.tinyM && Math.max(Math.abs(t1), Math.abs(t2)) > LIM.sharpDeg) continue; // 鋭く折り返す形は、線のずれではなく本当の分かれ道かもしれない
      if (Math.abs(t1) < LIM.nearDeg || Math.abs(t2) < LIM.nearDeg || t1 * t2 > 0 || bend(dir(ea, 60, 100), dir(eb, 60, 100)) > LIM.farDeg) continue;
      // そのまままっすぐ行ける同じ番号の道があるなら、横道へ入るのは本当の曲がり（側道や反対の車線へ移る）
      if ([[s, a, dir(ea, 0, 20) + Math.PI, true], [e, b, dir(eb, 0, 20) + Math.PI, false]].some(([id, o, h, go]) => list(l, id).some((z) => z !== o && nums(z).some((q) => qs.includes(q)) && !(z.oneway && (go ? z.from : z.to) !== id) && Math.abs(turn(h, dir(line(z, id), 0, 20))) < 40))) continue;
      const n = nodes.get(s), m = nodes.get(e), c = { x: (n.x + m.x) / 2, y: (n.y + m.y) / 2 }, q = qs.find((v) => straight(v, c));
      hit ??= { q, a, b, n, t1, t2 };
      if (q) hit = { q, a, b, n, t1, t2 };
    }
  }
  if (!hit) continue;
  const w = [hit.a, hit.b].map((o) => o.widthRange?.minM ?? 0);
  console.log(`${hit.q ? '印' : '－（OSM でまっすぐでない）'}\t${nums(hit.a)[0]}\t${Math.round(l.lengthM)} m ${Math.round(hit.t1)}/${Math.round(hit.t2)} 度 幅 ${w.join('・')} m 以上\t${hit.n.lat.toFixed(5)},${hit.n.lon.toFixed(5)}\t${l.id} ${l.ref ?? ''} ${l.name ?? ''}`);
  if (hit.q) jogs.add(l.id);
}
for (const k of Object.keys(hw)) if (k[0] === '_') delete hw[k]; // applyExpressway の取り置き
hw.jogs = [...jogs].sort();
if (!DRY) fs.writeFileSync(OUT, zlib.gzipSync(JSON.stringify(hw), { level: 9 }));
console.log(`印を付けた所 ${jogs.size}`);
