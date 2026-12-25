/**
 * End-to-end verification of everything the app claims to be "verified":
 *
 *   1. Puzzle definitions and move tables (orders, inverses, colour inventories).
 *   2. "Fix Physical Cube" diagnostics — no false errors on random states, and
 *      genuine errors on corrupted states (colour counts, twists, flips, parity,
 *      unreachable configurations).
 *   3. The pattern library — every stored algorithm reproduces its stored state.
 *   4. Every registered solver — solves deterministic random scrambles and the
 *      returned move sequence is replayed on the original state and strictly solved.
 *   5. Colour-science helpers used by the webcam scanner (CIEDE2000 reference data).
 *
 * Run with: npm run verify   (or: npx tsx scripts/verify.ts --scrambles=2)
 */
import { PUZZLE_CATALOG, getPuzzle } from '../src/core/puzzles/index';
import {
  applyMoves,
  expectedColorCounts,
  isStrictlySolved,
  isVisuallySolved,
  solvedState,
  DEFAULT_SCRAMBLE_LENGTH,
} from '../src/core/state';
import { makeScramble, scramblePool } from '../src/core/scramble';
import { mulberry32 } from '../src/core/rng';
import { diagnose } from '../src/core/diagnostics';
import { getAllPatterns, PATTERN_CATEGORIES, verifyAllPatterns } from '../src/core/patterns';
import { solverMethodFor, solverSupports, solvePuzzleById, type SolveProgress } from '../src/core/solver/index';
import { buildPieceModel } from '../src/core/solver/pieceModel';
import { deltaE2000, hexToRgb, rgbToLab } from '../src/scanner/color';
import { classifySamples, getFaceTemplates, sampleFaceFromImage, type RawSample } from '../src/scanner/scanEngine';
import type { PuzzleDef } from '../src/core/puzzles/types';

const args = process.argv.slice(2);
const scrambleArg = args.find((a) => a.startsWith('--scrambles='));
const SCRAMBLES = Math.max(1, Number(scrambleArg?.split('=')[1] ?? 1) || 1);
const onlyArg = args.find((a) => a.startsWith('--only='));
const ONLY = onlyArg ? new Set(onlyArg.split('=')[1].split(',')) : null;

let checks = 0;
let failures = 0;
const failureMessages: string[] = [];

function check(cond: boolean, message: string): void {
  checks++;
  if (!cond) {
    failures++;
    failureMessages.push(message);
    console.log(`  \x1b[31m✗ FAIL\x1b[0m ${message}`);
  }
}

function section(title: string): boolean {
  if (ONLY && !ONLY.has(title)) return false;
  console.log(`\n\x1b[1m${title}\x1b[0m`);
  return true;
}

/** Dynamic scramble length that keeps the verification quick while still scrambling every orbit. */
function scrambleLength(puzzle: PuzzleDef): number {
  if (puzzle.id === '4x4' || puzzle.id === '5x5' || puzzle.id === '6x6') return 28;
  return Math.min(16, DEFAULT_SCRAMBLE_LENGTH[puzzle.id] ?? 12);
}

// ---------------------------------------------------------------------------
// Corruption helpers (used by diagnostics checks and unit tests)
// ---------------------------------------------------------------------------
function firstPiece(puzzle: PuzzleDef, pred: (kind: string, slots: number[], mod: number) => boolean): { kind: string; slots: number[] } | null {
  const model = buildPieceModel(puzzle);
  for (let p = 0; p < model.pieces.length; p++) {
    const mp = model.pieces[p];
    const mod = Math.max(1, model.mods[p]);
    if (pred(mp.kind, mp.slots, mod)) return { kind: mp.kind, slots: mp.slots };
  }
  return null;
}

function twistCorner(state: Uint8Array, piece: { slots: number[] }): Uint8Array {
  const [a, b, c] = piece.slots;
  const next = state.slice();
  next[a] = state[b];
  next[b] = state[c];
  next[c] = state[a];
  return next;
}

function flipEdge(state: Uint8Array, piece: { slots: number[] }): Uint8Array {
  const [a, b] = piece.slots;
  const next = state.slice();
  next[a] = state[b];
  next[b] = state[a];
  return next;
}

function swapTwoPieces(puzzle: PuzzleDef, state: Uint8Array, kind: string, slotsLength: number, requireMod?: number): Uint8Array | null {
  const model = buildPieceModel(puzzle);
  const group: { slots: number[] }[] = [];
  for (let p = 0; p < model.pieces.length; p++) {
    const mp = model.pieces[p];
    const mod = Math.max(1, model.mods[p]);
    if (mp.kind !== kind || mp.slots.length !== slotsLength) continue;
    if (requireMod !== undefined && mod !== requireMod) continue;
    group.push(mp);
  }
  if (group.length < 2) return null;
  const a = group[0].slots;
  const b = group[1].slots;
  const next = state.slice();
  for (let k = 0; k < a.length; k++) {
    next[a[k]] = state[b[k]];
    next[b[k]] = state[a[k]];
  }
  return next;
}

// ---------------------------------------------------------------------------
// 1. Definitions
// ---------------------------------------------------------------------------
if (section('definitions')) {
  for (const entry of PUZZLE_CATALOG) {
    const puzzle = getPuzzle(entry.id);
    const solved = solvedState(puzzle);
    check(puzzle.stickers.length === entry.id.length || puzzle.stickers.length > 0, `${entry.id}: has stickers`);
    check(isStrictlySolved(puzzle, solved), `${entry.id}: solved state is strictly solved`);
    check(isVisuallySolved(puzzle, solved), `${entry.id}: solved state is visually solved`);
    const counts = expectedColorCounts(puzzle);
    const total = counts.reduce((a, b) => a + b, 0);
    check(total === puzzle.stickers.length, `${entry.id}: colour counts sum to sticker count (${total})`);
    // Every sticker's colour is a valid palette index.
    check(solved.every((c) => c >= 0 && c < puzzle.colors.length), `${entry.id}: solved colours are valid`);
    // Move orders and inverses.
    let movesOk = true;
    for (const mv of puzzle.moves) {
      let s = solved;
      for (let t = 0; t < mv.order; t++) s = applyMoves(s, [mv]);
      if (!isStrictlySolved(puzzle, s)) {
        movesOk = false;
        console.log(`    ${entry.id}: move ${mv.name} order ${mv.order} does not return to solved`);
      }
    }
    check(movesOk, `${entry.id}: applying any move order times returns to solved`);
    // Scramble pool non-empty and within the puzzle's moves.
    const pool = scramblePool(puzzle);
    check(pool.length > 0, `${entry.id}: scramble pool non-empty`);
    check(pool.every((m) => puzzle.moveByName[m.name] === m), `${entry.id}: scramble pool moves exist`);
    if (entry.id === '4x4' || entry.id === '5x5' || entry.id === '6x6') {
      const names = new Set(pool.map((m) => m.name));
      check([...names].some((n) => n.startsWith('2') || /^2[A-Z]/.test(n) || /\dw/.test(n) || n.startsWith('Rw') || n.startsWith('2R') || n.includes('w') || /^\d[A-Z]$/.test(n)), `${entry.id}: scramble pool mixes outer, wide and inner moves`);
      check([...names].some((n) => /^\d[A-Z]$/.test(n)), `${entry.id}: scramble pool includes inner slices`);
    }
  }
  // Deterministic scrambles never repeat a family consecutively.
  {
    const rng = mulberry32(123);
    let repeats = 0;
    for (const entry of PUZZLE_CATALOG) {
      const p = getPuzzle(entry.id);
      const ms = makeScramble(p, 21, rng);
      for (let i = 1; i < ms.length; i++) if (ms[i].family === ms[i - 1].family) repeats++;
    }
    check(repeats === 0, 'scrambles never repeat the same move family consecutively');
  }
}

// ---------------------------------------------------------------------------
// 2. Diagnostics
// ---------------------------------------------------------------------------
if (section('diagnostics')) {
  const rng = mulberry32(2024);
  for (const entry of PUZZLE_CATALOG) {
    const puzzle = getPuzzle(entry.id);
    check(solverSupports(entry.id), `${entry.id}: solver is registered`);
    let falseErrors = 0;
    for (let k = 0; k < 5; k++) {
      const st = applyMoves(solvedState(puzzle), makeScramble(puzzle, scrambleLength(puzzle), rng));
      const rep = diagnose(puzzle, st);
      if (rep.issues.some((i) => i.severity === 'error')) {
        falseErrors++;
        console.log(`    ${entry.id}: false error on random scramble: ${rep.issues.filter((i) => i.severity === 'error').map((i) => i.id).join(', ')}`);
      }
    }
    check(falseErrors === 0, `${entry.id}: random scrambles produce no diagnostic errors`);
    const solvedRep = diagnose(puzzle, solvedState(puzzle));
    check(solvedRep.legal && solvedRep.issues.length === 0, `${entry.id}: solved state has a clean report`);

    // Unpainted sticker.
    {
      const st = solvedState(puzzle);
      st[0] = 255;
      const rep = diagnose(puzzle, st);
      check(rep.issues.some((i) => i.id === 'unpainted' && i.severity === 'error') && !rep.legal, `${entry.id}: unpainted sticker is an error`);
    }
    // Colour count mismatch.
    {
      const st = solvedState(puzzle);
      const c0 = st[0];
      const other = st.find((c) => c !== c0)!;
      st[0] = other;
      const rep = diagnose(puzzle, st);
      check(rep.issues.some((i) => i.severity === 'error'), `${entry.id}: wrong colour count is an error`);
    }
  }

  // Known invariants: corner twists (where corner orientation sum mod 3 is a real invariant).
  const twistPuzzles = ['2x2', '3x3', '4x4', '5x5', '6x6', 'void', 'tower', 'megaminx', 'kilominx', 'kilominx-nc'];
  for (const id of twistPuzzles) {
    const puzzle = getPuzzle(id);
    const corner = firstPiece(puzzle, (kind, slots, mod) => kind === 'corner' && slots.length === 3 && mod === 3);
    check(!!corner, `${id}: has a 3-sticker corner piece`);
    if (!corner) continue;
    const st = twistCorner(solvedState(puzzle), corner);
    const rep = diagnose(puzzle, st);
    check(rep.issues.some((i) => i.id === 'orientation-corner' && i.severity === 'error') && !rep.legal, `${id}: single twisted corner is flagged`);
  }

  // Known invariants: flipped edges.
  const flipPuzzles = ['3x3', '4x4', '5x5', '6x6', 'void', 'tower', 'dino', 'megaminx', 'pyraminx'];
  for (const id of flipPuzzles) {
    const puzzle = getPuzzle(id);
    const edge = firstPiece(puzzle, (kind, slots, mod) => kind === 'edge' && slots.length === 2 && mod === 2);
    check(!!edge, `${id}: has a 2-sticker edge piece with orientation`);
    if (!edge) continue;
    const st = flipEdge(solvedState(puzzle), edge);
    const rep = diagnose(puzzle, st);
    check(rep.issues.some((i) => i.severity === 'error') && !rep.legal, `${id}: single flipped edge is flagged`);
  }

  // Parity / reachability constraints.
  const swapCases: { id: string; kind: string; len: number; mod?: number; expectError: boolean; expectInfo?: string }[] = [
    { id: '3x3', kind: 'corner', len: 3, mod: 3, expectError: true },
    { id: '3x3', kind: 'edge', len: 2, mod: 2, expectError: true },
    { id: '5x5', kind: 'corner', len: 3, mod: 3, expectError: true },
    { id: 'skewb', kind: 'corner', len: 3, expectError: true },
    { id: 'skewb', kind: 'center', len: 1, expectError: true },
    { id: 'ivy', kind: 'corner', len: 3, expectError: true },
    { id: 'ivy', kind: 'center', len: 1, expectError: true },
    { id: 'dino', kind: 'edge', len: 2, expectError: true },
    { id: 'pyraminx', kind: 'edge', len: 2, expectError: true },
    { id: 'megaminx', kind: 'corner', len: 3, expectError: true },
    { id: 'megaminx', kind: 'edge', len: 2, expectError: true },
    { id: 'kilominx', kind: 'corner', len: 3, expectError: true },
    { id: 'kilominx-nc', kind: 'corner', len: 3, expectError: true },
    { id: 'tower', kind: 'corner', len: 3, mod: 3, expectError: false },
    { id: '2x2', kind: 'corner', len: 3, mod: 3, expectError: false },
    { id: 'void', kind: 'corner', len: 3, expectError: false, expectInfo: 'void-parity-note' },
  ];
  for (const c of swapCases) {
    const puzzle = getPuzzle(c.id);
    // Use a scrambled base so the swapped pieces are not merely two solved pieces in their home slots.
    const base = applyMoves(solvedState(puzzle), makeScramble(puzzle, scrambleLength(puzzle), mulberry32(77)));
    const st = swapTwoPieces(puzzle, base, c.kind, c.len, c.mod);
    check(!!st, `${c.id}: swap fixture available (${c.kind})`);
    if (!st) continue;
    const rep = diagnose(puzzle, st);
    const hasError = rep.issues.some((i) => i.severity === 'error');
    if (c.expectError) check(hasError, `${c.id}: swapping two ${c.kind} pieces is flagged as an error`);
    else if (c.expectInfo) check(!hasError && rep.issues.some((i) => i.id === c.expectInfo), `${c.id}: swapping two ${c.kind} pieces produces informational "${c.expectInfo}" only`);
    else check(!hasError, `${c.id}: swapping two ${c.kind} pieces is reachable (no error)`);
  }

  // Exact table reachability for table-driven puzzles.
  for (const id of ['tower', 'skewb', 'ivy', 'pyraminx']) {
    const puzzle = getPuzzle(id);
    const base = applyMoves(solvedState(puzzle), makeScramble(puzzle, scrambleLength(puzzle), mulberry32(11)));
    const rep = diagnose(puzzle, base);
    const reach = rep.invariants.find((i) => i.label === 'Legal-move reachability');
    check(!!reach && reach.ok, `${id}: exact table confirms a random scramble is reachable`);
  }
}

// ---------------------------------------------------------------------------
// 3. Patterns
// ---------------------------------------------------------------------------
if (section('patterns')) {
  const all = getAllPatterns();
  const res = verifyAllPatterns();
  check(all.length >= 100, `pattern library holds at least 100 patterns (has ${all.length})`);
  check(res.failed.length === 0, `every pattern re-verifies from its stored algorithm (failed: ${res.failed.join(', ') || 'none'})`);
  check(new Set(all.map((p) => p.id)).size === all.length, 'pattern ids are unique');
  check(all.every((p) => p.verified && p.moves.length > 0 && !isStrictlySolved(getPuzzle(p.puzzleId), p.finalState)), 'patterns store a non-solved final state, moves and verified flag');
  const cats = Object.keys(res.categories);
  check(cats.length >= 10, `patterns span at least 10 categories (has ${cats.length})`);
  for (const c of cats) check((PATTERN_CATEGORIES as readonly string[]).includes(c), `pattern category "${c}" is a known category`);
  console.log(`  ${all.length} patterns across ${cats.length} categories: ${cats.map((c) => `${c}=${res.categories[c]}`).join(', ')}`);
}

// ---------------------------------------------------------------------------
// 4. Solvers
// ---------------------------------------------------------------------------
if (section('solvers')) {
  const rng = mulberry32(0xc0ffee);
  for (const entry of PUZZLE_CATALOG) {
    const puzzle = getPuzzle(entry.id);
    const method = solverMethodFor(entry.id);
    let totalMs = 0;
    let allOk = true;
    let lastMoves = 0;
    for (let k = 0; k < SCRAMBLES; k++) {
      const len = puzzle.id === '5x5' || puzzle.id === '6x6' || puzzle.id === 'megaminx' || puzzle.id === 'kilominx' || puzzle.id === 'kilominx-nc' ? Math.min(18, scrambleLength(puzzle)) : scrambleLength(puzzle);
      const scramble = makeScramble(puzzle, len, rng);
      const start = applyMoves(solvedState(puzzle), scramble);
      const t0 = performance.now();
      let progressEvents = 0;
      const onProgress: SolveProgress = () => progressEvents++;
      try {
        const sol = await solvePuzzleById(puzzle.id, start, onProgress);
        const ms = performance.now() - t0;
        totalMs += ms;
        lastMoves = sol.moves.length;
        // Independent replay on the original state.
        const defs = sol.moves.map((nm) => puzzle.moveByName[nm]);
        const unknown = sol.moves.filter((nm) => !puzzle.moveByName[nm]);
        const after = applyMoves(start, defs.filter(Boolean));
        const ok = unknown.length === 0 && isStrictlySolved(puzzle, after) && sol.method === method;
        if (!ok) {
          allOk = false;
          console.log(`  ✗ ${entry.id} #${k}: replay ok=${isStrictlySolved(puzzle, after)} unknown=${unknown.length} method=${sol.method} (expected ${method})`);
          failures++;
        }
      } catch (e) {
        allOk = false;
        failures++;
        console.log(`  ✗ ${entry.id} #${k}: ${e instanceof Error ? e.message : String(e)}`);
      }
      checks++;
    }
    console.log(
      `  ${allOk ? '\x1b[32m✓\x1b[0m' : '\x1b[31m✗\x1b[0m'} ${entry.id.padEnd(13)} ${method.padEnd(16)} ${String(lastMoves).padStart(4)} moves  ${(totalMs / SCRAMBLES).toFixed(0).padStart(6)} ms avg  ${allOk ? 'strictly solved on replay' : 'FAILED'}`,
    );
  }
  // Unsupported / unknown inputs are rejected rather than answered with a bogus solution.
  try {
    await solvePuzzleById('not-a-puzzle', new Uint8Array(1));
    check(false, 'unknown puzzle id is rejected');
  } catch {
    check(true, 'unknown puzzle id is rejected');
  }
  {
    const p = getPuzzle('3x3');
    try {
      await solvePuzzleById('3x3', new Uint8Array(10));
      check(false, 'state with the wrong length is rejected');
    } catch {
      check(true, 'state with the wrong length is rejected');
    }
    const broken = solvedState(p);
    broken[0] = broken[0] === 0 ? 1 : 0;
    const rep = diagnose(p, broken);
    check(!rep.legal, '3x3 colour-count corruption is flagged before solving');
  }
}

// ---------------------------------------------------------------------------
// 5. Scanner / colour science
// ---------------------------------------------------------------------------
if (section('scanner')) {
  // Sharma et al. CIEDE2000 reference pairs.
  const pairs: [number[], number[], number][] = [
    [[50, 2.6772, -79.7751], [50, 0, -82.7485], 2.0425],
    [[50, 3.1571, -77.2803], [50, 0, -82.7485], 2.8615],
    [[50, 2.8361, -74.02], [50, 0, -82.7485], 3.4412],
    [[50, -1.3802, -84.2814], [50, 0, -82.7485], 1.0],
    [[50, -1.1848, -84.8006], [50, 0, -82.7485], 1.0],
    [[50, -0.9009, -85.5211], [50, 0, -82.7485], 1.0],
    [[50, 0, 0], [50, -1, 2], 2.3669],
    [[50, -1, 2], [50, 0, 0], 2.3669],
    [[50, 2.49, -0.001], [50, -2.49, 0.0009], 7.1792],
    [[50, 2.49, -0.001], [50, -2.49, 0.001], 7.1792],
    [[50, 2.49, -0.001], [50, -2.49, 0.0011], 7.2195],
    [[50, -0.001, 2.49], [50, 0.0009, -2.49], 4.8045],
    [[50, 2.5, 0], [50, 0, -2.5], 4.3065],
    [[60.2574, -34.0099, 36.2677], [60.4626, -34.1751, 39.4387], 1.2644],
    [[2.0776, 0.0795, -1.135], [0.9033, -0.0636, -0.5514], 0.9082],
  ];
  let maxErr = 0;
  for (const [a, b, expected] of pairs) {
    const got = deltaE2000(a as [number, number, number], b as [number, number, number]);
    maxErr = Math.max(maxErr, Math.abs(got - expected));
    check(Math.abs(got - expected) < 1e-4, `CIEDE2000(${a.join(',')} | ${b.join(',')}) = ${got.toFixed(4)} (expected ${expected})`);
  }
  console.log(`  CIEDE2000 verified against ${pairs.length} reference pairs (max abs error ${maxErr.toExponential(2)})`);
  const white = rgbToLab([255, 255, 255]);
  check(Math.abs(white[0] - 100) < 0.01 && Math.abs(white[1]) < 0.01 && Math.abs(white[2]) < 0.01, 'rgbToLab(white) ≈ (100, 0, 0)');
  const black = rgbToLab([0, 0, 0]);
  check(Math.abs(black[0]) < 0.01, 'rgbToLab(black) ≈ L=0');

  // Synthetic face sampling + classification round trip on the real 3×3 templates.
  const puzzle = getPuzzle('3x3');
  const n = 3;
  const S = 360;
  const img = { width: S, height: S, data: new Uint8ClampedArray(S * S * 4) } as unknown as ImageData;
  const tpls = getFaceTemplates(puzzle);
  check(tpls.length === 6, '3×3 scanner has six face templates');
  for (let f = 0; f < tpls.length; f++) {
    const tpl = tpls[f];
    check(tpl.points.length === 9, `3×3 scanner template ${tpl.face} has 9 sample points`);
    // Paint the whole face with the face colour, then each sticker cell with a pattern
    // that differs per sticker so a wrong/misaligned sampling would be detected.
    const base = hexToRgb(puzzle.colors[f].hex);
    for (let i = 0; i < img.data.length; i += 4) {
      img.data[i] = base[0];
      img.data[i + 1] = base[1];
      img.data[i + 2] = base[2];
      img.data[i + 3] = 255;
    }
    const cell = (p: { nx: number; ny: number }) => {
      const row = Math.min(n - 1, Math.max(0, Math.floor(p.ny * n)));
      const col = Math.min(n - 1, Math.max(0, Math.floor(p.nx * n)));
      return row * n + col;
    };
    for (const p of tpl.points) {
      const c = hexToRgb(puzzle.colors[(cell(p) + f) % puzzle.colors.length].hex);
      const cx = p.nx * S;
      const cy = p.ny * S;
      const half = S / 6 - 2;
      for (let y = Math.max(0, Math.floor(cy - half)); y < Math.min(S, Math.ceil(cy + half)); y++) {
        for (let x = Math.max(0, Math.floor(cx - half)); x < Math.min(S, Math.ceil(cx + half)); x++) {
          const k = (y * S + x) * 4;
          img.data[k] = c[0];
          img.data[k + 1] = c[1];
          img.data[k + 2] = c[2];
        }
      }
    }
    const samples = sampleFaceFromImage(puzzle, tpl.face, img, { x: 0, y: 0, size: S });
    const result = classifySamples(puzzle, samples, { noAutoWhite: true });
    const correct = result.results.filter((r, i) => {
      const expected = (cell(tpl.points[i]) + f) % puzzle.colors.length;
      return r.color === expected;
    }).length;
    check(correct === 9, `scanner synthetic face ${tpl.face}: all 9 stickers classified (got ${correct}/9)`);
    check(result.results.every((r) => !r.uncertain), `scanner synthetic face ${tpl.face}: clean colours are certain`);
  }
  // Ambiguous colour sample must be flagged uncertain rather than silently accepted.
  const tpl0 = tpls[0];
  const ambiguous: RawSample[] = tpl0.points.map((p, i) => ({
    sticker: p.sticker,
    face: tpl0.face,
    rgb: hexToRgb(puzzle.colors[i % puzzle.colors.length].hex),
    glare: 0,
    spread: 0,
    nx: p.nx,
    ny: p.ny,
  }));
  // Replace one sample with a muddy in-between colour between white and yellow.
  ambiguous[4] = { ...ambiguous[4], rgb: [205, 200, 150], spread: 120, glare: 0.3 };
  const amb = classifySamples(puzzle, ambiguous, { noAutoWhite: true });
  check(amb.results[4].uncertain, 'scanner flags a muddy in-between sticker as uncertain');
  // Preserve map wins over classification.
  const kept = classifySamples(puzzle, ambiguous, { noAutoWhite: true, preserve: new Map([[ambiguous[4].sticker, 3]]) });
  check(kept.results[4].color === 3 && !kept.results[4].uncertain && kept.results[4].confirmed, 'scanner preserves manually confirmed colours');

  // Scanner templates exist for every puzzle shape (square, triangle, pentagon, …).
  for (const entry of PUZZLE_CATALOG) {
    const p = getPuzzle(entry.id);
    const ts = getFaceTemplates(p);
    const totalPts = ts.reduce((a, t) => a + t.points.length, 0);
    check(ts.length > 0 && totalPts === p.stickers.length, `${entry.id}: scanner templates cover every sticker (${totalPts}/${p.stickers.length})`);
    if (entry.id === 'pyraminx' || entry.id === 'megaminx' || entry.id === 'kilominx' || entry.id === 'kilominx-nc') {
      check(ts.every((t) => t.hull.length >= 3), `${entry.id}: non-square faces have polygon hulls`);
    }
    if (entry.id === 'megaminx' || entry.id === 'kilominx' || entry.id === 'kilominx-nc') {
      check(ts.every((t) => t.hull.length >= 5), `${entry.id}: pentagonal faces have at least a 5-vertex hull`);
    }
    if (entry.id === 'pyraminx') {
      check(ts.every((t) => t.hull.length >= 3), 'pyraminx: triangular faces have polygonal hulls');
    }
  }
}

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------
console.log('\n' + '─'.repeat(64));
if (failures === 0) {
  console.log(`\x1b[32m✓ VERIFIED\x1b[0m — ${checks} checks passed.`);
} else {
  console.log(`\x1b[31m✗ ${failures} of ${checks} checks FAILED\x1b[0m`);
  for (const m of failureMessages.slice(0, 30)) console.log('  - ' + m);
  process.exitCode = 1;
}
