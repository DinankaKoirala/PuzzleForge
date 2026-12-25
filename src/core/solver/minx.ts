/**
 * Megaminx / Kilominx / Kilominx (no centres) solvers.
 *
 * Megaminx: the sticker state is converted into cubing's megaminx pattern through a
 * precomputed isomorphism (piece-position map + orientation offsets, derived from the
 * 12 clean face turns) and solved with cubing's megaminx solver. cubing runs from the
 * static copy in `public/cubing` (its own dedicated worker + WASM table are loaded from
 * there), so nothing leaves the browser.
 *
 * Kilominx: the sticker state is converted into the state format of the vendored
 * `kilosolver` (xyzzy's kilominx solver, GPL-3.0, bundled inside cubing) and solved
 * with it. The solver may emit a whole-puzzle `x2` token; it is expanded with a
 * verified own-move word (see kiloX2Word.ts).
 *
 * Every solution is verified by re-applying it to the original sticker state; an
 * invalid or unsupported state raises an Error instead of returning a bogus solution.
 */
import { buildMinx } from '../puzzles/megaminx';
import type { PuzzleDef, Solution } from '../puzzles/types';
import { applyMoves, isStrictlySolved, parseAlg, simplifyAlg, solvedState } from '../state';
import { KILO_X2_WORD } from './kiloX2Word';
import { buildPieceModel, readPieceState, type PieceModel } from './pieceModel';

/** The 12 clean face-turn names in the app's own face order. */
export const CLEAN_FACES = ['U', 'D', 'F', 'B', 'L', 'DR', 'BL', 'FR', 'BR', 'FL', 'R', 'DL'] as const;

/**
 * Own clean-face index -> cubing clean-face index (cubing uses the same 12 names in
 * the same order, but a different orientation of the dodecahedron).
 */
export const CLEAN_ISO = [0, 1, 3, 2, 5, 11, 7, 6, 9, 8, 4, 10] as const;
const CLEAN_INV_ISO: number[] = (() => {
  const inv = new Array<number>(12);
  CLEAN_ISO.forEach((c, i) => {
    inv[c] = i;
  });
  return inv;
})();

/** Own corner-list index -> cubing corner position. */
const CORNER_POSMAP = [2, 7, 6, 1, 0, 9, 18, 15, 16, 17, 11, 13, 10, 5, 4, 3, 8, 19, 14, 12];
/** Orientation offset (delta) per cubing corner position. cub_ori = -own_ori + D[pos] - D[home]. */
const CORNER_D = [0, 0, 0, 1, 2, 1, 0, 0, 2, 0, 2, 0, 1, 1, 2, 0, 0, 0, 0, 1];
/** Own edge-list index -> cubing edge position. */
const EDGE_POSMAP = [7, 6, 26, 1, 0, 23, 20, 25, 22, 11, 18, 24, 17, 16, 14, 12, 5, 10, 13, 4, 8, 9, 3, 27, 2, 29, 19, 15, 21, 28];
/** Edge orientation offset (mod 2; sign is irrelevant mod 2). */
const EDGE_D = [0, 0, 0, 1, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 0, 1, 1, 1, 1, 1, 1, 0, 1, 0, 1];

/** Kilo-solver position -> cubing kilominx position (CORNERS orbit). */
const KILO_PSI = [7, 6, 1, 0, 2, 12, 13, 11, 10, 5, 4, 3, 8, 19, 14, 9, 15, 16, 17, 18];
const KILO_PSI_INV: number[] = (() => {
  const inv = new Array<number>(20);
  KILO_PSI.forEach((c, k) => {
    inv[c] = k;
  });
  return inv;
})();
/** Kilo-solver face index (U R F L BL BR) -> cubing clean-face index. */
const KILO_CUB_FACES = [0, 2, 4, 6, 8, 10];
/** Kilo-solver exponent 1..4 -> own move suffix (own X, X2, X2', X' are amounts 1,2,3,4). */
const KILO_SUFFIX = ['', '', '2', "2'", "'"];

type MinxModel = {
  puzzle: PuzzleDef;
  model: PieceModel;
  corners: number[];
  cornerIndex: Map<number, number>;
  edges: number[];
  edgeIndex: Map<number, number>;
};

const modelCache = new Map<string, MinxModel>();

function getMinxModel(puzzle: PuzzleDef): MinxModel {
  let m = modelCache.get(puzzle.id);
  if (m) return m;
  const model = buildPieceModel(puzzle, [...CLEAN_FACES]);
  const corners = model.pieces.filter((p) => p.kind === 'corner').map((p) => p.id);
  const edges = model.pieces.filter((p) => p.kind === 'edge').map((p) => p.id);
  m = {
    puzzle,
    model,
    corners,
    cornerIndex: new Map(corners.map((p, i) => [p, i])),
    edges,
    edgeIndex: new Map(edges.map((p, i) => [p, i])),
  };
  modelCache.set(puzzle.id, m);
  return m;
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

export function isMinxPuzzle(puzzle: PuzzleDef): boolean {
  return puzzle.id === 'megaminx' || puzzle.id === 'kilominx' || puzzle.id === 'kilominx-nc';
}

// ---------------------------------------------------------------------------
// Runtime module loading (Node for tests / browser for the app)
// ---------------------------------------------------------------------------

type CubingRuntime = {
  KPattern: new (kpuzzle: unknown, patternData: unknown) => unknown;
  kpMegaminx: unknown;
  solveMegaminx: (pattern: unknown) => Promise<{ toString(): string }>;
};

type KiloRuntime = {
  solve: (state: [number[], number[]]) => [number, number][];
  compose: (a: [number[], number[]], b: [number[], number[]]) => [number[], number[]];
  movesFull: [number[], number[]][][];
};

function isBrowserRuntime(): boolean {
  return (
    typeof document !== 'undefined' ||
    typeof (globalThis as { Window?: unknown }).Window !== 'undefined' ||
    (typeof (globalThis as { WorkerGlobalScope?: unknown }).WorkerGlobalScope !== 'undefined' &&
      typeof (globalThis as { process?: unknown }).process === 'undefined')
  );
}

function cubingBaseUrl(): string {
  const envBase = ((import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/') as string;
  const base = envBase.endsWith('/') ? envBase : `${envBase}/`;
  return `${base}cubing/`;
}

let nodeRequire: ((id: string) => any) | null | undefined;

/**
 * Vite 8 rewrites every `import(...)` expression in source into
 * `__vite__injectQuery(spec, 'import')`, even when annotated with `@vite-ignore`.
 * For the vendored runtime under `public/` that turns `/cubing/kilosolver.js`
 * into `/cubing/kilosolver.js?import`, which the dev server rejects (public
 * files must be served as-is, not transformed). Creating the native dynamic
 * import through `Function` keeps Vite from rewriting it, so both dev and
 * production load the vendored ESM modules directly from `public/`.
 */
const nativeImport = new Function('specifier', 'return import(specifier)') as (specifier: string) => Promise<any>;

// Node (Vitest): `new Function` code has no import callback in Vitest's VM, so
// use a regular dynamic import there. This branch never runs in the browser.
const nodeImport = (specifier: string): Promise<any> => import(/* @vite-ignore */ specifier);
const runtimeImport = isBrowserRuntime() ? nativeImport : nodeImport;

let cubingPromise: Promise<CubingRuntime> | null = null;

function loadCubing(): Promise<CubingRuntime> {
  if (cubingPromise) return cubingPromise;
  cubingPromise = (async () => {
    if (!isBrowserRuntime()) {
      const pmod: any = await runtimeImport('cubing/puzzles');
      const smod: any = await runtimeImport('cubing/search');
      const kmod: any = await runtimeImport('cubing/kpuzzle');
      const kpMegaminx = await pmod.puzzles.megaminx.kpuzzle();
      return { KPattern: kmod.KPattern, kpMegaminx, solveMegaminx: smod.solveMegaminx };
    }
    const base = cubingBaseUrl();
    const pmod: any = await runtimeImport(`${base}puzzles/index.js`);
    const smod: any = await runtimeImport(`${base}search/index.js`);
    const kmod: any = await runtimeImport(`${base}kpuzzle/index.js`);
    const kpMegaminx = await pmod.puzzles.megaminx.kpuzzle();
    return { KPattern: kmod.KPattern, kpMegaminx, solveMegaminx: smod.solveMegaminx };
  })();
  cubingPromise.catch(() => {
    cubingPromise = null;
  });
  return cubingPromise;
}

let kiloPromise: Promise<KiloRuntime> | null = null;

function loadKilo(): Promise<KiloRuntime> {
  if (kiloPromise) return kiloPromise;
  kiloPromise = (async () => {
    let spec: string;
    if (isBrowserRuntime()) {
      spec = `${cubingBaseUrl()}kilosolver.js`;
    } else {
      // Node (tests): load public/cubing/kilosolver.js from the project directory.
      if (nodeRequire === undefined) {
        const nm: any = await runtimeImport('node:module');
        nodeRequire = nm.createRequire(import.meta.url);
      }
      const path = nodeRequire!('node:path');
      const url = nodeRequire!('node:url');
      spec = url.pathToFileURL(path.join(process.cwd(), 'public', 'cubing', 'kilosolver.js')).href;
    }
    const mod: any = await runtimeImport(spec);
    if (typeof mod.solveKilominxState !== 'function') throw new Error('Kilominx solver module is missing solveKilominxState');
    return { solve: mod.solveKilominxState, compose: mod.kiloCompose, movesFull: mod.kiloMovesFull };
  })();
  kiloPromise.catch(() => {
    kiloPromise = null;
  });
  return kiloPromise;
}

/**
 * Warm up the megaminx / kilominx solver backends. For kilominx the first solver call
 * builds its phase tables (8-10 s in the browser), so the worker can call this once at
 * startup and report "warming tables" progress.
 */
export async function preloadMinx(kind: 'megaminx' | 'kilominx' | 'all' = 'all'): Promise<void> {
  if (kind === 'megaminx' || kind === 'all') {
    await loadCubing();
  }
  if (kind === 'kilominx' || kind === 'all') {
    const rt = await loadKilo();
    const solved: [number[], number[]] = [Array.from({ length: 20 }, (_, i) => i), new Array<number>(20).fill(0)];
    // Two face turns produce a quick-to-find scramble while still initialising the tables.
    let scr = rt.compose(solved, rt.movesFull[1][1]);
    scr = rt.compose(scr, rt.movesFull[0][1]);
    rt.solve(scr);
  }
}

// ---------------------------------------------------------------------------
// Megaminx
// ---------------------------------------------------------------------------

function megaminxToCubing(m: MinxModel, state: Uint8Array, centerData: { pieces: number[]; orientation: number[] }) {
  const ps = readPieceState(m.model, state);
  const piecesC = new Array<number>(20).fill(-1);
  const oriC = new Array<number>(20).fill(0);
  for (let p = 0; p < 20; p++) {
    const c = CORNER_POSMAP[p];
    const x = ps.pieces[m.corners[p]];
    const home = m.cornerIndex.get(x);
    if (home === undefined) throw new Error('Megaminx state contains an unknown corner piece');
    piecesC[c] = CORNER_POSMAP[home];
    oriC[c] = (((-ps.oris[m.corners[p]] + CORNER_D[c] - CORNER_D[CORNER_POSMAP[home]]) % 3) + 3) % 3;
  }
  const piecesE = new Array<number>(30).fill(-1);
  const oriE = new Array<number>(30).fill(0);
  for (let p = 0; p < 30; p++) {
    const c = EDGE_POSMAP[p];
    const x = ps.pieces[m.edges[p]];
    const home = m.edgeIndex.get(x);
    if (home === undefined) throw new Error('Megaminx state contains an unknown edge piece');
    piecesE[c] = EDGE_POSMAP[home];
    oriE[c] = ((ps.oris[m.edges[p]] + EDGE_D[c] - EDGE_D[EDGE_POSMAP[home]]) % 2 + 2) % 2;
  }
  return {
    CORNERS: { pieces: piecesC, orientation: oriC },
    EDGES: { pieces: piecesE, orientation: oriE },
    CENTERS: { pieces: centerData.pieces.slice(), orientation: centerData.orientation.slice() },
  };
}

function cubingTokenToOwnMove(token: string): string {
  const mt = /^([A-Za-z]+?)(2'|2|')?$/.exec(token);
  if (!mt) throw new Error(`Unexpected solver token "${token}"`);
  const ci = (CLEAN_FACES as readonly string[]).indexOf(mt[1]);
  if (ci < 0) throw new Error(`Unexpected megaminx move "${token}"`);
  return CLEAN_FACES[CLEAN_INV_ISO[ci]] + (mt[2] ?? '');
}

export async function solveMegaminx(puzzle: PuzzleDef, state: Uint8Array): Promise<Solution> {
  if (puzzle.id !== 'megaminx') throw new Error('solveMegaminx expects the megaminx puzzle definition');
  const t0 = now();
  const m = getMinxModel(puzzle);
  // Validate/read the state first (throws a descriptive error on impossible pieces).
  const rt = await loadCubing();
  const centerData = (rt.kpMegaminx as any).defaultPattern().patternData.CENTERS as {
    pieces: number[];
    orientation: number[];
  };
  const pd = megaminxToCubing(m, state, centerData);
  if (isStrictlySolved(puzzle, state)) return { moves: [], method: 'megaminx-sgs', ms: now() - t0 };
  const pat = new rt.KPattern(rt.kpMegaminx, pd);
  let alg: { toString(): string };
  try {
    alg = await rt.solveMegaminx(pat);
  } catch (e) {
    throw new Error(`Megaminx solver failed: ${e instanceof Error ? e.message : String(e)}`);
  }
  const tokens = alg.toString().split(/\s+/).filter(Boolean);
  const ownTokens = tokens.map(cubingTokenToOwnMove);
  const moves = simplifyAlg(puzzle, parseAlg(puzzle, ownTokens.join(' ')));
  const after = applyMoves(state, moves);
  if (!isStrictlySolved(puzzle, after)) throw new Error('Megaminx solver returned a solution that does not solve the cube');
  return {
    moves: moves.map((mv) => mv.name),
    method: 'megaminx-sgs',
    ms: now() - t0,
    notes: 'Solved with the two-phase megaminx search from cubing (vendored runtime).',
  };
}

// ---------------------------------------------------------------------------
// Kilominx (with or without centre stickers)
// ---------------------------------------------------------------------------

function kilominxToKilo(m: MinxModel, state: Uint8Array): [number[], number[]] {
  const ps = readPieceState(m.model, state);
  const pieces = new Array<number>(20).fill(-1);
  const ori = new Array<number>(20).fill(0);
  for (let p = 0; p < 20; p++) {
    const c = CORNER_POSMAP[p];
    const kq = KILO_PSI_INV[c];
    const x = ps.pieces[m.corners[p]];
    const home = m.cornerIndex.get(x);
    if (home === undefined) throw new Error('Kilominx state contains an unknown corner piece');
    pieces[kq] = KILO_PSI_INV[CORNER_POSMAP[home]];
    ori[kq] = (((ps.oris[m.corners[p]] + CORNER_D[CORNER_POSMAP[home]] - CORNER_D[CORNER_POSMAP[p]]) % 3) + 3) % 3;
  }
  return [pieces, ori];
}

export async function solveKilominx(puzzle: PuzzleDef, state: Uint8Array): Promise<Solution> {
  if (puzzle.id !== 'kilominx' && puzzle.id !== 'kilominx-nc') throw new Error('solveKilominx expects a kilominx puzzle definition');
  const t0 = now();
  const m = getMinxModel(puzzle);
  if (isStrictlySolved(puzzle, state)) return { moves: [], method: 'macro-piecewise', ms: now() - t0 };
  const rt = await loadKilo();
  const kiloState = kilominxToKilo(m, state);
  let raw: [number, number][];
  try {
    raw = rt.solve(kiloState);
  } catch (e) {
    throw new Error(`Kilominx solver failed: ${e instanceof Error ? e.message : String(e)}`);
  }
  const ownTokens: string[] = [];
  for (const [face, exp] of raw) {
    if (face === 6) {
      ownTokens.push(...KILO_X2_WORD);
      continue;
    }
    if (face < 0 || face > 6 || exp < 1 || exp > 4) throw new Error(`Unexpected kilominx solver token [${face}, ${exp}]`);
    const ownFaceIdx = CLEAN_INV_ISO[KILO_CUB_FACES[face]];
    ownTokens.push(CLEAN_FACES[ownFaceIdx] + KILO_SUFFIX[exp]);
  }
  const moves = simplifyAlg(puzzle, parseAlg(puzzle, ownTokens.join(' ')));
  const after = applyMoves(state, moves);
  if (!isStrictlySolved(puzzle, after)) throw new Error('Kilominx solver returned a solution that does not solve the cube');
  return {
    moves: moves.map((mv) => mv.name),
    method: 'macro-piecewise',
    ms: now() - t0,
    notes: 'Solved with the vendored xyzzy kilominx solver (three-phase search).',
  };
}

/** Dispatch helper for the minx family. */
export async function solveMinx(puzzle: PuzzleDef, state: Uint8Array): Promise<Solution> {
  if (puzzle.id === 'megaminx') return solveMegaminx(puzzle, state);
  if (puzzle.id === 'kilominx' || puzzle.id === 'kilominx-nc') return solveKilominx(puzzle, state);
  throw new Error(`Puzzle ${puzzle.id} is not a minx puzzle`);
}

/** For tests: expose the model/state conversions. */
export const __minxInternals = {
  getMinxModel,
  megaminxToCubing,
  kilominxToKilo,
  buildMinx,
  solvedState,
};
