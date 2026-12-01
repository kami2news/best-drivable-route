// 実データ（data/real）から、画面試作で使う道路網のモジュール data/tsurugamine-area.js を作る
// 使い方: node tools/gen-real-area.mjs
import fs from 'node:fs';
import { parseRdcl, rdclToArea, largestComponent, parseEdgeWidths } from '../prep/gsi-rdcl.js';
import { parsePoi, attachPois, attachSignals } from '../prep/poi.js';
const real = (f) => fs.readFileSync(new URL(`../data/real/${f}`, import.meta.url), 'utf8');
const area0 = largestComponent(rdclToArea(parseRdcl(real('tsurugamine-rdcl.txt')), {
  name: '鶴ヶ峰駅周辺（国土地理院）', origin: [139.5438, 35.4745], date: '2015-11-16',
  edgeWidths: parseEdgeWidths(real('tsurugamine-edge-widths.txt')), edgeDate: '2026-12-01',
}));
const sig = attachSignals(area0, real('tsurugamine-osm-signals.txt'), { origin: [139.5438, 35.4745] });
console.log('signals: nodes', sig.matched, 'named', sig.named, 'skipped', sig.skipped);
const area = attachPois(sig.area, parsePoi(real('tsurugamine-poi.txt')), { origin: [139.5438, 35.4745] });
// 画面で使わない項目を落とし、ID を短くして小さくする
const idMap = new Map();
for (const n of area.nodes) { n.lon = Math.round(n.lon * 1e5) / 1e5; n.lat = Math.round(n.lat * 1e5) / 1e5; }
const drop = (o) => { for (const k of Object.keys(o)) if (o[k] === null || o[k] === false) delete o[k]; };
area.nodes.forEach((n, i) => { const id = `n${i}`; idMap.set(n.id, id); n.id = id; drop(n); });
for (const p of area.pois) { if (p.nodeId) p.nodeId = idMap.get(p.nodeId); }
area.links.forEach((l, i) => {
  l.id = `l${i}`; l.from = idMap.get(l.from); l.to = idMap.get(l.to);
  l.widths = l.widths.map((w) => ({ valueM: w.valueM, source: '国土地理院 道路縁から計算', date: w.date }));
  if (l.widthRange) l.widthRange = { minM: l.widthRange.minM, maxM: l.widthRange.maxM, label: l.widthRange.label };
  l.shape = l.shape.map(([x, y]) => [Math.round(x), Math.round(y)]);
  l.gsi = { rank: l.gsi.rank };
  drop(l);
});
const head = '// 自動生成（tools/gen-real-area.mjs）。直接編集しない。\n// 出典：国土地理院（地理院タイル：道路中心線〔ベクトルタイル提供実験〕・地理院地図Vector の道路縁から幅員を計算）\n// 地物：© OpenStreetMap contributors（ODbL）\n';
fs.writeFileSync(new URL('../data/tsurugamine-area.js', import.meta.url), head + 'export const TSURUGAMINE_AREA = ' + JSON.stringify(area) + ';\n');
console.log('nodes', area.nodes.length, 'links', area.links.length, 'KB', (fs.statSync(new URL('../data/tsurugamine-area.js', import.meta.url)).size / 1024).toFixed(0));
