// 道路網の組み立てを画面の処理と分けて動かす（重い計算の間も地図を動かせるように）
import { loadNetwork } from './loader.js';

self.onmessage = async (ev) => {
  const { points, base } = ev.data;
  try {
    const t0 = performance.now();
    const net = await loadNetwork(points, { base, onProgress: (msg, ratio) => self.postMessage({ type: 'progress', msg, ratio }) });
    net.stats.ms = Math.round(performance.now() - t0);
    self.postMessage({ type: 'done', net });
  } catch (e) {
    self.postMessage({ type: 'error', message: String(e?.message || e) });
  }
};
