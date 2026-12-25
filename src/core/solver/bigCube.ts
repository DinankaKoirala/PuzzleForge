/**
 * 4×4 / 5×5 / 6×6 solver (reduction by orbits).
 *
 * Stage 1 (outer turns only)
 *   - odd N: read the 3×3 "facelet skeleton" (corners + middle edges/midges) and
 *     solve it with the app's own Kociemba implementation, which fixes all corners
 *     and all midge edges at once;
 *   - even N: solve the 8 corners with the app's exact 2×2 table solver.
 *
 * Stage 2 (orbit by orbit: wings and centre orbits)
 *   Each 24-piece orbit is treated as an unlabelled colour-permutation problem.
 *   We choose a colour-respecting bijection (swapping two equal-coloured
 *   destinations when needed to make it even), factor that even permutation into
 *   3-cycles, and realise every 3-cycle by conjugating a verified pure 3-cycle
 *   macro with a setup word found by breadth-first search on ordered triples of
 *   orbit positions. Pure macros only touch one orbit, so the stages compose.
 *
 * The complete move sequence is always replayed on the original sticker state
 * and must solve it strictly before it is returned.
 */
import type { MoveDef, PuzzleDef, Solution } from '../puzzles/types';
import { applyMove, applyMoves, isStrictlySolved, solvedState } from '../state';
import { buildCubePuzzle } from '../puzzles/cube';
import { faceletsToCubie } from './cubie3';
import { getKociemba } from './kociembaInstance';
import { getTwoByTwoTableSync, solveTwoByTwoNames } from './twoByTwo';

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

type Rec = { face: string; row: number; col: number; color: number; piece: number };

/** Verified pure 3-cycle macros. Their cycle is detected from the move effect at runtime. */
const MACROS: Record<number, { orbit: number; algs: string[] }[]> = {
  4: [
    { orbit: 1, algs: ["U L 2U L' U' L 2U' L'"] },
    { orbit: 2, algs: ["2U B 2R B' 2U' B 2R' B'"] },
  ],
  5: [
    { orbit: 1, algs: ["U L 2U L' U' L 2U' L'"] },
    { orbit: 3, algs: ["2U B 2R B' 2U' B 2R' B'"] },
    {
      orbit: 4,
      algs: [
        "Rw R2 Rw' Fw2 U2 2U2 U2 Fw2 Rw R2 Rw' Fw2 U2 2U2 U2 Fw2",
        "Fw2 L' U2 L Fw2 2L' L' 2R2 L 2L Fw2 L' U2 L Fw2 2L' L' 2R2 L 2L",
        "U' F 2F2 F' U Dw2 D R2 D' Dw2 U' F 2F2 F' U Dw2 D R2 D' Dw2",
      ],
    },
  ],
  6: [
    { orbit: 1, algs: ["U L 2U L' U' L 2U' L'"] },
    { orbit: 2, algs: ["U L 3U L' U' L 3U' L'"] },
    { orbit: 3, algs: ["2U B 2R B' 2U' B 2R' B'"] },
    { orbit: 4, algs: ["2U L' 3U L 2U' L' 3U' L"] },
    { orbit: 5, algs: ["2U L 3U L' 2U' L 3U' L'"] },
    { orbit: 6, algs: ["3U B 3R B' 3U' B 3R' B'"] },
  ],
};

type OrbitInfo = {
  slotsOf: number[][]; // global piece id -> sticker slots
  orbits: number[][]; // orbit index -> global piece ids (sorted)
  pieceOfSticker: Int32Array;
};

type OrbitPlan = {
  orbit: number;
  positions: number[];
  slots: number[][];
  isWing: boolean;
  /** For wings: arrivalFlip[home][pos] = 0/1 orientation of a labelled wing from home arriving at pos, -1 if unreachable. */
  arrivalFlip: Int16Array[];
  macroNames: string[][];
  macroCycles: [number, number, number][];
  /** triple BFS tables: action W with W(macro triple) = target triple */
  bfs: { parent: Int32Array; pmove: Int16Array; m: number }[];
};

type BigRuntime = {
  n: number;
  raw: OrbitInfo;
  baseNames: string[];
  /** baseLocal[amount][base][orbitIndex] = destination local index per local index */
  baseLocal: Record<string, Int32Array[]>[];
  plans: Map<number, OrbitPlan>;
};

const runtimeCache = new Map<string, BigRuntime>();

function buildOrbitInfo(puzzle: PuzzleDef): OrbitInfo {
  const recs = puzzle.meta.stickerRecords as Rec[];
  const slotsOf: number[][] = [];
  recs.forEach((r, i) => {
    (slotsOf[r.piece] ??= []).push(i);
  });
  const NP = slotsOf.length;
  const pieceOfSticker = new Int32Array(recs.length);
  for (let i = 0; i < recs.length; i++) pieceOfSticker[i] = recs[i].piece;
  const baseNames = Array.from(new Set(puzzle.moves.map((mv) => mv.base)));
  const basePiece: Record<string, Int32Array> = {};
  for (const b of baseNames) {
    const mv = puzzle.moves.find((x) => x.base === b && x.amount === 1) ?? puzzle.moveByName[b];
    if (!mv) throw new Error(`Missing base move ${b}`);
    const arr = new Int32Array(NP);
    for (let x = 0; x < NP; x++) arr[x] = recs[mv.perm[slotsOf[x][0]]].piece;
    basePiece[b] = arr;
  }
  const orbitPieceOf = new Int32Array(NP).fill(-1);
  const orbits: number[][] = [];
  for (let x = 0; x < NP; x++) {
    if (orbitPieceOf[x] >= 0) continue;
    const oi = orbits.length;
    const q = [x];
    orbitPieceOf[x] = oi;
    for (let h = 0; h < q.length; h++) {
      for (const b of baseNames) {
        const y = basePiece[b][q[h]];
        if (orbitPieceOf[y] < 0) {
          orbitPieceOf[y] = oi;
          q.push(y);
        }
      }
    }
    q.sort((a, b) => a - b);
    orbits.push(q);
  }
  return { slotsOf, orbits, pieceOfSticker };
}

function getBigRuntime(puzzle: PuzzleDef): BigRuntime {
  const cached = runtimeCache.get(puzzle.id);
  if (cached) return cached;
  const n = (puzzle.meta.cubeN as number) ?? puzzle.size ?? 4;
  const raw = buildOrbitInfo(puzzle);
  const baseNames = Array.from(new Set(puzzle.moves.map((mv) => mv.base)));
  const baseLocal: Record<string, Int32Array[]>[] = [{} as Record<string, Int32Array[]>, {}, {}, {}];
  const localMaps = raw.orbits.map((positions) => new Map(positions.map((gp, i) => [gp, i])));
  for (const b of baseNames) {
    for (let amt = 1; amt <= 3; amt++) {
      const mv = puzzle.moves.find((x) => x.base === b && x.amount === amt);
      if (!mv) throw new Error(`Missing move ${b} amount ${amt}`);
      const arrOverOrbits: Int32Array[] = raw.orbits.map((positions, oi) => {
        const arr = new Int32Array(positions.length);
        for (let i = 0; i < positions.length; i++) {
          const gp = positions[i];
          const destSt = mv.perm[raw.slotsOf[gp][0]];
          arr[i] = localMaps[oi].get(raw.pieceOfSticker[destSt])!;
        }
        return arr;
      });
      baseLocal[amt][b] = arrOverOrbits;
    }
  }
  const rt: BigRuntime = { n, raw, baseNames, baseLocal, plans: new Map() };
  runtimeCache.set(puzzle.id, rt);
  return rt;
}

/** Detect the destination 3-cycle (local indices) of a pure macro on one orbit. */
function detectMacroCycle(puzzle: PuzzleDef, raw: OrbitInfo, orbit: number, names: string[]): [number, number, number] {
  const positions = raw.orbits[orbit];
  const m = positions.length;
  const localOfGlobal = new Map<number, number>();
  for (let i = 0; i < m; i++) localOfGlobal.set(positions[i], i);
  let cur = positions.slice();
  for (const nm of names) {
    const mv = puzzle.moveByName[nm];
    if (!mv) throw new Error(`Macro uses unknown move ${nm}`);
    cur = cur.map((gp) => {
      const destSt = mv.perm[raw.slotsOf[gp][0]];
      const destPiece = raw.pieceOfSticker[destSt];
      if (!localOfGlobal.has(destPiece)) throw new Error(`Macro move ${nm} leaves orbit ${orbit}`);
      return destPiece;
    });
  }
  const dest = new Int32Array(m);
  for (let i = 0; i < m; i++) dest[i] = localOfGlobal.get(cur[i])!;
  const moved: number[] = [];
  for (let i = 0; i < m; i++) if (dest[i] !== i) moved.push(i);
  if (moved.length !== 3) throw new Error(`Macro on orbit ${orbit} is not a 3-cycle (moved ${moved.length})`);
  const x = moved[0];
  const y = dest[x];
  const z = dest[y];
  if (z === x || dest[z] !== x) throw new Error('Macro did not form a single 3-cycle');
  return [x, y, z];
}

/** Defensive check: macro must leave every other orbit completely fixed (including wing flips). */
function checkPureMacro(puzzle: PuzzleDef, raw: OrbitInfo, orbit: number, names: string[]): void {
  // Track labelled stickers through the word.
  const perm = new Int32Array(puzzle.stickers.length);
  for (let i = 0; i < perm.length; i++) perm[i] = i;
  for (const nm of names) {
    const mv = puzzle.moveByName[nm];
    const next = new Int32Array(perm.length);
    for (let i = 0; i < perm.length; i++) next[mv.perm[i]] = perm[i];
    perm.set(next);
  }
  for (let oi = 0; oi < raw.orbits.length; oi++) {
    if (oi === orbit) continue;
    for (const gp of raw.orbits[oi]) {
      for (const slot of raw.slotsOf[gp]) {
        const dest = perm[slot];
        const destPiece = raw.pieceOfSticker[dest];
        if (destPiece !== gp) throw new Error(`Macro for orbit ${orbit} also moves orbit ${oi}`);
        if (puzzle.stickers[dest].color !== puzzle.stickers[slot].color) {
          throw new Error(`Macro for orbit ${orbit} flips a piece in orbit ${oi}`);
        }
      }
    }
  }
}

function getPlan(rt: BigRuntime, puzzle: PuzzleDef, orbit: number): OrbitPlan {
  const cached = rt.plans.get(orbit);
  if (cached) return cached;
  const positions = rt.raw.orbits[orbit];
  const m = positions.length;
  const slots = positions.map((gp) => rt.raw.slotsOf[gp]);
  const isWing = slots[0].length === 2;
  let arrivalFlip: Int16Array[] = [];
  if (isWing) {
    // Orientation delta on this orbit for every base move and amount.
    const solved = solvedState(puzzle);
    const deltas: Record<string, Int32Array[]> = {};
    for (const b of rt.baseNames) {
      const mv = puzzle.moveByName[b] ?? puzzle.moves.find((x) => x.base === b && x.amount === 1)!;
      const lp1 = rt.baseLocal[1][b][orbit];
      const lp2 = rt.baseLocal[2][b][orbit];
      const d1 = new Int32Array(m);
      for (let p = 0; p < m; p++) {
        const q = lp1[p];
        const ds0 = mv.perm[slots[p][0]];
        const ds1 = mv.perm[slots[p][1]];
        if (rt.raw.pieceOfSticker[ds0] !== positions[q] || rt.raw.pieceOfSticker[ds1] !== positions[q]) {
          throw new Error(`Wing orientation tracking mismatch on orbit ${orbit}`);
        }
        d1[p] = ds0 === slots[q][0] ? 0 : 1;
      }
      const d2 = new Int32Array(m);
      for (let p = 0; p < m; p++) d2[p] = d1[p] ^ d1[lp1[p]];
      const d3 = new Int32Array(m);
      for (let p = 0; p < m; p++) d3[p] = d2[p] ^ d1[lp2[p]];
      deltas[b] = [new Int32Array(m), d1, d2, d3];
    }
    void solved;
    const allTrans: { map: Int32Array; delta: Int32Array }[] = [];
    for (const b of rt.baseNames) {
      for (let amt = 1; amt <= 3; amt++) allTrans.push({ map: rt.baseLocal[amt][b][orbit], delta: deltas[b][amt] });
    }
    arrivalFlip = [];
    for (let h = 0; h < m; h++) {
      const seen = new Int8Array(m * 2).fill(-1);
      seen[h * 2] = 0;
      const queue: number[] = [h * 2];
      for (let qi = 0; qi < queue.length; qi++) {
        const code = queue[qi];
        const pos = code >> 1;
        const fl = code & 1;
        for (const tr of allTrans) {
          const np = tr.map[pos];
          const nf = fl ^ tr.delta[pos];
          const nc = np * 2 + nf;
          if (seen[nc] < 0) {
            seen[nc] = 1;
            queue.push(nc);
          }
        }
      }
      const arr = new Int16Array(m).fill(-1);
      for (let pos = 0; pos < m; pos++) {
        const has0 = seen[pos * 2] >= 0;
        const has1 = seen[pos * 2 + 1] >= 0;
        if (has0 && has1) throw new Error('Wing orientation is not deterministic for (home, position)');
        if (has0) arr[pos] = 0;
        else if (has1) arr[pos] = 1;
        else throw new Error('Wing labelled position unreachable');
      }
      arrivalFlip.push(arr);
    }
  }
  const spec = (MACROS[rt.n] ?? []).find((s) => s.orbit === orbit);
  if (!spec) throw new Error(`No pure macros for ${rt.n}×${rt.n} orbit ${orbit}`);
  const macroNames: string[][] = [];
  const macroCycles: [number, number, number][] = [];
  const bfs: OrbitPlan['bfs'] = [];
  for (const alg of spec.algs) {
    const names = alg.split(/\s+/).filter(Boolean);
    checkPureMacro(puzzle, rt.raw, orbit, names);
    const cycle = detectMacroCycle(puzzle, rt.raw, orbit, names);
    macroNames.push(names);
    macroCycles.push(cycle);
    const total = m * m * m;
    const parent = new Int32Array(total).fill(-2);
    const pmove = new Int16Array(total).fill(-1);
    const start = (cycle[0] * m + cycle[1]) * m + cycle[2];
    parent[start] = -1;
    const queue = new Int32Array(total);
    queue[0] = start;
    let qh = 0;
    let qt = 1;
    const trans: { code: number; map: Int32Array }[] = [];
    rt.baseNames.forEach((b, bi) => {
      for (let amt = 1; amt <= 3; amt++) trans.push({ code: bi * 3 + (amt - 1), map: rt.baseLocal[amt][b][orbit] });
    });
    while (qh < qt) {
      const s = queue[qh++];
      const c = s % m;
      const t1 = (s - c) / m;
      const b0 = t1 % m;
      const a0 = (t1 - b0) / m;
      for (const tr of trans) {
        const na = tr.map[a0];
        const nb = tr.map[b0];
        const nc = tr.map[c];
        const ns = (na * m + nb) * m + nc;
        if (parent[ns] !== -2) continue;
        parent[ns] = s;
        pmove[ns] = tr.code;
        queue[qt++] = ns;
      }
    }
    bfs.push({ parent, pmove, m });
  }
  const plan: OrbitPlan = { orbit, positions, slots, isWing, arrivalFlip, macroNames, macroCycles, bfs };
  rt.plans.set(orbit, plan);
  return plan;
}

function amountName(base: string, amt: number): string {
  if (amt === 1) return base;
  if (amt === 2) return `${base}2`;
  if (amt === 3) return `${base}'`;
  return `${base}${amt}`;
}

/** Inverse of a move name, using the puzzle's base list (base may itself end in w or digits). */
function inverseName(bases: string[], tok: string): string {
  for (const b of [...bases].sort((x, y) => y.length - x.length)) {
    if (!tok.startsWith(b)) continue;
    const suf = tok.slice(b.length);
    if (suf === '') return amountName(b, 3);
    if (suf === '2') return tok;
    if (suf === "'") return b;
  }
  throw new Error(`Cannot invert move token ${tok}`);
}

function invertNames(bases: string[], word: string[]): string[] {
  return [...word].reverse().map((t) => inverseName(bases, t));
}

/** Recover the setup word W with W(macro triple) = target triple (a,b,c). */
function setupWord(rt: BigRuntime, plan: OrbitPlan, macroIdx: number, a: number, b: number, c: number): string[] | null {
  const { parent, pmove, m } = plan.bfs[macroIdx];
  let s = (a * m + b) * m + c;
  if (parent[s] === -2) return null;
  const rev: string[] = [];
  while (parent[s] !== -1) {
    const code = pmove[s];
    if (code < 0) return null;
    rev.push(amountName(rt.baseNames[Math.floor(code / 3)], (code % 3) + 1));
    s = parent[s];
  }
  rev.reverse();
  return rev;
}

/** Factor an even permutation g (source -> dest) into sequential 3-cycles. */
export function factorEvenPermutation(gIn: Int32Array | number[]): [number, number, number][] {
  const m = gIn.length;
  const rem = Int32Array.from(gIn);
  const out: [number, number, number][] = [];
  for (let guard = 0; guard < m * m; guard++) {
    let a = -1;
    for (let i = 0; i < m; i++) {
      if (rem[i] !== i) {
        a = i;
        break;
      }
    }
    if (a < 0) break;
    const b = rem[a];
    let c: number;
    if (rem[b] === a) {
      c = -1;
      for (let i = 0; i < m; i++) {
        if (i !== a && i !== b && rem[i] !== i) {
          c = i;
          break;
        }
      }
      if (c < 0) throw new Error('Odd permutation cannot be factored into 3-cycles');
    } else {
      c = rem[b];
    }
    out.push([a, b, c]);
    // rem <- rem ∘ C^{-1}, C = (a b c), C^{-1} maps a->c, c->b, b->a.
    const next = new Int32Array(m);
    for (let i = 0; i < m; i++) next[i] = rem[i];
    // rem'(x) = rem(C^{-1}(x))
    next[a] = rem[c];
    next[c] = rem[b];
    next[b] = rem[a];
    rem.set(next);
  }
  for (let i = 0; i < m; i++) if (rem[i] !== i) throw new Error('Failed to factor permutation');
  return out;
}

function permutationParity(p: Int32Array): number {
  const seen = new Uint8Array(p.length);
  let swaps = 0;
  for (let i = 0; i < p.length; i++) {
    if (seen[i]) continue;
    let len = 0;
    let j = i;
    while (!seen[j]) {
      seen[j] = 1;
      j = p[j];
      len++;
    }
    swaps += len - 1;
  }
  return swaps & 1;
}

function keyOfSlots(state: Uint8Array, slots: number[]): string {
  const cs = slots.map((s) => state[s]);
  cs.sort((a, b) => a - b);
  return cs.join(',');
}

/** Recover the labelled wing permutation (current position -> home position) from the sticker state. */
function wingPermutation(plan: OrbitPlan, state: Uint8Array, solved: Uint8Array): Int32Array {
  const m = plan.positions.length;
  const byKey = new Map<string, number[]>();
  for (let h = 0; h < m; h++) {
    const sl = plan.slots[h];
    const key = keyOfSlots(solved, sl);
    const list = byKey.get(key) ?? [];
    list.push(h);
    byKey.set(key, list);
  }
  const g = new Int32Array(m).fill(-1);
  const used = new Uint8Array(m);
  for (let r = 0; r < m; r++) {
    const sl = plan.slots[r];
    const vis0 = state[sl[0]];
    const vis1 = state[sl[1]];
    const key = [vis0, vis1].sort((a, b) => a - b).join(',');
    const candidates = byKey.get(key);
    if (!candidates) throw new Error(`Wing orbit ${plan.orbit}: colours ${key} cannot exist in this orbit`);
    let found = -1;
    for (const h of candidates) {
      const hsl = plan.slots[h];
      const hv0 = solved[hsl[0]];
      const hv1 = solved[hsl[1]];
      let actual: number;
      if (vis0 === hv0 && vis1 === hv1) actual = 0;
      else if (vis0 === hv1 && vis1 === hv0) actual = 1;
      else continue;
      if (plan.arrivalFlip[h][r] === actual) {
        if (found >= 0) throw new Error(`Wing orbit ${plan.orbit}: ambiguous labelled wing at position ${r}`);
        found = h;
      }
    }
    if (found < 0) throw new Error(`Wing orbit ${plan.orbit}: position ${r} holds an unreachable wing orientation`);
    if (used[found]) throw new Error(`Wing orbit ${plan.orbit}: duplicate labelled wing home ${found}`);
    used[found] = 1;
    g[r] = found;
  }
  return g;
}

/** Emit conjugated pure 3-cycle macros realising the even position permutation g. */
function emitPermutation(rt: BigRuntime, plan: OrbitPlan, g: Int32Array): string[] {
  const orbit = plan.orbit;
  const cycles = factorEvenPermutation(g);
  const out: string[] = [];
  for (const [a, b, c] of cycles) {
    let chosen = -1;
    let W: string[] | null = null;
    for (let mi = 0; mi < plan.macroNames.length; mi++) {
      W = setupWord(rt, plan, mi, a, b, c);
      if (W) {
        chosen = mi;
        break;
      }
    }
    if (chosen < 0 || !W) throw new Error(`Orbit ${orbit}: no setup word reaches 3-cycle (${a},${b},${c})`);
    const macro = plan.macroNames[chosen];
    // W maps macro triple -> target triple, so apply W^{-1}, macro, W.
    out.push(...invertNames(rt.baseNames, W), ...macro, ...W);
  }
  return out;
}

/** Solve one wing orbit with labelled orientations (parity must already be even). */
function solveWingOrbit(rt: BigRuntime, puzzle: PuzzleDef, orbit: number, state: Uint8Array, solved: Uint8Array): string[] {
  const plan = getPlan(rt, puzzle, orbit);
  const g = wingPermutation(plan, state, solved);
  if (permutationParity(g) !== 0) throw new Error(`Wing orbit ${orbit}: odd labelled permutation reached the 3-cycle solver`);
  return emitPermutation(rt, plan, g);
}

/** Solve one centre orbit as an unlabelled colour permutation. */
function solveOrbit(rt: BigRuntime, puzzle: PuzzleDef, orbit: number, state: Uint8Array, solved: Uint8Array): string[] {
  const plan = getPlan(rt, puzzle, orbit);
  const m = plan.positions.length;
  const curKeys = plan.slots.map((sl) => keyOfSlots(state, sl));
  const tgtKeys = plan.slots.map((sl) => keyOfSlots(solved, sl));
  const byKey = new Map<string, number[]>();
  tgtKeys.forEach((k, j) => {
    const list = byKey.get(k) ?? [];
    list.push(j);
    byKey.set(k, list);
  });
  const cursor = new Map<string, number>();
  const g = new Int32Array(m);
  const sourcesByKey = new Map<string, number[]>();
  for (let i = 0; i < m; i++) {
    const list = sourcesByKey.get(curKeys[i]) ?? [];
    list.push(i);
    sourcesByKey.set(curKeys[i], list);
  }
  for (let i = 0; i < m; i++) {
    const k = curKeys[i];
    const targets = byKey.get(k);
    if (!targets) throw new Error(`Orbit ${orbit}: colour combination ${k} cannot exist in this orbit`);
    const c = cursor.get(k) ?? 0;
    if (c >= targets.length) throw new Error(`Orbit ${orbit}: too many pieces with colours ${k}`);
    g[i] = targets[c];
    cursor.set(k, c + 1);
  }
  if (permutationParity(g) === 1) {
    let fixed = false;
    for (const list of sourcesByKey.values()) {
      if (list.length >= 2) {
        const i1 = list[0];
        const i2 = list[1];
        const tmp = g[i1];
        g[i1] = g[i2];
        g[i2] = tmp;
        fixed = true;
        break;
      }
    }
    if (!fixed) throw new Error(`Orbit ${orbit} has odd parity and no duplicate colour key to repair it`);
  }
  if (permutationParity(g) !== 0) throw new Error(`Orbit ${orbit}: parity repair failed`);
  return emitPermutation(rt, plan, g);
}

/** Read the 3×3 skeleton facelets (U R F D L B order) from an odd NxN sticker state. */
function skeletonFacelets(puzzle: PuzzleDef, state: Uint8Array): number[] {
  const n = (puzzle.meta.cubeN as number) ?? puzzle.size ?? 5;
  const idx = puzzle.meta.stickerIdxOf as Map<string, number>;
  const faces = ['U', 'R', 'F', 'D', 'L', 'B'] as const;
  const coords = [0, (n - 1) / 2, n - 1];
  const out: number[] = [];
  for (const f of faces) {
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        const i = idx.get(`${f}${coords[r]},${coords[c]}`);
        if (i === undefined) throw new Error(`Missing skeleton facelet ${f}(${coords[r]},${coords[c]})`);
        out.push(state[i]);
      }
    }
  }
  return out;
}

/** Project a big-cube state onto a 2×2 state (corner stickers only). */
function mapCornersTo2x2(puzzle: PuzzleDef, state: Uint8Array): Uint8Array {
  const p2 = buildCubePuzzle(2);
  const idxBig = puzzle.meta.stickerIdxOf as Map<string, number>;
  const n = (puzzle.meta.cubeN as number) ?? puzzle.size ?? 4;
  const bigCoords = [0, n - 1];
  const out = new Uint8Array(p2.stickers.length);
  const recs2 = p2.meta.stickerRecords as Rec[];
  recs2.forEach((r, i) => {
    const bi = idxBig.get(`${r.face}${bigCoords[r.row]},${bigCoords[r.col]}`);
    if (bi === undefined) throw new Error(`Missing big corner facelet ${r.face}${bigCoords[r.row]},${bigCoords[r.col]}`);
    out[i] = state[bi];
  });
  return out;
}

export async function solveBigCube(puzzle: PuzzleDef, state: Uint8Array, debugNoVerify = false): Promise<Solution> {
  const t0 = now();
  const n = (puzzle.meta.cubeN as number) ?? puzzle.size ?? 4;
  if (n < 4 || n > 6) throw new Error('solveBigCube supports 4×4–6×6 cubes');
  if (isStrictlySolved(puzzle, state)) return { moves: [], method: 'reduction', ms: 0, notes: 'Already solved.' };
  const rt = getBigRuntime(puzzle);
  const solved = solvedState(puzzle);
  const phases: { name: string; moves: string[] }[] = [];

  // ----- Stage 1 -----
  let stage1: string[];
  if (n % 2 === 1) {
    const cubie = faceletsToCubie(skeletonFacelets(puzzle, state));
    const { solver } = getKociemba();
    stage1 = solver.solveGuaranteed(cubie, { maxTimeMs: 3000, maxDepth1: 12 });
    phases.push({ name: 'Corners + midge edges (Kociemba outer turns)', moves: stage1 });
  } else {
    const p2 = buildCubePuzzle(2);
    const table = getTwoByTwoTableSync(p2);
    stage1 = await solveTwoByTwoNames(p2, mapCornersTo2x2(puzzle, state), table);
    phases.push({ name: 'Corners (exact 2×2 table, outer turns)', moves: stage1 });
  }
  const stage1Defs: MoveDef[] = stage1.map((nm) => {
    const mv = puzzle.moveByName[nm];
    if (!mv) throw new Error(`Big-cube stage 1 produced unknown move ${nm}`);
    return mv;
  });
  let cur = applyMoves(state, stage1Defs);

  // ----- Stage 2: wing parity normalisation, wings (labelled), then centres -----
  const wingOrbits: number[] = [];
  const centerOrbits: number[] = [];
  rt.raw.orbits.forEach((o, oi) => {
    if (o.length !== 24) return;
    if (rt.raw.slotsOf[o[0]].length === 2) wingOrbits.push(oi);
    else centerOrbits.push(oi);
  });
  const stage2: string[] = [];
  const parityFixNames = wingOrbits.length >= 2 ? ['2R', '3R'] : ['2R'];
  const parityUsed: string[] = [];
  for (let wi = 0; wi < wingOrbits.length; wi++) {
    const orbit = wingOrbits[wi];
    const plan = getPlan(rt, puzzle, orbit);
    let g = wingPermutation(plan, cur, solved);
    if (permutationParity(g) === 1) {
      const pname = parityFixNames[wi];
      const pmv = puzzle.moveByName[pname];
      if (!pmv) throw new Error(`Missing wing parity move ${pname}`);
      cur = applyMove(cur, pmv);
      parityUsed.push(pname);
      g = wingPermutation(plan, cur, solved);
      if (permutationParity(g) !== 0) throw new Error(`Wing parity move ${pname} did not repair orbit ${orbit}`);
    }
  }
  if (parityUsed.length) {
    stage2.push(...parityUsed);
    phases.push({ name: 'Wing parity normalisation (inner slice quarter turns)', moves: parityUsed });
  }
  for (const orbit of wingOrbits) {
    const names = solveWingOrbit(rt, puzzle, orbit, cur, solved);
    for (const nm of names) {
      const mv = puzzle.moveByName[nm];
      if (!mv) throw new Error(`Wing orbit ${orbit} solver produced unknown move ${nm}`);
      cur = applyMove(cur, mv);
    }
    stage2.push(...names);
    phases.push({ name: `Wing orbit ${orbit} (labelled permutation, pure 3-cycles)`, moves: names });
  }
  for (const orbit of centerOrbits) {
    const names = solveOrbit(rt, puzzle, orbit, cur, solved);
    for (const nm of names) {
      const mv = puzzle.moveByName[nm];
      if (!mv) throw new Error(`Centre orbit ${orbit} solver produced unknown move ${nm}`);
      cur = applyMove(cur, mv);
    }
    stage2.push(...names);
    phases.push({ name: `Centre orbit ${orbit} (colour permutation, pure 3-cycles)`, moves: names });
  }

  const all = [...stage1, ...stage2];
  const defs: MoveDef[] = all.map((nm) => {
    const mv = puzzle.moveByName[nm];
    if (!mv) throw new Error(`Big-cube solver produced unknown move ${nm}`);
    return mv;
  });
  const after = applyMoves(state, defs);
  if (!debugNoVerify && !isStrictlySolved(puzzle, after)) {
    let mismatch = 0;
    for (let i = 0; i < after.length; i++) if (after[i] !== solved[i]) mismatch++;
    throw new Error(`Big-cube solver produced a solution that does not solve the cube (${mismatch} stickers differ)`);
  }
  return {
    moves: all,
    method: 'reduction',
    ms: now() - t0,
    phases,
    notes:
      n % 2 === 1
        ? 'Reduction: corners + midges via Kociemba outer turns, then each wing/centre orbit solved independently with conjugated pure 3-cycles.'
        : 'Reduction: corners via the exact 2×2 table, then each wing/centre orbit solved independently with conjugated pure 3-cycles.',
  };
}
