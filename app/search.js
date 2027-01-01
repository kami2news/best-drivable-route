// 名前で探す（DEC-023）。地域の索引（OpenStreetMap の施設・駅・バス停など）と、国土地理院の住所・地名検索を合わせる。
//  - 表記ゆれをそろえる: 全角・半角、カタカナ・ひらがな、「ヶ・ケ・が」、「-・ー・空白・中黒」
//  - 空白で区切った語はすべて含むものだけ（名前・種類・町名のどれかに）
//  - 近い順（地図の中心か現在地から）。名前が語で始まるものを先に

import { fetchData } from './net.js';
const KIND = [
  [(t) => t.railway === 'station' || t.railway === 'halt' || t.building === 'train_station' || (t.public_transport === 'station' && t.highway !== 'bus_stop'), '駅'],
  [(t) => t.shop === 'mall' || t.shop === 'department_store' || /^(commercial|retail)$/.test(t.building || ''), '商業施設'], [(t) => t.highway === 'bus_stop', 'バス停'],
  [(t) => t.shop === 'convenience', 'コンビニ'], [(t) => t.shop === 'supermarket', 'スーパー'], [(t) => t.amenity === 'fuel', 'ガソリンスタンド'],
  [(t) => t.amenity === 'parking', '駐車場'], [(t) => /^(hospital|clinic|doctors|dentist)$/.test(t.amenity || '') || t.healthcare, '病院・医院'],
  [(t) => t.amenity === 'pharmacy' || t.shop === 'chemist', '薬局・ドラッグストア'], [(t) => /^(school|kindergarten|university|college)$/.test(t.amenity || ''), '学校'],
  [(t) => /^(townhall|police|fire_station|post_office|library|community_centre)$/.test(t.amenity || ''), '公共施設'],
  [(t) => /^(restaurant|cafe|fast_food|food_court|bar|pub)$/.test(t.amenity || ''), '飲食店'], [(t) => t.amenity === 'bank' || t.amenity === 'atm', '銀行'],
  [(t) => t.amenity === 'place_of_worship', '寺社・教会'], [(t) => t.leisure === 'park' || t.leisure === 'garden', '公園'],
  [(t) => !!t.leisure, '運動・レジャー'], [(t) => !!t.tourism, '観光・宿泊'], [(t) => !!t.shop, '店'], [(t) => !!t.office, '事務所'],
];
export const kindLabel = (t) => (KIND.find(([f]) => f(t)) ?? [null, '施設'])[1];

/** 表記ゆれをそろえる */
export function norm(s) {
  return String(s ?? '').normalize('NFKC').toLowerCase()
    .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60)) // カタカナ → ひらがな
    .replace(/[ヶケヵカヶが]/g, 'け').replace(/[ゖゕ]/g, 'け').replace(/ヶ/g, 'け')
    .replace(/[\s\-‐‑–—ー－・･.,、。()（）「」『』]/g, '');
}

const KIND_RANK = { 駅: 0, 公共施設: 0, 公園: 0, 商業施設: 0, 学校: 1, 病院・医院: 1, バス停: 2, 駐車場: 2 };

const indexPromises = new Map();
export function loadSearchIndex(url, fetchFn = fetchData) {
  if (indexPromises.has(url)) return indexPromises.get(url);
  const pr = fetchFn(url).then(async (res) => {
    if (!res.ok) throw new Error(`検索の索引を読めませんでした（${res.status}）`);
    const json = JSON.parse(await new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).text());
    const [L0, A0] = json.meta.base, K = json.meta.scale;
    return json.items.map(([x, y, name, kind, place, reading = '']) => ({ name, kind, place, lon: L0 + x / K, lat: A0 + y / K, key: norm(name), all: norm(`${name}${reading}${kind}${place}`) }));
  }).catch((e) => { indexPromises.delete(url); throw e; });
  indexPromises.set(url, pr);
  return pr;
}

/** 索引から探す */
export function searchIndex(items, q, near = null, limit = 20) {
  const words = String(q).split(/[\s　]+/).map(norm).filter(Boolean);
  if (!words.length) return [];
  const hits = [];
  for (const it of items) {
    // 駅は「〇〇駅」と打っても読みがなに邪魔されず当たるよう、語の終わりの「駅」を外しても比べる
    if (!words.every((w) => it.all.includes(w) || (it.kind === '駅' && w.endsWith('駅') && it.all.includes(w.slice(0, -1))))) continue;
    // 名前がそのまま → 名前が語で始まる → 名前に語を含む → 種類・町名だけで当たる、の順。同じ段では、駅・役所などを先、バス停・駐車場を後に、近い順
    const w0 = words.join('');
    // 「新宿駅」と打っても駅の「新宿」がいちばん上に来るように、駅は語の終わりの「駅」を外して比べる
    const ws = it.kind === '駅' ? w0.replace(/駅$/, '') : w0, w1 = it.kind === '駅' ? words[0].replace(/駅$/, '') : words[0];
    const tier = it.key === ws || it.key === w0 ? 0 : it.key.startsWith(w1) ? 1 : it.key.includes(w1) ? 2 : 3;
    const d = near ? Math.hypot((it.lon - near.lon) * 91000, (it.lat - near.lat) * 111000) : 0;
    hits.push({ it, score: tier * 100000 + (KIND_RANK[it.kind] ?? 1) * 20000 + Math.min(d, 19999) });
  }
  hits.sort((a, b) => a.score - b.score);
  // 同じ名前・同じ種類で 500 m 以内のもの（鉄道会社ごとの同じ駅など）は 1 つにまとめる
  const kept = [];
  for (const h of hits) {
    if (kept.length >= limit) break;
    if (kept.some((k) => k.it.name === h.it.name && k.it.kind === h.it.kind && Math.hypot((k.it.lon - h.it.lon) * 91000, (k.it.lat - h.it.lat) * 111000) < 500)) continue;
    kept.push(h);
  }
  return kept.map(({ it }) => ({ name: it.kind === '駅' && !/駅$/.test(it.name) ? `${it.name}駅` : it.name, sub: [it.kind, it.place].filter(Boolean).join('・'), lon: it.lon, lat: it.lat, source: 'osm',
    distM: near ? Math.round(Math.hypot((it.lon - near.lon) * 91000, (it.lat - near.lat) * 111000)) : null }));
}
