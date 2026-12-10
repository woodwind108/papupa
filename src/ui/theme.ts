import { useSyncExternalStore } from 'react';
import { loadTheme, saveTheme, type ThemePref } from './storage';
import { setPalette3D } from './palette3d';

/**
 * 配色テーマ。既定は「システム」で、OS のライト／ダークに合わせる。
 * 決まったテーマは <html data-theme="light|dark"> に反映し、CSS と 3D の配色がそれに従う。
 * （初回描画のちらつきを防ぐため、index.html でも同じ判定を先に行っている）
 */
export type Theme = 'light' | 'dark';

const media = typeof window !== 'undefined' ? window.matchMedia('(prefers-color-scheme: dark)') : null;
let pref: ThemePref = loadTheme();
const listeners = new Set<() => void>();

function resolve(): Theme {
  if (pref === 'system') return media?.matches ? 'dark' : 'light';
  return pref;
}

let current: Theme = resolve();
function apply() {
  current = resolve();
  document.documentElement.dataset.theme = current;
  setPalette3D(current);
  for (const l of listeners) l();
}
apply();
media?.addEventListener('change', () => {
  if (pref === 'system') apply();
});

export function getThemePref(): ThemePref {
  return pref;
}

export function setThemePref(p: ThemePref) {
  pref = p;
  saveTheme(p);
  apply();
}

/** システム → ライト → ダーク → システム … */
export function cycleThemePref() {
  setThemePref(pref === 'system' ? 'light' : pref === 'light' ? 'dark' : 'system');
}

export const THEME_LABEL: Record<ThemePref, string> = { system: 'システム', light: 'ライト', dark: 'ダーク' };

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** 実際に使われているテーマ（system を解決したもの） */
export function useTheme(): Theme {
  return useSyncExternalStore(subscribe, () => current);
}

/** 設定値（システム／ライト／ダーク） */
export function useThemePref(): ThemePref {
  return useSyncExternalStore(subscribe, () => pref);
}
