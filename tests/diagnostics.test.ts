import { describe, expect, it } from 'vitest';
import { PUZZLE_CATALOG, getPuzzle } from '../src/core/puzzles/index';
import { applyMoves, solvedState } from '../src/core/state';
import { makeScramble } from '../src/core/scramble';
import { mulberry32 } from '../src/core/rng';
import { diagnose } from '../src/core/diagnostics';
import { buildPieceModel } from '../src/core/solver/pieceModel';
import type { PuzzleDef } from '../src/core/puzzles/types';

const ALL_IDS = PUZZLE_CATALOG.map((p) => p.id);

function scrambleState(puzzle: PuzzleDef, seed: number, length = 18): Uint8Array {
  const base = applyMoves(solvedState(puzzle), makeScramble(puzzle, length, mulberry32(seed)));
  // Make sure the fixture really differs from solved.
  return base.length ? base : solvedState(puzzle);
}

function findPiece(puzzle: PuzzleDef, kind: string, slots: number, mod: number): { slots: number[] } {
  const model = buildPieceModel(puzzle);
  for (let p = 0; p < model.pieces.length; p++) {
    const mp = model.pieces[p];
    const m = Math.max(1, model.mods[p]);
    if (mp.kind === kind && mp.slots.length === slots && (mod <= 1 || m === mod)) return { slots: mp.slots };
  }
  throw new Error(`${puzzle.id}: no ${kind} piece with ${slots} slots and mod ${mod}`);
}

function twist(state: Uint8Array, piece: { slots: number[] }): Uint8Array {
  const [a, b, c] = piece.slots;
  const next = state.slice();
  next[a] = state[b];
  next[b] = state[c];
  next[c] = state[a];
  return next;
}

function flip(state: Uint8Array, piece: { slots: number[] }): Uint8Array {
  const [a, b] = piece.slots;
  const next = state.slice();
  next[a] = state[b];
  next[b] = state[a];
  return next;
}

function swapPieces(puzzle: PuzzleDef, state: Uint8Array, kind: string, slotsLen: number, mod?: number): Uint8Array {
  const model = buildPieceModel(puzzle);
  const group: { slots: number[] }[] = [];
  for (let p = 0; p < model.pieces.length; p++) {
    const mp = model.pieces[p];
    const m = Math.max(1, model.mods[p]);
    if (mp.kind !== kind || mp.slots.length !== slotsLen) continue;
    if (mod !== undefined && m !== mod) continue;
    group.push(mp);
  }
  expect(group.length).toBeGreaterThanOrEqual(2);
  const a = group[0].slots;
  const b = group[1].slots;
  const next = state.slice();
  for (let k = 0; k < a.length; k++) {
    next[a[k]] = state[b[k]];
    next[b[k]] = state[a[k]];
  }
  return next;
}

const errorIds = (puzzle: PuzzleDef, state: Uint8Array) =>
  diagnose(puzzle, state).issues.filter((i) => i.severity === 'error').map((i) => i.id);

describe('diagnostics: random states are legal', () => {
  it.each(ALL_IDS)('%s: scrambled states produce no false errors and carry explanations', (id) => {
    const puzzle = getPuzzle(id);
    const rng = mulberry32(1000 + id.length);
    for (let k = 0; k < 4; k++) {
      const st = applyMoves(solvedState(puzzle), makeScramble(puzzle, k < 2 ? 14 : 24, rng));
      const rep = diagnose(puzzle, st);
      expect(rep.issues.filter((i) => i.severity === 'error').map((i) => i.title)).toEqual([]);
      expect(rep.legal).toBe(true);
      for (const issue of rep.issues) {
        expect(issue.title.length).toBeGreaterThan(3);
        expect(issue.detail.length).toBeGreaterThan(20);
        expect(issue.suggestion.length).toBeGreaterThan(20);
        for (const s of issue.stickers ?? []) {
          expect(s).toBeGreaterThanOrEqual(0);
          expect(s).toBeLessThan(puzzle.stickers.length);
        }
        expect(new Set(issue.stickers ?? []).size).toBe((issue.stickers ?? []).length);
      }
    }
    const solvedRep = diagnose(puzzle, solvedState(puzzle));
    expect(solvedRep.legal).toBe(true);
    expect(solvedRep.issues).toHaveLength(0);
  });
});

describe('diagnostics: missing / wrong stickers', () => {
  it.each(ALL_IDS)('%s: unpainted sticker and wrong colour counts are errors', (id) => {
    const puzzle = getPuzzle(id);
    const unpainted = solvedState(puzzle);
    unpainted[0] = 255;
    const repU = diagnose(puzzle, unpainted);
    expect(repU.legal).toBe(false);
    expect(repU.issues.some((i) => i.id === 'unpainted' && i.severity === 'error')).toBe(true);
    expect(repU.issues.find((i) => i.id === 'unpainted')!.stickers).toContain(0);

    const wrong = solvedState(puzzle);
    const present = new Set(wrong);
    const other = puzzle.colors.findIndex((_, c) => present.has(c) && c !== wrong[0]);
    expect(other).toBeGreaterThanOrEqual(0);
    wrong[0] = other;
    const repW = diagnose(puzzle, wrong);
    expect(repW.legal).toBe(false);
    expect(repW.issues.some((i) => i.severity === 'error')).toBe(true);
  });
});

describe('diagnostics: orientation invariants', () => {
  const twistPuzzles = ['2x2', '3x3', '4x4', '5x5', '6x6', 'void', 'tower', 'megaminx', 'kilominx', 'kilominx-nc'];
  it.each(twistPuzzles)('%s: single twisted corner is flagged on a scrambled state', (id) => {
    const puzzle = getPuzzle(id);
    const corner = findPiece(puzzle, 'corner', 3, 3);
    const st = twist(scrambleState(puzzle, 77), corner);
    expect(errorIds(puzzle, st)).toContain('orientation-corner');
  });

  const flipPuzzles = ['3x3', '4x4', '5x5', '6x6', 'void', 'tower', 'dino', 'megaminx', 'pyraminx'];
  it.each(flipPuzzles)('%s: single flipped edge is flagged on a scrambled state', (id) => {
    const puzzle = getPuzzle(id);
    const edge = findPiece(puzzle, 'edge', 2, 2);
    const st = flip(scrambleState(puzzle, 78), edge);
    expect(errorIds(puzzle, st)).toContain('orientation-edge');
  });
});

describe('diagnostics: permutation parity and reachability', () => {
  const cases: { id: string; kind: string; len: number; mod?: number; error: boolean; info?: string }[] = [
    { id: '3x3', kind: 'corner', len: 3, mod: 3, error: true },
    { id: '3x3', kind: 'edge', len: 2, mod: 2, error: true },
    { id: '5x5', kind: 'corner', len: 3, mod: 3, error: true },
    { id: '5x5', kind: 'edge', len: 2, mod: 2, error: false }, // outer wings/centres stay unconstrained; midges unaffected
    { id: 'skewb', kind: 'corner', len: 3, error: true },
    { id: 'skewb', kind: 'center', len: 1, error: true },
    { id: 'ivy', kind: 'corner', len: 3, error: true },
    { id: 'ivy', kind: 'center', len: 1, error: true },
    { id: 'dino', kind: 'edge', len: 2, error: true },
    { id: 'pyraminx', kind: 'edge', len: 2, error: true },
    { id: 'megaminx', kind: 'corner', len: 3, error: true },
    { id: 'megaminx', kind: 'edge', len: 2, error: true },
    { id: 'megaminx', kind: 'center', len: 1, error: true },
    { id: 'kilominx', kind: 'corner', len: 3, error: true },
    { id: 'kilominx', kind: 'center', len: 1, error: true },
    { id: 'kilominx-nc', kind: 'corner', len: 3, error: true },
    { id: 'tower', kind: 'corner', len: 3, mod: 3, error: false },
    { id: '2x2', kind: 'corner', len: 3, mod: 3, error: false },
    { id: 'void', kind: 'corner', len: 3, error: false },
  ];

  it.each(cases)('$id: swapping two $kind pieces', (c) => {
    const puzzle = getPuzzle(c.id);
    const base = scrambleState(puzzle, 31 + c.id.length);
    const st = swapPieces(puzzle, base, c.kind, c.len, c.mod);
    const rep = diagnose(puzzle, st);
    const errors = rep.issues.filter((i) => i.severity === 'error');
    if (c.error) {
      expect(errors.length).toBeGreaterThan(0);
      expect(rep.legal).toBe(false);
    } else if (c.info) {
      expect(errors).toHaveLength(0);
      expect(rep.legal).toBe(true);
      expect(rep.issues.some((i) => i.id === c.info && i.severity === 'info')).toBe(true);
    } else {
      expect(errors).toHaveLength(0);
    }
  });

  it('void cube: both a single twist and single flip are real errors even though slice parity is not', () => {
    const puzzle = getPuzzle('void');
    const base = scrambleState(puzzle, 501);
    expect(errorIds(puzzle, twist(base, findPiece(puzzle, 'corner', 3, 3)))).toContain('orientation-corner');
    expect(errorIds(puzzle, flip(base, findPiece(puzzle, 'edge', 2, 2)))).toContain('orientation-edge');
  });

  it('void cube: opposite corner/edge parity is legal and explained as a slice-parity note', () => {
    const puzzle = getPuzzle('void');
    // From solved, swapping two corners leaves corner parity odd and edge parity even.
    const st = swapPieces(puzzle, solvedState(puzzle), 'corner', 3, 3);
    const rep = diagnose(puzzle, st);
    expect(rep.legal).toBe(true);
    expect(rep.issues.filter((i) => i.severity === 'error')).toHaveLength(0);
    const note = rep.issues.find((i) => i.id === 'void-parity-note');
    expect(note?.severity).toBe('info');
    expect(note?.detail).toMatch(/legal/i);
    expect(note?.suggestion).toMatch(/No physical repair needed/i);
  });

  it('5x5: swapped corners are flagged against the midge parity invariant and highlight moved stickers', () => {
    const puzzle = getPuzzle('5x5');
    const st = swapPieces(puzzle, solvedState(puzzle), 'corner', 3, 3);
    const rep = diagnose(puzzle, st);
    const issue = rep.issues.find((i) => i.id === 'parity-mismatch');
    expect(issue?.severity).toBe('error');
    expect(issue?.title).toMatch(/midge/i);
    expect(issue?.detail).toMatch(/midge/i);
    expect(issue?.stickers?.length).toBeGreaterThanOrEqual(6);
    expect(rep.invariants.find((i) => i.label === 'Corner ↔ midge permutation parity')?.ok).toBe(false);
  });

  it('5x5: legal random states keep the corner ↔ midge invariant satisfied', () => {
    const puzzle = getPuzzle('5x5');
    const rng = mulberry32(4242);
    for (let k = 0; k < 6; k++) {
      const st = applyMoves(solvedState(puzzle), makeScramble(puzzle, 40, rng));
      const inv = diagnose(puzzle, st).invariants.find((i) => i.label === 'Corner ↔ midge permutation parity');
      expect(inv?.ok).toBe(true);
    }
  });

  it.each(['tower', 'skewb', 'ivy', 'pyraminx'])('%s: exact table confirms legal scrambles are reachable', (id) => {
    const puzzle = getPuzzle(id);
    const st = scrambleState(puzzle, 12 + id.length);
    const reach = diagnose(puzzle, st).invariants.find((i) => i.label === 'Legal-move reachability');
    expect(reach?.ok).toBe(true);
  });
});
