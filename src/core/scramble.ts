import type { MoveDef, PuzzleDef } from './puzzles/types';

/**
 * Scramble generator. Small puzzles use the puzzle's official scramble moves; NxN
 * cubes (4×4–6×6) mix outer turns, wide turns and inner slices so centres, wings and
 * midges are genuinely scrambled (WCA-style), which exercises every solver stage.
 */
export function scramblePool(puzzle: PuzzleDef): MoveDef[] {
  const id = puzzle.id;
  if (id === '4x4' || id === '5x5' || id === '6x6') {
    return puzzle.moves.filter((m) => m.order === 4 && !m.name.endsWith('2') && !m.name.endsWith("'"));
  }
  const names = puzzle.meta.scrambleMoves as string[] | undefined;
  if (names && names.length) {
    const pool = names.map((n) => puzzle.moveByName[n]).filter(Boolean);
    if (pool.length) return pool;
  }
  return puzzle.moves;
}

export function makeScramble(puzzle: PuzzleDef, length: number, rand: () => number = Math.random): MoveDef[] {
  const pool = scramblePool(puzzle);
  if (!pool.length) return [];
  const out: MoveDef[] = [];
  const maxAttempts = length * 40;
  let attempts = 0;
  while (out.length < length && attempts++ < maxAttempts) {
    const m = pool[Math.floor(rand() * pool.length) % pool.length];
    const prev = out[out.length - 1];
    if (prev && prev.family === m.family) continue;
    // Do not immediately undo the previous turn of the same base layer via a commuting move set.
    const prev2 = out[out.length - 2];
    if (prev2 && prev2.family === m.family && sameAxis(prev2, prev)) continue;
    out.push(m);
  }
  return out;
}

function sameAxis(a: MoveDef, b: MoveDef): boolean {
  const key = (m: MoveDef) => m.axis.map((v) => (Math.abs(Math.abs(v) - 1) < 1e-3 ? Math.sign(v) : 0)).join(',');
  return key(a) === key(b);
}
