import { type Graph, otherEnd, parityOk } from './graph';
import type { SolveOptions, SolveResult, SolveStatus } from './solver';

/**
 * 制約充足（CSP）型の Solver。
 * 各辺を「使う／使わない」の2値変数とし、次の制約伝播と分岐探索で解を数える。
 *  - 各マスの接続数（通常2・端点1）
 *  - 断片（確定した辺の連なり）の両端を結ぶ辺は禁止（閉路）
 *  - 水源と排水口を結ぶ断片は全マスを含まなければならない
 *  - 使える辺だけで盤面が連結していること
 * Deduction Engine とは独立した実装で、推論の記録は取らない。
 */
export function solveCsp(g: Graph, opts: SolveOptions = {}): SolveResult {
  const maxSolutions = Math.max(2, opts.maxSolutions ?? 2);
  const nodeLimit = opts.nodeLimit ?? 2_000_000;
  const N = g.N;
  const E = g.E;
  const solutions: number[][] = [];
  if (!parityOk(g)) return { status: 'none', solutions, nodes: 0 };

  const st = new Int8Array(E); // 0 未定 1 使う 2 使わない
  const yes = new Int32Array(N);
  const unk = Int32Array.from(g.adj.map((a) => a.length));
  const end = Int32Array.from({ length: N }, (_, i) => i); // 断片の反対側の端
  const len = new Int32Array(N).fill(1); // 断片のマス数（端でのみ有効）
  // 取り消し用の記録
  const trail: number[] = [];
  const T_EDGE = 0;
  const T_END = 1;
  const T_LEN = 2;
  const queue: number[] = [];
  let nodes = 0;
  let aborted = false;

  const setEnd = (v: number, val: number) => {
    trail.push(T_END, v, end[v]);
    end[v] = val;
  };
  const setLen = (v: number, val: number) => {
    trail.push(T_LEN, v, len[v]);
    len[v] = val;
  };

  const assign = (e: number, val: 1 | 2): boolean => {
    if (st[e] === val) return true;
    if (st[e] !== 0) return false;
    const a = g.ea[e];
    const b = g.eb[e];
    trail.push(T_EDGE, e, 0);
    st[e] = val;
    unk[a]--;
    unk[b]--;
    queue.push(a, b);
    if (val === 2) return true;
    yes[a]++;
    yes[b]++;
    const ea = end[a];
    const eb = end[b];
    if (ea === b) return false; // 閉路
    const l = len[a] + len[b];
    setEnd(ea, eb);
    setEnd(eb, ea);
    setLen(ea, l);
    setLen(eb, l);
    const terminalsJoined = (ea === g.s && eb === g.t) || (ea === g.t && eb === g.s);
    if (terminalsJoined && l !== N) return false;
    // 新しい断片の両端を直接結ぶ辺は閉路になるので禁止
    for (const f of g.adj[ea]) if (otherEnd(g, f, ea) === eb && st[f] === 0 && !assign(f, 2)) return false;
    return true;
  };

  const undoTo = (mark: number) => {
    while (trail.length > mark) {
      const old = trail.pop()!;
      const i = trail.pop()!;
      const type = trail.pop()!;
      if (type === T_EDGE) {
        const v = st[i];
        st[i] = old;
        unk[g.ea[i]]++;
        unk[g.eb[i]]++;
        if (v === 1) {
          yes[g.ea[i]]--;
          yes[g.eb[i]]--;
        }
      } else if (type === T_END) end[i] = old;
      else len[i] = old;
    }
  };

  const propagate = (): boolean => {
    while (queue.length) {
      const v = queue.pop()!;
      const need = g.need[v];
      if (yes[v] > need || yes[v] + unk[v] < need) return false;
      if (unk[v] === 0) continue;
      if (yes[v] === need) {
        for (const e of g.adj[v]) if (st[e] === 0 && !assign(e, 2)) return false;
      } else if (yes[v] + unk[v] === need) {
        for (const e of g.adj[v]) if (st[e] === 0 && !assign(e, 1)) return false;
      }
    }
    return true;
  };

  const seen = new Int32Array(N);
  let stamp = 0;
  const stack = new Int32Array(N);
  const connected = (): boolean => {
    stamp++;
    let sp = 0;
    stack[sp++] = 0;
    seen[0] = stamp;
    let n = 1;
    while (sp) {
      const v = stack[--sp];
      for (const e of g.adj[v]) {
        if (st[e] === 2) continue;
        const u = otherEnd(g, e, v);
        if (seen[u] !== stamp) {
          seen[u] = stamp;
          n++;
          stack[sp++] = u;
        }
      }
    }
    return n === N;
  };

  const extract = (): number[] => {
    const path = [g.s];
    let prev = -1;
    let v = g.s;
    while (v !== g.t) {
      let next = -1;
      for (const e of g.adj[v]) {
        if (st[e] !== 1) continue;
        const u = otherEnd(g, e, v);
        if (u !== prev) next = u;
      }
      prev = v;
      v = next;
      path.push(v);
    }
    return path;
  };

  const search = () => {
    if (++nodes > nodeLimit) {
      aborted = true;
      return;
    }
    if (!propagate() || !connected()) return;
    // 分岐するマス：残りの候補が最も少ないもの
    let pick = -1;
    let bestScore = Infinity;
    for (let v = 0; v < N; v++) {
      const rest = g.need[v] - yes[v];
      if (rest <= 0 || unk[v] === 0) continue;
      const score = unk[v] - rest;
      if (score < bestScore) {
        bestScore = score;
        pick = v;
        if (score <= 1) break;
      }
    }
    if (pick < 0) {
      solutions.push(extract());
      return;
    }
    let edge = -1;
    for (const e of g.adj[pick]) if (st[e] === 0) {
      edge = e;
      break;
    }
    for (const val of [1, 2] as const) {
      const mark = trail.length;
      queue.length = 0;
      if (assign(edge, val)) search();
      queue.length = 0;
      undoTo(mark);
      if (aborted || solutions.length >= maxSolutions) return;
    }
  };

  // 初期状態：全マスを伝播キューへ
  for (let v = 0; v < N; v++) queue.push(v);
  search();

  let status: SolveStatus;
  if (solutions.length >= 2) status = 'multiple';
  else if (aborted) status = 'timeout';
  else status = solutions.length === 1 ? 'unique' : 'none';
  return { status, solutions, nodes };
}
