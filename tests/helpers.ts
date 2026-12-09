import { Board, type PuzzleData, type Vec3 } from '../src/core/puzzle';
import type { Dir } from '../src/core/dirs';
import { makePipe, type PipeMask } from '../src/core/pipe';

/**
 * 文字列から 2D 問題を作る。
 *   S = 水源, T = 排水口, . = 通過マス, # = 配置不可能マス
 * 複数層は配列で渡す（下の層から）。
 */
export function puzzleFrom(layers: string[] | string[][], id = 'test'): PuzzleData {
  const ls: string[][] = typeof layers[0] === 'string' ? [layers as string[]] : (layers as string[][]);
  const cells: Vec3[] = [];
  let source: Vec3 = [0, 0, 0];
  let drain: Vec3 = [0, 0, 0];
  const height = ls[0].length;
  const width = ls[0][0].length;
  ls.forEach((rows, z) =>
    rows.forEach((row, y) =>
      [...row].forEach((ch, x) => {
        if (ch === '#') return;
        cells.push([x, y, z]);
        if (ch === 'S') source = [x, y, z];
        if (ch === 'T') drain = [x, y, z];
      }),
    ),
  );
  return { version: 1, id, size: { width, height, depth: ls.length }, cells, source, drain };
}

export function boardFrom(layers: string[] | string[][]): Board {
  return new Board(puzzleFrom(layers));
}

/** 解のマス列からパイプ配列を作る */
export function pipesFromPath(board: Board, path: readonly number[]): PipeMask[] {
  const pipes: PipeMask[] = new Array(board.N).fill(0);
  for (let k = 1; k + 1 < path.length; k++) {
    const a = board.dirBetween(path[k], path[k - 1]) as Dir;
    const b = board.dirBetween(path[k], path[k + 1]) as Dir;
    pipes[path[k]] = makePipe(a, b);
  }
  return pipes;
}

export function cellAt(board: Board, x: number, y: number, z = 0): number {
  return board.cellAt(x, y, z);
}
