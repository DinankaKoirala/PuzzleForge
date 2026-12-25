/**
 * Lightweight solver capability registry.
 *
 * Kept free of solver-engine imports so UI code can ask "is this puzzle supported
 * and by which method?" without pulling the heavy solver implementations (and the
 * vendored minx runtime) into the main bundle. The solver entry point re-exports
 * these helpers for convenience.
 */
import type { SolverMethod } from '../puzzles/types';

export type SolveProgress = (msg: { stage: string; detail?: string }) => void;

/** Puzzles solved with a complete exact distance table built inside this app. */
export const TABLE_PUZZLES: Record<string, { method: SolverMethod; notes: string }> = {
  tower: { method: 'ida-star-table', notes: 'Complete exact distance table over corner and edge permutations; table moves are optimal.' },
  skewb: { method: 'ida-star-table', notes: 'Complete exact distance table over the Skewb state space.' },
  ivy: { method: 'ida-star-table', notes: 'Complete exact distance table over Ivy Cube corner and leaf permutations.' },
  pyraminx: { method: 'ida-star-table', notes: 'Complete exact distance table over the main Pyraminx pieces, followed by a free-tip pass.' },
};

/** Return the advertised/verified method for a puzzle id without solving. */
export function solverMethodFor(id: string): SolverMethod {
  if (id === '3x3') return 'kociemba';
  if (id === 'void') return 'void-kociemba';
  if (id === '4x4' || id === '5x5' || id === '6x6') return 'reduction';
  if (id === 'dino') return 'bidirectional-bfs';
  if (id.startsWith('kilominx') || id === 'megaminx') return id === 'megaminx' ? 'megaminx-sgs' : 'macro-piecewise';
  if (id === '2x2' || id in TABLE_PUZZLES) return 'ida-star-table';
  return 'ida-star-table';
}

export function solverSupports(id: string): boolean {
  return (
    id === '2x2' ||
    id === '3x3' ||
    id === 'void' ||
    id === 'dino' ||
    id === '4x4' ||
    id === '5x5' ||
    id === '6x6' ||
    id === 'megaminx' ||
    id === 'kilominx' ||
    id === 'kilominx-nc' ||
    id in TABLE_PUZZLES
  );
}
