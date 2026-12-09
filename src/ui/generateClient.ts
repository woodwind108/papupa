import type { PuzzleData } from '../core/puzzle';
import type { GenerateMessage, GenerateRequest } from '../worker/generate.worker';
import { MAX_2D, MAX_3D, MAX_3D_DEPTH } from '../logic/generator';

/** 難易度の選択肢（0 = おまかせ） */
export const DIFFICULTIES = [
  { label: 'おまかせ', min: 1, max: 5 },
  { label: 'やさしい', min: 1, max: 2 },
  { label: 'ふつう', min: 3, max: 3 },
  { label: 'むずかしい', min: 4, max: 5 },
] as const;

export interface GenParams {
  width: number;
  height: number;
  depth: number;
  /** DIFFICULTIES の添字 */
  level: number;
  seed: string;
}

export const SIZE_PRESETS = {
  '2d': [
    { label: '小', w: 5, h: 5, d: 1 },
    { label: '中', w: 8, h: 8, d: 1 },
    { label: '大', w: 11, h: 11, d: 1 },
    { label: '特大', w: 14, h: 14, d: 1 },
  ],
  '3d': [
    { label: '小', w: 4, h: 4, d: 2 },
    { label: '中', w: 6, h: 6, d: 2 },
    { label: '大', w: 8, h: 8, d: 2 },
    { label: '特大', w: 10, h: 10, d: 2 },
  ],
} as const;

export function clampParams(p: GenParams): GenParams {
  const is3D = p.depth > 1;
  const max = is3D ? MAX_3D : MAX_2D;
  const min = is3D ? 2 : 3;
  const c = (v: number, lo: number, hi: number) => Math.min(Math.max(Math.round(v) || lo, lo), hi);
  return {
    width: c(p.width, min, max),
    height: c(p.height, min, max),
    depth: is3D ? c(p.depth, 2, MAX_3D_DEPTH) : 1,
    level: c(p.level, 0, DIFFICULTIES.length - 1),
    seed: p.seed.trim().slice(0, 40) || randomSeed(),
  };
}

export function randomSeed(): string {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  let s = '';
  for (let i = 0; i < 6; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
}

export function paramsId(p: GenParams): string {
  return `gen-${p.width}x${p.height}x${p.depth}-L${p.level}-${p.seed}`;
}

/** 共有用のハッシュ表現（同じシードから同じ問題が再現される） */
export function paramsToHash(p: GenParams): string {
  return `#g=${p.width}.${p.height}.${p.depth}.${p.level}.${encodeURIComponent(p.seed)}`;
}

export function paramsFromHash(hash: string): GenParams | null {
  const m = /^#g=(\d+)\.(\d+)\.(\d+)\.(\d)\.(.+)$/.exec(hash);
  if (!m) return null;
  return clampParams({ width: +m[1], height: +m[2], depth: +m[3], level: +m[4], seed: decodeURIComponent(m[5]) });
}

let nextId = 1;

export interface GenJob {
  promise: Promise<PuzzleData | null>;
  cancel(): void;
}

export function startGeneration(params: GenParams, onProgress: (p: number) => void): GenJob {
  const worker = new Worker(new URL('../worker/generate.worker.ts', import.meta.url), { type: 'module' });
  const id = nextId++;
  let settle: (v: PuzzleData | null) => void = () => {};
  const promise = new Promise<PuzzleData | null>((resolve, reject) => {
    settle = resolve;
    worker.onerror = (e) => {
      worker.terminate();
      reject(new Error(e.message));
    };
  });
  worker.onmessage = (e: MessageEvent<GenerateMessage>) => {
    const msg = e.data;
    if (msg.id !== id) return;
    if (msg.type === 'progress') onProgress(msg.progress);
    else {
      worker.terminate();
      settle(msg.puzzle ? { ...msg.puzzle, id: paramsId(params) } : null);
    }
  };
  const diff = DIFFICULTIES[params.level] ?? DIFFICULTIES[0];
  const req: GenerateRequest = {
    id,
    attempts: 12,
    options: {
      width: params.width,
      height: params.height,
      depth: params.depth,
      seed: params.seed,
      minLevel: diff.min,
      maxLevel: diff.max,
    },
  };
  worker.postMessage(req);
  return {
    promise,
    cancel() {
      worker.terminate();
      settle(null);
    },
  };
}
