import { type Dir } from './dirs';
import { makePipe, pipeDirs } from './pipe';
import { type Board, PUZZLE_FORMAT_VERSION, type PuzzleData, type Vec3, validatePuzzle } from './puzzle';
import type { History, MarkValue, Marks, Snapshot } from './history';
import { edgeCells, edgeId } from './edit';

export function puzzleToJSON(p: PuzzleData): string {
  return JSON.stringify(p);
}

export function puzzleFromJSON(text: string): PuzzleData {
  const raw = JSON.parse(text);
  const p: PuzzleData = {
    version: raw.version,
    id: String(raw.id),
    size: { width: raw.size?.width, height: raw.size?.height, depth: raw.size?.depth ?? 1 },
    cells: (raw.cells ?? []).map((c: number[]) => [c[0], c[1], c[2] ?? 0] as Vec3),
    source: [raw.source[0], raw.source[1], raw.source[2] ?? 0],
    drain: [raw.drain[0], raw.drain[1], raw.drain[2] ?? 0],
  };
  if (raw.seed !== undefined) p.seed = String(raw.seed);
  if (raw.difficulty) p.difficulty = raw.difficulty;
  if (raw.pad) p.pad = Number(raw.pad);
  const errors = validatePuzzle(p);
  if (errors.length) throw new Error(errors.join('; '));
  return p;
}

/** プレイ状態の保存形式。座標キーで持つので、マス番号の振り方に依存しない */
export interface PlayStateJSON {
  version: number;
  puzzleId: string;
  pipes: Record<string, Dir[]>;
  marks: [string, Dir, MarkValue][];
  history?: { past: SnapshotJSON[]; future: SnapshotJSON[] };
  cleared: boolean;
}

interface SnapshotJSON {
  pipes: Record<string, Dir[]>;
  marks: [string, Dir, MarkValue][];
}

function snapshotToJSON(board: Board, s: Snapshot): SnapshotJSON {
  const pipes: Record<string, Dir[]> = {};
  s.pipes.forEach((m, i) => {
    if (m) pipes[board.cells[i].join(',')] = pipeDirs(m);
  });
  const marks: [string, Dir, MarkValue][] = [];
  for (const [k, v] of Object.entries(s.marks)) {
    const [i, , d] = edgeCells(board, +k);
    marks.push([board.cells[i].join(','), d, v]);
  }
  return { pipes, marks };
}

function snapshotFromJSON(board: Board, s: SnapshotJSON): Snapshot {
  const pipes = new Array(board.N).fill(0);
  for (const [k, dirs] of Object.entries(s.pipes ?? {})) {
    const [x, y, z] = k.split(',').map(Number);
    const i = board.cellAt(x, y, z);
    // 口は2つ（完成したパイプ）か1つ（線を引きかけの端）
    if (!board.isPlaceable(i) || !Array.isArray(dirs) || dirs.length < 1 || dirs.length > 2) continue;
    if (!dirs.every((d) => board.dirs.includes(d))) continue;
    pipes[i] = dirs.length === 2 ? makePipe(dirs[0], dirs[1]) : 1 << dirs[0];
  }
  const marks: Record<number, MarkValue> = {};
  for (const [k, d, v] of s.marks ?? []) {
    const [x, y, z] = k.split(',').map(Number);
    const i = board.cellAt(x, y, z);
    if (i < 0 || board.neighbor(i, d) < 0 || (v !== 1 && v !== 2)) continue;
    marks[edgeId(board, i, d)] = v;
  }
  return { pipes, marks };
}

export function playStateToJSON(board: Board, h: History, cleared: boolean, keepHistory = 100): PlayStateJSON {
  const now = snapshotToJSON(board, h.present);
  return {
    version: 1,
    puzzleId: board.data.id,
    pipes: now.pipes,
    marks: now.marks,
    history: {
      past: h.past.slice(-keepHistory).map((s) => snapshotToJSON(board, s)),
      future: h.future.slice(0, keepHistory).map((s) => snapshotToJSON(board, s)),
    },
    cleared,
  };
}

export function playStateFromJSON(board: Board, json: PlayStateJSON): { history: History; cleared: boolean } {
  if (json.puzzleId !== board.data.id) throw new Error('puzzle id mismatch');
  const present = snapshotFromJSON(board, json);
  return {
    history: {
      past: (json.history?.past ?? []).map((s) => snapshotFromJSON(board, s)),
      present,
      future: (json.history?.future ?? []).map((s) => snapshotFromJSON(board, s)),
    },
    cleared: !!json.cleared,
  };
}

export type { Marks };
export { PUZZLE_FORMAT_VERSION };
