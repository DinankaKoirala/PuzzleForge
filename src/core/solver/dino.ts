/**
 * Dino Cube solver — bidirectional breadth-first search.
 *
 * The Dino Cube's 12 edge pieces form an orbit encoded by (permutation, flips),
 * with 16 moves (8 corners × two directions). A meet-in-the-middle breadth-first
 * search from the scrambled state and from the solved state finds a shortest
 * meeting point within the search depth and stitches the two paths together
 * (inverting the path found from solved). Every answer is checked on the real
 * sticker state.
 */
import type { PuzzleDef, Solution } from '../puzzles/types';
import { applyMoves, isStrictlySolved } from '../state';
import { buildPieceModel, readPieceState, type PieceModel } from './pieceModel';

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

type DinoRuntime = {
  model: PieceModel;
  moveNames: string[];
  invName: Record<string, string>;
  /** Destination of the piece at each position for every move. */
  pm: Int32Array[];
  /** For every move: bitmask of source positions whose orientation flips. */
  odBits: Int32Array;
};

const cache = new Map<string, DinoRuntime>();

function getDinoRuntime(puzzle: PuzzleDef): DinoRuntime {
  const cached = cache.get(puzzle.id);
  if (cached) return cached;
  const moveNames = puzzle.moves.map((x) => x.name);
  const model = buildPieceModel(puzzle, moveNames);
  if (model.pieces.length !== 12) throw new Error(`Dino model must have 12 edge pieces, got ${model.pieces.length}`);
  const invName: Record<string, string> = {};
  for (const mv of puzzle.moves) {
    invName[mv.name] = puzzle.moves.find((x) => x.base === mv.base && (x.amount + mv.amount) % x.order === 0)?.name ?? mv.name;
  }
  const pm = moveNames.map((n) => {
    const src = model.positionMove[n];
    const out = new Int32Array(12);
    for (let p = 0; p < 12; p++) out[p] = src[p];
    return out;
  });
  const odBits = new Int32Array(moveNames.length);
  for (let mi = 0; mi < moveNames.length; mi++) {
    const od = model.oriDelta[moveNames[mi]];
    let bits = 0;
    for (let p = 0; p < 12; p++) if (od[p] & 1) bits |= 1 << p;
    odBits[mi] = bits;
  }
  const rt: DinoRuntime = { model, moveNames, invName, pm, odBits };
  cache.set(puzzle.id, rt);
  return rt;
}

const FACT12 = [1, 1, 2, 6, 24, 120, 720, 5040, 40320, 362880, 3628800, 39916800, 479001600];

/** Lehmer rank of a 12-element permutation. */
function rank12(arr: ArrayLike<number>): number {
  let rank = 0;
  for (let i = 0; i < 11; i++) {
    const v = arr[i];
    let smaller = 0;
    for (let j = i + 1; j < 12; j++) if (arr[j] < v) smaller++;
    rank += smaller * FACT12[11 - i];
  }
  return rank;
}

type Side = {
  count: number;
  index: Map<number, number>;
  parent: Int32Array;
  move: Int8Array;
};

function buildSide(rt: DinoRuntime, startPerm: Uint8Array, startBits: number, depth: number): Side {
  const { pm, odBits, moveNames } = rt;
  const nm = moveNames.length;
  const perms: Uint8Array[] = [startPerm.slice()];
  const bits: number[] = [startBits];
  const parentArr: number[] = [-1];
  const moveArr: number[] = [-1];
  const index = new Map<number, number>();
  index.set(rank12(startPerm) * 4096 + startBits, 0);
  let levelStart = 0;
  let levelEnd = 1;
  for (let d = 1; d <= depth; d++) {
    for (let ni = levelStart; ni < levelEnd; ni++) {
      const perm = perms[ni];
      const b = bits[ni];
      for (let mi = 0; mi < nm; mi++) {
        const m = pm[mi];
        const mb = odBits[mi];
        const nextPerm = new Uint8Array(12);
        let nb = 0;
        for (let p = 0; p < 12; p++) {
          const q = m[p];
          nextPerm[q] = perm[p];
          if (((b >> p) ^ (mb >> p)) & 1) nb |= 1 << q;
        }
        const key = rank12(nextPerm) * 4096 + nb;
        if (index.has(key)) continue;
        index.set(key, perms.length);
        perms.push(nextPerm);
        bits.push(nb);
        parentArr.push(ni);
        moveArr.push(mi);
      }
    }
    levelStart = levelEnd;
    levelEnd = perms.length;
    if (levelEnd === levelStart) break;
  }
  return { count: perms.length, index, parent: Int32Array.from(parentArr), move: Int8Array.from(moveArr) };
}

/** BFS from the start state; returns the meeting key/node once a state in `targets` is reached. */
function searchStart(
  rt: DinoRuntime,
  startPerm: Uint8Array,
  startBits: number,
  depth: number,
  targets: Map<number, number>,
): { key: number; startNode: number; startSide: Side } | null {
  const { pm, odBits, moveNames } = rt;
  const nm = moveNames.length;
  const perms: Uint8Array[] = [startPerm.slice()];
  const bits: number[] = [startBits];
  const parentArr: number[] = [-1];
  const moveArr: number[] = [-1];
  const index = new Map<number, number>();
  const rootKey = rank12(startPerm) * 4096 + startBits;
  index.set(rootKey, 0);
  if (targets.has(rootKey)) {
    return { key: rootKey, startNode: 0, startSide: { count: 1, index, parent: Int32Array.from(parentArr), move: Int8Array.from(moveArr) } };
  }
  let levelStart = 0;
  let levelEnd = 1;
  for (let d = 1; d <= depth; d++) {
    for (let ni = levelStart; ni < levelEnd; ni++) {
      const perm = perms[ni];
      const b = bits[ni];
      for (let mi = 0; mi < nm; mi++) {
        const m = pm[mi];
        const mb = odBits[mi];
        const nextPerm = new Uint8Array(12);
        let nb = 0;
        for (let p = 0; p < 12; p++) {
          const q = m[p];
          nextPerm[q] = perm[p];
          if (((b >> p) ^ (mb >> p)) & 1) nb |= 1 << q;
        }
        const key = rank12(nextPerm) * 4096 + nb;
        if (index.has(key)) continue;
        const id = perms.length;
        index.set(key, id);
        perms.push(nextPerm);
        bits.push(nb);
        parentArr.push(ni);
        moveArr.push(mi);
        if (targets.has(key)) {
          return { key, startNode: id, startSide: { count: perms.length, index, parent: Int32Array.from(parentArr), move: Int8Array.from(moveArr) } };
        }
      }
    }
    levelStart = levelEnd;
    levelEnd = perms.length;
    if (levelEnd === levelStart) break;
  }
  return null;
}

function pathFromSide(side: Side, node: number, moveNames: string[]): string[] {
  const rev: number[] = [];
  let cur = node;
  while (side.parent[cur] >= 0) {
    rev.push(side.move[cur]);
    cur = side.parent[cur];
  }
  return rev.reverse().map((mi) => moveNames[mi]);
}

export function solveDino(puzzle: PuzzleDef, state: Uint8Array): Solution {
  const t0 = now();
  if (puzzle.id !== 'dino') throw new Error('solveDino expects the dino puzzle definition');
  if (isStrictlySolved(puzzle, state)) return { moves: [], method: 'bidirectional-bfs', ms: 0, optimal: true, notes: 'Already solved.' };
  const rt = getDinoRuntime(puzzle);
  const ps = readPieceState(rt.model, state);
  const startPerm = Uint8Array.from(ps.pieces);
  let startBits = 0;
  for (let p = 0; p < 12; p++) if (ps.oris[p] & 1) startBits |= 1 << p;

  const solvedPerm = Uint8Array.from({ length: 12 }, (_, i) => i);
  let solvedDepth = 5;
  let startDepth = 5;
  for (let attempt = 0; attempt < 4; attempt++) {
    const solvedSide = buildSide(rt, solvedPerm, 0, solvedDepth);
    const hit = searchStart(rt, startPerm, startBits, startDepth, solvedSide.index);
    if (hit) {
      const first = pathFromSide(hit.startSide, hit.startNode, rt.moveNames);
      const meetNode = solvedSide.index.get(hit.key)!;
      const solvedToMeet = pathFromSide(solvedSide, meetNode, rt.moveNames);
      const second = solvedToMeet.reverse().map((n) => rt.invName[n]);
      const names = [...first, ...second];
      const defs = names.map((n) => {
        const mv = puzzle.moveByName[n];
        if (!mv) throw new Error(`Dino solver produced unknown move "${n}"`);
        return mv;
      });
      const after = applyMoves(state, defs);
      if (!isStrictlySolved(puzzle, after)) throw new Error('Dino solver produced a solution that does not solve the cube');
      return {
        moves: defs.map((m) => m.name),
        method: 'bidirectional-bfs',
        ms: now() - t0,
        optimal: true,
        notes: `Meet-in-the-middle BFS (depths ${startDepth} + ${solvedDepth}); the search visits states in breadth-first order, so the first meeting yields an optimal solution (${names.length} moves).`,
      };
    }
    if (attempt % 2 === 0) solvedDepth++;
    else startDepth++;
  }
  throw new Error('Dino solver could not find a solution within the bidirectional search limit');
}
