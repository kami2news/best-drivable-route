// 対象の車種が分からない規制（車両通行止め・一方通行）の、時間帯の注意書きを正しくし、住宅地の道は通らない側に倒す（DEC-079）
// REGION=<id> node --max-old-space-size=6000 tools/fix-vehicle-rules.mjs [--dry] [--level 1|2|3]
// 元の規制データを小さくしたとき、対象車両は「全車かどうか」だけを残した。全車でないものには、大型車だけの規制も、自動車すべての規制（コードの書き方が県で違う）も混じる。
//   1: 朝・下校の時間帯だけの規制を、通学路とみて、幹線のほかは避ける
//   2（既定）: 時間帯のある規制は、幹線のほかはすべて避ける
//   3: 終日のものも、幹線のほかはすべて避ける（大型車の終日通行止めが大半で、6 都市圏で約 7,200 km の生活道路が使えなくなる。比べるためのもの）
import fs from 'node:fs';
import zlib from 'node:zlib';
import { readChunk, writeChunk } from './chunk-io.mjs';
import { decodeCompactJartic, matchLine, projector, isAllDay, windowLabel } from '../prep/fusion.js';
import { DIR } from './region.mjs';
const id = process.env.REGION ?? 'shutoken', DRY = process.argv.includes('--dry'), at = process.argv.indexOf('--level'), LEVEL = at > 0 ? +process.argv[at + 1] : 2;
const index = JSON.parse(fs.readFileSync(`${DIR}/index.json`)), P = projector(index.origin), recs = [], G = new Map(), C = 500;
for (const f of fs.readdirSync('data/regions').filter((x) => x.startsWith(`${id}-jartic-`))) for (const r of decodeCompactJartic(JSON.parse(zlib.gunzipSync(fs.readFileSync(`data/regions/${f}`))))) {
  if (![5, 11].includes(r.code) || r.allVehicles) continue;
  for (const seg of r.segments) { if (seg.length < 2) continue; const p = seg.map(P), i = recs.push({ r, p }) - 1; for (let k = 1; k < p.length; k++) { const [a, b] = [p[k - 1], p[k]], n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / (C / 2)) || 1; for (let t = 0; t <= n; t++) { const c = `${Math.floor((a[0] + ((b[0] - a[0]) * t) / n) / C)},${Math.floor((a[1] + ((b[1] - a[1]) * t) / n) / C)}`; (G.get(c) ?? G.set(c, new Set()).get(c)).add(i); } } }
}
const major = (l) => /^(national|prefectural|major_local|expressway|motorway)$/.test(l.roadClass) || (l.roadClass === 'municipal' && ['name', 'ref', 'lanes'].some((k) => l.sources?.[k] === 'OSM'));
const school = (w) => (w.from >= '0600' && w.from < '0930' && w.to <= '0930' && w.to > w.from), after = (w) => w.from >= '1200' && w.to <= '1830' && w.to > w.from;
const closes = (r) => r.code === 5 && (LEVEL >= 3 || (!isAllDay(r.windows) && (LEVEL >= 2 || (r.windows.some(school) && r.windows.every((w) => school(w) || after(w))))));
const files = (k) => fs.readdirSync(`${DIR}/${k}`).filter((f) => f.endsWith('.json.gz')), plan = new Map(), T = { 注意書きの時間帯: 0, 避ける: 0, 幹線なので注意書き: 0, 照合できず: 0 }; let km = 0;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
for (const f of files('c')) {
  const c = readChunk(`${DIR}/c/${f}`), want = c.links.filter((l) => !plan.has(l.id) && l.regulations?.some((q) => q.vehicleSpecific)); if (!want.length) continue;
  const nd = new Map(c.nodes.map((n) => [n.id, n])), area = { nodes: c.nodes, links: c.links.filter((l) => nd.has(l.from) && nd.has(l.to)) }, ids = new Set(), M = new Map();
  for (const l of want) { const a = nd.get(l.from), b = nd.get(l.to); if (!a || !b) continue; for (const [x, y] of [[a.x, a.y], ...(l.shape ?? []), [b.x, b.y]]) for (const d of [-1, 0, 1]) for (const e of [-1, 0, 1]) for (const i of G.get(`${Math.floor(x / C) + d},${Math.floor(y / C) + e}`) ?? []) ids.add(i); }
  for (const i of ids) for (const m of matchLine(area, recs[i].p, { maxM: 8 })) (M.get(m.link.id) ?? M.set(m.link.id, new Set()).get(m.link.id)).add(recs[i].r);
  for (const l of want) {
    const rs = [...(M.get(l.id) ?? [])]; if (!rs.length) { T.照合できず++; continue; }
    const regs = l.regulations.filter((q) => !q.vehicleSpecific), base = l.regulations.find((q) => q.vehicleSpecific), seen = new Set(), rules = [];
    for (const r of rs) { const q = { ...base, kind: `${r.kind}（特定の車種）`, windows: isAllDay(r.windows) ? null : windowLabel(r.windows) }, k = q.kind + q.windows; if (!seen.has(k)) { seen.add(k); regs.push(q); }
      if (closes(r)) { if (major(l)) T.幹線なので注意書き++; else if (!rules.some((x) => x.label.startsWith(windowLabel(r.windows)))) rules.push({ kind: 'closed', windows: isAllDay(r.windows) ? [{ from: '0000', to: '2400', weekday: null, vehicle: null }] : r.windows, label: `${windowLabel(r.windows) || '終日'} は車両通行止め（対象の車種は未確認）`, vehicleUnknown: true }); } }
    const was = (l.timeRules ?? []).filter((x) => !x.vehicleUnknown), timeRules = l.restrictions?.noEntry ? was : [...was, ...rules];
    if (rules.length) { T.避ける++; km += l.lengthM / 1000; } if (!same(regs, l.regulations)) T.注意書きの時間帯++; else if (same(timeRules, l.timeRules ?? [])) continue;
    plan.set(l.id, { regs, timeRules });
  }
}
console.log(id, `段 ${LEVEL}`, T, `避ける道 ${km.toFixed(1)} km`);
if (!DRY) for (const k of ['c', 'm']) for (const f of files(k)) { const p = `${DIR}/${k}/${f}`, c = readChunk(p); let h = 0; for (const l of c.links) { const q = plan.get(l.id); if (!q) continue; h++; l.regulations = q.regs; if (q.timeRules.length) l.timeRules = q.timeRules; else delete l.timeRules; } if (h) writeChunk(p, c); }
