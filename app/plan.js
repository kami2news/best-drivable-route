// 寄り道の計画（DEC-036）: 経由地つきの経路・回る順番の比べ・行程の時刻・日の入り・ほかの地図で見つけた場所の読み取り・経路の損得。
// 画面（live.js）から独立させ、tests/plan.test.js で確かめる
import { classifyTurn } from '../engine/index.js';
import { PARAMS } from '../engine/params.js';
import { pathSteps, summarize } from '../engine/router.js';
import { linkTimeS, turnDelayS } from '../engine/scoring.js';

export const MAX_VIAS = 5;
/** 寄る所にいる時間の選択肢（分） */
export const STAY_MIN = [0, 5, 10, 15, 30, 45, 60, 90, 120, 180];

// ---------------------------------------------------------------- 損得（速さ優先と比べて、何を払って何を得るか）

/**
 * 選んだ経路を、もう 1 つの経路と比べる。時間・料金は「払うもの」、狭い道・右折は「避けられるもの」
 * @returns {{min, yen, narrowM, tightM, rights, unsignalRights, gain:boolean, text:string}}
 */
export function tradeoff(c, base) {
  const tight = (x) => (x.levelM?.[4] ?? 0) + (x.levelM?.[5] ?? 0);
  const d = {
    min: Math.round(c.timeS / 60) - Math.round(base.timeS / 60), yen: c.tollYen - base.tollYen,
    narrowM: Math.round(c.narrowM - base.narrowM), tightM: Math.round(tight(c) - tight(base)),
    rights: c.rightTurns - base.rightTurns, unsignalRights: c.unsignalRight - base.unsignalRight,
  };
  // 小さな差は損得に数えない（狭い道 50 m 未満）
  const nar = Math.abs(d.narrowM) >= 50 ? d.narrowM : 0;
  const sign = (n, u) => `${n > 0 ? '＋' : '−'}${u}`;
  const len = (m) => (Math.abs(m) >= 1000 ? `${(Math.abs(m) / 1000).toFixed(1)}\u00a0km` : `${Math.round(Math.abs(m) / 10) * 10}\u00a0m`);
  const get = [nar && `狭い道\u00a0${sign(nar, len(nar))}`, d.rights && `右折\u00a0${sign(d.rights, `${Math.abs(d.rights)}\u00a0回`)}`].filter(Boolean);
  const pay = [d.min ? sign(d.min, `${Math.abs(d.min)}\u00a0分`) : 'ほぼ同じ時間', d.yen && sign(d.yen, `${Math.abs(d.yen).toLocaleString('ja-JP')}\u00a0円`)].filter(Boolean);
  return { ...d, narrowM: d.narrowM, gain: nar < 0 || d.rights < 0, same: !get.length && !d.min && !d.yen, text: get.length ? `${pay.join('・')}で、${get.join('・')}` : pay.join('・') };
}

// ---------------------------------------------------------------- 行程（区間ごとの時間・着く時刻・出る時刻）

/** 経路を、寄る所ごとの区間に分ける。合計は経路全体の時間と一致する。同じ交差点が続く所は 0 分の区間にする */
export function legsOf(graph, route, nodes = route.stops, levelOf = () => 0, params = PARAMS) {
  const raw = route.legStarts.map((from, k) => {
    const to = route.legStarts[k + 1] ?? route.arcs.length;
    let timeS = 0, distanceM = 0, narrowM = 0, rights = 0;
    for (let i = from; i < to; i++) {
      const { link } = route.arcs[i];
      if (i > 0 && !route.freeAt.has(i)) {
        const turn = classifyTurn(graph, route.arcs[i - 1], route.arcs[i]);
        timeS += turnDelayS(graph, route.arcs[i - 1], turn, params);
        if (/^(sharp-)?right$/.test(turn.maneuver)) rights++;
      }
      timeS += linkTimeS(link); distanceM += link.lengthM;
      if (levelOf(link) >= 3) narrowM += link.lengthM;
    }
    return { timeS, distanceM, narrowM, rights, from, to };
  });
  let k = 0;
  return nodes.slice(1).map((n, i) => (n === nodes[i] ? { timeS: 0, distanceM: 0, narrowM: 0, rights: 0, from: raw[k]?.from ?? 0, to: raw[k]?.from ?? 0 } : raw[k++]));
}

/**
 * 行程の時刻表
 * @param legs legsOf の結果
 * @param stays 寄る所にいる時間（分）
 * @param when {{kind:'now'|'depart'|'arrive', at?:Date}}
 */
export function timetable(legs, stays, when, now = new Date()) {
  const total = legs.reduce((s, l) => s + l.timeS, 0) * 1000 + stays.reduce((s, m) => s + m, 0) * 60000;
  const start = when.kind === 'arrive' ? new Date(when.at.getTime() - total) : when.kind === 'depart' ? when.at : now;
  const rows = [{ leave: new Date(start) }];
  let t = start.getTime();
  legs.forEach((l, i) => {
    t += l.timeS * 1000;
    const r = { arrive: new Date(t), driveS: l.timeS, distanceM: l.distanceM, narrowM: l.narrowM ?? 0, rights: l.rights ?? 0 };
    if (i < legs.length - 1) { r.stayMin = stays[i] ?? 0; t += r.stayMin * 60000; r.leave = new Date(t); }
    rows.push(r);
  });
  return { start: new Date(start), end: new Date(t), rows, driveS: legs.reduce((s, l) => s + l.timeS, 0), stayMin: stays.reduce((s, m) => s + m, 0), late: when.kind === 'arrive' && start < now };
}

/** 日の出・日の入り（太陽の中心が地平線下 0.833 度になる時刻。誤差は 1〜2 分） */
export function sunTimes(date, lat, lon) {
  const D = Math.PI / 180, noon = new Date(date); noon.setHours(12, 0, 0, 0);
  const n = Math.round(noon.getTime() / 86400000 + 2440587.5 - 2451545 + 0.0008);
  const j = n - lon / 360, M = (357.5291 + 0.98560028 * j) % 360;
  const C = 1.9148 * Math.sin(M * D) + 0.02 * Math.sin(2 * M * D) + 0.0003 * Math.sin(3 * M * D), l = (M + C + 180 + 102.9372) % 360;
  const tr = 2451545 + j + 0.0053 * Math.sin(M * D) - 0.0069 * Math.sin(2 * l * D), dec = Math.asin(Math.sin(l * D) * Math.sin(23.4397 * D));
  const w = Math.acos((Math.sin(-0.833 * D) - Math.sin(lat * D) * Math.sin(dec)) / (Math.cos(lat * D) * Math.cos(dec))) / D;
  const at = (jd) => new Date((jd - 2440587.5) * 86400000);
  return { rise: at(tr - w / 360), set: at(tr + w / 360) };
}

/** 走っている時間のうち、日の入り後（と日の出前）の分。夜の運転が苦手な人に前もって知らせる */
export function darkDrive(tt, lat, lon) {
  let darkS = 0, from = null;
  for (let i = 1; i < tt.rows.length; i++) {
    const a = tt.rows[i - 1].leave, b = tt.rows[i].arrive;
    for (let t = a.getTime(); t < b.getTime(); t += 60000) {
      const s = sunTimes(new Date(t), lat, lon);
      if (t >= s.set.getTime() || t < s.rise.getTime()) { darkS += Math.min(60, (b.getTime() - t) / 1000); from ??= { at: new Date(t), leg: i }; }
    }
  }
  const { set } = sunTimes(tt.start, lat, lon);
  // 何分早く出れば、全部明るいうちに着くか（朝の出発で、日の出より前にならないときだけ）
  const earlier = Math.ceil((tt.end - set) / 300000) * 5, rise = sunTimes(tt.start, lat, lon).rise;
  return { darkMin: Math.round(darkS / 60), from, sunset: set, earlierMin: darkS && earlier > 0 && tt.start.getTime() - earlier * 60000 > rise.getTime() ? earlier : null };
}

// ---------------------------------------------------------------- 寄る所と区間の対応

/** 経路の区間の終わりごとに、そこが何番目の寄る所か。同じ交差点に付いた寄る所はまとめる（最後は目的地で、寄る所がなければ空） */
export function stopGroups(nodes) {
  const groups = [];
  nodes.slice(1).forEach((n, i) => { if (n === nodes[i]) groups.at(-1)?.push(i); else groups.push([i]); });
  return groups.map((g) => g.filter((i) => i < nodes.length - 2));
}

// ---------------------------------------------------------------- 計画をほかの端末で開くリンク（# の後ろは送信されない）

export function encodePlan({ from, vias, to, when }) {
  const pt = (p) => [+p.lon.toFixed(5), +p.lat.toFixed(5), p.label, ...(p.stayMin == null ? [] : [p.stayMin])];
  // 「現在地」は入れない。開いた端末の現在地から始める
  const o = { v: vias.map(pt), t: pt(to), ...(from && from.label !== '現在地' ? { f: pt(from) } : {}), ...(when.kind !== 'now' ? { w: [when.kind, when.at.getTime()] } : {}) };
  return btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(o)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function decodePlan(text) {
  try {
    const o = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))));
    const pt = (a, via) => {
      if (!Array.isArray(a) || !Number.isFinite(a[0]) || !Number.isFinite(a[1]) || typeof a[2] !== 'string') throw new Error('地点');
      return { lon: a[0], lat: a[1], label: a[2].slice(0, 80), ...(via ? { stayMin: STAY_MIN.includes(a[3]) ? a[3] : 15 } : {}) };
    };
    return { from: o.f ? pt(o.f) : null, vias: (o.v ?? []).slice(0, MAX_VIAS).map((a) => pt(a, true)), to: pt(o.t),
      when: ['depart', 'arrive'].includes(o.w?.[0]) && Number.isFinite(o.w[1]) ? { kind: o.w[0], at: new Date(o.w[1]) } : { kind: 'now' } };
  } catch { return null; }
}

// ---------------------------------------------------------------- 回る順番

export function permutations(a) { return a.length < 2 ? [a] : a.flatMap((x, i) => permutations([...a.slice(0, i), ...a.slice(i + 1)]).map((p) => [x, ...p])); }

/**
 * 寄る所を回る順番を全部比べる（5 か所で 120 通り）。地点どうしの経路を 1 度ずつ求め、足し合わせる。
 * 比べるのは「おすすめ」と同じ物差し（時間＋運転の負荷を時間に直したもの＋料金）
 * @param trip planTrip の結果（条件と、求め済みの区間を使い回す）
 * @param onStep ({done, total, fresh}) => Promise|void
 * @returns {null | {best, current, count}} order は nodes の番号（1 から）
 */
export async function bestOrder(net, trip, onStep = () => {}, params = PARAMS) {
  const { ctx, nodes } = trip, n = nodes.length, leg = new Map(), perLoad = 60 / params.timeBenefit.maxLoadPerMinuteSaved;
  const pairs = [];
  for (let i = 0; i < n - 1; i++) for (let j = 1; j < n; j++) if (i !== j && !(i === 0 && j === n - 1)) pairs.push([i, j]);
  for (const [k, [i, j]] of pairs.entries()) {
    let fresh = false;
    if (nodes[i] === nodes[j]) leg.set(`${i}-${j}`, { timeS: 0, narrowM: 0, rights: 0, yen: 0, cost: 0 });
    else {
      const g = pathSteps(ctx, [nodes[i], nodes[j]], params.profiles.recommended, { cache: net.legCache?.legs });
      let r = g.next(); while (!r.done) { fresh ||= r.value; r = g.next(); }
      if (r.value) { const s = summarize(ctx, r.value); leg.set(`${i}-${j}`, { timeS: s.timeS, narrowM: s.narrowM, rights: s.rightTurns, yen: s.tollYen, cost: s.timeS + s.load * perLoad + s.tollYen * (params.toll[ctx.options.tollPolicy || 'standard'].secPerYen ?? 0) }); }
    }
    await onStep({ done: k + 1, total: pairs.length, fresh });
  }
  const sum = (o) => {
    const path = [0, ...o, n - 1], r = { order: o, timeS: 0, narrowM: 0, rights: 0, yen: 0, cost: 0 };
    for (let i = 1; i < path.length; i++) { const l = leg.get(`${path[i - 1]}-${path[i]}`); if (!l) return null; for (const k of ['timeS', 'narrowM', 'rights', 'yen', 'cost']) r[k] += l[k]; }
    return r;
  };
  const now = Array.from({ length: n - 2 }, (_, i) => i + 1), all = permutations(now).map(sum).filter(Boolean).sort((a, b) => a.cost - b.cost);
  const current = sum(now);
  if (!all.length || !current) return null;
  // 差が 1 分に満たない順番は、いまの順番のままでよいとみなす
  return { best: current.cost - all[0].cost >= 60 ? all[0] : current, current, count: all.length };
}

// ---------------------------------------------------------------- ほかの地図で見つけた場所

/**
 * Google マップなどのリンク・座標を読む。店を探すのはほかの地図に任せ、見つけた場所をここへ貼れるようにする
 * @returns {null | {lon, lat, label} | {short:true, query:string}} 短縮リンクは中身を読めないので、一緒に貼られた名前で探す
 */
export function parsePlace(text) {
  const s = String(text ?? '').trim();
  if (!s) return null;
  const ok = (lat, lon) => Number.isFinite(lat) && Number.isFinite(lon) && lat > 20 && lat < 46 && lon > 122 && lon < 154;
  const plain = s.match(/^(?:geo:)?\s*\(?(-?\d{1,3}\.\d+)\s*[,、]\s*(-?\d{1,3}\.\d+)\)?/);
  if (plain && ok(+plain[1], +plain[2])) return { lat: +plain[1], lon: +plain[2], label: `座標の地点（${(+plain[1]).toFixed(4)}, ${(+plain[2]).toFixed(4)}）` };
  const m = s.match(/https?:\/\/\S+/);
  if (!m) return null;
  let url; try { url = new URL(m[0]); } catch { return null; }
  const rest = s.replace(m[0], ' ').replace(/\s+/g, ' ').trim();
  if (/^(maps\.app\.goo\.gl|goo\.gl|g\.co)$/.test(url.hostname)) return { short: true, query: rest };
  if (!/(^|\.)google\.[a-z.]+$|(^|\.)apple\.com$|(^|\.)openstreetmap\.org$|(^|\.)yahoo\.co\.jp$/.test(url.hostname)) return null;
  let href = url.href; try { href = decodeURIComponent(url.href); } catch { /* そのまま */ }
  const q = url.searchParams, name = href.match(/\/place\/([^/@?]+)/)?.[1]?.replace(/\+/g, ' ');
  // 場所そのものの座標（!3d…!4d…）を先に見る。@ の座標は地図の中心で、場所とずれることがある
  const c = [...href.matchAll(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/g)].at(-1)
    ?? ['q', 'query', 'll', 'daddr', 'destination', 'coordinate', 'center'].map((k) => q.get(k)?.match(/^(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)$/)).find(Boolean)
    ?? (q.get('mlat') && q.get('mlon') ? [0, q.get('mlat'), q.get('mlon')] : null) ?? (q.get('lat') && q.get('lon') ? [0, q.get('lat'), q.get('lon')] : null)
    ?? href.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
  const label = (name && !/^-?\d/.test(name) ? name : null) ?? (q.get('q') && !/^-?\d/.test(q.get('q')) ? q.get('q') : null) ?? (rest || null);
  if (c && ok(+c[1], +c[2])) return { lat: +c[1], lon: +c[2], label: label ?? `貼った場所（${(+c[1]).toFixed(4)}, ${(+c[2]).toFixed(4)}）` };
  return label ? { short: true, query: label } : null;
}
