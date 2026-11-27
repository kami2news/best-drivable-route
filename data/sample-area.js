// 架空の検証用データ「サンプル市」。実在の道路・地名・規制ではない。
// 座標はメートル（x＝東、y＝北）。幅員などの出典も架空で、形式の確認のためだけに置いている。

const SRC_LEDGER = '道路台帳（架空）';
const SRC_PHOTO = '航空写真の判読（架空）';
const D = '2026-10-01';

export const SAMPLE_AREA = {
  meta: {
    name: 'サンプル市（架空データ）',
    note: '実在しない検証用の道路網です。実際の案内には使えません。',
    updated: D,
  },
  nodes: [
    { id: 'S', name: '自宅', x: 0, y: 0, city: 'サンプル市 北区', signal: false, visibility: 'good', poi: true },
    { id: 'r1', name: 'やまびこ坂下', x: 600, y: 0, city: 'サンプル市 北区', signal: false, visibility: 'poor' },
    { id: 'r2', name: 'さくら公園前', x: 1200, y: 0, city: 'サンプル市 北区', signal: false, visibility: null, poi: true },
    { id: 'r3', name: null, x: 1800, y: 0, city: 'サンプル市 南区', signal: false, visibility: null },
    { id: 'r4', name: null, x: 2400, y: 0, city: 'サンプル市 南区', signal: false, visibility: 'good' },
    { id: 'T', name: 'みなと駅前モール', x: 3000, y: 0, city: 'サンプル市 南区', signal: true, visibility: 'good', poi: true },

    { id: 'm0', name: '西口交差点', x: 0, y: -700, city: 'サンプル市 北区', signal: true, visibility: 'good' },
    { id: 'm1', name: '中央交差点', x: 1200, y: -700, city: 'サンプル市 北区', signal: true, visibility: 'good', poi: true },
    { id: 'm2', name: '市役所前', x: 2400, y: -700, city: 'サンプル市 南区', signal: true, visibility: 'good', poi: true },
    { id: 'm3', name: '東口交差点', x: 3000, y: -700, city: 'サンプル市 南区', signal: true, visibility: 'good' },

    { id: 'c0', name: '北町交差点', x: 0, y: 700, city: 'サンプル市 北区', signal: true, visibility: 'good' },
    { id: 'icA', name: '北IC', x: 300, y: 1100, city: 'サンプル市 北区', signal: false, visibility: 'good' },
    { id: 'sI', name: 'スマートIC前', x: 900, y: 600, city: 'サンプル市 北区', signal: false, visibility: null },
    { id: 'smJ', name: 'さくらスマートIC', x: 900, y: 1100, city: 'サンプル市 北区', signal: false, visibility: 'good' },
    { id: 'icB', name: '南IC', x: 2700, y: 1100, city: 'サンプル市 南区', signal: false, visibility: 'good' },
    { id: 'c3', name: '港町交差点', x: 3000, y: 700, city: 'サンプル市 南区', signal: true, visibility: 'good' },
  ],
  links: [
    // ---- 住宅街の抜け道（距離は最短、狭い・不明・矛盾を含む） ----
    { id: 'L-S-r1', from: 'S', to: 'r1', name: '市道 北3号線', roadClass: 'residential', residential: true, lengthM: 640, speedKmh: 25,
      widths: [{ valueM: 4.0, source: SRC_LEDGER, date: D }], curveRadiusM: 25, gradePct: 3 },
    { id: 'L-r1-r2', from: 'r1', to: 'r2', name: '市道 北3号線', roadClass: 'residential', residential: true, lengthM: 600, speedKmh: 25,
      widths: [{ valueM: 3.2, source: SRC_LEDGER, date: D }], curveRadiusM: null, gradePct: 2 },
    { id: 'L-r2-r3', from: 'r2', to: 'r3', name: '市道 南5号線', roadClass: 'residential', residential: true, lengthM: 600, speedKmh: 25,
      widths: [], curveRadiusM: null, gradePct: null },
    { id: 'L-r3-r4', from: 'r3', to: 'r4', name: '市道 南5号線', roadClass: 'residential', residential: true, lengthM: 620, speedKmh: 25,
      widths: [{ valueM: 3.6, source: SRC_LEDGER, date: D }, { valueM: 5.0, source: SRC_PHOTO, date: D }], curveRadiusM: 40, gradePct: 11 },
    { id: 'L-r4-T', from: 'r4', to: 'T', name: '市道 南5号線', roadClass: 'residential', residential: true, lengthM: 600, speedKmh: 25,
      widths: [{ valueM: 4.5, source: SRC_LEDGER, date: D }], curveRadiusM: null, gradePct: 1 },

    // ---- 幹線道路（広いが信号が多い） ----
    { id: 'L-S-m0', from: 'S', to: 'm0', name: '市道 西1号線', roadClass: 'prefectural', lengthM: 700, speedKmh: 40,
      widths: [{ valueM: 6.5, source: SRC_LEDGER, date: D }], curveRadiusM: 1000, gradePct: 1 },
    { id: 'L-m0-m1', from: 'm0', to: 'm1', name: 'サンプル通り', roadClass: 'major_local', lengthM: 1200, speedKmh: 40,
      widths: [{ valueM: 12.0, source: SRC_LEDGER, date: D }], curveRadiusM: 1000, gradePct: 0 },
    { id: 'L-m1-m2', from: 'm1', to: 'm2', name: 'サンプル通り', roadClass: 'major_local', lengthM: 1200, speedKmh: 40,
      widths: [{ valueM: 12.0, source: SRC_LEDGER, date: D }], curveRadiusM: 1000, gradePct: 0 },
    { id: 'L-m2-m3', from: 'm2', to: 'm3', name: 'サンプル通り', roadClass: 'major_local', lengthM: 600, speedKmh: 40,
      widths: [{ valueM: 12.0, source: SRC_LEDGER, date: D }], curveRadiusM: 1000, gradePct: 0 },
    { id: 'L-m3-T', from: 'm3', to: 'T', name: '市道 東1号線', roadClass: 'prefectural', lengthM: 700, speedKmh: 40,
      widths: [{ valueM: 7.0, source: SRC_LEDGER, date: D }], curveRadiusM: 1000, gradePct: 0 },
    // 抜け道と幹線をつなぐ坂道（ガード下に高さ制限あり）
    { id: 'L-r2-m1', from: 'r2', to: 'm1', name: '市道 中央線', roadClass: 'municipal', lengthM: 720, speedKmh: 30,
      widths: [{ valueM: 5.0, source: SRC_LEDGER, date: D }], curveRadiusM: null, gradePct: 9,
      restrictions: { maxHeightM: 2.1 } },

    // ---- 有料のバイパス（速いが料金がかかる） ----
    { id: 'L-S-c0', from: 'S', to: 'c0', name: '県道 北町線', roadClass: 'prefectural', lengthM: 900, speedKmh: 40,
      widths: [{ valueM: 7.0, source: SRC_LEDGER, date: D }], curveRadiusM: 45, gradePct: 2 },
    { id: 'L-c0-icA', from: 'c0', to: 'icA', name: '北IC 連絡路', roadClass: 'expressway', expressway: true, tollRoad: true, lengthM: 900, speedKmh: 30,
      widths: [{ valueM: 7.0, source: SRC_LEDGER, date: D }], curveRadiusM: 80, gradePct: 4 },
    { id: 'L-icA-smJ', from: 'icA', to: 'smJ', name: 'サンプルバイパス', roadClass: 'expressway', expressway: true, tollRoad: true, lengthM: 600, speedKmh: 100,
      widths: [{ valueM: 7.0, source: SRC_LEDGER, date: D }], curveRadiusM: 1000, gradePct: 0 },
    { id: 'L-smJ-icB', from: 'smJ', to: 'icB', name: 'サンプルバイパス', roadClass: 'expressway', expressway: true, tollRoad: true, lengthM: 1800, speedKmh: 100,
      widths: [{ valueM: 7.0, source: SRC_LEDGER, date: D }], curveRadiusM: 1000, gradePct: 0 },
    { id: 'L-icB-c3', from: 'icB', to: 'c3', name: '南IC 連絡路', roadClass: 'expressway', expressway: true, tollRoad: true, lengthM: 520, speedKmh: 40,
      toll: { cashYen: 400, etcYen: 330 },
      widths: [{ valueM: 7.0, source: SRC_LEDGER, date: D }], curveRadiusM: 80, gradePct: 4 },
    { id: 'L-c3-T', from: 'c3', to: 'T', name: '県道 港線', roadClass: 'prefectural', lengthM: 700, speedKmh: 40,
      widths: [{ valueM: 7.5, source: SRC_LEDGER, date: D }], curveRadiusM: 1000, gradePct: 1 },
    // ETC 専用のスマート IC（ETC なしでは通れない）
    { id: 'L-r1-sI', from: 'r1', to: 'sI', name: '市道 スマートIC線', roadClass: 'municipal', lengthM: 680, speedKmh: 40,
      widths: [{ valueM: 5.5, source: SRC_LEDGER, date: D }], curveRadiusM: 1000, gradePct: 5 },
    { id: 'L-sI-smJ', from: 'sI', to: 'smJ', name: 'さくらスマートIC', roadClass: 'expressway', expressway: true, tollRoad: true, etcOnly: true, oneway: true,
      lengthM: 500, speedKmh: 40, widths: [{ valueM: 4.0, source: SRC_LEDGER, date: D }], curveRadiusM: 30, gradePct: 4 },
  ],
};
