// 首都圏の OpenStreetMap の道路（道路名・路線番号・車線数・最高速度・一方通行・橋とトンネル）を取る（DEC-031）
// 使い方: node tools/gen-metro-osm-roads.mjs [Overpass の URL]
//   → /tmp/metro/osmroads/<区画>.json（作業用の取り置き）と data/regions/shutoken-osmroads.json.gz（まとめた圧縮版）
// 取るもの:
//   - 幹線（高速・国道・県道・主要な市道 = motorway〜tertiary とその連絡路）はすべて
//   - 生活道路（unclassified・residential・living_street）は、名前・一方通行・車線数・最高速度のどれかがあるものだけ
// 一度に頼むと断られるので 0.1 度四方に分ける（tools/gen-metro-osm.mjs と同じ）。途中で止まっても続きから取る。
import fs from 'node:fs';
import zlib from 'node:zlib';

const url = process.argv.slice(2).find((a) => a.startsWith('http')) || 'https://maps.mail.ru/osm/tools/overpass/api/interpreter';
const CACHE = '/tmp/metro/osmroads';
const OUT = process.argv.includes('--pack-only') && !process.argv.includes('--add') ? '/tmp/metro/osmroads-partial.json.gz' : 'data/regions/shutoken-osmroads.json.gz';
const B = JSON.parse(fs.readFileSync('data/regions/shutoken-blocks.json'));
const lonOf = (x) => (x / 2 ** B.z) * 360 - 180;
const latOf = (y) => { const n = Math.PI - (2 * Math.PI * y) / 2 ** B.z; return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n))); };
const STEP = 0.1;
// --add: 足した区画（/tmp/metro/kanto-new.json）だけを取り、いまのまとめに合流させる（DEC-034）
const ADD = process.argv.includes('--add');
const cells = new Map();
for (const [x, y] of ADD ? JSON.parse(fs.readFileSync('/tmp/metro/kanto-new.json')).added : B.blocks) {
  const w = lonOf(x), e = lonOf(x + 1), n = latOf(y), s = latOf(y + 1);
  for (let lon = Math.floor(w / STEP) * STEP; lon < e; lon += STEP) for (let lat = Math.floor(s / STEP) * STEP; lat < n; lat += STEP) {
    cells.set(`${lon.toFixed(1)}_${lat.toFixed(1)}`, [+lon.toFixed(1), +lat.toFixed(1), +(lon + STEP).toFixed(1), +(lat + STEP).toFixed(1)]);
  }
}
const MAJOR = 'motorway|trunk|primary|secondary|tertiary|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link';
export const roadsQuery = ([w, s, e, n]) => `[out:json][timeout:150];(
  way[highway~"^(${MAJOR})$"](${s},${w},${n},${e});
  way[highway~"^(unclassified|residential|living_street)$"][~"^(name|oneway|lanes|maxspeed|ref)$"~"."](${s},${w},${n},${e});
);out tags geom;`;

fs.mkdirSync(CACHE, { recursive: true });
const keys = [...cells.keys()].sort();
// --reverse: 後ろから取る（別の Overpass の窓口で同時に取るとき、前から取る実行と重ならないように）
const todo = keys.filter((k) => !fs.existsSync(`${CACHE}/${k}.json`));
if (process.argv.includes('--reverse')) todo.reverse();
let done = keys.length - todo.length;
async function fetchCell(k) {
  for (let t = 0; t < 30; t++) {
    const res = await fetch(url, { method: 'POST', body: 'data=' + encodeURIComponent(roadsQuery(cells.get(k))), headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'best-drivable-route/0.1 (https://github.com/kami2news/best-drivable-route)' } }).catch(() => null);
    if (res?.ok) {
      const txt = await res.text();
      if (txt.trim().startsWith('{') && !txt.includes('"remark": "runtime error')) { fs.writeFileSync(`${CACHE}/${k}.json`, txt); return true; }
    }
    process.stdout.write(`(${res?.status ?? 'err'})`);
    await new Promise((r) => setTimeout(r, 4000 + t * 1000));
  }
  return false;
}
let i = 0;
if (process.argv.includes('--pack-only')) i = todo.length; // 取らずに、取り置いた分だけでまとめる（試し用）
await Promise.all(Array.from({ length: 3 }, async () => {
  while (i < todo.length) {
    const k = todo[i++];
    if (fs.existsSync(`${CACHE}/${k}.json`)) continue; // 別の実行が取った
    const ok = await fetchCell(k);
    done++;
    console.log(`${done}/${keys.length} ${k} ${ok ? 'ok' : '失敗'}`);
  }
}));
if (process.argv.includes('--fetch-only')) process.exit(0);

// まとめる: 道ごとに [種別, 番号, 名前, 車線数, 最高速度, 一方通行, 橋/トンネル, 有料, 公式名, 座標（1e-5 度の整数の差分）]
const [L0, A0] = [B.bbox[0], B.bbox[1]], K = 1e5;
const out = { meta: { source: 'OpenStreetMap contributors (ODbL) via Overpass API', base: [L0, A0], scale: K, date: null,
  fields: ['highway', 'ref', 'name', 'lanes', 'maxspeed', 'oneway', 'structure', 'toll', 'officialName', 'coords'] }, ways: [] };
const seen = new Set();
let missing = 0;
if (ADD) {
  // いまのまとめには道の ID がないので、形（最初と最後の点・点の数・種別）で二重を見分ける
  const old = JSON.parse(zlib.gunzipSync(fs.readFileSync('data/regions/shutoken-osmroads.json.gz'))), dx = Math.round((old.meta.base[0] - L0) * K), dy = Math.round((old.meta.base[1] - A0) * K);
  out.meta.date = old.meta.date;
  for (const w of old.ways) { const c = [...w.at(-1)]; c[0] += dx; c[1] += dy; out.ways.push([...w.slice(0, -1), c]); seen.add(`${w[0]}:${c.join(',')}`); }
}
for (const k of keys) {
  const f = `${CACHE}/${k}.json`;
  if (!fs.existsSync(f)) { missing++; continue; }
  const raw = JSON.parse(fs.readFileSync(f));
  out.meta.date ??= raw.osm3s?.timestamp_osm_base?.slice(0, 10);
  for (const e of raw.elements) {
    if (e.type !== 'way' || seen.has(e.id) || !e.geometry?.length) continue;
    seen.add(e.id);
    const t = e.tags || {};
    const structure = t.tunnel && t.tunnel !== 'no' ? 'tunnel' : t.bridge && t.bridge !== 'no' ? 'bridge' : null;
    const oneway = t.oneway === 'yes' || t.oneway === '1' || t.oneway === 'true' ? 1 : t.oneway === '-1' || t.oneway === 'reverse' ? -1
      : (t.highway === 'motorway' || t.junction === 'roundabout') && t.oneway !== 'no' ? 1 : 0;
    const official = [t.official_name, t.nat_name, t['name:ja']].find((v) => v && /(国道|都道|県道|府道)\d+号/.test(v)) ?? null;
    let px = 0, py = 0;
    const coords = [];
    for (const g of e.geometry) { const x = Math.round((g.lon - L0) * K), y = Math.round((g.lat - A0) * K); coords.push(x - px, y - py); px = x; py = y; }
    if (ADD) { const sh = `${t.highway}:${coords.join(',')}`; if (seen.has(sh)) continue; seen.add(sh); }
    out.ways.push([t.highway, t.ref ?? null, t.name ?? null, t.lanes ? Number(t.lanes) || null : null, t.maxspeed ?? null, oneway, structure, t.toll === 'yes' ? 1 : 0, official, coords]);
  }
}
fs.writeFileSync(OUT, zlib.gzipSync(JSON.stringify(out), { level: 9 }));
console.log(`道 ${out.ways.length} 本、取れなかった区画 ${missing}、${(fs.statSync(OUT).size / 1e6).toFixed(1)} MB → ${OUT}`);
