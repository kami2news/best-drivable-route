// ユーザー報告（要件 v0.9 §28、MVP §65-11）
// - 報告は「道路（リンク）× 種類」。走行履歴や位置の軌跡は持たない（§29・§53）。
// - 未確認の報告は経路を除外しない。同じ道に一定数たまったら Confidence を「低」にして安全側に寄せるだけ（§27）。
// - 通行止めの反映や幅員の書き換えは、運営が確認してから（§62・§63 の手動修正）。DB 側の仕組みは db/store.mjs。
// - 例外として、自分の端末で自分が出した報告は、その人の経路にだけすぐ反映する（通行不可・工事中は避ける）。

export const REPORT_KINDS = Object.freeze({
  narrow: { label: '道が狭い', perLink: true, flags: true },
  impassable: { label: '通行できない', perLink: true, flags: true, avoidOwn: true },
  construction: { label: '工事中', perLink: true, flags: true, avoidOwn: true },
  hard_to_drive: { label: 'この道は走りにくい', perLink: true, flags: true },
  wrong_guidance: { label: '案内がおかしい', perLink: false, flags: false },
  better_route: { label: 'このルートの方がよい', perLink: false, flags: false },
});

export const REPORT_RULES = Object.freeze({
  windowDays: 90, // 未確認の報告を数える期間
  flagMinCount: 2, // この数以上たまったら「要確認」（Confidence 低）
  ownAvoidDays: 30, // 自分の「通行不可・工事中」の報告を自分の経路に反映する日数
  commentMaxChars: 200,
});

const DAY = 86400000;
const daysBetween = (a, b) => Math.floor((Date.parse(b) - Date.parse(a)) / DAY);

/**
 * 報告の入力を検査する。日付は日単位（時刻は持たない）。
 * @returns {{ok:boolean, errors:string[], value?:object}}
 */
export function validateReport(r) {
  const errors = [];
  const kind = REPORT_KINDS[r.kind];
  if (!kind) errors.push('報告の種類を選んでください。');
  if (kind?.perLink && !r.linkId) errors.push('どの道についての報告かを選んでください。');
  if (!kind?.perLink && !r.routeSignature && !r.linkId) errors.push('どのルートについての報告かが分かりません。ルートを選び直してください。');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(r.reportedOn || '')) errors.push('報告日の形式が正しくありません（YYYY-MM-DD）。');
  const comment = (r.comment || '').trim();
  if (comment.length > REPORT_RULES.commentMaxChars) errors.push(`コメントは ${REPORT_RULES.commentMaxChars} 文字以内にしてください（今 ${comment.length} 文字）。`);
  if (errors.length) return { ok: false, errors };
  return {
    ok: true, errors,
    value: {
      kind: r.kind, linkId: r.linkId ?? null, routeSignature: r.routeSignature ?? null,
      widthClass: r.widthClass ?? null, lengthClass: r.lengthClass ?? null, // 車の区分だけ（車種・寸法は持たない）
      comment: comment || null, reportedOn: r.reportedOn,
    },
  };
}

/**
 * 未確認の報告をリンクごとに集計する（DB から読むときにも、端末内でも使う）。
 * @returns {Map<string, {count:number, kinds:Record<string,number>, needsCheck:boolean}>}
 */
export function aggregateReports(reports, today, rules = REPORT_RULES) {
  const out = new Map();
  for (const r of reports) {
    if (!r.linkId || !REPORT_KINDS[r.kind]?.flags) continue;
    const age = daysBetween(r.reportedOn, today);
    if (age < 0 || age > rules.windowDays) continue;
    const f = out.get(r.linkId) || { count: 0, kinds: {}, needsCheck: false };
    f.count++;
    f.kinds[r.kind] = (f.kinds[r.kind] || 0) + 1;
    f.needsCheck = f.count >= rules.flagMinCount;
    out.set(r.linkId, f);
  }
  return out;
}

/**
 * 自分の報告を、自分の経路計算用の形にする（options.ownReports に渡す）。
 * @returns {Map<string, {avoid:boolean, lowConfidence:boolean, kinds:string[]}>}
 */
export function ownReportEffects(reports, today, rules = REPORT_RULES) {
  const out = new Map();
  for (const r of reports) {
    const k = REPORT_KINDS[r.kind];
    if (!r.linkId || !k?.flags) continue;
    const age = daysBetween(r.reportedOn, today);
    if (age < 0) continue;
    const e = out.get(r.linkId) || { avoid: false, lowConfidence: false, kinds: [] };
    if (k.avoidOwn && age <= rules.ownAvoidDays) e.avoid = true;
    if (age <= rules.windowDays) e.lowConfidence = true;
    if (!e.kinds.includes(r.kind)) e.kinds.push(r.kind);
    out.set(r.linkId, e);
  }
  return out;
}

/** リンクに付いた報告の説明（候補の注記用） */
export function reportNote(link, own) {
  const parts = [];
  if (link.reportFlags?.needsCheck) {
    const kinds = Object.keys(link.reportFlags.kinds).map((k) => REPORT_KINDS[k].label).join('・');
    parts.push(`利用者から「${kinds}」の報告が ${link.reportFlags.count} 件（未確認）`);
  }
  if (own) parts.push(`あなたの報告「${own.kinds.map((k) => REPORT_KINDS[k].label).join('・')}」`);
  return parts.length ? `${link.name}: ${parts.join('、')}` : null;
}
