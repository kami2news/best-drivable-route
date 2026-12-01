// 車両プロフィール（要件 4.2）
// 単位はすべてメートル。標準はフリード AIR（FF）のメーカー諸元。車種の一覧は data/vehicles.js。

/** @typedef {{id:string,name:string,lengthM:number,widthM:number,heightM:number,minTurnRadiusM:number,note?:string}} VehicleProfile */

/** 標準プロフィール（5 ナンバー上限の幅。フリード AIR FF の諸元、2026-12-01 確認） */
export const DEFAULT_VEHICLE = Object.freeze({
  id: 'standard-freed-class',
  name: '標準（フリード級）',
  lengthM: 4.31,
  widthM: 1.695,
  heightM: 1.755,
  minTurnRadiusM: 5.2,
  note: 'フリード AIR（FF）の諸元。車種を選ぶか、車検証の寸法で上書きしてください。',
});

/**
 * 車格の 4 区分（DEC-010）。狭路の判定は実際の車幅ではなく、区分の「判定幅」で行う。
 * 判定幅＝区分の上限幅（安全側）。軽と小型の上限は道路運送車両法の規格、
 * 普通は 1.80 m で区切り、大型は入力の上限 2.00 m。
 * 区分ごとに閾値が 1 組に決まるので、道路ごとの狭路レベルを区分別に DB へ前計算して溜められる。
 */
export const VEHICLE_CLASSES = Object.freeze({
  kei: Object.freeze({ id: 'kei', label: '軽自動車', judgeWidthM: 1.48 }),
  compact: Object.freeze({ id: 'compact', label: '小型（5ナンバー）', judgeWidthM: 1.70 }),
  mid: Object.freeze({ id: 'mid', label: '普通（全幅 1.80 m まで）', judgeWidthM: 1.80 }),
  large: Object.freeze({ id: 'large', label: '大型（全幅 1.80 m 超）', judgeWidthM: 2.00 }),
});
export const CLASS_ORDER = Object.freeze(['kei', 'compact', 'mid', 'large']);

/** 全幅から区分を決める（判定幅が全幅以上になる最小の区分） */
export function classOfWidth(widthM) {
  const id = CLASS_ORDER.find((c) => widthM <= VEHICLE_CLASSES[c].judgeWidthM + 1e-9);
  return VEHICLE_CLASSES[id ?? 'large'];
}

/** 狭路の判定に使う車両（全幅を区分の判定幅に置き換えたもの）。規制（車幅制限など）の判定には使わない */
export function judgeVehicle(vehicle) {
  const cls = classOfWidth(vehicle.widthM);
  return { ...vehicle, cls: cls.id, widthM: cls.judgeWidthM };
}

/** 入力の妥当性の範囲（普通乗用車として扱う範囲。範囲外は入力の誤りとみなす） */
export const VEHICLE_LIMITS = Object.freeze({
  lengthM: { min: 2.5, max: 5.5, label: '全長' },
  widthM: { min: 1.3, max: 2.0, label: '全幅' },
  heightM: { min: 1.0, max: 2.8, label: '全高' },
  minTurnRadiusM: { min: 3.5, max: 7.5, label: '最小回転半径' },
});

/**
 * 入力値を検査する。エラーは「何が起きたか＋どうすればよいか」の 1 文で返す。
 * @param {Partial<VehicleProfile>} v
 * @returns {{ok:boolean, errors:Record<string,string>, value?:VehicleProfile}}
 */
export function validateVehicle(v) {
  const errors = {};
  const out = { ...DEFAULT_VEHICLE, ...v };
  for (const [key, lim] of Object.entries(VEHICLE_LIMITS)) {
    const raw = v[key];
    const num = typeof raw === 'string' ? Number(raw.trim()) : raw;
    if (raw === undefined || raw === null || raw === '' || !Number.isFinite(num)) {
      errors[key] = `${lim.label}が数値ではありません。メートル単位の数値で入力してください。`;
      continue;
    }
    if (num < lim.min || num > lim.max) {
      errors[key] = `${lim.label} ${num} m は対象の範囲外です。${lim.min}〜${lim.max} m の値を入力してください。`;
      continue;
    }
    out[key] = Math.round(num * 1000) / 1000;
  }
  const ok = Object.keys(errors).length === 0;
  return ok ? { ok, errors, value: out } : { ok, errors };
}

/** 判定に使った寸法を、再計算時に確認できる形で返す */
export function describeVehicle(v) {
  return `全長 ${v.lengthM} m／全幅 ${v.widthM} m／全高 ${v.heightM} m／最小回転半径 ${v.minTurnRadiusM} m`;
}
