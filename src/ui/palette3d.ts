/**
 * 3D 表示の配色。three.js を読み込まずに使えるよう、pipe3d.ts から分けている
 * （テーマの切り替えは最初の画面から行うが、three.js は 3D を開くまで読み込まない）。
 */
/** 白黒のフラットな配色（ライト） */
const LIGHT = {
  /** 立体表示の背景（styles.css の --surface と同じ）。霧の色にも使う */
  bg: 0xf6f6f6,
  pipe: 0xffffff,
  water: 0x2a2a2a,
  /** 水の流れの明るさの波 */
  waterGlow: 0x3a3a3a,
  outline: 0x111111,
  /** 管の口の中 */
  mouth: 0x6a6a6a,
  grid: 0xd2d2d2,
  gridFocus: 0x7a7a7a,
  /** マスの箱の、ほとんど透明な塗り */
  fill: 0xffffff,
  fillOpacity: 0.5,
  cross: 0xb4b4b4,
  loose: 0x111111,
  block: 0xc4c4c4,
  source: 0x1a1a1a,
  drain: 0xffffff,
  hover: 0x111111,
  hint: 0x555555,
  error: 0x111111,
};
export type Palette3D = typeof LIGHT;

/** ダーク：明暗を反転する（管は暗く、輪郭と水は明るく） */
const DARK: Palette3D = {
  bg: 0x1b1b1b,
  pipe: 0x2c2c2c,
  water: 0xd8d8d8,
  waterGlow: 0x272727,
  outline: 0xe6e6e6,
  mouth: 0x8a8a8a,
  grid: 0x3a3a3a,
  gridFocus: 0x8a8a8a,
  fill: 0x1b1b1b,
  fillOpacity: 0.5,
  cross: 0x5a5a5a,
  loose: 0xe6e6e6,
  block: 0x4a4a4a,
  source: 0xe6e6e6,
  drain: 0x2c2c2c,
  hover: 0xe6e6e6,
  hint: 0xaaaaaa,
  error: 0xe6e6e6,
};

/** 現在のテーマの配色。テーマが変わると中身を入れ替える（theme.ts から呼ぶ） */
export const PALETTE: Palette3D = { ...LIGHT };
export function setPalette3D(t: 'light' | 'dark') {
  Object.assign(PALETTE, t === 'dark' ? DARK : LIGHT);
}
