// 日本車の寸法データ（車種プリセット、要件 v0.9 §6「車名」）
// - 寸法はメーカー公式の主要諸元（型式指定申請書数値）から集めた。確認日 2026-12-01。
// - 同じ車種で値が分かれるときは、狭路判定が安全側になる値を採る:
//   全幅・全長・全高・最小回転半径とも、現行型のグレード・駆動方式の中で最大の値。
//   （例: フリードは AIR 1,695 mm／CROSSTAR 1,720 mm に分かれるので別の項目にする）
// - 単位は mm（諸元表の表記どおり）。エンジンへ渡すときに m に直す。
// - 実際の判定には車検証の値が最も確か。プリセットは入力の手間を省くための初期値。

export const VEHICLES_CHECKED = '2026-12-01';


/**
 * @typedef {{id:string, maker:string, model:string, variant?:string, cls:'kei'|'compact'|'mid'|'large'|'xlarge', note?:string,
 *   lengthMm:number, widthMm:number, heightMm:number, minTurnRadiusM:number, source:string}} VehicleSpec
 */

/** @type {readonly VehicleSpec[]} */
export const VEHICLE_SPECS = Object.freeze([
  // ---- 軽自動車 ----
  { id: 'honda-nbox', maker: 'ホンダ', model: 'N-BOX', cls: 'kei', lengthMm: 3395, widthMm: 1475, heightMm: 1815, minTurnRadiusM: 4.8,
    source: 'https://www.honda.co.jp/Nbox/common/pdf/nbox_spec_list.pdf' },
  { id: 'suzuki-spacia', maker: 'スズキ', model: 'スペーシア', cls: 'kei', lengthMm: 3395, widthMm: 1475, heightMm: 1785, minTurnRadiusM: 4.6,
    source: 'https://www.suzuki.co.jp/car/spacia/detail/' },
  { id: 'daihatsu-tanto', maker: 'ダイハツ', model: 'タント', cls: 'kei', lengthMm: 3395, widthMm: 1475, heightMm: 1775, minTurnRadiusM: 4.7,
    source: 'https://www.daihatsu.co.jp/lineup/tanto/pdf/specifications.pdf' },
  { id: 'daihatsu-move-canbus', maker: 'ダイハツ', model: 'ムーヴ キャンバス', cls: 'kei', lengthMm: 3395, widthMm: 1475, heightMm: 1675, minTurnRadiusM: 4.4,
    source: 'https://www.daihatsu.co.jp/lineup/move_canbus/pdf/specifications.pdf' },

  // ---- 小型（5ナンバー） ----
  { id: 'suzuki-solio', maker: 'スズキ', model: 'ソリオ', cls: 'compact', lengthMm: 3790, widthMm: 1645, heightMm: 1745, minTurnRadiusM: 4.8,
    source: 'https://www.suzuki.co.jp/car/solio/detail/spec_mz.html' },
  { id: 'toyota-roomy', maker: 'トヨタ', model: 'ルーミー', cls: 'compact', lengthMm: 3705, widthMm: 1670, heightMm: 1735, minTurnRadiusM: 4.7,
    source: 'https://toyota.jp/roomy/' },
  { id: 'toyota-yaris', maker: 'トヨタ', model: 'ヤリス', cls: 'compact', lengthMm: 3950, widthMm: 1695, heightMm: 1515, minTurnRadiusM: 5.1,
    source: 'https://toyota.jp/yaris/' },
  { id: 'toyota-raize', maker: 'トヨタ', model: 'ライズ', cls: 'compact', lengthMm: 3995, widthMm: 1695, heightMm: 1620, minTurnRadiusM: 5.0,
    source: 'https://toyota.jp/raize/' },
  { id: 'nissan-note', maker: '日産', model: 'ノート', variant: 'E13', cls: 'compact', lengthMm: 4045, widthMm: 1695, heightMm: 1520, minTurnRadiusM: 4.9,
    source: 'https://www3.nissan.co.jp/content/dam/Nissan/jp/vehicles/note/2011/pdf/note_specsheet.pdf' },
  { id: 'toyota-aqua', maker: 'トヨタ', model: 'アクア', cls: 'compact', lengthMm: 4050, widthMm: 1695, heightMm: 1505, minTurnRadiusM: 5.2,
    source: 'https://toyota.jp/pages/contents/carlineup/archive/aqua/2021-07/pdf/aqua_main_s_202107.pdf' },
  { id: 'toyota-sienta', maker: 'トヨタ', model: 'シエンタ', cls: 'compact', lengthMm: 4260, widthMm: 1695, heightMm: 1715, minTurnRadiusM: 5.0,
    source: 'https://toyota.jp/sienta/' },
  { id: 'toyota-hiace-std', maker: 'トヨタ', model: 'ハイエース', variant: '標準ボディ', cls: 'compact', lengthMm: 4695, widthMm: 1695, heightMm: 2240, minTurnRadiusM: 5.2,
    source: 'https://toyota.jp/hiacevan/pdf/?type=spec', note: 'バン・ワゴンの標準ボディ（ロング）。全高はハイルーフ' },
  { id: 'honda-freed-air', maker: 'ホンダ', model: 'フリード', variant: 'AIR', cls: 'compact', lengthMm: 4310, widthMm: 1695, heightMm: 1780, minTurnRadiusM: 5.2,
    source: 'https://www.honda.co.jp/FREED/webcatalog/type/compare/' },

  // ---- 普通（全幅 1.70〜1.80 m） ----
  { id: 'honda-freed-crosstar', maker: 'ホンダ', model: 'フリード', variant: 'CROSSTAR', cls: 'mid', lengthMm: 4310, widthMm: 1720, heightMm: 1780, minTurnRadiusM: 5.2,
    source: 'https://www.honda.co.jp/FREED/webcatalog/type/compare/' },
  { id: 'nissan-serena', maker: '日産', model: 'セレナ', variant: 'C28', cls: 'mid', lengthMm: 4765, widthMm: 1715, heightMm: 1895, minTurnRadiusM: 5.7,
    source: 'https://www3.nissan.co.jp/content/dam/Nissan/jp/vehicles/serena/2603/pdf/serena_2603_specsheet.pdf' },
  { id: 'toyota-noah', maker: 'トヨタ', model: 'ノア', cls: 'mid', lengthMm: 4695, widthMm: 1730, heightMm: 1925, minTurnRadiusM: 5.5,
    source: 'https://toyota.jp/noah/' },
  { id: 'toyota-corolla', maker: 'トヨタ', model: 'カローラ', cls: 'mid', lengthMm: 4495, widthMm: 1745, heightMm: 1435, minTurnRadiusM: 5.3,
    source: 'https://toyota.jp/corolla/' },
  { id: 'honda-stepwgn', maker: 'ホンダ', model: 'ステップワゴン', cls: 'mid', lengthMm: 4830, widthMm: 1750, heightMm: 1845, minTurnRadiusM: 5.7,
    source: 'https://www.honda.co.jp/STEPWGN/common/pdf/stepwgn_spec_list.pdf' },
  { id: 'toyota-yaris-cross', maker: 'トヨタ', model: 'ヤリス クロス', cls: 'mid', lengthMm: 4180, widthMm: 1765, heightMm: 1590, minTurnRadiusM: 5.3,
    source: 'https://toyota.jp/yariscross/' },
  { id: 'toyota-prius', maker: 'トヨタ', model: 'プリウス', cls: 'mid', lengthMm: 4600, widthMm: 1780, heightMm: 1420, minTurnRadiusM: 5.3,
    source: 'https://toyota.jp/prius/' },

  // ---- 大型（全幅 1.90 m まで） ----
  { id: 'toyota-alphard', maker: 'トヨタ', model: 'アルファード', cls: 'large', lengthMm: 4995, widthMm: 1850, heightMm: 1945, minTurnRadiusM: 5.9,
    source: 'https://toyota.jp/alphard/' },
  { id: 'toyota-harrier', maker: 'トヨタ', model: 'ハリアー', cls: 'large', lengthMm: 4740, widthMm: 1855, heightMm: 1660, minTurnRadiusM: 5.7,
    source: 'https://toyota.jp/harrier/' },
  { id: 'mazda-cx5', maker: 'マツダ', model: 'CX-5', variant: '3代目', cls: 'large', lengthMm: 4690, widthMm: 1860, heightMm: 1695, minTurnRadiusM: 5.6,
    source: 'https://www.mazda.co.jp/content/dam/mazda/official/mazda-co-jp/cars/cx-5/common/pdf/cx-5_specification_202605.pdf' },
  { id: 'toyota-hiace-wide', maker: 'トヨタ', model: 'ハイエース', variant: 'ワイドボディ', cls: 'large', lengthMm: 4840, widthMm: 1880, heightMm: 2105, minTurnRadiusM: 5.4,
    source: 'https://toyota.jp/hiacevan/pdf/?type=spec', note: 'ロング・ワイドボディ・ミドルルーフ' },
  { id: 'toyota-hiace-superlong', maker: 'トヨタ', model: 'ハイエース', variant: 'スーパーロング', cls: 'large', lengthMm: 5380, widthMm: 1880, heightMm: 2285, minTurnRadiusM: 6.3,
    source: 'https://toyota.jp/hiacevan/pdf/?type=spec', note: 'スーパーロング・ワイドボディ・ハイルーフ（ワゴンのグランドキャビン等）' },

  // ---- 特大（全幅 1.90 m 超） ----
  { id: 'toyota-granace', maker: 'トヨタ', model: 'グランエース', cls: 'xlarge', lengthMm: 5300, widthMm: 1970, heightMm: 1990, minTurnRadiusM: 5.6,
    source: 'https://toyota.jp/pages/contents/carlineup/archive/granace/2024-03/pdf/granace_main_s_202403.pdf', note: '中古車カタログでは 2024 年 11 月までのモデル' },
  { id: 'toyota-lc300', maker: 'トヨタ', model: 'ランドクルーザー 300', cls: 'xlarge', lengthMm: 4985, widthMm: 1990, heightMm: 1935, minTurnRadiusM: 5.9,
    source: 'https://toyota.jp/landcruiser300/' },
]);

/** 車種名（表示用） */
export function specName(s) {
  return `${s.maker} ${s.model}${s.variant ? `（${s.variant}）` : ''}`;
}

/** 諸元をエンジンの車両プロフィール（m 単位）に直す */
export function specToVehicle(s) {
  return {
    id: s.id,
    name: specName(s),
    lengthM: s.lengthMm / 1000,
    widthM: s.widthMm / 1000,
    heightM: s.heightMm / 1000,
    minTurnRadiusM: s.minTurnRadiusM,
    note: `メーカー諸元（最大値のグレード、${VEHICLES_CHECKED} 確認）`,
  };
}

/** id から車種プロフィールを返す。見つからなければ null */
export function vehicleFromSpec(id) {
  const s = VEHICLE_SPECS.find((x) => x.id === id);
  return s ? specToVehicle(s) : null;
}
