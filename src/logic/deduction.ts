import { type Graph, otherEnd } from './graph';

/**
 * Deduction Engine：定義された論理的推論ルールのみで問題を解く。
 * 推測による分岐探索・総当たりは行わない。Solver とは独立。
 *
 * 各接続（辺）の状態： 0 = 未確定 / 1 = 接続確定 / 2 = 接続不可
 */
export const UNKNOWN = 0;
export const YES = 1;
export const NO = 2;
export type EdgeState = typeof UNKNOWN | typeof YES | typeof NO;

export type RuleId =
  | 'saturated'
  | 'forced'
  | 'no-loop'
  | 'early-finish'
  | 'bridge'
  | 'region-count'
  | 'region-parity';

export interface RuleInfo {
  /** 難しさの段階（1 が最も局所的） */
  tier: number;
  /** 難易度スコアへの重み */
  weight: number;
  name: string;
  description: string;
}

export const RULES: Record<RuleId, RuleInfo> = {
  saturated: {
    tier: 1,
    weight: 0,
    name: '接続数の充足',
    description:
      'このマスは必要な接続数（通常マスは2本、水源・排水口は1本）をすでに満たしています。残りの方向には接続できません。',
  },
  forced: {
    tier: 1,
    weight: 0.1,
    name: '接続候補の不足',
    description: 'このマスに残っている接続候補は必要な数ちょうどです。すべての候補への接続が確定します。',
  },
  'no-loop': {
    tier: 2,
    weight: 1,
    name: '閉路の禁止',
    description: 'この2マスはすでに同じ流路でつながっています。接続すると独立した閉路ができてしまいます。',
  },
  'early-finish': {
    tier: 2,
    weight: 2,
    name: '早すぎる完成の禁止',
    description: 'ここを接続すると、すべてのマスを通る前に水源と排水口がつながってしまいます。',
  },
  bridge: {
    tier: 3,
    weight: 3,
    name: '孤立の禁止',
    description: 'この接続を使わないと、盤面の一部が流路から切り離されてしまいます。',
  },
  'region-count': {
    tier: 4,
    weight: 5,
    name: '領域の出入り',
    description:
      '色付きの領域に出入りできる接続は限られています。領域内の水源・排水口の数から、出入りの回数（偶奇）が決まります。',
  },
  'region-parity': {
    tier: 5,
    weight: 7,
    name: '市松模様の偶奇',
    description:
      '流路は市松模様の白と黒を交互に通ります。領域内の白黒の数の差から、どの色のマスで領域に出入りするかが決まります。',
  },
};

export interface Change {
  edge: number;
  value: typeof YES | typeof NO;
}

export interface Step {
  rule: RuleId;
  /** 推論の対象となったマス（領域ルールでは領域全体） */
  cells: number[];
  changes: Change[];
  /** 推論の連鎖の深さ */
  depth: number;
}

export interface DeduceResult {
  status: 'solved' | 'stuck' | 'contradiction';
  state: Uint8Array;
  steps: Step[];
  contradiction?: { rule: RuleId; cells: number[] };
}

export interface DeduceOptions {
  /** 初期状態（プレイヤーの盤面から推論を始める場合など） */
  initial?: Uint8Array;
  /** 使用するルール（既定はすべて） */
  rules?: readonly RuleId[];
  maxSteps?: number;
}

type Finding =
  | { rule: RuleId; cells: number[]; changes: Change[]; global?: boolean }
  | { rule: RuleId; cells: number[]; contradiction: true };

interface Ctx {
  g: Graph;
  st: Uint8Array;
  enabled: Set<RuleId>;
}

// ---------------------------------------------------------------- 局所ルール

function countAt(ctx: Ctx, v: number): [number, number] {
  let y = 0;
  let u = 0;
  for (const e of ctx.g.adj[v]) {
    if (ctx.st[e] === YES) y++;
    else if (ctx.st[e] === UNKNOWN) u++;
  }
  return [y, u];
}

function unknownAt(ctx: Ctx, v: number): number[] {
  return ctx.g.adj[v].filter((e) => ctx.st[e] === UNKNOWN);
}

function ruleSaturated(ctx: Ctx): Finding | null {
  const { g } = ctx;
  for (let v = 0; v < g.N; v++) {
    const [y, u] = countAt(ctx, v);
    if (y > g.need[v]) return { rule: 'saturated', cells: [v], contradiction: true };
    if (y === g.need[v] && u > 0)
      return { rule: 'saturated', cells: [v], changes: unknownAt(ctx, v).map((edge) => ({ edge, value: NO })) };
  }
  return null;
}

function ruleForced(ctx: Ctx): Finding | null {
  const { g } = ctx;
  for (let v = 0; v < g.N; v++) {
    const [y, u] = countAt(ctx, v);
    if (y + u < g.need[v]) return { rule: 'forced', cells: [v], contradiction: true };
    if (u > 0 && y + u === g.need[v])
      return { rule: 'forced', cells: [v], changes: unknownAt(ctx, v).map((edge) => ({ edge, value: YES })) };
  }
  return null;
}

// ---------------------------------------------------------------- 流路の連結成分

function yesComponents(ctx: Ctx) {
  const { g, st } = ctx;
  const parent = Int32Array.from({ length: g.N }, (_, i) => i);
  const size = new Int32Array(g.N).fill(1);
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  for (let e = 0; e < g.E; e++) {
    if (st[e] !== YES) continue;
    const a = find(g.ea[e]);
    const b = find(g.eb[e]);
    if (a === b) continue;
    parent[a] = b;
    size[b] += size[a];
  }
  return { find, size };
}

function ruleNoLoop(ctx: Ctx): Finding | null {
  const { g, st } = ctx;
  const { find } = yesComponents(ctx);
  for (let e = 0; e < g.E; e++) {
    if (st[e] !== UNKNOWN) continue;
    if (find(g.ea[e]) === find(g.eb[e]))
      return { rule: 'no-loop', cells: [g.ea[e], g.eb[e]], changes: [{ edge: e, value: NO }] };
  }
  return null;
}

function ruleEarlyFinish(ctx: Ctx): Finding | null {
  const { g, st } = ctx;
  const { find, size } = yesComponents(ctx);
  const rs = find(g.s);
  const rt = find(g.t);
  if (rs === rt) return null;
  for (let e = 0; e < g.E; e++) {
    if (st[e] !== UNKNOWN) continue;
    const a = find(g.ea[e]);
    const b = find(g.eb[e]);
    if (((a === rs && b === rt) || (a === rt && b === rs)) && size[rs] + size[rt] < g.N)
      return { rule: 'early-finish', cells: [g.ea[e], g.eb[e]], changes: [{ edge: e, value: NO }] };
  }
  return null;
}

// ---------------------------------------------------------------- 橋（孤立の禁止）

/** 接続不可でない辺からなるグラフの橋を求める。skip の辺は存在しないものとして扱う */
function findBridges(g: Graph, st: Uint8Array, skip = -1): { bridges: number[]; components: number } {
  const N = g.N;
  const disc = new Int32Array(N).fill(-1);
  const low = new Int32Array(N);
  const bridges: number[] = [];
  let time = 0;
  let components = 0;
  const stackV = new Int32Array(N);
  const stackPE = new Int32Array(N);
  const stackI = new Int32Array(N);
  for (let root = 0; root < N; root++) {
    if (disc[root] >= 0) continue;
    components++;
    let sp = 0;
    stackV[0] = root;
    stackPE[0] = -1;
    stackI[0] = 0;
    disc[root] = low[root] = time++;
    while (sp >= 0) {
      const v = stackV[sp];
      const adj = g.adj[v];
      if (stackI[sp] < adj.length) {
        const e = adj[stackI[sp]++];
        if (e === stackPE[sp] || e === skip || st[e] === NO) continue;
        const u = otherEnd(g, e, v);
        if (disc[u] < 0) {
          disc[u] = low[u] = time++;
          sp++;
          stackV[sp] = u;
          stackPE[sp] = e;
          stackI[sp] = 0;
        } else if (disc[u] < low[v]) low[v] = disc[u];
      } else {
        const pe = stackPE[sp];
        sp--;
        if (sp >= 0) {
          const p = stackV[sp];
          if (low[v] < low[p]) low[p] = low[v];
          if (low[v] > disc[p]) bridges.push(pe);
        }
      }
    }
  }
  return { bridges, components };
}

function ruleBridge(ctx: Ctx): Finding | null {
  const { g, st } = ctx;
  const { bridges, components } = findBridges(g, st);
  if (components > 1) return { rule: 'bridge', cells: [], contradiction: true };
  for (const e of bridges)
    if (st[e] === UNKNOWN)
      return { rule: 'bridge', cells: [g.ea[e], g.eb[e]], changes: [{ edge: e, value: YES }], global: true };
  return null;
}

// ---------------------------------------------------------------- 領域ルール

/**
 * 領域 R に対する出入りの推論。
 * 流路が R の境界を横切る回数を k、R 内の端点（水源・排水口）の数を tR とすると
 *  - k + tR は偶数（R 内の流路の断片は両端が境界か端点）
 *  - 断片の数 (k+tR)/2 は 1 以上（R が空でなく補集合も空でない）
 *  - 各断片は色を交互にたどるので、R 内の (色0の数 - 色1の数)*2 = (色0の端の数) - (色1の端の数)
 *    （端 = 端点、または横切る辺の R 側のマス）
 * 横切る辺を R 側マスの色で分類し、取りうる本数の組合せから確定する辺を求める。
 */
function regionCheck(ctx: Ctx, cells: number[], inR: Uint8Array): Finding | null {
  const { g, st } = ctx;
  if (cells.length < 2 || cells.length >= g.N) return null;
  let D = 0;
  let tR = 0;
  let termDiff = 0;
  let y0 = 0;
  let y1 = 0;
  const u0: number[] = [];
  const u1: number[] = [];
  for (const v of cells) {
    D += g.color[v] === 0 ? 1 : -1;
    if (v === g.s || v === g.t) {
      tR++;
      termDiff += g.color[v] === 0 ? 1 : -1;
    }
    for (const e of g.adj[v]) {
      if (st[e] === NO || inR[otherEnd(g, e, v)]) continue;
      const c = g.color[v];
      if (st[e] === YES) c === 0 ? y0++ : y1++;
      else (c === 0 ? u0 : u1).push(e);
    }
  }
  const ky = y0 + y1;
  const minK = tR === 1 ? 1 : 2;
  const evalFeasible = (useColor: boolean) => {
    let any = false;
    let min0 = Infinity;
    let max0 = -1;
    let min1 = Infinity;
    let max1 = -1;
    for (let a0 = 0; a0 <= u0.length; a0++)
      for (let a1 = 0; a1 <= u1.length; a1++) {
        const k = ky + a0 + a1;
        if ((k + tR) % 2 !== 0 || k < minK) continue;
        if (useColor && 2 * D !== termDiff + y0 + a0 - (y1 + a1)) continue;
        any = true;
        min0 = Math.min(min0, a0);
        max0 = Math.max(max0, a0);
        min1 = Math.min(min1, a1);
        max1 = Math.max(max1, a1);
      }
    if (!any) return null;
    const changes: Change[] = [];
    if (u0.length && min0 === u0.length) u0.forEach((edge) => changes.push({ edge, value: YES }));
    if (u0.length && max0 === 0) u0.forEach((edge) => changes.push({ edge, value: NO }));
    if (u1.length && min1 === u1.length) u1.forEach((edge) => changes.push({ edge, value: YES }));
    if (u1.length && max1 === 0) u1.forEach((edge) => changes.push({ edge, value: NO }));
    return changes;
  };
  if (ctx.enabled.has('region-count')) {
    const byCount = evalFeasible(false);
    if (byCount === null) return { rule: 'region-count', cells, contradiction: true };
    if (byCount.length) return { rule: 'region-count', cells, changes: byCount, global: true };
  }
  if (ctx.enabled.has('region-parity')) {
    const byColor = evalFeasible(true);
    if (byColor === null) return { rule: 'region-parity', cells, contradiction: true };
    if (byColor.length) return { rule: 'region-parity', cells, changes: byColor, global: true };
  }
  return null;
}

/** 連結成分を列挙（allowed[v] のマスのみ、接続不可でない辺で） */
function componentsWithin(ctx: Ctx, allowed: Uint8Array, skip1 = -1, skip2 = -1): number[][] {
  const { g, st } = ctx;
  const seen = new Uint8Array(g.N);
  const out: number[][] = [];
  for (let r = 0; r < g.N; r++) {
    if (!allowed[r] || seen[r]) continue;
    const comp = [r];
    seen[r] = 1;
    for (let q = 0; q < comp.length; q++) {
      const v = comp[q];
      for (const e of g.adj[v]) {
        if (st[e] === NO || e === skip1 || e === skip2) continue;
        const u = otherEnd(g, e, v);
        if (allowed[u] && !seen[u]) {
          seen[u] = 1;
          comp.push(u);
        }
      }
    }
    out.push(comp);
  }
  return out;
}

function checkRegions(ctx: Ctx, regions: number[][]): Finding | null {
  const inR = new Uint8Array(ctx.g.N);
  for (const cells of regions) {
    for (const v of cells) inR[v] = 1;
    const f = regionCheck(ctx, cells, inR);
    for (const v of cells) inR[v] = 0;
    if (f) return f;
  }
  return null;
}

/** 直線で盤面を切った各側の連結成分を領域とする */
function ruleRegionLines(ctx: Ctx): Finding | null {
  const { g } = ctx;
  const board = g.board;
  const sizes = [board.width, board.height, board.depth];
  for (let axis = 0; axis < 3; axis++) {
    for (let p = 0; p + 1 < sizes[axis]; p++) {
      const side = new Uint8Array(g.N);
      for (let v = 0; v < g.N; v++) side[v] = board.cells[v][axis] <= p ? 1 : 0;
      const other = side.map((x) => 1 - x);
      const f = checkRegions(ctx, [...componentsWithin(ctx, side), ...componentsWithin(ctx, other)]);
      if (f) return f;
    }
  }
  return null;
}

/** 2本の辺で切り離される領域（2辺カット）を領域とする */
function ruleRegionCuts(ctx: Ctx): Finding | null {
  const { g, st } = ctx;
  const base = findBridges(g, st);
  const isBridge = new Uint8Array(g.E);
  for (const e of base.bridges) isBridge[e] = 1;
  const all = new Uint8Array(g.N).fill(1);
  const seenPairs = new Set<number>();
  for (let e = 0; e < g.E; e++) {
    if (st[e] === NO || isBridge[e]) continue;
    const { bridges } = findBridges(g, st, e);
    for (const f of bridges) {
      const key = Math.min(e, f) * g.E + Math.max(e, f);
      if (seenPairs.has(key)) continue;
      seenPairs.add(key);
      const comps = componentsWithin(ctx, all, e, f);
      if (comps.length !== 2) continue;
      const smaller = comps[0].length <= comps[1].length ? comps[0] : comps[1];
      const fnd = checkRegions(ctx, [smaller]);
      if (fnd) return fnd;
    }
  }
  return null;
}

// ---------------------------------------------------------------- エンジン本体

const RULE_ORDER: { id: RuleId[]; fn: (ctx: Ctx) => Finding | null }[] = [
  { id: ['saturated'], fn: ruleSaturated },
  { id: ['forced'], fn: ruleForced },
  { id: ['no-loop'], fn: ruleNoLoop },
  { id: ['early-finish'], fn: ruleEarlyFinish },
  { id: ['bridge'], fn: ruleBridge },
  { id: ['region-count', 'region-parity'], fn: ruleRegionLines },
  { id: ['region-count', 'region-parity'], fn: ruleRegionCuts },
];

export const ALL_RULES: readonly RuleId[] = Object.keys(RULES) as RuleId[];

/** 確定した辺が条件を満たすハミルトン路になっているか */
export function isCompleteSolution(g: Graph, st: Uint8Array): boolean {
  const deg = new Int32Array(g.N);
  const adj: number[][] = Array.from({ length: g.N }, () => []);
  for (let e = 0; e < g.E; e++) {
    if (st[e] !== YES) continue;
    deg[g.ea[e]]++;
    deg[g.eb[e]]++;
    adj[g.ea[e]].push(g.eb[e]);
    adj[g.eb[e]].push(g.ea[e]);
  }
  for (let v = 0; v < g.N; v++) if (deg[v] !== g.need[v]) return false;
  const seen = new Uint8Array(g.N);
  const stack = [g.s];
  seen[g.s] = 1;
  let n = 1;
  while (stack.length) {
    const v = stack.pop()!;
    for (const u of adj[v])
      if (!seen[u]) {
        seen[u] = 1;
        n++;
        stack.push(u);
      }
  }
  return n === g.N;
}

export function deduce(g: Graph, opts: DeduceOptions = {}): DeduceResult {
  const st = opts.initial ? Uint8Array.from(opts.initial) : new Uint8Array(g.E);
  const enabled = new Set(opts.rules ?? ALL_RULES);
  const ctx: Ctx = { g, st, enabled };
  const steps: Step[] = [];
  const edgeDepth = new Int32Array(g.E);
  const maxSteps = opts.maxSteps ?? 100000;
  const order = RULE_ORDER.filter((r) => r.id.some((id) => enabled.has(id)));
  let globalDepth = 0;

  while (steps.length < maxSteps) {
    let found: Finding | null = null;
    for (const r of order) {
      found = r.fn(ctx);
      if (found) break;
    }
    if (!found) break;
    if ('contradiction' in found)
      return { status: 'contradiction', state: st, steps, contradiction: { rule: found.rule, cells: found.cells } };
    // 連鎖の深さ：局所ルールは対象マスの確定済み辺、大域ルールは盤面全体の確定済み辺に依存するとみなす
    let base = 0;
    if (found.global) base = globalDepth;
    else
      for (const v of found.cells) for (const e of g.adj[v]) if (st[e] !== UNKNOWN) base = Math.max(base, edgeDepth[e]);
    const depth = base + 1;
    for (const c of found.changes) {
      st[c.edge] = c.value;
      edgeDepth[c.edge] = depth;
    }
    globalDepth = Math.max(globalDepth, depth);
    steps.push({ rule: found.rule, cells: found.cells, changes: found.changes, depth });
  }

  if (st.every((x) => x !== UNKNOWN)) {
    if (!isCompleteSolution(g, st))
      return { status: 'contradiction', state: st, steps, contradiction: { rule: 'bridge', cells: [] } };
    return { status: 'solved', state: st, steps };
  }
  return { status: 'stuck', state: st, steps };
}
