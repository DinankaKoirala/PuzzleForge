/**
 * Exact-table solver toolkit: build product coordinates from piece groups and run
 * breadth-first search over the reachable state space. Used by puzzles small enough
 * for an exact distance table (2×2×2, Tower 2×2×3, Pyraminx, Skewb, Ivy Cube).
 */
import { permRank, permUnrank } from './cubie3';
import type { PieceModel, PieceState } from './pieceModel';

export type Factor = {
  name: string;
  size: number;
  /** trans[moveName][value] = next value */
  trans: Record<string, Int32Array>;
  encode(state: PieceState): number;
};

function closedGroup(model: PieceModel, group: number[], moves: string[]): Map<number, number> {
  const posIndex = new Map<number, number>();
  group.forEach((p, i) => posIndex.set(p, i));
  for (const m of moves) {
    const pm = model.positionMove[m];
    for (const p of group) {
      if (!posIndex.has(pm[p])) throw new Error(`Position group is not closed under move ${m}`);
    }
  }
  return posIndex;
}

/** Permutation factor over a group of positions (labels are the group's solved pieces). */
export function permFactor(
  model: PieceModel,
  name: string,
  group: number[],
  moves: string[],
  opts: { reachableOnly?: boolean } = {},
): Factor {
  const g = group.length;
  const posIndex = closedGroup(model, group, moves);
  // label of a piece = index of its solved position within the group (piece id = solved position)
  const pieceLabel = new Map<number, number>();
  group.forEach((p, i) => pieceLabel.set(p, i));
  const applyOrder = (order: number[], m: string): number[] => {
    const pm = model.positionMove[m];
    const out = new Array<number>(g);
    for (let i = 0; i < g; i++) {
      const q = posIndex.get(pm[group[i]])!;
      out[q] = order[i];
    }
    return out;
  };
  const trans: Record<string, Int32Array> = {};
  if (opts.reachableOnly) {
    const solved = Array.from({ length: g }, (_, i) => i);
    const list: number[][] = [solved];
    const indexByKey = new Map<string, number>([[solved.join(','), 0]]);
    for (let qi = 0; qi < list.length; qi++) {
      const ord = list[qi];
      for (const m of moves) {
        const nxt = applyOrder(ord, m);
        const key = nxt.join(',');
        if (!indexByKey.has(key)) {
          indexByKey.set(key, list.length);
          list.push(nxt);
        }
      }
    }
    const size = list.length;
    const enc = new Int32Array(0);
    void enc;
    for (const m of moves) {
      const t = new Int32Array(size);
      for (let i = 0; i < size; i++) t[i] = indexByKey.get(applyOrder(list[i], m).join(','))!;
      trans[m] = t;
    }
    return {
      name,
      size,
      trans,
      encode(state) {
        const order = new Array<number>(g);
        for (let i = 0; i < g; i++) order[i] = pieceLabel.get(state.pieces[group[i]])!;
        const idx = indexByKey.get(order.join(','));
        if (idx === undefined) throw new Error(`Permutation outside reachable set for factor ${name}`);
        return idx;
      },
    };
  }
  const size = factorial(g);
  for (const m of moves) {
    const t = new Int32Array(size);
    for (let r = 0; r < size; r++) {
      const ord = permUnrank(r, g);
      t[r] = permRank(applyOrder(ord, m));
    }
    trans[m] = t;
  }
  return {
    name,
    size,
    trans,
    encode(state) {
      const order = new Array<number>(g);
      for (let i = 0; i < g; i++) order[i] = pieceLabel.get(state.pieces[group[i]])!;
      return permRank(order);
    },
  };
}

/** Orientation factor over a group of positions (fixed or permuted). */
export function oriFactor(
  model: PieceModel,
  name: string,
  group: number[],
  mod: number,
  moves: string[],
  opts: { reachableOnly?: boolean } = {},
): Factor {
  const g = group.length;
  const posIndex = closedGroup(model, group, moves);
  let size = 1;
  for (let i = 0; i < g; i++) size *= mod;
  const applyCode = (code: number, m: string): number => {
    const pm = model.positionMove[m];
    const od = model.oriDelta[m];
    let out = 0;
    let pow = 1;
    for (let i = 0; i < g; i++) {
      const old = code % mod;
      code = (code - old) / mod;
      const q = posIndex.get(pm[group[i]])!;
      const v = (old + od[group[i]]) % mod;
      out += v * Math.pow(mod, q);
      pow *= mod;
    }
    void pow;
    return out;
  };
  const trans: Record<string, Int32Array> = {};
  if (opts.reachableOnly) {
    const list: number[] = [0];
    const idxByCode = new Map<number, number>([[0, 0]]);
    for (let qi = 0; qi < list.length; qi++) {
      for (const m of moves) {
        const nxt = applyCode(list[qi], m);
        if (!idxByCode.has(nxt)) {
          idxByCode.set(nxt, list.length);
          list.push(nxt);
        }
      }
    }
    const compact = list.length;
    for (const m of moves) {
      const t = new Int32Array(compact);
      for (let i = 0; i < compact; i++) t[i] = idxByCode.get(applyCode(list[i], m))!;
      trans[m] = t;
    }
    return {
      name,
      size: compact,
      trans,
      encode(state) {
        let code = 0;
        for (let i = 0; i < g; i++) code += state.oris[group[i]] * Math.pow(mod, i);
        const idx = idxByCode.get(code);
        if (idx === undefined) throw new Error(`Orientation outside reachable set for factor ${name}`);
        return idx;
      },
    };
  }
  for (const m of moves) {
    const t = new Int32Array(size);
    for (let c = 0; c < size; c++) t[c] = applyCode(c, m);
    trans[m] = t;
  }
  return {
    name,
    size,
    trans,
    encode(state) {
      let code = 0;
      for (let i = 0; i < g; i++) code += state.oris[group[i]] * Math.pow(mod, i);
      return code;
    },
  };
}

const FACT_CACHE: number[] = [1];
export function factorial(n: number): number {
  while (FACT_CACHE.length <= n) FACT_CACHE.push(FACT_CACHE[FACT_CACHE.length - 1] * FACT_CACHE.length);
  return FACT_CACHE[n];
}

export type ProductCoords = {
  factors: Factor[];
  strides: Int32Array;
  total: number;
  moveNames: string[];
  /** scaledTrans[mi][fi][v] = trans * stride */
  scaled: Int32Array[][];
};

export function combineFactors(factors: Factor[], moveNames: string[]): ProductCoords {
  const strides = new Int32Array(factors.length);
  let total = 1;
  for (let i = 0; i < factors.length; i++) {
    strides[i] = total;
    total *= factors[i].size;
  }
  const scaled: Int32Array[][] = moveNames.map((m, mi) => factors.map((f, fi) => {
    const t = new Int32Array(f.size);
    const src = f.trans[m];
    if (!src) throw new Error(`Factor ${f.name} has no transition for move ${m}`);
    for (let v = 0; v < f.size; v++) t[v] = src[v] * strides[fi];
    void mi;
    return t;
  }));
  return { factors, strides, total, moveNames, scaled };
}

export function encodeProduct(coords: ProductCoords, state: PieceState): number[] {
  return coords.factors.map((f) => f.encode(state));
}

export function productIndex(coords: ProductCoords, vals: number[]): number {
  let idx = 0;
  for (let i = 0; i < vals.length; i++) idx += vals[i] * coords.strides[i];
  return idx;
}

export type ProductBfsResult = {
  dist: Uint8Array;
  reached: number;
  maxDist: number;
  ms: number;
};

export function runProductBfs(coords: ProductCoords, onProgress?: (reached: number, depth: number) => void): ProductBfsResult {
  const t0 = Date.now();
  const { factors, total, moveNames, scaled } = coords;
  const dist = new Uint8Array(total).fill(255);
  const nf = factors.length;
  dist[0] = 0;
  let frontier = new Int32Array(1);
  frontier[0] = 0;
  let frontierLen = 1;
  let reached = 1;
  let depth = 0;
  const vals = new Int32Array(nf);
  const nextVals = new Int32Array(nf);
  const sizes = factors.map((f) => f.size);
  while (frontierLen > 0) {
    let next = new Int32Array(Math.max(1024, frontierLen * 2));
    let nextLen = 0;
    for (let k = 0; k < frontierLen; k++) {
      const idx = frontier[k];
      let rem = idx;
      for (let i = 0; i < nf; i++) {
        const s = sizes[i];
        const v = rem % s;
        vals[i] = v;
        rem = (rem - v) / s;
      }
      for (let mi = 0; mi < moveNames.length; mi++) {
        let nidx = 0;
        const tables = scaled[mi];
        for (let i = 0; i < nf; i++) nidx += tables[i][vals[i]];
        if (dist[nidx] === 255) {
          dist[nidx] = depth + 1;
          if (nextLen === next.length) {
            const grown = new Int32Array(next.length * 2);
            grown.set(next);
            next = grown;
          }
          next[nextLen++] = nidx;
          reached++;
        }
      }
    }
    void nextVals;
    frontier = next;
    frontierLen = nextLen;
    depth++;
    onProgress?.(reached, depth);
  }
  return { dist, reached, maxDist: depth - 1, ms: Date.now() - t0 };
}

/** Greedy descent through the exact distance table. Returns moves from start to solved. */
export function reconstructSolution(coords: ProductCoords, dist: Uint8Array, startVals: number[]): string[] {
  const { factors, moveNames, scaled } = coords;
  const nf = factors.length;
  let vals = [...startVals];
  let idx = productIndex(coords, vals);
  if (dist[idx] === 255) throw new Error('Puzzle state is not reachable by legal moves');
  const out: string[] = [];
  let guard = 0;
  while (dist[idx] !== 0) {
    if (guard++ > 100) throw new Error('Distance table descent did not terminate');
    const d = dist[idx];
    let moved = false;
    for (let mi = 0; mi < moveNames.length; mi++) {
      const tables = scaled[mi];
      const nvals = new Array<number>(nf);
      let nidx = 0;
      for (let i = 0; i < nf; i++) {
        const nv = factors[i].trans[moveNames[mi]][vals[i]];
        nvals[i] = nv;
        nidx += nv * coords.strides[i];
      }
      void tables;
      if (dist[nidx] === d - 1) {
        out.push(moveNames[mi]);
        vals = nvals;
        idx = nidx;
        moved = true;
        break;
      }
    }
    if (!moved) throw new Error('No descending move found in distance table');
  }
  return out;
}
