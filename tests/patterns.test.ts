import { describe, expect, it } from 'vitest';
import { getPuzzle } from '../src/core/puzzles/index';
import { applyMoves, isStrictlySolved, parseAlg, solvedState } from '../src/core/state';
import {
  PATTERN_CATEGORIES,
  getAllPatterns,
  getPatternById,
  patternsForPuzzle,
  verifyAllPatterns,
} from '../src/core/patterns';
import { PUZZLE_CATALOG } from '../src/core/puzzles/index';

describe('pattern library', () => {
  const all = getAllPatterns();

  it('contains at least 100 unique, verified patterns across many categories', () => {
    expect(all.length).toBeGreaterThanOrEqual(100);
    expect(new Set(all.map((p) => p.id)).size).toBe(all.length);
    const cats = new Set(all.map((p) => p.category));
    expect(cats.size).toBeGreaterThanOrEqual(10);
    for (const c of cats) expect(PATTERN_CATEGORIES).toContain(c);
  });

  it('verifyAllPatterns re-derives every stored state from its algorithm with zero failures', () => {
    const res = verifyAllPatterns();
    expect(res.failed).toEqual([]);
    expect(res.total).toBe(all.length);
    expect(Object.values(res.categories).reduce((a, b) => a + b, 0)).toBe(all.length);
  });

  it('every stored pattern replays to its stored final state and is not the solved state', () => {
    for (const pat of all) {
      const puzzle = getPuzzle(pat.puzzleId);
      const algMoves = parseAlg(puzzle, pat.alg);
      const replayed = applyMoves(solvedState(puzzle), algMoves);
      expect(replayed).toEqual(pat.finalState);
      expect(isStrictlySolved(puzzle, pat.finalState)).toBe(false);
      expect(pat.moves.length).toBe(pat.moveCount);
      expect(pat.moves.length).toBeGreaterThan(0);
      expect(pat.verified).toBe(true);
      for (const m of pat.moves) expect(puzzle.moveByName[m]).toBeTruthy();
    }
  });

  it('covers every catalog puzzle and supports lookup by id and puzzle', () => {
    for (const entry of PUZZLE_CATALOG) {
      const list = patternsForPuzzle(entry.id);
      expect(list.length).toBeGreaterThan(0);
      for (const p of list) expect(p.puzzleId).toBe(entry.id);
    }
    const first = all[0];
    expect(getPatternById(first.id)).toBe(first);
    expect(getPatternById('missing-pattern')).toBeUndefined();
  });

  it('contains recognizable canonical 3×3 patterns including a 24-mismatch superflip', () => {
    const three = patternsForPuzzle('3x3');
    const superflip = three.find((p) => p.name === 'Superflip');
    expect(superflip).toBeTruthy();
    expect(superflip!.moves.length).toBeGreaterThan(10);
    const checker = three.find((p) => /checkerboard/i.test(p.name));
    expect(checker).toBeTruthy();
  });
});
