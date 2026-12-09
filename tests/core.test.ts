import { describe, expect, it } from 'vitest';
import { Board, validatePuzzle } from '../src/core/puzzle';
import {
  isStraight,
  makePipe,
  PIPE_SHAPES_2D,
  PIPE_SHAPES_3D,
  rotatePipe,
  rotatePipe2D,
  toggleKind,
} from '../src/core/pipe';
import { analyze, isConnected } from '../src/core/analyze';
import { simulateFlow } from '../src/core/flow';
import { applyStroke, edgeId, emptyPipes, placeOrToggle, setPipe, setPipeAt, strokeMode } from '../src/core/edit';
import { commit, initHistory, redo, toggleMark, undo } from '../src/core/history';
import { playStateFromJSON, playStateToJSON, puzzleFromJSON, puzzleToJSON } from '../src/core/serialize';
import { boardFrom, cellAt, pipesFromPath, puzzleFrom } from './helpers';

const R = 0, L = 1, D = 2, U = 3, UP = 4, DN = 5;

describe('パイプ', () => {
  it('2D は6通り、3D は15通りの接続形状を持つ', () => {
    expect(PIPE_SHAPES_2D).toHaveLength(6);
    expect(PIPE_SHAPES_2D.filter(isStraight)).toHaveLength(2);
    expect(PIPE_SHAPES_3D).toHaveLength(15);
    expect(PIPE_SHAPES_3D.filter(isStraight)).toHaveLength(3);
    expect(new Set(PIPE_SHAPES_3D).size).toBe(15);
  });

  it('2D の回転は時計回り 90° で、4回で元に戻る', () => {
    const corner = makePipe(R, D); // ┌
    expect(rotatePipe2D(corner)).toBe(makePipe(D, L)); // ┐
    expect(rotatePipe2D(rotatePipe2D(corner))).toBe(makePipe(L, U)); // ┘
    let m = corner;
    for (let i = 0; i < 4; i++) m = rotatePipe2D(m);
    expect(m).toBe(corner);
    expect(rotatePipe2D(makePipe(R, L))).toBe(makePipe(D, U));
  });

  it('3D の各軸まわりの回転は形状集合を保ち、4回で元に戻る', () => {
    for (const axis of [0, 1, 2] as const) {
      const rotated = new Set(PIPE_SHAPES_3D.map((m) => rotatePipe(m, axis)));
      expect(rotated.size).toBe(15);
      for (const m of PIPE_SHAPES_3D) {
        let r = m;
        for (let i = 0; i < 4; i++) r = rotatePipe(r, axis);
        expect(r).toBe(m);
        expect(isStraight(rotatePipe(m, axis))).toBe(isStraight(m));
      }
    }
    expect(rotatePipe(makePipe(D, UP), 0)).toBe(makePipe(UP, U));
  });

  it('直管と曲管を切り替えられる', () => {
    expect(isStraight(toggleKind(makePipe(R, L), true))).toBe(false);
    expect(toggleKind(makePipe(R, D), true)).toBe(makePipe(R, L));
  });
});

describe('盤面', () => {
  it('不規則な形状・穴あき盤面を扱える', () => {
    const b = boardFrom(['S..#', '.#..', '...T']);
    expect(b.N).toBe(10);
    expect(b.cellAt(3, 0, 0)).toBe(-1);
    expect(b.cellAt(1, 1, 0)).toBe(-1);
    expect(b.neighbor(cellAt(b, 0, 1), R)).toBe(-1);
    expect(b.neighbor(cellAt(b, 2, 0), R)).toBe(-1);
  });

  it('妥当でない問題データを検出する', () => {
    const p = puzzleFrom(['S.#.T']);
    expect(validatePuzzle(p)).toContain('cells are not connected');
    const q = puzzleFrom(['S..T']);
    q.drain = q.source;
    expect(validatePuzzle(q).length).toBeGreaterThan(0);
  });
});

describe('パイプ配置と接続判定', () => {
  it('配置不可能マス・水源・排水口には置けない', () => {
    const b = boardFrom(['S.#', '..T']);
    const pipes = emptyPipes(b);
    expect(setPipeAt(b, pipes, [2, 0, 0], makePipe(L, D))).toBeNull();
    expect(setPipeAt(b, pipes, [0, 0, 0], makePipe(R, D))).toBeNull();
    expect(setPipeAt(b, pipes, [9, 9, 0], makePipe(R, D))).toBeNull();
    expect(setPipe(b, pipes, b.source, makePipe(R, D))).toBe(pipes);
    // 2D 盤面に 3D 形状は置けない
    expect(setPipe(b, pipes, cellAt(b, 1, 0), makePipe(R, UP))).toBe(pipes);
    expect(setPipeAt(b, pipes, [1, 0, 0], makePipe(L, D))).not.toBeNull();
  });

  it('2D：両側が向き合ったときだけ接続とみなす', () => {
    const b = boardFrom(['S..T']);
    let pipes = emptyPipes(b);
    pipes = setPipe(b, pipes, 1, makePipe(L, R));
    expect(isConnected(b, pipes, 0, R)).toBe(true); // 水源はパイプの向きに従う
    expect(isConnected(b, pipes, 1, R)).toBe(false);
    pipes = setPipe(b, pipes, 2, makePipe(L, D));
    expect(isConnected(b, pipes, 1, R)).toBe(true);
    expect(isConnected(b, pipes, 2, R)).toBe(false);
  });

  it('3D：層をまたぐ接続を判定できる', () => {
    const b = boardFrom([['S.'], ['T.']]);
    const top = cellAt(b, 1, 0, 1);
    const bottom = cellAt(b, 1, 0, 0);
    let pipes = emptyPipes(b);
    pipes = setPipe(b, pipes, bottom, makePipe(L, UP));
    pipes = setPipe(b, pipes, top, makePipe(DN, L));
    expect(isConnected(b, pipes, bottom, UP)).toBe(true);
    expect(analyze(b, pipes).cleared).toBe(true);
  });
});

describe('水の到達範囲とクリア判定', () => {
  const b = boardFrom(['S..', '...', 'T..']);
  const path = [[0, 0], [1, 0], [2, 0], [2, 1], [1, 1], [0, 1]].map(([x, y]) => cellAt(b, x, y));

  it('水源から到達可能なマスを求める', () => {
    const pipes = pipesFromPath(b, [...path]);
    const a = analyze(b, pipes);
    // 経路の最後のマス (0,1) にはパイプがないので、水は (1,1) まで
    expect([...a.water].filter(Boolean)).toHaveLength(5);
    expect(a.water[cellAt(b, 1, 1)]).toBe(1);
    expect(a.water[cellAt(b, 0, 1)]).toBe(0);
    expect(a.cleared).toBe(false);
    expect(a.looseEnds).toEqual([{ cell: cellAt(b, 1, 1), dir: L }]);
    expect(a.emptyCells.sort()).toEqual([cellAt(b, 0, 1), cellAt(b, 1, 2), cellAt(b, 2, 2)].sort());
  });

  it('全マスを通る一本の流路でクリアになる', () => {
    const full = [
      ...path,
      ...[[0, 2]].map(([x, y]) => cellAt(b, x, y)),
    ];
    // S(0,0)->(1,0)->(2,0)->(2,1)->(1,1)->(0,1)->(0,2)=T だと (1,2),(2,2) が未使用
    const a1 = analyze(b, pipesFromPath(b, full));
    expect(a1.cleared).toBe(false);
    const ok = [[0, 0], [1, 0], [2, 0], [2, 1], [2, 2], [1, 2], [1, 1], [0, 1], [0, 2]].map(([x, y]) =>
      cellAt(b, x, y),
    );
    const a2 = analyze(b, pipesFromPath(b, ok));
    expect(a2.cleared).toBe(true);
    expect(a2.looseEnds).toHaveLength(0);
  });

  it('未接続端・独立した閉路・未使用マスを検出する', () => {
    const b2 = boardFrom(['S...', '....', '...T']);
    let pipes = emptyPipes(b2);
    // 右上に 2x2 の閉路
    pipes = setPipe(b2, pipes, cellAt(b2, 2, 0), makePipe(R, D));
    pipes = setPipe(b2, pipes, cellAt(b2, 3, 0), makePipe(L, D));
    pipes = setPipe(b2, pipes, cellAt(b2, 3, 1), makePipe(U, L));
    pipes = setPipe(b2, pipes, cellAt(b2, 2, 1), makePipe(R, U));
    // 未接続端
    pipes = setPipe(b2, pipes, cellAt(b2, 1, 0), makePipe(L, D));
    const a = analyze(b2, pipes);
    expect(a.loopCells.sort()).toEqual(
      [cellAt(b2, 2, 0), cellAt(b2, 3, 0), cellAt(b2, 3, 1), cellAt(b2, 2, 1)].sort(),
    );
    expect(a.looseEnds).toEqual([{ cell: cellAt(b2, 1, 0), dir: D }]);
    expect(a.water[cellAt(b2, 1, 0)]).toBe(1);
    expect(a.water[cellAt(b2, 2, 0)]).toBe(0);
    expect(a.emptyCells.length).toBe(b2.N - 2 - 5);
    expect(a.cleared).toBe(false);
  });

  it('水源に2本つながる分岐はクリアにならない', () => {
    const b3 = boardFrom(['.S.', '...', '.T.']);
    const pipes = pipesFromPath(
      b3,
      [[1, 0], [0, 0], [0, 1], [0, 2], [1, 2]].map(([x, y]) => cellAt(b3, x, y)),
    );
    let p2 = setPipe(b3, pipes, cellAt(b3, 2, 0), makePipe(L, D));
    p2 = setPipe(b3, p2, cellAt(b3, 2, 1), makePipe(U, L));
    p2 = setPipe(b3, p2, cellAt(b3, 1, 1), makePipe(R, L));
    const a = analyze(b3, p2);
    expect(a.sourceDegree).toBe(2);
    expect(a.cleared).toBe(false);
  });
});

describe('編集操作', () => {
  it('タップで選んだ形を置き、同じ形なら外し、別の形なら置き換える', () => {
    const b = boardFrom(['S..', '...', '..T']);
    const c = cellAt(b, 1, 0);
    let pipes = placeOrToggle(b, emptyPipes(b), c, makePipe(L, R));
    expect(pipes[c]).toBe(makePipe(L, R));
    pipes = placeOrToggle(b, pipes, c, makePipe(L, D));
    expect(pipes[c]).toBe(makePipe(L, D));
    pipes = placeOrToggle(b, pipes, c, makePipe(L, D));
    expect(pipes[c]).toBe(0);
    // 水源には置けない
    expect(placeOrToggle(b, pipes, b.source, makePipe(L, R))).toBe(pipes);
  });
});

describe('ドラッグで線を引く', () => {
  // S . .
  // . . .
  // . . T
  const b = boardFrom(['S..', '...', '..T']);
  const c = (x: number, y: number) => cellAt(b, x, y);

  it('なぞった経路の途中のマスは、入ってきた向きと出ていく向きをつなぐ', () => {
    const path = [b.source, c(1, 0), c(2, 0), c(2, 1)];
    expect(strokeMode(b, emptyPipes(b), path[0], path[1])).toBe('draw');
    const pipes = applyStroke(b, emptyPipes(b), path, 'draw');
    expect(pipes[c(1, 0)]).toBe(makePipe(L, R));
    expect(pipes[c(2, 0)]).toBe(makePipe(L, D));
    // 経路の終わりは口が1つだけ（引きかけ）で、クリアにはならない
    expect(pipes[c(2, 1)]).toBe(1 << U);
    expect(analyze(b, pipes).cleared).toBe(false);
  });

  it('全マスをなぞるとクリアになる', () => {
    const order = [b.source, c(1, 0), c(2, 0), c(2, 1), c(1, 1), c(0, 1), c(0, 2), c(1, 2), b.drain];
    expect(analyze(b, applyStroke(b, emptyPipes(b), order, 'draw')).cleared).toBe(true);
  });

  it('つながった線の上から始めると消すなぞりになり、その間の口だけ外す', () => {
    const pipes = applyStroke(b, emptyPipes(b), [b.source, c(1, 0), c(2, 0), c(2, 1)], 'draw');
    expect(strokeMode(b, pipes, c(1, 0), c(2, 0))).toBe('erase');
    const after = applyStroke(b, pipes, [c(1, 0), c(2, 0)], 'erase');
    expect(after[c(1, 0)]).toBe(1 << L);
    expect(after[c(2, 0)]).toBe(1 << D);
  });

  it('口が2つあるマスに線を足すと、つながっていない口を外す', () => {
    // (1,1) は左右の直管で、左だけつながっている
    let pipes = setPipe(b, emptyPipes(b), c(1, 1), makePipe(L, R));
    pipes = setPipe(b, pipes, c(0, 1), makePipe(R, D));
    pipes = applyStroke(b, pipes, [c(1, 1), c(1, 2)], 'draw');
    expect(pipes[c(1, 1)]).toBe(makePipe(L, D));
  });

  it('引きかけのマスも保存して戻せる', () => {
    const pipes = applyStroke(b, emptyPipes(b), [b.source, c(1, 0), c(1, 1)], 'draw');
    const h = commit(initHistory({ pipes: emptyPipes(b), marks: {} }), { pipes, marks: {} });
    const back = playStateFromJSON(b, JSON.parse(JSON.stringify(playStateToJSON(b, h, false))));
    expect(back.history.present.pipes).toEqual(pipes);
  });
});

describe('水を流す（スタート）', () => {
  // S . .
  // . . .
  // . . T
  const b = boardFrom(['S..', '...', '..T']);
  const at = (x: number, y: number) => cellAt(b, x, y);
  const lay = (cells: [number, number, number][]) => {
    let p = emptyPipes(b);
    for (const [x, y, m] of cells) p = setPipe(b, p, at(x, y), m);
    return p;
  };
  const run = (p: ReturnType<typeof emptyPipes>) => simulateFlow(b, p, analyze(b, p));

  it('パイプがなければ水が出ない', () => {
    expect(run(emptyPipes(b)).outcome.kind).toBe('noPipe');
  });

  it('口が何ともつながっていなければ漏れる', () => {
    const r = run(lay([[1, 0, makePipe(L, D)]]));
    expect(r.outcome).toEqual({ kind: 'leak', cell: at(1, 0), dir: D });
    expect(r.path).toEqual([b.source, at(1, 0)]);
  });

  it('排水口に届いても通らないマスがあれば失敗', () => {
    const r = run(lay([[1, 0, makePipe(L, R)], [2, 0, makePipe(L, D)], [2, 1, makePipe(U, D)]]));
    expect(r.outcome.kind).toBe('unfilled');
    if (r.outcome.kind === 'unfilled') expect(r.outcome.cells.length).toBe(4);
    expect(r.path.at(-1)).toBe(b.drain);
  });

  it('全マスを通って排水口に届けば成功', () => {
    const r = run(
      lay([
        [1, 0, makePipe(L, R)],
        [2, 0, makePipe(L, D)],
        [2, 1, makePipe(U, L)],
        [1, 1, makePipe(R, L)],
        [0, 1, makePipe(R, D)],
        [0, 2, makePipe(U, R)],
        [1, 2, makePipe(L, R)],
      ]),
    );
    expect(r.outcome.kind).toBe('success');
    expect(r.path.length).toBe(9);
  });
});

describe('Undo / Redo', () => {
  it('状態を正しく復元する', () => {
    const b = boardFrom(['S..', '..T']);
    const p0 = emptyPipes(b);
    let h = initHistory({ pipes: p0, marks: {} });
    const p1 = setPipe(b, p0, cellAt(b, 1, 0), makePipe(L, R));
    h = commit(h, { pipes: p1, marks: {} });
    const p2 = setPipe(b, p1, cellAt(b, 2, 0), makePipe(L, D));
    h = commit(h, { pipes: p2, marks: {} });
    const m = toggleMark({}, edgeId(b, cellAt(b, 0, 1), R));
    h = commit(h, { pipes: p2, marks: m });
    expect(h.past).toHaveLength(3);
    h = undo(h);
    expect(h.present.marks).toEqual({});
    h = undo(h);
    expect(h.present.pipes).toEqual(p1);
    h = undo(h);
    expect(h.present.pipes).toEqual(p0);
    expect(undo(h)).toBe(h);
    h = redo(redo(h));
    expect(h.present.pipes).toEqual(p2);
    // 新しい操作で redo 履歴は消える
    h = commit(h, { pipes: p0, marks: {} });
    expect(h.future).toHaveLength(0);
    // 変化のない確定は履歴に積まない
    expect(commit(h, { pipes: p0.slice(), marks: {} })).toBe(h);
  });

  it('マーキングは 未指定 → 接続不可 → 接続確定 → 未指定 と巡回する', () => {
    let m = toggleMark({}, 7);
    expect(m[7]).toBe(2);
    m = toggleMark(m, 7);
    expect(m[7]).toBe(1);
    m = toggleMark(m, 7);
    expect(m[7]).toBeUndefined();
  });
});

describe('シリアライズ', () => {
  it('問題データを往復変換できる', () => {
    const p = puzzleFrom([['S.#', '...'], ['.#T', '...']]);
    const q = puzzleFromJSON(puzzleToJSON(p));
    expect(q).toEqual(p);
    expect(() => puzzleFromJSON(JSON.stringify({ ...p, cells: [] }))).toThrow();
  });

  it('プレイ状態を往復変換できる', () => {
    const b = new Board(puzzleFrom(['S...', '#..T']));
    const p1 = setPipe(b, emptyPipes(b), cellAt(b, 1, 0), makePipe(L, D));
    let h = initHistory({ pipes: emptyPipes(b), marks: {} });
    h = commit(h, { pipes: p1, marks: { [edgeId(b, cellAt(b, 2, 0), R)]: 2 } });
    const json = JSON.parse(JSON.stringify(playStateToJSON(b, h, false)));
    const back = playStateFromJSON(b, json);
    expect(back.history.present.pipes).toEqual(h.present.pipes);
    expect(back.history.present.marks).toEqual(h.present.marks);
    expect(back.history.past).toHaveLength(1);
    expect(back.cleared).toBe(false);
  });
});

describe('3D の盤面の向きと部品', () => {
  it('回した盤面に置いた部品は、画面上で部品棚の見た目どおりに見える', async () => {
    const { IDENTITY, rotate, orientKey, maskInBoard } = await import('../src/ui/view3d');
    const W = [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0], [0, -1, 0]];
    // 24 通りの向きをすべて作る
    const seen = new Map<string, readonly number[]>();
    const queue = [IDENTITY];
    while (queue.length) {
      const o = queue.pop()!;
      if (seen.has(orientKey(o))) continue;
      seen.set(orientKey(o), o);
      for (const t of ['left', 'right', 'up', 'down'] as const) queue.push(rotate(o, t));
    }
    expect(seen.size).toBe(24);
    // 盤面の向き o で、盤面上の方向 d が画面のどちらを向くか
    const shown = (o: readonly number[], d: number) => {
      const [x, y, z] = W[d];
      const v = [o[0] * x + o[1] * y + o[2] * z, o[3] * x + o[4] * y + o[5] * z, o[6] * x + o[7] * y + o[8] * z];
      return W.findIndex((w) => w.every((c, i) => c === v[i]));
    };
    for (const o of seen.values()) {
      for (let a = 0; a < 6; a++)
        for (let b = a + 1; b < 6; b++) {
          const mask = (1 << a) | (1 << b);
          const placed = maskInBoard(mask, o);
          let onScreen = 0;
          for (let d = 0; d < 6; d++) if (placed & (1 << d)) onScreen |= 1 << shown(o, d);
          expect(onScreen).toBe(mask);
        }
    }
    expect(maskInBoard(0b000101, IDENTITY)).toBe(0b000101);
  });
});
