// 国土地理院などのタイルを、間隔をあけて取る（DEC-039）。1 秒あたり RATE 件まで（環境変数 GSI_RATE、既定 40）。
// 「混みすぎ」（429・503）と言われたら、返事にある時間だけ全体で待ってから続ける。途中で止まった通信は 20 秒で打ち切って取り直す
const RATE = Number(process.env.GSI_RATE ?? 40);
let next = 0, holdUntil = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function turn() {
  for (;;) {
    const now = Date.now();
    if (now < holdUntil) { await sleep(holdUntil - now + Math.random() * 500); continue; }
    next = Math.max(next, now);
    const wait = next - now;
    next += 1000 / RATE;
    if (wait > 0) await sleep(wait);
    if (Date.now() >= holdUntil) return;
  }
}
/** @returns {Promise<{status:number, body:Buffer|null}>} 200 のときだけ body がある。404 はそのまま返す */
export async function politeGet(url, tries = 6) {
  for (let t = 0; t < tries;) {
    await turn();
    try {
      const ac = new AbortController(), timer = setTimeout(() => ac.abort(), 20000);
      try {
        const r = await fetch(url, { signal: ac.signal });
        if (r.status === 429 || r.status === 503) {
          const s = Math.min(3600, Number(r.headers.get('retry-after')) || 60);
          if (Date.now() + s * 1000 > holdUntil) { holdUntil = Date.now() + s * 1000 + 2000; console.log(`混みすぎと言われたので ${s} 秒待ちます`); }
          await r.arrayBuffer().catch(() => null);
          continue; // 回数には数えない
        }
        const body = Buffer.from(await r.arrayBuffer());
        if (r.status === 404) return { status: 404, body: null };
        if (r.ok && body.length) return { status: 200, body };
      } finally { clearTimeout(timer); }
    } catch { /* 取り直す */ }
    t++;
    await sleep(1000 * t);
  }
  return { status: 0, body: null };
}
