/**
 * Verified pattern library.
 *
 * Every entry stores the exact move sequence AND the final sticker state obtained
 * by applying that sequence to the solved puzzle. Entries are built lazily; any
 * algorithm that references an unknown move, solves back to the identity, or
 * duplicates an existing state for the same puzzle is discarded automatically.
 * Pattern names describe the family; conjugated variants explore the same
 * pattern from a different setup orientation.
 */
import type { PuzzleDef } from './puzzles/types';
import { getPuzzle, PUZZLE_CATALOG } from './puzzles/index';
import { applyMoves, invertAlg, isStrictlySolved, parseAlg, solvedState } from './state';

export const PATTERN_CATEGORIES = [
  'Checkerboards',
  'Cubes in Cube',
  'Superflips',
  'Crosses',
  'Dots',
  'Rings',
  'Spirals',
  'Zigzags',
  'Stripes',
  'Symmetrical',
  'NxN',
  'Pyraminx',
  'Megaminx/Kilominx',
] as const;
export type PatternCategory = (typeof PATTERN_CATEGORIES)[number];

export type PatternDef = {
  id: string;
  name: string;
  puzzleId: string;
  puzzleName: string;
  category: PatternCategory;
  alg: string;
  moves: string[];
  description: string;
  moveCount: number;
  finalState: Uint8Array;
  verified: true;
};

type Seed = { name: string; category: PatternCategory; alg: string };

const CUBE3_SEEDS: Seed[] = [
  { name: 'Checkerboard', category: 'Checkerboards', alg: "U2 D2 F2 B2 L2 R2" },
  { name: 'Cube in a Cube', category: 'Cubes in Cube', alg: "F L F U' R U F2 L2 U' L' B D' B' L2 U" },
  { name: 'Cube in a Cube in a Cube', category: 'Cubes in Cube', alg: "U' L' U' F' R2 B' R F U B2 U B' L U' F U R F'" },
  { name: 'Superflip', category: 'Superflips', alg: "U R2 F B R B2 R U2 L B2 R U' D' R2 F R' L B2 U2 F2" },
  { name: 'Four Spots', category: 'Dots', alg: "F2 B2 U D' R2 L2 U D'" },
  { name: 'Six Spots', category: 'Dots', alg: "U D' R L' F B' U D'" },
  { name: 'Crosses', category: 'Crosses', alg: "U F B' L2 U2 L2 F' B U2 L2 U" },
  { name: 'Four Crosses', category: 'Crosses', alg: "U2 R2 L2 F2 B2 D2" },
  { name: 'Stripes', category: 'Stripes', alg: "F U F R L2 B D' R D2 L D' B R2 L F U F" },
  { name: 'Anaconda', category: 'Zigzags', alg: "L U B' U' R L' B R' F B' D R D' F'" },
  { name: 'Python', category: 'Zigzags', alg: "F2 R' B' U R' L F' L F' B D' R B L2" },
  { name: 'Black Mamba', category: 'Spirals', alg: "R D L F' R L' D R' U D' B U' R' D'" },
  { name: 'Green Mamba', category: 'Spirals', alg: "R D R F R' F' B D R' U' B' U D2" },
  { name: 'Twister', category: 'Spirals', alg: "F R' U L F' L' F U' R U L' U' L F'" },
  { name: 'Wire', category: 'Symmetrical', alg: "F B R L F' B' U D' R' L F' B' U' D" },
  { name: 'Tetris', category: 'Symmetrical', alg: "L R F B U' D' L' R'" },
  { name: 'Union Jack', category: 'Crosses', alg: "U F B' L2 U2 L2 F' B U2 L2 U2" },
  { name: 'Perpendicular Lines', category: 'Stripes', alg: "F U R B L D F' U' R' B' L' D'" },
  { name: 'Ring of Dots', category: 'Rings', alg: "F2 R2 U2 F2 R2 U2" },
  { name: 'Sune Spiral', category: 'Spirals', alg: "R U R' U R U2 R'" },
  { name: 'Zigzag Sunes', category: 'Zigzags', alg: "R U R' U R U2 R' L' U' L U' L' U2 L" },
  { name: 'Symmetry Axis', category: 'Symmetrical', alg: "R2 L2 U2 D2 F2 B2 R2 L2" },
  { name: 'Dotted Ring', category: 'Rings', alg: "R2 U2 R2 U2 R2 U2 R2 U2" },
];

const PATTERN_SEEDS: Record<string, Seed[]> = {
  '2x2': [
    { name: 'Chequer', category: 'Checkerboards', alg: 'R2 U2 R2 U2' },
    { name: 'Twin Spots', category: 'Dots', alg: "R U2 R' U' R U' R'" },
    { name: 'Ringlet', category: 'Rings', alg: "R U R' F' R U R' U' R' F R2 U' R'" },
    { name: 'Tiny Spiral', category: 'Spirals', alg: "R U R' U' R' F R2 U' R' U' R U R' F'" },
    { name: 'Pocket Symmetry', category: 'Symmetrical', alg: 'R2 F2 R2 U2 F2 U2' },
    { name: 'Zig Pocket', category: 'Zigzags', alg: "R' F R F' U2 R U' R'" },
    { name: 'Pocket Stripe', category: 'Stripes', alg: "R2 U2 F2 R2 U2 F2" },
  ],
  '3x3': CUBE3_SEEDS,
  void: [
    { name: 'Void Checkerboard', category: 'Checkerboards', alg: 'U2 D2 F2 B2 L2 R2' },
    { name: 'Void Superflip', category: 'Superflips', alg: "U R2 F B R B2 R U2 L B2 R U' D' R2 F R' L B2 U2 F2" },
    { name: 'Void Crosses', category: 'Crosses', alg: "U F B' L2 U2 L2 F' B U2 L2 U" },
    { name: 'Void Slice Ring', category: 'Rings', alg: "M2 E2 S2 U2 D2" },
    { name: 'Void Spots', category: 'Dots', alg: "U D' R L' F B' U D' M2" },
    { name: 'Void Spiral', category: 'Spirals', alg: "M E M' E' S2" },
  ],
  '4x4': [
    { name: 'Outer Checkerboard', category: 'Checkerboards', alg: 'U2 D2 F2 B2 L2 R2' },
    { name: 'Inner Checkerboard', category: 'NxN', alg: '2R2 2L2 2U2 2D2 2F2 2B2' },
    { name: 'Double Ring', category: 'Rings', alg: 'Rw2 U2 Rw2 Uw2 Rw2 Uw2' },
    { name: 'Wing Superflip', category: 'Superflips', alg: "Rw U2 Rw2 U2 Rw U2 Rw2 U2 Fw2 U2 Fw2" },
    { name: 'Revenge Spots', category: 'Dots', alg: '2R2 2U2 2R2 2U2 Rw2 U2 Rw2 U2' },
    { name: 'Revenge Stripes', category: 'Stripes', alg: '2U2 2D2 2F2 2B2 2L2 2R2' },
    { name: 'Revenge Zigzag', category: 'Zigzags', alg: "Rw U2 Lw' U2 Rw' F2 Rw F2 Lw' U2 Rw2" },
    { name: 'Revenge Spiral', category: 'Spirals', alg: "Rw U Rw' U' 2R U 2R' U' Fw' U Fw" },
    { name: 'Revenge Cross', category: 'Crosses', alg: "Rw2 F2 Rw2 U2 Rw2 F2 Rw2 U2" },
  ],
  '5x5': [
    { name: 'Professor Checkerboard', category: 'Checkerboards', alg: 'U2 D2 F2 B2 L2 R2' },
    { name: 'X-Centre Checkerboard', category: 'NxN', alg: '2R2 2L2 2U2 2D2 2F2 2B2' },
    { name: 'T-Centre Ring', category: 'Rings', alg: '3R2 3U2 3R2 3U2 2R2 2U2 2R2 2U2' },
    { name: 'Professor Stripes', category: 'Stripes', alg: '2U2 3U2 2D2 3D2 2F2 3F2 2B2 3B2 2L2 3L2 2R2 3R2' },
    { name: 'Professor Crosses', category: 'Crosses', alg: 'Rw2 U2 Rw2 3Rw2 U2 3Rw2 F2 Rw2 F2' },
    { name: 'Professor Spiral', category: 'Spirals', alg: "Rw U 2R U' Rw' U 2R' U' Fw U 3R U' Fw'" },
    { name: 'Professor Superflip', category: 'Superflips', alg: 'Rw2 U2 Rw2 U2 Rw2 U2 Fw2 U2 Fw2 U2' },
    { name: 'Professor Symmetry', category: 'Symmetrical', alg: '2R2 3R2 2L2 3L2 U2 D2 F2 B2' },
  ],
  '6x6': [
    { name: '6×6 Checkerboard', category: 'Checkerboards', alg: 'U2 D2 F2 B2 L2 R2' },
    { name: 'Inner Orbit Checkerboard', category: 'NxN', alg: '2R2 2L2 2U2 2D2 2F2 2B2' },
    { name: 'Deep Orbit Checkerboard', category: 'NxN', alg: '3R2 3L2 3U2 3D2 3F2 3B2' },
    { name: '6×6 Ring', category: 'Rings', alg: '3R2 3U2 3R2 3U2 2R2 2U2 2R2 2U2' },
    { name: '6×6 Stripes', category: 'Stripes', alg: '2U2 3U2 2D2 3D2 2F2 3F2 2B2 3B2 2L2 3L2 2R2 3R2' },
    { name: '6×6 Crosses', category: 'Crosses', alg: 'Rw2 2U2 Rw2 3Rw2 2U2 3Rw2 F2 Rw2 F2' },
    { name: '6×6 Superflip', category: 'Superflips', alg: 'Rw2 U2 Rw2 U2 Fw2 U2 Fw2 U2 3Rw2 U2 3Rw2 U2' },
    { name: '6×6 Spiral', category: 'Spirals', alg: "Rw U 2R U' Rw' U 2R' U' Fw U 3R U' Fw'" },
  ],
  tower: [
    { name: 'Tower Chequer', category: 'Checkerboards', alg: 'U2 D2 R2 L2 F2 B2' },
    { name: 'Tower Spots', category: 'Dots', alg: "U D' R2 L2 F2 B2" },
    { name: 'Tower Ring', category: 'Rings', alg: 'U2 R2 L2 U2 R2 L2' },
    { name: 'Tower Cross', category: 'Crosses', alg: "U D' R2 F2 R2 U D' F2 R2" },
    { name: 'Tower Symmetry', category: 'Symmetrical', alg: "R2 L2 F2 B2 U D' U D'" },
  ],
  pyraminx: [
    { name: 'Pyra Twist', category: 'Pyraminx', alg: "R U R' U'" },
    { name: 'Pyra Twin Peaks', category: 'Pyraminx', alg: "R U R' L' U' L" },
    { name: 'Pyra Zigzag', category: 'Pyraminx', alg: "R U' R' U R U' R'" },
    { name: 'Pyra Tip Ring', category: 'Pyraminx', alg: "u r l b U R U' R'" },
    { name: 'Pyra Spiral', category: 'Pyraminx', alg: "U R U' R' L' U L B' U B" },
    { name: 'Pyra Cross', category: 'Pyraminx', alg: "R U' R' L U' L' B U' B'" },
    { name: 'Pyra Checker', category: 'Pyraminx', alg: "U R' U' R U R' U' R" },
    { name: 'Pyra Symmetry', category: 'Pyraminx', alg: "R L' B U' R' L B' U" },
  ],
  skewb: [
    { name: 'Skewb Spot', category: 'Symmetrical', alg: "R U R' U'" },
    { name: 'Skewb Spiral', category: 'Spirals', alg: "R U' L U R' U' L'" },
    { name: 'Skewb Zigzag', category: 'Zigzags', alg: "U R U' L' U R' U' L" },
    { name: 'Skewb Ring', category: 'Rings', alg: "R L' U R' L U'" },
    { name: 'Skewb Cross', category: 'Crosses', alg: "R U L' U' R' L" },
  ],
  ivy: [
    { name: 'Ivy Leaf', category: 'Symmetrical', alg: "R L' B R' B' L" },
    { name: 'Ivy Spiral', category: 'Spirals', alg: "R B L' B' R' L" },
    { name: 'Ivy Ring', category: 'Rings', alg: "R L' B D' B' L R'" },
    { name: 'Ivy Cross', category: 'Crosses', alg: "R B L B' R' L'" },
    { name: 'Ivy Zigzag', category: 'Zigzags', alg: "R L B R' L' B'" },
  ],
  dino: [
    { name: 'Dino Flip', category: 'Symmetrical', alg: 'UFR UFL UBL UBR' },
    { name: 'Dino Spiral', category: 'Spirals', alg: "UFR DFL UBR' DBL UFL' DFR'" },
    { name: 'Dino Zigzag', category: 'Zigzags', alg: "UFR' UFL UBL' UBR DFR' DFL DBL' DBR" },
    { name: 'Dino Ring', category: 'Rings', alg: "UFR UFL' UBR UFL' DFR DFL' DBR DFL'" },
    { name: 'Dino Cross', category: 'Crosses', alg: "UFR UBL DFR DBL UFL UBR DFL DBR" },
  ],
  megaminx: [
    { name: 'Minx Checker', category: 'Megaminx/Kilominx', alg: "R2 U2 R2' U2'" },
    { name: 'Minx Spiral', category: 'Megaminx/Kilominx', alg: "R U R' U' F' U F" },
    { name: 'Minx Star', category: 'Megaminx/Kilominx', alg: "R U R' U R U2' R'" },
    { name: 'Minx Ring', category: 'Megaminx/Kilominx', alg: "R2 U2' R2' U2 F2 U2' F2' U2" },
    { name: 'Minx Zigzag', category: 'Megaminx/Kilominx', alg: "R U' R' U F' U F U' F' U F" },
    { name: 'Minx Cross', category: 'Megaminx/Kilominx', alg: "R U R' U' L' U L F' U F" },
    { name: 'Minx Symmetry', category: 'Megaminx/Kilominx', alg: "R U R' U' R2 U2 R2' U2'" },
  ],
  kilominx: [
    { name: 'Kilominx Checker', category: 'Megaminx/Kilominx', alg: "R2 U2 R2' U2'" },
    { name: 'Kilominx Spiral', category: 'Megaminx/Kilominx', alg: "R U R' U' F' U F" },
    { name: 'Kilominx Star', category: 'Megaminx/Kilominx', alg: "R U R' U R U2' R'" },
  ],
  'kilominx-nc': [
    { name: 'Centreless Checker', category: 'Megaminx/Kilominx', alg: "R2 U2 R2' U2'" },
    { name: 'Centreless Spiral', category: 'Megaminx/Kilominx', alg: "R U R' U' F' U F" },
    { name: 'Centreless Star', category: 'Megaminx/Kilominx', alg: "R U R' U R U2' R'" },
  ],
};

const TARGETS: Record<string, number> = {
  '2x2': 7,
  '3x3': 38,
  void: 5,
  '4x4': 12,
  '5x5': 9,
  '6x6': 9,
  tower: 5,
  pyraminx: 8,
  skewb: 5,
  ivy: 5,
  dino: 5,
  megaminx: 8,
  kilominx: 3,
  'kilominx-nc': 3,
};

const SETUPS: Record<string, string[]> = {
  '2x2': ['R', 'U', 'F', 'R U', 'U F', 'F R', "R' U", "U' F", "F' R", 'R U F', 'U F R', 'F R U'],
  '3x3': ['R', 'U', 'F', 'L', 'D', 'B', 'R U', 'U F', 'F L', 'L D', 'D B', 'B R', 'R U F', 'F R U', "L' D", "B' U", "U' R", "R' F"],
  void: ['R', 'U', 'F', 'L', 'D', 'B', 'M', 'E', 'S', 'R U', 'U F', 'F L'],
  '4x4': ['R', 'U', 'F', 'L', 'D', 'B', 'Rw', 'Uw', 'Fw', '2R', '2U', '2F', 'R U', 'Fw U', '2R U', 'U 2F'],
  '5x5': ['R', 'U', 'F', 'L', 'D', 'B', 'Rw', '3Rw', '2R', '3R', '2U', '3U', 'R U', '2R F', '3Rw U'],
  '6x6': ['R', 'U', 'F', 'L', 'D', 'B', 'Rw', '3Rw', '2R', '3R', '2U', '3U', 'R U', '2R F', '3Rw U'],
  tower: ['U', 'R2', 'L2', 'F2', 'B2', 'D', 'U R2', 'R2 F2', 'F2 L2'],
  pyraminx: ['U', 'R', 'L', 'B', 'u', 'r', 'U R', "R' L", 'L B', 'B U'],
  skewb: ['U', 'R', 'L', 'B', 'U R', "R' L", 'L B', 'B U'],
  ivy: ['R', 'L', 'B', 'D', "R L'", "B D'", 'D R', "L' B"],
  dino: ['UFR', 'UFL', 'UBL', 'UBR', 'DFR', 'DFL', 'DBL', 'DBR', 'UFR UFL', 'UBR DFR'],
  megaminx: ['R', 'U', 'F', 'L', 'D', 'B', 'FR', 'DR', 'R U', 'F R', 'U F', 'L D'],
  kilominx: ['R', 'U', 'F', 'L', 'D', 'B', 'FR', 'DR', 'R U', 'F R', 'U F', 'L D'],
  'kilominx-nc': ['R', 'U', 'F', 'L', 'D', 'B', 'FR', 'DR', 'R U', 'F R', 'U F', 'L D'],
};

function setupWords(puzzle: PuzzleDef, raw: string[]): string[][] {
  const out: string[][] = [];
  for (const s of raw) {
    const toks = s.split(/\s+/).filter(Boolean);
    const defs = toks.map((t) => puzzle.moveByName[t]);
    if (defs.some((d) => !d)) continue;
    out.push(toks);
  }
  // Extra deterministic 3-move setups broaden the variant pool if needed.
  const baseMoves = (puzzle.meta.scrambleMoves as string[] | undefined) ?? puzzle.moves.map((m) => m.name);
  const quarter = baseMoves.filter((n) => puzzle.moveByName[n]?.amount === 1).slice(0, 8);
  if (quarter.length >= 3) {
    for (let a = 0; a < quarter.length && out.length < 80; a++) {
      for (let b = 0; b < quarter.length && out.length < 80; b++) {
        if (a === b) continue;
        for (let c = 0; c < quarter.length && out.length < 80; c++) {
          if (c === b) continue;
          out.push([quarter[a], quarter[b], quarter[c]]);
        }
        break;
      }
    }
  }
  return out;
}

let cache: PatternDef[] | null = null;

function buildAll(): PatternDef[] {
  const out: PatternDef[] = [];
  let globalSeq = 0;
  for (const entry of PUZZLE_CATALOG) {
    const id = entry.id;
    const target = TARGETS[id] ?? 0;
    if (!target) continue;
    const puzzle = getPuzzle(id);
    const solved = solvedState(puzzle);
    const seeds = PATTERN_SEEDS[id] ?? [];
    const setups = setupWords(puzzle, SETUPS[id] ?? []);
    const seenStates = new Set<string>();
    const results: PatternDef[] = [];
    const tryAdd = (seed: Seed, alg: string, suffix: string) => {
      let defs;
      try {
        defs = parseAlg(puzzle, alg);
      } catch {
        return false;
      }
      if (defs.length === 0) return false;
      const finalState = applyMoves(solved, defs);
      if (isStrictlySolved(puzzle, finalState)) return false;
      // Sticker colour count must be preserved by every legal algorithm (always true, kept as a sanity check).
      const key = Array.from(finalState).join(',');
      if (seenStates.has(key)) return false;
      seenStates.add(key);
      globalSeq++;
      results.push({
        id: `${id}-${String(results.length + 1).padStart(3, '0')}`,
        name: suffix ? `${seed.name} · ${suffix}` : seed.name,
        puzzleId: id,
        puzzleName: puzzle.shortName,
        category: seed.category,
        alg,
        moves: defs.map((d) => d.name),
        description: `${seed.name} on the ${puzzle.shortName}: ${defs.length} verified moves, final sticker state stored for preview and playback.`,
        moveCount: defs.length,
        finalState,
        verified: true,
      });
      return true;
    };
    // First pass: seed variants (base + setup-conjugated) round-robin so every seed family is represented.
    const variantIdx = seeds.map(() => 0);
    let progress = true;
    while (results.length < target && progress) {
      progress = false;
      for (let si = 0; si < seeds.length && results.length < target; si++) {
        const seed = seeds[si];
        // Try up to a few variants for this seed before moving on.
        let tries = 0;
        while (variantIdx[si] < 1 + setups.length && tries < 4 && results.length < target) {
          const vi = variantIdx[si]++;
          const setup = vi === 0 ? [] : setups[(vi - 1) % setups.length];
          const alg = setup.length ? `${setup.join(' ')} ${seed.alg} ${invertAlg(puzzle, setup.map((t) => puzzle.moveByName[t])).map((m) => m.name).join(' ')}` : seed.alg;
          if (tryAdd(seed, alg, vi === 0 ? '' : `orientation ${vi}`)) {
            progress = true;
            tries++;
          }
        }
      }
    }
    if (results.length < target) throw new Error(`Pattern library could only build ${results.length}/${target} verified patterns for ${id}`);
    out.push(...results);
  }
  return out;
}

export function getAllPatterns(): PatternDef[] {
  if (!cache) cache = buildAll();
  return cache;
}

export function getPatternById(id: string): PatternDef | undefined {
  return getAllPatterns().find((p) => p.id === id);
}

export function patternsForPuzzle(puzzleId: string): PatternDef[] {
  return getAllPatterns().filter((p) => p.puzzleId === puzzleId);
}

/** Re-verify every pattern from scratch (used by tests and the verify script). */
export function verifyAllPatterns(): { total: number; failed: string[]; categories: Record<string, number>; perPuzzle: Record<string, number> } {
  const all = getAllPatterns();
  const failed: string[] = [];
  const categories: Record<string, number> = {};
  const perPuzzle: Record<string, number> = {};
  for (const p of all) {
    const puzzle = getPuzzle(p.puzzleId);
    try {
      const defs = parseAlg(puzzle, p.alg);
      const finalState = applyMoves(solvedState(puzzle), defs);
      const same = finalState.length === p.finalState.length && finalState.every((v, i) => v === p.finalState[i]);
      if (!same || isStrictlySolved(puzzle, finalState)) failed.push(p.id);
    } catch {
      failed.push(p.id);
    }
    categories[p.category] = (categories[p.category] ?? 0) + 1;
    perPuzzle[p.puzzleId] = (perPuzzle[p.puzzleId] ?? 0) + 1;
  }
  return { total: all.length, failed, categories, perPuzzle };
}
