import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { cycleThemePref, THEME_LABEL, useThemePref } from './theme';
import type { PuzzleData } from '../core/puzzle';
import { type PipeMask, makePipe } from '../core/pipe';
import { useGame } from './useGame';
import { Board2D, type Tool, type ViewCommand } from './Board2D';
import { loadSettings, saveSettings } from './storage';
import { Help } from './Help';
import { type GenParams, paramsToHash } from './generateClient';
import type { HintView } from './hint';
import { PipeIcon } from './PipeIcon';
import { IDENTITY, maskInBoard, type Orient, orientKey, rotate, type Turn } from './view3d';

// Three.js は 3D の問題を開いたときだけ読み込む
const Board3D = lazy(() => import('./Board3D').then((m) => ({ default: m.Board3D })));
const Parts3D = lazy(() => import('./Parts3D'));

interface Props {
  puzzle: PuzzleData;
  params: GenParams;
  onNew(): void;
  onHome(): void;
}

/** パレットの選択：パイプの形 / 撤去 / 印 */
type Selection = PipeMask | 'erase' | 'mark';

/**
 * 3D の部品棚の並び（行ごと）。方向は 0 +X（右）, 1 −X, 2 +Y（手前）, 3 −Y, 4 +Z（上）, 5 −Z。
 * 1行目は直管3本。2行目は開口の片方が上を向く曲管、3行目は下を向く曲管、4行目は水平に寝た曲管。
 * 2〜4行目は、どれも上下の軸まわりに 90° ずつ回した順（もう片方の開口が 右 → 手前 → 左 → 奥）。
 */
const RACK_3D: readonly (readonly PipeMask[])[] = [
  [makePipe(0, 1), makePipe(2, 3), makePipe(4, 5)],
  // 上と（右 → 手前 → 左 → 奥）
  [makePipe(4, 0), makePipe(4, 2), makePipe(4, 1), makePipe(4, 3)],
  // 下と（右 → 手前 → 左 → 奥）
  [makePipe(5, 0), makePipe(5, 2), makePipe(5, 1), makePipe(5, 3)],
  // 水平：右手前 → 左手前 → 左奥 → 右奥
  [makePipe(0, 2), makePipe(2, 1), makePipe(1, 3), makePipe(3, 0)],
];
/** 2D の部品棚：1行目 直管2本（左右・上下）、2行目 曲管4本（時計回りに 90° ずつ）。方向は 0 右, 1 左, 2 下, 3 上 */
const RACK_2D: readonly (readonly PipeMask[])[] = [
  [makePipe(0, 1), makePipe(2, 3)],
  [makePipe(0, 2), makePipe(2, 1), makePipe(1, 3), makePipe(3, 0)],
];
/** 部品棚の行ごとのキー（キーボードの並びと棚の並びが対応する） */
const KEY_ROWS = ['123', 'qwer', 'asdf', 'zxcv'];
/** 棚の行・列 → キーのコード（KeyboardEvent.code。入力モードに左右されない） */
const keyCode = (ch: string) => (/\d/.test(ch) ? `Digit${ch}` : `Key${ch.toUpperCase()}`);

function rackLayout(rows: readonly (readonly PipeMask[])[]) {
  const shapes = rows.flat();
  const rowStarts = new Set(rows.map((r) => r[0]));
  const keyOf = new Map<PipeMask, string>();
  const byCode = new Map<string, PipeMask>();
  rows.forEach((r, i) =>
    r.forEach((m, j) => {
      const ch = KEY_ROWS[i]?.[j];
      if (!ch) return;
      keyOf.set(m, ch.toUpperCase());
      byCode.set(keyCode(ch), m);
    }),
  );
  return { shapes, rowStarts, keyOf, byCode };
}
const RACK = { '2d': rackLayout(RACK_2D), '3d': rackLayout(RACK_3D) };
/** 「回転の向きを反転」のときに使う逆向き（左右・上下それぞれ） */
const INVERSE_TURN: Record<Turn, Turn> = { left: 'right', right: 'left', up: 'down', down: 'up' };

export function PlayScreen({ puzzle, params, onNew, onHome }: Props) {
  const game = useGame(puzzle);
  const { board, phase, flow, cleared, hint } = game;
  const is3D = !board.is2D;
  const rack = RACK[is3D ? '3d' : '2d'];
  const shapes = rack.shapes;
  const [sel, setSel] = useState<Selection>(shapes[0]);
  const [view, setView] = useState<ViewCommand>({ type: 'fit', n: 0 });
  const [settings, setSettings] = useState(loadSettings);
  /** 3D で表示する層（チェックの入った層を表示。両方なら全層） */
  const [shownLayers, setShownLayers] = useState<boolean[]>(() => Array.from({ length: board.depth }, () => true));
  const visibleCount = shownLayers.filter(Boolean).length;
  const shownLayer: 'all' | number = visibleCount === shownLayers.length ? 'all' : shownLayers.indexOf(true);
  /** 層の表示を切り替える。最後に残った1層は消せない */
  const toggleLayer = (z: number) =>
    setShownLayers((s) => (s[z] && s.filter(Boolean).length === 1 ? s : s.map((v, k) => (k === z ? !v : v))));
  /** 3D 盤面の向き（90° 単位）。矢印ボタンでだけ変わる */
  const [orient, setOrient] = useState<Orient>(IDENTITY);
  /** 矢印は「盤面をその向きに 90° 回す」。左右も上下も同じ */
  const turn = (t: Turn) => {
    const flip = t === 'left' || t === 'right' ? settings.invertH : settings.invertV;
    setOrient((o) => rotate(o, flip ? INVERSE_TURN[t] : t));
  };
  const [help, setHelp] = useState(false);
  const themePref = useThemePref();
  const [menu, setMenu] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const hover = useRef(-1);

  const tool: Tool = sel === 'erase' ? 'erase' : sel === 'mark' ? 'mark' : 'place';
  const locked = phase === 'flowing';
  const failed = phase === 'result' && !cleared;

  const cmd = (type: ViewCommand['type']) => setView((v) => ({ type, n: v.n + 1 }));
  const flash = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 1800);
  };
  const toggleSetting = (key: 'checker' | 'invertH' | 'invertV') => {
    const s = { ...settings, [key]: !settings[key] };
    setSettings(s);
    saveSettings(s);
  };

  // 3D では、部品棚の絵の見た目どおりに置く（盤面を回していたら、その回転を打ち消した向きの部品を置く）
  const onTap = (cell: number) =>
    game.tapCell(cell, sel === 'erase' ? 'erase' : is3D ? (maskInBoard(sel as PipeMask, orient) as PipeMask) : (sel as PipeMask));

  // キーボード操作
  const keyHandler = useCallback(
    (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      const mod = e.metaKey || e.ctrlKey;
      const k = e.key.toLowerCase();
      if (mod && k === 'z') {
        e.preventDefault();
        if (e.shiftKey) game.redo();
        else game.undo();
        return;
      }
      if (mod && k === 'y') {
        e.preventDefault();
        game.redo();
        return;
      }
      if (mod) return;
      if (is3D && k.startsWith('arrow')) e.preventDefault();
      // 部品の選択：棚の並びどおり 1 2 3 / Q W E R / A S D F / Z X C V
      const part = rack.byCode.get(e.code);
      if (part !== undefined) {
        setSel(part);
        return;
      }
      const c = hover.current;
      switch (k) {
        case 't':
          setSel('erase');
          break;
        case 'm':
          setSel('mark');
          break;
        case 'delete':
        case 'backspace':
          if (c >= 0) game.remove(c);
          break;
        case ' ':
        case 'enter':
          e.preventDefault();
          if (phase === 'edit') game.start();
          else if (phase === 'flowing') game.skip();
          else if (failed) game.retry();
          break;
        case 'h':
          game.showHint();
          break;
        case 'escape':
          game.hideHint();
          setHelp(false);
          setMenu(false);
          break;
        case '0':
          cmd('fit');
          break;
        case '=':
        case '+':
          cmd('in');
          break;
        case '-':
          cmd('out');
          break;
        case 'arrowleft':
          if (is3D) turn('left');
          break;
        case 'arrowright':
          if (is3D) turn('right');
          break;
        case 'arrowup':
          if (is3D) turn('up');
          break;
        case 'arrowdown':
          if (is3D) turn('down');
          break;
        case '?':
          setHelp((h) => !h);
          break;
      }
    },
    [game, is3D, board.depth, phase, failed, rack, settings.invertH, settings.invertV],
  );
  useEffect(() => {
    window.addEventListener('keydown', keyHandler);
    return () => window.removeEventListener('keydown', keyHandler);
  }, [keyHandler]);

  const copyLink = async () => {
    const url = location.href.split('#')[0] + paramsToHash(params);
    try {
      await navigator.clipboard.writeText(url);
      flash('この問題のリンクをコピーしました');
    } catch {
      prompt('この問題のリンク', url);
    }
    setMenu(false);
  };

  // 失敗したときに原因のマスを示す
  const failView: HintView | null = useMemo(() => {
    if (!failed || !flow) return null;
    const o = flow.outcome;
    const base = { kind: 'error' as const, conclusions: [], premises: [] };
    switch (o.kind) {
      case 'noPipe':
        return { ...base, title: '水が出ません', message: '水源にパイプがつながっていません。', cells: [board.source] };
      case 'leak':
        return { ...base, title: '水が漏れました', message: 'パイプの口が何にもつながっていないところから水があふれました。', cells: [o.cell] };
      case 'branch':
        return { ...base, title: '流れが分かれています', message: '水源・排水口にはパイプを1本だけつなぎます。', cells: [o.cell] };
      case 'unfilled':
        return {
          ...base,
          title: '水が通っていないマスがあります',
          message: `排水口には届きましたが、${o.cells.length} マスを通っていません。すべてのマスを通す必要があります。`,
          cells: o.cells,
        };
      default:
        return null;
    }
  }, [failed, flow, board]);

  const placeable = board.N - 2;
  const filled = placeable - game.analysis.emptyCells.length;
  const boardProps = {
    board,
    pipes: game.pipes,
    analysis: game.view,
    marks: game.marks,
    tool,
    hint: failView ?? hint,
    cleared,
    checker: settings.checker,
    locked,
    ghost: typeof sel === 'number' ? sel : null,
    onTap,
    onRemove: game.remove,
    onMark: game.mark,
    onHover: (c: number) => (hover.current = c),
  };
  const diff = puzzle.difficulty;
  const size = `${board.coreWidth}×${board.coreHeight}${is3D ? `×${board.depth}` : ''}`;

  return (
    <div className={'play' + (is3D ? ' is3d' : '')}>
      <header className="topbar">
        <button className="ghost" onClick={onHome} title="条件を選び直す">
          ← 戻る
        </button>
        <div className="title">
          <span>
            {is3D ? '3D' : '2D'} {size}
          </span>
          {diff && <span className={`chip lv${diff.level}`}>{diff.label}</span>}
        </div>
        <div className="right">
          <button className="ghost" onClick={onNew} title="同じ条件で新しい問題を作る">
            新しい問題
          </button>
          <button className="ghost" onClick={() => setMenu((m) => !m)} title="その他">
            ⋯
          </button>
          <button className="ghost" onClick={() => setHelp(true)} title="遊び方 (?)">
            ?
          </button>
          {menu && (
            <div className="menu" onPointerLeave={() => setMenu(false)}>
              <button onClick={copyLink}>この問題のリンクをコピー</button>
              <button
                onClick={() => {
                  game.clearMarks();
                  setMenu(false);
                }}
              >
                印をすべて消す
              </button>
              <button
                onClick={() => {
                  if (confirm('盤面をリセットしますか？（元に戻すで復元できます）')) game.reset();
                  setMenu(false);
                }}
              >
                盤面をリセット
              </button>
              <button className="toggle" onClick={cycleThemePref} title="システム → ライト → ダーク の順に切り替え">
                <span>テーマ</span>
                <span className="val">{THEME_LABEL[themePref]}</span>
              </button>
              <button className="toggle" onClick={() => toggleSetting('checker')}>
                <span>市松模様（偶奇の推論用）</span>
                <span className="val">{settings.checker ? 'ON' : 'OFF'}</span>
              </button>
              {is3D && (
                <>
                  <button className="toggle" onClick={() => toggleSetting('invertH')}>
                    <span>左右の回転を反転</span>
                    <span className="val">{settings.invertH ? 'ON' : 'OFF'}</span>
                  </button>
                  <button className="toggle" onClick={() => toggleSetting('invertV')}>
                    <span>上下の回転を反転</span>
                    <span className="val">{settings.invertV ? 'ON' : 'OFF'}</span>
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </header>

      <div className="workspace">
      <aside className={'rack palette' + (is3D ? ' p3d' : '')} role="toolbar" aria-label="部品棚：置くパイプを選ぶ">
        <div className="rack-title">部品</div>
        <div className="rack-parts">
          {is3D ? (
            <Suspense fallback={null}>
              <Parts3D masks={shapes} rowStarts={rack.rowStarts} keyOf={rack.keyOf} selected={typeof sel === 'number' ? sel : null} onSelect={setSel} />
            </Suspense>
          ) : (
            shapes.map((m) => (
              <button
                key={m}
                data-mask={m}
                className={'pick' + (sel === m ? ' on' : '') + (rack.rowStarts.has(m) ? ' row-start' : '')}
                onClick={() => setSel(m)}
                title={`この向きのパイプを置く (${rack.keyOf.get(m)})`}
              >
                <PipeIcon mask={m} />
                <kbd className="pick-key">{rack.keyOf.get(m)}</kbd>
              </button>
            ))
          )}
        </div>
        <div className="rack-tools">
          <button className={'pick tool' + (sel === 'erase' ? ' on' : '')} onClick={() => setSel('erase')} title="撤去 (T)：タップしたパイプを外す">
            <Icon name="erase" />
            <span>撤去</span>
          </button>
          <button className={'pick tool' + (sel === 'mark' ? ' on' : '')} onClick={() => setSel('mark')} title="印 (M)：マスの境目をタップして × / ● を付ける">
            <Icon name="mark" />
            <span>印</span>
          </button>
        </div>
      </aside>
      <main className="stage">
        {is3D ? (
          <>
            <div className="view3d">
              <Suspense fallback={<div className="loading3d">3D 表示を読み込み中…</div>}>
                <Board3D
                  {...boardProps}
                  focusLayer={shownLayer === 'all' ? 0 : shownLayer}
                  layerMode={shownLayer === 'all' ? 'all' : 'only'}
                  view={view} orient={orient} onTurn={turn} />
              </Suspense>
              <div className="rot-ctl">
                {(
                  [
                    ['left', '左', '←'],
                    ['down', '下', '↓'],
                    ['up', '上', '↑'],
                    ['right', '右', '→'],
                  ] as const
                ).map(([t, label, key]) => (
                  <button key={t} onClick={() => turn(t)} title={`盤面を${label}に 90° 回す (${key})`} aria-label={`盤面を${label}に回す`}>
                    <Icon name={t} />
                  </button>
                ))}
                <button onClick={() => setOrient(IDENTITY)} disabled={orientKey(orient) === orientKey(IDENTITY)} title="向きを元に戻す" aria-label="向きを元に戻す">
                  <Icon name="reset" />
                </button>
              </div>
              <div className="layer-ctl">
                {shownLayers.map((on, z) => (
                  <button
                    key={z}
                    role="checkbox"
                    aria-checked={on}
                    className={'layer-check' + (on ? ' on' : '')}
                    disabled={on && visibleCount === 1}
                    title={on && visibleCount === 1 ? '少なくとも1つの層は表示します' : `${z + 1}層目を${on ? '隠す' : '表示する'}`}
                    onClick={() => toggleLayer(z)}
                  >
                    <span className="box" aria-hidden="true">{on ? '✔' : ''}</span>
                    {z + 1}層目
                  </button>
                ))}
              </div>
            </div>
          </>
        ) : (
          <Board2D {...boardProps} view={view} onStrokeStart={game.beginStroke} onStroke={game.strokeTo} onStrokeEnd={game.endStroke} />
        )}

        {cleared && (
          <div className="clear-banner">
            <strong>完成</strong>
            <span>すべてのマスに水が行き渡りました</span>
            <div className="row">
              <button onClick={onNew}>次の問題 →</button>
              <button className="ghost" onClick={onHome}>
                条件を変える
              </button>
            </div>
          </div>
        )}

        {failView && (
          <div className="hint-panel err result">
            <div className="hint-title">
              <strong>{failView.title}</strong>
            </div>
            <p>{failView.message}</p>
            <button className="primary" onClick={game.retry}>
              やりなおす
            </button>
          </div>
        )}

        {!failView && hint && (
          <div className={'hint-panel' + (hint.kind === 'error' ? ' err' : '')}>
            <div className="hint-title">
              <strong>{hint.title}</strong>
              <button className="ghost small" onClick={game.hideHint}>
                ✕
              </button>
            </div>
            <p>{hint.message}</p>
          </div>
        )}
        {toast && <div className="toast">{toast}</div>}
      </main>
      </div>

      <footer className="toolbar">
        <div className="actions">
          <div className="group">
            <button onClick={game.undo} disabled={!game.canUndo || locked} title="元に戻す (Ctrl+Z)">
              <Icon name="undo" />
            </button>
            <button onClick={game.redo} disabled={!game.canRedo || locked} title="やり直す (Ctrl+Shift+Z)">
              <Icon name="redo" />
            </button>
          </div>
          <div className="group">
            <button onClick={game.showHint} disabled={cleared || locked} title="ヒント (H)">
              <Icon name="hint" /> <span>ヒント</span>
            </button>
          </div>
          <div className="group zoom">
            <button onClick={() => cmd('out')} title="縮小 (-)">
              −
            </button>
            <button onClick={() => cmd('fit')} title="全体を表示 (0)">
              <Icon name="fit" />
            </button>
            <button onClick={() => cmd('in')} title="拡大 (+)">
              +
            </button>
          </div>
          <div className="progress" title="パイプを置いたマス／置くべきマス">
            {filled} / {placeable}
          </div>
          {phase === 'edit' && (
            <button className="primary start" onClick={game.start} title="水を流す (Space)">
              <Icon name="play" /> スタート
            </button>
          )}
          {phase === 'flowing' && (
            <button className="primary start" onClick={game.skip} title="結果まで飛ばす (Space)">
              流れています…
            </button>
          )}
          {failed && (
            <button className="primary start" onClick={game.retry} title="配置に戻る (Space)">
              やりなおす
            </button>
          )}
          {cleared && (
            <button className="primary start" onClick={onNew}>
              次の問題 →
            </button>
          )}
        </div>
      </footer>
      {help && <Help onClose={() => setHelp(false)} is3D={is3D} />}
    </div>
  );
}

function Icon({ name }: { name: string }) {
  const p = { fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  switch (name) {
    case 'erase':
      return (
        <svg viewBox="0 0 24 24" className="icon">
          <path {...p} d="M8 20h12M5 15l9-9 5 5-8 8H8z" />
        </svg>
      );
    case 'mark':
      return (
        <svg viewBox="0 0 24 24" className="icon">
          <path {...p} d="M5 5l6 6M11 5l-6 6" />
          <circle cx="17" cy="17" r="3" fill="currentColor" />
        </svg>
      );
    case 'undo':
      return (
        <svg viewBox="0 0 24 24" className="icon">
          <path {...p} d="M9 14L4 9l5-5" />
          <path {...p} d="M4 9h10a6 6 0 0 1 0 12h-3" />
        </svg>
      );
    case 'redo':
      return (
        <svg viewBox="0 0 24 24" className="icon">
          <path {...p} d="M15 14l5-5-5-5" />
          <path {...p} d="M20 9H10a6 6 0 0 0 0 12h3" />
        </svg>
      );
    case 'hint':
      return (
        <svg viewBox="0 0 24 24" className="icon">
          <path {...p} d="M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.5c.7.7 1 1.5 1 2.5h6c0-1 .3-1.8 1-2.5A6 6 0 0 0 12 3z" />
        </svg>
      );
    case 'fit':
      return (
        <svg viewBox="0 0 24 24" className="icon">
          <path {...p} d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
        </svg>
      );
    case 'left':
    case 'right':
    case 'up':
    case 'down': {
      const deg = { right: 0, down: 90, left: 180, up: 270 }[name];
      return (
        <svg viewBox="0 0 24 24" className="icon">
          <path {...p} d="M5 12h14M13 6l6 6-6 6" transform={`rotate(${deg} 12 12)`} />
        </svg>
      );
    }
    case 'reset':
      return (
        <svg viewBox="0 0 24 24" className="icon">
          <path {...p} d="M4 4v5h5" />
          <path {...p} d="M4.5 9A8 8 0 1 1 6 17" />
        </svg>
      );
    case 'play':
      return (
        <svg viewBox="0 0 24 24" className="icon">
          <path d="M7 4.5v15l12-7.5z" fill="currentColor" />
        </svg>
      );
  }
  return null;
}
