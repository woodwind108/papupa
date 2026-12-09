import { DIR_VEC } from '../core/dirs';
import { type PipeMask, pipeDirs } from '../core/pipe';

/**
 * 部品棚用のパイプ（2D）。盤面と同じ描き方：正面から見たマスに、輪郭線で描いた管。
 * 層をまたぐ開口は ⊙（上の層へ）・⊗（下の層へ）で表す。
 */
export function PipeIcon({ mask }: { mask: PipeMask }) {
  const dirs = pipeDirs(mask);
  const inPlane = dirs.filter((d) => d < 4);
  const up = dirs.includes(4);
  const down = dirs.includes(5);
  const c = 16;
  const pt = (d: number) => [c + DIR_VEC[d][0] * 16, c + DIR_VEC[d][1] * 16];
  let path = '';
  if (inPlane.length === 2) {
    const [a, b] = inPlane;
    const [ax, ay] = pt(a);
    const [bx, by] = pt(b);
    if ((a ^ 1) === b) path = `M${ax} ${ay}L${bx} ${by}`;
    else {
      const ox = c + (DIR_VEC[a][0] + DIR_VEC[b][0]) * 16;
      const oy = c + (DIR_VEC[a][1] + DIR_VEC[b][1]) * 16;
      const cross = (ax - ox) * (by - oy) - (ay - oy) * (bx - ox);
      path = `M${ax} ${ay}A16 16 0 0 ${cross > 0 ? 1 : 0} ${bx} ${by}`;
    }
  } else if (inPlane.length === 1) {
    const [ex, ey] = pt(inPlane[0]);
    path = `M${c} ${c}L${ex} ${ey}`;
  }
  return (
    <svg viewBox="-2 -2 36 36" className="pipe-img" aria-hidden>
      <rect x="0" y="0" width="32" height="32" rx="2" className="pi-tile" />
      {path && <path d={path} className="pi-casing" />}
      {path && <path d={path} className="pi-body" />}
      {(up || down) && <circle cx={c} cy={c} r={6.5} className="pi-ring" />}
      {up && <circle cx={c} cy={c} r={2.2} className="pi-dot" />}
      {down && <path d={`M${c - 3.5} ${c - 3.5}L${c + 3.5} ${c + 3.5}M${c + 3.5} ${c - 3.5}L${c - 3.5} ${c + 3.5}`} className="pi-cross" />}
    </svg>
  );
}
