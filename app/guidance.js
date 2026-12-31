// 走行中の案内（DEC-019）。画面に依存しない計算だけを置く（tests/guidance.test.js）。
//  - 経路を「走った距離」で表した形（drive model）にする
//  - 現在地を経路に当てはめ、次の案内・その次・残り・制限速度・この先の注意を出す
//  - 読み上げの文と、どの距離で読むかを決める
import { resolveWidth } from '../engine/scoring.js';
import { LANDMARK_PRIORITY } from '../engine/router.js';
import { timeRuleActive } from '../engine/scoring.js';
import { classifyStops } from './stops.js';

const GENERIC_ROAD = /^(市道|道路|県道|国道)$/;
const ACT_SHORT = { straight: '直進', 'slight-left': '左方向', 'slight-right': '右方向', left: '左折', right: '右折', 'sharp-left': '大きく左折', 'sharp-right': '大きく右折', 'uturn-left': 'U ターン', 'uturn-right': 'U ターン' };
const ACT_VOICE = { straight: 'まっすぐです', 'slight-left': '左方向です', 'slight-right': '右方向です', left: '左です', right: '右です', 'sharp-left': '大きく左です', 'sharp-right': '大きく右です', 'uturn-left': '左へ U ターンです', 'uturn-right': '右へ U ターンです' };

// ---------------------------------------------------------------- 案内地点を決める
// エンジンの buildGuidance は交差点の両端を結んだ向きで曲がり方を決めるため、曲がった道で「左方向」が出すぎる。
// 実地図版では、交差点の前後 20 m の形から向きを測り、次のときだけ案内する:
//  - 経由地
//  - 45° 以上曲がり、ほかにも進める道がある（ただの曲がり角は案内しない）
//  - 45° 未満でも、ほかに同じくらいまっすぐな道があって迷いうる（分岐）
// 近すぎる案内（40 m 未満）は 1 つにまとめる（「左折、すぐ右折」）。
// 高速道路・自動車専用道路の上（DEC-032）: 本線を走り続けるだけの所（出口の横を通るなど）は案内しない。
//   本線から出る所・ジャンクションの分かれ目は、もう一方の道と比べて左右を決め、「分岐を左方向」と行き先の道路名で伝える。

const bearingOf = (pts, mLon) => { const [a, b] = [pts[0], pts.at(-1)]; return Math.atan2((b[0] - a[0]) * mLon, (b[1] - a[1]) * 111320) * 180 / Math.PI; };
const turnDeg = (bin, bout) => { let d = bin - bout; while (d > 180) d -= 360; while (d <= -180) d += 360; return d; }; // 正が左
function headPts(pts, mLon, m = 20) { const out = [pts[0]]; let acc = 0; for (let i = 1; i < pts.length && acc < m; i++) { acc += Math.hypot((pts[i][0] - pts[i - 1][0]) * mLon, (pts[i][1] - pts[i - 1][1]) * 111320); out.push(pts[i]); } return out; }
const maneuverOf = (d) => { const a = Math.abs(d), side = d > 0 ? 'left' : 'right'; return a < 20 ? 'straight' : a < 50 ? `slight-${side}` : a < 140 ? side : `sharp-${side}`; };
const ACT = { straight: '直進', 'slight-left': '左方向', 'slight-right': '右方向', left: '左折', right: '右折', 'sharp-left': '大きく左折', 'sharp-right': '大きく右折', 'uturn-left': 'U ターン', 'uturn-right': 'U ターン' };

const ROAD_RANK = { expressway: 6, motorway: 6, national: 5, major_local: 4, prefectural: 4, municipal: 3, residential: 1, alley: 0 };
const isHighway = (l) => l.roadClass === 'expressway' || l.roadClass === 'motorway';

/** 弧の先 m メートルまでの形。区間が短いときは、その先（next で決める）をつなぐ */
function aheadPts(graph, arc, coordsOf, mLon, m, next) {
  let pts = coordsOf(arc.link, arc.from === arc.link.from ? 'f' : 'r').slice(), a = arc;
  const len = (p) => { let s = 0; for (let i = 1; i < p.length; i++) s += Math.hypot((p[i][0] - p[i - 1][0]) * mLon, (p[i][1] - p[i - 1][1]) * 111320); return s; };
  for (let k = 0; k < 6 && len(pts) < m; k++) { a = next(a); if (!a) break; pts = pts.concat(coordsOf(a.link, a.from === a.link.from ? 'f' : 'r').slice(1)); }
  return headPts(pts, mLon, m);
}

/** U ターンとみなす向きの変わり方（度）と、折り返す前後の間隔の上限（m） */
const UTURN = { deg: 150, spanM: 35, gapM: 30 };
/**
 * 来た方向へ戻る折り返しか（DEC-050）。上下線の分かれ目を回り込む所は、交差点では 100° ほどでも、すぐ手前か先の曲がりと合わせると逆を向く。
 * 案内地点（at）の前後 35 m までの形で、向きが 150° 以上同じ側へ変わり、行きと帰りの道が 30 m 以内に並ぶときに 'uturn-left'・'uturn-right' を返す。
 * lo・hi は、となりの案内地点の位置（ほかの曲がりを数えないため、そこより外は見ない）
 */
export function uturnAt(line, at, side, lo = -Infinity, hi = Infinity) {
  const pointAt = (s) => {
    let i = 1;
    while (i < line.length - 1 && line[i].s < s) i++;
    const a = line[i - 1], b = line[i], t = Math.max(0, Math.min(1, (s - a.s) / (b.s - a.s || 1)));
    return [a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t];
  };
  const end = line.at(-1).s, head = (s, e) => { const p = pointAt(s), q = pointAt(e); return (Math.atan2(q[0] - p[0], q[1] - p[1]) * 180) / Math.PI; };
  for (const back of [0, 10, 20, UTURN.spanM]) for (const fwd of [0, 10, 20, UTURN.spanM]) {
    const s = at - back, e = at + fwd;
    if (s - 15 < Math.max(0, lo) || e + 15 > Math.min(end, hi)) continue;
    // 途中の点を通って少しずつ測り、左右の取り違え（+170° と −190°）を防ぐ
    const mid = [head(s - 15, s), ...(back ? [head(at - Math.min(8, back), at)] : []), ...(fwd ? [head(at, at + Math.min(8, fwd))] : []), head(e, e + 15)];
    let sum = 0;
    for (let i = 1; i < mid.length; i++) sum += turnDeg(mid[i - 1], mid[i]);
    const p = pointAt(s - 15), q = pointAt(e + 15);
    const p2 = pointAt(Math.max(0, s - 55)), q2 = pointAt(Math.min(end, e + 55)); // もう 40 m 先でも並んでいる（鋭い分かれ道なら離れていく）
    if (Math.abs(sum) >= UTURN.deg && Math.abs(sum) <= 360 - UTURN.deg && Math.sign(sum) === side && Math.hypot(p[0] - q[0], p[1] - q[1]) <= UTURN.gapM && Math.hypot(p2[0] - q2[0], p2[1] - q2[1]) <= UTURN.gapM + 10) return side > 0 ? 'uturn-left' : 'uturn-right';
  }
  return null;
}

export function buildDriveSteps(graph, route, coordsOf) {
  const lat0 = graph.node(route.arcs[0].from).lat;
  const mLon = 111320 * Math.cos((lat0 * Math.PI) / 180);
  const stops = new Set((route.stops || []).slice(1, -1));
  const named = (l) => (GENERIC_ROAD.test(l.name || '') ? '' : l.name);
  const steps = [{ kind: 'start', maneuver: 'straight', nodeId: route.arcs[0].from, roadName: route.arcs[0].link.name, distanceM: 0 }];
  let since = 0, signals = 0;
  // 道路中心線のずれでできた短い横道（jog、tools/mark-jogs.mjs）を、同じ番号の道から同じ番号の道へ通り抜ける所（DEC-059）。k は横道の番目
  const refNos = (l) => `${l.ref ?? ''}`.match(/(国道|[都道府県]道)\d+号/g) ?? [];
  const jogAt = (k) => k > 0 && k < route.arcs.length - 1 && !!route.arcs[k].link.jog && refNos(route.arcs[k - 1].link).some((q) => refNos(route.arcs[k + 1].link).includes(q)) && goesOn(k);
  // 実際に通る前後の道の向き（横道から 60〜100 m 先）の差が 35 度以内か。印の横道を使う U ターンや、同じ番号の枝道へ曲がる所では黙らない
  const jogMemo = new Map();
  const goesOn = (k) => {
    if (jogMemo.has(k)) return jogMemo.get(k);
    const far = (step) => { // 横道の端から step の向きへ、経路の線を 100 m までたどる
      const p = [];
      let m = 0;
      for (let j = k + step; j >= 0 && j < route.arcs.length && m < 100; j += step) { const a = route.arcs[j], fwd = a.from === a.link.from; p.push(...coordsOf(a.link, (step > 0) === fwd ? 'f' : 'r').slice(p.length ? 1 : 0)); m += a.link.lengthM; }
      const at = (d) => { for (let j = 1; j < p.length; j++) { const u = Math.hypot((p[j][0] - p[j - 1][0]) * mLon, (p[j][1] - p[j - 1][1]) * 111320); if (u >= d && u > 0) return p[j - 1].map((v, c) => v + ((p[j][c] - v) * d) / u); d -= u; } return null; };
      const a = at(60), b = at(95);
      return a && b ? [a, b] : null;
    };
    const back = far(-1), ahead = far(1), ok = !!back && !!ahead && Math.abs(turnDeg(bearingOf([back[1], back[0]], mLon), bearingOf(ahead, mLon))) <= 35;
    jogMemo.set(k, ok);
    return ok;
  };
  route.arcs.forEach((arc, i) => {
    if (i > 0) {
      const prev = route.arcs[i - 1], N = arc.from, node = graph.node(N);
      const inPts = headPts(coordsOf(prev.link, prev.from === prev.link.from ? 'r' : 'f'), mLon).reverse(); // 交差点に入る 20 m
      const bin = bearingOf(inPts, mLon);
      const outOf = (a) => bearingOf(headPts(coordsOf(a.link, a.from === a.link.from ? 'f' : 'r'), mLon), mLon);
      const d = turnDeg(bin, outOf(arc));
      const others = (graph.out.get(N) || []).filter((a) => a.link !== arc.link && a.link !== prev.link).map((a) => turnDeg(bin, outOf(a)));
      const legNo = route.legStarts ? route.legStarts.indexOf(i, 1) : -1; // 何番目の寄る所を出る区間か
      const isVia = route.legStarts ? legNo > 0 : stops.has(N);
      if (isVia && route.freeAt?.has(i)) { // 止まって用事をする所（DEC-036）: 曲がり方ではなく、着くことを伝える
        steps.push({ kind: 'stop', maneuver: 'arrive', nodeId: N, viaNo: legNo, name: route.viaNames?.[legNo - 1] ?? '寄る所', roadName: arc.link.name, distanceM: since });
        since = arc.link.lengthM; signals = 0;
        return;
      }
      // 行き先の道路名: 連絡路のときは、その先で最初に出る名前のある道
      const toRoad = () => {
        if (!arc.link.ramp) return named(arc.link);
        const x = route.arcs.slice(i).find((y) => !y.link.ramp);
        return x ? named(x.link) || (isHighway(x.link) ? '' : '一般道') : '';
      };
      // 高速の連絡路に入る所: 名前と行き先（exits.js）を探すための線。連絡路の先に行き先が書かれていることもある。
      // split は、この連絡路に入ったあとで通る分かれ目の数（その先の行き先は、手前のものと食い違わないかを見るのに使う）
      const lines = () => {
        const out = [], ptsOf = (z) => coordsOf(z.link, z.from === z.link.from ? 'f' : 'r');
        for (let k = i, m = 0, split = 0; k < route.arcs.length && m < 400 && split < 2 && (k === i || route.arcs[k].link.ramp); m += route.arcs[k].link.lengthM, k++) {
          const a = route.arcs[k], outs = graph.out.get(a.from) || [];
          if (k > i && outs.length > 1) split++;
          if (split < 2) out.push({ pts: ptsOf(a), name: a.link.ramp ? null : a.link.name, m: a.link.lengthM, split, rivals: outs.filter((z) => z.link !== a.link && isHighway(z.link)).map(ptsOf) });
        }
        return out;
      };
      const exits = () => { const x = route.arcs.slice(i).find((y) => !y.link.ramp); return !x || !isHighway(x.link); };
      if (isHighway(prev.link) && isHighway(arc.link) && !isVia) {
        const forks = (graph.out.get(N) || []).filter((a) => a.link !== arc.link && a.link !== prev.link && isHighway(a.link));
        const stay = !arc.link.ramp && (forks.every((a) => a.link.ramp) || prev.link.name === arc.link.name);
        if (forks.length && !stay) {
          const mine = bearingOf(aheadPts(graph, arc, coordsOf, mLon, 120, (a) => route.arcs[route.arcs.indexOf(a) + 1]), mLon);
          const theirs = bearingOf(aheadPts(graph, forks[0], coordsOf, mLon, 120, (a) => (graph.out.get(a.to) || []).find((b) => b.link !== a.link && isHighway(b.link))), mLon);
          const maneuver = turnDeg(theirs, mine) > 0 ? 'slight-left' : 'slight-right';
          steps.push({ kind: 'turn', maneuver, nodeId: N, where: exits() ? '出口' : node.name || '分岐', landmark: null, signal: false, signalOrdinal: null, highway: true, lines: lines(),
            roadName: arc.link.name, toRoad: toRoad(), toRef: (route.arcs.slice(i).find((y) => !y.link.ramp) ?? arc).link.ref ?? null, toClass: (route.arcs.slice(i).find((y) => !y.link.ramp) ?? arc).link.roadClass ?? null, distanceM: since, angle: Math.round(d) });
          since = 0; signals = 0;
        }
        since += arc.link.lengthM;
        return;
      }
      if (!isVia && (jogAt(i) || jogAt(i - 1))) { // 実際にはまっすぐな道。信号は、横道の両端で 1 つと数える
        if (node.signal && !(jogAt(i - 1) && graph.node(prev.from).signal)) signals++;
        since += arc.link.lengthM;
        return;
      }
      const real = Math.abs(d) >= 45 ? others.length > 0 : others.some((o) => Math.abs(o) < Math.abs(d) + 25 && Math.abs(o) < 60);
      // 道なりに進むだけの分岐は黙る: 同じ名前の道が続く、またはほかの道より格が高い道をまっすぐ進むとき（DEC-033）
      const rankOf = (l) => ROAD_RANK[l.roadClass] ?? 0;
      const through = Math.abs(d) < 25 && ((named(arc.link) && arc.link.name === prev.link.name)
        || (graph.out.get(N) || []).filter((a) => a.link !== arc.link && a.link !== prev.link).every((a) => rankOf(a.link) < rankOf(arc.link)));
      if (isVia || (real && !through)) {
        const landmark = graph.landmarkNear?.(N, LANDMARK_PRIORITY) ?? null;
        const ord = node.signal ? signals + 1 : null;
        const maneuver = maneuverOf(d);
        let where = '';
        if (node.name) where = node.name;
        else if (ord && ord <= 3) where = ord === 1 ? '次の信号' : `${ord} つ目の信号`;
        else if (landmark) where = `${landmark.name}の角`;
        // 山道のつづら折りを U ターンと言わないよう、上下線の分かれた道（一方通行）を通る所だけを見る
        const same = named(arc.link) && arc.link.name === prev.link.name;
        const divided = (!!prev.link.oneway || !!arc.link.oneway) && (!same || (graph.out.get(N) || []).some((a) => a.link !== arc.link && a.link !== prev.link && a.link.name === arc.link.name));
        steps.push({ kind: isVia ? 'via' : 'turn', ...(arc.link.ramp ? { lines: lines() } : {}), divided, ...(isVia && legNo > 0 ? { viaNo: legNo } : {}), maneuver, nodeId: N, where, landmark, signal: !!node.signal, signalOrdinal: ord,
          roadName: arc.link.name, toRoad: toRoad(), toRef: (route.arcs.slice(i).find((y) => !y.link.ramp) ?? arc).link.ref ?? null, toClass: (route.arcs.slice(i).find((y) => !y.link.ramp) ?? arc).link.roadClass ?? null, distanceM: since, angle: Math.round(d) });
        since = 0; signals = 0;
      } else if (node.signal) signals++;
    }
    since += arc.link.lengthM;
  });
  const last = route.arcs.at(-1);
  steps.push({ kind: 'arrive', maneuver: 'straight', nodeId: last.to, roadName: last.link.name, distanceM: since });
  // 来た方向へ戻る折り返しは「U ターン」と伝える（DEC-050）
  const line = [];
  for (const a of route.arcs) for (const [lon, lat] of coordsOf(a.link, a.from === a.link.from ? 'f' : 'r')) {
    const x = lon * mLon, y = lat * 111320, p = line.at(-1), m = p ? Math.hypot(x - p.x, y - p.y) : 0;
    if (!p || m > 0.01) line.push({ x, y, s: p ? p.s + m : 0 });
  }
  if (line.length > 1) {
    let sum = 0;
    const scale = line.at(-1).s / (steps.reduce((t, st) => t + st.distanceM, 0) || 1), at = steps.map((st) => (sum += st.distanceM) * scale);
    steps.forEach((st, i) => {
      if ((st.kind !== 'turn' && st.kind !== 'via') || st.highway || Math.abs(st.angle) < 45 || !st.divided) return;
      st.maneuver = uturnAt(line, at[i], Math.sign(st.angle), i > 1 ? at[i - 1] : 0, i < steps.length - 2 ? at[i + 1] : Infinity) ?? st.maneuver;
    });
  }
  // 近すぎる案内をまとめる
  const out = [];
  for (const st of steps) {
    const p = out.at(-1);
    if (p && p.kind === 'turn' && st.kind === 'turn' && st.distanceM < 40) { p.then = st; p.distanceM += 0; out.push({ ...st, merged: true }); continue; }
    out.push(st);
  }
  for (const st of out) st.text = stepText(st);
  return out;
}

/** 案内の文。高速の分岐・出口は、名前（exits.js）が付いたあとにもう一度作る */
export function stepText(st) {
  if (st.kind === 'start') return `${st.roadName}を進みます`;
  if (st.kind === 'arrive') return '目的地に到着';
  if (st.kind === 'stop') return st.name;
  const t = `${st.where ? `${st.where}を` : ''}${ACT[st.maneuver]}`;
  return st.then ? `${t}、すぐ${ACT[st.then.maneuver]}` : t;
}

/**
 * @param graph RoadGraph
 * @param route planRoutes の候補（arcs を持つ）
 * @param steps buildGuidance の結果
 * @param coordsOf (link, dir) => [[lon,lat]...]
 * @param vehicle 車両（狭い道の注意に使う）
 */
export function buildDriveModel(graph, route, steps, coordsOf, vehicle) {
  steps ??= buildDriveSteps(graph, route, coordsOf);
  const line = [], cumLine = [], linksAlong = [], nodesAlong = [];
  let lat0 = null, mLon = 0, at = 0;
  const P = ([lon, lat]) => [lon * mLon, lat * 111320];
  route.arcs.forEach((a, i) => {
    const dir = a.from === a.link.from ? 'f' : 'r';
    const pts = coordsOf(a.link, dir);
    if (lat0 == null) { lat0 = pts[0][1]; mLon = 111320 * Math.cos((lat0 * Math.PI) / 180); }
    const start = at;
    pts.forEach((p, k) => {
      if (i > 0 && k === 0) return;
      if (line.length) { const [ax, ay] = P(line.at(-1)), [bx, by] = P(p); at += Math.hypot(bx - ax, by - ay); }
      line.push(p); cumLine.push(at);
    });
    linksAlong.push({ link: a.link, at0: start, at1: at, dir, level: vehicle ? resolveWidth(a.link, vehicle).level : 0 });
    const n = graph.node(a.to);
    nodesAlong.push({ id: a.to, at, signal: !!n.signal, stop: (n.regulationHints?.stop ?? 0) > 0, name: n.name });
  });
  // 案内地点の位置（走った距離）
  let acc = 0;
  const stepsAt = steps.map((s) => ({ ...s, at: (acc += s.distanceM) }));
  // この先の注意: 狭い道（L3 以上）の区間をまとめる・時間帯規制・一時停止
  const hazards = [];
  let run = null;
  for (const la of linksAlong) {
    if (la.level >= 3) {
      const w = resolveWidth(la.link, vehicle);
      if (run && la.at0 - run.at1 < 15) { run.at1 = la.at1; run.level = Math.max(run.level, la.level); run.minW = Math.min(run.minW, w.widthM ?? Infinity); }
      else { run = { kind: 'narrow', at0: la.at0, at1: la.at1, level: la.level, minW: w.widthM ?? Infinity }; hazards.push(run); }
    }
    if (la.link.timeRules?.length) hazards.push({ kind: 'timed', at0: la.at0, at1: la.at1, text: la.link.timeRules.map((r) => r.label).join('、'), rules: la.link.timeRules, dir: la.dir });
  }
  for (const n of nodesAlong) if (n.stop && !n.signal) hazards.push({ kind: 'stop', at0: n.at, at1: n.at, nodeId: n.id });
  // 急な坂（勾配 10 % 以上が 40 m 以上。国土地理院の標高から計算。DEC-031）: 続く区間はまとめ、上りか下りかは進む向きで
  let hill = null;
  for (const la of linksAlong) {
    const g = la.link.gradePct;
    const pct = Number.isFinite(g) ? (la.dir === 'r' ? -g : g) : null;
    if (pct != null && Math.abs(pct) >= 10) {
      if (hill && la.at0 - hill.at1 < 15 && Math.sign(pct) === Math.sign(hill.pct)) { hill.at1 = la.at1; if (Math.abs(pct) > Math.abs(hill.pct)) hill.pct = pct; }
      else { hill = { kind: 'steep', at0: la.at0, at1: la.at1, pct }; hazards.push(hill); }
    } else if (pct != null || la.at1 - la.at0 > 15) hill = null;
  }
  for (let k = hazards.length - 1; k >= 0; k--) { const h = hazards[k]; if (h.kind === 'steep' && h.at1 - h.at0 < 40) hazards.splice(k, 1); }
  // 踏切（OpenStreetMap）: 区間に付いた位置を経路に当てはめる
  const tmp = { line, cumLine, mLon };
  for (const la of linksAlong) for (const c of la.link.levelCrossings || []) {
    const s = snapToRoute(tmp, c, la.at0);
    if (s.offM < 15) hazards.push({ kind: 'crossing', at0: s.along, at1: s.along, lonlat: c });
  }
  // 狭い道の注意は、とても狭い（L4 以上）か、すれ違いにくい道（L3）が 100 m 以上続くときだけ（多すぎると聞き流される）
  for (let k = hazards.length - 1; k >= 0; k--) { const h = hazards[k]; if (h.kind === 'narrow' && h.level < 4 && h.at1 - h.at0 < 100) hazards.splice(k, 1); }
  hazards.sort((a, b) => a.at0 - b.at0);
  return classifyStops({ line, cumLine, mLon, totalM: at, linksAlong, nodesAlong, steps: stepsAt, hazards, timeS: route.timeS, distanceM: route.distanceM }, graph, coordsOf);
}

/** 現在地を経路に当てはめる。戻り値の along は経路の始めから走った距離、offM は経路からの離れ */
export function snapToRoute(model, [lon, lat], hintAlong = null) {
  const px = lon * model.mLon, py = lat * 111320;
  let best = Infinity, along = 0, seg = 0;
  for (let i = 1; i < model.line.length; i++) {
    // 前回の位置から大きく離れた区間は、交差・折り返しの取り違えを避けるため少し不利にする
    const [ax, ay] = [model.line[i - 1][0] * model.mLon, model.line[i - 1][1] * 111320];
    const [bx, by] = [model.line[i][0] * model.mLon, model.line[i][1] * 111320];
    const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L2));
    let d = Math.hypot(ax + dx * t - px, ay + dy * t - py);
    const a = model.cumLine[i - 1] + Math.sqrt(L2) * t;
    if (hintAlong != null && (a < hintAlong - 80 || a > hintAlong + 600)) d += 40;
    if (d < best) { best = d; along = a; seg = i; }
  }
  const [ax, ay] = model.line[seg - 1] ?? model.line[0], [bx, by] = model.line[seg] ?? model.line[0];
  const bearing = ((Math.atan2((bx - ax) * model.mLon, (by - ay) * 111320) * 180) / Math.PI + 360) % 360;
  return { along, offM: best, bearing };
}

/** 案内の短い文（画面の大きな文字） */
export function shortText(step) {
  if (step.kind === 'arrive') return '目的地';
  if (step.kind === 'start') return `${step.roadName}を進む`;
  return step.text;
}

/** 案内の補足（目印・行き先の道路） */
export function subText(step) {
  const parts = [];
  if (step.landmark && !(step.where || '').includes(step.landmark.name)) parts.push(`目印：${step.landmark.name}`);
  if (step.dest) parts.push(`${step.dest}方面`);
  if (step.toRoad && !(step.dest && step.toRoad === '一般道')) parts.push(`${step.toRoad}へ`);
  if (step.kind === 'via') parts.push('経由地');
  if (step.kind === 'stop') parts.push('寄る所');
  return parts.join('・');
}

/** 現在の状態（次の案内・その次・残り・制限速度・この先の注意） */
export function driveState(model, along) {
  const i = model.steps.findIndex((s) => s.at > along + 5 && !s.merged);
  const next = model.steps[i < 0 ? model.steps.length - 1 : i];
  const after = i >= 0 ? model.steps[i + 1] : null;
  const toNext = Math.max(0, next.at - along);
  const remainM = Math.max(0, model.totalM - along);
  const la = model.linksAlong.find((x) => x.at1 >= along) ?? model.linksAlong.at(-1);
  const ahead = model.hazards.filter((h) => !h.hidden && h.at1 >= along - 5 && h.at0 - along <= 400).map((h) => ({ ...h, inM: Math.max(0, Math.round(h.at0 - along)) }));
  return {
    idx: i < 0 ? model.steps.length - 1 : i, next, after: after && !next.then && after.kind !== 'arrive' && after.kind !== 'stop' && next.kind !== 'stop' && after.at - next.at < 150 ? after : null, toNext, remainM,
    remainS: model.timeS * (remainM / Math.max(model.totalM, 1)),
    speedLimit: la?.link.speedLimitKmh ?? null, roadName: la?.link.name ?? '', ahead,
  };
}

/** 注意の文 */
export function hazardText(h) {
  const where = h.inM < 20 ? 'ここから' : h.inM >= 995 ? `${(h.inM / 1000).toFixed(1)} km 先` : `${Math.round(h.inM / 10) * 10} m 先`;
  if (h.kind === 'narrow') return `${where} 狭い道 ${Math.round(h.at1 - h.at0)} m${Number.isFinite(h.minW) ? `（幅 ${h.minW.toFixed(1)} m）` : ''}`;
  if (h.kind === 'stop') return `${where} 一時停止`;
  if (h.kind === 'crossing') return `${where} 踏切`;
  if (h.kind === 'steep') return `${where} 急な${h.pct > 0 ? '上り' : '下り'}坂 ${Math.round(h.at1 - h.at0)} m（${Math.abs(h.pct).toFixed(0)}%）`;
  return `${where} 時間帯規制（${h.text}）`;
}

// ---------------------------------------------------------------- 静かな案内（DEC-041）
// 声は「聞き逃すと困ること」だけにする。画面には今までどおり出す。
//  - 曲がる所: 手前・近く・直前の 3 回まで。直前は短く、近くで言ったばかりなら言わない
//  - 一時停止: 自分側で、見落としやすい所だけ（stops.js の voice）。すぐ先で曲がるなら、曲がる案内と 1 つにまとめる
//  - 踏切: いつも ／ とても狭い道: いつも ／ 12% 以上の下り坂 ／ 時間帯規制: いま通れない時間に当たるときだけ
//  - 話している途中で次を重ねない（直前の案内だけは割り込む）

/** 声にするときの読み（IC・JCT などの略を開く） */
const sayName = (t) => t.replace(/IC/g, 'インター').replace(/JCT/g, 'ジャンクション').replace(/SA(?=$|出口)/, 'サービスエリア').replace(/PA(?=$|出口)/, 'パーキングエリア');
const roundM = (m) => (m >= 1000 ? `${(m / 1000).toFixed(1)}キロ` : `${Math.max(50, Math.round(m / 50) * 50)}メートル`);
const hazardKey = (h) => `h:${h.kind}:${Math.round(h.at0)}`;
/** 曲がる所のすぐ手前（または同じ場所）にある、声の対象の一時停止 */
const stopAtTurn = (st) => st.ahead.find((h) => h.kind === 'stop' && h.voice && st.toNext - h.inM > -5 && st.toNext - h.inM < 40);

/**
 * 曲がる案内の読み上げ。案内地点ごとに「遠く」「近く」「直前」の 3 回まで。読んだものは spoken に記録して繰り返さない。
 * 遠くで読む距離は道路の速さで変える（速い道ほど早めに）
 */
export function voiceFor(st, spoken, speedKmh = 40, { talking = false } = {}) {
  const k = `${st.idx}`;
  // 高速道路では、車線を変える余裕を見て 2 km 手前・500 m 手前で言う
  const fast = st.next.highway && speedKmh >= 60;
  const far = fast ? 2000 : speedKmh >= 60 ? 700 : 300, near = fast ? 500 : speedKmh >= 60 ? 250 : 100;
  const n = st.next, has = (t) => spoken.has(`${k}:${t}`);
  const mark = (t, text) => { spoken.add(`${k}:${t}`); return text.replace(/、、/g, '、'); };
  const inFar = st.toNext <= far && st.toNext > near + 50 && !has('far') && !has('near') && !talking; // 近くを言った後に、道が遅くなって「遠く」の距離に戻っても言わない
  const inNear = st.toNext <= near && !has('near') && (!talking || st.toNext < near * 0.6);
  if (n.kind === 'stop') { // 寄る所: 300 m ほど手前と、着く直前の 2 回
    if (inFar) return mark('far', `およそ${roundM(st.toNext)}先、${n.name}です`);
    return inNear ? mark('near', `まもなく、${n.name}です`) : null;
  }
  const act = ACT_VOICE[n.maneuver] ?? '', where = n.where ? `${sayName(n.where)}を` : '';
  // 分岐での直進は、近くで 1 回だけ短く言う
  if (n.kind !== 'arrive' && n.maneuver === 'straight') return inNear && st.toNext > 20 ? mark('near', `この先、${where}直進です`) : null;
  const then = n.then ? `。すぐ${ACT_VOICE[n.then.maneuver] ?? ''}` : st.after ? `。その先、${ACT_VOICE[st.after.maneuver] ?? ''}` : '';
  if (st.toNext <= 30 && !has('now')) {
    if (n.kind === 'arrive') return mark('now', '目的地に到着しました');
    if (!has('near')) { spoken.add(`${k}:near`); return mark('now', `${where}${act}${then}`); } // 近くで言えなかったとき（曲がった先がすぐ次の角）
    const said = [...spoken].find((x) => x.startsWith(`${k}:nearAt:`)), at = said ? Number(said.split(':')[2]) : Infinity;
    if (talking || at - st.toNext < Math.max(40, (speedKmh / 3.6) * 5)) return null; // 言ったばかり
    return mark('now', act);
  }
  if (inNear && st.toNext > 30) {
    spoken.add(`${k}:nearAt:${Math.round(st.toNext)}`);
    if (n.kind === 'arrive') return mark('near', 'まもなく目的地です');
    const halt = stopAtTurn(st);
    if (halt) spoken.add(hazardKey(halt));
    return mark('near', halt ? `まもなく一時停止です。${where}${act}${then}` : `まもなく、${where}${act}${then}`);
  }
  if (inFar) return mark('far', n.kind === 'arrive' ? `およそ${roundM(st.toNext)}先、目的地です` : `およそ${roundM(st.toNext)}先、${where}${act}${n.dest ? `。${n.dest}方面です` : ''}`);
  return null;
}

/** 時間帯規制が、いま（'HH:MM'）この向きに効いているか */
const closedNow = (h, now) => (h.rules || []).some((r) => (r.kind === 'closed' || (r.kind === 'oneway' && r.allowed !== h.dir)) && timeRuleActive(r, now));

/** この先の注意の読み上げ。声にするものを選び、近づいたら 1 回だけ */
export function hazardVoice(st, spoken, { speedKmh = 40, talking = false, now = null } = {}) {
  if (talking) return null;
  const reach = Math.min(150, Math.max(70, (speedKmh / 3.6) * 9)); // 9 秒前。遅い道で早く言いすぎない
  const turnSoon = st.next.kind === 'turn' && st.toNext <= 130 && !spoken.has(`${st.idx}:near`); // 曲がる案内がもうすぐ出る
  for (const h of st.ahead) {
    const k = hazardKey(h);
    if (h.hidden || spoken.has(k) || h.inM > reach || h.inM < 5) continue;
    let text = null;
    if (h.kind === 'crossing') text = 'この先、踏切です';
    else if (h.kind === 'stop') { if (h.voice && !(turnSoon && stopAtTurn(st) === h)) text = 'この先、一時停止です'; }
    else if (h.kind === 'narrow') { if (h.level >= 4) text = 'この先、とても狭い道です。対向車に注意してください'; }
    else if (h.kind === 'timed') { if (closedNow(h, now)) text = 'この先、今の時間は通れない規制があります。標識を確かめてください'; }
    else if (h.kind === 'steep') { if (h.pct <= -12) text = 'この先、急な下り坂です。速度に注意してください'; }
    if (!text) continue;
    spoken.add(k);
    // 同じ注意は、続けて言わない（狭い道・坂・規制は 1 km、踏切と一時停止はそのつど）
    if (h.kind !== 'crossing' && h.kind !== 'stop') {
      const last = [...spoken].filter((x) => x.startsWith(`last:${h.kind}:`)).map((x) => Number(x.split(':')[2])).pop();
      if (last != null && h.at0 - last < 1000) { spoken.delete(`last:${h.kind}:${last}`); spoken.add(`last:${h.kind}:${Math.round(h.at1)}`); continue; }
      spoken.add(`last:${h.kind}:${Math.round(h.at1)}`);
    }
    return text;
  }
  return null;
}

/** いま話すこと（なければ null）。曲がる案内を先に、空いていれば注意を */
export const nextVoice = (st, spoken, { speedKmh = 40, talking = false, now = null } = {}) => voiceFor(st, spoken, speedKmh, { talking }) ?? hazardVoice(st, spoken, { speedKmh, talking, now });
