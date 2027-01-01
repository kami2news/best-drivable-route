// 一時停止の見分け（DEC-041）。道路網には「この交差点に一時停止がある」ことしか入っていないので、
//  1. 規制データの点の向きから、自分が入る側の標識か、横道の標識かを見分ける
//  2. 自分側のうち、見落としやすい所（広い道に出る・長く止まらずに走ってきた後）だけを声の対象にする
// 分からないときは「自分側かもしれない」として画面に残す（消すのは、横道のものと言える所だけ）
import { fetchData } from './net.js';
import { resolveWidth } from '../engine/scoring.js';

const RANK = { expressway: 6, motorway: 6, national: 5, major_local: 4, prefectural: 4, municipal: 3, residential: 1, alley: 0 };
/** 長く止まらずに走ってきた、とみなす距離 */
export const LONG_RUN_M = 400;

let indexCache = null;
const cellCache = new Map();
async function readJson(res) { return JSON.parse(await new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).text()); }
/** 経路の通る所の、一時停止の点 [[経度, 緯度], …] */
export async function loadStops(base, line, fetchFn = fetchData) {
  indexCache ??= fetchFn(new URL('data/stops/index.json', base).href).then(async (r) => { if (!r.ok) throw new Error(String(r.status)); return new Set(await r.json()); });
  const index = await indexCache.catch((e) => { indexCache = null; throw e; }), keys = new Set();
  for (const [lon, lat] of line) for (const d of [-0.0003, 0.0003]) for (const e of [-0.0003, 0.0003]) keys.add(`${Math.floor((lon + d) * 10)}_${Math.floor((lat + e) * 10)}`);
  const parts = await Promise.all([...keys].filter((k) => index.has(k)).map((k) => {
    if (!cellCache.has(k)) cellCache.set(k, fetchFn(new URL(`data/stops/${k}.json.gz`, base).href).then((r) => { if (!r.ok) throw new Error(String(r.status)); return readJson(r); }).then((flat) => {
      const [gx, gy] = k.split('_').map(Number), out = [];
      let x = gx * 1e4, y = gy * 1e4;
      for (let i = 0; i < flat.length; i += 2) { x += flat[i]; y += flat[i + 1]; out.push([x / 1e5, y / 1e5]); }
      return out;
    }).catch((e) => { cellCache.delete(k); throw e; }));
    return cellCache.get(k);
  }));
  return parts.flat();
}

const angle = (a, b) => { const d = Math.abs(a - b) % (2 * Math.PI); return d > Math.PI ? 2 * Math.PI - d : d; };
const strength = (l) => ({ rank: RANK[l.roadClass] ?? 0, w: resolveWidth(l, { widthM: 1.7, heightM: 1.6, lengthM: 4.5 }).widthM ?? 0 });
// a が b よりはっきり広い道か（格が上、または同じ格で幅が 1.3 倍以上）
const wider = (a, b) => a.rank > b.rank || (a.rank === b.rank && a.w > b.w * 1.3 && b.w > 0);

/** 点を、近くの交差点から引けるようにまとめる */
export function indexPoints(points) {
  const m = new Map();
  for (const p of points ?? []) { const k = `${Math.round(p[0] * 2000)},${Math.round(p[1] * 2000)}`; (m.get(k) ?? m.set(k, []).get(k)).push(p); }
  return m;
}

/**
 * 1 つの交差点に、ある道から入るときの見分け。
 *  - 自分側: 点が入ってくる道の側にある、または、出る先・横切る道のほうが広い
 *  - 横道のもの: 横道の側にはっきり点があり、自分側かもしれない点がひとつもなく、こちらの道が細くないとき
 *  - 画面から消す（hidden）のは、そのうち、県道以上を走っていて横の道がみな格下のときだけ（DEC-043）。
 *    OpenStreetMap の一時停止 4,809 か所と突き合わせて、止まる側を誤って消すのは 3 か所（tools/stop-check.mjs）
 *    横の道が道路網に入っていない所（幹線だけを読んだ区間）は、点が道の向きの横にあるときに消す（DEC-056）
 * @param legs [[link, 交差点から見た向き（ラジアン）], …]
 */
export function judgeStop(node, legs, inn, out, near, { mLon, turning = false }) {
  let hit = 0, sure = 0, vague = 0, aside = 0;
  const gx = Math.round(node.lon * 2000), gy = Math.round(node.lat * 2000), mine = legs.find(([l]) => l === inn)?.[1];
  for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const p of near.get(`${gx + a},${gy + b}`) ?? []) {
    const dx = (p[0] - node.lon) * mLon, dy = (p[1] - node.lat) * 111320, d = Math.hypot(dx, dy);
    if (d > 18) continue;
    const t = Math.atan2(dy, dx), [best, e] = legs.map(([l, u]) => [l, angle(u, t)]).sort((x, y) => x[1] - y[1])[0];
    if (d >= 1.5 && e > 0.6) aside++;
    if (d >= 1.5 && best === inn && e <= 0.6) hit++;
    else if (d >= 1.5 && e <= 0.6 && angle(mine ?? t, t) > 0.8) sure++;
    else if (d < 1.5 || angle(mine ?? t, t) < 1.2) vague++; // どの道のものか決められず、自分側かもしれない
  }
  const me = strength(inn), cross = legs.map(([l]) => l).filter((l) => l !== inn && (turning || l !== out)).map(strength), lesser = cross.some((c) => wider(c, me)),
    main = me.rank >= 4 && cross.length > 0 && cross.every((c) => me.rank > c.rank);
  const other = !hit && !lesser && sure > 0 && !vague;
  // 遠くへの経路の途中では、幹線だけの道路網なので横の細い道が入っていない（DEC-056）。県道以上の道の途中で、点がどちらの向きの側にもなければ、その横道のもの
  const bare = legs.length === 2 && legs.every(([l]) => strength(l).rank >= 4) && !hit && !vague && aside > 0;
  return { mine: hit || lesser ? true : other || bare ? false : null, wider: lesser, hidden: (other && main) || bare };
}

/**
 * model.hazards の一時停止に、次の印を付ける:
 *   mine: true = 自分側・false = 横道のものらしい・null = 分からない ／ wider: 出る先・横切る道のほうが広い
 *   voice: 声で伝える ／ hidden: 画面にも出さない（judgeStop の説明）
 * @param points loadStops の結果。null なら道の大小だけで見る（画面からは何も消さない）
 * @param coordsOf (link, dir) => [[経度, 緯度], …]
 */
export function classifyStops(model, graph, coordsOf, points = null) {
  const stops = model.hazards.filter((h) => h.kind === 'stop' && h.nodeId);
  if (!stops.length) return model;
  const want = new Map(stops.map((h) => [h.nodeId, []])), { mLon } = model;
  for (const l of graph.links.values()) { want.get(l.from)?.push([l, 'f']); want.get(l.to)?.push([l, 'r']); }
  const near = indexPoints(points);
  let lastHalt = 0; // 最後に止まるか曲がった所
  const halts = [...model.nodesAlong.filter((n) => n.signal).map((n) => n.at), ...model.steps.filter((s) => s.kind === 'turn' && s.maneuver !== 'straight').map((s) => s.at)].sort((a, b) => a - b);
  let hi = 0;
  for (const h of stops) {
    const node = graph.node(h.nodeId), i = model.linksAlong.findIndex((x) => Math.abs(x.at1 - h.at0) < 0.01), inn = model.linksAlong[i]?.link, out = model.linksAlong[i + 1]?.link;
    while (hi < halts.length && halts[hi] < h.at0 - 5) lastHalt = Math.max(lastHalt, halts[hi++]);
    const legs = want.get(h.nodeId);
    if (!inn) continue;
    const bear = (l, dir) => { // 交差点から見た、その道の向き（8 m ほど先）
      const pts = coordsOf(l, dir), q = pts.find((p) => Math.hypot((p[0] - node.lon) * mLon, (p[1] - node.lat) * 111320) >= 8) ?? pts.at(-1);
      return Math.atan2((q[1] - node.lat) * 111320, (q[0] - node.lon) * mLon);
    };
    const dirs = legs.map(([l, dir]) => [l, bear(l, dir)]);
    const turning = model.steps.some((x) => x.kind === 'turn' && Math.abs(x.at - h.at0) < 1 && Math.abs(x.angle ?? 0) >= 45);
    Object.assign(h, judgeStop(node, dirs, inn, out, near, { mLon, turning }));
    h.voice = h.mine === true && (h.wider || h.at0 - lastHalt >= LONG_RUN_M);
    if (h.mine) lastHalt = Math.max(lastHalt, h.at0);
  }
  return model;
}
