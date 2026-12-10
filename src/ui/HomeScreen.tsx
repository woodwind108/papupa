import { useState } from 'react';
import { cycleThemePref, THEME_LABEL, useThemePref } from './theme';
import { DIFFICULTIES, type GenParams, paramsToHash, randomSeed, SIZE_PRESETS } from './generateClient';
import { loadCurrent, loadPrefs, savePrefs } from './storage';
import { Help } from './Help';

interface Props {
  onStart(p: GenParams): void;
}

/** 毎回ランダムに問題を作る。ここではモード・サイズ・難易度だけを選ぶ */
export function HomeScreen({ onStart }: Props) {
  const [prefs, setPrefs] = useState(loadPrefs);
  const [help, setHelp] = useState(false);
  const themePref = useThemePref();
  const current = loadCurrent();
  const presets = SIZE_PRESETS[prefs.mode];
  const size = presets[Math.min(prefs.size, presets.length - 1)];

  const update = (p: Partial<typeof prefs>) => {
    const next = { ...prefs, ...p };
    setPrefs(next);
    savePrefs(next);
  };
  const start = () => onStart({ width: size.w, height: size.h, depth: size.d, level: prefs.level, seed: randomSeed() });

  return (
    <div className="select home">
      <header className="hero">
        <div>
          <h1>
            <svg viewBox="0 0 32 32" className="logo">
              <path d="M5 16h9a7 7 0 0 1 7 7v4" />
              <path d="M27 9h-6a3 3 0 0 0-3 3" opacity="0.5" />
            </svg>
            ぱぷぱ
          </h1>
          <p>水源から排水口まで、すべてのマスを一本のパイプでつなぐ論理パズル</p>
        </div>
        <div className="hero-actions">
          <button className="ghost" onClick={cycleThemePref} title="配色：システム → ライト → ダーク の順に切り替え">
            テーマ: {THEME_LABEL[themePref]}
          </button>
          <button className="ghost" onClick={() => setHelp(true)}>
            遊び方
          </button>
        </div>
      </header>

      <section className="collection gen-form">
        <div className="form">
          <label>
            モード
            <div className="seg">
              {(['2d', '3d'] as const).map((m) => (
                <button key={m} className={prefs.mode === m ? 'on' : ''} onClick={() => update({ mode: m })}>
                  {m.toUpperCase()}
                </button>
              ))}
            </div>
          </label>
          <label>
            サイズ
            <div className="seg">
              {presets.map((p, i) => (
                <button key={p.label} className={size === p ? 'on' : ''} onClick={() => update({ size: i })}>
                  <SizeGlyph w={p.w} d={p.d} />
                  {p.label}
                  <small>
                    {p.w}×{p.h}
                    {p.d > 1 ? `×${p.d}` : ''}
                  </small>
                </button>
              ))}
            </div>
          </label>
          <label>
            難易度
            <div className="seg">
              {DIFFICULTIES.map((d, i) => (
                <button key={d.label} className={prefs.level === i ? 'on' : ''} onClick={() => update({ level: i })}>
                  {d.label}
                </button>
              ))}
            </div>
          </label>
        </div>
        <div className="row">
          <button className="primary" onClick={start}>
            はじめる
          </button>
          {current && (
            <button className="ghost" onClick={() => (location.hash = paramsToHash(current.params))}>
              つづきから
            </button>
          )}
        </div>
      </section>
      {help && <Help onClose={() => setHelp(false)} is3D={prefs.mode === '3d'} />}
    </div>
  );
}

/** サイズの目安：マス目の細かさで盤面の大きさを示す（3D は層を重ねて描く） */
function SizeGlyph({ w, d }: { w: number; d: number }) {
  const S = 40;
  const layers = Math.min(d, 6);
  const off = d > 1 ? 3 : 0;
  const size = S - off * (layers - 1);
  const step = size / w;
  const grids = [];
  for (let k = layers - 1; k >= 0; k--) {
    const ox = off * k;
    const oy = off * (layers - 1 - k);
    let path = '';
    for (let i = 0; i <= w; i++) {
      path += `M${ox + i * step} ${oy}V${oy + size}M${ox} ${oy + i * step}H${ox + size}`;
    }
    grids.push(<path key={k} d={path} opacity={k === 0 ? 1 : 0.45} />);
  }
  return (
    <svg viewBox={`-1 -1 ${S + 2} ${S + 2}`} className="size-glyph" aria-hidden>
      {grids}
    </svg>
  );
}
