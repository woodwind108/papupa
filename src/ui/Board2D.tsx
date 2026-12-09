import { type JSX, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Board } from '../core/puzzle';
import type { Analysis, Pipes } from '../core/analyze';
import type { Marks } from '../core/history';
import { type Dir, DIR_VEC, opposite } from '../core/dirs';
import { pipeDirs } from '../core/pipe';
import { edgeCells, edgeId } from '../core/edit';
import type { HintView } from './hint';
import type { PipeMask } from '../core/pipe';

/** place = 選んだ形を置く／置いたパイプは回転、erase = 撤去、mark = 推論用の印 */
export type Tool = 'place' | 'erase' | 'mark';
export interface ViewCommand {
  type: 'fit' | 'in' | 'out';
  n: number;
}

interface Props {
  board: Board;
  pipes: Pipes;
  analysis: Analysis;
  marks: Marks;
  /** 表示する層（2D は 0） */
  layer?: number;
  tool: Tool;
  hint: HintView | null;
  cleared: boolean;
  checker: boolean;
  /** 拡大縮小・移動を許可する */
  pannable?: boolean;
  view?: ViewCommand;
  compact?: boolean;
  active?: boolean;
  /** 空きマスにカーソルを重ねたときに薄く表示する形 */
  ghost?: PipeMask | null;
  /** 盤面を操作できない（水が流れている間など） */
  locked?: boolean;
  onTap(cell: number): void;
  /** 右クリック・長押しでの撤去 */
  onRemove(cell: number): void;
  onMark(edge: number): void;
  /** ドラッグで線を引く（ぱずぷれ風）。erase = 消すだけのなぞり */
  onStrokeStart?(erase: boolean): void;
  /** なぞった経路（隣接するマスの列） */
  onStroke?(path: readonly number[]): void;
  onStrokeEnd?(): void;
  onHover?(cell: number): void;
  onActivate?(): void;
}

interface View {
  s: number;
  tx: number;
  ty: number;
}

type Gesture =
  | { kind: 'none' }
  | { kind: 'pan'; x: number; y: number }
  | { kind: 'pinch'; dist: number; mx: number; my: number }
  | { kind: 'press'; cell: number; x: number; y: number; button: number; moved: boolean; timer: number; fired: boolean }
  | { kind: 'stroke'; path: number[] };

const LONG_PRESS_MS = 450;
const DRAG_THRESHOLD = 6;

const PIPE_W = 0.3;

function edgePoint(cx: number, cy: number, d: Dir): [number, number] {
  return [cx + DIR_VEC[d][0] * 0.5, cy + DIR_VEC[d][1] * 0.5];
}

/** 2つの盤面内方向を結ぶパイプの SVG パス（a 側から b 側へ） */
function pipePath(cx: number, cy: number, a: Dir, b: Dir): string {
  const [ax, ay] = edgePoint(cx, cy, a);
  const [bx, by] = edgePoint(cx, cy, b);
  if (b === opposite(a)) return `M${ax} ${ay}L${bx} ${by}`;
  const ox = cx + (DIR_VEC[a][0] + DIR_VEC[b][0]) * 0.5;
  const oy = cy + (DIR_VEC[a][1] + DIR_VEC[b][1]) * 0.5;
  const cross = (ax - ox) * (by - oy) - (ay - oy) * (bx - ox);
  return `M${ax} ${ay}A0.5 0.5 0 0 ${cross > 0 ? 1 : 0} ${bx} ${by}`;
}

export function Board2D(props: Props) {
  const {
    board,
    pipes,
    analysis,
    marks,
    layer = 0,
    tool,
    hint,
    cleared,
    checker,
    pannable = true,
    view: viewCmd,
    compact,
    active,
  } = props;
  const svgRef = useRef<SVGSVGElement>(null);
  const [view, setView] = useState<View>({ s: 40, tx: 0, ty: 0 });
  const [hover, setHover] = useState(-1);
  const viewRef = useRef(view);
  viewRef.current = view;
  const propsRef = useRef(props);
  propsRef.current = props;
  const gesture = useRef<Gesture>({ kind: 'none' });
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const W = board.width;
  const H = board.height;

  const sizeRef = useRef({ w: 0, h: 0 });
  const fit = useCallback(
    (w = sizeRef.current.w, h = sizeRef.current.h) => {
      if (!w || !h) return;
      const pad = compact ? 0.3 : 1.2;
      const s = Math.min(w / (W + pad), h / (H + pad), compact ? 60 : 96);
      setView({ s, tx: (w - W * s) / 2, ty: (h - H * s) / 2 });
    },
    [W, H, compact],
  );

  useLayoutEffect(() => {
    const el = svgRef.current!;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      const first = sizeRef.current.w === 0;
      sizeRef.current = { w: r.width, h: r.height };
      if (!pannable || first) fit(r.width, r.height);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [fit, pannable]);

  const zoomAt = useCallback((px: number, py: number, k: number) => {
    setView((v) => {
      const s = Math.min(Math.max(v.s * k, 8), 240);
      const kk = s / v.s;
      return { s, tx: px - (px - v.tx) * kk, ty: py - (py - v.ty) * kk };
    });
  }, []);

  useEffect(() => {
    if (!viewCmd) return;
    if (viewCmd.type === 'fit') fit();
    else zoomAt(sizeRef.current.w / 2, sizeRef.current.h / 2, viewCmd.type === 'in' ? 1.25 : 0.8);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewCmd?.n]);

  useEffect(() => {
    const el = svgRef.current!;
    if (!pannable) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [pannable, zoomAt]);

  // ------------------------------------------------------------------ 座標変換
  const local = (e: { clientX: number; clientY: number }) => {
    const r = svgRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const toGrid = (p: { x: number; y: number }) => {
    const v = viewRef.current;
    return { gx: (p.x - v.tx) / v.s, gy: (p.y - v.ty) / v.s };
  };
  const cellAtPoint = (p: { x: number; y: number }) => {
    const { gx, gy } = toGrid(p);
    return board.cellAt(Math.floor(gx), Math.floor(gy), layer);
  };
  const edgeAtPoint = (p: { x: number; y: number }): number => {
    const { gx, gy } = toGrid(p);
    const x = Math.floor(gx);
    const y = Math.floor(gy);
    const c = board.cellAt(x, y, layer);
    if (c < 0) return -1;
    const fx = gx - x;
    const fy = gy - y;
    const cand: [Dir, number][] = [
      [0, 1 - fx],
      [1, fx],
      [2, 1 - fy],
      [3, fy],
    ];
    cand.sort((a, b) => a[1] - b[1]);
    for (const [d] of cand) if (board.neighbor(c, d) >= 0) return edgeId(board, c, d);
    return -1;
  };

  /** なぞりを点 p まで伸ばす。斜めや飛び越しは縦横1マスずつに分け、盤面外・ブロックで止める。1つ前のマスに戻ったら取り消す */
  const extendStroke = (path: number[], p: { x: number; y: number }) => {
    const { gx, gy } = toGrid(p);
    const tx = Math.floor(gx);
    const ty = Math.floor(gy);
    let changed = false;
    for (let guard = 0; guard < 200; guard++) {
      const [x, y] = board.cells[path[path.length - 1]];
      if (x === tx && y === ty) break;
      const dx = tx - x;
      const dy = ty - y;
      const [nx, ny] = Math.abs(dx) >= Math.abs(dy) ? [x + Math.sign(dx), y] : [x, y + Math.sign(dy)];
      const c = board.cellAt(nx, ny, layer);
      if (c < 0) break;
      if (path.length >= 2 && path[path.length - 2] === c) path.pop();
      else path.push(c);
      changed = true;
    }
    if (changed) propsRef.current.onStroke?.(path);
  };

  const cancelPress = () => {
    const g = gesture.current;
    if (g.kind === 'press') clearTimeout(g.timer);
  };

  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    const p = local(e);
    svgRef.current!.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, p);
    propsRef.current.onActivate?.();
    if (pointers.current.size === 2 && pannable) {
      cancelPress();
      if (gesture.current.kind === 'stroke') propsRef.current.onStrokeEnd?.();
      const [a, b] = [...pointers.current.values()];
      gesture.current = { kind: 'pinch', dist: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
      return;
    }
    if (pointers.current.size > 1) return;
    const cell = cellAtPoint(p);
    if (e.button === 1 || cell < 0 || (e.button === 0 && e.shiftKey)) {
      gesture.current = pannable ? { kind: 'pan', x: p.x, y: p.y } : { kind: 'none' };
      return;
    }
    // 長押し（タッチ向け）で撤去
    const timer = window.setTimeout(() => {
      const g = gesture.current;
      if (g.kind !== 'press' || g.moved || propsRef.current.locked) return;
      g.fired = true;
      if (propsRef.current.tool !== 'mark') {
        propsRef.current.onRemove(g.cell);
        navigator.vibrate?.(15);
      }
    }, LONG_PRESS_MS);
    gesture.current = { kind: 'press', cell, x: p.x, y: p.y, button: e.button, moved: false, timer, fired: false };
  };

  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const p = local(e);
    const cell = cellAtPoint(p);
    if (cell !== hover) {
      setHover(cell);
      propsRef.current.onHover?.(cell);
    }
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, p);
    const g = gesture.current;
    if (g.kind === 'pinch') {
      const [a, b] = [...pointers.current.values()];
      if (!a || !b) return;
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      setView((v) => ({ ...v, tx: v.tx + mx - g.mx, ty: v.ty + my - g.my }));
      zoomAt(mx, my, dist / g.dist);
      gesture.current = { kind: 'pinch', dist, mx, my };
    } else if (g.kind === 'pan') {
      setView((v) => ({ ...v, tx: v.tx + p.x - g.x, ty: v.ty + p.y - g.y }));
      gesture.current = { kind: 'pan', x: p.x, y: p.y };
    } else if (g.kind === 'stroke') {
      extendStroke(g.path, p);
    } else if (g.kind === 'press' && Math.hypot(p.x - g.x, p.y - g.y) > DRAG_THRESHOLD) {
      clearTimeout(g.timer);
      const pr = propsRef.current;
      if (g.button === 0 && pr.tool !== 'mark' && pr.onStroke && !pr.locked && !g.fired) {
        // 左ドラッグは線を引く（始めの1歩がつながっている線の上なら消す）
        gesture.current = { kind: 'stroke', path: [g.cell] };
        pr.onStrokeStart?.(pr.tool === 'erase');
        extendStroke(gesture.current.path, p);
      } else {
        // それ以外のドラッグは盤面の移動
        gesture.current = pannable ? { kind: 'pan', x: p.x, y: p.y } : { kind: 'none' };
      }
    }
  };

  const onPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    pointers.current.delete(e.pointerId);
    const g = gesture.current;
    if (g.kind === 'stroke') propsRef.current.onStrokeEnd?.();
    if (g.kind === 'press') {
      clearTimeout(g.timer);
      const pr = propsRef.current;
      if (!g.fired && e.type === 'pointerup' && !pr.locked) {
        if (pr.tool === 'mark' && g.button === 0) {
          const edge = edgeAtPoint(local(e));
          if (edge >= 0) pr.onMark(edge);
        } else if (g.button === 2) pr.onRemove(g.cell);
        else if (g.button === 0) pr.onTap(g.cell);
      }
    }
    if (pointers.current.size === 0) gesture.current = { kind: 'none' };
    else if (g.kind === 'pinch') gesture.current = { kind: 'none' };
  };

  const onPointerLeave = () => {
    setHover(-1);
    propsRef.current.onHover?.(-1);
  };

  // ------------------------------------------------------------------ 描画
  const layerCells = useMemo(
    () => board.cells.map((c, i) => [c, i] as const).filter(([c]) => c[2] === layer),
    [board, layer],
  );

  const content = useMemo(() => {
    const tiles: JSX.Element[] = [];
    const casings: JSX.Element[] = [];
    const bodies: JSX.Element[] = [];
    const flows: JSX.Element[] = [];
    const extras: JSX.Element[] = [];
    const crosses: JSX.Element[] = [];
    // 盤面の中で使わないマスは、ふさがったブロックとして描く
    const blocks: JSX.Element[] = [];
    for (let y = board.pad; y < board.height - board.pad; y++)
      for (let x = board.pad; x < board.width - board.pad; x++)
        if (board.cellAt(x, y, layer) < 0)
          blocks.push(<rect key={`k${x},${y}`} className="block" x={x + 0.04} y={y + 0.04} width={0.92} height={0.92} rx={0.06} />);
    for (const [[x, y], i] of layerCells) {
      const cx = x + 0.5;
      const cy = y + 0.5;
      const dark = checker && board.color(i) === 1;
      const outside = !board.inCore(x, y);
      if (!outside)
        tiles.push(<rect key={i} className={'tile' + (dark ? ' alt' : '')} x={x + 0.04} y={y + 0.04} width={0.92} height={0.92} rx={0.06} />);
      if (board.isPlaceable(i) && !pipes[i])
        crosses.push(
          <path
            key={`x${i}`}
            className="cross"
            d={`M${cx - 0.17} ${cy}L${cx + 0.17} ${cy}M${cx} ${cy - 0.17}L${cx} ${cy + 0.17}`}
          />,
        );
      const wet = analysis.water[i] === 1;
      if (board.isTerminal(i)) {
        // 水源・排水口から接続している方向へ短い管を描く。盤面の外にあるときは、つながる縁のマスへ常に描く
        for (const d of board.dirs) {
          const n = board.neighbor(i, d);
          const toBoard = outside && n >= 0 && board.inCore(board.cells[n][0], board.cells[n][1]);
          if (d >= 4 || !(toBoard || (!outside && analysis.links[i] & (1 << d)))) continue;
          const [ex, ey] = edgePoint(cx, cy, d);
          const path = `M${cx} ${cy}L${ex} ${ey}`;
          casings.push(<path key={`tc${i}${d}`} d={path} className="casing" />);
          bodies.push(<path key={`tb${i}${d}`} d={path} className={'pipe' + (wet ? ' wet' : '')} />);
        }
        continue;
      }
      const m = pipes[i];
      if (!m) continue;
      let dirs = pipeDirs(m);
      const inflow = analysis.inflow[i];
      if (wet && inflow >= 0 && dirs[1] === inflow) dirs = [dirs[1], dirs[0]];
      const inPlane = dirs.filter((d) => d < 4);
      const vertical = dirs.filter((d) => d >= 4);
      let path = '';
      if (inPlane.length === 2) path = pipePath(cx, cy, inPlane[0], inPlane[1]);
      else if (inPlane.length === 1) {
        const [ex, ey] = edgePoint(cx, cy, inPlane[0]);
        path = dirs[0] === inPlane[0] ? `M${ex} ${ey}L${cx} ${cy}` : `M${cx} ${cy}L${ex} ${ey}`;
      }
      const loop = analysis.loopCells.includes(i);
      const cls = 'pipe' + (wet ? ' wet' : loop ? ' loop' : '');
      if (path) {
        casings.push(<path key={`c${i}`} d={path} className="casing" />);
        bodies.push(<path key={`b${i}`} d={path} className={cls} />);
        if (wet) flows.push(<path key={`f${i}`} d={path} className="flow" />);
      }
      if (vertical.length) {
        // 層をまたぐ開口：⊙ = 上の層へ、⊗ = 下の層へ
        extras.push(
          <g key={`v${i}`} className={'vert' + (wet ? ' wet' : '')}>
            <circle cx={cx} cy={cy} r={0.2} className="vring" />
            {vertical.includes(4) && <circle cx={cx} cy={cy} r={0.07} className="vdot" />}
            {vertical.includes(5) && (
              <path
                d={`M${cx - 0.11} ${cy - 0.11}L${cx + 0.11} ${cy + 0.11}M${cx + 0.11} ${cy - 0.11}L${cx - 0.11} ${cy + 0.11}`}
                className="vcross"
              />
            )}
          </g>,
        );
      }
    }
    // 未接続端
    const loose = analysis.looseEnds
      .filter((l) => board.cells[l.cell][2] === layer)
      .map((l) => {
        const [x, y] = board.cells[l.cell];
        const [px, py] = l.dir < 4 ? edgePoint(x + 0.5, y + 0.5, l.dir) : [x + 0.5, y + 0.5];
        return <circle key={`l${l.cell}-${l.dir}`} cx={px} cy={py} r={l.dir < 4 ? 0.09 : 0.26} className={l.dir < 4 ? 'loose' : 'loose ring'} />;
      });
    return { tiles, blocks, crosses, casings, bodies, flows, extras, loose };
  }, [board, layerCells, pipes, analysis, checker, layer]);

  const terminals = [board.source, board.drain]
    .filter((i) => board.cells[i][2] === layer)
    .map((i) => {
      const [x, y] = board.cells[i];
      const cx = x + 0.5;
      const cy = y + 0.5;
      if (i === board.source)
        return (
          <g key="src" className="source">
            <circle cx={cx} cy={cy} r={0.34} className="src-outer" />
            <circle cx={cx} cy={cy} r={0.12} className="src-inner" />
          </g>
        );
      const filled = analysis.water[i] === 1;
      return (
        <g key="drn" className={'drain' + (filled ? ' filled' : '') + (cleared ? ' done' : '')}>
          <circle cx={cx} cy={cy} r={0.32} className="drn-outer" />
          <path
            className="drn-grate"
            d={`M${cx - 0.17} ${cy - 0.08}H${cx + 0.17}M${cx - 0.2} ${cy}H${cx + 0.2}M${cx - 0.17} ${cy + 0.08}H${cx + 0.17}`}
          />
        </g>
      );
    });

  const markEls = Object.entries(marks).map(([k, v]) => {
    const [i, j, d] = edgeCells(board, +k);
    if (j < 0 || d >= 4 || board.cells[i][2] !== layer) return null;
    const [x, y] = board.cells[i];
    const [mx, my] = edgePoint(x + 0.5, y + 0.5, d);
    return v === 2 ? (
      <path key={k} className="mark-no" d={`M${mx - 0.1} ${my - 0.1}L${mx + 0.1} ${my + 0.1}M${mx + 0.1} ${my - 0.1}L${mx - 0.1} ${my + 0.1}`} />
    ) : (
      <circle key={k} className="mark-yes" cx={mx} cy={my} r={0.08} />
    );
  });

  const hintCells: JSX.Element[] = [];
  const hintEls: JSX.Element[] = [];
  if (hint) {
    for (const c of hint.cells) {
      if (board.cells[c][2] !== layer) continue;
      const [x, y] = board.cells[c];
      hintCells.push(<rect key={`h${c}`} className={'hint-cell' + (hint.kind === 'error' ? ' err' : '')} x={x} y={y} width={1} height={1} rx={0.12} />);
    }
    const edgeMark = (k: number, cls: string, value: 1 | 2) => {
      const [i, j, d] = edgeCells(board, k);
      if (j < 0) return;
      const zi = board.cells[i][2];
      const zj = board.cells[j][2];
      if (zi !== layer && zj !== layer) return;
      if (d >= 4) {
        // 層をまたぐ結論は、その層のマスに印を付ける
        const c = zi === layer ? i : j;
        const [x, y] = board.cells[c];
        hintEls.push(<circle key={`${cls}${k}`} className={`${cls} v${value}`} cx={x + 0.5} cy={y + 0.5} r={0.34} />);
        return;
      }
      const [x, y] = board.cells[i];
      const [x2, y2] = board.cells[j];
      if (value === 1)
        hintEls.push(<path key={`${cls}${k}`} className={`${cls} yes`} d={`M${x + 0.5} ${y + 0.5}L${x2 + 0.5} ${y2 + 0.5}`} />);
      else {
        const [mx, my] = edgePoint(x + 0.5, y + 0.5, d);
        hintEls.push(
          <path key={`${cls}${k}`} className={`${cls} no`} d={`M${mx - 0.12} ${my - 0.12}L${mx + 0.12} ${my + 0.12}M${mx + 0.12} ${my - 0.12}L${mx - 0.12} ${my + 0.12}`} />,
        );
      }
    };
    for (const p of hint.premises) edgeMark(p, 'hint-premise', 2);
    for (const c of hint.conclusions) edgeMark(c.edge, 'hint-edge', c.value);
  }

  // 選んだ形のプレビュー（空きマスのみ）
  let ghostEl: JSX.Element | null = null;
  if (props.ghost && hover >= 0 && tool === 'place' && gesture.current.kind !== 'stroke' && !props.locked && board.isPlaceable(hover) && !pipes[hover]) {
    const [x, y] = board.cells[hover];
    const dirs = pipeDirs(props.ghost);
    const inPlane = dirs.filter((d) => d < 4);
    const cx = x + 0.5;
    const cy = y + 0.5;
    let d = '';
    if (inPlane.length === 2) d = pipePath(cx, cy, inPlane[0], inPlane[1]);
    else if (inPlane.length === 1) {
      const [ex, ey] = edgePoint(cx, cy, inPlane[0]);
      d = `M${cx} ${cy}L${ex} ${ey}`;
    }
    ghostEl = (
      <g className="ghost">
        {d && <path d={d} style={{ strokeWidth: PIPE_W }} />}
        {dirs.some((v) => v >= 4) && <circle cx={cx} cy={cy} r={0.2} />}
      </g>
    );
  }

  const hoverEl =
    hover >= 0 && !compact ? (
      <rect className="hover" x={board.cells[hover][0] + 0.03} y={board.cells[hover][1] + 0.03} width={0.94} height={0.94} rx={0.12} />
    ) : null;

  return (
    <svg
      ref={svgRef}
      className={'board2d' + (cleared ? ' cleared' : '') + (active ? ' active' : '') + ` tool-${tool}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onPointerLeave={onPointerLeave}
      onContextMenu={(e) => e.preventDefault()}
    >
      <defs>
        <pattern id="hatch" width="0.16" height="0.16" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2="0.16" className="hatch-line" />
        </pattern>
      </defs>
      <g transform={`translate(${view.tx} ${view.ty}) scale(${view.s})`} strokeLinecap="round" strokeLinejoin="round">
        <g>{content.tiles}</g>
        <g>{content.blocks}</g>
        {board.pad > 0 && (
          <rect className="board-frame" x={board.pad} y={board.pad} width={board.coreWidth} height={board.coreHeight} rx={0.08} />
        )}
        <g strokeLinecap="round">{content.crosses}</g>
        {hoverEl}
        <g>{hintCells}</g>
        <g style={{ strokeWidth: PIPE_W }} strokeLinecap="butt">{content.casings}</g>
        <g style={{ strokeWidth: PIPE_W - 0.09 }} strokeLinecap="butt">{content.bodies}</g>
        <g style={{ strokeWidth: PIPE_W * 0.22 }}>{content.flows}</g>
        <g>{content.extras}</g>
        {ghostEl}
        <g>{terminals}</g>
        <g>{content.loose}</g>
        <g>{markEls}</g>
        <g>{hintEls}</g>
      </g>
    </svg>
  );
}
