import { useCallback, useEffect, useRef, useState } from 'react';
import type { PuzzleData } from '../core/puzzle';
import { PlayScreen } from './PlayScreen';
import { HomeScreen } from './HomeScreen';
import { loadCurrent, saveCurrent } from './storage';
import { type GenJob, type GenParams, paramsFromHash, paramsId, paramsToHash, randomSeed, startGeneration } from './generateClient';

type Route =
  | { name: 'home' }
  | { name: 'play'; puzzle: PuzzleData; params: GenParams }
  | { name: 'gen'; params: GenParams; progress: number; failed?: boolean };

/**
 * 問題は毎回ランダムに生成する。ハッシュでの画面遷移：
 *   #/            条件を選ぶ画面
 *   #g=W.H.D.L.seed  シードから生成してプレイ（再読み込み・共有でも同じ問題になる）
 */
export function App() {
  const [route, setRoute] = useState<Route>({ name: 'home' });
  const job = useRef<GenJob | null>(null);

  const runGeneration = useCallback((params: GenParams) => {
    job.current?.cancel();
    setRoute({ name: 'gen', params, progress: 0 });
    const j = startGeneration(params, (progress) =>
      setRoute((r) => (r.name === 'gen' && r.params === params ? { ...r, progress } : r)),
    );
    job.current = j;
    j.promise.then(
      (p) => {
        if (job.current !== j) return;
        job.current = null;
        if (!p) {
          setRoute((r) => (r.name === 'gen' && r.params === params ? { ...r, failed: true } : r));
          return;
        }
        saveCurrent({ params, puzzle: p });
        setRoute({ name: 'play', puzzle: p, params });
      },
      () => setRoute((r) => (r.name === 'gen' ? { ...r, failed: true } : r)),
    );
  }, []);

  const applyHash = useCallback(() => {
    const params = paramsFromHash(location.hash);
    if (!params) {
      job.current?.cancel();
      job.current = null;
      setRoute({ name: 'home' });
      return;
    }
    const cur = loadCurrent();
    if (cur && cur.puzzle.id === paramsId(params)) setRoute({ name: 'play', puzzle: cur.puzzle, params });
    else runGeneration(params);
  }, [runGeneration]);

  useEffect(() => {
    applyHash();
    window.addEventListener('hashchange', applyHash);
    return () => window.removeEventListener('hashchange', applyHash);
  }, [applyHash]);

  const play = (p: GenParams) => {
    location.hash = paramsToHash(p);
  };
  const home = () => {
    location.hash = '#/';
  };

  if (route.name === 'play')
    return (
      <PlayScreen
        key={route.puzzle.id}
        puzzle={route.puzzle}
        params={route.params}
        onNew={() => play({ ...route.params, seed: randomSeed() })}
        onHome={home}
      />
    );
  if (route.name === 'gen')
    return (
      <div className="generating">
        {route.failed ? (
          <>
            <p>条件に合う問題を作れませんでした。</p>
            <p className="note">サイズを大きくするか、難易度を変えてお試しください。</p>
          </>
        ) : (
          <>
            <p>
              問題を作っています… {route.params.width}×{route.params.height}
              {route.params.depth > 1 ? `×${route.params.depth}` : ''}
            </p>
            <div className="bar">
              <div style={{ width: `${Math.round(route.progress * 100)}%` }} />
            </div>
          </>
        )}
        <button className="ghost" onClick={home}>
          {route.failed ? '戻る' : 'キャンセル'}
        </button>
      </div>
    );
  return <HomeScreen onStart={play} />;
}
