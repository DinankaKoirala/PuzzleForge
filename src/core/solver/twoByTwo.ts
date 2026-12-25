/**
 * 2×2×2 solver.
 *
 * R, U and F face turns never move the DBL corner. For any 2×2 state we first
 * apply the inverse of one of 24 precomputed setup words to bring the DBL piece
 * home and untwisted, then solve the remaining seven corners with R, U and F
 * turns only using a complete exact distance table over those seven corners
 * (5040 permutations × 729 orientations = 3,674,160 states). The table solution
 * is exact (optimal for the seven-corner group).
 *
 * Every solution is verified against the original sticker state.
 */
import type { PuzzleDef, Solution } from '../puzzles/types';
import { applyMoves, invertAlg, isStrictlySolved } from '../state';
import { buildPieceModel, readPieceState, type PieceModel } from './pieceModel';
import {
  combineFactors,
  encodeProduct,
  oriFactor,
  permFactor,
  reconstructSolution,
  runProductBfs,
  type ProductCoords,
} from './tableSolver';

export type TwoByTwoTable = {
  puzzle: PuzzleDef;
  model: PieceModel;
  anchor: number;
  moveNames: string[];
  coords: ProductCoords;
  dist: Uint8Array;
  buildMs: number;
  reached: number;
  maxDist: number;
  total: number;
  /** setupWords[anchorPos * 3 + anchorOri] = move names taking solved → that anchor state. */
  setupWords: string[][];
};

const MOVE_NAMES = ['R', "R'", 'U', "U'", 'F', "F'"] as const;
const DBL_COLORS = [3, 4, 5]; // D, L, B colour indices sorted

const cache = new Map<string, Promise<TwoByTwoTable>>();
const syncCache = new Map<string, TwoByTwoTable>();

/** Build (or return the cached) 2×2 table synchronously. */
export function getTwoByTwoTableSync(puzzle: PuzzleDef): TwoByTwoTable {
  let t = syncCache.get(puzzle.id);
  if (!t) {
    t = buildTwoByTwoTable(puzzle);
    syncCache.set(puzzle.id, t);
  }
  return t;
}

function buildTwoByTwoTable(puzzle: PuzzleDef): TwoByTwoTable {
  const t0 = Date.now();
  const model = buildPieceModel(puzzle); // all moves, for the anchor setup BFS
  const anchorPiece = model.pieces.find((p) => p.colors.length === 3 && p.colors.join(',') === DBL_COLORS.join(','));
  if (!anchorPiece) throw new Error('2×2 puzzle has no DBL anchor corner');
  const anchor = anchorPiece.id;

  // BFS over the 24 possible (position, orientation) states of the anchor piece.
  const allNames = puzzle.moves.map((m) => m.name);
  const totalAnchorStates = model.pieces.length * 3;
  const setupWords: string[][] = Array.from({ length: totalAnchorStates }, () => []);
  const seen = new Uint8Array(totalAnchorStates);
  const start = anchor * 3 + 0;
  seen[start] = 1;
  const queue: number[] = [start];
  for (let qi = 0; qi < queue.length; qi++) {
    const code = queue[qi];
    const pos = (code / 3) | 0;
    const ori = code % 3;
    for (const name of allNames) {
      const q = model.positionMove[name][pos];
      const no = (ori + model.oriDelta[name][pos]) % 3;
      const nc = q * 3 + no;
      if (!seen[nc]) {
        seen[nc] = 1;
        setupWords[nc] = [...setupWords[code], name];
        queue.push(nc);
      }
    }
  }
  if (queue.length !== totalAnchorStates) throw new Error('2×2 anchor setup BFS did not reach all 24 states');

  const group = model.pieces.map((p) => p.id).filter((id) => id !== anchor);
  const factors = [
    permFactor(model, 'perm', group, [...MOVE_NAMES]),
    oriFactor(model, 'ori', group, 3, [...MOVE_NAMES], { reachableOnly: true }),
  ];
  const coords = combineFactors(factors, [...MOVE_NAMES]);
  const bfs = runProductBfs(coords);

  return {
    puzzle,
    model,
    anchor,
    moveNames: [...MOVE_NAMES],
    coords,
    dist: bfs.dist,
    buildMs: Date.now() - t0,
    reached: bfs.reached,
    maxDist: bfs.maxDist,
    total: coords.total,
    setupWords,
  };
}

export function getTwoByTwoTable(puzzle: PuzzleDef): Promise<TwoByTwoTable> {
  let job = cache.get(puzzle.id);
  if (!job) {
    job = new Promise<TwoByTwoTable>((resolve) => {
      setTimeout(() => resolve(buildTwoByTwoTable(puzzle)), 0);
    });
    cache.set(puzzle.id, job);
    job.catch(() => cache.delete(puzzle.id));
  }
  return job;
}

export function twoByTwoTableInfo(table: TwoByTwoTable): { total: number; reached: number; maxDist: number; buildMs: number } {
  return { total: table.total, reached: table.reached, maxDist: table.maxDist, buildMs: table.buildMs };
}

/** Core solver returning the verified move-name sequence. */
export async function solveTwoByTwoNames(puzzle: PuzzleDef, state: Uint8Array, tableArg?: TwoByTwoTable): Promise<string[]> {
  const table = tableArg ?? (await getTwoByTwoTable(puzzle));
  const ps0 = readPieceState(table.model, state);
  let anchorPos = -1;
  for (let p = 0; p < ps0.pieces.length; p++) if (ps0.pieces[p] === table.anchor) anchorPos = p;
  if (anchorPos < 0) throw new Error('2×2 state is missing the anchor corner piece');
  const anchorCode = anchorPos * 3 + ps0.oris[anchorPos];
  const setupDefs = table.setupWords[anchorCode].map((n) => puzzle.moveByName[n]);
  // Apply the inverse setup word so the DBL piece returns home, untwisted.
  const normalized = applyMoves(state, invertAlg(puzzle, setupDefs));
  const ps = readPieceState(table.model, normalized);
  if (ps.pieces[table.anchor] !== table.anchor || ps.oris[table.anchor] !== 0) {
    throw new Error('2×2 anchor normalization failed');
  }
  const vals = encodeProduct(table.coords, ps);
  const tableMoves = reconstructSolution(table.coords, table.dist, vals);
  const names = [...invertAlg(puzzle, setupDefs).map((m) => m.name), ...tableMoves];
  const defs = names.map((name) => {
    const mv = puzzle.moveByName[name];
    if (!mv) throw new Error(`2×2 solver produced unknown move "${name}"`);
    return mv;
  });
  const after = applyMoves(state, defs);
  if (!isStrictlySolved(puzzle, after)) throw new Error('2×2 solver produced a solution that does not solve the cube');
  return names;
}

/** Solve a 2×2 state. */
export async function solveTwoByTwo(puzzle: PuzzleDef, state: Uint8Array): Promise<Solution> {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  if (puzzle.id !== '2x2') throw new Error('solveTwoByTwo expects the 2x2 puzzle definition');
  const table = await getTwoByTwoTable(puzzle);
  const names = await solveTwoByTwoNames(puzzle, state, table);
  return {
    moves: names,
    method: 'ida-star-table',
    ms: (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0,
    optimal: true,
    notes: 'Exact 7-corner distance table after an anchor-normalising setup word; the table part is optimal.',
  };
}
