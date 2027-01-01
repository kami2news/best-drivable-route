// 高速道路の分岐・出口に、IC・JCT の名前と「○○方面」を付ける（DEC-055）。データは tools/gen-exits.mjs（OpenStreetMap）。
// 案内の形（model.steps）ができたあとで重ねる。データが読めないときや合うものがないときは、今までの「出口」「分岐」のまま
import { fetchData } from './net.js';
import { stepText } from './guidance.js';
import { gunzipJson } from './loader.js';

let cache = null;
/** 全国の IC・JCT の名前と行き先。1 回だけ読む */
export function loadExits(base, fetchFn = fetchData) {
  cache ??= fetchFn(new URL('data/regions/japan-exits.json.gz', base).href)
    .then((r) => { if (!r.ok) throw new Error(String(r.status)); return gunzipJson(r); })
    .then(indexExits).catch((e) => { cache = null; throw e; });
  return cache;
}

/** 地図に出す IC・JCT・SA・PA の名前。同じ名前（上りと下り、入口ごとに分かれた点）は 3 km 以内を 1 つにまとめ、真ん中に置く */
export function placeNames(json) {
  const by = new Map();
  for (const [x, y, n] of json.junctions) {
    const name = json.names[n].normalize('NFKC').replace(/\((上り|下り|内回り|外回り)\)/g, '').replace(/[、\/](SIC|スマートIC)/, ' スマートIC').split('、')[0].trim();
    if (!/(IC|JCT|SA|PA)$/.test(name)) continue;
    const list = by.get(name) ?? by.set(name, []).get(name), k = 1.1132 * Math.cos(((json.base[1] + y / json.scale) * Math.PI) / 180);
    const c = list.find((v) => Math.hypot((v.x / v.n - x) * k, (v.y / v.n - y) * 1.1132) < 3000);
    if (c) { c.x += x; c.y += y; c.n++; } else list.push({ x, y, n: 1 });
  }
  return [...by].flatMap(([name, list]) => list.map((v) => ({ name, lon: +(json.base[0] + v.x / v.n / json.scale).toFixed(5), lat: +(json.base[1] + v.y / v.n / json.scale).toFixed(5) })));
}

const CELL = 20; // 1e-5 度の 20 倍（約 20 m）の升目
export function indexExits(json) {
  const grid = new Map(), put = (kind, x, y, v) => { const k = `${kind}${Math.floor(x / CELL)},${Math.floor(y / CELL)}`; (grid.get(k) ?? grid.set(k, []).get(k)).push([x, y, ...v]); };
  for (const [x, y, n] of json.junctions) put('j', x, y, [json.names[n]]);
  for (const [x, y, dx, dy, n, r] of json.dest) put('d', x, y, [dx, dy, json.names[n], r == null ? null : json.names[r]]);
  const near = (kind, lon, lat, m) => {
    const x = (lon - json.base[0]) * json.scale, y = (lat - json.base[1]) * json.scale, kx = 1.1132 * Math.cos((lat * Math.PI) / 180), out = [];
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const r of grid.get(`${kind}${Math.floor(x / CELL) + i},${Math.floor(y / CELL) + j}`) ?? []) { const d = Math.hypot((r[0] - x) * kx, (r[1] - y) * 1.1132); if (d <= m) out.push([d, r]); }
    return out.sort((a, b) => a[0] - b[0]).map((o) => o[1]);
  };
  return {
    places: () => placeNames(json),
    nameAt: (lon, lat) => near('j', lon, lat, 4)[0]?.[2] ?? null,
    /**
     * 道 { pts, name, rivals } の行き先。pts は [経度, 緯度] の並び、rivals は同じ所から出るほかの道の線。
     * 次の点がこの道の線の上にあるものを選ぶ。分かれ始めは道どうしが 1 m ほどしか離れていないので、道の名前でも確かめ、決まらなければ付けない
     */
    destOf: ({ pts, name = null, rivals = [] }) => {
      const hits = [], own = name?.normalize('NFKC');
      for (const [x, y, dx, dy, text, road] of near('d', ...pts[0], 4)) {
        const p = [json.base[0] + (x + dx) / json.scale, json.base[1] + (y + dy) / json.scale], off = offLine(pts, p);
        if (off > 1.6 || (road && own && road !== own)) continue;
        const sure = !!road && road === own;
        if (sure || rivals.every((r) => offLine(r, p) > off + 0.3)) hits.push({ off, text, sure });
      }
      hits.sort((a, b) => b.sure - a.sure || a.off - b.off);
      const [h, k] = hits;
      return !h || (k && k.text !== h.text && k.sure === h.sure && k.off - h.off < 0.3) ? null : h.text;
    },
  };
}

/** 点 p から線 pts までの距離（m） */
function offLine(pts, p) {
  const mx = 111320 * Math.cos((p[1] * Math.PI) / 180), P = pts.map((q) => [(q[0] - p[0]) * mx, (q[1] - p[1]) * 111320]);
  let off = Infinity;
  for (let i = 1; i < P.length; i++) {
    const [a, b] = [P[i - 1], P[i]], vx = b[0] - a[0], vy = b[1] - a[1], t = Math.max(0, Math.min(1, -(a[0] * vx + a[1] * vy) / (vx * vx + vy * vy || 1)));
    off = Math.min(off, Math.hypot(a[0] + vx * t, a[1] + vy * t));
  }
  return off;
}

/**
 * 分岐の行き先を選ぶ。分かれ目の直前の短い連絡路には、先で分かれるもう一方の道の行き先が付いていることがある（高針JCT の「伊勢湾岸道」は 12 m の区間）。
 * 入った所に書かれた行き先を使い、それが 50 m より短い区間か、少し先の区間のものなら、次の分かれ目で進む道の行き先と食い違うときは、そちらにする
 */
function pickDest(lines, exits) {
  const found = lines.map((l) => ({ l, text: exits.destOf(l) })).filter((f) => f.text), a = found.find((f) => !f.l.split), b = found.find((f) => f.l.split);
  if (!a) return null;
  const weak = a.l !== lines[0] || a.l.m < 50, shares = b && a.text.split('・').some((t) => b.text.split('・').includes(t));
  return weak && b && !shares ? b.text : a.text;
}

/** 案内に名前と行き先を付ける。付けた数を返す */
export function nameExits(steps, exits) {
  let n = 0;
  for (const st of steps) {
    if (!st.lines?.length) continue;
    const name = st.highway ? exits.nameAt(...st.lines[0].pts[0]) : null;
    if (name) st.where = st.where === '出口' && !/(出口|JCT|SA|PA|TB)$/.test(name) ? `${name}出口` : name;
    st.dest = pickDest(st.lines, exits);
    if (name || st.dest) n++;
  }
  for (const st of steps) if (st.text) st.text = stepText(st);
  return n;
}
