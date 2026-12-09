import type { Dir } from '../core/dirs';
import type { Board } from '../core/puzzle';

/**
 * 盤面をハミルトン路問題のグラフとして表したもの。
 * 頂点 = マス、辺 = 隣接する2マス間の接続候補。
 * 水源・排水口が直接隣接する辺は（3マス以上の盤面では使えないので）含めない。
 */
export interface Graph {
  board: Board;
  N: number;
  E: number;
  /** 辺 e の両端 ea[e] < eb[e] とは限らない。eDir[e] は ea から eb への方向 */
  ea: Int32Array;
  eb: Int32Array;
  eDir: Uint8Array;
  /** 頂点ごとの接続辺 */
  adj: number[][];
  /** edgeAt[i*6+d] = 辺番号 / -1 */
  edgeAt: Int32Array;
  /** 必要な接続数（水源・排水口は1、それ以外は2） */
  need: Uint8Array;
  color: Uint8Array;
  s: number;
  t: number;
}

export function buildGraph(board: Board): Graph {
  const N = board.N;
  const ea: number[] = [];
  const eb: number[] = [];
  const eDir: number[] = [];
  const adj: number[][] = Array.from({ length: N }, () => []);
  const edgeAt = new Int32Array(N * 6).fill(-1);
  for (let i = 0; i < N; i++) {
    for (const d of board.dirs) {
      if (d & 1) continue; // 正方向のみで列挙
      const j = board.neighbor(i, d);
      if (j < 0) continue;
      if (board.isTerminal(i) && board.isTerminal(j)) continue;
      const e = ea.length;
      ea.push(i);
      eb.push(j);
      eDir.push(d);
      adj[i].push(e);
      adj[j].push(e);
      edgeAt[i * 6 + d] = e;
      edgeAt[j * 6 + (d ^ 1)] = e;
    }
  }
  const need = new Uint8Array(N).fill(2);
  need[board.source] = 1;
  need[board.drain] = 1;
  const color = new Uint8Array(N);
  for (let i = 0; i < N; i++) color[i] = board.color(i);
  return {
    board,
    N,
    E: ea.length,
    ea: Int32Array.from(ea),
    eb: Int32Array.from(eb),
    eDir: Uint8Array.from(eDir),
    adj,
    edgeAt,
    need,
    color,
    s: board.source,
    t: board.drain,
  };
}

export function otherEnd(g: Graph, e: number, v: number): number {
  return g.ea[e] === v ? g.eb[e] : g.ea[e];
}

export function edgeDirFrom(g: Graph, e: number, v: number): Dir {
  return (g.ea[e] === v ? g.eDir[e] : g.eDir[e] ^ 1) as Dir;
}

/** 盤面全体の偶奇条件：路は色を交互にたどるので、色の個数差と端点の色が整合している必要がある */
export function parityOk(g: Graph): boolean {
  let c0 = 0;
  for (let i = 0; i < g.N; i++) if (g.color[i] === 0) c0++;
  const c1 = g.N - c0;
  if (g.N % 2 === 0) return c0 === c1 && g.color[g.s] !== g.color[g.t];
  const major = c0 > c1 ? 0 : 1;
  return Math.abs(c0 - c1) === 1 && g.color[g.s] === major && g.color[g.t] === major;
}
