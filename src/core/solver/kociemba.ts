/**
 * Kociemba's two-phase algorithm for the 3×3×3 cube.
 *
 * Phase 1 brings the cube into the subgroup G1 = <U,D,R2,L2,F2,B2> using the
 * coordinates (corner twist, edge flip, UD-slice position) and two pruning tables.
 * Phase 2 solves inside G1 using (corner permutation, UD-edge permutation,
 * slice-edge permutation) and two more pruning tables.
 */
import {
  SOLVED_CUBIE,
  SOLVED_SLICE_RANK,
  applyMoveToCubie,
  cloneCubie,
  cubieValidity,
  invertCubie,
  isCubieSolved,
  permRank,
  permUnrank,
  subsetRank,
  subsetUnrank,
  type CubieArray,
} from './cubie3';

export const KOCIEMBA_MOVE_NAMES = [
  'U', 'U2', "U'",
  'R', 'R2', "R'",
  'F', 'F2', "F'",
  'D', 'D2', "D'",
  'L', 'L2', "L'",
  'B', 'B2', "B'",
];

const FACE_AXIS = [0, 1, 2, 0, 1, 2];

export type KociembaMoveCubes = {
  /** 18 moves in KOCIEMBA_MOVE_NAMES order (piece-at-position after applying move to solved). */
  moves: CubieArray[];
};

export type KociembaTables = {
  twistMove: Uint16Array; // 2187 * 18
  flipMove: Uint16Array; // 2048 * 18
  sliceMove: Uint16Array; // 495 * 18
  cpMove: Uint16Array; // 40320 * 10
  epMove: Uint16Array; // 40320 * 10
  spMove: Uint8Array; // 24 * 10
  pruneTwistSlice: Uint8Array; // 2187 * 495
  pruneFlipSlice: Uint8Array; // 2048 * 495
  pruneCpSlice: Uint8Array; // 40320 * 24
  pruneEpSlice: Uint8Array; // 40320 * 24
};

/** Build the 18 move cubes from the 6 quarter-turn cubes. */
export function buildKociembaMoveCubes(quarterTurns: Record<string, CubieArray>): KociembaMoveCubes {
  const faces = ['U', 'R', 'F', 'D', 'L', 'B'];
  const moves: CubieArray[] = [];
  for (const f of faces) {
    const q = quarterTurns[f];
    const q2 = applyMoveToCubie(q, q);
    const q3 = applyMoveToCubie(q2, q);
    moves.push(q, q2, q3);
  }
  return { moves };
}

const PHASE2_MOVES = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16];

function buildAllowed(moveCount: number, faceOf: (m: number) => number): number[][] {
  const allowed: number[][] = [];
  for (let m = 0; m < moveCount; m++) {
    const fm = faceOf(m);
    const list: number[] = [];
    for (let n = 0; n < moveCount; n++) {
      const fn = faceOf(n);
      if (fn === fm) continue;
      // opposite faces on the same axis: only allow increasing face order
      if (FACE_AXIS[fn] === FACE_AXIS[fm] && fn < fm) continue;
      list.push(n);
    }
    allowed.push(list);
  }
  return allowed;
}

export function buildKociembaTables(
  moveCubes: KociembaMoveCubes,
  onProgress?: (fraction: number, label: string) => void,
): KociembaTables {
  const moves = moveCubes.moves;
  // ---- corner orientation move table (2187 × 18) ----
  const twistMove = new Uint16Array(2187 * 18);
  for (let t = 0; t < 2187; t++) {
    const co = new Array(8).fill(0);
    let x = t;
    let sum = 0;
    for (let i = 0; i < 7; i++) {
      co[i] = x % 3;
      x = Math.floor(x / 3);
      sum += co[i];
    }
    co[7] = (3 - (sum % 3)) % 3;
    for (let m = 0; m < 18; m++) {
      const mc = moves[m].co;
      const mcp = moves[m].cp;
      let nt = 0;
      let pow = 1;
      for (let i = 0; i < 7; i++) {
        nt += ((co[mcp[i]] + mc[i]) % 3) * pow;
        pow *= 3;
      }
      twistMove[t * 18 + m] = nt;
    }
  }
  onProgress?.(0.12, 'corner orientation table');

  // ---- edge orientation move table (2048 × 18) ----
  const flipMove = new Uint16Array(2048 * 18);
  for (let f = 0; f < 2048; f++) {
    const eo = new Array(12).fill(0);
    let x = f;
    let sum = 0;
    for (let i = 0; i < 11; i++) {
      eo[i] = x & 1;
      x >>= 1;
      sum += eo[i];
    }
    eo[11] = sum & 1;
    for (let m = 0; m < 18; m++) {
      const mep = moves[m].ep;
      const meo = moves[m].eo;
      let nf = 0;
      for (let i = 0; i < 11; i++) {
        if ((eo[mep[i]] + meo[i]) & 1) nf |= 1 << i;
      }
      flipMove[f * 18 + m] = nf;
    }
  }
  onProgress?.(0.24, 'edge orientation table');

  // ---- slice position move table (495 × 18) ----
  const sliceMove = new Uint16Array(495 * 18);
  const sliceSubsets: number[][] = [];
  for (let s = 0; s < 495; s++) sliceSubsets.push(subsetUnrank(s));
  for (let s = 0; s < 495; s++) {
    const inSet = new Uint8Array(12);
    for (const p of sliceSubsets[s]) inSet[p] = 1;
    for (let m = 0; m < 18; m++) {
      const mep = moves[m].ep;
      const ns: number[] = [];
      for (let i = 0; i < 12; i++) {
        const piece = mep[i];
        if (piece >= 8 && piece <= 11) ns.push(i);
      }
      // The above computes positions of slice pieces after move m applied to a cube
      // whose slice pieces are at positions where? We need S' = { i : mep[i] in S }.
      const ns2: number[] = [];
      for (let i = 0; i < 12; i++) if (inSet[mep[i]]) ns2.push(i);
      void ns;
      sliceMove[s * 18 + m] = subsetRank(ns2);
    }
  }
  onProgress?.(0.32, 'slice table');

  // ---- corner permutation table (40320 × 10) ----
  const cpMove = new Uint16Array(40320 * 10);
  for (let c = 0; c < 40320; c++) {
    const cp = permUnrank(c, 8);
    for (let mi = 0; mi < 10; mi++) {
      const mcp = moves[PHASE2_MOVES[mi]].cp;
      const np = new Array(8);
      for (let i = 0; i < 8; i++) np[i] = cp[mcp[i]];
      cpMove[c * 10 + mi] = permRank(np);
    }
  }
  onProgress?.(0.48, 'corner permutation table');

  // ---- UD edge permutation table (40320 × 10) ----
  const epMove = new Uint16Array(40320 * 10);
  for (let e = 0; e < 40320; e++) {
    const ep = permUnrank(e, 8);
    for (let mi = 0; mi < 10; mi++) {
      const mep = moves[PHASE2_MOVES[mi]].ep;
      const np = new Array(8);
      for (let i = 0; i < 8; i++) np[i] = ep[mep[i]];
      epMove[e * 10 + mi] = permRank(np);
    }
  }
  onProgress?.(0.64, 'edge permutation table');

  // ---- slice edge permutation table (24 × 10) ----
  const spMove = new Uint8Array(24 * 10);
  for (let s = 0; s < 24; s++) {
    const sp = permUnrank(s, 4);
    for (let mi = 0; mi < 10; mi++) {
      const mep = moves[PHASE2_MOVES[mi]].ep;
      const np = new Array(4);
      for (let i = 0; i < 4; i++) np[i] = sp[mep[8 + i] - 8];
      spMove[s * 10 + mi] = permRank(np);
    }
  }

  // ---- pruning tables ----
  onProgress?.(0.68, 'pruning table: twist × slice');
  const pruneTwistSlice = buildPrune2(2187, 495, 18, twistMove, sliceMove, 0, SOLVED_SLICE_RANK);
  onProgress?.(0.76, 'pruning table: flip × slice');
  const pruneFlipSlice = buildPrune2(2048, 495, 18, flipMove, sliceMove, 0, SOLVED_SLICE_RANK);
  onProgress?.(0.85, 'pruning table: corners × slice (phase 2)');
  const pruneCpSlice = buildPrune2(40320, 24, 10, cpMove, spMove, 0, 0);
  onProgress?.(0.94, 'pruning table: edges × slice (phase 2)');
  const pruneEpSlice = buildPrune2(40320, 24, 10, epMove, spMove, 0, 0);
  onProgress?.(1, 'done');

  return {
    twistMove,
    flipMove,
    sliceMove,
    cpMove,
    epMove,
    spMove,
    pruneTwistSlice,
    pruneFlipSlice,
    pruneCpSlice,
    pruneEpSlice,
  };
}

function buildPrune2(
  nA: number,
  nB: number,
  numMoves: number,
  moveA: Uint16Array | Uint8Array,
  moveB: Uint16Array | Uint8Array,
  goalA: number,
  goalB: number,
): Uint8Array {
  const size = nA * nB;
  const dist = new Uint8Array(size).fill(255);
  const queue = new Int32Array(size);
  let head = 0;
  let tail = 0;
  const goal = goalA * nB + goalB;
  dist[goal] = 0;
  queue[tail++] = goal;
  while (head < tail) {
    const s = queue[head++];
    const d = dist[s] + 1;
    const a = (s / nB) | 0;
    const b = s - a * nB;
    const baseA = a * numMoves;
    const baseB = b * numMoves;
    for (let m = 0; m < numMoves; m++) {
      const ns = moveA[baseA + m] * nB + moveB[baseB + m];
      if (dist[ns] === 255) {
        dist[ns] = d;
        queue[tail++] = ns;
      }
    }
  }
  return dist;
}

export type KociembaOptions = {
  maxTimeMs?: number;
  maxDepth1?: number;
  targetLength?: number;
  onProgress?: (info: { phase: number; depth1: number; best: number | null; nodes: number; leaves: number; p2nodes: number }) => void;
};

export function encodeTwist(co: number[]): number {
  let t = 0;
  let p = 1;
  for (let i = 0; i < 7; i++) {
    t += co[i] * p;
    p *= 3;
  }
  return t;
}
export function encodeFlip(eo: number[]): number {
  let f = 0;
  for (let i = 0; i < 11; i++) if (eo[i]) f |= 1 << i;
  return f;
}

export class Kociemba {
  readonly quarterTurns: Record<string, CubieArray>;
  private allowed1: number[][];
  private allowed2: number[][];
  private faceOf18 = (m: number) => (m / 3) | 0;
  private faceOf10 = (m: number) => {
    const orig = PHASE2_MOVES[m];
    return (orig / 3) | 0;
  };

  constructor(
    public moveCubes: KociembaMoveCubes,
    public tables: KociembaTables,
    quarterTurns: Record<string, CubieArray>,
  ) {
    this.quarterTurns = quarterTurns;
    this.allowed1 = buildAllowed(18, this.faceOf18);
    this.allowed2 = buildAllowed(10, this.faceOf10);
  }

  solve(state: CubieArray, opts: KociembaOptions = {}): string[] {
    const validity = cubieValidity(state);
    if (!validity.valid) throw new Error(`Unsolvable 3×3 state: ${validity.errors.join('; ')}`);
    if (isCubieSolved(state)) return [];
    const maxTimeMs = opts.maxTimeMs ?? 1800;
    const start = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const t = this.tables;

    let twist = encodeTwist(state.co);
    let flip = encodeFlip(state.eo);
    let slice = SOLVED_SLICE_RANK;
    {
      const pos: number[] = [];
      for (let i = 0; i < 12; i++) if (state.ep[i] >= 8) pos.push(i);
      slice = subsetRank(pos);
    }
    const h1 = Math.max(
      t.pruneTwistSlice[twist * 495 + slice],
      t.pruneFlipSlice[flip * 495 + slice],
    );
    if (h1 === 255) throw new Error('Unsolvable 3×3 state (phase-1 coordinate unreachable)');

    const ALL10 = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
    const ALL18 = Array.from({ length: 18 }, (_, i) => i);
    const path1: number[] = [];
    const bestRef: { value: string[] | null } = { value: null };
    let nodes = 0;
    let leaves = 0;
    let p2nodes = 0;
    let firstFound = false;
    const maxDepth1 = opts.maxDepth1 ?? 12;

    const record = (moves: string[]) => {
      const simplified = quickSimplify(moves);
      if (!bestRef.value || simplified.length < bestRef.value.length) bestRef.value = simplified;
    };

    // Phase 2 search from a G1 state. Returns moves (strings) or null.
    const solvePhase2 = (limit: number, budget: number): string[] | null => {
      // Build cubie state by applying phase-1 path to the original state.
      let cs = cloneCubie(state);
      for (const m of path1) cs = applyMoveToCubie(cs, this.moveCubes.moves[m]);
      // coordinates
      const cpR = permRank(cs.cp);
      const epR = permRank(cs.ep.slice(0, 8));
      const spR = permRank(cs.ep.slice(8, 12).map((p) => p - 8));
      const h2 = Math.max(t.pruneCpSlice[cpR * 24 + spR], t.pruneEpSlice[epR * 24 + spR]);
      if (h2 > limit) return null;
      let localNodes = 0;
      p2nodes += 1;
      const found: number[] = [];
      let aborted = false;
      const dfs2 = (cp: number, ep: number, sp: number, depth: number, lastMove: number): boolean => {
        if (depth === 0) return cp === 0 && ep === 0 && sp === 0;
        if (++localNodes > budget) {
          aborted = true;
          return false;
        }
        p2nodes++;
        const allowed = lastMove < 0 ? ALL10 : this.allowed2[lastMove];
        const nd = depth - 1;
        for (const m of allowed) {
          const ncp = t.cpMove[cp * 10 + m];
          const nep = t.epMove[ep * 10 + m];
          const nsp = t.spMove[sp * 10 + m];
          const h = Math.max(t.pruneCpSlice[ncp * 24 + nsp], t.pruneEpSlice[nep * 24 + nsp]);
          if (h > nd) continue;
          found.push(m);
          if (dfs2(ncp, nep, nsp, nd, m)) return true;
          found.pop();
          if (aborted) return false;
        }
        return false;
      };
      for (let d = h2; d <= limit; d++) {
        found.length = 0;
        if (dfs2(cpR, epR, spR, d, -1)) {
          return found.map((m) => KOCIEMBA_MOVE_NAMES[PHASE2_MOVES[m]]);
        }
        if (aborted) return null;
      }
      return null;
    };

    const evaluateLeaf = (depth1: number) => {
      leaves++;
      const remaining = bestRef.value ? bestRef.value.length - depth1 - 1 : 18;
      if (remaining < 0) return;
      let limit = Math.min(remaining, 18);
      if (limit < 0) return;
      const budget = firstFound ? 30000 : 2_000_000;
      let res = solvePhase2(limit, budget);
      if (!res && limit < 18 && !firstFound) {
        res = solvePhase2(18, 4_000_000);
      }
      if (res) {
        firstFound = true;
        const p1 = path1.map((m) => KOCIEMBA_MOVE_NAMES[m]);
        record([...p1, ...res]);
      }
    };

    const dfs1 = (tw: number, fl: number, sl: number, depth: number, lastMove: number): void => {
      if (depth === 0) {
        if (tw === 0 && fl === 0 && sl === SOLVED_SLICE_RANK) evaluateLeaf(path1.length);
        return;
      }
      nodes++;
      const allowed = lastMove < 0 ? ALL18 : this.allowed1[lastMove];
      const nd = depth - 1;
      for (const m of allowed) {
        const ntw = t.twistMove[tw * 18 + m];
        const nfl = t.flipMove[fl * 18 + m];
        const nsl = t.sliceMove[sl * 18 + m];
        const h = Math.max(t.pruneTwistSlice[ntw * 495 + nsl], t.pruneFlipSlice[nfl * 495 + nsl]);
        if (h > nd) continue;
        path1.push(m);
        dfs1(ntw, nfl, nsl, nd, m);
        path1.pop();
      }
    };

    for (let d1 = h1; d1 <= maxDepth1; d1++) {
      const curBest = bestRef.value;
      if (curBest && d1 >= curBest.length) break;
      if (firstFound && now() - start > maxTimeMs) break;
      if (curBest && opts.targetLength && curBest.length <= opts.targetLength) break;
      if (curBest && now() - start > maxTimeMs * 0.5) break;
      path1.length = 0;
      dfs1(twist, flip, slice, d1, -1);
      opts.onProgress?.({ phase: 1, depth1: d1, best: bestRef.value ? bestRef.value.length : null, nodes, leaves, p2nodes });
    }

    if (!bestRef.value) throw new Error('Kociemba search failed to find a solution within limits');
    return bestRef.value;
  }

  /** Solve with an exhaustive fallback; used when the fast search is constrained. */
  solveGuaranteed(state: CubieArray, opts: KociembaOptions = {}): string[] {
    try {
      return this.solve(state, { maxTimeMs: 1800, maxDepth1: 12, ...opts });
    } catch {
      // Relaxed exhaustive run
      return this.solve(state, { maxTimeMs: 120000, maxDepth1: 13, targetLength: 0, ...opts });
    }
  }
}

/** Cancel/merge consecutive moves on the same face in a list of move names. */
export function quickSimplify(moves: string[]): string[] {
  const parsed = moves.map((name) => {
    const last = name[name.length - 1];
    const base = last === "'" || last === '2' ? name.slice(0, -1) : name;
    const amt = last === "'" ? 3 : last === '2' ? 2 : 1;
    return { base, amt };
  });
  const stack: { base: string; amt: number }[] = [];
  for (const m of parsed) {
    const top = stack[stack.length - 1];
    if (top && top.base === m.base) {
      const amt = (top.amt + m.amt) % 4;
      stack.pop();
      if (amt !== 0) stack.push({ base: m.base, amt });
    } else stack.push({ ...m });
  }
  return stack.map((m) => (m.amt === 1 ? m.base : m.amt === 2 ? `${m.base}2` : `${m.base}'`));
}

/** Invert a list of Kociemba move names. */
export function invertMoveNames(moves: string[]): string[] {
  return [...moves].reverse().map((name) => {
    const last = name[name.length - 1];
    if (last === "'") return name.slice(0, -1);
    if (last === '2') return name;
    return `${name}'`;
  });
}

export { SOLVED_CUBIE, invertCubie, PHASE2_MOVES };
