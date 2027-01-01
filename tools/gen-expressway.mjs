// 高速道路の差し替えデータを作る（DEC-032）。OpenStreetMap の道（data/regions/shutoken-osmroads.json.gz）と道路網の区画から、
// data/regions/shutoken-expressway.json.gz を作る。考え方は prep/expressway.js の先頭。
// 使い方: node --max-old-space-size=8000 tools/gen-expressway.mjs
//  1. 高速道路の道を選ぶ: motorway・motorway_link、有料の国道級（小田原厚木道路・横浜新道など）と、それにつながる連絡路（_link）
//  2. 端・分かれ目・一般道と接するところで区切って区間にする（どれも一方通行。向きは OSM）
//  3. 一般道と接する点を、国土地理院の道路網の交差点（25 m 以内）か、区間の途中（区間を分ける）につなぐ
//  1b. 国土地理院の道路網（2015 年版）にない新しい一般道（tools/find-new-roads.mjs の結果）も、同じしくみで足す（DEC-034）
//  4. 国土地理院の道路網のうち、差し替えで消す区間（国道などに分類された自動車専用道路）の ID を並べる
import fs from 'node:fs';
import zlib from 'node:zlib';
import { readChunk } from './chunk-io.mjs';
import { tollSysOf, spreadTollSys } from './toll-sys.mjs';
import { OsmRoadIndex, matchLink, refText } from '../prep/enrich.js';
import { DIR, F, prefOf } from './region.mjs';

const OUT = F('expressway.json.gz');
const gunz = (f) => JSON.parse(zlib.gunzipSync(fs.readFileSync(f)));
const osm = gunz(F('osmroads.json.gz'));
const index = JSON.parse(fs.readFileSync(`${DIR}/index.json`));
const origin = index.origin, [L0, A0] = osm.meta.base, K = osm.meta.scale;
const mLon = 111320 * Math.cos((origin[1] * Math.PI) / 180), mLat = 111320;
const X = (x) => (L0 + x / K - origin[0]) * mLon, Y = (y) => (A0 + y / K - origin[1]) * mLat;
const lenOf = (p) => { let s = 0; for (let i = 1; i < p.length; i++) s += Math.hypot(X(p[i][0]) - X(p[i - 1][0]), Y(p[i][1]) - Y(p[i - 1][1])); return s; };

const ways = osm.ways.map(([highway, ref, name, lanes, maxspeed, oneway, structure, toll, , c], i) => {
  const p = [];
  let x = 0, y = 0;
  for (let k = 0; k < c.length; k += 2) { x += c[k]; y += c[k + 1]; p.push([x, y]); }
  return { i, highway, ref, name, lanes, maxspeed, oneway, structure, toll, p };
});
// 点の番号。対象の範囲の西・南にはみ出した点は負の値になるので、ずらしてから 1 つの数にする
const key = ([x, y]) => (x + 1e6) * 4e6 + (y + 1e6);
const unkey = (k) => [Math.floor(k / 4e6) - 1e6, (k % 4e6) - 1e6];

// ---- 1. 高速道路の道
const inM = new Set(ways.filter((w) => /^motorway/.test(w.highway) || (/^trunk/.test(w.highway) && (w.toll || /横浜新道|小田原厚木道路/.test(w.name ?? '')))).map((w) => w.i));
{
  const ends = new Set();
  for (const i of inM) { ends.add(key(ways[i].p[0])); ends.add(key(ways[i].p.at(-1))); }
  const all = new Set();
  for (const i of inM) if (!/^motorway/.test(ways[i].highway)) for (const q of ways[i].p) all.add(key(q));
  const linkWays = ways.filter((w) => /^(trunk|primary|secondary)_link$/.test(w.highway) && !inM.has(w.i));
  for (let n = 1; n;) {
    n = 0;
    for (const w of linkWays) {
      if (inM.has(w.i)) continue;
      const a = key(w.p[0]), b = key(w.p.at(-1));
      // 有料の国道級の途中から出る連絡路、または連絡路どうしの続き
      if (all.has(a) || all.has(b) || ends.has(a) || ends.has(b)) { inM.add(w.i); ends.add(a); ends.add(b); n++; }
    }
  }
}
// ---- 1b. 新しい一般道: 抜けている部分だけを切り出して足す
const NEW = F('newroads.json');
const newRuns = new Map();
if (fs.existsSync(NEW)) {
  const nr = JSON.parse(fs.readFileSync(NEW));
  if (nr.count !== osm.ways.length) throw new Error('newroads.json が OSM のまとめと合いません。tools/find-new-roads.mjs を流し直してください。');
  for (const [i, runs] of nr.ways) {
    if (inM.has(i)) continue;
    newRuns.set(i, runs);
    for (const [a, b] of runs) { const w = { ...ways[i], i: ways.length, src: i, surface: true, p: ways[i].p.slice(a, b + 1) }; ways.push(w); inM.add(w.i); }
  }
}
/** 道 i の点 k が、国土地理院の道路網にもある部分か */
const covered = (i, k) => { const runs = newRuns.get(i); if (!runs) return true; const n = ways[i].p.length, bad = (s) => runs.some(([a, b]) => s > a && s <= b); return (k > 0 && !bad(k)) || (k < n - 1 && !bad(k + 1)); };
const M = ways.filter((w) => inM.has(w.i));

// ---- 2. 区切る点
const use = new Map(); // 点 → { m: 高速の道の数, end: 端か, other: 接する一般道 }
for (const w of M) w.p.forEach((q, k) => {
  const e = use.get(key(q)) ?? { m: 0, end: false, other: [] };
  e.m++; if (w.surface) e.surface = (e.surface ?? 0) + 1; if (k === 0 || k === w.p.length - 1) e.end = true;
  use.set(key(q), e);
});
for (const w of ways) if (!inM.has(w.i)) w.p.forEach((q, k) => {
  const e = use.get(key(q));
  // どちらかの道の端のときだけ「つながっている」とみなす（立体交差で点が偶然重なるのを除く）
  // 新しい一般道は、点を共有していれば平面の交差点（立体交差なら点を共有しない）
  if (e && covered(w.i, k) && (e.end || k === 0 || k === w.p.length - 1 || e.surface)) e.other.push([w.i, k]);
});
const isNode = (q) => { const e = use.get(key(q)); return e.end || e.other.length > 0 || (e.surface > 0 && e.m > 1); };
const segs = [];
for (const w of M) {
  const dir = w.oneway || 1; // 向きの印がない 72 km ほど（対面通行の区間）は両方向の 2 本にする
  let s = 0;
  for (let k = 1; k < w.p.length; k++) if (k === w.p.length - 1 || isNode(w.p[k])) {
    const p = w.p.slice(s, k + 1);
    if (key(p[0]) !== key(p.at(-1)) || p.length > 3) {
      segs.push({ w, p: dir > 0 ? p : [...p].reverse() });
      if (!w.oneway && !w.surface) segs.push({ w, p: [...p].reverse() }); // 新しい一般道は 1 本の両方向の区間にする
    }
    s = k;
  }
}

// ---- 線の端のすき間（都県境などで 40 m まで離れている）をつなぐ: 終わりの点と、同じ向きに始まる点を同じ節にする
const alias = new Map(); // 始まりの点 → 終わりの点
const outOf = new Set(segs.map((s) => key(s.p[0]))), into = new Set(segs.map((s) => key(s.p.at(-1))));
const isDead = (k) => !use.get(k).other.length && !use.get(k).surface;
{
  const heading = (a, b) => Math.atan2(Y(b[1]) - Y(a[1]), X(b[0]) - X(a[0]));
  const starts = segs.filter((s) => !into.has(key(s.p[0])) && isDead(key(s.p[0])));
  for (const e of segs.filter((s) => !outOf.has(key(s.p.at(-1))) && isDead(key(s.p.at(-1))))) {
    const q = e.p.at(-1), he = heading(e.p.at(-2), q);
    let best = null, bd = 40;
    for (const s of starts) {
      if (s === e || alias.has(key(s.p[0]))) continue;
      const d = Math.hypot(X(s.p[0][0]) - X(q[0]), Y(s.p[0][1]) - Y(q[1]));
      if (d < bd && Math.cos(heading(s.p[0], s.p[1]) - he) > 0.8) { bd = d; best = s; }
    }
    if (best) alias.set(key(best.p[0]), key(q));
  }
}
console.log(`線の端のすき間をつないだ所 ${alias.size}`);

// ---- 出入口の先が、手元のデータにない道（名前などのない一般道）につながる点: OpenStreetMap に種別を聞いて取っておく
// 一般道（tertiary・unclassified・residential など）につながれば出入口、service だけならサービスエリアの構内などとみて、つながない
const ENDS = F('expressway-ends.json');
const ends = fs.existsSync(ENDS) ? JSON.parse(fs.readFileSync(ENDS)) : { source: osm.meta.source, points: {} };
{
  const aliased = new Set([...alias.keys(), ...alias.values()]);
  const [bw, bs, be, bn] = index.bbox;
  const dead = [...use].filter(([k, e]) => e.end && !e.other.length && !aliased.has(k) && (e.surface ? e.m === 1 : !(outOf.has(k) && into.has(k))) && (outOf.has(k) || into.has(k)))
    .map(([k]) => [(L0 + unkey(k)[0] / K).toFixed(5), (A0 + unkey(k)[1] / K).toFixed(5), k]).filter(([x, y]) => x > bw && x < be && y > bs && y < bn);
  const todo = dead.filter(([x, y]) => !ends.points[`${x},${y}`]);
  // 問い合わせ先に届かない環境では NO_OVERPASS=1 で流す。取っていない点は、つながない（数だけ出す）
  if (process.env.NO_OVERPASS && todo.length) console.log(`OpenStreetMap に聞いていない行き止まり ${todo.length}: ${todo.slice(0, 12).map(([x, y]) => `${y},${x}`).join(' ')}`);
  for (let i = 0; i < (process.env.NO_OVERPASS ? 0 : todo.length); i += 40) {
    const part = todo.slice(i, i + 40);
    const q = `[out:json][timeout:60];(${part.map(([x, y]) => `node(around:2,${y},${x});`).join('')})->.n;way(bn.n)[highway];out tags geom;`;
    let j = null;
    for (let t = 0; t < 6 && !j; t++) {
      const res = await fetch(process.env.OVERPASS ?? 'https://maps.mail.ru/osm/tools/overpass/api/interpreter', { method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'road-data-tool/0.1' } }).catch(() => null);
      const txt = res?.ok ? await res.text() : '';
      if (txt.trim().startsWith('{')) j = JSON.parse(txt); else await new Promise((r) => setTimeout(r, 4000 * (t + 1)));
    }
    if (!j) throw new Error('OpenStreetMap に問い合わせできませんでした。時間をおいてもう一度流してください。');
    for (const [x, y] of part) {
      const hit = j.elements.filter((e) => e.geometry?.some((g) => Math.hypot((g.lon - x) * 90600, (g.lat - y) * 111320) < 2.5));
      // 一般道の向き（つなぐ相手を選ぶときに使う）も残す
      ends.points[`${x},${y}`] = hit.filter((e) => !/^motorway|_link$/.test(e.tags.highway)).map((e) => {
        const at = e.geometry.findIndex((g) => Math.hypot((g.lon - x) * 90600, (g.lat - y) * 111320) < 2.5), a = e.geometry[Math.max(0, at - 1)], b = e.geometry[Math.min(e.geometry.length - 1, at + 1)];
        return { highway: e.tags.highway, name: e.tags.name ?? null, access: e.tags.access ?? null, dir: [Math.round((b.lon - a.lon) * K), Math.round((b.lat - a.lat) * K)] };
      });
    }
    fs.writeFileSync(ENDS, JSON.stringify(ends, null, 0));
  }
  const ROAD = /^(trunk|primary|secondary|tertiary|unclassified|residential|living_street|road)$/;
  let n = 0, sv = 0;
  for (const [x, y, k] of dead) {
    const roads = (ends.points[`${x},${y}`] || []).filter((r) => ROAD.test(r.highway) && !/^(no|private)$/.test(r.access ?? ''));
    if (!roads.length) { sv++; continue; }
    const [px, py] = unkey(k);
    // 手元のデータにある道と同じ形（向きだけ分かる 3 点の線）にして、下の「つなぐ」処理に渡す
    use.get(k).other.push(...roads.map((r) => { const i = ways.length; ways.push({ i, highway: r.highway, name: r.name, p: [[px - r.dir[0], py - r.dir[1]], [px, py], [px + r.dir[0], py + r.dir[1]]] }); return [i, 1]; }));
    n++;
  }
  console.log(`行き止まり ${dead.length}: 一般道につながる ${n}、サービスエリアの構内・工事中など ${sv}`);
}

// ---- 有料の別と料金の体系
const HIGH = (w) => (w.surface ? null : tollSysOf({ ...w, lon: L0 + w.p[w.p.length >> 1][0] / K, lat: A0 + w.p[w.p.length >> 1][1] / K }));
for (const w of M) w.sys = HIGH(w);
spreadTollSys(M.filter((w) => !w.surface), (w) => w.p.filter(isNode).map(key));

// ---- 3. 一般道とつなぐ
const contacts = [...use].filter(([, e]) => e.other.length && e.m).map(([k, e]) => ({ k, near: e.surface === e.m, x: unkey(k)[0], y: unkey(k)[1], other: e.other.map(([i, at]) => ({ w: ways[i], at })) }));
const Z = index.z;
const tileOf = (lon, lat) => { const r = (lat * Math.PI) / 180; return [Math.floor(((lon + 180) / 360) * 2 ** Z), Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** Z)]; };
const need = new Map();
for (const c of contacts) for (const [dx, dy] of [[-130, 0], [130, 0], [0, -130], [0, 130]]) {
  const [tx, ty] = tileOf(L0 + c.x / K + dx / mLon, A0 + c.y / K + dy / mLat), k = `${tx}-${ty}`;
  if (!need.has(k)) need.set(k, new Set());
  need.get(k).add(c);
}

// ---- 4. 消す区間（幹線だけの区画で調べる。5.5 m 未満の市道は高速道路ではない）
const idxAll = new OsmRoadIndex(osm, origin);
const idxSurface = new OsmRoadIndex({ meta: osm.meta, ways: osm.ways.filter((_, i) => !inM.has(i) && !/^(residential|living_street|unclassified)$/.test(osm.ways[i][0])) }, origin);
const mSet = new Set([...inM].map((i) => idxAll.ways[i]));
const idxM = new OsmRoadIndex({ meta: osm.meta, ways: osm.ways.filter((_, i) => inM.has(i)) }, origin);
const drop = new Set(), free = new Set(), keep = new Set(), fix = {};
// 通行止め・廃止で OSM の高速道路から消えた都心の線（首都高 八重洲線の地下、東京高速道路の高架など）。真上・真下の一般道と重なって「一般道として残す」に当たるので、トンネル（2）・高架（1）は残さない（DEC-069）
const CLOSED_HW = [139.742, 35.664, 139.7715, 35.687], closedHw = (l, n) => { const s = l.gsi?.state; return (s === 1 || s === 2) && n.lon > CLOSED_HW[0] && n.lon < CLOSED_HW[2] && n.lat > CLOSED_HW[1] && n.lat < CLOSED_HW[3]; };
const GENERIC = { national: '国道', prefectural: '県道', major_local: '県道', municipal: '市道' };
let dropKm = 0;
for (const f of index.main) {
  const c = readChunk(`${DIR}/m/${f}.json.gz`), nd = new Map(c.nodes.map((n) => [n.id, n]));
  let b = [Infinity, Infinity, -Infinity, -Infinity];
  for (const n of c.nodes) b = [Math.min(b[0], n.x), Math.min(b[1], n.y), Math.max(b[2], n.x), Math.max(b[3], n.y)];
  const g = idxAll.localGrid([b[0] - 40, b[1] - 40, b[2] + 40, b[3] + 40]), gs = idxSurface.localGrid([b[0] - 40, b[1] - 40, b[2] + 40, b[3] + 40]), gm = idxM.localGrid([b[0] - 40, b[1] - 40, b[2] + 40, b[3] + 40]);
  for (const l of c.links) {
    if (l.roadClass === 'residential' || l.id.startsWith('brk#')) continue; // brk#: 一般道の切れ目をつないだ短い道（DEC-075）
    const A = nd.get(l.from), B = nd.get(l.to), pts = [[A.x, A.y], ...(l.shape || []), [B.x, B.y]];
    if (l.roadClass === 'expressway') {
      // 元のデータで高速に分類されているが、OpenStreetMap では一般の国道など（横浜新道の無料の部分など）: 消さずに国道として残す
      const s = matchLink(pts, l, idxSurface, gs);
      if (s && s.share >= 0.8 && !/_link$/.test(s.way.highway) && !((matchLink(pts, l, idxM, gm)?.share ?? 0) >= 0.3) && !closedHw(l, A)) keep.add(l.id);
      continue;
    }
    const m = matchLink(pts, l, idxAll, g);
    // 有料のはずの道が OpenStreetMap で有料でない: 無料になったもの（千葉外房有料道路など。元のデータは 2015 年）
    if (l.tollRoad && m && m.share >= 0.6 && !m.way.toll && !mSet.has(m.way)) free.add(l.id);
    // 高架の下の一般道に、高速道路の名前・番号・一方通行が付いているもの: 一般道の道から付け直す（なければ外す）
    const wrong = m && m.share >= 0.6 && mSet.has(m.way) && l.sources?.name === 'OSM';
    if (wrong) {
      const s = matchLink(pts, l, idxSurface, gs), w = s && s.share >= 0.6 && !/_link$/.test(s.way.highway) ? s.way : null, ref = w ? refText(w, l, prefOf) : null;
      fix[l.id] = [w?.name ?? ref ?? GENERIC[l.roadClass], ref, l.sources.oneway === 'OSM' && !(w?.oneway) ? 1 : 0];
    }
    if (!m || m.share < 0.8 || !mSet.has(m.way)) continue;
    if (!l.tollRoad) {
      // 無料の自動車専用道路（保土ヶ谷バイパスなど）: すぐ横に一般道がないときだけ
      if (!/^motorway/.test(m.way.highway)) continue;
      const s = matchLink(pts, l, idxSurface, gs);
      if (s && s.share >= 0.4) continue;
    }
    delete fix[l.id];
    drop.add(l.id); dropKm += l.lengthM / 1000;
  }
}
console.log(`高速の道 ${M.length} 本 → 区間 ${segs.length}、消す区間（高速に分類されていないもの）${drop.size}（${dropKm.toFixed(0)} km）、一般道と接する点 ${contacts.length}`);

// 接する点に終わる・始まる高速側の区間の向き（25 m 先まで）。つないだ相手で折り返しになる組を避けるため（DEC-049）
const flowAt = new Map(); // 接する点 → { in: [終わる向き], out: [始まる向き] }
{
  const dirOf = (p) => { // 点の並びの始まりの向き
    let s = 0, i = 1;
    for (; i < p.length - 1; i++) { s += Math.hypot(X(p[i][0]) - X(p[i - 1][0]), Y(p[i][1]) - Y(p[i - 1][1])); if (s >= 25) break; }
    return Math.atan2(Y(p[i][1]) - Y(p[0][1]), X(p[i][0]) - X(p[0][0]));
  };
  const at = (k) => flowAt.get(k) ?? flowAt.set(k, { in: [], out: [] }).get(k);
  for (const { w, p } of segs) if (!w.surface) { at(key(p[0])).out.push(dirOf(p)); at(key(p.at(-1))).in.push(dirOf([...p].reverse()) + Math.PI); }
}
const HAIRPIN = Math.cos((120 * Math.PI) / 180), BACK = 60; // 120° を超える曲がりしかできない相手に足す点数
/** 一般道の側で、その点から出られる向き（out）と、その点へ入ってくる向き（in）。node: 端の交差点につなぐときのその交差点 */
function surfaceDirs(e, seg, node, touch) {
  const out = [], inn = [], two = (l) => !l.oneway || fix[l.id]?.[2] === 1;
  const add = (p, l, fwd) => { // p: その点から離れる向きの点の並び。fwd: 区間の向きと同じか
    let s = 0, i = 1;
    for (; i < p.length - 1; i++) { s += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); if (s >= 25) break; }
    const h = Math.atan2(p[i][1] - p[0][1], p[i][0] - p[0][0]);
    if (fwd || two(l)) out.push(h);
    if (!fwd || two(l)) inn.push(h + Math.PI);
  };
  if (node) for (const f of touch.get(node) ?? []) { if (f.l.from === node) add(f.p, f.l, true); if (f.l.to === node) add([...f.p].reverse(), f.l, false); }
  else { const h = Math.atan2(e.p[seg][1] - e.p[seg - 1][1], e.p[seg][0] - e.p[seg - 1][0]); out.push(h); inn.push(h); if (two(e.l)) { out.push(h + Math.PI); inn.push(h + Math.PI); } }
  return { out, in: inn };
}
const FAR = 120; // 一般道を探す範囲（m）
const gone = new Set(JSON.parse(fs.readFileSync(F('gone.json'))).ids.map(([id]) => id)); // 今はない道（読み込みのとき先に外す）には、出入口をつながない
const best = new Map(); // 接する点 → { score, link, t, node, d }
for (const [k, set] of need) {
  const f = `${DIR}/c/${k}.json.gz`;
  if (!fs.existsSync(f)) continue;
  const c = readChunk(f), nd = new Map(c.nodes.map((n) => [n.id, n]));
  const cand = c.links.filter((l) => (l.roadClass !== 'expressway' || keep.has(l.id)) && !drop.has(l.id) && !gone.has(l.id) && !l.noMotor).map((l) => {
    const A = nd.get(l.from), B = nd.get(l.to), p = [[A.x, A.y], ...(l.shape || []), [B.x, B.y]];
    let b = [Infinity, Infinity, -Infinity, -Infinity];
    for (const q of p) b = [Math.min(b[0], q[0]), Math.min(b[1], q[1]), Math.max(b[2], q[0]), Math.max(b[3], q[1])];
    return { l, p, b, A, B };
  });
  const touch = new Map();
  for (const e of cand) for (const n of new Set([e.l.from, e.l.to])) (touch.get(n) ?? touch.set(n, []).get(n)).push(e);
  for (const ct of set) {
    const x = X(ct.x), y = Y(ct.y), flow = flowAt.get(ct.k);
    for (const o of ct.other) {
      const q = o.w.p, a = q[Math.max(0, o.at - 1)], z = q[Math.min(q.length - 1, o.at + 1)];
      const ox = X(z[0]) - X(a[0]), oy = Y(z[1]) - Y(a[1]), oL = Math.hypot(ox, oy) || 1;
      const major = /^(trunk|primary|secondary)/.test(o.w.highway);
      for (const e of cand) {
        if (e.b[0] > x + FAR || e.b[2] < x - FAR || e.b[1] > y + FAR || e.b[3] < y - FAR) continue;
        let total = 0, bd = FAR, bs = 0, cos = 0, seg = 1;
        for (let i = 1; i < e.p.length; i++) {
          const [ax, ay] = e.p[i - 1], dx = e.p[i][0] - ax, dy = e.p[i][1] - ay, L = Math.hypot(dx, dy);
          if (L > 0) {
            const u = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (L * L))), d = Math.hypot(ax + dx * u - x, ay + dy * u - y);
            if (d < bd) { bd = d; bs = total + u * L; cos = Math.abs((dx * ox + dy * oy) / (L * oL)); seg = i; }
          }
          total += L;
        }
        if (bd >= FAR || (ct.near && bd > 45)) continue; // 新しい一般道どうしの続きは、すぐ近くの道だけ
        const wide = /national|prefectural|major_local|municipal|expressway/.test(e.l.roadClass);
        const sameName = o.w.name && e.l.name && (e.l.name.includes(o.w.name) || o.w.name.includes(e.l.name));
        if (bd > 40 && !wide) continue; // 40 m より先は、広い道だけ（取り付け道路が元のデータより新しいとき）
        // 近さを基本に、向きの違い・道の格の違いを足し、同じ名前なら引く
        const score = bd + (cos < 0.8 ? 25 : 0) + (major && !wide ? (ct.near ? 25 : 70) : 0) - (sameName ? 15 : 0);
        // 高速から出てくる車・高速へ入る車が、折り返さないと使えない相手は後回しにする（DEC-049）
        let back = 0;
        if (flow) {
          const end = bs <= 25 || total - bs <= 25 ? (bs <= total - bs ? e.l.from : e.l.to) : null, sd = surfaceDirs(e, seg, end, touch);
          for (const h of flow.in) if (!sd.out.some((q) => Math.cos(q - h) >= HAIRPIN)) back += BACK;
          for (const h of flow.out) if (!sd.in.some((q) => Math.cos(q - h) >= HAIRPIN)) back += BACK;
        }
        const cur = best.get(ct.k);
        if (score <= 100 && (!cur || cur.score > 100 || score + back < cur.score + cur.back)) best.set(ct.k, { score, back, link: e.l, t: bs / total, total, bs, d: bd, A: e.A, B: e.B });
      }
    }
  }
}
const nodes = [], nodeIdx = new Map(), strings = [], strIdx = new Map(), splits = {};
const str = (s) => { if (s == null) return -1; if (!strIdx.has(s)) { strIdx.set(s, strings.length); strings.push(s); } return strIdx.get(s); };
const joined = new Map(); // 接する点 → 節の番号
const addNode = (id, x, y, gsi = 0) => { if (!nodeIdx.has(id)) { nodeIdx.set(id, nodes.length); nodes.push(gsi ? [id, x, y, 1] : [id, x, y]); } return nodeIdx.get(id); };
const stat = { node: 0, split: 0, none: 0 };
for (const ct of contacts) {
  const b = best.get(ct.k);
  if (!b || b.score > 100) {
    stat.none++;
    if (process.argv.includes('--debug')) console.log('つなげない', (L0 + ct.x / K).toFixed(5), (A0 + ct.y / K).toFixed(5), ct.other.map((o) => `${o.w.highway} ${o.w.name ?? ''}`).join(' / '), b ? `${b.link.name} ${b.d.toFixed(0)} m 点数 ${b.score.toFixed(0)}` : '相手なし');
    continue;
  }
  const near = b.bs <= 25 || b.total - b.bs <= 25;
  if (near) {
    const n = b.bs <= b.total - b.bs ? b.A : b.B;
    joined.set(ct.k, addNode(n.id, Math.round((n.lon - L0) * K), Math.round((n.lat - A0) * K), 1));
    stat.node++;
  } else {
    const i = addNode(`j${ct.x.toString(36)}.${ct.y.toString(36)}`, ct.x, ct.y);
    joined.set(ct.k, i);
    (splits[b.link.id] ??= []).push([Math.round(b.t * 1e4) / 1e4, i]);
    stat.split++;
  }
}
for (const v of Object.values(splits)) v.sort((a, b) => a[0] - b[0]);
console.log(`つないだ点: 交差点 ${stat.node}・区間の途中 ${stat.split}、つなげなかった点 ${stat.none}`);

// ---- 書き出し
/** 1.2 m までのずれで点を減らす（Douglas–Peucker） */
function simplify(p) {
  const keep = new Uint8Array(p.length); keep[0] = keep[p.length - 1] = 1;
  const st = [[0, p.length - 1]];
  while (st.length) {
    const [a, b] = st.pop();
    const ax = X(p[a][0]), ay = Y(p[a][1]), dx = X(p[b][0]) - ax, dy = Y(p[b][1]) - ay, L = Math.hypot(dx, dy);
    let m = 1.2, mi = -1;
    for (let i = a + 1; i < b; i++) {
      const px = X(p[i][0]) - ax, py = Y(p[i][1]) - ay, d = L > 0 ? Math.abs(px * dy - py * dx) / L : Math.hypot(px, py);
      if (d > m) { m = d; mi = i; }
    }
    if (mi > 0) { keep[mi] = 1; st.push([a, mi], [mi, b]); }
  }
  return p.filter((_, i) => keep[i]);
}
/** 都市高速（最高速度の印がないとき 60 km/h、番号だけの路線番号もそのまま使う） */
const CITY = new Set(['shutoko', 'hanshin', 'nagoyaExp', 'fukuokaExp', 'kitakyushuExp']);
const num = (v) => { const m = /^(\d{2,3})$/.exec(String(v ?? '').trim()); const n = m ? Number(m[1]) : NaN; return n >= 20 && n <= 120 ? n : null; };
const nodeOf = (q0) => {
  const k = alias.get(key(q0)) ?? key(q0), q = unkey(k);
  return joined.get(k) ?? addNode(`${use.get(k)?.surface === use.get(k)?.m ? 's' : 'h'}${q[0].toString(36)}.${q[1].toString(36)}`, q[0], q[1]);
};
const links = [];
let km = 0;
for (const { w, p } of segs) {
  const a = nodeOf(p[0]), b = nodeOf(p.at(-1));
  if (a === b) continue;
  const ramp = /_link$/.test(w.highway), sp = num(w.maxspeed);
  const cls = /^trunk/.test(w.highway) ? 0 : /^(primary|secondary)/.test(w.highway) ? 1 : 2; // 国道・県道・市道
  const speed = sp ?? (w.surface ? [50, 40, 30][cls] : ramp ? 40 : CITY.has(w.sys) ? 60 : /^motorway/.test(w.highway) ? 80 : 60);
  const name = w.name ? w.name.split(';')[0].replace(/\s*[（(][^）)]*[A-Za-z][^）)]*[）)]\s*$/, '').replace(/^アネスト岩田\s*/, '').trim() : null;
  const ref = w.ref ? w.ref.split(/[;,]/).map((s) => s.trim()).filter((s) => /^[A-Z]+\d*[A-Z]?$/.test(s) || CITY.has(w.sys))[0] ?? w.ref.split(/[;,]/).map((s) => (/^\d+$/.test(s.trim()) ? `国道${s.trim()}号` : s.trim()))[0] : null;
  const refS = w.surface ? refText(idxAll.ways[w.src], { roadClass: ['national', 'prefectural', 'municipal'][cls] }, prefOf) : ref;
  const kind = w.surface ? 2 + cls + (w.oneway ? 0 : 3) : ramp ? 1 : 0; // 2〜4: 新しい国道・県道・市道（一方通行）、5〜7: 同じく両方向
  const s = simplify(p), d = [];
  // 形の差分は、つないだ節の座標（国土地理院の交差点に寄せたもの）からではなく節の番号の座標から数える
  let [, x, y] = nodes[a];
  for (const q of s.slice(1, -1)) { d.push(q[0] - x, q[1] - y); [x, y] = q; }
  links.push([a, b, kind, str(name), str(refS), speed, sp ? 1 : 0, w.lanes ?? 0, str(w.sys), w.structure === 'bridge' ? 1 : w.structure === 'tunnel' ? 2 : 0, d]);
  km += lenOf(p) / 1000;
}
const out = { meta: { source: '© OpenStreetMap contributors（ODbL）', date: osm.meta.date, base: osm.meta.base, scale: K, origin, builtFor: index.builtOn }, strings, nodes, links, drop: [...drop], free: [...free], keep: [...keep], fix, splits };
fs.writeFileSync(OUT, zlib.gzipSync(JSON.stringify(out), { level: 9 }));
console.log(`無料になった区間 ${free.size}・高速の分類だが一般道として残す区間 ${keep.size}・名前を付け直した一般道 ${Object.keys(fix).length}\n区間 ${links.length}（片道の延べ ${km.toFixed(0)} km）・節 ${nodes.length} → ${OUT} ${(fs.statSync(OUT).size / 1024).toFixed(0)} KB`);
