// 地図の色と太さ。目の疲れを抑える決まり（docs/eye-comfort.md）に合わせて決め、tools/check.mjs で毎回確かめる
//  1. 地は真っ白・真っ黒にしない   2. 広い面は彩度を低く   3. 夜は画面全体を暗く、青い光を少なく
//  4. 文字と経路線の明暗差は下げない（下げると読むのに疲れる）   5. 運転用は線と文字の数を減らす
export const COLORS = {
  // 計画用・昼: 純正ナビ風の色分け（高速＝緑、国道＝赤茶、県道＝黄）を、彩度を落として使う
  'plan-day': {
    ground: '#EFEDE6', water: '#BCD0DB', green: '#D6DFC9', built: '#E8E4DB', bldg: '#DFDACE', rail: '#77736B',
    highway: '#6BA584', national: '#D9947C', pref: '#E3C67E', wide: '#FCFBF8', normal: '#FCFBF8', narrow: '#F8F6F1',
    case: { highway: '#3C6E52', national: '#94503C', pref: '#87703A', wide: '#827E75', normal: '#87837A', narrow: '#B4AFA4' },
    text: '#33322F', sub: '#5C5952', halo: '#F6F4EE', water_t: '#3F627A', station: '#2F4C77',
    route: '#10218B', routeCase: '#FFFFFF', tight: '#C2708A',
  },
  'plan-night': {
    ground: '#191B1D', water: '#22303A', green: '#1F2620', built: '#1E2022', bldg: '#26282A', rail: '#6B6961',
    highway: '#48745B', national: '#94573F', pref: '#806D3C', wide: '#6C6C68', normal: '#696965', narrow: '#4B4B48',
    case: null, text: '#CFCBC0', sub: '#A5A198', halo: '#191B1D', water_t: '#8AA2B2', station: '#AEBBCB',
    route: '#B3DBD7', routeCase: '#191B1D', tight: '#9A5C70',
  },
  // 運転用: 道は灰色に沈め、経路線を主役にする。格は太さで見せ、高速だけわずかに緑
  'drive-day': {
    ground: '#E6E5DF', water: '#C3D1D8', green: '#D8DDCE', built: '#E6E5DF', bldg: null, rail: '#A29E95',
    highway: '#5F8270', national: '#7E7A73', pref: '#7E7B74', wide: '#807E78', normal: '#82807A', narrow: '#A9A69E',
    case: null, text: '#33322F', sub: '#55534D', halo: '#EFEEE9', water_t: '#3F627A', station: '#3A4F6E',
    route: '#10218B', routeCase: '#FFFFFF', tight: null,
  },
  'drive-night': {
    ground: '#15171A', water: '#1C272F', green: '#191F1B', built: '#15171A', bldg: null, rail: '#4A4945',
    highway: '#50705F', national: '#6F6C65', pref: '#6B6963', wide: '#686762', normal: '#656460', narrow: '#444340',
    case: null, text: '#CFCBC0', sub: '#A5A198', halo: '#15171A', water_t: '#7E94A3', station: '#A9B4C2',
    route: '#B3DBD7', routeCase: '#15171A', tight: null,
  },
};
export const CLASSES = ['narrow', 'normal', 'wide', 'pref', 'national', 'highway'];
/** 道の太さの比。隣の格と 1.3 倍以上あける（要件 A2） */
export const WEIGHT = { narrow: 1, normal: 1.35, wide: 2, pref: 2.8, national: 3.8, highway: 5 };
/** 縮尺ごとの倍率（この間はなめらかにつなぐ） */
export const SCALE = { plan: [[8, 0.35], [11, 0.55], [13, 0.95], [14, 1.25], [16, 3]], drive: [[8, 0.4], [11, 0.65], [13, 1.05], [14, 1.4], [16, 3.4]] };
/** 道を出し始める縮尺。細い道が密に並ぶと縞に見えて疲れるので、近づくまで出さない。
 *  運転用は、幅 5.5 m 未満の道を 16（約 1/6,000）まで出さない（自工会の指針に合わせる。best-drivable-route の DEC-041） */
export const MINZOOM = { plan: { highway: 7, national: 7, pref: 10, wide: 13, normal: 14, narrow: 15 }, drive: { highway: 7, national: 7, pref: 10, wide: 13, normal: 16, narrow: 16 } }; // MapLibre の filter は整数の段でしか切り替わらない
/** 車の区分ごとの「とても狭い」境目（m、対面通行。best-drivable-route の docs/db-design.md の L4） */
export const TIGHT_M = { kei: 2.08, small: 2.3, normal: 2.4, large: 2.5, xlarge: 2.6 };
