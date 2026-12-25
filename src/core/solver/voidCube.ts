/**
 * Void Cube (3×3 with no centres) solver.
 *
 * A void cube has no fixed centres, so the visible pieces are only well defined
 * up to one of the 24 possible hidden centre orientations, and slice moves (M, E,
 * S) can leave the visible pieces in a state whose edge/corner parity disagrees
 * with any 3×3 centre frame. The solver therefore tries every hidden-centre frame
 * (and, when the visible pieces have odd relative parity, every single quarter
 * slice turn first) and solves the resulting legal 3×3 state with the app's own
 * Kociemba implementation. The first verified solution wins.
 */
import { buildCubePuzzle, cubeStickerIndex, type CubeFace } from '../puzzles/cube';
import { cubeRotations24 } from '../puzzles/rotations';
import type { MoveDef, PuzzleDef, Solution } from '../puzzles/types';
import { applyMoves, isStrictlySolved, solvedState } from '../state';
import { faceletsToCubie, cubieValidity } from './cubie3';
import { getKociemba } from './kociembaInstance';

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
const FACES: CubeFace[] = ['U', 'R', 'F', 'D', 'L', 'B'];
const PARITY_SLICES = ['M', "M'", 'E', "E'", 'S', "S'"];

type VoidContext = {
  centers: number[][]; // 24 assignments: colour index shown on each face U,R,F,D,L,B
};

let ctxCache: VoidContext | null = null;

function getContext(): VoidContext {
  if (ctxCache) return ctxCache;
  const standard = buildCubePuzzle(3);
  const solved = solvedState(standard);
  const rotations = cubeRotations24(standard.stickers);
  const centers: number[][] = [];
  const seen = new Set<string>();
  const centerIdx = FACES.map((f) => cubeStickerIndex(standard, f, 1, 1));
  for (const pg of rotations) {
    const rot = new Uint8Array(solved.length);
    for (let i = 0; i < solved.length; i++) rot[pg[i]] = solved[i];
    const colors = centerIdx.map((i) => rot[i]);
    const key = colors.join(',');
    if (!seen.has(key)) {
      seen.add(key);
      centers.push(colors);
    }
  }
  ctxCache = { centers };
  return ctxCache;
}

/** Build the 54-facelet array for a void state with a chosen hidden-centre colour assignment. */
function voidFacelets(puzzle: PuzzleDef, state: Uint8Array, centers: number[]): number[] {
  const out: number[] = [];
  for (let f = 0; f < FACES.length; f++) {
    const face = FACES[f];
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        if (r === 1 && c === 1) out.push(centers[f]);
        else out.push(state[cubeStickerIndex(puzzle, face, r, c)]);
      }
    }
  }
  return out;
}

export function solveVoidCube(puzzle: PuzzleDef, state: Uint8Array): Solution {
  const t0 = now();
  if (puzzle.id !== 'void') throw new Error('solveVoidCube expects the void puzzle definition');
  if (isStrictlySolved(puzzle, state)) return { moves: [], method: 'void-kociemba', ms: 0, notes: 'Already solved.' };
  const { solver } = getKociemba();
  const ctx = getContext();
  const candidates: (string | null)[] = [null, ...PARITY_SLICES];
  for (const slice of candidates) {
    const sliceDef: MoveDef[] = slice ? [puzzle.moveByName[slice]] : [];
    if (slice && !sliceDef[0]) continue;
    const base = slice ? applyMoves(state, sliceDef) : state;
    for (const centers of ctx.centers) {
      const cubie = faceletsToCubie(voidFacelets(puzzle, base, centers));
      const validity = cubieValidity(cubie);
      if (!validity.valid) continue;
      let names: string[];
      try {
        names = solver.solveGuaranteed(cubie, { maxTimeMs: 2500, maxDepth1: 12 });
      } catch {
        continue;
      }
      const all = slice ? [slice, ...names] : names;
      const defs: MoveDef[] = [];
      let bad = false;
      for (const nm of all) {
        const mv = puzzle.moveByName[nm];
        if (!mv) {
          bad = true;
          break;
        }
        defs.push(mv);
      }
      if (bad) continue;
      const after = applyMoves(state, defs);
      if (!isStrictlySolved(puzzle, after)) continue;
      return {
        moves: defs.map((m) => m.name),
        method: 'void-kociemba',
        ms: now() - t0,
        notes: `${slice ? `Started with a ${slice} slice turn to repair edge/corner parity, then solved with Kociemba in one of the 24 hidden-centre frames.` : 'Solved directly with Kociemba in one of the 24 hidden-centre frames.'}`,
      };
    }
  }
  throw new Error('Void Cube solver could not find a legal 3×3 frame for this state (it may be impossible)');
}
