// 走行中に地図へ出す名前と番号（DEC-040）。経路の上と、曲がる先だけに絞る。画面に依存しない計算だけを置く（tests/drivelabels.test.js）
import { signName } from './signs.js';

const GENERIC = /^(市道|道路|県道|都道|府道|国道|一般道|生活道路)$/;
/** 走行中の地図の文字の下限（px）。専用マップの要件 A4 */
export const DRIVE_TEXT_PX = 16;
/** 標識の絵は、番号がいちばん小さい絵（3 桁・都市高速の 12 px）でも下限に届く倍率で出す */
export const DRIVE_SIGN_SCALE = 1.35;

/** 経路の始めから at メートルの位置 */
export function pointAt({ line, cumLine }, at) {
  let i = cumLine.findIndex((c) => c >= at);
  if (i < 0) i = line.length - 1;
  if (i === 0) return line[0];
  const t = (at - cumLine[i - 1]) / Math.max(1e-6, cumLine[i] - cumLine[i - 1]);
  return [0, 1].map((k) => line[i - 1][k] + (line[i][k] - line[i - 1][k]) * t);
}

/**
 * @param model buildDriveModel の結果
 * @returns [{ kind: 'sign' | 'road', at, lonlat, sign?, name?, turn, far }]
 *   turn = 曲がった先のもの（ほかの記号と重なっても必ず出す）、far = 少し縮めた地図にも出すもの
 */
export function driveLabels(model, { gapM = 280, clearM = 70, afterTurnM = 45 } = {}) {
  const out = [], turns = model.steps.filter((s) => s.kind === 'turn');
  const put = (at, o) => out.push({ ...o, at, lonlat: pointAt(model, at) });
  // 曲がった先: 番号があれば標識、なければ道の名前。続けて曲がるときは、次の角までのまん中に置く
  turns.forEach((s, i) => {
    const room = (turns[i + 1]?.at ?? model.totalM) - s.at, at = s.at + Math.min(afterTurnM, room / 2);
    const sign = signName(s.toRef, s.toClass);
    // 連絡路に入る所では、番号の道はまだ先。連絡路の上に本線の番号を置かない
    const link = model.linksAlong.find((x) => x.at1 >= at)?.link;
    if (!link || link.ramp) return;
    if (sign) put(at, { kind: 'sign', sign: sign.slice(5), turn: true, far: true });
    else if (link.name && !GENERIC.test(link.name)) put(at, { kind: 'road', name: link.name, turn: true, far: true });
  });
  // 走っている道の番号: 同じ番号が続く間、画面に 1 つは入る間隔で。曲がる所の近くは空ける
  let last = null, lastAt = -Infinity, n = 0;
  for (const la of model.linksAlong) {
    const id = la.link.ramp ? null : signName(la.link.ref, la.link.roadClass);
    if (!id) continue;
    if (id !== last) { last = id; lastAt = la.at0 + clearM - gapM; n = 0; }
    for (let at = Math.max(la.at0, lastAt + gapM); at <= la.at1; at = lastAt + gapM) {
      lastAt = at;
      if (turns.some((s) => Math.abs(s.at - at) < clearM + afterTurnM) || out.some((o) => o.turn && Math.abs(o.at - at) < clearM)) { lastAt = at - gapM + 40; continue; }
      put(at, { kind: 'sign', sign: id.slice(5), turn: false, far: n++ % 4 === 0 });
    }
  }
  return out.sort((a, b) => a.at - b.at);
}
