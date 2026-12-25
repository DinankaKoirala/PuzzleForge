/**
 * Unified solver API. Dispatches to the puzzle-specific solver and ALWAYS replays
 * the returned move sequence on the original sticker state, verifying strict
 * solvedness before the solution is accepted.
 */
import type { PuzzleDef, Solution } from '../puzzles/types';
import { getPuzzle } from '../puzzles/index';
import { applyMoves, isStrictlySolved } from '../state';
import { solveTwoByTwo } from './twoByTwo';
import { solveThreeByThree } from './threeByThree';
import { solveVoidCube } from './voidCube';
import { solveDino } from './dino';
import { solveBigCube } from './bigCube';
import { solveWithTable } from './tableSolve';
import { solveMinx } from './minx';
import { solverMethodFor, solverSupports, TABLE_PUZZLES, type SolveProgress } from './registry';

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

export { solverMethodFor, solverSupports };
export type { SolveProgress };

/** Solve a state with the registered solver for its puzzle. Throws on unsupported or unverifiable states. */
export async function solvePuzzle(puzzle: PuzzleDef, state: Uint8Array, onProgress?: SolveProgress): Promise<Solution> {
  const t0 = now();
  const id = puzzle.id;
  if (!solverSupports(id)) throw new Error(`No verified solver is registered for ${puzzle.name} (${id})`);
  if (state.length !== puzzle.stickers.length) throw new Error('State length does not match puzzle sticker count');
  let sol: Solution;

  if (TABLE_PUZZLES[id]) {
    onProgress?.({ stage: 'table', detail: `Building or loading the exact ${puzzle.shortName} distance table…` });
    const moves = await solveWithTable(puzzle, state, (reached, depth) => {
      onProgress?.({ stage: 'table', detail: `${reached.toLocaleString()} states reached · depth ${depth}` });
    });
    sol = { moves, method: TABLE_PUZZLES[id].method, ms: now() - t0, optimal: true, notes: TABLE_PUZZLES[id].notes };
  } else {
    switch (id) {
      case '2x2':
        onProgress?.({ stage: 'solve', detail: 'Building or loading the exact 2×2 table…' });
        sol = await solveTwoByTwo(puzzle, state);
        break;
      case '3x3':
        onProgress?.({ stage: 'solve', detail: 'Running two-phase Kociemba search…' });
        sol = solveThreeByThree(puzzle, state);
        break;
      case 'void':
        onProgress?.({ stage: 'solve', detail: 'Searching hidden-centre frames and parity slices…' });
        sol = solveVoidCube(puzzle, state);
        break;
      case 'dino':
        onProgress?.({ stage: 'solve', detail: 'Meet-in-the-middle BFS over Dino edges…' });
        sol = solveDino(puzzle, state);
        break;
      case '4x4':
      case '5x5':
      case '6x6':
        onProgress?.({ stage: 'solve', detail: 'Stage 1: corners and midges…' });
        sol = await solveBigCube(puzzle, state);
        break;
      case 'megaminx':
      case 'kilominx':
      case 'kilominx-nc':
        onProgress?.({ stage: 'solve', detail: `Running the dedicated ${puzzle.shortName} solver…` });
        sol = await solveMinx(puzzle, state);
        break;
      default:
        throw new Error(`No verified solver is registered for ${puzzle.name}`);
    }
  }

  // Independent, mandatory verification on the exact original sticker state.
  const defs = sol.moves.map((nm) => {
    const mv = puzzle.moveByName[nm];
    if (!mv) throw new Error(`Solver for ${puzzle.name} returned an unknown move "${nm}"`);
    return mv;
  });
  const after = applyMoves(state, defs);
  if (!isStrictlySolved(puzzle, after)) {
    throw new Error(`Verification failed: the ${puzzle.name} solver's sequence does not strictly solve the original state.`);
  }
  const total = now() - t0;
  return { ...sol, ms: total };
}

/** Convenience wrapper by puzzle id. */
export async function solvePuzzleById(id: string, state: Uint8Array, onProgress?: SolveProgress): Promise<Solution> {
  return solvePuzzle(getPuzzle(id), state, onProgress);
}

/** Verify an arbitrary move sequence on a state (used for patterns and playback tests). */
export function verifySequence(puzzle: PuzzleDef, state: Uint8Array, moves: string[]): { ok: boolean; finalState: Uint8Array; error?: string } {
  try {
    const defs = moves.map((nm) => {
      const mv = puzzle.moveByName[nm];
      if (!mv) throw new Error(`Unknown move "${nm}"`);
      return mv;
    });
    const finalState = applyMoves(state, defs);
    return { ok: true, finalState };
  } catch (e) {
    return { ok: false, finalState: state.slice(), error: e instanceof Error ? e.message : String(e) };
  }
}

export { isStrictlySolved };
