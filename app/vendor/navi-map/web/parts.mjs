// 小さく分けた PMTiles を読む。配信元（GitHub Pages）は、キャッシュにないファイルの一部を頼むとファイル全体を取り寄せてから返すので、
// 1 つの大きなファイルだと最初の待ちが大きさに比例して延びる（166 MB で 6.6 秒）。分け方は tools/split.mjs、一覧は data/parts.json
import { PMTiles, Protocol, EtagMismatch } from './vendor/pmtiles.mjs';

/** 一覧は公開のたびに変わるので、ブラウザに残った古いものを使わない */
function manifest(url) {
  let now = null;
  const read = () => (now = fetch(`${url}/data/parts.json`, { cache: 'no-cache' }).then((r) => { if (!r.ok) throw new Error(`地図の一覧を読めませんでした（${r.status}）`); return r.json(); }));
  return { get: () => now ?? read().catch((e) => { now = null; throw e; }), again: () => read().catch((e) => { now = null; throw e; }) };
}

class PartSource {
  constructor(url, name, list) { Object.assign(this, { url, name, list }); }
  getKey() { return `${this.url}/data/${this.name}.pmtiles`; }
  async getBytes(offset, length, signal, etag) {
    const { [this.name]: m } = await this.list.get();
    if (etag && etag !== m.dir) throw new EtagMismatch('地図が新しくなりました'); // PMTiles が目次から読み直す
    const end = Math.min(offset + length, m.size), jobs = [];
    for (let i = Math.floor(offset / m.part); i * m.part < end; i++) jobs.push(this.piece(m, i, Math.max(offset, i * m.part), Math.min(end, (i + 1) * m.part), signal));
    const got = await Promise.all(jobs);
    if (got.length === 1) return { data: got[0], etag: m.dir };
    const out = new Uint8Array(end - offset); let at = 0;
    for (const g of got) { out.set(new Uint8Array(g), at); at += g.byteLength; }
    return { data: out.buffer, etag: m.dir };
  }
  async piece(m, i, a, b, signal) {
    const base = i * m.part, r = await fetch(`${this.url}/data/parts/${m.dir}/${i}.bin`, { signal, headers: { range: `bytes=${a - base}-${b - base - 1}` } });
    if (r.status === 404) { // 開いている間に新しい版が公開され、前の版のファイルがなくなった
      const n = (await this.list.again())[this.name];
      if (n.dir !== m.dir) throw new EtagMismatch('地図が新しくなりました');
    }
    if (!r.ok) throw new Error(`地図のデータを読めませんでした（${r.status}）`);
    const d = await r.arrayBuffer(), whole = r.status === 200 ? d.slice(a - base, b - base) : d; // 範囲の指定が効かず全体が返ることもある
    if (whole.byteLength !== b - a) throw new Error('地図のデータが途中で切れました');
    return whole;
  }
}

/** 地図のスタイルが使う pmtiles:// を、分けたファイルから読む */
export function partsProtocol(url, names = ['base', 'roads', 'labels']) {
  const p = new Protocol(), list = manifest(url);
  for (const n of names) p.add(new PMTiles(new PartSource(url, n, list)));
  return p;
}
