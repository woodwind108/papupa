import { DIR_VEC } from '../core/dirs';
import { Board, type DifficultyInfo, PUZZLE_FORMAT_VERSION, type PuzzleData, type Vec3 } from '../core/puzzle';
import { buildGraph } from './graph';
import { solve } from './solver';
import { deduce, UNKNOWN } from './deduction';
import { rateDifficulty } from './difficulty';
import { createRng, type Rng } from './rng';

export interface GenerateOptions {
  width: number;
  height: number;
  depth?: number;
  seed: string;
  /** 山登りの反復回数 */
  iterations?: number;
  /** 配置不可能マスの割合の上限 */
  maxHoleRatio?: number;
  /** Solver の探索ノード上限（超えたら唯一解とみなさない） */
  nodeLimit?: number;
  /** 条件を満たす問題が得られなかったときの再試行回数（シードから決定的に派生） */
  restarts?: number;
  /** 狙う難易度の範囲 */
  minLevel?: number;
  maxLevel?: number;
  /** これより多いマス数の盤面は推論エンジン主体で評価する（調整用） */
  largeBoard?: number;
  /** 経過報告（0〜1） */
  onProgress?: (progress: number, best: DifficultyInfo | null) => void;
  /** 調整用の集計（評価結果の内訳） */
  stats?: Record<string, number>;
}

export interface GenerateResult {
  puzzle: PuzzleData;
  solution: Vec3[];
  iterations: number;
}

export const MAX_2D = 14;
/** 3D は2層まで。そのぶん縦横を広げられる */
export const MAX_3D = 10;
export const MAX_3D_DEPTH = 2;
const LARGE_BOARD = 144;
const EXTRA_AFTER_FOUND = 150;


/**
 * 問題生成。
 *
 * 1. 盤面全体を通る正解経路をランダムに作る（直方体全体のハミルトン路）
 * 2. 「解の経路を保ったまま盤面形状を変える」操作を繰り返す（焼きなまし）
 *    - 端点の延長・短縮、経路の端の付け替え（backbite）
 *    - 経路上の U 字の迂回部分を塞ぐ／開く
 *    これにより常に少なくとも1つの解が存在する
 * 3. Solver で解の数を数え、唯一解に近づける。唯一解になったら
 *    Deduction Engine で論理的に解けるかを検証し、推論が難しくなる方向へ進める
 * 4. 唯一解かつ論理的に解ける盤面のうち、指定難易度に合うものを採用する
 *
 * 同じオプション・シードからは常に同じ問題が得られる。
 */
function generateOnce(opts: GenerateOptions, attemptSeed: string): GenerateResult | null {
  const W = opts.width;
  const H = opts.height;
  const D = opts.depth ?? 1;
  const total = W * H * D;
  const rng = createRng(`${W}x${H}x${D}:${attemptSeed}`);
  const iterations = opts.iterations ?? Math.round(300 + Math.min(total, 150) * 12);
  const maxHole = opts.maxHoleRatio ?? (D > 1 ? (total <= 36 ? 0.4 : 0.5) : 0.3);
  const minCells = Math.max(6, Math.ceil(total * (1 - maxHole)));
  const nodeLimit = opts.nodeLimit ?? 60_000;
  const minLevel = opts.minLevel ?? 1;
  const maxLevel = opts.maxLevel ?? 5;
  const CAP = 10;
  /** これより大きい盤面は推論エンジン主体で評価する */
  const large = total > (opts.largeBoard ?? LARGE_BOARD);

  const idx = (x: number, y: number, z: number) => x + W * (y + H * z);
  const coord = (i: number): Vec3 => [i % W, Math.floor(i / W) % H, Math.floor(i / (W * H))];
  const nbrs: number[][] = [];
  for (let i = 0; i < total; i++) {
    const [x, y, z] = coord(i);
    const out: number[] = [];
    for (const [dx, dy, dz] of DIR_VEC) {
      const nx = x + dx;
      const ny = y + dy;
      const nz = z + dz;
      if (nx >= 0 && ny >= 0 && nz >= 0 && nx < W && ny < H && nz < D) out.push(idx(nx, ny, nz));
    }
    nbrs.push(out);
  }
  const adjacent = (a: number, b: number) => nbrs[a].includes(b);

  // 水源・排水口は盤面の外（外周1マスの余白）に置く。
  // 経路の両端は盤面の縁のマスで、そこから外へ水が出入りする。
  // 問題データは余白込みの (W+2)×(H+2)×D の格子で持ち、余白には水源・排水口だけを置く。
  const PW = W + 2;
  const PH = H + 2;
  const padded = (c: number): Vec3 => {
    const [x, y, z] = coord(c);
    return [x + 1, y + 1, z];
  };
  /** 縁のマス c の外側の余白の座標（縁でなければ null）。角は x 方向を優先 */
  const outside = (c: number): Vec3 | null => {
    const [x, y, z] = padded(c);
    if (x === 1) return [0, y, z];
    if (x === W) return [W + 1, y, z];
    if (y === 1) return [x, 0, z];
    if (y === H) return [x, H + 1, z];
    return null;
  };
  const endsOnEdge = (p: number[]) => outside(p[0]) !== null && outside(p[p.length - 1]) !== null;

  let path = initialPath(rng, W, H, D, idx, nbrs, endsOnEdge);
  let open: Uint8Array = new Uint8Array(total);
  for (const c of path) open[c] = 1;

  interface Eval {
    energy: number;
    solved: boolean;
    difficulty: DifficultyInfo | null;
  }
  const toPuzzle = (p: number[], o: Uint8Array, id: string): PuzzleData => {
    const cells: Vec3[] = [];
    for (let i = 0; i < total; i++) if (o[i]) cells.push(padded(i));
    const source = outside(p[0])!;
    const drain = outside(p[p.length - 1])!;
    cells.push(source, drain);
    return { version: PUZZLE_FORMAT_VERSION, id, size: { width: PW, height: PH, depth: D }, cells, source, drain, pad: 1 };
  };
  /**
   * 両端が盤面の縁にない途中の状態は、水源・排水口を盤面の中に置いた形で代わりに評価し、縁から外れているぶんだけ減点する。
   * こうすると経路の形を自由に変えながら探せる（縁にない状態は問題として採用しない）
   */
  const evaluate = (p: number[], o: Uint8Array): Eval => {
    const onEdge = endsOnEdge(p);
    const e = evaluateBoard(p, o, onEdge);
    if (onEdge) return e;
    const off = (outside(p[0]) ? 0 : 1) + (outside(p[p.length - 1]) ? 0 : 1);
    return { energy: e.energy + off * 4, solved: false, difficulty: e.difficulty };
  };
  const evaluateBoard = (p: number[], o: Uint8Array, onEdge: boolean): Eval => {
    const cells: Vec3[] = [];
    for (let i = 0; i < total; i++) if (o[i]) cells.push(coord(i));
    const board = new Board(
      onEdge
        ? toPuzzle(p, o, 'gen')
        : {
            version: PUZZLE_FORMAT_VERSION,
            id: 'gen',
            size: { width: W, height: H, depth: D },
            cells,
            source: coord(p[0]),
            drain: coord(p[p.length - 1]),
          },
    );
    const g = buildGraph(board);
    // 外周の行・列が丸ごと欠けた盤面は避ける
    const spanPenalty0 = [W, H, D].reduce((acc, size, axis) => {
      const used = new Set(cells.map((c) => c[axis]));
      return acc + (size - used.size) * 3;
    }, 0);
    if (large) {
      // 大きな盤面：解の数え上げは重いので、推論エンジンを先に使う。
      // 推論規則はどれも正しいので、推論だけで解き切れればその時点で唯一解かつ論理的に解ける。
      // 解き切れないときは、未確定のまま残った接続の割合を「解けなさ」として減らしていく。
      const ded = deduce(g);
      let ratio = 0;
      if (ded.status !== 'solved') {
        let unknown = 0;
        for (let e = 0; e < g.E; e++) if (ded.state[e] === UNKNOWN) unknown++;
        ratio = unknown / g.E;
      }
      if (ded.status !== 'solved') {
        if (opts.stats) opts.stats['ded-' + ded.status] = (opts.stats['ded-' + ded.status] ?? 0) + 1;
        return { energy: 12 + ratio * 60 + spanPenalty0 - ((total - cells.length) / total) * 8, solved: false, difficulty: null };
      }
      const difficulty = rateDifficulty(ded.steps);
      const holePenalty = (total - cells.length) / total;
      return {
        energy: 10 - levelEnergy(difficulty, cells.length) + spanPenalty0 + holePenalty,
        solved: spanPenalty0 === 0,
        difficulty,
      };
    }
    const res = solve(g, { maxSolutions: CAP, nodeLimit });
    const count = res.status === 'timeout' ? CAP + 2 : res.solutions.length;
    if (opts.stats) opts.stats[res.status] = (opts.stats[res.status] ?? 0) + 1;
    const spanPenalty = spanPenalty0;
    const holePenalty = (total - cells.length) / total;
    // 解が複数ある間は、解の数を減らし、配置不可能マスを増やす（制約を強める）方向へ進める
    if (count !== 1) return { energy: 20 + count * 3 + spanPenalty - holePenalty * 8, solved: false, difficulty: null };
    const ded = deduce(g);
    if (opts.stats) opts.stats['ded-' + ded.status] = (opts.stats['ded-' + ded.status] ?? 0) + 1;
    if (ded.status !== 'solved') return { energy: 12 + spanPenalty, solved: false, difficulty: null };
    const difficulty = rateDifficulty(ded.steps);
    return {
      energy: 10 - levelEnergy(difficulty, cells.length) + spanPenalty + holePenalty,
      solved: spanPenalty === 0,
      difficulty,
    };
  };

  /**
   * 難易度の良さ（大きいほど良い）。範囲内なら難しいほど良い。
   * 範囲より易しい・難しいときは、範囲に近づく向きへ進める（「やさしい」を狙うときに難しい側へ流れないように）
   */
  function levelEnergy(d: DifficultyInfo, n: number): number {
    const score = Math.min(d.score / Math.sqrt(n), 8);
    if (d.level < minLevel) return score - (minLevel - d.level) * 2;
    if (d.level > maxLevel) return 8 - score - (d.level - maxLevel) * 2;
    return score;
  }

  let cur = evaluate(path, open);
  let best: { path: number[]; open: Uint8Array; difficulty: DifficultyInfo; fit: number } | null = null;
  const consider = (p: number[], o: Uint8Array, e: Eval) => {
    if (!e.solved || !e.difficulty) return;
    const lv = e.difficulty.level;
    // 指定範囲内なら難しいほど良い。範囲外は大きく減点
    const fit = (lv >= minLevel && lv <= maxLevel ? 100 : -Math.abs(lv - (lv < minLevel ? minLevel : maxLevel)) * 50) +
      e.difficulty.score / Math.sqrt(p.length);
    if (!best || fit > best.fit) best = { path: p.slice(), open: o.slice(), difficulty: e.difficulty, fit };
  };
  consider(path, open, cur);

  let firstFound = -1;
  for (let it = 0; it < iterations; it++) {
    if (opts.onProgress && it % 20 === 0) opts.onProgress(it / iterations, best ? (best as { difficulty: DifficultyInfo }).difficulty : null);
    const cand = mutate(rng, path, open, nbrs, adjacent, minCells, total);
    if (!cand) continue;
    const e = evaluate(cand.path, cand.open);
    const temp = 1.5 * (1 - it / iterations) + 0.05;
    if (e.energy <= cur.energy || rng() < Math.exp((cur.energy - e.energy) / temp)) {
      path = cand.path;
      open = cand.open;
      cur = e;
      consider(path, open, cur);
    }
    // 大きな盤面は評価が重いので、条件に合う問題が見つかったら少しだけ改善を試みて打ち切る
    if (best && firstFound < 0 && (best as { fit: number }).fit >= 100) {
      firstFound = it;
      if (opts.stats) opts.stats.firstFound = it;
    }
    if (large && firstFound >= 0 && it - firstFound > EXTRA_AFTER_FOUND) break;
  }
  opts.onProgress?.(1, best ? (best as { difficulty: DifficultyInfo }).difficulty : null);
  if (!best) return null;
  const b = best as { path: number[]; open: Uint8Array; difficulty: DifficultyInfo };
  if (b.difficulty.level < minLevel || b.difficulty.level > maxLevel) return null;
  const puzzle: PuzzleData = {
    ...toPuzzle(b.path, b.open, `gen-${W}x${H}x${D}-${opts.seed}`),
    seed: opts.seed,
    difficulty: b.difficulty,
  };
  const solution = [puzzle.source, ...b.path.map(padded), puzzle.drain];
  return { puzzle, solution, iterations };
}

export function generate(opts: GenerateOptions): GenerateResult | null {
  const restarts = opts.restarts ?? 4;
  for (let k = 0; k < restarts; k++) {
    const r = generateOnce(opts, k === 0 ? opts.seed : `${opts.seed}#${k}`);
    if (r) return r;
  }
  return null;
}

/** 直方体全体を通るランダムなハミルトン路（蛇行路から backbite を繰り返して攪拌） */
function initialPath(
  rng: Rng,
  W: number,
  H: number,
  D: number,
  idx: (x: number, y: number, z: number) => number,
  nbrs: number[][],
  endsOnEdge: (p: number[]) => boolean,
): number[] {
  const path: number[] = [];
  for (let z = 0; z < D; z++) {
    for (let yy = 0; yy < H; yy++) {
      const y = z % 2 === 0 ? yy : H - 1 - yy;
      for (let xx = 0; xx < W; xx++) {
        const x = (yy + z * H) % 2 === 0 ? xx : W - 1 - xx;
        path.push(idx(x, y, z));
      }
    }
  }
  const total = path.length;
  const pos = new Int32Array(total);
  let p = path;
  const steps = total * 40;
  for (let s = 0; s < steps; s++) p = backbite(rng, p, nbrs, pos) ?? p;
  // 両端が盤面の縁に来るまで続ける（蛇行路の両端は縁なので、だめなら蛇行路に戻す）
  for (let s = 0; s < steps && !endsOnEdge(p); s++) p = backbite(rng, p, nbrs, pos) ?? p;
  return endsOnEdge(p) ? p : path;
}

/** 経路の端 path[0] を、隣接する経路上のマスへつなぎ替える（盤面形状は変わらない） */
function backbite(rng: Rng, path: number[], nbrs: number[][], pos: Int32Array, onMask?: Uint8Array): number[] | null {
  let p = path;
  if (rng() < 0.5) p = p.slice().reverse();
  const head = p[0];
  pos.fill(-1);
  p.forEach((c, i) => (pos[c] = i));
  const cands = nbrs[head].filter((c) => pos[c] > 1 && (!onMask || onMask[c]));
  if (!cands.length) return null;
  const x = cands[rng.int(cands.length)];
  const i = pos[x];
  return [...p.slice(0, i).reverse(), ...p.slice(i)];
}

function mutate(
  rng: Rng,
  path: number[],
  open: Uint8Array,
  nbrs: number[][],
  adjacent: (a: number, b: number) => boolean,
  minCells: number,
  total: number,
): { path: number[]; open: Uint8Array } | null {
  const kind = rng.int(6);
  const o = open.slice();
  let p = rng() < 0.5 ? path : path.slice().reverse();
  switch (kind) {
    case 0: {
      // 端点の付け替え
      const r = backbite(rng, p, nbrs, new Int32Array(total), o);
      return r ? { path: r, open: o } : null;
    }
    case 1: {
      // 端点を延長
      const cands = nbrs[p[0]].filter((c) => !o[c]);
      if (!cands.length) return null;
      const c = cands[rng.int(cands.length)];
      o[c] = 1;
      return { path: [c, ...p], open: o };
    }
    case 2: {
      // 端点を短縮
      if (p.length - 1 < minCells) return null;
      o[p[0]] = 0;
      return { path: p.slice(1), open: o };
    }
    case 3:
    case 4: {
      // U 字の迂回を塞ぐ：a -> a' -> b' -> b で a,b が隣接していれば a',b' を配置不可に
      if (p.length - 2 < minCells) return null;
      const cands: number[] = [];
      for (let i = 0; i + 3 < p.length; i++) if (adjacent(p[i], p[i + 3])) cands.push(i);
      if (!cands.length) return null;
      const i = cands[rng.int(cands.length)];
      o[p[i + 1]] = 0;
      o[p[i + 2]] = 0;
      p = [...p.slice(0, i + 1), ...p.slice(i + 3)];
      return { path: p, open: o };
    }
    default: {
      // U 字の迂回を開く：隣接する a,b の同じ側の2マスが空いていれば経由させる
      const cands: [number, number, number][] = [];
      for (let i = 0; i + 1 < p.length; i++) {
        const a = p[i];
        const b = p[i + 1];
        for (const a2 of nbrs[a]) {
          if (o[a2] || a2 === b) continue;
          const off = a2 - a;
          const b2 = b + off;
          if (b2 >= 0 && b2 < total && !o[b2] && adjacent(b, b2) && adjacent(a2, b2)) cands.push([i, a2, b2]);
        }
      }
      if (!cands.length) return null;
      const [i, a2, b2] = cands[rng.int(cands.length)];
      o[a2] = 1;
      o[b2] = 1;
      return { path: [...p.slice(0, i + 1), a2, b2, ...p.slice(i + 1)], open: o };
    }
  }
}
