// 実データ（data/real）から、画面試作で使う道路網のモジュール data/tsurugamine-area.js を作る
// 使い方: node tools/gen-real-area.mjs
import fs from 'node:fs';
import { parseRdcl, rdclToArea, largestComponent, parseEdgeWidths } from '../prep/gsi-rdcl.js';
import { parsePoi, attachPois, attachSignals } from '../prep/poi.js';
import { parseJartic, applyJartic, parseLinkTable, parseOsmBusWidth, applyWidthEvidence, attachSignalEstimates, evaluateSignals } from '../prep/fusion.js';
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
// ---- データ融合（DEC-015）: ID を確定してから重ねる（ブラウザ側の計算も同じ ID で行った）
const ORIGIN = [139.5438, 35.4745];
const ortho = parseLinkTable(real('tsurugamine-ortho-lines.tsv'), ['legs', 'fracMax', 'fracMean', 'rowMax', 'cMax']);
const wstats = applyWidthEvidence(area, {
  plateau: parseLinkTable(real('tsurugamine-plateau-widths.tsv'), ['samples', 'hits', 'p20', 'median']),
  gaps: parseLinkTable(real('tsurugamine-building-gaps.tsv'), ['samples', 'hits', 'p20', 'median', 'min']),
  osm: parseOsmBusWidth(real('tsurugamine-osm-bus-width.tsv')), origin: ORIGIN,
  dates: { plateau: '2023-03-22', gaps: '2026-12-02', osm: '2026-12-02' },
});
console.log('width evidence', wstats);
const jstats = applyJartic(area, parseJartic(real('tsurugamine-jartic.tsv')), { origin: ORIGIN, date: '2026-10' });
console.log('jartic', jstats);
console.log('signal check (OSM as truth)', evaluateSignals(area, ortho));
console.log('signal estimates', attachSignalEstimates(area, ortho));
delete area._nodeMap;
for (const l of area.links) delete l._geom;
area.meta.note = '国土地理院の道路中心線から作った検証用の道路網。一方通行・通行止め・最高速度は JARTIC の交通規制情報（2026年10月分）を重ねたもの（すべてではない）。信号は OpenStreetMap の観測と、推定（signalEstimate）を分けて持つ。実際の案内には使えない。';
area.meta.sources = ['国土地理院（道路中心線・道路縁・建物・空中写真）', 'PLATEAU 横浜市 交通（道路）モデル（国土交通省、CC BY 4.0）', 'JARTIC 交通規制情報（日本道路交通情報センター）', '© OpenStreetMap contributors（ODbL）'];
const head = '// 自動生成（tools/gen-real-area.mjs）。直接編集しない。\n// 出典：国土地理院（地理院タイル：道路中心線〔ベクトルタイル提供実験〕・地理院地図Vector の道路縁から幅員を計算）\n// 地物：© OpenStreetMap contributors（ODbL）\n// 規制：JARTIC 交通規制情報（2026年10月分）／幅：PLATEAU 横浜市 交通（道路）モデル（国土交通省）\n';
fs.writeFileSync(new URL('../data/tsurugamine-area.js', import.meta.url), head + 'export const TSURUGAMINE_AREA = ' + JSON.stringify(area) + ';\n');
console.log('nodes', area.nodes.length, 'links', area.links.length, 'KB', (fs.statSync(new URL('../data/tsurugamine-area.js', import.meta.url)).size / 1024).toFixed(0));
