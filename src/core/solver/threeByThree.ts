/**
 * 3×3×3 solver wrapper around the app's own two-phase Kociemba implementation.
 */
import type { PuzzleDef, Solution } from '../puzzles/types';
import { applyMoves, isStrictlySolved } from '../state';
import { faceletsToCubie, stickerStateToFacelets } from './cubie3';
import { getKociemba } from './kociembaInstance';

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

export function solveThreeByThree(puzzle: PuzzleDef, state: Uint8Array): Solution {
  const t0 = now();
  if (puzzle.id !== '3x3') throw new Error('solveThreeByThree expects the 3x3 puzzle definition');
  if (isStrictlySolved(puzzle, state)) return { moves: [], method: 'kociemba', ms: 0, optimal: false, notes: 'Already solved.' };
  const cubie = faceletsToCubie(stickerStateToFacelets(puzzle, state));
  const { solver, buildMs } = getKociemba();
  let names: string[];
  try {
    names = solver.solveGuaranteed(cubie, { maxTimeMs: 2500, maxDepth1: 12 });
  } catch (e) {
    throw new Error(`3×3 solver failed: ${e instanceof Error ? e.message : String(e)}`);
  }
  const defs = names.map((name) => {
    const mv = puzzle.moveByName[name];
    if (!mv) throw new Error(`Kociemba produced unknown move "${name}"`);
    return mv;
  });
  const after = applyMoves(state, defs);
  if (!isStrictlySolved(puzzle, after)) throw new Error('3×3 solver produced a solution that does not solve the cube');
  return {
    moves: defs.map((m) => m.name),
    method: 'kociemba',
    ms: now() - t0,
    notes: `Two-phase Kociemba search with the app's own tables (tables built in ${Math.round(buildMs)} ms).`,
  };
}
