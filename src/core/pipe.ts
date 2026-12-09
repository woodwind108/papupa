import { type Dir, DIRS, DIRS_2D } from './dirs';

/**
 * パイプは「2つの接続方向の組」。内部では 6bit のビットマスク（ちょうど2bitが立つ）で表す。
 * 0 は「パイプなし」。
 */
export type PipeMask = number;

export const EMPTY: PipeMask = 0;

export function makePipe(a: Dir, b: Dir): PipeMask {
  if (a === b) throw new Error('pipe directions must differ');
  return (1 << a) | (1 << b);
}

export function hasDir(m: PipeMask, d: Dir): boolean {
  return (m & (1 << d)) !== 0;
}

export function pipeDirs(m: PipeMask): Dir[] {
  const out: Dir[] = [];
  for (const d of DIRS) if (m & (1 << d)) out.push(d);
  return out;
}

export function popcount(m: number): number {
  let c = 0;
  while (m) {
    m &= m - 1;
    c++;
  }
  return c;
}

export function isValidPipe(m: PipeMask, is2D = false): boolean {
  if (m <= 0 || m >= 64 || popcount(m) !== 2) return false;
  if (is2D && m & 0b110000) return false;
  return true;
}

/** 直管（同一軸の両方向）かどうか */
export function isStraight(m: PipeMask): boolean {
  return m === 0b000011 || m === 0b001100 || m === 0b110000;
}

function allPairs(dirs: readonly Dir[]): PipeMask[] {
  const out: PipeMask[] = [];
  for (let i = 0; i < dirs.length; i++)
    for (let j = i + 1; j < dirs.length; j++) out.push(makePipe(dirs[i], dirs[j]));
  return out;
}

/** 2D の接続形状：直管2通り + 曲管4通り */
export const PIPE_SHAPES_2D: readonly PipeMask[] = allPairs(DIRS_2D);
/** 3D の接続形状：直管3通り + 曲管12通り */
export const PIPE_SHAPES_3D: readonly PipeMask[] = allPairs(DIRS);

// 軸まわりの 90° 回転テーブル（[軸][方向] -> 方向）
const ROT: readonly (readonly Dir[])[] = [
  // X軸まわり: +Y -> +Z -> -Y -> -Z -> +Y
  [0, 1, 4, 5, 3, 2],
  // Y軸まわり: +Z -> +X -> -Z -> -X -> +Z
  [5, 4, 2, 3, 0, 1],
  // Z軸まわり（2D の時計回り。画面は Y 下向き）: +X -> +Y -> -X -> -Y -> +X
  [2, 3, 1, 0, 4, 5],
];

export function rotateDir(d: Dir, axis: 0 | 1 | 2 = 2): Dir {
  return ROT[axis][d];
}

export function rotatePipe(m: PipeMask, axis: 0 | 1 | 2 = 2): PipeMask {
  let out = 0;
  for (const d of DIRS) if (m & (1 << d)) out |= 1 << ROT[axis][d];
  return out;
}

/** 2D 用：盤面平面内で時計回りに 90° 回転 */
export function rotatePipe2D(m: PipeMask): PipeMask {
  return rotatePipe(m, 2);
}

/** 直管 ⇄ 曲管 の切り替え（1本目の方向を保ったまま、もう一方を変える） */
export function toggleKind(m: PipeMask, is2D: boolean): PipeMask {
  const [a] = pipeDirs(m);
  if (a === undefined) return m;
  if (isStraight(m)) {
    // 直管 -> a と直交する方向への曲管
    const cands = (is2D ? DIRS_2D : DIRS).filter((d) => d >> 1 !== a >> 1);
    return makePipe(a, cands[0]);
  }
  return makePipe(a, (a ^ 1) as Dir);
}
