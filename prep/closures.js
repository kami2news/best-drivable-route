// 冬期閉鎖の道を、その時期は通れない道として扱う（DEC-034）。表は tools/gen-closures.mjs が作る（群馬県・栃木県の発表）。
// 発表は毎年新しくなるので、表の季節が過ぎたら、次の季節は同じ月日で代えて「前の季節の日付から」と伝える。

/** 'YYYY-MM-DDTHH' を日本時間の時刻に */
const at = (s, addYears = 0) => { const m = /^(\d+)-(\d+)-(\d+)T(\d+)$/.exec(s); return Date.UTC(+m[1] + addYears, +m[2] - 1, +m[3], +m[4] - 9); };
const md = (s) => { const m = /^\d+-(\d+)-(\d+)/.exec(s); return `${+m[1]}/${+m[2]}`; };

/** その日に閉まっているか。閉まっていれば { label, estimated }、いなければ null */
export function closedOn(item, date) {
  const t = date.getTime();
  // 冬だけでなく長く閉まっている道は kind: 'closed'（DEC-089）。発表の期限を過ぎても、開いたと確かめるまで閉めておく（DEC-090）
  // 夜だけ閉まる道（hours: [19, 7] など、日本時間。DEC-039）
  if (item.hours) { const h = new Date(t + 9 * 3600e3).getUTCHours(), [a, b] = item.hours; if (!(a > b ? h >= a || h < b : h >= a && h < b)) return null; }
  if (item.kind === 'closed') return t < at(item.from) ? null : { label: `${md(item.from)}〜${md(item.to)} 通行止め`, until: md(item.to), estimated: t >= at(item.to) };
  for (let y = 0; y <= 10; y++) if (t >= at(item.from, y) && t < at(item.to, y)) return { label: `${md(item.from)}〜${md(item.to)}${item.hours ? `の夜（${item.hours[0]} 時〜${item.hours[1]} 時） 冬期閉鎖` : ' 冬期閉鎖'}`, until: md(item.to), estimated: y > 0 };
  return null;
}

/** その日に閉まっている所の印。日付を変えたとき、道路網を読み直すかを見る（DEC-090） */
export const closureKey = (tables, date) => (tables ?? []).flatMap((t) => (t?.items ?? []).map((it) => [it.name, closedOn(it, date)]).filter(([, c]) => c).map(([n, c]) => `${n}${c.estimated ? '?' : ''}`)).join();

/** 読んだ道路網の、閉まっている区間を通れなくする。閉まっている所の一覧（読んだ範囲にかかるものだけ）を返す */
export function applyClosures(links, table, date) {
  if (!table || !date) return [];
  const by = new Map(), hit = new Map();
  for (const it of table.items) { const c = closedOn(it, date); if (c) for (const id of it.ids) by.set(id, { it, c }); }
  if (!by.size) return [];
  for (const [id, l] of links) {
    const e = by.get(id.split('~')[0]); // 高速の出入口で分けた区間は「ID~番号」
    if (!e) continue;
    links.set(id, { ...l, restrictions: { ...(l.restrictions ?? {}), noEntry: true }, seasonal: e.it.name, regulations: [...(l.regulations ?? []), { kind: e.c.label, source: e.it.source, date: table.checkedOn, windows: null }] });
    hit.set(e.it, e.c);
  }
  return [...hit].map(([it, c]) => ({ name: it.name, at: it.at, url: it.url, ...c }));
}
