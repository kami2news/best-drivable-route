// 国道・県道の全部の区間（番号 × 市区町村）に判定を付ける（DEC-067）。基準は data/eval/criteria.json の road、考え方は docs/verification.md の 8 章
// 使い方: node tools/road-verdict.mjs --in sapporo=j.json,sendai=…（road-judge.mjs の結果） [--video v0.json,…（video-check.mjs の結果。基準の試験）] [--out x.json]
// 回り道あり = 幹線だけでは大回りになるが、理由が本物の一方通行か、狭くて通さない道だと分かっている所だけ（不具合とはみない）。細い道で行けても理由が分からない所は要確認に残す
// 判定: 問題なし = つながりに疑いがなく、時間も確かめた範囲の道／時間は目安 = つながりに疑いはないが、時間の根拠が弱い道／要確認 = つながりに疑いがある
import fs from 'node:fs';
import { judgeVideo } from './area-verdict.mjs';

const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const T = JSON.parse(fs.readFileSync(new URL('../data/eval/criteria.json', import.meta.url))).road.time;
/** 時間の見積もりの根拠が弱い理由。なければ空 */
export const timeWeak = (f) => [f.narrow >= T.narrowMax && '狭い道が多い', f.noSurvey >= T.noSurveyMax && '交通調査がない', f.zeroDelay >= T.zeroDelayMax && '見積もりが長めの疑い', f.steep >= T.steepMax && '急な坂が多い'].filter(Boolean);

if (arg('--video')) {
  const t = {}, add = (k, ok) => { const x = (t[k] ??= [0, 0]); x[1]++; if (ok) x[0]++; };
  for (const v of arg('--video').split(',').flatMap((f) => JSON.parse(fs.readFileSync(f)))) { if (v.road[0] === 'h') continue; judgeVideo(v.legs).forEach((j, i) => { const l = v.legs[i]; if (!j || l.loose) return; const k = timeWeak(l.feat).length ? '根拠が弱い' : '確かめた範囲'; add(`${v.author === 'A' ? '作るのに使った投稿者' : 'ほかの投稿者'}・${k}`, j.ok); if (l.wait === 'kept') add(`信号待ちが残る動画・${k}`, j.ok); }); }
  for (const [k, [a, n]] of Object.entries(t).sort()) console.log(k, `${a}/${n}`, `${((100 * a) / n).toFixed(1)} %`);
}
if (arg('--in')) {
  // --triage: 疑わしい所の切り分け（road-local.mjs と road-diag.mjs の結果）。{ id: [local, diag] } を id=local:diag,… で渡す
  // 本物の一方通行 = 逆に走れば近いだけで、向きは OpenStreetMap と同じ。細い道で普通に行けるか、参照も同じだけ回る所（いろは坂、奥琵琶湖など。DEC-077）
  const T2 = new Map(), key = (reg, road, d, at) => `${reg}|${road}|${d}|${[...at].map(String).sort().join('|')}`;
  for (const t of (arg('--triage') ?? '').split(',').filter(Boolean)) {
    const [reg, fs2] = t.split('='), [loc, dia] = fs2.split(':'), need = new Map(), main = new Map();
    for (const r of JSON.parse(fs.readFileSync(dia))) { const k = key(reg, r.road, r.d, [r.from, r.to]); (need.get(k) ?? need.set(k, []).get(k)).push(...r.need); main.set(`${k}|${r.from}`, r.ours); }
    for (const o of JSON.parse(fs.readFileSync(loc))) {
      const k = key(reg, o.road, o.d, o.at), n = need.get(k) ?? [], real = n.length && n.every((c) => c.v === '逆向き' && c.osm[0] >= c.m * 0.6), narrow = n.length && n.every((c) => c.v === '道幅');
      // 参照も回る = 向きごとに、細い道まで入れた道のりか幹線だけの道のりが、OpenStreetMap で計算した参照（OSRM）の 1.3 倍 ＋500 m に収まる（DEC-077）
      const same = [[o.lgo, o.at[0], o.ref?.[0]], [o.lback, o.at[1], o.ref?.[1]]].every(([l, from, ref]) => { const m = main.get(`${k}|${from}`); return (l >= 0 && l != null && l <= o.d * 1.25 + 500) || (ref > 0 && [l, m].some((x) => x > 0 && x <= ref * 1.3 + 500)); });
      T2.set(k, real && (o.ok || same) ? '本物の一方通行' : narrow ? '道幅' : o.ok ? '細い道で行ける' : same ? '参照も同じ回り方' : null);
    }
  }
  // --why id=road-why の結果: OpenStreetMap の道に沿っても同じだけ回り、途中に線の抜けも切れ目もない所と、車の通行禁止の印で回る所（DEC-082）
  for (const t of (arg('--why') ?? '').split(',').filter(Boolean)) { const [reg, f] = t.split('='); for (const o of JSON.parse(fs.readFileSync(f))) { const k = key(reg, o.road, o.d, o.at); if (/一方通行|道幅|参照も同じ/.test(T2.get(k) ?? '')) continue; if (o.same.length === 2 && o.same.every(Boolean) && !o.lack.length && !o.cut) T2.set(k, '参照も同じ回り方'); else if (o.shut && !o.lack.length) T2.set(k, '通行止め'); else if (o.through) T2.set(k, '番号の道は続いている');
    // 同じ番号の線に途中の切れ目がなく、OpenStreetMap の道順を両方の向きともそのままたどれる（端が反対側の車線の上にあるなど、測り方の違い）。または、OpenStreetMap でも番号の道どうしがつながっていない
    else if (o.whole && !o.cut && !o.lack.length && o.osmGo > 30 && o.osmBack > 30) T2.set(k, '参照も同じ回り方'); else if (o.whole && o.osmGo == null && o.osmBack == null) T2.set(k, '参照でも途切れている'); } }
  // --reasons: 1 か所ずつ調べて分かった理由（data/eval/road-reasons.json、DEC-089）。道具で決まらなかった所だけに当てる
  const R = arg('--reasons') ? JSON.parse(fs.readFileSync(arg('--reasons'))).rows : [];
  const known = (reg, r, b) => R.find(([g, road, muni, pts]) => g === reg && road === r.road && muni === r.muni && pts.some(([y, x]) => y === b.at[0][1] && x === b.at[0][0]))?.[4];
  const why = (reg, r, b) => { const t = T2.get(key(reg, r.road, b.d, b.at)) ?? null, k = !t && known(reg, r, b); return k ? `調べた: ${k}` : t; };
  const out = [], sum = {};
  for (const s of arg('--in').split(',')) {
    const [region, f] = s.split('=');
    for (const r of JSON.parse(fs.readFileSync(f))) {
      r.bad = r.bad.filter((b) => why(region, r, b) !== '番号の道は続いている'); const weak = timeWeak(r.feat), left = r.bad.filter((b) => !/^調べた|一方通行|道幅|参照も同じ|参照でも|通行止め/.test(why(region, r, b) ?? '')), v = left.length ? '要確認' : r.bad.length ? '回り道あり' : weak.length ? '時間は目安' : '問題なし', x = ((sum[region] ??= {})[v] ??= [0, 0]);
      x[0]++; x[1] += r.m / 1000;
      out.push([region, r.road, r.muni, +(r.m / 1000).toFixed(1), v, ...(weak.length || r.bad.length ? [weak.join('・')] : []), ...(r.bad.length ? [r.bad.map((b) => [b.kind, b.d, b.go, b.back, b.at[0][1], b.at[0][0], ...(why(region, r, b) ? [why(region, r, b)] : [])])] : [])]);
    }
  }
  const all = {}; for (const r of Object.values(sum)) for (const [v, [n, km]] of Object.entries(r)) { const x = (all[v] ??= [0, 0]); x[0] += n; x[1] += km; }
  for (const [k, r] of [...Object.entries(sum), ['合計', all]]) console.log(k, ['問題なし', '時間は目安', '回り道あり', '要確認'].map((v) => `${v} ${r[v]?.[0] ?? 0} 区間・${Math.round(r[v]?.[1] ?? 0)} km`).join(' / '));
  if (arg('--out')) fs.writeFileSync(arg('--out'), `{"note":"国道・県道の判定（DEC-067）。[都市圏, 番号, 市区町村, 線の長さ km（上下別の線は両方を数える）, 判定, 時間の根拠が弱い理由, つながりの疑い [種類, 道なり m, 行き m, 戻り m, 緯度, 経度, 切り分けの結果]]。回り道あり は、疑いが全部、本物の一方通行か道幅で説明できた区間（DEC-076）。-1 は 40 km 以内に行き着けない","rows":[\n${out.map((r) => JSON.stringify(r)).join(',\n')}\n]}\n`);
}
