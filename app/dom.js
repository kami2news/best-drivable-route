// 画面の描き直し（DEC-045）。変わった所だけを書き換え、押していた場所（フォーカス）と読み上げの位置を保つ。
// 丸ごと入れ替えると、キーボードや読み上げで使っている人は、1 回押すごとに画面の先頭へ戻されてしまう。

/** 描き直した後に同じ部品を見つけるための目印（id、なければ data-* と名前・値） */
export function keyOf(el) {
  if (!el?.tagName || el === document.body) return null;
  if (el.id) return `#${CSS.escape(el.id)}`;
  const at = [...el.attributes].filter((a) => a.name.startsWith('data-') || (el.tagName === 'INPUT' && (a.name === 'name' || a.name === 'value')));
  if (at.length) return el.tagName.toLowerCase() + at.map((a) => `[${a.name}="${CSS.escape(a.value)}"]`).join('');
  return el.tagName === 'SUMMARY' && el.parentElement.className ? `.${CSS.escape(el.parentElement.classList[0])} > summary` : null;
}

function syncAttrs(cur, next) {
  for (const a of [...cur.attributes]) {
    if (next.hasAttribute(a.name) || (a.name === 'open' && !cur.dataset.toggle)) continue; // 自分で開いた折りたたみは、開いたままにする
    cur.removeAttribute(a.name);
  }
  for (const a of next.attributes) if (cur.getAttribute(a.name) !== a.value) cur.setAttribute(a.name, a.value);
}

function morph(cur, next) {
  const a = [...cur.childNodes], b = [...next.childNodes];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i], y = b[i];
    if (!x) cur.append(y);
    else if (!y) x.remove();
    else if (x.nodeType === 1 && y.nodeType === 1 && x.tagName === y.tagName && x.id === y.id && x.dataset?.action === y.dataset?.action) {
      if (!x.isEqualNode(y)) { syncAttrs(x, y); morph(x, y); }
      // 属性だけでは変わらない、入力欄のいまの値
      if (x.tagName === 'INPUT') { if (x.value !== y.value && document.activeElement !== x) x.value = y.value; x.checked = y.checked; }
      if (x.tagName === 'SELECT' && x.value !== y.value) x.value = y.value;
    } else if (!x.isEqualNode(y)) x.replaceWith(y);
  }
}

/** el の中身を html にする。押していた部品が残っていればそこに、消えていれば fallback にフォーカスを移す */
export function setHtml(el, html, fallback = null) {
  const act = el.contains(document.activeElement) && document.activeElement !== el ? document.activeElement : null, key = keyOf(act);
  const t = document.createElement('template');
  t.innerHTML = html;
  morph(el, t.content);
  if (!act || (document.activeElement === act && keyOf(act) === key)) return;
  const to = (key && el.querySelector(key)) || (fallback && document.querySelector(fallback));
  if (to && to !== document.activeElement) focusOn(to);
}

/** フォーカスを移し、隠れていれば見える所まで動かす */
export function focusOn(to) {
  const el = typeof to === 'string' ? document.querySelector(to) : to;
  if (!el) return;
  el.focus({ preventScroll: true });
  el.scrollIntoView?.({ block: 'nearest' });
}
