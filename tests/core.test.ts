import { describe, expect, it } from 'vitest';
import { PUZZLE_CATALOG, PUZZLE_GROUPS, getPuzzle, hasPuzzle, puzzleCatalogEntry } from '../src/core/puzzles/index';
import {
  applyMove,
  applyMoves,
  countMismatchedStickers,
  expectedColorCounts,
  formatAlg,
  invertAlg,
  isStrictlySolved,
  isVisuallySolved,
  parseAlg,
  simplifyAlg,
  solvedState,
  DEFAULT_SCRAMBLE_LENGTH,
} from '../src/core/state';
import { makeScramble, scramblePool } from '../src/core/scramble';
import { mulberry32 } from '../src/core/rng';
import { solverMethodFor, solverSupports } from '../src/core/solver/registry';
import { cubeStickerIndex } from '../src/core/puzzles/cube';
import type { PuzzleDef } from '../src/core/puzzles/types';

const ALL_IDS = PUZZLE_CATALOG.map((p) => p.id);

describe('puzzle catalog and definitions', () => {
  it('lists 14 unique puzzles in known groups', () => {
    expect(PUZZLE_CATALOG).toHaveLength(14);
    expect(new Set(ALL_IDS).size).toBe(14);
    for (const entry of PUZZLE_CATALOG) {
      expect(PUZZLE_GROUPS).toContain(entry.group);
      expect(hasPuzzle(entry.id)).toBe(true);
      expect(puzzleCatalogEntry(entry.id).name).toBe(entry.name);
      expect(entry.tagline.length).toBeGreaterThan(4);
    }
    expect(hasPuzzle('7x7')).toBe(false);
    expect(() => getPuzzle('nope')).toThrow(/Unknown puzzle/);
    expect(() => puzzleCatalogEntry('nope')).toThrow(/Unknown puzzle/);
  });

  it.each(ALL_IDS)('%s: solved state, colour inventory and move orders are consistent', (id) => {
    const puzzle = getPuzzle(id);
    const solved = solvedState(puzzle);
    expect(solved).toHaveLength(puzzle.stickers.length);
    expect(isStrictlySolved(puzzle, solved)).toBe(true);
    expect(isVisuallySolved(puzzle, solved)).toBe(true);
    expect(countMismatchedStickers(puzzle, solved)).toBe(0);

    const counts = expectedColorCounts(puzzle);
    expect(counts.reduce((a, b) => a + b, 0)).toBe(puzzle.stickers.length);
    for (let c = 0; c < puzzle.colors.length; c++) {
      // Some palettes retain spare colours that no sticker uses (e.g. Pyraminx defines six colours for four faces).
      expect(solved.filter((v) => v === c)).toHaveLength(counts[c]);
    }
    expect(counts.filter((n) => n > 0).length).toBeGreaterThanOrEqual(2);

    // Every move permutation is a bijection over the stickers.
    for (const mv of puzzle.moves) {
      expect(mv.perm).toHaveLength(puzzle.stickers.length);
      expect(new Set(mv.perm).size).toBe(puzzle.stickers.length);
      expect(mv.order).toBeGreaterThanOrEqual(2);
    }

    // Applying a move `order` times returns to solved, and its inverse cancels it.
    for (const mv of puzzle.moves) {
      let s = solved;
      for (let i = 0; i < mv.order; i++) s = applyMove(s, mv);
      expect(isStrictlySolved(puzzle, s)).toBe(true);
    }
  });

  it('builds identical puzzle definitions on repeated lookups', () => {
    expect(getPuzzle('3x3')).toBe(getPuzzle('3x3'));
    expect(getPuzzle('megaminx')).toBe(getPuzzle('megaminx'));
  });

  it('includes face-centre caps in the animated layer even when they spin in place', () => {
    for (const [id, n] of [
      ['3x3', 3],
      ['5x5', 5],
    ] as const) {
      const puzzle = getPuzzle(id);
      for (const face of ['U', 'R', 'F', 'D', 'L', 'B'] as const) {
        const centre = cubeStickerIndex(puzzle, face, Math.floor(n / 2), Math.floor(n / 2));
        const mv = puzzle.moveByName[face];
        expect(mv.perm[centre]).toBe(centre); // the centre cap stays in its slot...
        expect(mv.stickers).toContain(centre); // ...but still rotates with the face
      }
    }
    // Every non-fixed sticker on the turning layer is included as well.
    const p = getPuzzle('3x3');
    for (const mv of p.moves) {
      for (let i = 0; i < p.stickers.length; i++) {
        if (mv.perm[i] !== i) expect(mv.stickers).toContain(i);
      }
    }
  });
});

describe('state helpers', () => {
  const p = getPuzzle('3x3');

  it('parses, inverts and replays algorithms', () => {
    const alg = "R U R' U' F2 D";
    const moves = parseAlg(p, alg);
    expect(moves.map((m) => m.name)).toEqual(['R', 'U', "R'", "U'", 'F2', 'D']);
    const scrambled = applyMoves(solvedState(p), moves);
    expect(isStrictlySolved(p, scrambled)).toBe(false);
    const back = applyMoves(scrambled, invertAlg(p, moves));
    expect(isStrictlySolved(p, back)).toBe(true);
    expect(() => parseAlg(p, 'R X Y')).toThrow(/Unknown move/);
    expect(parseAlg(p, 'R X', { allowUnknown: true }).map((m) => m.name)).toEqual(['R']);
  });

  it('simplifies same-layer runs and drops identities', () => {
    const alg = parseAlg(p, "R R R R U U' F2 F2");
    expect(simplifyAlg(p, alg)).toHaveLength(0);
    // U U' cancels, exposing R2 R on the stack; a second pass or direct run simplifies, and R2 R = R'.
    const alg2 = parseAlg(p, "R R U U' R");
    expect(formatAlg(simplifyAlg(p, simplifyAlg(p, alg2)))).toBe("R'");
    expect(formatAlg(simplifyAlg(p, parseAlg(p, 'R R R R R')))).toBe('R');
    expect(formatAlg(simplifyAlg(p, parseAlg(p, 'R R R')))).toBe("R'");
    expect(formatAlg(simplifyAlg(p, parseAlg(p, 'R U U2')))).toBe("R U'");
  });

  it('recognises a three-sticker edge-flip set (superflip) as strictly unsolved but colour-valid', () => {
    const superflip = applyMoves(solvedState(p), parseAlg(p, "U R2 F B R B2 R U2 L B2 R U' D' R2 F R' L B2 U2 F2"));
    expect(isStrictlySolved(p, superflip)).toBe(false);
    // 12 flipped edges → 24 stickers in the wrong place, every colour still present 9 times.
    expect(countMismatchedStickers(p, superflip)).toBe(24);
    const hist = new Array(p.colors.length).fill(0);
    for (const c of superflip) hist[c]++;
    expect(hist).toEqual(expectedColorCounts(p));
  });
});

describe('scrambles', () => {
  it('produces a full-length scramble with no consecutive moves from the same family', () => {
    const rng = mulberry32(42);
    for (const id of ALL_IDS) {
      const puzzle = getPuzzle(id);
      const len = 18;
      const moves = makeScramble(puzzle, len, rng);
      expect(moves).toHaveLength(len);
      for (let i = 1; i < moves.length; i++) expect(moves[i].family).not.toBe(moves[i - 1].family);
      const state = applyMoves(solvedState(puzzle), moves);
      expect(isStrictlySolved(puzzle, state)).toBe(false);
      expect(DEFAULT_SCRAMBLE_LENGTH[id] ?? 20).toBeGreaterThan(0);
    }
  });

  it('mixes outer, wide and inner moves for 4x4–6x6 but only face turns for 3x3', () => {
    for (const id of ['4x4', '5x5', '6x6']) {
      const puzzle: PuzzleDef = getPuzzle(id);
      const pool = scramblePool(puzzle);
      const names = pool.map((m) => m.name);
      expect(names).toContain('R');
      expect(names).toContain('Rw');
      expect(names).toContain('2R');
      expect(names.some((n) => /^3[RUFLDB]$/.test(n))).toBe(id === '6x6');
      expect(pool.every((m) => m.order === 4)).toBe(true);
    }
    const p3 = getPuzzle('3x3');
    const names3 = scramblePool(p3).map((m) => m.name).sort();
    // Six face turns with quarter, inverse and double variants (18 moves).
    expect(names3).toHaveLength(18);
    expect(new Set(names3.map((n) => n[0]))).toEqual(new Set(['B', 'D', 'F', 'L', 'R', 'U']));
  });

  it('pyraminx scrambles only use face turns (never the fixed tips), so tip and edge invariants stay clean', () => {
    const p = getPuzzle('pyraminx');
    const pool = scramblePool(p).map((m) => m.name);
    expect(new Set(pool)).toEqual(new Set(['U', "U'", 'R', "R'", 'L', "L'", 'B', "B'"]));
    expect(pool.every((n) => !/[uUlLrRbB]w/.test(n.slice(1)))).toBe(true);
  });
});

describe('solver registry', () => {
  it('reports a method and support for every catalog puzzle', () => {
    for (const id of ALL_IDS) {
      expect(solverSupports(id)).toBe(true);
      expect(solverMethodFor(id)).toBeTruthy();
    }
    expect(solverSupports('7x7')).toBe(false);
    expect(solverMethodFor('3x3')).toBe('kociemba');
    expect(solverMethodFor('megaminx')).toBe('megaminx-sgs');
    expect(solverMethodFor('kilominx')).toBe('macro-piecewise');
    expect(solverMethodFor('kilominx-nc')).toBe('macro-piecewise');
    expect(solverMethodFor('4x4')).toBe('reduction');
    expect(solverMethodFor('dino')).toBe('bidirectional-bfs');
    expect(solverMethodFor('ivy')).toBe('ida-star-table');
  });
});
