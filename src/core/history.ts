import type { PipeMask } from './pipe';

/** 推論用マーキング：1 = 接続確定、2 = 接続不可（キーは edgeId） */
export type MarkValue = 1 | 2;
export type Marks = Readonly<Record<number, MarkValue>>;

export interface Snapshot {
  pipes: readonly PipeMask[];
  marks: Marks;
}

export interface History {
  past: Snapshot[];
  present: Snapshot;
  future: Snapshot[];
}

export const HISTORY_LIMIT = 500;

export function initHistory(present: Snapshot): History {
  return { past: [], present, future: [] };
}

function sameSnapshot(a: Snapshot, b: Snapshot): boolean {
  if (a.pipes !== b.pipes) {
    if (a.pipes.length !== b.pipes.length) return false;
    for (let i = 0; i < a.pipes.length; i++) if (a.pipes[i] !== b.pipes[i]) return false;
  }
  if (a.marks !== b.marks) {
    const ka = Object.keys(a.marks);
    if (ka.length !== Object.keys(b.marks).length) return false;
    for (const k of ka) if (a.marks[+k] !== b.marks[+k]) return false;
  }
  return true;
}

/** 新しい状態を確定する（変化がなければ履歴を積まない） */
export function commit(h: History, next: Snapshot): History {
  if (sameSnapshot(h.present, next)) return h;
  const past = [...h.past, h.present];
  if (past.length > HISTORY_LIMIT) past.splice(0, past.length - HISTORY_LIMIT);
  return { past, present: next, future: [] };
}

export function undo(h: History): History {
  if (!h.past.length) return h;
  const past = h.past.slice(0, -1);
  return { past, present: h.past[h.past.length - 1], future: [h.present, ...h.future] };
}

export function redo(h: History): History {
  if (!h.future.length) return h;
  const [present, ...future] = h.future;
  return { past: [...h.past, h.present], present, future };
}

export function toggleMark(marks: Marks, edge: number, order: readonly (MarkValue | 0)[] = [0, 2, 1]): Marks {
  const cur = marks[edge] ?? 0;
  const nextVal = order[(order.indexOf(cur) + 1) % order.length];
  const next: Record<number, MarkValue> = { ...marks };
  if (nextVal) next[edge] = nextVal;
  else delete next[edge];
  return next;
}
