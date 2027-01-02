// 車幅・高さ・長さの制限（OpenStreetMap の maxwidth・maxheight・maxlength）を、差し替えデータの limits に書く（DEC-086）
// 使い方: REGION=<id> node --max-old-space-size=8000 tools/fix-limits.mjs [--dry] [--list]。いちばん最後（fix-tolls.mjs の後）に流す。limits を作り直すだけで、区間は変えない
//   入力は data/eval/limits-<id>.json の ways: [{ id, tags, geom: [[lon, lat], …] }]
//   値が誤りと分かった線は data/eval/limits-skip.json に理由と一緒に書く
//   数字で読めない値・条件つきの値（maxwidth:conditional など）は使わず、件数だけ出す
import fs from 'node:fs';
import zlib from 'node:zlib';
import { readChunk } from './chunk-io.mjs';
import { applyExpressway } from '../prep/expressway.js';
import { DIR, F, ID } from './region.mjs';

const DRY = process.argv.includes('--dry'), LIST = process.argv.includes('--list'), NEAR = 7, CELL = 30, STEP = 4;
/** 「1.8」「1.8 m」「1.7;2.0」（いちばん小さい値）だけを読む */
export const metres = (v) => { if (v == null) return null; const q = String(v).split(';').map((x) => /^\s*(\d+(?:\.\d+)?)\s*m?\s*$/.exec(x)?.[1]).map(Number); return q.length && q.every((x) => x > 0) ? Math.min(...q) : null; };
const least = (t, k) => { const v = [t[k], t[`${k}:legal`], t[`${k}:physical`], t[`${k}:signed`]].map(metres).filter((x) => x); return v.length ? Math.min(...v) : null; };
/** 乗用車に関わる値だけ。1 m 未満の幅・1.5 m 未満の高さは、書き間違いか歩行者向けとみて使わない */
export const limitOf = (t) => { const w = least(t, 'maxwidth'), h = least(t, 'maxheight'), l = least(t, 'maxlength'); const r = [w >= 1 && w <= 3 ? w : null, h >= 1.5 && h <= 4 ? h : null, l >= 3 && l <= 12 ? l : null]; return r.some((x) => x) ? r : null; };

if (import.meta.url === `file://${process.argv[1]}`) {
  const gz = (f) => JSON.parse(zlib.gunzipSync(fs.readFileSync(f))), src = JSON.parse(fs.readFileSync(`data/eval/limits-${ID}.json`)).ways, points = JSON.parse(fs.readFileSync(`data/eval/limits-${ID}.json`)).nodes ?? [];
  const index = JSON.parse(fs.readFileSync(`${DIR}/index.json`)), OUT = F('expressway.json.gz'), osm = gz(F('osmroads.json.gz')), [ox, oy] = index.origin, mx = 111320 * Math.cos((oy * Math.PI) / 180), my = 111320, [L0, A0] = osm.meta.base, K = osm.meta.scale;
  const tile = (x, y, z = index.z) => { const lon = ox + x / mx, lat = oy + y / my, n = 2 ** z, r = (lat * Math.PI) / 180; return `${Math.floor(((lon + 180) / 360) * n)}-${Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n)}`; };
  const size = (p) => p.reduce((s, v, k) => (k ? s + Math.hypot(v[0] - p[k - 1][0], v[1] - p[k - 1][1]) : 0), 0), LL = (q) => `${(oy + q[1] / my).toFixed(5)},${(ox + q[0] / mx).toFixed(5)}`;
  const ways = src.map((w) => ({ id: w.id, t: w.tags, lim: limitOf(w.tags), p: w.geom.map(([x, y]) => [(x - ox) * mx, (y - oy) * my]) })), SKIP = JSON.parse(fs.readFileSync('data/eval/limits-skip.json')).ways, use = ways.filter((w) => w.lim && !SKIP[w.id] && !/^(motorway|construction|proposed|footway|path|cycleway|steps|pedestrian)/.test(w.t.highway));
  // ---- 制限のある線と、そのそばの制限のない線（手元の OpenStreetMap）を、升目に入れる
  const G = new Map(), put = (p, way) => { for (let i = 1; i < p.length; i++) { const u = p[i - 1], v = p[i], m = Math.hypot(v[0] - u[0], v[1] - u[1]); if (m < 0.1) continue; const s = { u, m, c: [(v[0] - u[0]) / m, (v[1] - u[1]) / m], way }; for (let d = 0; ; d += 15) { const e = Math.min(d, m), k = `${Math.floor((u[0] + s.c[0] * e) / CELL)},${Math.floor((u[1] + s.c[1] * e) / CELL)}`, a = G.get(k) ?? G.set(k, []).get(k); if (a.at(-1) !== s) a.push(s); if (d >= m) break; } } };
  const box = new Set(), want = new Set(), mark = new Set();
  for (const w of use) { put(w.p, w); for (const [x, y] of w.p) { want.add(tile(x, y)); mark.add(`${Math.round(x / 2)},${Math.round(y / 2)}`); for (const a of [-60, 0, 60]) for (const b of [-60, 0, 60]) box.add(`${Math.floor((x + a) / 300)},${Math.floor((y + b) / 300)}`); } }
  for (const w of osm.ways) { let x = 0, y = 0; const p = []; for (let k = 0; k < w[9].length; k += 2) { x += w[9][k]; y += w[9][k + 1]; p.push([(L0 + x / K - ox) * mx, (A0 + y / K - oy) * my]); } if (!p.some(([a, b]) => box.has(`${Math.floor(a / 300)},${Math.floor(b / 300)}`))) continue;
    const on = p.filter(([a, b]) => [-1, 0, 1].some((i) => [-1, 0, 1].some((j) => mark.has(`${Math.round(a / 2) + i},${Math.round(b / 2) + j}`)))).length; if (on >= Math.max(2, p.length * 0.8)) continue; put(p, null); } // 制限のある線そのものは入れない
  const near = (q, c) => { const cx = Math.floor(q[0] / CELL), cy = Math.floor(q[1] / CELL); let d1 = NEAR, d0 = NEAR, r = null; for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (const s of G.get(`${cx + i},${cy + j}`) ?? []) { if (Math.abs(s.c[0] * c[0] + s.c[1] * c[1]) < 0.9) continue; const t = Math.max(0, Math.min(s.m, (q[0] - s.u[0]) * s.c[0] + (q[1] - s.u[1]) * s.c[1])), e = Math.hypot(s.u[0] + s.c[0] * t - q[0], s.u[1] + s.c[1] * t - q[1]); if (!s.way) d0 = Math.min(d0, e); else if (e < d1) { d1 = e; r = s.way; } } return d1 <= d0 + 1.5 ? r : null; }; // 線の分け方が違うだけの同じ道は、どちらも同じ近さになる
  // 点の制限（車止めの間の幅など）。区間の途中にあるものだけを使う。端にあるものは、どちらの道の制限か分からない
  const spots = points.map((n) => ({ t: n.tags, lim: limitOf(n.tags), q: [(n.at[0] - ox) * mx, (n.at[1] - oy) * my] })).filter((n) => n.lim), spotAt = new Map(); let spotHit = 0;
  for (const n of spots) { want.add(tile(...n.q)); for (const a of [-60, 0, 60]) for (const b of [-60, 0, 60]) box.add(`${Math.floor((n.q[0] + a) / 300)},${Math.floor((n.q[1] + b) / 300)}`); }
  // ---- 道路網（差し替えた後）の区間
  const nodes = new Map(), links = new Map();
  for (const t of want) { const f = `${DIR}/c/${t}.json.gz`; if (!fs.existsSync(f)) continue; const c = readChunk(f); for (const n of c.nodes) if (!nodes.has(n.id)) nodes.set(n.id, n); for (const l of c.links) links.set(l.id, l); }
  applyExpressway(nodes, links, { ...gz(OUT), limits: {} });
  for (const n of spots) { let best = null, bd = 4; for (const l of links.values()) { const a = nodes.get(l.from), b = nodes.get(l.to); if (!a || !b || l.roadClass === 'expressway' || Math.abs(a.x - n.q[0]) > l.lengthM + 5 || Math.abs(a.y - n.q[1]) > l.lengthM + 5) continue; if ([a, b].some((e) => Math.hypot(e.x - n.q[0], e.y - n.q[1]) < 5)) continue; const p = [[a.x, a.y], ...(l.shape ?? []), [b.x, b.y]]; for (let i = 1; i < p.length; i++) { const u = p[i - 1], v = p[i], m = Math.hypot(v[0] - u[0], v[1] - u[1]); if (m < 0.1) continue; const t = Math.max(0, Math.min(1, ((n.q[0] - u[0]) * (v[0] - u[0]) + (n.q[1] - u[1]) * (v[1] - u[1])) / m / m)), d = Math.hypot(u[0] + (v[0] - u[0]) * t - n.q[0], u[1] + (v[1] - u[1]) * t - n.q[1]); if (d < bd) { bd = d; best = l; } } } if (best && !/^(national|prefectural|major_local)$/.test(best.roadClass)) { spotHit++; (spotAt.get(best.id) ?? spotAt.set(best.id, []).get(best.id)).push(n.lim); } }
  const out = {}, seen = new Map(), km = [0, 0, 0], big = [];
  for (const l of links.values()) {
    const a = nodes.get(l.from), b = nodes.get(l.to); if (!a || !b || l.roadClass === 'expressway') continue;
    const p = [[a.x, a.y], ...(l.shape ?? []), [b.x, b.y]], L = size(p); if (!box.has(`${Math.floor(a.x / 300)},${Math.floor(a.y / 300)}`) && !p.some(([x, y]) => box.has(`${Math.floor(x / 300)},${Math.floor(y / 300)}`))) continue;
    const on = new Map();
    for (let i = 1; i < p.length; i++) { const u = p[i - 1], v = p[i], m = Math.hypot(v[0] - u[0], v[1] - u[1]); if (m < 0.1) continue; const c = [(v[0] - u[0]) / m, (v[1] - u[1]) / m], n = Math.max(1, Math.round(m / STEP)); for (let k = 0; k < n; k++) { const e = (m * (k + 0.5)) / n, w = near([u[0] + c[0] * e, u[1] + c[1] * e], c); if (w) on.set(w, (on.get(w) ?? 0) + m / n); } }
    // 区間の 6 割以上か、25 m 以上、または制限のある線の 6 割以上（短いガード下など）が重なるとき。通り抜けるには必ずそこを通る
    const hit = [...on].filter(([w, m]) => m >= L * 0.6 || m >= 25 || m >= Math.max(4, size(w.p) * 0.6)); if (!hit.length) continue;
    const main = /^(national|prefectural|major_local)$/.test(l.roadClass);
    const ok = hit.filter(([w]) => !(main && /^(residential|service|living_street|track)/.test(w.t.highway))); if (!ok.length) { big.push(['見送り（県道のそばの細い道）', l, ok, hit]); continue; }
    const lim = [0, 1, 2].map((i) => { const v = ok.map(([w]) => w.lim[i]).filter((x) => x); return v.length ? Math.min(...v) : null; }); out[l.id] = lim; lim.forEach((v, i) => { if (v) km[i] += L / 1000; }); for (const [w, m] of ok) seen.set(w, (seen.get(w) ?? 0) + m);
    if (main) big.push(['番号の道', l, ok]);
  }
  for (const [id, L] of spotAt) out[id] = [0, 1, 2].map((i) => { const v = [out[id]?.[i], ...L.map((x) => x[i])].filter((x) => x); return v.length ? Math.min(...v) : null; });
  if (LIST) { for (const [k, l, ok, hit] of big) console.log(k, l.ref ?? '', l.name ?? '', `${Math.round(l.lengthM)} m`, LL([nodes.get(l.from).x, nodes.get(l.from).y]), JSON.stringify(out[l.id] ?? null), (hit ?? ok).map(([w]) => `${w.id} ${w.t.highway}`).join()); for (const w of use) if (!seen.has(w) && /^(trunk|primary|secondary|tertiary|unclassified)/.test(w.t.highway)) console.log('当てはまらない', w.id, w.t.highway, w.t.name ?? '', JSON.stringify(w.lim), `${Math.round(size(w.p))} m`, LL(w.p[0])); }
  const cond = ways.filter((w) => Object.keys(w.t).some((k) => /^max(width|height|length).*:conditional/.test(k))).length;
  if (!DRY) fs.writeFileSync(OUT, zlib.gzipSync(JSON.stringify({ ...gz(OUT), limits: Object.fromEntries(Object.entries(out).sort(([x], [y]) => (x < y ? -1 : 1))) }), { level: 9 }));
  console.log(`${ID}: 制限のある線 ${use.length}（道路網に見つかった ${seen.size}、条件つき ${cond}、読めない・対象外 ${ways.length - use.length}）、点 ${spots.length}（${spotHit}）→ ${Object.keys(out).length} 区間。車幅 ${km[0].toFixed(1)} km・高さ ${km[1].toFixed(1)} km・長さ ${km[2].toFixed(1)} km`);
}
