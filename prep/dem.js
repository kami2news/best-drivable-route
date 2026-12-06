// 国土地理院の標高タイル（PNG 標高タイル。DEM5A・DEM10B）から標高を引き、区間の勾配を求める（DEC-031）
// 仕様: https://maps.gsi.go.jp/development/demtile.html
//   x = 2^16 R + 2^8 G + B、x < 2^23 なら h = 0.01x、x = 2^23 は無効値、x > 2^23 なら h = 0.01(x − 2^24)
// 依存を増やさないため、PNG（8 ビット RGB・インターレースなし）の読み取りもここで行う。
import zlib from 'node:zlib';

/** 8 ビット RGB の PNG を読む → { w, h, px: Uint8Array（RGB の並び） } */
export function decodePngRgb(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('PNG ではありません');
  let p = 8, w = 0, h = 0, depth = 0, type = 0;
  const idat = [];
  let palette = null;
  while (p < buf.length) {
    const len = buf.readUInt32BE(p), kind = buf.toString('latin1', p + 4, p + 8), d = buf.subarray(p + 8, p + 8 + len);
    if (kind === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); depth = d[8]; type = d[9]; if (d[12]) throw new Error('インターレースの PNG は読めません'); }
    else if (kind === 'PLTE') palette = d;
    else if (kind === 'IDAT') idat.push(d);
    else if (kind === 'IEND') break;
    p += 12 + len;
  }
  if (depth !== 8 || (type !== 2 && type !== 6 && type !== 3)) throw new Error(`読めない PNG の形式（${depth} ビット、種類 ${type}）`);
  const bpp = type === 2 ? 3 : type === 6 ? 4 : 1;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = w * bpp, out = new Uint8Array(w * h * bpp);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], src = y * (stride + 1) + 1, dst = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? out[dst + x - bpp] : 0, b = y ? out[dst - stride + x] : 0, c = x >= bpp && y ? out[dst - stride + x - bpp] : 0;
      let v = raw[src + x];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const pp = a + b - c, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      out[dst + x] = v & 255;
    }
  }
  if (bpp === 3) return { w, h, px: out };
  const rgb = new Uint8Array(w * h * 3);
  for (let i = 0; i < w * h; i++) {
    if (bpp === 4) { rgb[i * 3] = out[i * 4]; rgb[i * 3 + 1] = out[i * 4 + 1]; rgb[i * 3 + 2] = out[i * 4 + 2]; }
    else { const k = out[i] * 3; rgb[i * 3] = palette[k]; rgb[i * 3 + 1] = palette[k + 1]; rgb[i * 3 + 2] = palette[k + 2]; }
  }
  return { w, h, px: rgb };
}

/** 標高タイルの画素 → 標高 m（無効値は NaN） */
export function demTileHeights({ w, h, px }) {
  const out = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const x = px[i * 3] * 65536 + px[i * 3 + 1] * 256 + px[i * 3 + 2];
    out[i] = x === 8388608 ? NaN : x < 8388608 ? x * 0.01 : (x - 16777216) * 0.01;
  }
  return out;
}

/**
 * 標高を引く関数を作る。
 * @param getTile (kind, z, x, y) => Float32Array | null（タイルがなければ null）
 * kind は 'dem5a'（z15、約 5 m）→ 'dem10b'（z14、約 10 m）の順に試す。画素の中は双一次で補間する。
 */
export function makeElevation(getTile) {
  const LEVELS = [['dem5a', 15, 'DEM5A'], ['dem10b', 14, 'DEM10B']];
  return function elevation(lon, lat) {
    for (const [kind, z, label] of LEVELS) {
      const n = 2 ** z, fx = ((lon + 180) / 360) * n, r = (lat * Math.PI) / 180;
      const fy = ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n;
      const tx = Math.floor(fx), ty = Math.floor(fy);
      const t = getTile(kind, z, tx, ty);
      if (!t) continue;
      const px = (fx - tx) * 256 - 0.5, py = (fy - ty) * 256 - 0.5;
      const x0 = Math.max(0, Math.min(255, Math.floor(px))), y0 = Math.max(0, Math.min(255, Math.floor(py)));
      const x1 = Math.min(255, x0 + 1), y1 = Math.min(255, y0 + 1), ax = Math.max(0, Math.min(1, px - x0)), ay = Math.max(0, Math.min(1, py - y0));
      const v00 = t[y0 * 256 + x0], v10 = t[y0 * 256 + x1], v01 = t[y1 * 256 + x0], v11 = t[y1 * 256 + x1];
      const h = (v00 * (1 - ax) + v10 * ax) * (1 - ay) + (v01 * (1 - ax) + v11 * ax) * ay;
      if (Number.isFinite(h)) return { h, src: label };
    }
    return null;
  };
}

/**
 * 区間の勾配（%）。形に沿って stepM ごとに標高を引き、windowM の幅で見たいちばん急な所を、始点→終点の向きの符号で返す。
 * 短すぎる区間・標高が取れない点がある区間は null。橋・トンネルは地面の標高になるので呼ぶ側で除く。
 * @param pts 形 [[lon, lat]...]（始点から終点）
 */
export function gradeOf(pts, elevation, { stepM = 10, windowM = 50, minLenM = 30, maxPct = 20 } = {}) {
  const mLon = 111320 * Math.cos((pts[0][1] * Math.PI) / 180);
  const seg = [];
  let total = 0;
  for (let i = 1; i < pts.length; i++) { const d = Math.hypot((pts[i][0] - pts[i - 1][0]) * mLon, (pts[i][1] - pts[i - 1][1]) * 111320); seg.push(d); total += d; }
  if (total < minLenM) return null;
  const at = (s) => {
    let acc = 0;
    for (let i = 0; i < seg.length; i++) {
      if (acc + seg[i] >= s || i === seg.length - 1) { const t = seg[i] ? Math.min(1, (s - acc) / seg[i]) : 0; return [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * t, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * t]; }
      acc += seg[i];
    }
    return pts.at(-1);
  };
  const n = Math.max(2, Math.round(total / stepM) + 1), step = total / (n - 1);
  const hs = [];
  let src = null;
  for (let k = 0; k < n; k++) { const [lon, lat] = at(k * step); const e = elevation(lon, lat); if (!e) return null; hs.push(e.h); if (!src || e.src === 'DEM10B') src = e.src; }
  const win = Math.max(1, Math.min(n - 1, Math.round(Math.min(windowM, total) / step)));
  let best = 0;
  for (let k = 0; k + win < n; k++) { const g = ((hs[k + win] - hs[k]) / (win * step)) * 100; if (Math.abs(g) > Math.abs(best)) best = g; }
  if (Math.abs(best) > maxPct) return null; // 20 % を超えるのは切り土・盛り土の縁にかかったなどで、道路の勾配とは考えにくい（DEC-031）
  return { pct: Math.round(best * 10) / 10, src };
}

/**
 * 区間の形からいちばん小さいカーブの半径（m）を推定する。5 m ごとに点を取り直し、前後 spanM 離れた 3 点を通る円の半径を見る。
 * 区間の両端の endM は交差点の曲がりを拾わないよう除く。まっすぐなら capM を返す。短すぎれば null。
 * @param xy 形 [[x, y]...]（m）
 */
export function curveRadiusOf(xy, { spanM = 15, endM = 8, capM = 5000, minLenM = 20 } = {}) {
  const seg = [];
  let total = 0;
  for (let i = 1; i < xy.length; i++) { const d = Math.hypot(xy[i][0] - xy[i - 1][0], xy[i][1] - xy[i - 1][1]); seg.push(d); total += d; }
  if (total < minLenM) return null;
  const at = (s) => {
    let acc = 0;
    for (let i = 0; i < seg.length; i++) {
      if (acc + seg[i] >= s || i === seg.length - 1) { const t = seg[i] ? Math.min(1, (s - acc) / seg[i]) : 0; return [xy[i][0] + (xy[i + 1][0] - xy[i][0]) * t, xy[i][1] + (xy[i + 1][1] - xy[i][1]) * t]; }
      acc += seg[i];
    }
    return xy.at(-1);
  };
  const span = Math.min(spanM, (total - 2 * Math.min(endM, total / 4)) / 2);
  if (span < 5) return capM;
  let best = capM;
  for (let s = Math.min(endM, total / 4) + span; s <= total - Math.min(endM, total / 4) - span + 1e-6; s += 5) {
    const a = at(s - span), b = at(s), c = at(s + span);
    const ab = Math.hypot(b[0] - a[0], b[1] - a[1]), bc = Math.hypot(c[0] - b[0], c[1] - b[1]), ca = Math.hypot(a[0] - c[0], a[1] - c[1]);
    const cross = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
    if (cross < 1e-6) continue;
    const r = (ab * bc * ca) / (2 * cross);
    if (r < best) best = r;
  }
  return Math.max(3, Math.round(best));
}
