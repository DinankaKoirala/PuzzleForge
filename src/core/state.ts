import type { MoveDef, PuzzleDef, StickerState } from './puzzles/types';

export function solvedState(puzzle: PuzzleDef): StickerState {
  const s = new Uint8Array(puzzle.stickers.length);
  for (let i = 0; i < s.length; i++) s[i] = puzzle.stickers[i].color;
  return s;
}

/** Apply a move to a state: out[perm[src]] = state[src]. */
export function applyMove(state: StickerState, move: MoveDef): StickerState {
  const out = new Uint8Array(state.length);
  const perm = move.perm;
  for (let i = 0; i < state.length; i++) out[perm[i]] = state[i];
  return out;
}

export function applyMoveInPlace(state: Uint8Array, move: MoveDef): void {
  const perm = move.perm;
  const tmp = new Uint8Array(state.length);
  for (let i = 0; i < state.length; i++) tmp[perm[i]] = state[i];
  state.set(tmp);
}

export function applyMoves(state: StickerState, moves: MoveDef[], times = 1): StickerState {
  let s = state;
  for (let t = 0; t < times; t++) for (const m of moves) s = applyMove(s, m);
  return s;
}

export function parseAlg(puzzle: PuzzleDef, alg: string, opts?: { allowUnknown?: boolean }): MoveDef[] {
  const tokens = alg
    .replace(/[(),]/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean);
  const out: MoveDef[] = [];
  for (const tok of tokens) {
    const m = puzzle.moveByName[tok];
    if (!m) {
      if (opts?.allowUnknown) continue;
      throw new Error(`Unknown move "${tok}" for ${puzzle.name}`);
    }
    out.push(m);
  }
  return out;
}

export function invertMove(puzzle: PuzzleDef, move: MoveDef): MoveDef {
  const invAmount = (move.order - (move.amount % move.order)) % move.order;
  const cands = puzzle.moves.filter((m) => m.base === move.base && m.amount === invAmount);
  if (cands.length !== 1) throw new Error(`No inverse for ${move.name} on ${puzzle.id}`);
  return cands[0];
}

export function invertAlg(puzzle: PuzzleDef, moves: MoveDef[]): MoveDef[] {
  return [...moves].reverse().map((m) => invertMove(puzzle, m));
}

/** Combine consecutive moves on the same layer and drop identities. */
export function simplifyAlg(puzzle: PuzzleDef, moves: MoveDef[]): MoveDef[] {
  const stack: MoveDef[] = [];
  for (const m of moves) {
    const top = stack[stack.length - 1];
    if (top && top.family === m.family && top.order === m.order) {
      const amt = (top.amount + m.amount) % m.order;
      stack.pop();
      if (amt !== 0) {
        const combined = puzzle.moves.find((x) => x.base === m.base && x.amount === amt);
        if (combined) stack.push(combined);
        else {
          stack.push(top, m);
        }
      }
    } else {
      stack.push(m);
    }
  }
  return stack;
}

export function formatAlg(moves: { name: string }[]): string {
  return moves.map((m) => m.name).join(' ');
}

/** A puzzle is visually solved when every face shows a single color. */
export function isVisuallySolved(puzzle: PuzzleDef, state: StickerState): boolean {
  const faceColor = new Map<string, number>();
  for (let i = 0; i < state.length; i++) {
    const f = puzzle.stickers[i].face;
    const c = faceColor.get(f);
    if (c === undefined) faceColor.set(f, state[i]);
    else if (c !== state[i]) return false;
  }
  return true;
}

export function isStrictlySolved(puzzle: PuzzleDef, state: StickerState): boolean {
  for (let i = 0; i < state.length; i++) if (state[i] !== puzzle.stickers[i].color) return false;
  return true;
}

export function countMismatchedStickers(puzzle: PuzzleDef, state: StickerState): number {
  let n = 0;
  for (let i = 0; i < state.length; i++) if (state[i] !== puzzle.stickers[i].color) n++;
  return n;
}

export function colorCounts(puzzle: PuzzleDef, state: StickerState): number[] {
  const counts = new Array(puzzle.colors.length).fill(0);
  for (let i = 0; i < state.length; i++) counts[state[i]]++;
  return counts;
}

export function expectedColorCounts(puzzle: PuzzleDef): number[] {
  const counts = new Array(puzzle.colors.length).fill(0);
  for (const s of puzzle.stickers) counts[s.color]++;
  return counts;
}

function pickWeighted<T>(arr: T[], rand: () => number): T {
  return arr[Math.floor(rand() * arr.length) % arr.length];
}

export const DEFAULT_SCRAMBLE_LENGTH: Record<string, number> = {
  '2x2': 11,
  '3x3': 25,
  '4x4': 45,
  '5x5': 60,
  '6x6': 80,
  void: 25,
  tower: 18,
  pyraminx: 11,
  skewb: 11,
  ivy: 8,
  dino: 14,
  megaminx: 70,
  kilominx: 32,
};

/**
 * Generate a random scramble using the puzzle's "scramble" moves (outer faces for
 * NxN cubes, WCA-style move sets), avoiding consecutive moves on the same layer.
 */
export function randomScramble(
  puzzle: PuzzleDef,
  length = DEFAULT_SCRAMBLE_LENGTH[puzzle.id] ?? 20,
  rand: () => number = Math.random,
): MoveDef[] {
  const pool = (puzzle.meta.scrambleMoves as string[] | undefined)?.map((n) => puzzle.moveByName[n]).filter(Boolean) ?? puzzle.moves;
  const out: MoveDef[] = [];
  let prevFamily = '';
  let prev2Family = '';
  for (let i = 0; i < length; i++) {
    let m = pickWeighted(pool, rand);
    let guard = 0;
    while ((m.family === prevFamily || (m.family === prev2Family && sameAxisCommute(puzzle, m, out[out.length - 1]))) && guard++ < 30) {
      m = pickWeighted(pool, rand);
    }
    if (m.family === prevFamily) continue;
    out.push(m);
    prev2Family = prevFamily;
    prevFamily = m.family;
  }
  return out;
}

/** Whether two moves on the same axis commute (e.g. U and D on a 3x3) – used to avoid redundant sequences. */
function sameAxisCommute(puzzle: PuzzleDef, a: MoveDef, b?: MoveDef): boolean {
  if (!b) return false;
  const ax = (m: MoveDef) => {
    const [x, y, z] = m.axis.map((v) => Math.abs(v) > 0.9 ? 1 : 0);
    return `${x}${y}${z}`;
  };
  return ax(a) === ax(b) && a.family !== b.family;
}

export function randomState(puzzle: PuzzleDef, length?: number, rand: () => number = Math.random): StickerState {
  return applyMoves(solvedState(puzzle), randomScramble(puzzle, length, rand));
}
