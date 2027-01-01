// OpenStreetMap の一方通行の向きで、線の向きを確かめる（DEC-070）
/** osm: 圧縮した道（fields の順は enrich.js と同じ）。返り値の関数: 点の列 [[x, y]…]（m）→ [同じ向きの長さ, 逆の長さ]。R m 以内のいちばん近い線で、反対向きの線がそれより 5 m 以上遠いときだけ数える */
export function osmOneways(osm, origin) {
  const og = new Map(), mLon = 111320 * Math.cos((origin[1] * Math.PI) / 180), [L0, A0] = osm.meta.base, K = osm.meta.scale;
  for (const w of osm.ways) {
    const ow = w[5]; if (!ow) continue;
    const c = w[9]; let x = 0, y = 0, q = null;
    for (let i = 0; i < c.length; i += 2) {
      x += c[i]; y += c[i + 1];
      const X = (L0 + x / K - origin[0]) * mLon, Y = (A0 + y / K - origin[1]) * 111320;
      if (q) {
        const dx = X - q[0], dy = Y - q[1], s = Math.hypot(dx, dy), n = Math.max(1, Math.ceil(s / 20));
        if (s > 0.5) { const e = [q[0], q[1], (dx / s) * ow, (dy / s) * ow, s, dx / s, dy / s], ks = new Set(); for (let k = 0; k <= n; k++) ks.add(`${Math.floor((q[0] + (dx * k) / n) / 30)},${Math.floor((q[1] + (dy * k) / n) / 30)}`); for (const k of ks) (og.get(k) ?? og.set(k, []).get(k)).push(e); }
      }
      q = [X, Y];
    }
  }
  return (p, R) => {
    let g = 0, b = 0;
    for (let i = 1; i < p.length; i++) {
      const dx = p[i][0] - p[i - 1][0], dy = p[i][1] - p[i - 1][1], s = Math.hypot(dx, dy); if (s < 0.5) continue;
      const n = Math.max(1, Math.round(s / 10)), ux = dx / s, uy = dy / s;
      for (let q = 0; q < n; q++) {
        const x = p[i - 1][0] + (dx * (q + 0.5)) / n, y = p[i - 1][1] + (dy * (q + 0.5)) / n, cx = Math.floor(x / 30), cy = Math.floor(y / 30); let S = 99, O = 99;
        for (let a = -1; a <= 1; a++) for (let j = -1; j <= 1; j++) for (const [X, Y, vx, vy, len, ax, ay] of og.get(`${cx + a},${cy + j}`) ?? []) { const c = ux * vx + uy * vy; if (Math.abs(c) < 0.94) continue; const t = (x - X) * ax + (y - Y) * ay; if (t < -3 || t > len + 3) continue; const d = Math.abs((x - X) * ay - (y - Y) * ax); if (c > 0) S = Math.min(S, d); else O = Math.min(O, d); }
        if (S < R && O > S + 5) g += s / n; else if (O < R && S > O + 5) b += s / n;
      }
    }
    return [g, b];
  };
}

/** JARTIC の一方通行（code 11）の点の並びから、同じ形の関数を作る */
export function jarticOneways(recs, origin) {
  const ways = [], K = 100000;
  for (const r of recs) if (r.code === 11) for (const s of r.segments) { if (s.length < 2) continue; const c = []; let x = 0, y = 0; for (const [lo, la] of s) { const X = Math.round((lo - origin[0]) * K), Y = Math.round((la - origin[1]) * K); c.push(X - x, Y - y); x = X; y = Y; } const w = []; w[5] = r.dirCode === '1' ? -1 : 1; w[9] = c; ways.push(w); }
  return osmOneways({ meta: { base: origin, scale: K }, ways }, origin);
}
