import { type Graph, otherEnd, parityOk } from './graph';
import { solveCsp } from './csp-solver';

export type SolveStatus = 'none' | 'unique' | 'multiple' | 'timeout';

export interface SolveResult {
  status: SolveStatus;
  /** 見つかった解（水源から排水口までのマス番号列） */
  solutions: number[][];
  /** 探索したノード数 */
  nodes: number;
}

export interface SolveOptions {
  /** この数の解が見つかった時点で打ち切る（既定 2 = 一意性判定） */
  maxSolutions?: number;
  /** 探索ノード数の上限。超えたら 'timeout'（唯一解とはみなさない） */
  nodeLimit?: number;
}

/**
 * Solver：解なし／唯一解／複数解を判定する。既定では制約充足型（csp-solver.ts）を使う。
 * 2つ目の解を見つけた時点で打ち切り、探索上限を超えた場合は 'timeout'（唯一解とみなさない）。
 */
export function solve(g: Graph, opts: SolveOptions = {}): SolveResult {
  return solveCsp(g, opts);
}

/**
 * 経路探索型 Solver：水源から排水口へのハミルトン路をバックトラッキングで探索し、
 * 解なし／唯一解／複数解を判定する。プレイヤー向けクリア判定や Deduction Engine とは独立。
 *
 * 枝刈り：
 *  - 盤面全体の偶奇条件
 *  - 未訪問マスの残り接続候補数（通常マスは2、排水口は1以上必要）
 *  - 先端の隣で「先端からしか入れない」マスがあれば、そこへの移動を強制
 *  - 未訪問マスが先端から連結していること
 */
export function solvePath(g: Graph, opts: SolveOptions = {}): SolveResult {
  const maxSolutions = Math.max(2, opts.maxSolutions ?? 2);
  const nodeLimit = opts.nodeLimit ?? 2_000_000;
  const N = g.N;
  const solutions: number[][] = [];
  if (!parityOk(g)) return { status: 'none', solutions, nodes: 0 };

  const nb: number[][] = g.adj.map((es, v) => es.map((e) => otherEnd(g, e, v)));
  const { s, t } = g;
  for (let v = 0; v < N; v++) {
    const need = v === s || v === t ? 1 : 2;
    if (nb[v].length < need) return { status: 'none', solutions, nodes: 0 };
  }

  const visited = new Uint8Array(N);
  const freeDeg = Int32Array.from(nb.map((a) => a.length));
  const mark = new Int32Array(N);
  const queue = new Int32Array(N);
  let stamp = 0;
  let nodes = 0;
  let aborted = false;
  const path: number[] = [s];

  const visit = (v: number) => {
    visited[v] = 1;
    for (const u of nb[v]) freeDeg[u]--;
  };
  const unvisit = (v: number) => {
    visited[v] = 0;
    for (const u of nb[v]) freeDeg[u]++;
  };

  const connected = (head: number, remaining: number) => {
    stamp++;
    let qh = 0;
    let qt = 0;
    let reached = 0;
    queue[qt++] = head;
    mark[head] = stamp;
    while (qh < qt) {
      const v = queue[qh++];
      for (const u of nb[v]) {
        if (visited[u] || mark[u] === stamp) continue;
        mark[u] = stamp;
        reached++;
        queue[qt++] = u;
      }
    }
    return reached === remaining;
  };

  const ok = (head: number, prev: number, count: number) => {
    // 直前の先端の隣は先端からの接続候補を失う（格子は二部グラフなので新しい先端とは隣接しない）
    for (const v of nb[prev]) {
      if (visited[v]) continue;
      if (freeDeg[v] < (v === t ? 1 : 2)) return false;
    }
    return connected(head, N - count);
  };

  const dfs = (head: number, count: number) => {
    if (++nodes > nodeLimit) {
      aborted = true;
      return;
    }
    if (count === N) {
      if (head === t) solutions.push(path.slice());
      return;
    }
    let forced = -1;
    let forcedCount = 0;
    for (const u of nb[head]) {
      if (visited[u]) continue;
      if (u === t) {
        if (freeDeg[t] === 0 && count !== N - 1) return;
        continue;
      }
      if (freeDeg[u] === 0) return;
      if (freeDeg[u] === 1) {
        forced = u;
        forcedCount++;
      }
    }
    if (forcedCount > 1) return;
    const cands = forcedCount ? [forced] : nb[head];
    for (const u of cands) {
      if (visited[u]) continue;
      if (u === t && count !== N - 1) continue;
      visit(u);
      path.push(u);
      if (u === t || ok(u, head, count + 1)) dfs(u, count + 1);
      path.pop();
      unvisit(u);
      if (aborted || solutions.length >= maxSolutions) return;
    }
  };

  visit(s);
  dfs(s, 1);

  let status: SolveStatus;
  if (solutions.length >= 2) status = 'multiple';
  else if (aborted) status = 'timeout';
  else status = solutions.length === 1 ? 'unique' : 'none';
  return { status, solutions, nodes };
}

/** 解（マス番号列）を辺番号の集合に変換 */
export function pathToEdges(g: Graph, path: readonly number[]): Set<number> {
  const out = new Set<number>();
  const board = g.board;
  for (let k = 0; k + 1 < path.length; k++) {
    const d = board.dirBetween(path[k], path[k + 1]);
    if (d < 0) throw new Error('path is not contiguous');
    out.add(g.edgeAt[path[k] * 6 + d]);
  }
  return out;
}
