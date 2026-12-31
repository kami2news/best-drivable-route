// 国道・県道が、地図の継ぎ目などにある 15 m までの「名前のない市道」で切れている所をつなぐ（DEC-054）。
// 使い方: REGION=<地域> node --max-old-space-size=8000 tools/fix-seams.mjs [--dry]   tools/fix-joins.mjs の後に流す。何度流しても同じ結果になる
// 国土地理院の道路中心線では、国道の途中の 1〜数 m だけが幅「3m未満」の市道になっている所がある（例: 千葉県多古町の国道296号 2.1 m）。
// 遠くへの経路は幹線だけの区画（m）を読むので、そこで国道が切れて大回りになる。tools/fix-joins.mjs の 4 は幅 3 m 以上の市道だけを足すので、残っていた。
// 直すのは、同じ番号の道の端どうし（その番号の区間が 1 本だけの交差点）で、幹線だけでは 150 m 以内に行き着けない所。
// 間の市道は、となりの国道・県道と同じ道として扱う（番号・名前・幅・制限速度をそろえ、m にも入れる）
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

export const SEAM = { maxM: 15, detourM: 150 };
const MAJOR = /^(national|prefectural|major_local)$/;
const canLeave = (l, id) => !l.oneway || l.from === id, canEnter = (l, id) => !l.oneway || l.to === id; // 端 id から出る向き・端 id へ来る向きに走れるか

/** 幹線だけの網で s から e まで行く距離（max を超えたら Infinity） */
function reach(out, s, e, max) {
  const D = new Map([[s, 0]]), h = [[0, s]];
  while (h.length) {
    let i = 0;
    for (let j = 1; j < h.length; j++) if (h[j][0] < h[i][0]) i = j;
    const [d, n] = h.splice(i, 1)[0];
    if (n === e) return d;
    if (d > max) return Infinity;
    if (d > D.get(n)) continue;
    for (const [t, m] of out.get(n) ?? []) if (d + m < (D.get(t) ?? Infinity)) { D.set(t, d + m); h.push([d + m, t]); }
  }
  return Infinity;
}

/**
 * つなぐ市道を決める。links: すべての区間、mainIds: 幹線だけの区画にある区間の番号
 * 返り値: [{ ref, m, ids: 間の市道の番号, like: 手本にする国道・県道の区間 }]
 */
export function findSeams(links, mainIds, c = SEAM) {
  const major = new Map(), minor = new Map(), out = new Map();
  const put = (m, k, v) => (m.get(k) ?? m.set(k, []).get(k)).push(v);
  const arc = (l) => { put(out, l.from, [l.to, l.lengthM]); if (!l.oneway) put(out, l.to, [l.from, l.lengthM]); };
  const byId = new Map();
  for (const l of links) {
    byId.set(l.id, l);
    if (mainIds.has(l.id)) arc(l);
    if (MAJOR.test(l.roadClass)) { if (l.ref) { put(major, l.from, l); put(major, l.to, l); } }
    else if (l.roadClass !== 'expressway' && l.roadClass !== 'motorway' && l.lengthM <= c.maxM && !l.restrictions?.noEntry && !mainIds.has(l.id)) { put(minor, l.from, [l.to, l]); put(minor, l.to, [l.from, l]); }
  }
  const cand = [];
  for (const [s, ls] of major) {
    if (!minor.has(s)) continue;
    const best = new Map([[s, 0]]), via = new Map(), q = [s];
    while (q.length) { const n = q.shift(); for (const [t, l] of minor.get(n) ?? []) { const d = best.get(n) + l.lengthM; if (d <= c.maxM && d < (best.get(t) ?? Infinity)) { best.set(t, d); via.set(t, [n, l.id]); q.push(t); } } }
    for (const [e, m] of best) {
      if (e <= s || !major.has(e)) continue;
      for (const ref of new Set(ls.map((l) => l.ref))) {
        const A = ls.filter((l) => l.ref === ref), B = major.get(e).filter((l) => l.ref === ref);
        if (A.length !== 1 || B.length !== 1 || A[0] === B[0]) continue;
        const ids = [];
        for (let x = e; x !== s; x = via.get(x)[0]) ids.push(via.get(x)[1]);
        cand.push({ ref, m, s, e, ids, a: A[0], b: B[0] });
      }
    }
  }
  const res = [], used = new Set();
  for (const k of cand.sort((x, y) => x.m - y.m)) {
    // 走れる向きのどれかで、幹線だけでは近くに行き着けない所だけ
    const fwd = canEnter(k.a, k.s) && canLeave(k.b, k.e), back = canEnter(k.b, k.e) && canLeave(k.a, k.s);
    if (!(fwd && reach(out, k.s, k.e, k.m + c.detourM) > k.m + c.detourM) && !(back && reach(out, k.e, k.s, k.m + c.detourM) > k.m + c.detourM)) continue;
    for (const id of k.ids) if (!used.has(id)) { used.add(id); arc(byId.get(id)); }
    res.push({ ref: k.ref, m: +k.m.toFixed(1), at: k.s, ids: k.ids, like: k.a.lengthM >= k.b.lengthM ? k.a : k.b });
  }
  return res;
}

/** 市道 l を、手本の国道・県道 like と同じ道にする */
export function dressAs(l, like) {
  const n = { ...l };
  for (const k of ['name', 'ref', 'roadClass', 'widthRange', 'widths', 'speedLimitKmh', 'speedKmh', 'laneCount', 'residential']) { if (like[k] === undefined) delete n[k]; else n[k] = like[k]; }
  n.sources = { ...(l.sources ?? {}), ref: 'となりの区間（DEC-054）' };
  return n;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { readChunk, writeChunk } = await import('./chunk-io.mjs'), { DIR } = await import('./region.mjs');
  const DRY = process.argv.includes('--dry'), index = JSON.parse(fs.readFileSync(`${DIR}/index.json`));
  const mainIds = new Set(), links = new Map(), nodes = new Map();
  for (const k of index.main) for (const l of readChunk(`${DIR}/m/${k}.json.gz`).links) mainIds.add(l.id);
  for (const k of index.chunks) {
    const c = readChunk(`${DIR}/c/${k}.json.gz`), keep = new Set();
    for (const l of c.links) if (!links.has(l.id) && (MAJOR.test(l.roadClass) || mainIds.has(l.id) || l.lengthM <= SEAM.maxM)) { links.set(l.id, l); keep.add(l.from); keep.add(l.to); }
    for (const n of c.nodes) if (keep.has(n.id)) nodes.set(n.id, n);
  }
  const seams = findSeams(links.values(), mainIds), fix = new Map();
  for (const s of seams) {
    const n = nodes.get(s.at);
    console.log(`${s.ref}\t${s.m} m\t${n.lat.toFixed(5)},${n.lon.toFixed(5)}`);
    for (const id of s.ids) if (!fix.has(id)) fix.set(id, dressAs(links.get(id), s.like));
  }
  let files = 0;
  if (!DRY && fix.size) {
    for (const k of index.chunks) { const f = `${DIR}/c/${k}.json.gz`, c = readChunk(f); let hit = 0; c.links = c.links.map((l) => (fix.has(l.id) ? (hit++, fix.get(l.id)) : l)); if (hit) { writeChunk(f, c); files++; } }
    for (const k of index.main) {
      const f = `${DIR}/m/${k}.json.gz`, c = readChunk(f), nd = new Set(c.nodes.map((n) => n.id)), have = new Set(c.links.map((l) => l.id));
      let hit = 0;
      for (let again = true; again;) {
        again = false;
        for (const [id, l] of fix) if (!have.has(id) && (nd.has(l.from) || nd.has(l.to))) { have.add(id); c.links.push(l); hit++; again = true; for (const q of [l.from, l.to]) if (!nd.has(q)) { nd.add(q); c.nodes.push(nodes.get(q)); } }
      }
      if (hit) { writeChunk(f, c); files++; }
    }
  }
  console.log(`つないだ所 ${seams.length}（市道 ${fix.size} 区間）、書き換えた区画 ${files}`);
}
