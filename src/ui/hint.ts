import type { Analysis } from '../core/analyze';
import type { Board } from '../core/puzzle';
import type { Marks } from '../core/history';
import type { Dir } from '../core/dirs';
import { edgeId } from '../core/edit';
import { buildGraph, type Graph } from '../logic/graph';
import { deduce, NO, RULES, type RuleId, type Step, YES } from '../logic/deduction';
import { pathToEdges, solve } from '../logic/solver';

export interface HintView {
  kind: 'error' | 'step' | 'unknown';
  title: string;
  message: string;
  rule?: RuleId;
  /** 注目するマス */
  cells: number[];
  /** 推論の結論（edgeId と値） */
  conclusions: { edge: number; value: 1 | 2 }[];
  /** 前提となる「接続不可」（プレイヤーには見えていない推論結果） */
  premises: number[];
}

export interface HintContext {
  board: Board;
  graph: Graph;
  /** 正解（辺ごとに YES/NO） */
  solution: Uint8Array | null;
}

export function createHintContext(board: Board): HintContext {
  const graph = buildGraph(board);
  const full = deduce(graph);
  let solution: Uint8Array | null = full.status === 'solved' ? full.state : null;
  if (!solution) {
    const s = solve(graph, { nodeLimit: 500_000 });
    if (s.status === 'unique') {
      const edges = pathToEdges(graph, s.solutions[0]);
      solution = new Uint8Array(graph.E).map((_, e) => (edges.has(e) ? YES : NO));
    }
  }
  return { board, graph, solution };
}

/** グラフの辺番号 → マーキング用の edgeId */
export function graphEdgeToMark(ctx: HintContext, e: number): number {
  return edgeId(ctx.board, ctx.graph.ea[e], ctx.graph.eDir[e] as Dir);
}

/**
 * ヒント：プレイヤーの現在の盤面から、論理的に次に確定できる接続とその根拠を示す。
 * 正解と矛盾する接続がある場合は、まずそれを指摘する。
 */
export function computeHint(ctx: HintContext, analysis: Analysis, marks: Marks): HintView | null {
  const { graph: g, solution } = ctx;
  if (!solution) {
    return {
      kind: 'unknown',
      title: 'ヒントなし',
      message: 'この問題は解を検証できないため、ヒントを出せません。',
      cells: [],
      conclusions: [],
      premises: [],
    };
  }
  // プレイヤーがつないだ辺
  const player = new Uint8Array(g.E);
  for (let e = 0; e < g.E; e++) if (analysis.links[g.ea[e]] & (1 << g.eDir[e])) player[e] = 1;

  for (let e = 0; e < g.E; e++) {
    if (player[e] && solution[e] !== YES)
      return {
        kind: 'error',
        title: '誤った接続',
        message: 'この接続は唯一解の流路に含まれません。ここを見直してみましょう。',
        cells: [g.ea[e], g.eb[e]],
        conclusions: [{ edge: graphEdgeToMark(ctx, e), value: 2 }],
        premises: [],
      };
  }
  const markOf = (e: number) => marks[graphEdgeToMark(ctx, e)];
  for (let e = 0; e < g.E; e++) {
    const m = markOf(e);
    if ((m === 1 && solution[e] !== YES) || (m === 2 && solution[e] !== NO))
      return {
        kind: 'error',
        title: '誤ったマーク',
        message: m === 1 ? 'この「接続確定」マークは正しくありません。' : 'この「接続不可」マークは正しくありません。',
        cells: [g.ea[e], g.eb[e]],
        conclusions: [],
        premises: [],
      };
  }

  // 正しい接続・マークを前提に推論し、プレイヤーがまだ知らない接続を最初に導く手順を探す
  const initial = new Uint8Array(g.E);
  for (let e = 0; e < g.E; e++) {
    if (player[e] || markOf(e) === 1) initial[e] = YES;
    else if (markOf(e) === 2) initial[e] = NO;
  }
  const res = deduce(g, { initial });
  const known = new Set<number>();
  let target: Step | null = null;
  for (const s of res.steps) {
    if (s.changes.some((c) => c.value === YES)) {
      target = s;
      break;
    }
    for (const c of s.changes) known.add(c.edge);
  }
  if (!target) {
    // 新しい接続はすべて確定済み（残るのは接続不可のみ）
    return {
      kind: 'step',
      title: '仕上げ',
      message: '必要な接続はすべて導けています。つながっていないパイプの向きを確認しましょう。',
      cells: [],
      conclusions: [],
      premises: [],
    };
  }
  const focus = new Set(target.cells);
  for (const c of target.changes) {
    focus.add(g.ea[c.edge]);
    focus.add(g.eb[c.edge]);
  }
  // 前提：注目マスに接する、それまでに導いた「接続不可」
  const premises: number[] = [];
  for (const e of known)
    if (focus.has(g.ea[e]) || focus.has(g.eb[e])) if (markOf(e) !== 2) premises.push(graphEdgeToMark(ctx, e));
  const info = RULES[target.rule];
  return {
    kind: 'step',
    rule: target.rule,
    title: info.name,
    message:
      info.description +
      (premises.length ? '（× は、ここまでの推論で接続できないとわかっている方向です）' : ''),
    cells: target.cells,
    conclusions: target.changes.map((c) => ({ edge: graphEdgeToMark(ctx, c.edge), value: c.value })),
    premises,
  };
}
