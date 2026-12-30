// 評価モデルの係数（D1 再提案 v2、2026-11-27）
// すべて「提案値・ユーザー未承認」。根拠は docs/score-spec-proposal.md、原本は docs/requirements-v0.9.md。
// 係数を変えたら npm test を実行し、v0.9 の例（tests/calibration.test.js）が再現できるか確かめる。
//
// 単位の約束: 運転負荷は「点」。おすすめ候補では 1 点 = 30 秒の遠回りに相当する（Time Benefit から決まる）。

export const PARAMS_STATUS = '提案値 v3（未承認）';
/** 係数の版。DB に保存する区分別の狭路レベルは、この版と組にして持つ */
export const PARAMS_VERSION = 'v3';

export const PARAMS = Object.freeze({
  version: PARAMS_VERSION,
  // ---- 狭路レベル（v0.9 §11.1）。W = 有効幅員、v = 車両全幅 ----
  // 一方通行は余裕 m = W − v、双方向はすれ違いの余裕 p = W − 2v も見る（どちらか悪い方）
  narrow: {
    level5MaxSingleM: 0.30, // m < 0.30 → L5（一般ルーティングでは使用しない）
    level4MaxSingleM: 0.60, // m < 0.60 → L4 非常に狭い
    level3: { single: 1.0, passing: 0.8 }, // m < 1.0 または p < 0.8 → L3 すれ違い困難・運転注意
    level2: { single: 1.5, passing: 1.6 }, // → L2 やや狭い
    level1: { single: 2.5, passing: 2.6 }, // → L1 普通車で問題なし。これ以上は L0
    // 1 km あたりの負荷（WidthPenalty）
    penaltyPerKm: [0, 0.5, 2, 5, 10],
    // 狭い道路の設定（v0.9 §47）: 倍率と、使わない最低レベル
    policy: {
      standard: { label: '標準', factor: 1, excludeFrom: 5 },
      avoid: { label: 'できるだけ避ける', factor: 2, excludeFrom: 5 },
      strong: { label: '強く避ける', factor: 4, excludeFrom: 4 },
    },
  },

  // ---- 幅員が不明なとき（v0.9 §46・§70 原則 2「安全側」） ----
  // 道路種別（v0.9 §8 の 8 種）ごとに「この程度に狭いかもしれない」レベルとみなす
  unknownWidthLevel: {
    expressway: 0, motorway: 0, national: 1, major_local: 1,
    prefectural: 2, municipal: 3, residential: 3, alley: 4,
  },

  // ---- 物理的な通行可否（ハード）: どの出典でも全幅＋この値に足りなければ、端点でも通さない ----
  hard: { minClearanceM: 0.10 },

  // ---- そのほかの道路の負荷（1 km あたり） ----
  road: {
    residentialPerKm: 1.5, // 生活道路への侵入（v0.9 §12）
    curve: { gentleRadiusM: 60, tightRadiusM: 10, weight: 1.5 },
    grade: { mildPct: 5, steepPct: 12, weight: 1.5 },
    visibilityPerKm: { good: 0, normal: 0, poor: 1.0, 'very-poor': 2.0 }, // v0.9 §8 見通し 4 段階
    confidencePerKm: { high: 0, medium: 0.3, low: 1.0 }, // v0.9 §27 低 Confidence は安全側
    capPerKm: 15,
  },

  // ---- Intersection Score（1 回の通過、左側通行、v0.9 §10 の順位どおり） ----
  // 直進 < 容易な左折 < 信号付き右折 < 信号なし右折 < 狭路への右左折 < 非常に鋭角な右左折
  intersection: {
    rank: {
      straight: 0,
      'easy-left': 0.3,
      'signal-right': 0.8,
      'unsignal-right': 1.5,
      'narrow-turn': 2.5, // どちらかの道が L3 以上。最小回転半径 5.0 m を 1 倍として比例
      'very-sharp': 3.5, // 135° を超える右左折
    },
    narrowTurnFromLevel: 3,
    // 全長の区分ごとの補正（v3 で追加、DEC-011）。長尺は狭い交差点で内輪差・オーバーハングが大きいので、
    // 「狭い道での曲がり」と「鋭角の右左折」を重くし、L2（やや狭い）の道から狭い曲がりとして扱う。
    lengthClass: {
      standard: { turnFactor: 1.0, narrowTurnFromLevel: 3 },
      long: { turnFactor: 1.3, narrowTurnFromLevel: 2 },
    },
    visibility: { good: 0, normal: 0, poor: 0.5, 'very-poor': 1.0 },
    // v3 で追加（v0.9 §9）: 複雑な交差点・多差路・右折レーン
    complexity: { simple: 0, normal: 0, complex: 0.5 },
    multiLegFrom: 5, // 5 差路以上
    multiLegPts: 0.5,
    rightTurnLaneFactor: 0.8, // 右折レーンがある交差点の右折は 0.8 倍（データがなければ 1 倍）
    capPerNode: 5.0,
  },

  // ---- データの鮮度（v0.9 §61、v3 で追加） ----
  // 幅員の観測がすべてこの年数より古い道は、Confidence を 1 段下げる（high→medium、medium→low）
  freshness: { staleYears: 5 },

  // ---- 時間モデル（推計） ----
  time: {
    signalDelayS: 12, // 等速の車載動画の所要時間と比べて決めた（DEC-033、tools/time-check.mjs）。前は 15
    turnDelayS: { left: 5, 'sharp-left': 8, right: 10, 'sharp-right': 14, 'slight-left': 2, 'slight-right': 3, straight: 0 },
  },

  // ---- Time Benefit（v0.9 §13）: 1 分の短縮と引き換えに受け入れる負荷の上限 ----
  // 2.0 点/分 ＝ 1 点を避けるために 30 秒の遠回りを受け入れる
  timeBenefit: { maxLoadPerMinuteSaved: 2.0 },

  // ---- 有料道路の設定（v0.9 §47）: 料金 1 円を何秒の遠回りとみなすか ----
  // 標準 0.6 秒/円 ＝ 1,000 円で 10 分。v0.9 §14.1「5 分短縮/1,000 円は推奨度低、30 分短縮は推奨度高」に合わせた
  toll: {
    active: { label: '積極利用', secPerYen: 0.1 },
    standard: { label: '標準', secPerYen: 0.6 },
    avoid: { label: 'できるだけ回避', secPerYen: 1.8 },
    never: { label: '使用しない', secPerYen: null }, // 有料区間を除外
  },

  // ---- 有料道路の料金の目安（DEC-032、普通車・税込みにする前の額）。区間に tollSys（体系の名前）があるときに使う ----
  // 距離制: （1 回ごとの固定額 baseYen ＋ perKmYen × 距離）× taxRate。group が同じ体系は続けて走る間、固定額を 1 回だけ取る。
  // 出典: 首都高 2026-10-01 改定（32.472 円/km・300〜2,130 円、現金は上限額）、NEXCO（24.6 円/km、大都市近郊区間 29.52 円/km）、
  //       東京湾アクアライン（ETC 800 円・現金 3,140 円。土日祝の時間帯別料金は入れていない）。割引は入れていない。
  tollSystems: {
    taxRate: 1.1,
    shutoko: { label: '首都高速', group: 'shutoko', etc: { baseYen: 150, perKmYen: 32.472, minYen: 300, maxYen: 2130 }, cash: { flatYen: 2130 } },
    nexcoUrban: { label: '高速道路（大都市近郊区間）', group: 'nexco', etc: { baseYen: 150, perKmYen: 29.52 } },
    nexco: { label: '高速道路', group: 'nexco', etc: { baseYen: 150, perKmYen: 24.6 } },
    aqualine: { label: '東京湾アクアライン', group: 'aqualine', etc: { flatYen: 800, lengthKm: 15.1 }, cash: { flatYen: 3140, lengthKm: 15.1 } },
    // 北関東・埼玉の有料道路（DEC-034）。額は国土交通省「一般有料道路」一覧（2026-04-01 現在、普通車・全線）。税込みの額なので flatYen はそのまま使う
    kanetsuTunnel: { label: '高速道路（関越トンネル）', group: 'nexco', etc: { baseYen: 150, perKmYen: 39.36 } },
    nikko: { label: '日光宇都宮道路', group: 'nikko', etc: { baseYen: 55, perKmYen: 18 } }, // 宇都宮〜清滝 670 円・〜日光 550 円・〜大沢 260 円に合わせた
    minanoYorii: { label: '皆野寄居有料道路', group: 'minanoYorii', etc: { flatYen: 430, lengthKm: 4.9 } },
    shinMinuma: { label: '新見沼大橋有料道路', group: 'shinMinuma', etc: { flatYen: 150, lengthKm: 1.2 } },
    misatoNagareyama: { label: '三郷流山橋有料道路', group: 'misatoNagareyama', etc: { flatYen: 150, lengthKm: 1 } },
    wakakusa: { label: '若草大橋有料道路', group: 'wakakusa', etc: { flatYen: 210, lengthKm: 1.7 } },
    mitsukaido: { label: '水海道有料道路', group: 'mitsukaido', etc: { flatYen: 210, lengthKm: 1.4 } },
    karisaka: { label: '雁坂トンネル有料道路', group: 'karisaka', etc: { flatYen: 740, lengthKm: 6.8 } },
    hitachinaka: { label: '常陸那珂有料道路', group: 'hitachinaka', etc: { flatYen: 110, lengthKm: 2.9 } },
    hitachi: { label: '日立有料道路', group: 'hitachi', etc: { flatYen: 100, lengthKm: 1.3 } },
    // 関東の外（DEC-039）。阪神高速: MLIT 2017 の算定式（250 円＋29.52 円/km）と 2024-06 からの下限 300・上限 1,950 円、現金は上限額。
    // 名古屋高速: 国土交通省「中京圏の新たな高速道路料金」の算定式（250 円＋29.52 円/km）、下限 290・上限 1,320 円。福岡・北九州: 公社の料金表（均一、ETC の割引は入れない）。
    // 本四高速: ETC の水準（陸上部 24.6 円/km、海峡部 108.1 円/km）。第二神明: 24.6 円/km、下限 110・上限 480 円（基本額なし）
    hanshin: { label: '阪神高速', group: 'hanshin', etc: { baseYen: 250, perKmYen: 29.52, minYen: 300, maxYen: 1950 }, cash: { flatYen: 1950 } },
    nagoyaExp: { label: '名古屋高速', group: 'nagoyaExp', etc: { baseYen: 250, perKmYen: 29.52, minYen: 290, maxYen: 1320 }, cash: { flatYen: 1320 } },
    fukuokaExp: { label: '福岡高速', group: 'fukuokaExp', etc: { flatYen: 630 } },
    kitakyushuExp: { label: '北九州高速', group: 'kitakyushuExp', etc: { flatYen: 520 } },
    honshiSea: { label: '高速道路（本四の海峡部）', group: 'nexco', etc: { baseYen: 150, perKmYen: 108.1 } },
    dainiShinmei: { label: '第二神明道路', group: 'dainiShinmei', etc: { baseYen: 0, perKmYen: 24.6, minYen: 110, maxYen: 480 } },
    chita: { label: '知多半島の有料道路', group: 'chita', etc: { baseYen: 0, perKmYen: 14 } }, // 大府東海〜南知多の額（約 40 km で 620 円）に合わせた
    minoh: { label: '箕面有料道路', group: 'minoh', etc: { flatYen: 630, lengthKm: 6.8 } },
    // 長い距離の割引（長距離逓減）: 続けて走った高速道路の 100 km を超える分は 25 %、200 km を超える分は 30 % 引き（DEC-039）
    taper: { group: 'nexco', steps: [[100, 1], [200, 0.75], [null, 0.7]] },
    local: { label: '地方の有料道路', group: 'local', etc: { baseYen: 0, perKmYen: 29.52 } }, // 路線ごとの料金は未調査。単価は仮
  },

  // ---- 候補の評価軸（一般化コスト = 時間 + λload × 負荷 + 料金の換算） ----
  profiles: {
    recommended: { label: 'おすすめ', lambdaLoad: 'fromTimeBenefit', tollScale: 1 },
    fast: { label: '速さ優先', lambdaLoad: 1, tollScale: 0 },
    easy: { label: '走りやすさ優先', lambdaLoad: 120, tollScale: 0.5 },
  },

  // ---- 走りやすさの★（v0.9 §16）: 1 km あたりの負荷の上限 ----
  stars: [
    { stars: 5, maxPerKm: 0.5 },
    { stars: 4, maxPerKm: 1.5 },
    { stars: 3, maxPerKm: 3.0 },
    { stars: 2, maxPerKm: 5.0 },
    { stars: 1, maxPerKm: Infinity },
  ],
});
