// 地図に出す道路標識の絵（DEC-038）。形は道路標識・区画線及び道路標示に関する命令の様式に寄せ、画面の大きさで読めるよう線と文字を整理した。
//  国道 = 角の丸い逆三角、都道府県道 = 六角形、高速の番号 = 緑の横長、都市高速 = 緑の盾形、最高速度 = 赤い輪、一方通行 = 青地に白い矢印
// 地図が必要とした番号の絵だけを、その場で描いて登録する（番号は 1,100 種を超えるため）
const FONT = (px) => `700 ${px}px "BIZ UDPGothic", "Segoe UI", "Hiragino Sans", "Noto Sans JP", Arial, sans-serif`;
const DAY = { blue: '#1f56a5', green: '#23794a', line: '#ffffff', edge: '#1b2a40', text: '#ffffff', plate: '#ffffff', ink: '#1a1a1a', red: '#c8202f' };
// 夜は同じ形で暗くする（目が疲れないように。navi-map の決まり E1〜E6）
const NIGHT = { blue: '#2f4f7d', green: '#2f6047', line: '#b9b6ac', edge: '#0f1115', text: '#f0ece0', plate: '#c9c5b8', ink: '#1a1a1a', red: '#a83c46' };
const SHAPE = {
  nat: { w: 37, h: 32, ty: 12.4, px: [16, 15, 12.5], path: (g) => { g.moveTo(8, 2); g.lineTo(29, 2); g.quadraticCurveTo(37, 2, 34, 9); g.lineTo(23.4, 27); g.quadraticCurveTo(18.5, 33.5, 13.6, 27); g.lineTo(3, 9); g.quadraticCurveTo(0, 2, 8, 2); g.closePath(); } },
  pref: { w: 35, h: 27, ty: 13.6, px: [16, 15, 12.5], path: (g) => { g.moveTo(10, 2); g.lineTo(25, 2); g.lineTo(33, 13.5); g.lineTo(25, 25); g.lineTo(10, 25); g.lineTo(2, 13.5); g.closePath(); } },
  exp: { w: 36, h: 22, ty: 11.6, px: [14, 14, 13], path: (g) => g.roundRect(2, 2, 32, 18, 3) },
  met: { w: 28, h: 28, ty: 13.6, px: [16, 14, 12], path: (g) => { g.moveTo(5, 2); g.lineTo(23, 2); g.quadraticCurveTo(26, 2, 26, 5); g.lineTo(26, 17); g.quadraticCurveTo(26, 23, 14, 26.5); g.quadraticCurveTo(2, 23, 2, 17); g.lineTo(2, 5); g.quadraticCurveTo(2, 2, 5, 2); g.closePath(); } },
};
const R = 3; // 端末の画素の細かさに合わせ、3 倍で描く

export function canvasImage(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = Math.round(w * R); c.height = Math.round(h * R);
  const g = c.getContext('2d', { willReadFrequently: true }); // 絵をすぐ読み戻すので、GPU に載せない
  g.scale(R, R);
  draw(g);
  return g.getImageData(0, 0, c.width, c.height);
}
function label(g, text, x, y, px, color) {
  g.font = FONT(px); g.fillStyle = color; g.textAlign = 'center'; g.textBaseline = 'alphabetic';
  // 字の上下の実寸で、見た目のまん中に置く
  const m = g.measureText(text);
  g.fillText(text, x, y + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2);
}

/** 名前（sign-nat-16、sign-pref-12+140、speed-40、jp-oneway。夜は末尾に @n）から絵を描く。
 * 地図の既製の絵（OpenFreeMap の sprite）に oneway や stop という名前があると、そちらが使われて向きも形も変わるので、jp- を付けて分ける。知らない名前は null */
export function signImage(id) {
  const [name, night] = id.split('@'), C = night ? NIGHT : DAY;
  let m = /^sign-(nat|pref|exp|met)-([A-Z0-9+]+)$/.exec(name);
  if (m) {
    const s = SHAPE[m[1]], nums = m[2].split('+'), gap = -2, W = s.w * nums.length + gap * (nums.length - 1);
    return canvasImage(W, s.h, (g) => nums.forEach((n, i) => {
      g.save(); g.translate(i * (s.w + gap), 0);
      g.lineJoin = 'round';
      g.beginPath(); s.path(g); g.strokeStyle = C.edge; g.lineWidth = 3.4; g.globalAlpha = 0.55; g.stroke(); g.globalAlpha = 1; // 道の色から浮かせる細い縁
      g.fillStyle = m[1] === 'exp' || m[1] === 'met' ? C.green : C.blue; g.fill();
      g.strokeStyle = C.line; g.lineWidth = 1.7; g.stroke();
      label(g, n, s.w / 2, s.ty, s.px[Math.min(n.length, 3) - 1], C.text);
      g.restore();
    }));
  }
  m = /^speed-(\d{2,3})$/.exec(name);
  if (m) return canvasImage(26, 26, (g) => {
    g.beginPath(); g.arc(13, 13, 12.2, 0, Math.PI * 2); g.fillStyle = C.plate; g.fill();
    g.beginPath(); g.arc(13, 13, 10, 0, Math.PI * 2); g.strokeStyle = C.red; g.lineWidth = 3.2; g.stroke();
    label(g, m[1], 13, 13.2, m[1].length > 2 ? 9.5 : 12, C.ink);
  });
  if (name === 'jp-oneway') return canvasImage(30, 13, (g) => {
    g.beginPath(); g.roundRect(1, 1, 28, 11, 2); g.fillStyle = C.blue; g.fill(); g.strokeStyle = C.line; g.lineWidth = 1.3; g.stroke();
    g.fillStyle = C.text; g.beginPath(); g.moveTo(5, 5.1); g.lineTo(17, 5.1); g.lineTo(17, 2.8); g.lineTo(25.5, 6.5); g.lineTo(17, 10.2); g.lineTo(17, 7.9); g.lineTo(5, 7.9); g.closePath(); g.fill();
  });
  // 通行止め（白地に赤い輪と斜めの線）。色だけでは時間帯規制と見分けにくい人がいるので、形でも示す（DEC-045）
  if (name === 'jp-closed') return canvasImage(24, 24, (g) => {
    g.beginPath(); g.arc(12, 12, 11.4, 0, Math.PI * 2); g.fillStyle = C.plate; g.fill();
    g.strokeStyle = C.red; g.lineWidth = 2.6; g.beginPath(); g.arc(12, 12, 9.3, 0, Math.PI * 2); g.moveTo(5.8, 5.8); g.lineTo(18.2, 18.2); g.moveTo(18.2, 5.8); g.lineTo(5.8, 18.2); g.stroke();
  });
  if (name === 'jp-stop') return canvasImage(32, 28, (g) => {
    const tri = (o) => { g.beginPath(); g.moveTo(1 + o * 1.75, 1 + o); g.lineTo(31 - o * 1.75, 1 + o); g.lineTo(16, 27 - o * 2); g.closePath(); };
    g.lineJoin = 'round'; tri(0); g.fillStyle = C.plate; g.fill(); tri(1.6); g.fillStyle = C.red; g.fill();
    label(g, '止まれ', 16, 8, 6.2, C.text);
  });
  // 文字の長さに合わせて伸ばす板: 交差点名（青）、IC・JCT・SA・PA（緑）
  if (name === 'plate-blue' || name === 'plate-green') return canvasImage(20, 20, (g) => {
    g.beginPath(); g.roundRect(1, 1, 18, 18, 3); g.fillStyle = name === 'plate-blue' ? C.blue : C.green; g.fill(); g.strokeStyle = C.line; g.lineWidth = 1.2; g.stroke();
  });
  return null;
}

/** 「国道16号」「県道40号」「E1」などの書き方から、標識の名前にする。標識にできないものは null */
export function signName(ref, roadClass = '') {
  const t = String(ref ?? ''), nums = [...t.matchAll(/\d+/g)].map((m) => m[0]).slice(0, 2);
  if (/^国道\d/.test(t)) return `sign-nat-${nums.join('+')}`;
  if (/^[都道府県]道\d/.test(t)) return `sign-pref-${nums.join('+')}`;
  const one = t.split('・')[0].toUpperCase();
  if (/^(E\d{1,2}A?|C[34]|CA)$/.test(one)) return `sign-exp-${one}`;
  if (/^(K\d|S\d|C[12]|B|Y)$/.test(one) || (/^([1-9]|1[0-6]|3[12])$/.test(one) && roadClass === 'expressway')) return `sign-met-${one}`;
  return null;
}
const urls = new Map();
/** 画面（HTML）で使う標識の絵。{url, w, h} */
export function signUrl(id) {
  if (!urls.has(id)) {
    const img = signImage(id);
    if (!img) return null;
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height; c.getContext('2d').putImageData(img, 0, 0);
    urls.set(id, { url: c.toDataURL(), w: img.width / R, h: img.height / R });
  }
  return urls.get(id);
}

/** 地図が知らない絵を求めたら、描いて登録する */
export function attachSigns(map) {
  map.on('styleimagemissing', ({ id }) => {
    if (map.hasImage(id)) return;
    const img = signImage(id);
    if (!img) return;
    // 伸び縮みの範囲は、絵の実際の画素で指定する（画面の px で書くと、文字が左上にずれる）
    const plate = id.startsWith('plate-') ? { stretchX: [[6 * R, 14 * R]], stretchY: [[6 * R, 14 * R]], content: [4 * R, 3 * R, 16 * R, 17 * R] } : {};
    map.addImage(id, img, { pixelRatio: R, ...plate });
  });
}

/**
 * 同じ交差点に並ぶ信号（停止線ごとに 1 つずつある）を 1 つにまとめ、同じ名前の交差点名も 1 つにする。名前は信号のすぐ上に出す
 * @param feats 地図に出す点（kind: signal・signal-est・isec ほか）
 */
export function mergeJunctions(feats, { nearM = 38, nameM = 160 } = {}) {
  const lat0 = feats[0]?.geometry.coordinates[1] ?? 35, mLon = 111320 * Math.cos((lat0 * Math.PI) / 180);
  const dist = (a, b) => Math.hypot((a[0] - b[0]) * mLon, (a[1] - b[1]) * 111320);
  const cluster = (list, r, same) => {
    const out = [], grid = new Map(), cell = r / 111320, key = (c) => [Math.floor((c[0] * mLon) / 111320 / cell), Math.floor(c[1] / cell)];
    for (const f of list) {
      const c = f.geometry.coordinates, [gx, gy] = key(c);
      let hit = null, hd = r;
      for (let i = gx - 1; i <= gx + 1; i++) for (let j = gy - 1; j <= gy + 1; j++) for (const k of grid.get(`${i},${j}`) ?? []) { const d = dist(k.at, c); if (d < hd && same(k.f, f)) { hd = d; hit = k; } }
      if (hit) { hit.pts.push(c); hit.sure ||= f.properties.kind === 'signal'; continue; }
      const k = { f, at: c, pts: [c], sure: f.properties.kind === 'signal' };
      out.push(k); const id = `${gx},${gy}`; if (!grid.has(id)) grid.set(id, []); grid.get(id).push(k);
    }
    return out.map((k) => ({ ...k, c: [0, 1].map((i) => k.pts.reduce((s, p) => s + p[i], 0) / k.pts.length) }));
  };
  const isSig = (f) => f.properties.kind === 'signal' || f.properties.kind === 'signal-est';
  const put = (f, c, props = {}) => ({ ...f, properties: { ...f.properties, ...props }, geometry: { type: 'Point', coordinates: c } });
  const signals = cluster(feats.filter(isSig), nearM, () => true).map((k) => put(k.f, k.c, { kind: k.sure ? 'signal' : 'signal-est' }));
  const names = cluster(feats.filter((f) => f.properties.kind === 'isec'), nameM, (a, b) => a.properties.name === b.properties.name).map((k) => {
    let best = null, bd = 60;
    for (const s of signals) { const d = dist(s.geometry.coordinates, k.c); if (d < bd) { bd = d; best = s; } }
    return put(k.f, best ? best.geometry.coordinates : k.c);
  });
  return [...feats.filter((f) => !isSig(f) && f.properties.kind !== 'isec'), ...signals, ...names];
}
