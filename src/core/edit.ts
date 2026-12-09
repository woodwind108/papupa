import { type Dir, opposite } from './dirs';
import { hasDir, makePipe, type PipeMask, pipeDirs } from './pipe';
import type { Board, Vec3 } from './puzzle';
import { isConnected, type Pipes } from './analyze';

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
    // 1本だけ口のあるもの（線を引きかけの端）も置ける
    if (dirs.length < 1 || dirs.length > 2 || dirs.some((d) => !board.dirs.includes(d))) return pipes;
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

// ------------------------------------------------------------------ ドラッグで線を引く

/** 隣接する2マス a→b の方向（隣接していなければ null） */
export function dirBetween(board: Board, a: number, b: number): Dir | null {
  for (const d of board.dirs) if (board.neighbor(a, d) === b) return d;
  return null;
}

export type StrokeMode = 'draw' | 'erase';

/** なぞり始めの1歩で、線を引くか消すかを決める（その間がつながっていれば消す） */
export function strokeMode(board: Board, pipes: Pipes, a: number, b: number): StrokeMode {
  const d = dirBetween(board, a, b);
  return d !== null && isConnected(board, pipes, a, d) ? 'erase' : 'draw';
}

/**
 * なぞった経路 path（隣接するマスの列）を盤面に反映する。
 * - draw：隣り合うマスの間をつなぐ。経路の途中のマスは、入ってきた向きと出ていく向きをつなぐ形になる。
 *   口がすでに2つあるマスでは、なぞりに関係しない口のうち、つながっていないほうを外す
 * - erase：隣り合うマスの間の口を外す
 * 水源・排水口とブロックは変えない。
 */
export function applyStroke(board: Board, base: Pipes, path: readonly number[], mode: StrokeMode): Pipes {
  const out = base.slice();
  /** このなぞりでそのマスに付けた最後の口 */
  const strokeDir = new Map<number, Dir>();
  const add = (c: number, d: Dir) => {
    if (!board.isPlaceable(c)) return;
    const m = out[c];
    if (hasDir(m, d)) return;
    const dirs = pipeDirs(m);
    if (dirs.length < 2) {
      out[c] = m | (1 << d);
      return;
    }
    let keep = strokeDir.get(c);
    if (keep === undefined || !hasDir(m, keep)) keep = dirs.find((k) => isConnected(board, out, c, k)) ?? dirs[0];
    out[c] = makePipe(keep, d);
  };
  const del = (c: number, d: Dir) => {
    if (board.isPlaceable(c)) out[c] &= ~(1 << d);
  };
  for (let k = 0; k + 1 < path.length; k++) {
    const a = path[k];
    const b = path[k + 1];
    const d = dirBetween(board, a, b);
    if (d === null) continue;
    if (mode === 'draw') {
      add(a, d);
      add(b, opposite(d));
      strokeDir.set(a, d);
      strokeDir.set(b, opposite(d));
    } else {
      del(a, d);
      del(b, opposite(d));
    }
  }
  return out;
}
