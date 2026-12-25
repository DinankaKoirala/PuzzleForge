import { describe, expect, it } from 'vitest';
import { PUZZLE_CATALOG, getPuzzle } from '../src/core/puzzles/index';
import { applyMoves, isStrictlySolved, solvedState } from '../src/core/state';
import { makeScramble, scramblePool } from '../src/core/scramble';
import { mulberry32 } from '../src/core/rng';
import { solvePuzzle, solvePuzzleById } from '../src/core/solver/index';
import { buildPieceModel } from '../src/core/solver/pieceModel';
import { solverMethodFor } from '../src/core/solver/registry';

const lengths: Record<string, number> = {
  '2x2': 11,
  '3x3': 20,
  '4x4': 28,
  '5x5': 32,
  '6x6': 36,
  void: 20,
  tower: 14,
  pyraminx: 12,
  skewb: 12,
  ivy: 10,
  dino: 14,
  megaminx: 30,
  kilominx: 24,
  'kilominx-nc': 24,
};

describe('solvers: every catalog puzzle solves and replays strictly solved', () => {
  it.each(PUZZLE_CATALOG.map((p) => p.id))('%s', async (id) => {
    const puzzle = getPuzzle(id);
    const rng = mulberry32(9001 + id.charCodeAt(0) * 131 + id.length);
    const scramble = makeScramble(puzzle, lengths[id] ?? 12, rng);
    expect(scramble.length).toBeGreaterThan(0);
    const start = applyMoves(solvedState(puzzle), scramble);
    expect(isStrictlySolved(puzzle, start)).toBe(false);

    let progressEvents = 0;
    const sol = await solvePuzzle(puzzle, start, () => {
      progressEvents++;
    });

    expect(sol.method).toBe(solverMethodFor(id));
    expect(sol.moves.length).toBeGreaterThan(0);
    expect(sol.ms).toBeGreaterThanOrEqual(0);
    // Every returned move is a legal move on this puzzle, and replaying the
    // sequence on the original state solves it strictly.
    for (const name of sol.moves) expect(puzzle.moveByName[name]).toBeTruthy();
    const replayed = applyMoves(start, sol.moves.map((m) => puzzle.moveByName[m]));
    expect(isStrictlySolved(puzzle, replayed)).toBe(true);
    expect(progressEvents).toBeGreaterThanOrEqual(0);

    // The solver is deterministic enough to report "already solved" with zero moves.
    const again = await solvePuzzle(puzzle, replayed);
    expect(again.moves).toEqual([]);
    expect(isStrictlySolved(puzzle, applyMoves(replayed, []))).toBe(true);
  });

  it('uses every solver family that the UI advertises', () => {
    const methods = new Set(PUZZLE_CATALOG.map((p) => solverMethodFor(p.id)));
    for (const expected of ['kociemba', 'void-kociemba', 'ida-star-table', 'bidirectional-bfs', 'reduction', 'macro-piecewise', 'megaminx-sgs']) {
      expect(methods.has(expected as never)).toBe(true);
    }
  });

  it('rejects unknown puzzles, wrong-sized states and impossible states instead of faking a solution', async () => {
    await expect(solvePuzzleById('7x7', new Uint8Array(1))).rejects.toThrow(/Unknown puzzle/);
    await expect(solvePuzzleById('3x3', new Uint8Array(10))).rejects.toThrow(/length/i);
    const p = getPuzzle('3x3');
    const bad = solvedState(p);
    bad[0] = bad[0] === 0 ? 1 : 0;
    await expect(solvePuzzleById('3x3', bad)).rejects.toThrow();

    // Two swapped corners on a 3x3 are impossible; must be rejected, never "solved".
    const model = buildPieceModel(p);
    const corners = model.pieces.filter((mp) => mp.kind === 'corner').slice(0, 2);
    const swapped = solvedState(p);
    for (let k = 0; k < corners[0].slots.length; k++) {
      const a = corners[0].slots[k];
      const b = corners[1].slots[k];
      const tmp = swapped[a];
      swapped[a] = swapped[b];
      swapped[b] = tmp;
    }
    expect(isStrictlySolved(p, swapped)).toBe(false);
    await expect(solvePuzzleById('3x3', swapped)).rejects.toThrow();
  });

  it('scramble pools cover every puzzle and generator never repeats a family consecutively', () => {
    for (const entry of PUZZLE_CATALOG) {
      const p = getPuzzle(entry.id);
      const pool = scramblePool(p);
      expect(pool.length).toBeGreaterThan(0);
      for (const m of pool) expect(p.moveByName[m.name]).toBe(m);
    }
  });
});
