import { type Dir, DIRS, DIRS_2D, DIR_VEC } from './dirs';

export type Vec3 = [number, number, number];

export const PUZZLE_FORMAT_VERSION = 1;

export interface DifficultyInfo {
  /** 1〜5 の難易度レベル（問題選択用の情報） */
  level: number;
  label: string;
  /** 内部指標（推論の重み付け合計） */
  score: number;
  /** 使用した推論ルールごとの適用回数 */
  rules: Record<string, number>;
  /** 推論の連鎖の深さ */
  depth: number;
}

/**
 * 問題データ（JSON シリアライズ可能）。
 * cells は流路が通過すべき全マス（水源・排水口を含む）。それ以外は配置不可能マス。
 * pad = 1 のとき、size の外周1マスは盤面の外（水源・排水口だけが置かれる場所）で、
 * 盤面はその内側。盤面内の配置不可能マスは「ふさがったマス（ブロック）」として表示する。
 */
export interface PuzzleData {
  version: number;
  id: string;
  size: { width: number; height: number; depth: number };
  cells: Vec3[];
  source: Vec3;
  drain: Vec3;
  seed?: string;
  difficulty?: DifficultyInfo;
  /** 盤面の外側の余白の幅（0 または 1）。1 なら水源・排水口は盤面の外 */
  pad?: number;
}

/** 問題データから構築する不変の盤面。マスは cells の順に 0..N-1 の番号を持つ。 */
export class Board {
  readonly data: PuzzleData;
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  readonly N: number;
  readonly cells: readonly Vec3[];
  readonly source: number;
  readonly drain: number;
  readonly is2D: boolean;
  /** 盤面の外側の余白の幅（x・y 方向） */
  readonly pad: number;
  readonly dirs: readonly Dir[];
  private readonly lookup: Int32Array;
  /** neighbors[i*6+d] = 隣接マス番号 / -1 */
  readonly neighbors: Int32Array;

  constructor(data: PuzzleData) {
    const errors = validatePuzzle(data);
    if (errors.length) throw new Error('invalid puzzle: ' + errors.join('; '));
    this.data = data;
    this.width = data.size.width;
    this.height = data.size.height;
    this.depth = data.size.depth;
    this.is2D = this.depth === 1;
    this.pad = data.pad ?? 0;
    this.dirs = this.is2D ? DIRS_2D : DIRS;
    this.cells = data.cells;
    this.N = data.cells.length;
    this.lookup = new Int32Array(this.width * this.height * this.depth).fill(-1);
    data.cells.forEach(([x, y, z], i) => (this.lookup[this.key(x, y, z)] = i));
    this.source = this.cellAt(...data.source);
    this.drain = this.cellAt(...data.drain);
    this.neighbors = new Int32Array(this.N * 6).fill(-1);
    for (let i = 0; i < this.N; i++) {
      const [x, y, z] = this.cells[i];
      for (const d of DIRS) {
        const [dx, dy, dz] = DIR_VEC[d];
        this.neighbors[i * 6 + d] = this.cellAt(x + dx, y + dy, z + dz);
      }
    }
  }

  private key(x: number, y: number, z: number): number {
    return x + this.width * (y + this.height * z);
  }

  inBounds(x: number, y: number, z: number): boolean {
    return x >= 0 && y >= 0 && z >= 0 && x < this.width && y < this.height && z < this.depth;
  }

  /** 座標のマス番号。配置不可能マス・盤外は -1 */
  cellAt(x: number, y: number, z: number): number {
    if (!this.inBounds(x, y, z)) return -1;
    return this.lookup[this.key(x, y, z)];
  }

  /** 盤面の内側（余白でない）座標か */
  inCore(x: number, y: number): boolean {
    const p = this.pad;
    return x >= p && y >= p && x < this.width - p && y < this.height - p;
  }

  /** 盤面（余白を除く）の大きさ */
  get coreWidth(): number {
    return this.width - 2 * this.pad;
  }
  get coreHeight(): number {
    return this.height - 2 * this.pad;
  }

  neighbor(i: number, d: Dir): number {
    return this.neighbors[i * 6 + d];
  }

  isTerminal(i: number): boolean {
    return i === this.source || i === this.drain;
  }

  /** パイプを置けるマスか（水源・排水口以外の通過マス） */
  isPlaceable(i: number): boolean {
    return i >= 0 && i < this.N && !this.isTerminal(i);
  }

  /** 2マス間の方向（隣接していなければ -1） */
  dirBetween(a: number, b: number): Dir | -1 {
    for (const d of this.dirs) if (this.neighbor(a, d) === b) return d;
    return -1;
  }

  /** 市松模様の色（二部グラフの色） */
  color(i: number): 0 | 1 {
    const [x, y, z] = this.cells[i];
    return ((x + y + z) & 1) as 0 | 1;
  }
}

export function sameVec(a: Vec3, b: Vec3): boolean {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
}

/** 問題データの妥当性検査。エラーメッセージの配列を返す（空なら妥当）。 */
export function validatePuzzle(p: PuzzleData): string[] {
  const errors: string[] = [];
  if (p.version !== PUZZLE_FORMAT_VERSION) errors.push(`unsupported version ${p.version}`);
  const { width, height, depth } = p.size ?? {};
  if (![width, height, depth].every((v) => Number.isInteger(v) && v >= 1 && v <= 64))
    errors.push('bad size');
  if (errors.length) return errors;
  const seen = new Set<string>();
  for (const c of p.cells) {
    const [x, y, z] = c;
    if (![x, y, z].every(Number.isInteger) || x < 0 || y < 0 || z < 0 || x >= width || y >= height || z >= depth)
      errors.push(`cell out of bounds: ${c}`);
    const k = c.join(',');
    if (seen.has(k)) errors.push(`duplicate cell: ${k}`);
    seen.add(k);
  }
  if (p.cells.length < 3) errors.push('too few cells');
  if (!seen.has(p.source.join(','))) errors.push('source is not a cell');
  if (!seen.has(p.drain.join(','))) errors.push('drain is not a cell');
  if (sameVec(p.source, p.drain)) errors.push('source and drain must differ');
  if (errors.length) return errors;
  // 連結性
  const stack = [p.cells[0].join(',')];
  const reached = new Set(stack);
  while (stack.length) {
    const [x, y, z] = stack.pop()!.split(',').map(Number);
    for (const [dx, dy, dz] of DIR_VEC) {
      const k = `${x + dx},${y + dy},${z + dz}`;
      if (seen.has(k) && !reached.has(k)) {
        reached.add(k);
        stack.push(k);
      }
    }
  }
  if (reached.size !== seen.size) errors.push('cells are not connected');
  return errors;
}
