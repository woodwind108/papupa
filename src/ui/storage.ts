import type { PuzzleData } from '../core/puzzle';
import type { PlayStateJSON } from '../core/serialize';
import type { GenParams } from './generateClient';

// v3: 水源・排水口を盤面の外に置く形式（pad）に変えたので、古い保存は読まない
const PREFIX = 'pipe:v3:';

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown) {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    // 容量超過などは無視（プレイは継続できる）
  }
}

function remove(key: string) {
  try {
    localStorage.removeItem(PREFIX + key);
  } catch {
    /* noop */
  }
}

export function loadPlayState(id: string): PlayStateJSON | null {
  return read<PlayStateJSON | null>('play:' + id, null);
}

export function savePlayState(id: string, state: PlayStateJSON) {
  write('play:' + id, state);
}

/** プレイ中の問題（ランダム生成した1問だけを保持し、再読み込みで続きから遊べるようにする） */
export interface Current {
  params: GenParams;
  puzzle: PuzzleData;
}

export function loadCurrent(): Current | null {
  return read<Current | null>('current', null);
}

export function saveCurrent(c: Current) {
  const prev = loadCurrent();
  if (prev && prev.puzzle.id !== c.puzzle.id) remove('play:' + prev.puzzle.id);
  write('current', c);
}

/** 生成条件の前回値 */
export interface Prefs {
  mode: '2d' | '3d';
  size: number;
  level: number;
}

export function loadPrefs(): Prefs {
  return { mode: '2d', size: 1, level: 0, ...read<Partial<Prefs>>('prefs', {}) };
}

export function savePrefs(p: Prefs) {
  write('prefs', p);
}

export interface Settings {
  checker: boolean;
  /** 3D の盤面を回す向きを反転する（左右・上下で別々） */
  invertH: boolean;
  invertV: boolean;
}

export function loadSettings(): Settings {
  return { checker: false, invertH: false, invertV: false, ...read<Partial<Settings>>('settings', {}) };
}

export function saveSettings(s: Settings) {
  write('settings', s);
}

/** 配色テーマの設定。system = OS の設定に合わせる（既定） */
export type ThemePref = 'system' | 'light' | 'dark';

export function loadTheme(): ThemePref {
  const t = read<string>('theme', 'system');
  return t === 'light' || t === 'dark' ? t : 'system';
}

export function saveTheme(t: ThemePref) {
  write('theme', t);
}
