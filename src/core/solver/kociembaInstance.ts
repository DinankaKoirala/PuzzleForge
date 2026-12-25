/** Shared, lazily built 3x3 Kociemba solver instance (tables ~0.4 s, built once per worker). */
import { buildCubePuzzle, CUBE_FACE_ORDER } from '../puzzles/cube';
import { applyMove, solvedState } from '../state';
import { faceletsToCubie, stickerStateToFacelets } from './cubie3';
import {
  Kociemba,
  buildKociembaMoveCubes,
  buildKociembaTables,
  type KociembaTables,
} from './kociemba';

let cached: { solver: Kociemba; buildMs: number } | null = null;

export function getKociemba(): { solver: Kociemba; buildMs: number } {
  if (cached) return cached;
  const cube = buildCubePuzzle(3);
  const quarterTurns: Record<string, ReturnType<typeof faceletsToCubie>> = {};
  for (const f of CUBE_FACE_ORDER) {
    const mv = cube.moveByName[f];
    const moved = applyMove(solvedState(cube), mv);
    quarterTurns[f] = faceletsToCubie(stickerStateToFacelets(cube, moved));
  }
  const t0 = Date.now();
  const moveCubes = buildKociembaMoveCubes(quarterTurns);
  const tables: KociembaTables = buildKociembaTables(moveCubes);
  const solver = new Kociemba(moveCubes, tables, quarterTurns);
  cached = { solver, buildMs: Date.now() - t0 };
  return cached;
}
