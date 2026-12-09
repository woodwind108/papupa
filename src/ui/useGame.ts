import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Board, type PuzzleData } from '../core/puzzle';
import { type Analysis, analyze } from '../core/analyze';
import { applyStroke, emptyPipes, placeOrToggle, setPipe, strokeMode, type StrokeMode } from '../core/edit';
import { simulateFlow, type FlowResult } from '../core/flow';
import { commit, type History, initHistory, redo, type Snapshot, toggleMark, undo } from '../core/history';
import type { PipeMask } from '../core/pipe';
import { playStateFromJSON, playStateToJSON } from '../core/serialize';
import { loadPlayState, savePlayState } from './storage';
import { computeHint, createHintContext, type HintContext, type HintView } from './hint';

/** 配置中（edit）→ スタートで水が流れる（flowing）→ 結果（result） */
export type Phase = 'edit' | 'flowing' | 'result';

function loadHistory(board: Board): History {
  const saved = loadPlayState(board.data.id);
  if (saved) {
    try {
      return playStateFromJSON(board, saved).history;
    } catch {
      /* 壊れた保存データは無視 */
    }
  }
  return initHistory({ pipes: emptyPipes(board), marks: {} });
}

/** 配置中は水を見せない：水源以外は「乾いた」状態として描く */
function dryView(board: Board, a: Analysis): Analysis {
  const water = new Uint8Array(board.N);
  water[board.source] = 1;
  return { ...a, water, looseEnds: [], loopCells: [], cleared: false };
}

/** 水が path の先頭 n マスまで届いた状態 */
function flowView(board: Board, a: Analysis, flow: FlowResult, n: number, done: boolean): Analysis {
  const water = new Uint8Array(board.N);
  const distance = new Int32Array(board.N).fill(-1);
  for (let k = 0; k < Math.min(n, flow.path.length); k++) {
    water[flow.path[k]] = 1;
    distance[flow.path[k]] = k;
  }
  const o = flow.outcome;
  return {
    ...a,
    water,
    distance,
    looseEnds: done && o.kind === 'leak' ? [{ cell: o.cell, dir: o.dir }] : [],
    loopCells: [],
    cleared: done && o.kind === 'success',
  };
}

/** プレイ中の状態（問題データとは分離）と操作 */
export function useGame(puzzle: PuzzleData) {
  const board = useMemo(() => new Board(puzzle), [puzzle]);
  const [history, setHistory] = useState<History>(() => loadHistory(board));
  const [hint, setHint] = useState<HintView | null>(null);
  const [phase, setPhase] = useState<Phase>('edit');
  const [flow, setFlow] = useState<FlowResult | null>(null);
  const [step, setStep] = useState(0);
  const hintCtx = useRef<HintContext | null>(null);

  const pipes = history.present.pipes;
  const marks = history.present.marks;
  const analysis = useMemo(() => analyze(board, pipes), [board, pipes]);
  const cleared = phase === 'result' && flow?.outcome.kind === 'success';

  const view = useMemo(
    () => (phase === 'edit' || !flow ? dryView(board, analysis) : flowView(board, analysis, flow, step, phase === 'result')),
    [board, analysis, phase, flow, step],
  );

  // 保存（派生データは保存しない）
  useEffect(() => {
    const t = setTimeout(() => savePlayState(board.data.id, playStateToJSON(board, history, cleared)), 250);
    return () => clearTimeout(t);
  }, [board, history, cleared]);

  // 水を1マスずつ進める
  useEffect(() => {
    if (phase !== 'flowing' || !flow) return;
    if (step >= flow.path.length) {
      setPhase('result');
      return;
    }
    const ms = Math.min(140, Math.max(35, 2600 / flow.path.length));
    const t = setTimeout(() => setStep((s) => s + 1), ms);
    return () => clearTimeout(t);
  }, [phase, flow, step]);

  /** 結果表示中に盤面を触ったら配置に戻る */
  const backToEdit = useCallback(() => {
    setPhase('edit');
    setFlow(null);
    setStep(0);
  }, []);

  const apply = useCallback(
    (fn: (h: History) => History) => {
      if (phase === 'flowing') return;
      if (phase === 'result') backToEdit();
      setHint(null);
      setHistory(fn);
    },
    [phase, backToEdit],
  );
  const applyPipes = useCallback(
    (fn: (p: History['present']['pipes']) => History['present']['pipes']) =>
      apply((h) => {
        const next = fn(h.present.pipes);
        return next === h.present.pipes ? h : commit(h, { pipes: next, marks: h.present.marks });
      }),
    [apply],
  );

  /** タップ：選んだ形を置く（同じ形なら撤去、別の形なら置き換え）。erase のときは撤去 */
  const tapCell = useCallback(
    (cell: number, selected: PipeMask | 'erase') => {
      if (selected === 'erase') applyPipes((p) => setPipe(board, p, cell, 0));
      else applyPipes((p) => placeOrToggle(board, p, cell, selected));
    },
    [board, applyPipes],
  );
  const place = useCallback((cell: number, mask: PipeMask) => applyPipes((p) => setPipe(board, p, cell, mask)), [board, applyPipes]);
  const remove = useCallback((cell: number) => applyPipes((p) => setPipe(board, p, cell, 0)), [board, applyPipes]);

  // ドラッグで線を引く：なぞっている間は盤面だけ更新し、指を離したときに履歴へ1回だけ積む
  const strokeRef = useRef<{ base: Snapshot; mode: StrokeMode | null } | null>(null);
  const beginStroke = useCallback(
    (erase: boolean) => {
      if (phase === 'flowing') return;
      if (phase === 'result') backToEdit();
      setHint(null);
      strokeRef.current = { base: history.present, mode: erase ? 'erase' : null };
    },
    [phase, backToEdit, history.present],
  );
  const strokeTo = useCallback(
    (path: readonly number[]) => {
      const st = strokeRef.current;
      if (!st || path.length < 2) return;
      if (!st.mode) st.mode = strokeMode(board, st.base.pipes, path[0], path[1]);
      const next = applyStroke(board, st.base.pipes, path, st.mode);
      setHistory((h) => ({ ...h, present: { pipes: next, marks: h.present.marks } }));
    },
    [board],
  );
  const endStroke = useCallback(() => {
    const st = strokeRef.current;
    if (!st) return;
    strokeRef.current = null;
    setHistory((h) => commit({ ...h, present: st.base }, h.present));
  }, []);

  const mark = useCallback(
    (edge: number) => apply((h) => commit(h, { pipes: h.present.pipes, marks: toggleMark(h.present.marks, edge) })),
    [apply],
  );
  const clearMarks = useCallback(() => apply((h) => commit(h, { pipes: h.present.pipes, marks: {} })), [apply]);
  const doUndo = useCallback(() => apply(undo), [apply]);
  const doRedo = useCallback(() => apply(redo), [apply]);
  const reset = useCallback(() => apply((h) => commit(h, { pipes: emptyPipes(board), marks: {} })), [apply, board]);

  const start = useCallback(() => {
    if (phase !== 'edit') return;
    setHint(null);
    setFlow(simulateFlow(board, pipes, analysis));
    setStep(1);
    setPhase('flowing');
  }, [phase, board, pipes, analysis]);

  /** 流れている途中で止めて結果まで飛ばす */
  const skip = useCallback(() => {
    if (phase === 'flowing' && flow) setStep(flow.path.length);
  }, [phase, flow]);

  const showHint = useCallback(() => {
    if (phase !== 'edit') backToEdit();
    if (!hintCtx.current) hintCtx.current = createHintContext(board);
    setHint(computeHint(hintCtx.current, analysis, marks));
  }, [board, analysis, marks, phase, backToEdit]);

  return {
    board,
    pipes,
    marks,
    /** 描画用（配置中は水を見せない） */
    view,
    analysis,
    phase,
    flow,
    cleared,
    hint,
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
    tapCell,
    beginStroke,
    strokeTo,
    endStroke,
    place,
    remove,
    mark,
    clearMarks,
    undo: doUndo,
    redo: doRedo,
    reset,
    start,
    skip,
    retry: backToEdit,
    showHint,
    hideHint: () => setHint(null),
  };
}

export type Game = ReturnType<typeof useGame>;
