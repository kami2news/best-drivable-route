// 道路グラフ（Road Graph）
// ノード＝交差点・地点、リンク＝道路の区間。リンクは双方向を基本とし、oneway なら from→to のみ。
//
// Link のおもな属性（null は「データなし」。推測で埋めない）
//   lengthM, speedKmh, roadClass, name, oneway
//   widths: [{valueM, source, date}]   幅員。複数の出典を持てる
//   gradePct, curveRadiusM, residential, signalAt(ノード側)
//   toll: {cashYen, etcYen}, expressway, tollRoad, etcOnly
//   restrictions: {noEntry, maxWidthM, maxHeightM, maxLengthM}
//   sources: 出典の説明（文字列の配列）

/** @typedef {{id:string,name?:string,x:number,y:number,city?:string,signal?:boolean,visibility?:'good'|'poor'|null}} RoadNode */

export class RoadGraph {
  constructor({ nodes, links, meta = {}, pois = [] }) {
    this.meta = meta;
    /** 地物（コンビニ・駅など）。案内の目印に使う: {id, kind, name, x, y, nodeId} */
    this.pois = pois;
    this.nodes = new Map(nodes.map((n) => [n.id, n]));
    this.links = new Map(links.map((l) => [l.id, l]));
    /** @type {Map<string, Arc[]>} ノードから出る有向の弧 */
    this.out = new Map();
    /** 弧の総数。弧の通し番号 arc.i は 0 から（探索で配列を引くため） */
    this.arcCount = 0;
    for (const n of nodes) this.out.set(n.id, []);
    for (const l of links) {
      if (!this.nodes.has(l.from) || !this.nodes.has(l.to)) {
        throw new Error(`リンク ${l.id} の端点が見つかりません。ノードの ID を確認してください。`);
      }
      this._addArc(l, l.from, l.to, 'f');
      if (!l.oneway) this._addArc(l, l.to, l.from, 'r');
    }
    // A* の下限見積もり用: 最高速度と「リンク長 ÷ 直線距離」の最小値（見積もりが実際を超えないように）
    // 区間が多いと Math.max(...配列) は呼び出しの深さを超えるので、ループで求める（首都圏、DEC-029）
    this.maxSpeedMps = links.reduce((m, l) => Math.max(m, l.speedKmh / 3.6), 0);
    let ratio = 1;
    for (const l of links) {
      const a = this.nodes.get(l.from), b = this.nodes.get(l.to);
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (d > 0) ratio = Math.min(ratio, l.lengthM / d);
    }
    this.lengthRatio = ratio;
  }

  /** A* の見積もり: ノード a から b まで、どんなに速くてもかかる秒数 */
  lowerBoundS(aId, bId) {
    const a = this.nodes.get(aId), b = this.nodes.get(bId);
    return (Math.hypot(a.x - b.x, a.y - b.y) * this.lengthRatio) / this.maxSpeedMps;
  }

  /** 交差点につながる道路の本数（何差路か） */
  legCount(nodeId) {
    if (!this._legs) {
      this._legs = new Map();
      for (const l of this.links.values()) for (const n of [l.from, l.to]) this._legs.set(n, (this._legs.get(n) || 0) + 1);
    }
    return this._legs.get(nodeId) || 0;
  }

  /**
   * 交差点の目印になる地物を返す（交差点から maxM 以内。優先度の高い種類、近いものの順）。なければ null
   * @param {Record<string, number>} priority 種類ごとの優先度（小さいほど優先）
   */
  landmarkNear(nodeId, priority, maxM = 40) {
    const n = this.node(nodeId);
    let best = null, key = Infinity;
    for (const p of this.pois) {
      const d = Math.hypot(p.x - n.x, p.y - n.y);
      if (d > maxM) continue;
      const k = (priority[p.kind] ?? 10) * 1000 + d;
      if (k < key) { key = k; best = { ...p, distM: Math.round(d) }; }
    }
    return best;
  }

  /** 交差点に入ってくる弧 */
  into(nodeId) {
    if (!this._into) {
      this._into = new Map();
      for (const as of this.out.values()) for (const a of as) { const x = this._into.get(a.to); if (x) x.push(a); else this._into.set(a.to, [a]); }
    }
    return this._into.get(nodeId) ?? [];
  }

  _addArc(link, from, to, dir) {
    const arc = { id: `${link.id}:${dir}`, link, from, to, dir, i: this.arcCount++, h: null, exit: null, entry: null };
    this.out.get(from).push(arc);
  }

  node(id) {
    const n = this.nodes.get(id);
    if (!n) throw new Error(`地点 ${id} が見つかりません。`);
    return n;
  }
}

/** @typedef {{id:string, link:object, from:string, to:string, dir:'f'|'r'}} Arc */

/** 向きを測る長さ（m）: 交差点の前後この長さの形で、入る向き・出る向きを決める（DEC-032） */
export const HEADING_SPAN_M = 25;

/** 点の並び（始点から）で、HEADING_SPAN_M だけ進んだ所 */
function pointAlong(pts) {
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1], [bx, by] = pts[i], d = Math.hypot(bx - ax, by - ay);
    if (acc + d >= HEADING_SPAN_M) { const t = (HEADING_SPAN_M - acc) / d; return [ax + (bx - ax) * t, ay + (by - ay) * t]; }
    acc += d;
  }
  return pts[pts.length - 1];
}

/** 弧の始まりと終わりの向き（ラジアン）。区間の形（shape）があれば形から、なければ両端を結んだ向き。1 度計算したら弧に持つ */
function headings(graph, arc) {
  if (arc.h) return arc.h;
  const p = graph.node(arc.from), q = graph.node(arc.to), shape = arc.link.shape;
  if (!shape || shape.length === 0) { const h = Math.atan2(q.y - p.y, q.x - p.x); return (arc.h = [h, h]); }
  const pts = [[p.x, p.y], ...(arc.dir === 'f' ? shape : [...shape].reverse()), [q.x, q.y]];
  const s = pointAlong(pts), e = pointAlong([...pts].reverse());
  return (arc.h = [Math.atan2(s[1] - p.y, s[0] - p.x), Math.atan2(q.y - e[1], q.x - e[0])]);
}

/**
 * 進入する弧 a から退出する弧 b への曲がり方を分類する（左側通行、y は北向きが正）。
 * @returns {{maneuver:string, angleDeg:number}}
 */
export function classifyTurn(graph, a, b) {
  const h1 = headings(graph, a)[1], h2 = headings(graph, b)[0];
  let d = ((h2 - h1) * 180) / Math.PI;
  while (d > 180) d -= 360;
  while (d <= -180) d += 360;
  const abs = Math.abs(d);
  const side = d > 0 ? 'left' : 'right';
  let maneuver;
  if (abs < 30) maneuver = 'straight';
  else if (abs < 60) maneuver = `slight-${side}`;
  else if (abs < 135) maneuver = side;
  else maneuver = `sharp-${side}`;
  return { maneuver, angleDeg: Math.round(d) };
}

const refNos = (l) => `${l.ref ?? ''}`.match(/(国道|[都道府県]道)\d+号/g) ?? [];
/** 短い横道（link.jog、DEC-059）をはさんだ弧 a と c が、同じ番号の道のまっすぐな続きか */
const goesOn = (graph, a, c) => {
  if (a.link === c.link || !refNos(a.link).some((q) => refNos(c.link).includes(q))) return false;
  const d = (((headings(graph, c)[0] - headings(graph, a)[1]) * 180) / Math.PI + 540) % 360;
  return Math.abs((d < 0 ? d + 360 : d) - 180) <= 35;
};
/**
 * 負荷と時間を数えるための曲がり方（DEC-060）。道路中心線のずれでできた短い横道を通り抜ける所は、実際にはまっすぐな道なので直進とみなす。
 * 横道に入る所は、その先に続きの道があるとき、横道から出る所は、手前に続きの道があるときだけ。別の道から横道を通って曲がるときは、片方だけを数える
 */
export function drivenTurn(graph, a, b) {
  const through = (b.link.jog && graph.out.get(b.to).some((c) => c.link !== b.link && goesOn(graph, a, c))) || (a.link.jog && graph.into(a.from).some((c) => c.link !== a.link && goesOn(graph, c, b)));
  return through ? { maneuver: 'straight', angleDeg: 0 } : classifyTurn(graph, a, b);
}

const isHighway = (l) => l.roadClass === 'expressway' || l.roadClass === 'motorway';
/** 上下線が分かれた国道・県道（片方の線）。ここから逆の向きの道へ折り返すこともできないとみなす */
const isCarriageway = (l) => !!l.oneway && (l.roadClass === 'national' || l.roadClass === 'prefectural' || l.roadClass === 'major_local');
/** 高速道路どうし・高速道路と一般道で、これを超える折り返しは走れないとみなす角度と、「ふつうに進める」とみなす角度（度、DEC-049）。信号のある出入口は、斜めの交差点でどちらにも曲がれることがあるので緩くする */
export const HAIRPIN_DEG = { highway: 120, ramp: 135, signal: 150, natural: 110 };

/**
 * 走れない折り返しか（DEC-049）。高速道路の本線・連絡路の分かれ目で逆の向きの連絡路に入る、出入口や上下線の分かれた国道で来た方向へ折り返す、など。
 * 線の向きの粗さで唯一の出入口をふさがないよう、ほかにふつうに進める道（または入れる道）があるときだけ「走れない」とする。
 */
export function isHairpin(graph, a, b) {
  const hwA = isHighway(a.link), hwB = isHighway(b.link), ha = hwA || isCarriageway(a.link), hb = hwB || isCarriageway(b.link);
  if (!ha && !hb) return false;
  if (Math.abs(classifyTurn(graph, a, b).angleDeg) <= (hwA && hwB ? HAIRPIN_DEG.highway : (hwA || hwB) && !graph.node(a.to).signal ? HAIRPIN_DEG.ramp : HAIRPIN_DEG.signal)) return false;
  return (ha && hasNaturalExit(graph, a)) || (hb && hasNaturalEntry(graph, b));
}
/** 走れない折り返しに足す重さ（秒）。禁止にはしない: 線の粗さや抜けで、そこしか通れない所が経路なしになるため。一般道どうしは、大回りよりは先で折り返すほうが早いので軽くする */
export function hairpinCostS(graph, a, b) {
  return !isHairpin(graph, a, b) ? 0 : isHighway(a.link) || isHighway(b.link) ? 900 : 300;
}
/** 弧 a の先に、折り返さずに進める道があるか */
function hasNaturalExit(graph, a) {
  return (a.exit ??= graph.out.get(a.to).some((b) => b.link !== a.link && Math.abs(classifyTurn(graph, a, b).angleDeg) <= HAIRPIN_DEG.natural));
}
/** 弧 b へ、折り返さずに入れる道があるか */
function hasNaturalEntry(graph, b) {
  return (b.entry ??= graph.into(b.from).some((a) => a.link !== b.link && Math.abs(classifyTurn(graph, a, b).angleDeg) <= HAIRPIN_DEG.natural));
}

export const MANEUVER_LABEL = {
  straight: '直進', 'slight-left': '左方向', 'slight-right': '右方向',
  left: '左折', right: '右折', 'sharp-left': '鋭角に左折', 'sharp-right': '鋭角に右折',
};
