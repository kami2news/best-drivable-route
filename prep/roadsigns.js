// 道路番号の標識の種別と置き場所（DEC-038）。tests/roadsigns.test.js
//  - 種別: nat = 国道、pref = 都道府県道、exp = 高速道路の番号（E1・C4 など）、met = 都市高速（首都高の C1・4・K7 など）
//  - 置き場所: 道に沿って、同じ番号どうしの間隔を保ち、ほかの番号の道と交わる所を避ける（どちらの道の番号か迷わないように）

/** 縮尺の段ごとの、同じ番号の間隔（m）。kinds: その段から出し始める種別 */
export const TIERS = [
  { z: 9, gap: 14000, kinds: ['nat', 'exp'] },
  { z: 11, gap: 5000, kinds: ['nat', 'exp', 'met'] },
  { z: 12, gap: 3000, kinds: ['nat', 'exp', 'met', 'pref'] },
  { z: 13, gap: 1600, kinds: ['nat', 'exp', 'met', 'pref'] },
  { z: 15, gap: 450, kinds: ['nat', 'exp', 'met', 'pref'] },
];

/**
 * OpenStreetMap の道の種類・番号・名前から、標識に出す番号を決める。分からないものは出さない（null）
 * @returns {null | {kind:'nat'|'pref'|'exp'|'met', nums:string[]}}
 */
export function signOf({ highway = '', ref, name, officialName }) {
  if (/_link$|construction|proposed/.test(highway)) return null; // 連絡路・工事中には番号を出さない
  const nums = [...new Set(String(ref ?? '').split(/[;,]/).map((s) => s.trim().toUpperCase()).filter(Boolean))];
  const digits = nums.filter((n) => /^\d{1,3}$/.test(n)), text = `${name ?? ''} ${officialName ?? ''}`;
  if (highway === 'motorway') {
    // 関東の外の都市高速（阪神・名古屋・福岡・北九州・広島）も同じ形の標識（DEC-039）
    if (/阪神高速|名古屋高速|(福岡|北九州)(都市)?高速|広島高速/.test(text)) { const m = nums.map((n) => n.replace(/^[A-Z]{1,3}(?=\d)/, '')).filter((n) => /^(\d{1,2}|[RC])$/.test(n)); return m.length ? { kind: 'met', nums: [...new Set(m)].slice(0, 2) } : null; }
    if (/首都高|首都高速/.test(text)) { const m = nums.filter((n) => /^(\d{1,2}|C[12]|K\d|S\d|B|Y)$/.test(n)); return m.length ? { kind: 'met', nums: m.slice(0, 2) } : null; }
    const e = nums.filter((n) => /^(E\d{1,2}A?|C[34]|CA)$/.test(n));
    if (e.length) return { kind: 'exp', nums: e.slice(0, 1) };
    const m = nums.filter((n) => /^(K\d|S\d|C[12]|B|Y)$/.test(n));
    if (m.length) return { kind: 'met', nums: m.slice(0, 2) };
    // 番号だけの自動車専用道: 国道のバイパス（保土ヶ谷バイパスの 16、第三京浜の 466 など）
    return digits.length ? { kind: 'nat', nums: digits.slice(0, 2) } : null;
  }
  if (!digits.length) return null;
  if (/国道\d+号/.test(officialName ?? '')) return { kind: 'nat', nums: digits.slice(0, 2) };
  if (/[都道府県]道\d+号/.test(officialName ?? '')) return { kind: 'pref', nums: digits.slice(0, 2) };
  if (highway === 'trunk') return digits.some((n) => +n > 507) ? null : { kind: 'nat', nums: digits.slice(0, 2) }; // 国道は 507 号まで
  if (highway === 'primary' || highway === 'secondary') return { kind: 'pref', nums: digits.slice(0, 2) };
  return null;
}

/** 点を格子に入れて、近くにあるかを調べる */
class Near {
  constructor(cell) { this.cell = cell; this.m = new Map(); }
  add(x, y, v) { const k = `${Math.floor(x / this.cell)},${Math.floor(y / this.cell)}`; if (!this.m.has(k)) this.m.set(k, []); this.m.get(k).push([x, y, v]); }
  some(x, y, r, test = () => true) {
    const c = this.cell, n = Math.ceil(r / c), gx = Math.floor(x / c), gy = Math.floor(y / c);
    for (let i = gx - n; i <= gx + n; i++) for (let j = gy - n; j <= gy + n; j++) for (const p of this.m.get(`${i},${j}`) ?? []) if (Math.hypot(p[0] - x, p[1] - y) < r && test(p[2])) return true;
    return false;
  }
}

/**
 * 標識を置く点を決める
 * @param ways [{ kind, nums, xy:[x0,y0,x1,y1,…]（m） }]
 * @returns [{ x, y, sign:'nat-16', tier }]
 */
export function placeSigns(ways, { tiers = TIERS, stepM = 60, clearM = 90 } = {}) {
  const samples = [], roads = new Near(120);
  for (const w of ways) {
    const sign = `${w.kind}-${w.nums.join('+')}`, xy = w.xy;
    let left = stepM / 2;
    for (let i = 2; i < xy.length; i += 2) {
      const dx = xy[i] - xy[i - 2], dy = xy[i + 1] - xy[i - 1], L = Math.hypot(dx, dy);
      let at = left;
      for (; at <= L; at += stepM) { const x = xy[i - 2] + (dx * at) / L, y = xy[i - 1] + (dy * at) / L; samples.push({ x, y, sign, kind: w.kind }); roads.add(x, y, sign); }
      left = at - L;
    }
  }
  const numsOf = (s) => s.slice(s.indexOf('-') + 1).split('+');
  const out = [], placed = new Map(); // 番号ごとの、置いた点
  // ほかの番号の道から離れた点を先に、だめなら交わる所でも（短い道・高架の下を並んで走る道）
  for (const s of samples) s.clear = !roads.some(s.x, s.y, clearM, (o) => o !== s.sign && !(o.startsWith(`${s.kind}-`) && numsOf(o).some((n) => numsOf(s.sign).includes(n))));
  tiers.forEach((t, tier) => {
    for (const clear of [true, false]) for (const s of samples) {
      if (s.clear !== clear || !t.kinds.includes(s.kind)) continue;
      if (!placed.has(s.sign)) placed.set(s.sign, new Near(1500));
      const p = placed.get(s.sign);
      if (p.some(s.x, s.y, clear ? t.gap : t.gap * 1.5)) continue;
      p.add(s.x, s.y); out.push({ x: s.x, y: s.y, sign: s.sign, tier });
    }
  });
  return out;
}

/** ファイルの形: {signs:[名前], points:[dx, dy, 名前の番号, 段, …]}（座標は 1e-5 度の差分） */
export function packSigns(points, toLonLat, base = [138, 34]) {
  const signs = [...new Set(points.map((p) => p.sign))].sort(), at = new Map(signs.map((s, i) => [s, i])), rows = [];
  for (const p of points) { const [lon, lat] = toLonLat([p.x, p.y]); rows.push([Math.round((lon - base[0]) * 1e5), Math.round((lat - base[1]) * 1e5), at.get(p.sign), p.tier]); }
  rows.sort((a, b) => a[2] - b[2] || a[0] - b[0]);
  let x = 0, y = 0;
  return { base, signs, points: rows.flatMap((r) => { const o = [r[0] - x, r[1] - y, r[2], r[3]]; x = r[0]; y = r[1]; return o; }) };
}
const ORDER = { exp: 0, met: 1, nat: 2, pref: 3 };
export function unpackSigns({ base, signs, points }) {
  const features = [];
  let x = 0, y = 0;
  for (let i = 0; i < points.length; i += 4) {
    x += points[i]; y += points[i + 1];
    const sign = signs[points[i + 2]], tier = points[i + 3];
    features.push({ type: 'Feature', properties: { sign, z: TIERS[tier].z, o: tier * 10 + ORDER[sign.split('-')[0]] }, geometry: { type: 'Point', coordinates: [base[0] + x / 1e5, base[1] + y / 1e5] } });
  }
  return { type: 'FeatureCollection', features };
}
