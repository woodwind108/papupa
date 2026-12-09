import type { DifficultyInfo } from '../core/puzzle';
import { RULES, type RuleId, type Step } from './deduction';

export const LEVEL_LABELS = ['', '入門', '初級', '中級', '上級', '難問'];

/**
 * 推論の記録から難易度を評価する。盤面サイズとは独立した指標。
 *  - 必要となった推論ルールの種類と適用回数
 *  - 大域的な推論（孤立・領域）の適用回数
 *  - 推論の連鎖の深さ
 * プレイヤーの解答時間や操作回数は使わない。
 */
export function rateDifficulty(steps: readonly Step[]): DifficultyInfo {
  const rules: Record<string, number> = {};
  let score = 0;
  let depth = 0;
  for (const s of steps) {
    rules[s.rule] = (rules[s.rule] ?? 0) + 1;
    score += RULES[s.rule].weight;
    depth = Math.max(depth, s.depth);
  }
  const count = (ids: RuleId[]) => ids.reduce((a, id) => a + (rules[id] ?? 0), 0);
  const global = count(['bridge', 'region-count', 'region-parity']);
  const lineRules = count(['no-loop', 'early-finish']);

  // 段階分けは生成結果の分布を見て決めたもの（scripts/generate-pack.ts の集計を参照）
  //  1 入門：局所的な推論（接続数）と、ごく少数の閉路の推論で解ける
  //  2 初級：流路の断片を意識した推論（閉路・早すぎる完成）が多く必要
  //  3 中級：盤面全体の構造（領域・孤立）を使う推論が1回必要
  //  4 上級：盤面全体の構造を使う推論が2〜3回必要
  //  5 難問：盤面全体の構造を使う推論が4回以上必要
  let level: number;
  if (global === 0) level = lineRules <= 2 ? 1 : 2;
  else if (global === 1) level = 3;
  else if (global <= 3) level = 4;
  else level = 5;

  return { level, label: LEVEL_LABELS[level], score: Math.round(score * 10) / 10, rules, depth };
}
