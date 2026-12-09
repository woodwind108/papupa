import { type Dir, opposite } from './dirs';
import { hasDir, type PipeMask } from './pipe';
import type { Board } from './puzzle';

/** 各マスに置かれたパイプ（マス番号順。0 = なし。水源・排水口は常に 0） */
export type Pipes = readonly PipeMask[];

/**
 * マス i から方向 d へ「接続」しているか。
 * - 通常マス：自分のパイプが d を向き、相手側も自分を向いている
 * - 水源・排水口：隣のパイプが自分を向いていれば接続（向きは隣のパイプで決まる）
 * - 水源と排水口が直接隣接していても接続とはみなさない
 */
export function isConnected(board: Board, pipes: Pipes, i: number, d: Dir): boolean {
  const j = board.neighbor(i, d);
  if (j < 0) return false;
  const ti = board.isTerminal(i);
  const tj = board.isTerminal(j);
  if (ti && tj) return false;
  if (!ti && !hasDir(pipes[i], d)) return false;
  if (!tj && !hasDir(pipes[j], opposite(d))) return false;
  return true;
}

export interface LooseEnd {
  cell: number;
  dir: Dir;
}

/** プレイ状態から算出する派生データ（永続化しない） */
export interface Analysis {
  /** 各マスの接続方向ビットマスク（相互に接続しているもののみ） */
  links: Uint8Array;
  /** 水源から到達可能なマス */
  water: Uint8Array;
  /** 水がどの方向から流れ込んだか（水源・未到達は -1）。アニメーションの向きに使う */
  inflow: Int8Array;
  /** 水源からの距離（演出用）。未到達は -1 */
  distance: Int32Array;
  /** 接続相手のいない開口（未接続端） */
  looseEnds: LooseEnd[];
  /** パイプが置かれていない配置可能マス */
  emptyCells: number[];
  /** 水源とつながっていない独立した閉路に含まれるマス */
  loopCells: number[];
  /** パイプがあるが水源から到達できないマス */
  dryCells: number[];
  sourceDegree: number;
  drainDegree: number;
  cleared: boolean;
}

export function analyze(board: Board, pipes: Pipes): Analysis {
  const N = board.N;
  const links = new Uint8Array(N);
  const looseEnds: LooseEnd[] = [];
  const emptyCells: number[] = [];
  let halfCells = 0;
  for (let i = 0; i < N; i++) {
    for (const d of board.dirs) if (isConnected(board, pipes, i, d)) links[i] |= 1 << d;
    if (board.isTerminal(i)) continue;
    if (!pipes[i]) {
      emptyCells.push(i);
      continue;
    }
    for (const d of board.dirs)
      if (hasDir(pipes[i], d) && !(links[i] & (1 << d))) looseEnds.push({ cell: i, dir: d });
    // 口が1つだけのマス（線を引きかけの端）は完成していない
    if (!(pipes[i] & (pipes[i] - 1))) halfCells++;
    // 2D 盤面で Z 方向を持つパイプ（不正データ）も未接続端とする
    if (board.is2D && pipes[i] & 0b110000) looseEnds.push({ cell: i, dir: pipes[i] & 0b10000 ? 4 : 5 });
  }

  // 水源からの到達範囲
  const water = new Uint8Array(N);
  const inflow = new Int8Array(N).fill(-1);
  const distance = new Int32Array(N).fill(-1);
  const queue = [board.source];
  water[board.source] = 1;
  distance[board.source] = 0;
  for (let q = 0; q < queue.length; q++) {
    const i = queue[q];
    for (const d of board.dirs) {
      if (!(links[i] & (1 << d))) continue;
      const j = board.neighbor(i, d);
      if (water[j]) continue;
      water[j] = 1;
      inflow[j] = opposite(d);
      distance[j] = distance[i] + 1;
      queue.push(j);
    }
  }

  const degree = (i: number) => {
    let c = 0;
    for (const d of board.dirs) if (links[i] & (1 << d)) c++;
    return c;
  };

  // 水源と無関係な成分のうち、全マスの接続数が2の成分は独立した閉路
  const loopCells: number[] = [];
  const dryCells: number[] = [];
  const seen = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    if (water[i] || seen[i] || board.isTerminal(i) || !pipes[i]) continue;
    const comp = [i];
    seen[i] = 1;
    let closed = true;
    for (let q = 0; q < comp.length; q++) {
      const c = comp[q];
      if (board.isTerminal(c) || degree(c) !== 2) closed = false;
      for (const d of board.dirs) {
        if (!(links[c] & (1 << d))) continue;
        const j = board.neighbor(c, d);
        if (!seen[j]) {
          seen[j] = 1;
          comp.push(j);
        }
      }
    }
    for (const c of comp) if (!board.isTerminal(c)) dryCells.push(c);
    if (closed) loopCells.push(...comp);
  }

  const sourceDegree = degree(board.source);
  const drainDegree = degree(board.drain);
  let reached = 0;
  for (let i = 0; i < N; i++) reached += water[i];
  const cleared =
    emptyCells.length === 0 &&
    halfCells === 0 &&
    looseEnds.length === 0 &&
    sourceDegree === 1 &&
    drainDegree === 1 &&
    reached === N;

  return {
    links,
    water,
    inflow,
    distance,
    looseEnds,
    emptyCells,
    loopCells,
    dryCells,
    sourceDegree,
    drainDegree,
    cleared,
  };
}

/** クリア判定のみ */
export function isCleared(board: Board, pipes: Pipes): boolean {
  return analyze(board, pipes).cleared;
}
