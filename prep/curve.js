// 線の形からカーブの半径を推定する。ブラウザでも使うため、Node.js の部品に頼らない（標高の計算は prep/dem.js）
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
