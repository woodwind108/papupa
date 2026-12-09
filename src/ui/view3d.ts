/**
 * 3D 盤面の向き。three.js に依存しないので、メイン側（PlayScreen）からも使える。
 *
 * 向きは整数の 3×3 回転行列（行優先の9要素）で持つ。
 * 矢印ボタンは「盤面をその向きに 90° 回す」操作で、画面に対して固定の軸（ワールド軸）まわりに回す。
 *   ← → : 縦軸（Y）まわり。→ で手前の面が右へ（上から見て反時計回り）
 *   ↑ ↓ : 横軸（X）まわり。↑ で手前の面が上へ
 * 立方体の回転なので向きは全部で24通り。
 */
export type Orient = readonly number[];

export const IDENTITY: Orient = [1, 0, 0, 0, 1, 0, 0, 0, 1];

// 列ベクトルに掛ける回転行列
const ROT_Y_POS: Orient = [0, 0, 1, 0, 1, 0, -1, 0, 0]; // Y まわり +90°（+Z → +X）
const ROT_Y_NEG: Orient = [0, 0, -1, 0, 1, 0, 1, 0, 0]; // Y まわり −90°（+Z → −X）
const ROT_X_POS: Orient = [1, 0, 0, 0, 0, -1, 0, 1, 0]; // X まわり +90°（+Z → −Y）
const ROT_X_NEG: Orient = [1, 0, 0, 0, 0, 1, 0, -1, 0]; // X まわり −90°（+Z → +Y）

function mul(a: Orient, b: Orient): Orient {
  const r: number[] = [];
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++) r.push(a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j]);
  return r;
}

export type Turn = 'left' | 'right' | 'up' | 'down';
const ROT: Record<Turn, Orient> = { left: ROT_Y_NEG, right: ROT_Y_POS, up: ROT_X_NEG, down: ROT_X_POS };

/** 盤面をワールド軸まわりに 90° 回した向き */
export function rotate(o: Orient, t: Turn): Orient {
  return mul(ROT[t], o);
}

export function orientKey(o: Orient): string {
  return o.join(',');
}
