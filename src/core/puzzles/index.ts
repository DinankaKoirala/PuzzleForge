import type { PuzzleDef } from './types';
import { buildCubePuzzle } from './cube';
import { buildTower } from './tower';
import { buildSkewb } from './skewb';
import { buildIvy } from './ivy';
import { buildDino } from './dino';
import { buildPyraminx } from './pyraminx';
import { buildMinx } from './megaminx';

export type PuzzleGroup = 'Cubes' | 'Cuboids' | 'Tetrahedra' | 'Dodecahedra' | 'Other';

export type PuzzleCatalogEntry = {
  id: string;
  name: string;
  shortName: string;
  group: PuzzleGroup;
  tagline: string;
  /** Verified solver description shown in the UI. */
  solver: string;
  difficulty: 1 | 2 | 3 | 4 | 5;
};

export const PUZZLE_CATALOG: PuzzleCatalogEntry[] = [
  { id: '2x2', name: '2×2×2 Pocket Cube', shortName: '2×2', group: 'Cubes', tagline: '48 stickers · eight corners', solver: 'Exact 7-corner distance table (anchor normalisation)', difficulty: 1 },
  { id: '3x3', name: '3×3×3 Rubik’s Cube', shortName: '3×3', group: 'Cubes', tagline: '54 stickers · the classic', solver: 'Own two-phase Kociemba implementation', difficulty: 2 },
  { id: '4x4', name: '4×4×4 Revenge Cube', shortName: '4×4', group: 'Cubes', tagline: '96 stickers · 24 wings + 24 centres', solver: 'Reduction: exact 2×2 corners, labelled-wing parity fix, pure 3-cycle orbits', difficulty: 4 },
  { id: '5x5', name: '5×5×5 Professor Cube', shortName: '5×5', group: 'Cubes', tagline: '150 stickers · 24 wings, 24 midges, 48 centres', solver: 'Reduction: Kociemba skeleton, pure 3-cycle orbits', difficulty: 5 },
  { id: '6x6', name: '6×6×6 Cube', shortName: '6×6', group: 'Cubes', tagline: '216 stickers · two wing orbits, four centre orbits', solver: 'Reduction: exact corners, wing parity, pure 3-cycle orbits', difficulty: 5 },
  { id: 'void', name: 'Void Cube 3×3', shortName: 'Void', group: 'Cubes', tagline: '48 stickers · no fixed centres', solver: 'Hidden-centre frames + parity slice search + Kociemba', difficulty: 3 },
  { id: 'tower', name: 'Tower 2×2×3', shortName: 'Tower', group: 'Cuboids', tagline: '40 stickers · cuboid with two solved layers', solver: 'Complete exact distance table', difficulty: 2 },
  { id: 'pyraminx', name: 'Pyraminx', shortName: 'Pyraminx', group: 'Tetrahedra', tagline: '36 stickers · tetrahedral twisty puzzle', solver: 'Exact table + free-tip post-pass', difficulty: 2 },
  { id: 'skewb', name: 'Skewb', shortName: 'Skewb', group: 'Other', tagline: '54 stickers · corner-turning cube', solver: 'Exact depth table over corners and centres', difficulty: 2 },
  { id: 'ivy', name: 'Ivy Cube', shortName: 'Ivy', group: 'Other', tagline: '24 stickers · four corners and four leaves', solver: 'Exact permutation/orientation table', difficulty: 1 },
  { id: 'dino', name: 'Dino Cube', shortName: 'Dino', group: 'Other', tagline: '24 stickers · corner-turning edges', solver: 'Meet-in-the-middle bidirectional BFS', difficulty: 2 },
  { id: 'megaminx', name: 'Megaminx', shortName: 'Megaminx', group: 'Dodecahedra', tagline: '132 stickers · twelve pentagonal faces', solver: 'Multi-phase SGS-style solver (corners, edges, centres)', difficulty: 5 },
  { id: 'kilominx', name: 'Kilominx (with centres)', shortName: 'Kilominx', group: 'Dodecahedra', tagline: '72 stickers · corner-only dodecahedron', solver: 'Dedicated corner solver + x2 frame', difficulty: 3 },
  { id: 'kilominx-nc', name: 'Kilominx (no centres)', shortName: 'Kilominx NC', group: 'Dodecahedra', tagline: '50 stickers · corner-only, centreless', solver: 'Dedicated corner solver + centre-frame search', difficulty: 3 },
];

export const PUZZLE_GROUPS: PuzzleGroup[] = ['Cubes', 'Other', 'Cuboids', 'Tetrahedra', 'Dodecahedra'];

const cache = new Map<string, PuzzleDef>();

/** Build (and memoise) a puzzle definition by id. */
export function getPuzzle(id: string): PuzzleDef {
  const hit = cache.get(id);
  if (hit) return hit;
  let def: PuzzleDef;
  switch (id) {
    case '2x2':
      def = buildCubePuzzle(2);
      break;
    case '3x3':
      def = buildCubePuzzle(3);
      break;
    case '4x4':
      def = buildCubePuzzle(4);
      break;
    case '5x5':
      def = buildCubePuzzle(5);
      break;
    case '6x6':
      def = buildCubePuzzle(6);
      break;
    case 'void':
      def = buildCubePuzzle(3, {
        void: true,
        id: 'void',
        name: 'Void Cube 3×3',
      });
      break;
    case 'tower':
      def = buildTower();
      break;
    case 'pyraminx':
      def = buildPyraminx();
      break;
    case 'skewb':
      def = buildSkewb();
      break;
    case 'ivy':
      def = buildIvy();
      break;
    case 'dino':
      def = buildDino();
      break;
    case 'megaminx':
      def = buildMinx('megaminx');
      break;
    case 'kilominx':
      def = buildMinx('kilominx');
      break;
    case 'kilominx-nc':
      def = buildMinx('kilominx-nc');
      break;
    default:
      throw new Error(`Unknown puzzle "${id}"`);
  }
  cache.set(id, def);
  return def;
}

export function puzzleCatalogEntry(id: string): PuzzleCatalogEntry {
  const e = PUZZLE_CATALOG.find((x) => x.id === id);
  if (!e) throw new Error(`Unknown puzzle "${id}"`);
  return e;
}

export function hasPuzzle(id: string): boolean {
  return PUZZLE_CATALOG.some((x) => x.id === id);
}
