import { describe, expect, it } from 'vitest';
import { Board, type Vec3 } from '../src/core/puzzle';
import { analyze } from '../src/core/analyze';
import { buildGraph, parityOk } from '../src/logic/graph';
import { pathToEdges, solve, solvePath } from '../src/logic/solver';
import { solveCsp } from '../src/logic/csp-solver';
import { deduce, NO, RULES, type RuleId, YES } from '../src/logic/deduction';
import { generate } from '../src/logic/generator';
import { createRng } from '../src/logic/rng';
import { rateDifficulty } from '../src/logic/difficulty';
import { boardFrom, pipesFromPath, puzzleFrom } from './helpers';

function randomBoard(rng: ReturnType<typeof createRng>, maxW = 5, depth = 1, ratio = 0.15): Board | null {
  const w = 2 + rng.int(maxW - 1);
  const h = 2 + rng.int(maxW - 1);
  const cells: Vec3[] = [];
  for (let z = 0; z < depth; z++)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (rng() >= ratio) cells.push([x, y, z]);
  if (cells.length < 3) return null;
  const a = rng.int(cells.length);
  let b = rng.int(cells.length);
  if (a === b) b = (b + 1) % cells.length;
  try {
    return new Board({ version: 1, id: 'r', size: { width: w, height: h, depth }, cells, source: cells[a], drain: cells[b] });
  } catch {
    return null;
  }
}

describe('Solver', () => {
  it('解なしを判定する（偶奇性・行き止まり）', () => {
    // 2x2 で水源と排水口が同じ色 → 偶奇で解なし
    expect(solve(buildGraph(boardFrom(['S.', '.T']))).status).toBe('none');
    expect(parityOk(buildGraph(boardFrom(['S.', '.T'])))).toBe(false);
    // 行き止まりが3つ
    expect(solve(buildGraph(boardFrom(['.#.', 'S.T', '#.#']))).status).toBe('none');
  });

  it('唯一解を判定する', () => {
    const r = solve(buildGraph(boardFrom(['S..', '..T'])));
    expect(r.status).toBe('unique');
    expect(r.solutions[0]).toHaveLength(6);
  });

  it('複数解を判定し、2つ目の解で打ち切る', () => {
    const r = solve(buildGraph(boardFrom(['S...', '....', '....', '..T.'])));
    expect(r.status).toBe('multiple');
    expect(r.solutions).toHaveLength(2);
  });

  it('探索上限を超えたら唯一解とみなさない', () => {
    const r = solvePath(buildGraph(boardFrom(['S.......', '........', '........', '........', '.......T'].map((s) => s))), {
      nodeLimit: 5,
    });
    expect(r.status).toBe('timeout');
  });

  it('経路探索型と制約充足型の2つの Solver が一致する（2D・3D）', () => {
    const rng = createRng('solver-agree');
    let checked = 0;
    for (let i = 0; i < 400; i++) {
      const b = randomBoard(rng, 5, rng() < 0.3 ? 2 : 1);
      if (!b) continue;
      const g = buildGraph(b);
      const a = solvePath(g, { maxSolutions: 300 });
      const c = solveCsp(g, { maxSolutions: 300 });
      expect(c.status).toBe(a.status);
      expect(c.solutions.length).toBe(a.solutions.length);
      // 上限に達していなければ、解の集合そのものが一致する
      const key = (s: number[][]) => s.map((p) => p.join('.')).sort();
      if (a.solutions.length < 300) expect(key(c.solutions)).toEqual(key(a.solutions));
      checked++;
    }
    expect(checked).toBeGreaterThan(200);
  });

  it('Solver の解はプレイヤー向けクリア判定を満たす', () => {
    const rng = createRng('solver-clear');
    for (let i = 0; i < 100; i++) {
      const b = randomBoard(rng, 5, rng() < 0.3 ? 2 : 1);
      if (!b) continue;
      const r = solve(buildGraph(b), { maxSolutions: 3 });
      for (const path of r.solutions) expect(analyze(b, pipesFromPath(b, path)).cleared).toBe(true);
    }
  });
});

describe('Deduction Engine', () => {
  const run = (rows: string[] | string[][], rules?: RuleId[]) => {
    const g = buildGraph(boardFrom(rows));
    return { g, r: deduce(g, { rules }) };
  };

  it('接続候補の不足：候補が2方向しかないマスは両方向が確定する', () => {
    const { g, r } = run(['S..', '..T'], ['forced']);
    expect(r.steps[0].rule).toBe('forced');
    for (const c of r.steps[0].changes) expect(c.value).toBe(YES);
    expect(g.E).toBeGreaterThan(0);
  });

  it('接続数の充足：満たしたマスの残りは接続不可', () => {
    // 水源の右が確定すると下は接続不可
    const b = boardFrom(['S..', '...', '..T']);
    const g = buildGraph(b);
    const init = new Uint8Array(g.E);
    init[g.edgeAt[b.source * 6 + 0]] = YES;
    const r = deduce(g, { initial: init, rules: ['saturated'], maxSteps: 1 });
    expect(r.steps[0].rule).toBe('saturated');
    expect(r.steps[0].changes).toEqual([{ edge: g.edgeAt[b.source * 6 + 2], value: NO }]);
  });

  it('閉路の禁止：同じ断片の両端を結ぶ辺は接続不可', () => {
    const b = boardFrom(['S...', '....', '...T']);
    const g = buildGraph(b);
    const init = new Uint8Array(g.E);
    const c = (x: number, y: number) => b.cellAt(x, y, 0);
    // (1,0)-(2,0)-(2,1)-(1,1) を確定 → (1,0)-(1,1) は閉路
    init[g.edgeAt[c(1, 0) * 6 + 0]] = YES;
    init[g.edgeAt[c(2, 0) * 6 + 2]] = YES;
    init[g.edgeAt[c(1, 1) * 6 + 0]] = YES;
    const r = deduce(g, { initial: init, rules: ['no-loop'], maxSteps: 1 });
    expect(r.steps[0].changes).toEqual([{ edge: g.edgeAt[c(1, 0) * 6 + 2], value: NO }]);
  });

  it('早すぎる完成の禁止：全マスを通る前に水源と排水口をつながない', () => {
    const b = boardFrom(['S.T', '...']);
    const g = buildGraph(b);
    const r = deduce(g, { rules: ['early-finish'], maxSteps: 1 });
    expect(r.steps).toHaveLength(0); // 断片がまだない
    const init = new Uint8Array(g.E);
    init[g.edgeAt[b.source * 6 + 0]] = YES; // S-(1,0)
    const r2 = deduce(g, { initial: init, rules: ['early-finish'], maxSteps: 1 });
    expect(r2.steps[0].changes).toEqual([{ edge: g.edgeAt[b.cellAt(1, 0, 0) * 6 + 0], value: NO }]);
  });

  it('孤立の禁止：橋になっている接続は確定する', () => {
    const { r } = run(['S..#', '...T', '#..#'].map((s) => s), ['bridge']);
    expect(r.steps.length).toBeGreaterThan(0);
    expect(r.steps.every((s) => s.rule === 'bridge')).toBe(true);
  });

  it('領域の出入り：端点を含まない領域へは偶数回出入りする', () => {
    // 右側の 2x2 領域へは上下2本の通路しかない → 両方使う（橋ではないが2辺カット）
    const { r } = run(['S.....', '..##..', '.T....'], ['region-count']);
    expect(r.steps.length).toBeGreaterThan(0);
    for (const s of r.steps) expect(s.rule).toBe('region-count');
  });

  it('各推論ルールの結論は唯一解と矛盾しない（妥当性）', () => {
    const rng = createRng('deduction-sound');
    const used = new Set<string>();
    let solvedCount = 0;
    for (let i = 0; i < 300; i++) {
      const b = randomBoard(rng, 6, rng() < 0.25 ? 2 : 1, 0.12);
      if (!b) continue;
      const g = buildGraph(b);
      const sol = solve(g);
      if (sol.status !== 'unique') continue;
      const edges = pathToEdges(g, sol.solutions[0]);
      const r = deduce(g);
      expect(r.status).not.toBe('contradiction');
      for (const s of r.steps) {
        used.add(s.rule);
        for (const c of s.changes) expect(c.value === YES).toBe(edges.has(c.edge));
      }
      // 推論で解けた場合、その解は Solver の解と一致する
      if (r.status === 'solved') {
        solvedCount++;
        for (let e = 0; e < g.E; e++) expect(r.state[e] === YES).toBe(edges.has(e));
      }
    }
    expect(solvedCount).toBeGreaterThan(20);
    expect(used.has('forced')).toBe(true);
    expect(used.has('saturated')).toBe(true);
  });

  it('解なしの盤面では矛盾を検出する', () => {
    const { r } = run(['.#.', 'S.T', '#.#']);
    expect(r.status).toBe('contradiction');
  });

  it('全ルールに名前と説明がある', () => {
    for (const info of Object.values(RULES)) {
      expect(info.name.length).toBeGreaterThan(0);
      expect(info.description.length).toBeGreaterThan(0);
    }
  });
});

describe('Generator', () => {
  it('同じシードからは同じ問題を生成する', () => {
    const a = generate({ width: 5, height: 5, seed: 'repro' });
    const b = generate({ width: 5, height: 5, seed: 'repro' });
    const c = generate({ width: 5, height: 5, seed: 'other' });
    expect(a).not.toBeNull();
    expect(JSON.stringify(a!.puzzle)).toBe(JSON.stringify(b!.puzzle));
    const shape = (x: typeof a) => JSON.stringify([x!.puzzle.cells, x!.puzzle.source, x!.puzzle.drain]);
    expect(shape(a)).not.toBe(shape(c));
  });

  it('生成した問題は唯一解を持ち、論理的推論で解ける（2D・3D）', () => {
    for (const [w, h, d, seed] of [
      [5, 5, 1, 'a'],
      [6, 6, 1, 'b'],
      [7, 5, 1, 'c'],
      [3, 3, 3, 'd'],
      [4, 3, 2, 'e'],
    ] as const) {
      const r = generate({ width: w, height: h, depth: d, seed });
      expect(r).not.toBeNull();
      const b = new Board(r!.puzzle);
      const g = buildGraph(b);
      expect(solve(g).status).toBe('unique');
      const ded = deduce(g);
      expect(ded.status).toBe('solved');
      expect(rateDifficulty(ded.steps).level).toBe(r!.puzzle.difficulty!.level);
      // 正解経路を盤面に敷くとクリア判定を満たす
      const path = r!.solution.map(([x, y, z]) => b.cellAt(x, y, z));
      expect(analyze(b, pipesFromPath(b, path)).cleared).toBe(true);
    }
  });

  it('問題データの形式', () => {
    const r = generate({ width: 4, height: 4, depth: 2, seed: 'fmt' })!;
    const p = r.puzzle;
    expect(p.version).toBe(1);
    // 盤面 4×4 の外周に水源・排水口用の余白1マス
    expect(p.size).toEqual({ width: 6, height: 6, depth: 2 });
    expect(p.pad).toBe(1);
    expect(p.seed).toBe('fmt');
    // 水源・排水口は余白に、それ以外のマスは盤面の内側にある
    const b = new Board(p);
    for (const t of [p.source, p.drain]) expect(b.inCore(t[0], t[1])).toBe(false);
    for (const c of p.cells) if (c !== p.source && c !== p.drain) expect(b.inCore(c[0], c[1])).toBe(true);
    expect(puzzleFrom(['S.T']).cells).toHaveLength(3);
  });
});
