import { type Dir, opposite } from './dirs';
import { hasDir } from './pipe';
import type { Board } from './puzzle';
import type { Analysis, Pipes } from './analyze';

/**
 * 「スタート」で水を流したときの結果。
 * - success      : 排水口まで一本でつながり、全マスを通過した（クリア）
 * - noPipe       : 水源にパイプがつながっていない
 * - leak         : 途中のパイプの開口が何ともつながっておらず、そこから水が漏れた
 * - branch       : 水源・排水口に複数のパイプがつながっている
 * - unfilled     : 排水口には届いたが、通過していないマスが残った
 */
export type FlowOutcome =
  | { kind: 'success' }
  | { kind: 'noPipe' }
  | { kind: 'leak'; cell: number; dir: Dir }
  | { kind: 'branch'; cell: number }
  | { kind: 'unfilled'; cells: number[] };

export interface FlowResult {
  /** 水が通る順のマス（水源から） */
  path: number[];
  outcome: FlowOutcome;
}

/** 水源から接続をたどって水の通り道を求める（派生データ。永続化しない） */
export function simulateFlow(board: Board, pipes: Pipes, analysis: Analysis): FlowResult {
  const { links } = analysis;
  const path = [board.source];
  const first = board.dirs.find((d) => links[board.source] & (1 << d));
  if (first === undefined) return { path, outcome: { kind: 'noPipe' } };

  let cur = board.neighbor(board.source, first);
  let from: Dir = opposite(first);
  const visited = new Set(path);
  for (;;) {
    path.push(cur);
    visited.add(cur);
    if (cur === board.drain) break;
    // パイプのもう一方の開口
    const out = board.dirs.find((d) => d !== from && hasDir(pipes[cur], d));
    if (out === undefined) return { path, outcome: { kind: 'leak', cell: cur, dir: from } };
    if (!(links[cur] & (1 << out))) return { path, outcome: { kind: 'leak', cell: cur, dir: out } };
    const next = board.neighbor(cur, out);
    if (next === board.source || visited.has(next)) return { path, outcome: { kind: 'branch', cell: next } };
    from = opposite(out);
    cur = next;
  }

  if (analysis.sourceDegree !== 1) return { path, outcome: { kind: 'branch', cell: board.source } };
  if (analysis.drainDegree !== 1) return { path, outcome: { kind: 'branch', cell: board.drain } };
  if (analysis.cleared) return { path, outcome: { kind: 'success' } };
  const cells: number[] = [];
  for (let i = 0; i < board.N; i++) if (!visited.has(i) && board.isPlaceable(i)) cells.push(i);
  return { path, outcome: { kind: 'unfilled', cells } };
}
