/**
 * Standard 3×3 cubie model (Kociemba convention) plus conversion from sticker states.
 *
 * Corners: URF UFL ULB UBR DFR DLF DBL DRB
 * Edges:   UR UF UL UB DR DF DL DB FR FL BL BR
 */
import type { PuzzleDef } from '../puzzles/types';
import { cubeStickerIndex } from '../puzzles/cube';

export type CubieArray = {
  cp: number[];
  co: number[];
  ep: number[];
  eo: number[];
};

const cornerFacelet: [number, number, number][] = [
  [8, 9, 20], // URF  (U9, R1, F3)
  [6, 18, 38], // UFL (U7, F1, L3)
  [0, 36, 47], // ULB (U1, L1, B3)
  [2, 45, 11], // UBR (U3, B1, R3)
  [29, 26, 15], // DFR (D3, F9, R7)
  [27, 44, 24], // DLF (D1, L9, F7)
  [33, 53, 42], // DBL (D7, B9, L7)
  [35, 17, 51], // DRB (D9, R9, B7)
];

const cornerColor: [number, number, number][] = [
  [0, 1, 2], // URF
  [0, 2, 4], // UFL
  [0, 4, 5], // ULB
  [0, 5, 1], // UBR
  [3, 2, 1], // DFR
  [3, 4, 2], // DLF
  [3, 5, 4], // DBL
  [3, 1, 5], // DRB
];

const edgeFacelet: [number, number][] = [
  [5, 10], // UR
  [7, 19], // UF
  [3, 37], // UL
  [1, 46], // UB
  [32, 16], // DR
  [28, 25], // DF
  [30, 43], // DL
  [34, 52], // DB
  [23, 12], // FR
  [21, 41], // FL
  [50, 39], // BL
  [48, 14], // BR
];

const edgeColor: [number, number][] = [
  [0, 1], // UR
  [0, 2], // UF
  [0, 4], // UL
  [0, 5], // UB
  [3, 1], // DR
  [3, 2], // DF
  [3, 4], // DL
  [3, 5], // DB
  [2, 1], // FR
  [2, 4], // FL
  [5, 4], // BL
  [5, 1], // BR
];

export const SOLVED_CUBIE: CubieArray = {
  cp: [0, 1, 2, 3, 4, 5, 6, 7],
  co: [0, 0, 0, 0, 0, 0, 0, 0],
  ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
};

function colorKey(a: number[]): string {
  return [...a].sort((x, y) => x - y).join(',');
}

const cornerPieceByColors = new Map<string, number>();
cornerColor.forEach((c, i) => cornerPieceByColors.set(colorKey(c), i));
const edgePieceByColors = new Map<string, number>();
edgeColor.forEach((c, i) => edgePieceByColors.set(colorKey(c), i));

/** 54-element facelet colour array (U R F D L B, row-major) → cubie arrays. */
export function faceletsToCubie(facelets: ArrayLike<number>): CubieArray {
  const res: CubieArray = {
    cp: new Array(8).fill(-1),
    co: new Array(8).fill(0),
    ep: new Array(12).fill(-1),
    eo: new Array(12).fill(0),
  };
  for (let i = 0; i < 8; i++) {
    const c = cornerFacelet[i].map((f) => facelets[f]);
    const key = colorKey(c);
    const piece = cornerPieceByColors.get(key);
    if (piece === undefined) throw new Error(`Invalid corner colour combination at position ${i}: ${c.join(',')}`);
    const pc = cornerColor[piece];
    // Find rotation k such that c === [pc[k], pc[k+1], pc[k+2]]
    let ori = -1;
    for (let k = 0; k < 3; k++) {
      if (c[0] === pc[k] && c[1] === pc[(k + 1) % 3] && c[2] === pc[(k + 2) % 3]) {
        ori = k;
        break;
      }
    }
    if (ori < 0) throw new Error(`Corner ${i} has impossible sticker order (mirrored piece)`);
    res.cp[i] = piece;
    res.co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const c = edgeFacelet[i].map((f) => facelets[f]);
    const piece = edgePieceByColors.get(colorKey(c));
    if (piece === undefined) throw new Error(`Invalid edge colour combination at position ${i}: ${c.join(',')}`);
    const pc = edgeColor[piece];
    res.ep[i] = piece;
    res.eo[i] = c[0] === pc[0] && c[1] === pc[1] ? 0 : 1;
  }
  return res;
}

/** Convert our 3×3 sticker state into the 54-facelet colour array. */
export function stickerStateToFacelets(cube: PuzzleDef, state: Uint8Array): number[] {
  const out: number[] = [];
  // U1..U9 R1..R9 F1..F9 D1..D9 L1..L9 B1..B9
  const order: [string, string][] = [
    ['U', 'U'],
    ['R', 'R'],
    ['F', 'F'],
  ];
  void order;
  const faces = ['U', 'R', 'F', 'D', 'L', 'B'];
  for (const f of faces) for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) out.push(state[cubeStickerIndex(cube, f as never, r, c)]);
  return out;
}

export function cloneCubie(c: CubieArray): CubieArray {
  return { cp: [...c.cp], co: [...c.co], ep: [...c.ep], eo: [...c.eo] };
}

export function multiplyCubie(a: CubieArray, b: CubieArray): CubieArray {
  // Apply b then a to the solved cube (a after b), matching Kociemba's cornerMultiply(a,b).
  const r: CubieArray = { cp: new Array(8), co: new Array(8), ep: new Array(12), eo: new Array(12) };
  for (let i = 0; i < 8; i++) {
    r.cp[i] = a.cp[b.cp[i]];
    r.co[i] = (a.co[b.cp[i]] + b.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    r.ep[i] = a.ep[b.ep[i]];
    r.eo[i] = (a.eo[b.ep[i]] + b.eo[i]) % 2;
  }
  return r;
}

/** Apply a single move (cubie transform) to a cubie state (new[i] = old[m[i]]). */
export function applyMoveToCubie(state: CubieArray, move: CubieArray): CubieArray {
  const r: CubieArray = { cp: new Array(8), co: new Array(8), ep: new Array(12), eo: new Array(12) };
  for (let i = 0; i < 8; i++) {
    r.cp[i] = state.cp[move.cp[i]];
    r.co[i] = (state.co[move.cp[i]] + move.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    r.ep[i] = state.ep[move.ep[i]];
    r.eo[i] = (state.eo[move.ep[i]] + move.eo[i]) % 2;
  }
  return r;
}

export function invertCubie(c: CubieArray): CubieArray {
  const r: CubieArray = { cp: new Array(8), co: new Array(8), ep: new Array(12), eo: new Array(12) };
  for (let i = 0; i < 8; i++) {
    r.cp[c.cp[i]] = i;
    r.co[c.cp[i]] = (3 - c.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    r.ep[c.ep[i]] = i;
    r.eo[c.ep[i]] = (2 - c.eo[i]) % 2;
  }
  return r;
}

export function isCubieSolved(c: CubieArray): boolean {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

/** Verify the mathematical validity constraints of a cubie state. */
export function cubieValidity(c: CubieArray): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  if (new Set(c.cp).size !== 8) errors.push('Corner pieces are missing or duplicated');
  if (new Set(c.ep).size !== 12) errors.push('Edge pieces are missing or duplicated');
  const csum = c.co.reduce((a, b) => a + b, 0) % 3;
  if (csum !== 0) errors.push(`Corner twist sum is ${csum} (mod 3), expected 0`);
  const esum = c.eo.reduce((a, b) => a + b, 0) % 2;
  if (esum !== 0) errors.push(`Edge flip sum is ${esum} (mod 2), expected 0`);
  if (errors.length === 0) {
    const cpar = permParity(c.cp);
    const epar = permParity(c.ep);
    if (cpar !== epar) errors.push('Corner and edge permutation parities do not match');
  }
  return { valid: errors.length === 0, errors };
}

export function permParity(p: number[]): number {
  let par = 0;
  const seen = new Array(p.length).fill(false);
  for (let i = 0; i < p.length; i++) {
    if (seen[i]) continue;
    let len = 0;
    let j = i;
    while (!seen[j]) {
      seen[j] = true;
      j = p[j];
      len++;
    }
    if (len > 1) par ^= (len - 1) & 1;
  }
  return par;
}

// ---------- permutation ranking (Lehmer code) ----------
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320, 362880];

export function permRank(p: number[]): number {
  const n = p.length;
  let rank = 0;
  for (let i = 0; i < n; i++) {
    let smaller = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) smaller++;
    rank += smaller * FACT[n - 1 - i];
  }
  return rank;
}

export function permUnrank(rank: number, n: number): number[] {
  const elems = Array.from({ length: n }, (_, i) => i);
  const p: number[] = [];
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const idx = Math.floor(rank / f);
    rank %= f;
    p.push(elems.splice(idx, 1)[0]);
  }
  return p;
}

export const C40 = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((n) => [0, 1, 2, 3, 4].map((k) => choose(n, k)));

function choose(n: number, k: number): number {
  if (k > n) return 0;
  if (k === 0) return 1;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return Math.round(r);
}

/** Rank a 4-subset of 12 positions (combinadic). */
export function subsetRank(s: number[]): number {
  const a = [...s].sort((x, y) => x - y);
  return C40[a[0]][1] + C40[a[1]][2] + C40[a[2]][3] + C40[a[3]][4];
}

export function subsetUnrank(rank: number): number[] {
  const out: number[] = [];
  let r = rank;
  for (let k = 4; k >= 1; k--) {
    let a = 11;
    while (a >= 0 && C40[a][k] > r) a--;
    out.unshift(a);
    r -= C40[a][k];
  }
  return out;
}

export const SOLVED_SLICE_SUBSET = [8, 9, 10, 11];
export const SOLVED_SLICE_RANK = subsetRank(SOLVED_SLICE_SUBSET); // 494
