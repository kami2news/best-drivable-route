// 国土地理院の道路中心線（ベクトルタイル提供実験 experimental_rdcl）を、エンジンの道路網（area）に変換する。
// 入力は data/real/*.txt の圧縮形式（1 行 1 区間）:
//   ID|幅員区分|道路種別|状態|代表幅員|中央分離帯|有料|階層|経度緯度（1e-5 度の整数。最初の点は絶対値、以降は差分）
//   幅員区分: 1=3m未満 2=3m-5.5m未満 3=5.5m-13m未満 4=13m-19.5m未満 5=19.5m以上
//   道路種別: n=国道 p=都道府県道 m=市区町村道等 e=高速自動車国道等
//   状態: 0=通常部 1=橋・高架 2=トンネル
//
// 幅員は「区分」しか分からないので widthRange（下限・上限）として入れる。
// エンジンは快適性を下限（安全側）、除外の判定を上限で評価する（v0.9 §46）。Confidence は低になる。
// 「3m未満」の下限は分からないので 2.0 m とした（仮。車が通る道として現実的な下限）。
// 一方通行・規制・速度はこのデータにないので、一方通行なし・道路種別ごとの仮の速度で作る（実際の案内には使えない）。

const RANK = {
  1: { label: '3m未満', min: 2.0, max: 3.0 },
  2: { label: '3m-5.5m未満', min: 3.0, max: 5.5 },
  3: { label: '5.5m-13m未満', min: 5.5, max: 13.0 },
  4: { label: '13m-19.5m未満', min: 13.0, max: 19.5 },
  5: { label: '19.5m以上', min: 19.5, max: 19.5 },
};
const CATEGORY = { n: '国道', p: '県道', m: '市道', e: '高速道路' };

/** 道路種別（v0.9 §8 の 8 種）と仮の速度（km/h） */
function classify(cat, rank) {
  if (cat === 'e') return { roadClass: 'expressway', speedKmh: 80 };
  if (cat === 'n') return { roadClass: 'national', speedKmh: 40 };
  if (cat === 'p') return { roadClass: 'prefectural', speedKmh: 40 };
  if (rank >= 3) return { roadClass: 'municipal', speedKmh: 30 };
  return { roadClass: 'residential', speedKmh: rank === 1 ? 15 : 20 };
}

/**
 * 道路縁から計算した幅員（tsurugamine-edge-widths.txt）を読む。キーは区間の順番（0 始まり）
 * @returns {Map<number, {p20:number, median:number, coverage:number}>}
 */
export function parseEdgeWidths(text) {
  const out = new Map();
  for (const line of text.split('\n')) {
    if (!line || line.startsWith('#')) continue;
    const [i, p20, median, coverage] = line.split(':').map(Number);
    out.set(i, { p20, median, coverage });
  }
  return out;
}

/** 圧縮形式のテキストを区間の配列にする */
export function parseRdcl(text) {
  const lines = text.split('\n').filter(Boolean);
  if (!lines[0].startsWith('P ')) throw new Error('先頭行に ID の接頭辞（P [...]）がありません。');
  const prefixes = JSON.parse(lines[0].slice(2));
  return lines.slice(1).map((line, i) => {
    const f = line.split('|');
    if (f.length !== 9) throw new Error(`${i + 2} 行目の列の数が 9 ではありません（${f.length}）。`);
    const [pi, suffix] = f[0].split(':');
    const nums = f[8].split(' ').map(Number);
    const pts = [[nums[0], nums[1]]];
    for (let k = 2; k < nums.length; k += 2) pts.push([pts.at(-1)[0] + nums[k], pts.at(-1)[1] + nums[k + 1]]);
    return {
      rid: prefixes[+pi] + suffix, rank: +f[1], cat: f[2], state: +f[3], widthTag: +f[4],
      median: +f[5] === 1, toll: +f[6] === 1, level: +f[7],
      lonlat: pts.map(([x, y]) => [x / 1e5, y / 1e5]),
    };
  });
}

/**
 * 区間を道路網にする。端点が同じ座標（1e-5 度、約 1 m）の区間どうしをつなぐ。
 * 座標は原点（origin）からのメートル（x＝東、y＝北）に直す。
 */
/** 位置の鍵（経度・緯度の 10 万倍の整数）から、短い ID を作る */
function nodeIdOf(k) { const [a, b] = k.split(',').map(Number); return `${a.toString(36)}.${b.toString(36)}`; }
/** 文字列の短いハッシュ（36 進 7 桁） */
export function hash36(str) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) { const c = str.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36).slice(0, 7);
}

export function rdclToArea(segments, { name, origin, date, source = '国土地理院 道路中心線（ベクトルタイル提供実験）', edgeWidths = null, edgeSource = '国土地理院 地理院地図Vector の道路縁から計算（20 パーセンタイル）', edgeDate = date, globalIds = false } = {}) {
  const lat0 = origin?.[1] ?? segments[0].lonlat[0][1];
  const lon0 = origin?.[0] ?? segments[0].lonlat[0][0];
  const mPerDegLat = 111320, mPerDegLon = 111320 * Math.cos((lat0 * Math.PI) / 180);
  const toXY = ([lon, lat]) => [Math.round((lon - lon0) * mPerDegLon * 10) / 10, Math.round((lat - lat0) * mPerDegLat * 10) / 10];
  const key = ([lon, lat]) => `${Math.round(lon * 1e5)},${Math.round(lat * 1e5)}`;

  // 1 m 未満の区間（タイルの境目の切れ端など）は、両端を同じ点としてまとめる
  const parent = new Map();
  const find = (k) => { while (parent.has(k) && parent.get(k) !== k) k = parent.get(k); return k; };
  for (const s of segments) {
    if (s.lonlat.length < 2) continue;
    const a = toXY(s.lonlat[0]), b = toXY(s.lonlat.at(-1));
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 1.0) { const ka = find(key(s.lonlat[0])), kb = find(key(s.lonlat.at(-1))); if (ka !== kb) parent.set(kb, ka); }
  }
  const nodes = new Map();
  const nodeOf = (ll) => {
    const k = find(key(ll));
    // globalIds: 区画を分けて作っても同じ交差点が同じ ID になるよう、位置から ID を作る（首都圏の DB、DEC-029）
    if (!nodes.has(k)) { const [x, y] = toXY(ll); nodes.set(k, { id: globalIds ? nodeIdOf(k) : `g${nodes.size}`, name: null, x, y, signal: null, visibility: null, lon: ll[0], lat: ll[1] }); }
    return nodes.get(k).id;
  };
  const links = [];
  const seen = new Set();
  segments.forEach((s, idx) => {
    if (s.lonlat.length < 2) return;
    const from = nodeOf(s.lonlat[0]), to = nodeOf(s.lonlat.at(-1));
    if (from === to) return; // 長さのない区間・輪になった区間は使わない
    const sig = [from, to].sort().join('-') + ':' + s.rid;
    if (seen.has(sig)) return;
    seen.add(sig);
    const xy = s.lonlat.map(toXY);
    let lengthM = 0;
    for (let i = 1; i < xy.length; i++) lengthM += Math.hypot(xy[i][0] - xy[i - 1][0], xy[i][1] - xy[i - 1][1]);
    if (lengthM < 1.0) return;
    // 1.5 m 未満は道路縁の取り違え（中心線が縁をまたぐなど）とみなして使わない
    const ew0 = edgeWidths?.get(idx);
    const ew = ew0 && ew0.p20 >= 1.5 ? ew0 : null;
    const r = RANK[s.rank];
    const { roadClass, speedKmh } = classify(s.cat, s.rank);
    links.push({
      id: globalIds ? `${s.rid}#${hash36(from + '|' + to)}` : `${s.rid}#${links.length}`, from, to,
      name: CATEGORY[s.cat] || '道路', // 道路名のデータはないので種別だけ（幅は widthRange・widths に持つ）
      roadClass, residential: roadClass === 'residential', lengthM: Math.round(lengthM * 10) / 10, speedKmh,
      // 道路縁から測れた区間は実測扱い（道路の全幅。歩道を含むことがある）、測れなかった区間は幅員区分だけ
      widths: ew ? [{ valueM: ew.p20, source: edgeSource, date: edgeDate, medianM: ew.median, coverage: ew.coverage }] : [],
      widthRange: r ? { minM: r.min, maxM: r.max, label: r.label, source, date } : null,
      curveRadiusM: null, gradePct: null, visibility: null,
      tollRoad: s.toll, shape: xy.slice(1, -1),
      gsi: { rid: s.rid, rank: s.rank, state: s.state, median: s.median, index: idx },
    });
  });
  return {
    meta: { name, source, note: '国土地理院の道路中心線から作った検証用の道路網。一方通行・規制・速度・信号は入っていないため、実際の案内には使えない。', updated: date },
    nodes: [...nodes.values()], links,
  };
}

/** つながっている部分ごとに分け、いちばん大きい部分だけを残す（タイルの端で切れた小片を落とす） */
export function largestComponent(area) {
  // 節に番号を付け、数の配列でつながりを調べる（文字列の表と集合では、35 万区間で 1 秒かかる。DEC-051）
  const N = area.nodes.length, idx = new Map();
  for (let i = 0; i < N; i++) idx.set(area.nodes[i].id, i);
  const up = new Int32Array(N), size = new Int32Array(N).fill(1);
  for (let i = 0; i < N; i++) up[i] = i;
  const root = (i) => { while (up[i] !== i) { up[i] = up[up[i]]; i = up[i]; } return i; };
  for (const l of area.links) {
    let a = root(idx.get(l.from)), b = root(idx.get(l.to));
    if (a === b) continue;
    if (size[a] < size[b]) [a, b] = [b, a];
    up[b] = a; size[a] += size[b];
  }
  let best = -1; // 同じ大きさなら、先に出てくる節のほう
  for (let i = 0; i < N; i++) { const r = root(i); if (best < 0 || size[r] > size[best]) best = r; }
  if (best >= 0 && size[best] === N) return { ...area, nodes: [...area.nodes], links: [...area.links] };
  return { ...area, nodes: area.nodes.filter((_, i) => root(i) === best), links: area.links.filter((l) => root(idx.get(l.from)) === best) };
}
