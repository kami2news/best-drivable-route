// 道路網の区画を小さく書く形式（DEC-034）。関東全域に広げると、いままでの形（区間ごとの JSON）では GitHub Pages の上限 1 GB を超えるため。
//  - 項目ごとに列で並べ、同じ値は辞書にする。形は差分の整数（0.1 m）、交差点の経緯度は ID から、区間の ID は rid と両端から作り直す
//  - 省くもの: classLevels（車の大きさの区分ごとの狭路レベル。幅から計算し直せる）と gsi.index（作るときの通し番号）
//  - 作り直して元と違う値になる項目は、そのまま別に持つ（x）。だから戻したものは省いた 2 つを除いて元と同じ
//  - どちらの形も unpackChunk で読める（いままでの形はそのまま返す）
import { hash36 } from './gsi-rdcl.js';

const idLonLat = (id) => { const [a, b] = id.split('.'); return b === undefined ? null : [parseInt(a, 36) / 1e5, parseInt(b, 36) / 1e5]; };
const r1 = (v) => Math.round(v * 10) / 10 + 0;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** 列: 数・真偽・null はそのまま、それ以外は辞書。ない所は番号の飛び飛びの一覧で持つ */
function column(rows, k) {
  const at = [], vals = [];
  let last = 0;
  rows.forEach((r, i) => { if (r[k] !== undefined) { at.push(i - last); last = i; vals.push(r[k]); } });
  const c = {};
  if (at.length < rows.length) c.at = at;
  if (vals.every((v) => v === null || typeof v !== 'object' && typeof v !== 'string')) {
    if (vals.length && vals.every((v) => v === vals[0])) c.c = vals[0]; else c.v = vals;
  } else {
    const dic = new Map();
    c.i = vals.map((v) => { const s = JSON.stringify(v); if (!dic.has(s)) dic.set(s, dic.size); return dic.get(s); });
    c.d = [...dic.keys()].map((s) => JSON.parse(s));
  }
  return c;
}
const copy = (v) => { // JSON の値だけの写し（structuredClone は小さい物が何十万個もあると遅い）
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map(copy);
  const o = {};
  for (const k in v) o[k] = copy(v[k]);
  return o;
};
function readColumn(c, k, rows) {
  const n = c.at ? c.at.length : rows.length;
  let row = 0;
  for (let j = 0; j < n; j++) {
    row = c.at ? row + c.at[j] : j;
    const v = c.d ? c.d[c.i[j]] : 'c' in c ? c.c : c.v[j];
    // 書き換えられても他の区間に響かないよう、入れ物は 1 つずつ作る
    rows[row][k] = v !== null && typeof v === 'object' ? copy(v) : v;
  }
}

const NODE_OWN = new Set(['id', 'x', 'y', 'lon', 'lat']);
const LINK_OWN = new Set(['id', 'from', 'to', 'shape', 'widths', 'gsi', 'classLevels', 'residential']);

export function packChunk({ nodes, links, pois = [] }) {
  const idx = new Map(nodes.map((n, i) => [n.id, i]));
  const out = { v: 2, n: { id: nodes.map((n) => n.id), xy: [], col: {} }, l: { ft: [], rid: [], sh: [], w: { at: [], t: [], v: [], m: [], c: [] }, col: {} }, pois };
  let px = 0, py = 0;
  for (const n of nodes) { const x = Math.round(n.x * 10), y = Math.round(n.y * 10); out.n.xy.push(x - px, y - py); px = x; py = y; }
  const keysOf = (rows, own) => [...new Set(rows.flatMap((r) => Object.keys(r)))].filter((k) => !own.has(k));
  for (const k of keysOf(nodes, NODE_OWN)) out.n.col[k] = column(nodes, k);
  const tpl = new Map(), gsi = [];
  links.forEach((l, i) => {
    const a = idx.get(l.from), b = idx.get(l.to);
    out.l.ft.push(a, b - a);
    out.l.rid.push(l.gsi?.rid ?? null);
    const sh = l.shape || [];
    out.l.sh.push(sh.length);
    let [x, y] = [Math.round(nodes[a].x * 10), Math.round(nodes[a].y * 10)];
    for (const q of sh) { const u = Math.round(q[0] * 10), v = Math.round(q[1] * 10); out.l.sh.push(u - x, v - y); x = u; y = v; }
    const w = l.widths?.length === 1 ? l.widths[0] : null;
    if (w) {
      const { valueM, medianM = null, coverage = null, ...t } = w, s = JSON.stringify(t);
      if (!tpl.has(s)) tpl.set(s, tpl.size);
      out.l.w.at.push(i); out.l.w.t.push(tpl.get(s)); out.l.w.v.push(valueM); out.l.w.m.push(medianM); out.l.w.c.push(coverage);
    }
    if (l.gsi) { const { rid, index, ...g } = l.gsi; gsi.push({ g }); } else gsi.push({});
  });
  out.l.w.d = [...tpl.keys()].map((s) => JSON.parse(s));
  out.l.g = column(gsi, 'g');
  for (const k of keysOf(links, LINK_OWN)) out.l.col[k] = column(links, k);
  // 戻してみて、元と違う項目を別に持つ
  const back = unpackChunk(structuredClone(out)), x = { n: [], l: [] };
  const strip = (l) => { const { classLevels, ...r } = l; if (r.gsi) { const { index, ...g } = r.gsi; r.gsi = g; } return r; };
  for (const [name, rows, got] of [['n', nodes, back.nodes], ['l', links.map(strip), back.links]]) rows.forEach((o, i) => {
    const d = {};
    for (const k of new Set([...Object.keys(o), ...Object.keys(got[i])])) if (!same(o[k], got[i][k])) d[k] = o[k] === undefined ? { __none: 1 } : o[k];
    if (Object.keys(d).length) x[name].push([i, d]);
  });
  if (x.n.length || x.l.length) out.x = x;
  return out;
}

export function unpackChunk(p) {
  if (p?.v !== 2) return p;
  let x = 0, y = 0;
  const nodes = p.n.id.map((id, i) => {
    x += p.n.xy[2 * i]; y += p.n.xy[2 * i + 1];
    const ll = idLonLat(id);
    return { id, x: r1(x / 10), y: r1(y / 10), lon: ll?.[0], lat: ll?.[1] };
  });
  for (const [k, c] of Object.entries(p.n.col)) readColumn(c, k, nodes);
  const links = [], sh = p.l.sh;
  let s = 0;
  for (let i = 0; i < p.l.rid.length; i++) {
    const A = nodes[p.l.ft[2 * i]], B = nodes[p.l.ft[2 * i] + p.l.ft[2 * i + 1]], rid = p.l.rid[i];
    const n = sh[s++], shape = [];
    let u = Math.round(A.x * 10), v = Math.round(A.y * 10);
    for (let j = 0; j < n; j++) { u += sh[s++]; v += sh[s++]; shape.push([r1(u / 10), r1(v / 10)]); }
    links.push({ id: `${rid}#${hash36(`${A.id}|${B.id}`)}`, from: A.id, to: B.id, widths: [], shape });
  }
  const w = p.l.w;
  for (let j = 0; j < w.at.length; j++) {
    const o = { valueM: w.v[j], ...w.d[w.t[j]] };
    if (w.m[j] !== null) o.medianM = w.m[j];
    if (w.c[j] !== null) o.coverage = w.c[j];
    links[w.at[j]].widths = [o];
  }
  const g = links.map(() => ({}));
  readColumn(p.l.g, 'g', g);
  for (const [k, c] of Object.entries(p.l.col)) readColumn(c, k, links);
  links.forEach((l, i) => { l.residential = l.roadClass === 'residential'; if (g[i].g) l.gsi = { rid: p.l.rid[i], ...g[i].g }; });
  for (const [name, rows] of [['n', nodes], ['l', links]]) for (const [i, d] of p.x?.[name] || []) for (const [k, v] of Object.entries(d)) if (v?.__none) delete rows[i][k]; else rows[i][k] = v;
  return { nodes, links, pois: p.pois };
}
