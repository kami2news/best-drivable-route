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
