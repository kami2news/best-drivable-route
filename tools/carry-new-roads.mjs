// 作り直した差し替え（<id>-expressway.json.gz）から消えた番号つきの道を、前の版の差し替えから戻す（DEC-081）
// 使い方: REGION=<id> node tools/carry-new-roads.mjs --data <前の版の場所> [--dry]。fix-new-joins.mjs の後、fix-kinks.mjs の前に流す。車が通れない印の付いた道は戻さない
//   近くの問い合わせ（Overpass）に届かない環境で作り直すと、前に足してあった道が抜けることがある
import fs from 'node:fs';
import zlib from 'node:zlib';
import { readChunk } from './chunk-io.mjs';
import { decodeExpressway } from '../prep/expressway.js';
import { DIR, F, ID } from './region.mjs';

const DRY = process.argv.includes('--dry'), BASE = process.argv[process.argv.indexOf('--data') + 1], C = 12;
const gz = (f) => JSON.parse(zlib.gunzipSync(fs.readFileSync(f))), index = JSON.parse(fs.readFileSync(`${DIR}/index.json`)), [ox, oy] = index.origin, mx = 111320 * Math.cos((oy * Math.PI) / 180), my = 111320;
const now = gz(F('expressway.json.gz')), old = gz(`${BASE}/${F('expressway.json.gz')}`);
if (JSON.stringify(now.meta.base) !== JSON.stringify(old.meta.base) || now.meta.scale !== old.meta.scale) throw new Error('座標の基準が違います');
const nums = (l) => [...`${l.ref ?? ''}`.matchAll(/(国道|[都道府県]道)(\d+)号/g)].map((m) => (m[1] === '国道' ? 'n' : 'p') + m[2]);
const line = (N, l) => { const a = N.get(l.from), b = N.get(l.to); return a && b ? [[a.x, a.y], ...(l.shape ?? []), [b.x, b.y]] : null; };
const walk = (p, f) => { for (let i = 1; i < p.length; i++) { const [a, b] = [p[i - 1], p[i]], m = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 6)); for (let k = 0; k <= m; k++) f(a[0] + ((b[0] - a[0]) * k) / m, a[1] + ((b[1] - a[1]) * k) / m); } };
const cells = new Set(), cell = (q, x, y) => `${q}|${Math.floor(x / C)},${Math.floor(y / C)}`, near = (q, x, y) => { for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) if (cells.has(cell(q, x + a * C, y + b * C))) return true; return false; };
const add = (N, l) => { const p = line(N, l); if (p) for (const q of nums(l)) walk(p, (x, y) => cells.add(cell(q, x, y))); };
for (const k of index.main) { const c = readChunk(`${DIR}/m/${k}.json.gz`), N = new Map(c.nodes.map((n) => [n.id, n])); for (const l of c.links) if (!l.restrictions?.noEntry) add(N, l); }
const D1 = decodeExpressway(now), N1 = D1.nodes instanceof Map ? D1.nodes : new Map(D1.nodes.map((n) => [n.id, n])); for (const l of D1.links) add(N1, l);
for (const w of JSON.parse(fs.readFileSync(`data/eval/noaccess-${ID}.json`)).ways) walk(w.geom.map(([x, y]) => [(x - ox) * mx, (y - oy) * my]), (x, y) => cells.add(cell('禁止', x, y)));
const D0 = decodeExpressway(old), N0 = D0.nodes instanceof Map ? D0.nodes : new Map(D0.nodes.map((n) => [n.id, n]));
const pos = new Map(now.nodes.map((n, i) => [`${n[1]},${n[2]}`, i])), str = (i) => { if (i < 0) return i; const s = old.strings[i], j = now.strings.indexOf(s); return j >= 0 ? j : now.strings.push(s) - 1; };
const split = new Map(); for (const [id, v] of Object.entries(old.splits)) for (const [t, n] of v) split.set(n, [id, t]);
const node = (i) => {
  const n = old.nodes[i], k = `${n[1]},${n[2]}`; let j = pos.get(k);
  if (j === undefined) { j = now.nodes.push([...n]) - 1; pos.set(k, j); }
  const s = split.get(i); // 元の道の途中に付いていた点は、分け目も戻す
  if (s) { const v = (now.splits[s[0]] ??= []); if (!v.some(([, x]) => x === j)) { v.push([s[1], j]); v.sort((a, b) => a[0] - b[0]); } }
  return j;
};
const raw = new Map(D0.links.map((l) => [l.id, +l.id.replace(/^hw\D*/, '')]));
let n = 0, km = 0;
for (const l of D0.links) {
  if (!/^(national|prefectural|major_local)$/.test(l.roadClass)) continue;
  const p = line(N0, l), q = nums(l)[0]; if (!p || !q) continue;
  let t = 0, have = 0, no = 0; walk(p, (x, y) => { t++; if (near(q, x, y)) have++; if (near('禁止', x, y)) no++; });
  if (have >= t * 0.5 || no >= t * 0.5) continue;
  const r = old.links[raw.get(l.id)]; now.links.push([node(r[0]), node(r[1]), r[2], str(r[3]), str(r[4]), r[5], r[6], r[7], str(r[8]), r[9], r[10]]);
  n++; km += l.lengthM / 1000; console.log(`戻した道 ${l.ref} ${l.name} ${Math.round(l.lengthM)} m ${p && N0.get(l.from).lat.toFixed(5)},${N0.get(l.from).lon.toFixed(5)}`);
}
for (const k of Object.keys(now)) if (k[0] === '_') delete now[k];
if (!DRY && n) fs.writeFileSync(F('expressway.json.gz'), zlib.gzipSync(JSON.stringify(now), { level: 9 }));
console.log(`${ID}: 前の版から戻した道 ${n}（${km.toFixed(1)} km）`);
