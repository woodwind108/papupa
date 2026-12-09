/**
 * 接続方向。2D/3D 共通で 6 方向を持ち、2D では 0〜3 のみを使う。
 *
 *   0: +X（右）   1: -X（左）
 *   2: +Y（下）   3: -Y（上）   ※ 画面座標系に合わせ Y は下向き
 *   4: +Z（上層） 5: -Z（下層）
 *
 * 反対方向は d ^ 1 で得られる。
 */
export type Dir = 0 | 1 | 2 | 3 | 4 | 5;

export const DIRS: readonly Dir[] = [0, 1, 2, 3, 4, 5];
export const DIRS_2D: readonly Dir[] = [0, 1, 2, 3];

export const DIR_VEC: readonly (readonly [number, number, number])[] = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
];

export const DIR_LABEL: readonly string[] = ['右', '左', '下', '上', '上層', '下層'];

export function opposite(d: Dir): Dir {
  return (d ^ 1) as Dir;
}

/** 軸番号（0:X, 1:Y, 2:Z） */
export function axisOf(d: Dir): 0 | 1 | 2 {
  return (d >> 1) as 0 | 1 | 2;
}
