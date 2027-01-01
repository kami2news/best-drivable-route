// 自分のデータ（data/ の下）を読む。通信が一瞬切れても続けられるように、少し待って読み直す（DEC-061）

const WAITS = [400, 1200, 3000]; // 読み直すまでの待ち（ミリ秒）。全部だめなら、合わせて約 5 秒であきらめる
export const NETWORK_MESSAGE = '通信が途切れて、データを読めませんでした。通信の状態を確かめて、もう一度お試しください。';
const networkError = (cause) => Object.assign(new Error(NETWORK_MESSAGE, { cause }), { network: true, fatal: true }); // fatal: 別の組み立て方に移っても読めないので、そこで止める

/**
 * 中身まで読み終えてから返す fetch。つながらない・途中で切れた・配信元の一時的な不調（429 と 5xx）は読み直す。404 などはそのまま返す
 * @param {string} url
 * @param {{fetchFn?:typeof fetch, waits?:number[]}} [opt]
 */
export async function fetchData(url, { fetchFn = fetch.bind(globalThis), waits = WAITS } = {}) {
  for (let i = 0; ; i++) {
    let cause;
    try {
      const res = await fetchFn(url);
      if (res.status !== 429 && res.status < 500) return new Response(await res.arrayBuffer(), { status: res.status, headers: res.headers });
      cause = new Error(String(res.status));
    } catch (e) { cause = e; }
    if (i >= waits.length) throw networkError(cause);
    await new Promise((r) => setTimeout(r, waits[i]));
  }
}

/** 画面に出す文。ブラウザが出す英語の通信の誤り（Chrome・Firefox・Safari で文が違う）は、日本語にする */
export const errorText = (e) => { const t = String(e?.message || e); return /Failed to fetch|NetworkError|Load failed|network error/i.test(t) ? NETWORK_MESSAGE : t; };
