// エリアごとに「ここは大丈夫」と言えるかを判定する（DEC-037）。基準は data/eval/criteria.json、考え方は docs/verification.md
// 使い方: node tools/area-verdict.mjs --video v0.json,v1.json --pairs p0.json,… [--authors A | --not A] [--ref] [--out x.json] [--quiet]
//   --video は tools/video-check.mjs、--pairs は tools/area-pairs.mjs の結果。--ref で、道なりにつながらない区間の参照の距離（OSRM）を取って data/eval/gap-ref.json に足す
// 判定: 大丈夫 = 経路・つながり・時間・証拠の 4 つとも合格／動画が足りない = 証拠だけ足りない（ほかは合格）／要確認 = どれかが不合格
import fs from 'node:fs';

const arg = (k, d = null) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] ?? true : d; };
const read = (s) => String(s).split(',').flatMap((f) => JSON.parse(fs.readFileSync(f)));
export const C = JSON.parse(fs.readFileSync(new URL('../data/eval/criteria.json', import.meta.url)));
const REF = 'data/eval/gap-ref.json', refs = fs.existsSync(REF) ? JSON.parse(fs.readFileSync(REF)) : {};
const key = (l) => l.at.map((p) => p.map((x) => (+x).toFixed(4)).join(',')).join(';');

/** 動画の 1 区間を、時間の基準に当てる。使えない区間は null（短い・点の付け違いで速さがおかしい） */
export function judgeLeg(l, c = C) {
  if (l.fail || l.sec < c.video.minLegS || l.wait === 'unknown') return null; // 信号待ちが残っているか分からない動画は、時間には使わない
  const kmh = (l.m / l.sec) * 3.6;
  if (kmh < c.video.minKmh || (kmh < c.video.slowKmh && l.sig / (l.m / 1000) < c.video.slowSigPerKm) || kmh > (l.limit || 50) + c.video.maxOverLimitKmh) return null;
  const real = l.sec + (l.wait === 'kept' ? 0 : c.video.waitPerSignalS * l.sig); // 切られた信号待ちを戻した、実際の時間の見込み
  return { real, free: l.free / real, day: l.day / real, peak: l.peak / real, ok: l.free / real <= c.time.freeMax && l.peak / real >= c.time.peakMin };
}

/**
 * 1 本の動画の区間を順に当てる。となり合う 2 区間が「片方は長すぎ・片方は短すぎ」で、合わせると合うものは、間の点の付け違いとみて合格にする
 */
export function judgeVideo(legs, c = C) {
  const J = legs.map((l) => judgeLeg(l, c));
  J.forEach((j, i) => {
    const k = J[i + 1];
    if (!j || !k || j.ok || k.ok || (j.free > c.time.freeMax) === (k.free > c.time.freeMax)) return;
    const a = legs[i], b = legs[i + 1], m = judgeLeg({ wait: a.wait, sec: a.sec + b.sec, m: a.m + b.m, sig: a.sig + b.sig, free: a.free + b.free, day: a.day + b.day, peak: a.peak + b.peak, limit: Math.max(a.limit, b.limit) }, c);
    if (m?.ok) { j.ok = k.ok = true; j.paired = k.paired = true; }
  });
  return J;
}

export function verdict(videos, pairs, areas, c = C) {
  const A = Object.fromEntries(areas.map((a) => [a, { area: a, legs: [], gaps: [], authors: new Set(), pairs: [], km: 0 }]));
  for (const v of videos) { const J = judgeVideo(v.legs, c); v.legs.forEach((l, i) => { for (const a of new Set(l.areas ?? [])) {
    if (!A[a] || c.noRoad[`${v.road} ${l.from}→${l.to}`]) continue;
    if (l.fail) { const r = refs[key(l)]; if (!r) continue; if (!l.appM || l.appM > r * c.gap.detour + 500) A[a].gaps.push(`${v.road} ${l.from}→${l.to}（${l.appM ? (l.appM / 1000).toFixed(1) : '—'} km、参照 ${(r / 1000).toFixed(1)} km）`); continue; }
    const j = J[i];
    if (j) { A[a].legs.push({ ...j, name: `${v.road} ${l.from}→${l.to}` }); A[a].authors.add(v.author); A[a].km += l.m / 1000; }
  } }); }
  for (const p of pairs) if (A[p.area]) A[p.area].pairs.push(p);
  return Object.values(A).map((a) => {
    const bad = a.pairs.filter((p) => !p.ok || (p.fast > p.km * c.route.detour && p.fast > p.km + c.route.detourKm)), okT = a.legs.filter((l) => l.ok).length;
    const t = { route: a.pairs.every((p) => p.ok) && bad.length <= c.route.maxBadPairs, gap: !a.gaps.length, time: !a.legs.length || okT / a.legs.length >= c.time.passShare, evidence: a.legs.length >= c.evidence.minLegs && a.authors.size >= c.evidence.minAuthors };
    return { area: a.area, verdict: !t.route || !t.gap || !t.time ? '要確認' : t.evidence ? '大丈夫' : '動画が足りない', ...t, pairs: a.pairs.length, badPairs: bad.map((p) => `${p.name} ${p.ok ? `${p.fast}/${p.km} km` : '経路なし'}`), legs: a.legs.length, legsOk: okT, km: Math.round(a.km), authors: [...a.authors].sort().join(''), gaps: a.gaps, badLegs: a.legs.filter((l) => !l.ok).map((l) => `${l.name} 空 ${l.free.toFixed(2)}・朝夕 ${l.peak.toFixed(2)}`) };
  });
}

if (import.meta.filename === process.argv[1]) {
  let videos = read(arg('--video')).filter((v) => v.road[0] !== 'h');
  if (arg('--authors')) videos = videos.filter((v) => arg('--authors').includes(v.author));
  if (arg('--not')) videos = videos.filter((v) => !arg('--not').includes(v.author));
  if (process.argv.includes('--ref')) {
    const { execFileSync } = await import('node:child_process');
    for (const v of videos) for (const l of v.legs) if (l.fail && !refs[key(l)]) { try { refs[key(l)] = Math.round(JSON.parse(execFileSync('curl', ['-sS', '-m', '30', '--retry', '3', '--retry-all-errors', `https://router.project-osrm.org/route/v1/driving/${key(l)}?overview=false&exclude=motorway`.replace('&exclude=motorway', '')])).routes[0].distance); } catch { /* 次に流したときに取り直す */ } await new Promise((r) => setTimeout(r, 700)); }
    fs.writeFileSync(REF, JSON.stringify(refs, null, 1) + '\n');
  }
  const out = verdict(videos, read(arg('--pairs')), Object.keys(JSON.parse(fs.readFileSync(arg('--areas', 'data/eval/areas.json'))).areas).filter((a, i, all) => !arg('--region') || JSON.parse(fs.readFileSync(arg('--areas'))).areas[a].region === arg('--region')));
  if (!process.argv.includes('--quiet')) for (const a of out) console.log(`${a.verdict}\t${a.area}\t組 ${a.pairs - a.badPairs.length}/${a.pairs}\t動画 ${a.legsOk}/${a.legs} 区間・${a.km} km・投稿者 ${a.authors || '—'}${a.gaps.length ? `\n   つながり: ${a.gaps.join('／')}` : ''}${!a.route ? `\n   経路: ${a.badPairs.join('／')}` : ''}${!a.time ? `\n   時間: ${a.badLegs.join('／')}` : ''}`);
  const n = (v) => out.filter((a) => a.verdict === v).length;
  console.log(`大丈夫 ${n('大丈夫')}・動画が足りない ${n('動画が足りない')}・要確認 ${n('要確認')}`);
  if (arg('--out')) fs.writeFileSync(arg('--out'), JSON.stringify(out, null, 1));
}
