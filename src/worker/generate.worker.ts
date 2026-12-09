/// <reference lib="webworker" />
import { generate, type GenerateOptions } from '../logic/generator';

export interface GenerateRequest {
  id: number;
  options: Omit<GenerateOptions, 'onProgress' | 'stats'>;
  /** 条件に合わなかったときに派生シードで試す回数（再現性のため派生シードは決定的） */
  attempts: number;
}

export type GenerateMessage =
  | { type: 'progress'; id: number; progress: number }
  | { type: 'done'; id: number; puzzle: import('../core/puzzle').PuzzleData | null };

// 問題生成・検証は UI スレッドをブロックしないよう Worker で実行する
self.onmessage = (e: MessageEvent<GenerateRequest>) => {
  const { id, options, attempts } = e.data;
  let last = 0;
  const post = (m: GenerateMessage) => (self as unknown as Worker).postMessage(m);
  for (let a = 0; a < attempts; a++) {
    const result = generate({
      ...options,
      seed: a === 0 ? options.seed : `${options.seed}#${a}`,
      onProgress: (p) => {
        const now = Date.now();
        if (now - last < 100) return;
        last = now;
        post({ type: 'progress', id, progress: Math.min((a + p) / 3, 0.97) });
      },
    });
    if (result) {
      post({ type: 'done', id, puzzle: result.puzzle });
      return;
    }
  }
  post({ type: 'done', id, puzzle: null });
};
