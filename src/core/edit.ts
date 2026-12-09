import type { Dir } from './dirs';
import { makePipe, type PipeMask, pipeDirs } from './pipe';
import type { Board, Vec3 } from './puzzle';
import type { Pipes } from './analyze';

export function emptyPipes(board: Board): Pipes {
  return new Array(board.N).fill(0);
}

/**
 * マス i にパイプを置く（mask=0 で撤去）。
 * 配置不可能マス・水源・排水口・不正な形状への配置は無視し、元の配列を返す。
 */
export function setPipe(board: Board, pipes: Pipes, i: number, mask: PipeMask): Pipes {
  if (!board.isPlaceable(i)) return pipes;
  if (mask !== 0) {
    const dirs = pipeDirs(mask);
    if (dirs.length !== 2 || dirs.some((d) => !board.dirs.includes(d))) return pipes;
  }
  if (pipes[i] === mask) return pipes;
  const next = pipes.slice();
  next[i] = mask;
  return next;
}

/** 座標指定でのパイプ配置。配置不可能マスなら null */
export function setPipeAt(board: Board, pipes: Pipes, [x, y, z]: Vec3, mask: PipeMask): Pipes | null {
  const i = board.cellAt(x, y, z);
  if (!board.isPlaceable(i)) return null;
  return setPipe(board, pipes, i, mask);
}

/** マス c に置ける有効な形状（両端が通過マスに向くもの）。順序は盤面だけで決まる */
export function validShapes(board: Board, c: number): PipeMask[] {
  const open = board.dirs.filter((d) => board.neighbor(c, d) >= 0);
  const out: PipeMask[] = [];
  for (let a = 0; a < open.length; a++)
    for (let b = a + 1; b < open.length; b++) out.push(makePipe(open[a], open[b]));
  return out;
}

/**
 * タップ操作：選んだ形をマスに置く。すでに同じ形があれば撤去、別の形なら置き換える。
 * （パイプの回転操作はなく、すべての向きの形をパレットから選ぶ）
 */
export function placeOrToggle(board: Board, pipes: Pipes, c: number, mask: PipeMask): Pipes {
  return setPipe(board, pipes, c, pipes[c] === mask ? 0 : mask);
}

/** 辺の正規化 ID（負側のマス番号*3 + 軸）。推論用マーキングのキーに使う */
export function edgeId(board: Board, i: number, d: Dir): number {
  if (d & 1) {
    const j = board.neighbor(i, d);
    return j * 3 + (d >> 1);
  }
  return i * 3 + (d >> 1);
}

export function edgeCells(board: Board, id: number): [number, number, Dir] {
  const i = Math.floor(id / 3);
  const d = ((id % 3) * 2) as Dir;
  return [i, board.neighbor(i, d), d];
}
