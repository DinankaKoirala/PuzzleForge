/**
 * Exact-table solver toolkit and the table-driven puzzle solvers.
 *
 * For small puzzles the reachable state space (encoded as a product of piece
 * permutation/orientation coordinates) is small enough for a complete breadth-first
 * distance table. The table yields optimal solutions by greedy descent.
 *
 * Configured puzzles: Tower 2×2×3, Skewb, Ivy Cube, Pyraminx (free tips are solved
 * afterwards). All solutions are pure coordinates of the puzzle's own moves.
 */
import type { PuzzleDef } from '../puzzles/types';
import { applyMoves, isStrictlySolved, solvedState } from '../state';
import { buildPieceModel, readPieceState, type PieceModel } from './pieceModel';
import {
  combineFactors,
  encodeProduct,
  oriFactor,
  permFactor,
  productIndex,
  reconstructSolution,
  runProductBfs,
  type Factor,
  type ProductCoords,
} from './tableSolver';

export type FactorSpec =
  | { kind: 'perm'; group: number[]; reachableOnly?: boolean }
  | { kind: 'ori'; group: number[]; mod: number; reachableOnly?: boolean };

export type ExactTable = {
  key: string;
  puzzle: PuzzleDef;
  model: PieceModel;
  moveNames: string[];
  coords: ProductCoords;
  dist: Uint8Array;
  buildMs: number;
  solveMs: number;
  reached: number;
  maxDist: number;
  total: number;
};

export type TableProgress = (reached: number, depth: number) => void;

function buildTable(
  puzzle: PuzzleDef,
  model: PieceModel,
  moveNames: string[],
  specs: FactorSpec[],
  onProgress?: TableProgress,
): Omit<ExactTable, 'solveMs' | 'key'> {
  const t0 = Date.now();
  const factors: Factor[] = specs.map((s, i) => {
    if (s.kind === 'perm') {
      return permFactor(model, `perm${i}`, s.group, moveNames, { reachableOnly: s.reachableOnly });
    }
    return oriFactor(model, `ori${i}`, s.group, s.mod, moveNames, { reachableOnly: s.reachableOnly });
  });
  const coords = combineFactors(factors, moveNames);
  const bfs = runProductBfs(coords, onProgress);
  return {
    puzzle,
    model,
    moveNames,
    coords,
    dist: bfs.dist,
    buildMs: Date.now() - t0,
    reached: bfs.reached,
    maxDist: bfs.maxDist,
    total: coords.total,
  };
}

function solveTableState(table: Omit<ExactTable, 'solveMs' | 'key'>, rawState: Uint8Array): string[] {
  const ps = readPieceState(table.model, rawState);
  const vals = encodeProduct(table.coords, ps);
  return reconstructSolution(table.coords, table.dist, vals);
}

function tableStateIsSolved(table: { model: PieceModel }, state: Uint8Array): boolean {
  return readPieceState(table.model, state).pieces.every((x, i) => x === i) &&
    Array.from(readPieceState(table.model, state).oris).every((o) => o === 0);
}

// ---------------------------------------------------------------------------
// Per-puzzle table configurations
// ---------------------------------------------------------------------------

type TableConfig = {
  id: string;
  /** Optional post-processing pass run after the table solution (e.g. Pyraminx tips). */
  post?: (puzzle: PuzzleDef, state: Uint8Array, mainMoves: string[]) => string[];
  build(puzzle: PuzzleDef): { model: PieceModel; moveNames: string[]; specs: FactorSpec[] };
};

function cornerGroup(model: PieceModel, kind: string): number[] {
  return model.pieces.filter((p) => p.kind === kind).map((p) => p.id);
}

const PYRAMINX_MAIN = ['U', "U'", 'R', "R'", 'L', "L'", 'B', "B'"];
const PYRAMINX_TIP_MOVES = ['u', 'r', 'l', 'b'];
const PYRAMINX_TIP_PIECES = [4, 5, 6, 7];

const CONFIGS: Record<string, TableConfig> = {
  tower: {
    id: 'tower',
    build(puzzle) {
      const moveNames = puzzle.moves.map((m) => m.name);
      const model = buildPieceModel(puzzle, moveNames);
      return {
        model,
        moveNames,
        specs: [
          { kind: 'perm', group: cornerGroup(model, 'corner') },
          { kind: 'perm', group: cornerGroup(model, 'edge') },
        ],
      };
    },
  },
  skewb: {
    id: 'skewb',
    build(puzzle) {
      const moveNames = puzzle.moves.map((m) => m.name);
      const model = buildPieceModel(puzzle, moveNames);
      const corners = cornerGroup(model, 'corner');
      const centers = cornerGroup(model, 'center');
      // Four corners on one tetrahedral orbit form a closed position group under the moves.
      const orbit4 = [0, 2, 4, 7].filter((id) => corners.includes(id));
      const group = orbit4.length === 4 ? orbit4 : corners.slice(0, 4);
      return {
        model,
        moveNames,
        specs: [
          { kind: 'perm', group, reachableOnly: true },
          { kind: 'ori', group: corners, mod: 3, reachableOnly: true },
          { kind: 'perm', group: centers, reachableOnly: true },
        ],
      };
    },
  },
  ivy: {
    id: 'ivy',
    build(puzzle) {
      const moveNames = puzzle.moves.map((m) => m.name);
      const model = buildPieceModel(puzzle, moveNames);
      return {
        model,
        moveNames,
        specs: [
          { kind: 'ori', group: cornerGroup(model, 'corner'), mod: 3, reachableOnly: true },
          { kind: 'perm', group: cornerGroup(model, 'center'), reachableOnly: true },
        ],
      };
    },
  },
  pyraminx: {
    id: 'pyraminx',
    post: solvePyraminxTips,
    build(puzzle) {
      const model = buildPieceModel(puzzle, PYRAMINX_MAIN, { include: [0, 1, 2, 3, 8, 9, 10, 11, 12, 13] });
      const corners = model.pieces.filter((p) => p.kind === 'corner').map((p) => p.id);
      const edges = model.pieces.filter((p) => p.kind === 'edge').map((p) => p.id);
      return {
        model,
        moveNames: PYRAMINX_MAIN,
        specs: [
          { kind: 'perm', group: corners },
          { kind: 'ori', group: corners, mod: 3, reachableOnly: true },
          { kind: 'perm', group: edges },
          { kind: 'ori', group: edges, mod: 2, reachableOnly: true },
        ],
      };
    },
  },
};

// ---------------------------------------------------------------------------
// Pyraminx tips
// ---------------------------------------------------------------------------

const tipModelCache = new Map<string, PieceModel>();

function getTipModel(puzzle: PuzzleDef): PieceModel {
  let m = tipModelCache.get(puzzle.id);
  if (!m) {
    m = buildPieceModel(puzzle, PYRAMINX_TIP_MOVES, { include: PYRAMINX_TIP_PIECES });
    tipModelCache.set(puzzle.id, m);
  }
  return m;
}

/** Tip piece index (0..3) -> clockwise tip move name ("u", "r", "l", "b"). */
function tipMoveForPiece(puzzle: PuzzleDef): string[] {
  const model = getTipModel(puzzle);
  const out = new Array<string>(4).fill('');
  for (const mv of PYRAMINX_TIP_MOVES) {
    const delta = model.oriDelta[mv];
    const p = model.positionMove[mv];
    for (let i = 0; i < 4; i++) {
      if (p[i] === i && delta[i] !== 0) out[i] = mv;
    }
  }
  return out;
}

function solvePyraminxTips(puzzle: PuzzleDef, state: Uint8Array, mainMoves: string[]): string[] {
  // Tips are untouched by the main moves, so their state can be read directly.
  const model = getTipModel(puzzle);
  const ps = readPieceState(model, state);
  const clock = tipMoveForPiece(puzzle);
  const out = [...mainMoves];
  for (let i = 0; i < 4; i++) {
    const o = ps.oris[i] % 3;
    if (o === 0) continue;
    const name = clock[i];
    if (!name) continue;
    const delta = ((model.oriDelta[name][i] % 3) + 3) % 3;
    // Find k in {1,2} with o + k*delta == 0 (mod 3).
    for (let k = 1; k <= 2; k++) {
      if ((o + k * delta) % 3 === 0) {
        for (let j = 0; j < k; j++) out.push(name);
        break;
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Cache and public API
// ---------------------------------------------------------------------------

const tableCache = new Map<string, ExactTable>();
const pending = new Map<string, Promise<ExactTable>>();

/** Get (building lazily) the exact distance table for a table-solved puzzle. */
export function getExactTable(puzzle: PuzzleDef, onProgress?: TableProgress): Promise<ExactTable> {
  const cached = tableCache.get(puzzle.id);
  if (cached) return Promise.resolve(cached);
  const inflight = pending.get(puzzle.id);
  if (inflight) return inflight;
  const config = CONFIGS[puzzle.id];
  if (!config) return Promise.reject(new Error(`No exact-table configuration for puzzle "${puzzle.id}"`));
  const job = new Promise<ExactTable>((resolve, reject) => {
    // Yield once so callers can paint a "building table" state before the BFS starts.
    setTimeout(() => {
      try {
        const { model, moveNames, specs } = config.build(puzzle);
        const built = buildTable(puzzle, model, moveNames, specs, onProgress);
        const table: ExactTable = { ...built, key: puzzle.id, solveMs: 0 };
        tableCache.set(puzzle.id, table);
        resolve(table);
      } catch (e) {
        pending.delete(puzzle.id);
        reject(e);
      }
    }, 0);
  });
  pending.set(puzzle.id, job);
  return job;
}

export function hasTableConfig(puzzleId: string): boolean {
  return puzzleId in CONFIGS;
}

/**
 * Exact reachability check for table-configured puzzles (Tower, Skewb, Ivy, Pyraminx).
 * The complete distance table is built synchronously on first use and cached, so this
 * answers "is this state reachable by legal moves at all?" with 100% certainty — it
 * catches constraints that are not simple orientation/parity sums. Returns undefined
 * for puzzles without an exact table.
 */
export function isReachableByTableSync(puzzle: PuzzleDef, state: Uint8Array): boolean | undefined {
  const config = CONFIGS[puzzle.id];
  if (!config) return undefined;
  let table = tableCache.get(puzzle.id);
  if (!table) {
    const { model, moveNames, specs } = config.build(puzzle);
    const built = buildTable(puzzle, model, moveNames, specs);
    table = { ...built, key: puzzle.id, solveMs: 0 };
    tableCache.set(puzzle.id, table);
  }
  try {
    const ps = readPieceState(table.model, state);
    const vals = encodeProduct(table.coords, ps);
    if (vals.length !== table.coords.factors.length) return false;
    return table.dist[productIndex(table.coords, vals)] !== 255;
  } catch {
    return false;
  }
}

/** Solve one of the table-configured puzzles. The returned moves are verified. */
export async function solveWithTable(puzzle: PuzzleDef, state: Uint8Array, onProgress?: TableProgress): Promise<string[]> {
  const table = await getExactTable(puzzle, onProgress);
  const config = CONFIGS[puzzle.id];
  const ps = readPieceState(table.model, state);
  const vals = encodeProduct(table.coords, ps);
  const mainMoves = reconstructSolution(table.coords, table.dist, vals);
  let moves = mainMoves;
  if (config) moves = config.post ? config.post(puzzle, state, mainMoves) : mainMoves;
  // Parse to MoveDefs for simplification, then verify on the actual sticker state.
  const defs = moves.map((name) => {
    const mv = puzzle.moveByName[name];
    if (!mv) throw new Error(`Table solver produced unknown move "${name}" for ${puzzle.id}`);
    return mv;
  });
  const after = applyMoves(state, defs);
  if (!isStrictlySolved(puzzle, after)) {
    throw new Error(`Table solver for ${puzzle.id} produced a solution that does not solve the cube`);
  }
  return defs.map((m) => m.name);
}

export function exactTableCacheInfo(): { id: string; total: number; reached: number; maxDist: number; buildMs: number }[] {
  return [...tableCache.values()].map((t) => ({ id: t.key, total: t.total, reached: t.reached, maxDist: t.maxDist, buildMs: t.buildMs }));
}

export function clearExactTableCache(): void {
  tableCache.clear();
  pending.clear();
  void solvedState;
  void tableStateIsSolved;
  void solveTableState;
}
