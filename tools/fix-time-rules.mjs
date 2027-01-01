// 時間帯の通行止め・一方通行が「終日」になっていた区間を直す（DEC-077）。REGION=<id> node --max-old-space-size=6000 tools/fix-time-rules.mjs [--dry] [--out x.json]
// JARTIC の時刻は先頭の 0 が落ちている県が多く（730-900）、4 桁だけを読んでいたため、読めない時間帯が終日扱いになっていた。規制をもう一度当てはめて、終日の規制がない区間だけを時間帯の規制に変える
import fs from 'node:fs';
import zlib from 'node:zlib';
import { readChunk, writeChunk } from './chunk-io.mjs';
import { decodeCompactJartic, matchLine, projector, isAllDay, windowLabel } from '../prep/fusion.js';
import { osmOneways } from '../prep/osm-dir.js';
import { DIR, F } from './region.mjs';
const id = process.env.REGION ?? 'shutoken', gz = (f) => JSON.parse(zlib.gunzipSync(fs.readFileSync(f))), index = JSON.parse(fs.readFileSync(`${DIR}/index.json`)), P = projector(index.origin), CL = new Set(['歩行者用道路', '自転車及び歩行者用道路', '車両通行止め']);
const osm = gz(F('osmroads.json.gz')), vote = osmOneways(osm, index.origin), recs = [], seenRec = new Set(), G = new Map(), C = 500;
for (const f of fs.readdirSync('data/regions').filter((x) => x.startsWith(`${id}-jartic-`))) for (const r of decodeCompactJartic(gz(`data/regions/${f}`))) {
  // 車両通行止めと一方通行は、全車が対象のものだけ（歩行者用道路は種別そのものが全車）。建てたときの applyJartic と同じ条件
  if (![1, 3, 5, 11].includes(r.code) || ((r.code === 5 || r.code === 11) && !r.allVehicles)) continue;
  for (const seg of r.segments) { if (seg.length < 2) continue; const p = seg.map(P), i = recs.push({ r, p, all: isAllDay(r.windows), blank: !!r.blank }) - 1; for (let k = 1; k < p.length; k++) { const [a, b] = [p[k - 1], p[k]], n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / (C / 2)) || 1; for (let t = 0; t <= n; t++) { const c = `${Math.floor((a[0] + ((b[0] - a[0]) * t) / n) / C)},${Math.floor((a[1] + ((b[1] - a[1]) * t) / n) / C)}`; (G.get(c) ?? G.set(c, new Set()).get(c)).add(i); } } }
}
// 幹線: 国道・県道・高速と、OpenStreetMap で名前・番号の分かる市道。ほか（住宅地の道など）は、規制がはっきりしなければ止める側に倒す
const major = (l) => /^(national|prefectural|major_local|expressway|motorway)$/.test(l.roadClass) || (l.roadClass === 'municipal' && ['name', 'ref', 'lanes'].some((k) => l.sources?.[k] === 'OSM'));
const isClosed = (l) => l.restrictions?.noEntry && !l.seasonal && (l.regulations ?? []).some((q) => q.source === 'JARTIC' && CL.has(q.kind)), timedC = (l) => l.timeRules?.some((q) => q.kind === 'closed');
const oneJ = (l) => l.oneway && l.sources?.oneway === 'JARTIC' && (l.regulations ?? []).some((q) => q.kind === '一方通行');
// 自転車及び歩行者用道路（標識 325 の 3）は、歩道を自転車も通れることを示すのにも使われる。OpenStreetMap で車の道と分かる区間では、車道の通行止めとみない
const car = osmOneways({ meta: osm.meta, ways: osm.ways.map((w) => { const q = [...w]; q[5] = 1; return q; }) }, index.origin), onCar = (p, m) => { const v = car(p, 8); return v[0] + v[1] > m * 0.6; };
// 国道・県道で幅員区分が 3〜5.5 m なのに、道路縁から測った幅が 2.1 m（下限の 7 割）もないもの: 溝や段差の線を測ったとみて、通れる最低の幅にとどめる（狭い道としての負荷は残る）
const isThin = (w) => /道路縁/.test(w.source ?? '') && w.valueM < 2.1, thin = (l) => /^(national|prefectural)$/.test(l.roadClass) && l.widthRange?.minM === 3 && l.widths?.length && l.widths.every(isThin);
const plan = new Map(), T = { 細い道は止める: 0, 断定しない: 0, 幅の直し: 0, 歩道の印: 0, 終日のまま: 0, 時間帯に直す: 0, 照合できず: 0, 時間帯の更新: 0, 一方通行を時間帯に: 0, 一方通行のまま: 0 }, km = {}, miss = [];
// 歩行者用道路（通学路など）が広い国道・県道や、OpenStreetMap で名前・番号の分かる車の道に付いたものは、並行する横の道の取り違えとみて、止めずに注意書きにする（点検の closureDoubt と同じ考え方）
const named = (l) => ['name', 'ref', 'lanes'].some((k) => l.sources?.[k] === 'OSM'), besides = (l, k) => k !== '車両通行止め' && (/^(national|prefectural|major_local)$/.test(l.roadClass) ? named(l) || l.widthRange?.minM >= 5.5 : l.roadClass === 'municipal' && named(l));
const soft = (l, q) => (besides(l, q.label.split(' は').at(-1)) ? { ...q, windows: [] } : q);
const rule = (r, kind, x = {}) => ({ kind, ...x, windows: r.windows, label: `${windowLabel(r.windows)} は${kind === 'oneway' ? '一方通行' : r.kind}` });
const files = (k) => fs.readdirSync(`${DIR}/${k}`).filter((f) => f.endsWith('.json.gz'));
for (const f of files('c')) {
  const c = readChunk(`${DIR}/c/${f}`), want = c.links.filter((l) => !plan.has(l.id) && (isClosed(l) || timedC(l) || oneJ(l) || thin(l) || l.closureDoubt)); if (!want.length) continue;
  const nd = new Map(c.nodes.map((n) => [n.id, n])), area = { nodes: c.nodes, links: c.links.filter((l) => nd.has(l.from) && nd.has(l.to)) }, ids = new Set(), cand = new Set();
  for (const l of want) { const a = nd.get(l.from), b = nd.get(l.to); if (!a || !b) continue; for (const [x, y] of [[a.x, a.y], ...(l.shape ?? []), [b.x, b.y]]) for (const d of [-1, 0, 1]) for (const e of [-1, 0, 1]) for (const i of G.get(`${Math.floor(x / C) + d},${Math.floor(y / C) + e}`) ?? []) ids.add(i); }
  const M = new Map(), X = c.nodes.reduce((a, n) => [Math.min(a[0], n.x), Math.min(a[1], n.y), Math.max(a[2], n.x), Math.max(a[3], n.y)], [1e9, 1e9, -1e9, -1e9]);
  for (const i of ids) { const q = recs[i]; for (const m of matchLine(area, q.p, { maxM: 8 })) (M.get(m.link.id) ?? M.set(m.link.id, []).get(m.link.id)).push({ ...q, dir: m.dir }); }
  for (const l of want) {
    const all = M.get(l.id) ?? [], kinds = new Set((l.regulations ?? []).map((q) => q.kind)), cl = all.filter((q) => q.r.code !== 11 && kinds.has(q.r.kind)), ow = all.filter((q) => q.r.code === 11), out = {};
    const a = nd.get(l.from), b = nd.get(l.to), line = a && b ? [[a.x, a.y], ...(l.shape ?? []), [b.x, b.y]] : null;
    if (l.closureDoubt && !major(l) && !l.restrictions?.noEntry) { out.close = true; T.細い道は止める++; plan.set(l.id, out); continue; }
    if (l.closureDoubt && !l.restrictions?.noEntry && !l.timeRules?.length && kinds.has('歩行者用道路')) out.doubt = true;
    if (isClosed(l) && line && [...kinds].filter((k) => CL.has(k)).join() === '自転車及び歩行者用道路' && onCar(line, l.lengthM)) { out.open = true; T.歩道の印++; km[l.roadClass] = (km[l.roadClass] ?? 0) + l.lengthM / 1000; }
    // 終日と書かれておらず時間が空欄の歩行者用道路（東京都に多い）と、番号のある両方向の国道・県道に重なる車両通行止めも、OpenStreetMap で車の道なら断定しない。住宅地の道は、止める側のまま（DEC-078）
    else if (isClosed(l) && line && onCar(line, l.lengthM) && cl.length && cl.every((q) => !q.all || (major(l) && q.r.code === 1 && q.blank) || (q.r.code === 5 && !l.oneway && /^(national|prefectural)$/.test(l.roadClass)))
      && cl.some((q) => q.all)) { out.open = out.doubt = true; T.断定しない++; km[l.roadClass] = (km[l.roadClass] ?? 0) + l.lengthM / 1000; }
    else if (isClosed(l) || timedC(l)) {
      if (!cl.length) { if (isClosed(l)) { T.照合できず++; miss.push([l.id, l.roadClass, [...kinds].join('+'), Math.round(l.lengthM)]); } } else if (cl.some((q) => q.all)) { if (isClosed(l)) T.終日のまま++; }
      else { const seen = new Set(); out.closed = cl.map((q) => soft(l, rule(q.r, 'closed'))).filter((q) => !seen.has(q.label) && seen.add(q.label)); if (isClosed(l)) { out.open = true; T.時間帯に直す++; km[l.roadClass] = (km[l.roadClass] ?? 0) + l.lengthM / 1000; } else T.時間帯の更新++; }
    }
    if (oneJ(l) && ow.length) {
      const v = vote(line, 8);
      if (ow.some((q) => q.all) || v[0] + v[1] > l.lengthM * 0.3) T.一方通行のまま++; else { out.two = rule(ow[0].r, 'oneway', { allowed: 'f' }); T.一方通行を時間帯に++; }
    }
    if (thin(l)) { out.width = l.widths.map((w) => (isThin(w) ? { ...w, valueM: 2.1, rawM: w.valueM, note: '幅員区分の下限の 7 割まで上げた' } : w)); T.幅の直し++; }
    if (Object.keys(out).length) plan.set(l.id, out);
  }
}
if (miss.length) console.log('照合できず（例）', miss.slice(0, 4).join(' / '));
console.log(id, T, '開けた道 km', Object.fromEntries(Object.entries(km).map(([k, v]) => [k, +v.toFixed(1)])));
const o = process.argv.indexOf('--out'); if (o > 0) fs.writeFileSync(process.argv[o + 1], JSON.stringify([...plan]));
if (!process.argv.includes('--dry')) for (const k of ['c', 'm']) for (const f of files(k)) {
  const p = `${DIR}/${k}/${f}`, c = readChunk(p); let h = 0;
  for (const l of c.links) for (const r of l.timeRules ?? []) if (r.windows.some((w) => w.weekday)) { h++; const some = r.windows.some((w) => w.weekday !== '9'); r.windows = r.windows.map(({ weekday, ...w }) => ({ ...w, weekday: null, ...(weekday && weekday !== '9' ? { someDays: true } : {}) })); r.label = r.label.replace(/（曜日コード [^）]*）/g, some ? '（曜日の指定あり）' : ''); }
  for (const l of c.links) { const q = plan.get(l.id); if (!q) continue; h++;
    if (q.close) { delete l.closureDoubt; l.restrictions = { ...l.restrictions, noEntry: true }; l.timeRules = (l.timeRules ?? []).filter((x) => x.kind !== 'closed'); if (!l.timeRules.length) delete l.timeRules; continue; }
    if (q.doubt) { l.closureDoubt = true; if ((l.regulations ?? []).some((x) => x.kind === '歩行者用道路' && !x.windows)) l.timeRules = [...(l.timeRules ?? []).filter((x) => x.kind !== 'closed'), { kind: 'closed', windows: [], label: '歩行者用道路の規制（時間帯は不明）' }]; } if (q.width) { l.widths = q.width; delete l.classLevels; }
    if (q.open) { delete l.restrictions.noEntry; if (!Object.keys(l.restrictions).length) delete l.restrictions; }
    if (q.closed) { l.timeRules = [...(l.timeRules ?? []).filter((x) => x.kind !== 'closed'), ...q.closed]; l.regulations = l.regulations.map((x) => { const w = CL.has(x.kind) && q.closed.find((y) => y.label.endsWith(`は${x.kind}`)); return w ? { ...x, windows: w.label.replace(/ は[^ ]+$/, '') } : x; }); }
    if (q.two && l.oneway) { delete l.oneway; l.timeRules = [...(l.timeRules ?? []), q.two]; l.regulations = l.regulations.map((x) => (x.kind === '一方通行' ? { ...x, windows: windowLabel(q.two.windows) } : x)); } }
  if (h) writeChunk(p, c);
}
