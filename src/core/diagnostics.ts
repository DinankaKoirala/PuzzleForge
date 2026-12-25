/**
 * "Fix Physical Cube" diagnostics.
 *
 * These checks reason about the sticker state as a mathematical puzzle state.
 * They can say that a state violates an invariant of legal moves and what that
 * usually means physically, but they never claim to know which physical piece
 * on your desk is defective — the suggestions are phrased as possibilities.
 */
import type { PieceKind, PuzzleDef } from './puzzles/types';
import { expectedColorCounts, solvedState } from './state';
import { buildPieceModel, InvalidStateError, readPieceState, type PieceModel } from './solver/pieceModel';
import { hasTableConfig, isReachableByTableSync } from './solver/tableSolve';

/**
 * Orientation sums that are NOT invariants on the listed puzzle/kind pairs:
 * on Skewb, Ivy and the Pyraminx corners, legal face turns twist corners in place
 * in combinations whose mod-3 sum varies from state to state. Those puzzles are
 * checked with exact reachability tables instead (see isReachableByTableSync),
 * and only parity of permutations is asserted as a sum-free invariant.
 */
const FREE_ORIENTATION_SUM: ReadonlySet<string> = new Set(['skewb:corner', 'ivy:corner', 'pyraminx:corner']);

/** Piece kinds whose permutation parity is always even from solved (all generators even). */
const EVEN_PERMUTATION_KINDS: Record<string, Partial<Record<PieceKind, true>>> = {
  skewb: { corner: true, center: true },
  ivy: { corner: true, center: true },
  pyraminx: { corner: true, edge: true },
  dino: { edge: true },
  megaminx: { corner: true, edge: true, center: true },
  kilominx: { corner: true, center: true },
  'kilominx-nc': { corner: true },
};

const KIND_LABEL: Record<PieceKind, string> = {
  corner: 'Corner',
  edge: 'Edge',
  midge: 'Midge',
  wing: 'Wing',
  center: 'Centre',
  tip: 'Tip',
  other: 'Other',
};

export type IssueSeverity = 'error' | 'warning' | 'info';

export type DiagnosticIssue = {
  id: string;
  severity: IssueSeverity;
  title: string;
  detail: string;
  suggestion: string;
  /** Sticker indices to highlight in 3D / 2D views. */
  stickers?: number[];
  pieceIds?: number[];
};

export type DiagnosticInvariant = {
  label: string;
  value: string;
  expected: string;
  ok: boolean;
};

export type DiagnosticReport = {
  puzzleId: string;
  puzzleName: string;
  /** True when no error-severity issue was found. */
  ok: boolean;
  /** True when the state passes the full set of known legality invariants and can be solved. */
  legal: boolean;
  summary: string;
  issues: DiagnosticIssue[];
  invariants: DiagnosticInvariant[];
  checkedAt: number;
  /** Known-solvable capability for this puzzle id. */
  solverAvailable: boolean;
};

const colorName = (puzzle: PuzzleDef, idx: number) =>
  idx >= 0 && idx < puzzle.colors.length ? puzzle.colors[idx].name : 'Unpainted';

function pieceKeyAt(puzzle: PuzzleDef, state: Uint8Array, pieceIdx: number): string | null {
  const piece = puzzle.pieces[pieceIdx];
  const cs = piece.stickers.map((s) => state[s]);
  if (cs.some((c) => c >= puzzle.colors.length)) return null;
  return cs.sort((a, b) => a - b).join(',');
}

export function reachablePieceModels(puzzle: PuzzleDef): { model: PieceModel; cached: boolean } {
  // buildPieceModel is pure and cheap for most puzzles; keyed cache keeps repeat diagnostics fast.
  const hit = modelCache.get(puzzle.id);
  if (hit) return { model: hit, cached: true };
  const model = buildPieceModel(puzzle);
  modelCache.set(puzzle.id, model);
  return { model, cached: false };
}
const modelCache = new Map<string, PieceModel>();

export function diagnose(puzzle: PuzzleDef, state: Uint8Array): DiagnosticReport {
  const issues: DiagnosticIssue[] = [];
  const invariants: DiagnosticInvariant[] = [];
  const stickers = puzzle.stickers;
  const hasUnpainted = state.some((c) => c >= puzzle.colors.length);
  const hasSolver = hasTableConfig(puzzle.id) || ['2x2', '3x3', '4x4', '5x5', '6x6', 'void', 'dino', 'megaminx', 'kilominx', 'kilominx-nc'].includes(puzzle.id);
  const solved = solvedState(puzzle);

  // 1. Unpainted / unreadable stickers.
  const unpainted: number[] = [];
  for (let i = 0; i < state.length; i++) if (state[i] >= puzzle.colors.length) unpainted.push(i);
  if (unpainted.length) {
    issues.push({
      id: 'unpainted',
      severity: 'error',
      title: `${unpainted.length} sticker${unpainted.length === 1 ? '' : 's'} not painted`,
      detail: 'Every sticker needs a colour before the state can be validated or solved.',
      suggestion: 'Use the palette and paint the remaining stickers in the 2D or 3D editor.',
      stickers: unpainted,
    });
  }

  // 2. Colour counts.
  const actual = new Array(puzzle.colors.length).fill(0) as number[];
  for (let i = 0; i < state.length; i++) if (state[i] < puzzle.colors.length) actual[state[i]]++;
  const expected = expectedColorCounts(puzzle);
  if (!hasUnpainted) {
    let countsOk = true;
    for (let c = 0; c < puzzle.colors.length; c++) {
      if (actual[c] !== expected[c]) {
        countsOk = false;
        issues.push({
          id: `count-${c}`,
          severity: 'error',
          title: `${puzzle.colors[c].name}: ${actual[c]} stickers instead of ${expected[c]}`,
          detail: `A legal ${puzzle.name} has exactly ${expected[c]} ${puzzle.colors[c].name} stickers. Too few can mean a missing or misread sticker; too many can mean duplicated colours or swapped stickers/centres.`,
          suggestion:
            actual[c] > expected[c]
              ? `Find ${actual[c] - expected[c]} extra ${puzzle.colors[c].name} sticker(s) and correct their colour.`
              : `Find ${expected[c] - actual[c]} missing ${puzzle.colors[c].name} sticker(s); check for a misread sticker or an incomplete scan.`,
        });
      }
    }
    invariants.push({
      label: 'Colour counts',
      value: countsOk ? 'all match' : 'mismatch',
      expected: expected.join(' / '),
      ok: countsOk,
    });
  }

  // 3. Missing and duplicate pieces by colour combination (tolerant of duplicate-colour wing/centre orbits).
  const keyExpected = new Map<string, number>();
  const keyPieceIdx = new Map<string, number>();
  puzzle.pieces.forEach((_, pi) => {
    const k = pieceKeyAt(puzzle, solved, pi);
    if (k === null) return;
    keyExpected.set(k, (keyExpected.get(k) ?? 0) + 1);
    keyPieceIdx.set(k, pi);
  });
  const keyActual = new Map<string, { count: number; stickers: number[]; pieces: number[] }>();
  puzzle.pieces.forEach((_, pi) => {
    const k = pieceKeyAt(puzzle, state, pi);
    if (k === null) return;
    const entry = keyActual.get(k) ?? { count: 0, stickers: [], pieces: [] };
    entry.count++;
    entry.stickers.push(...puzzle.pieces[pi].stickers);
    entry.pieces.push(pi);
    keyActual.set(k, entry);
  });
  const missingPieces: DiagnosticIssue[] = [];
  const extraStickers: number[] = [];
  const extraPieces: number[] = [];
  for (const [k, expCount] of keyExpected) {
    const got = keyActual.get(k)?.count ?? 0;
    if (got < expCount) {
      const pi = keyPieceIdx.get(k)!;
      const kind = puzzle.pieces[pi].kind;
      const names = k.split(',').map((c) => colorName(puzzle, +c)).join('–');
      missingPieces.push({
        id: `missing-${k}`,
        severity: 'error',
        title: `Missing or misread ${kind}: ${names}`,
        detail: `Expected ${expCount} piece(s) with ${names} stickers, found ${got}. Either those stickers belong to a piece that does not exist, or a sticker was read with the wrong colour.`,
        suggestion: 'Check the colours around the highlighted pieces, or verify the physical puzzle has not lost a piece.',
        pieceIds: puzzle.pieces[pi]?.stickers,
      });
    } else if (got > expCount) {
      const entry = keyActual.get(k)!;
      const names = k.split(',').map((c) => colorName(puzzle, +c)).join('–');
      extraStickers.push(...entry.stickers);
      extraPieces.push(...entry.pieces);
      issues.push({
        id: `extra-${k}`,
        severity: 'error',
        title: `Duplicate or impossible piece: ${names} (${got} instead of ${expCount})`,
        detail: `More pieces show the colours ${names} than exist on a legal ${puzzle.name}. This usually means two stickers of the same colour were painted/read on different pieces, or a sticker belongs to another piece.`,
        suggestion: 'Inspect the highlighted pieces and correct the stickers whose colour does not match the physical piece.',
        stickers: entry.stickers,
        pieceIds: entry.pieces,
      });
    }
  }
  if (missingPieces.length) {
    const allStickers = [...new Set(missingPieces.flatMap((m) => m.pieceIds ?? []))];
    issues.push({
      id: 'missing-pieces',
      severity: 'error',
      title: `${missingPieces.length} piece colour combination${missingPieces.length === 1 ? '' : 's'} missing`,
      detail: missingPieces.map((m) => `• ${m.title}`).join('\n'),
      suggestion: 'Highlighted positions contain colour combinations that no piece on this puzzle has. Correct those stickers first (a scan misread is the most common cause).',
      stickers: allStickers,
    });
  }
  void extraStickers;
  void extraPieces;
  invariants.push({
    label: 'Piece inventory',
    value: missingPieces.length || issues.some((i) => i.id.startsWith('extra-')) ? 'invalid pieces present' : 'all pieces accounted for',
    expected: `${puzzle.pieces.length} pieces`,
    ok: missingPieces.length === 0 && !issues.some((i) => i.id.startsWith('extra-')),
  });

  // 4. Rigid-piece readability / twisting / flipping / parity.
  if (!hasUnpainted) {
    const { model } = reachablePieceModels(puzzle);
    try {
      const ps = readPieceState(model, state);
      const oriSum = new Map<PieceKind, { sum: number; mods: Set<number>; stickers: number[] }>();
      for (let p = 0; p < ps.pieces.length; p++) {
        const mp = model.pieces[p];
        const mod = Math.max(1, model.mods[p]);
        if (mod <= 1) continue;
        const e = oriSum.get(mp.kind) ?? { sum: 0, mods: new Set<number>(), stickers: [] };
        e.sum += ps.oris[p];
        e.mods.add(mod);
        if (ps.oris[p] !== 0) e.stickers.push(...mp.slots);
        oriSum.set(mp.kind, e);
      }
      for (const [kind, e] of oriSum) {
        for (const mod of e.mods) {
          if (FREE_ORIENTATION_SUM.has(`${puzzle.id}:${kind}`)) {
            invariants.push({
              label: `${KIND_LABEL[kind] ?? kind} orientation`,
              value: 'varies legally',
              expected: 'checked by exact reachability',
              ok: true,
            });
            continue;
          }
          const ok = e.sum % mod === 0;
          const isCorner = kind === 'corner';
          const label = isCorner ? 'Corner twist sum' : `${kind === 'edge' || kind === 'midge' || kind === 'wing' ? 'Edge flip' : kind + ' orientation'} sum`;
          invariants.push({
            label: `${label} (mod ${mod})`,
            value: String(e.sum % mod),
            expected: '0',
            ok,
          });
          if (!ok) {
            issues.push({
              id: `orientation-${kind}`,
              severity: 'error',
              title: isCorner ? 'Corner twist invariant violated' : 'Edge flip invariant violated',
              detail: `The sum of ${kind} orientations is ${e.sum % mod} (mod ${mod}), but legal moves always keep it at 0. At least one highlighted piece is twisted/flipped relative to the rest. This is what a physically twisted corner or flipped edge looks like to the maths — it can also come from a misread sticker.`,
              suggestion: isCorner
                ? 'Possible physical cause: twist one highlighted corner by one step in the direction shown, or correct a misread sticker. Legal turns alone can never fix a single twisted corner.'
                : 'Possible physical cause: pop and flip one highlighted edge, or correct a misread sticker. Legal turns alone can never fix a single flipped edge.',
              stickers: e.stickers,
            });
          }
        }
      }

      // Permutation parity by piece kind.
      const kinds = new Map<PieceKind, number[]>();
      model.pieces.forEach((mp, p) => {
        const list = kinds.get(mp.kind) ?? [];
        list.push(p);
        kinds.set(mp.kind, list);
      });
      const parity: Partial<Record<PieceKind, number>> = {};
      for (const [kind, group] of kinds) {
        const local = new Map(group.map((p, i) => [p, i]));
        let swaps = 0;
        const seen = new Uint8Array(group.length);
        for (let i = 0; i < group.length; i++) {
          if (seen[i]) continue;
          let len = 0;
          let j = i;
          while (!seen[j]) {
            seen[j] = 1;
            const x = ps.pieces[group[j]];
            const nx = local.get(x);
            if (nx === undefined) {
              len = -999;
              break;
            }
            j = nx;
            len++;
          }
          if (len >= 0) swaps += len - 1;
        }
        if (group.length > 1 && swaps > -900) parity[kind] = swaps & 1;
      }
      if (parity.corner !== undefined) {
        invariants.push({ label: 'Corner permutation parity', value: parity.corner ? 'odd' : 'even', expected: puzzle.id === '3x3' || puzzle.id === 'void' ? 'matches edges' : '—', ok: true });
      }
      if (parity.edge !== undefined || parity.midge !== undefined) {
        invariants.push({ label: 'Edge permutation parity', value: (parity.edge ?? parity.midge) ? 'odd' : 'even', expected: puzzle.id === '3x3' || puzzle.id === 'void' ? 'matches corners' : '—', ok: true });
      }
      if ((puzzle.id === '3x3' || puzzle.id === 'void') && parity.corner !== undefined && parity.edge !== undefined) {
        const match = parity.corner === parity.edge;
        invariants[invariants.length - 2].ok = match;
        invariants[invariants.length - 1].ok = match;
        if (!match && puzzle.id === '3x3') {
          issues.push({
            id: 'parity-mismatch',
            severity: 'error',
            title: 'Corner and edge permutation parity disagree',
            detail: 'On a 3×3, every legal quarter turn flips both corner parity and edge parity together, so they must always match. Here one is odd and the other even: the pieces appear to be swapped in an impossible way.',
            suggestion: 'Possible physical causes: two corners or two edges were swapped during reassembly, or a sticker was placed on the wrong piece. To fix physically, swap any two corners or any two edges; the solver can then solve it. On a Void Cube a slice turn can also change this parity legally.',
            stickers: model.pieces.filter((mp) => mp.kind === 'corner' || mp.kind === 'edge').flatMap((mp) => mp.slots.filter((s, i) => state[s] !== solved[s])),
          });
        } else if (!match && puzzle.id === 'void') {
          issues.push({
            id: 'void-parity-note',
            severity: 'info',
            title: 'Void Cube slice parity detected',
            detail: 'Corner and edge parities differ in the current hidden-centre frame. On a Void Cube this is legal: a quarter slice turn (M, E or S) changes parity by swapping apparent centres.',
            suggestion: 'No physical repair needed. Press Solve and the Void Cube solver will include a parity slice turn when required.',
          });
        }
      }

      // 5×5: corners and the 12 middle edges ("midges") move like a 3×3 under
      // outer/wide turns and are untouched by inner slices, so their permutation
      // parities must match even though the full wing/centre orbits have no
      // parity invariant on their own.
      if (puzzle.id === '5x5' && parity.corner !== undefined) {
        const n = (puzzle.meta.cubeN as number) ?? puzzle.size ?? 5;
        const idx = puzzle.meta.stickerIdxOf as Map<string, number> | undefined;
        if (idx) {
          const coords = [0, (n - 1) / 2, n - 1];
          const skeleton = new Set<number>();
          for (const f of ['U', 'R', 'F', 'D', 'L', 'B']) {
            for (const r of coords) {
              for (const c of coords) {
                const i = idx.get(`${f}${r},${c}`);
                if (i !== undefined) skeleton.add(i);
              }
            }
          }
          // Midges share their two colours with wings, so identify them by position
          // (both stickers lie on 3×3 skeleton facelets) and match colour pairs.
          const midgePieces = model.pieces.filter((mp) => mp.kind === 'edge' && mp.slots.length === 2 && mp.slots.every((s) => skeleton.has(s)));
          if (midgePieces.length === 12) {
            const keyOf = (a: number, b: number) => (a < b ? `${a},${b}` : `${b},${a}`);
            const pieceByKey = new Map<string, number>();
            midgePieces.forEach((mp, i) => pieceByKey.set(keyOf(mp.colors[0], mp.colors[1]), i));
            const perm = new Array<number>(12).fill(-1);
            let complete = true;
            for (let i = 0; i < 12; i++) {
              const [s0, s1] = midgePieces[i].slots;
              const src = pieceByKey.get(keyOf(state[s0], state[s1]));
              if (src === undefined) {
                complete = false;
                break;
              }
              perm[i] = src;
            }
            if (complete && new Set(perm).size === 12) {
              let swaps = 0;
              const seen = new Uint8Array(12);
              for (let i = 0; i < 12; i++) {
                if (seen[i]) continue;
                let len = 0;
                let j = i;
                while (!seen[j]) {
                  seen[j] = 1;
                  j = perm[j];
                  len++;
                }
                swaps += len - 1;
              }
              const midgeParity = swaps & 1;
              const match = parity.corner === midgeParity;
              invariants.push({
                label: 'Corner ↔ midge permutation parity',
                value: match ? 'match' : 'differ',
                expected: 'match',
                ok: match,
              });
              if (!match) {
                const movedStickers: number[] = [];
                for (let i = 0; i < 12; i++) if (perm[i] !== i) movedStickers.push(...midgePieces[i].slots);
                // Include corners that are displaced or twisted; if all corners sit at home
                // (only midges were swapped), highlight every midge so the view has targets.
                const cornerGroup = kinds.get('corner') ?? [];
                const cornerMoved = cornerGroup.filter((p) => ps.pieces[p] !== p || (model.mods[p] > 1 && ps.oris[p] % model.mods[p] !== 0));
                const cornerStickers = cornerMoved.flatMap((p) => model.pieces[p].slots);
                const both = [...cornerStickers, ...movedStickers];
                const allCorners = cornerGroup.flatMap((p) => model.pieces[p].slots);
                issues.push({
                  id: 'parity-mismatch',
                  severity: 'error',
                  title: 'Corner and midge permutation parity disagree',
                  detail: 'On a 5×5, outer and wide turns permute corners and the 12 middle edges (midges) together by the same parity, and inner slice moves touch neither. Having one parity odd and the other even is impossible with legal turns, even though the wing and centre orbits alone are unconstrained.',
                  suggestion: 'Possible physical causes: two corners or two midge edges were swapped during reassembly, or a misread / mispainted sticker makes pieces look swapped. Check the highlighted pieces and verify their colours; swapping any two corners or any two midges back restores matching parity.',
                  stickers: both.length ? both : allCorners,
                });
              }
            }
          }
        }
      }

      // Even-permutation invariants for puzzles whose generators are all even permutations.
      const evenKinds = EVEN_PERMUTATION_KINDS[puzzle.id];
      if (evenKinds) {
        for (const [kind, mustBeEven] of Object.entries(evenKinds) as [PieceKind, true | undefined][]) {
          if (!mustBeEven) continue;
          const par = parity[kind];
          if (par === undefined) continue;
          const ok = par === 0;
          invariants.push({
            label: `${KIND_LABEL[kind] ?? kind} permutation parity`,
            value: par ? 'odd' : 'even',
            expected: 'even',
            ok,
          });
          if (!ok) {
            const group = kinds.get(kind) ?? [];
            const stickers = group.flatMap((p) => {
              const mp = model.pieces[p];
              const homeSlot = ps.pieces[p] === p;
              const twisted = (() => {
                const mod = Math.max(1, model.mods[p]);
                if (mod <= 1) return false;
                return ps.oris[p] % mod !== 0;
              })();
              return homeSlot && !twisted ? [] : mp.slots;
            });
            issues.push({
              id: `parity-${kind}`,
              severity: 'error',
              title: `${KIND_LABEL[kind] ?? kind} parity is odd — an odd swap is impossible`,
              detail: `Every legal move on the ${puzzle.name} permutes these ${kind} pieces by an even permutation, so their parity must always be even. Finding an odd permutation means pieces of this kind appear to have been swapped in pairs without the rest of the puzzle being affected.`,
              suggestion: `Possible physical causes: two highlighted ${kind} pieces were exchanged during reassembly, or a misread / mispainted sticker makes pieces look swapped. Check the highlighted pieces and verify their colours; swapping any two of them back restores even parity.`,
              stickers,
            });
          }
        }
      }

      // Exact reachability for puzzles with a complete distance table.
      if (hasTableConfig(puzzle.id)) {
        const reachable = isReachableByTableSync(puzzle, state);
        if (reachable !== undefined) {
          invariants.push({
            label: 'Legal-move reachability',
            value: reachable ? 'reachable' : 'unreachable',
            expected: 'reachable',
            ok: reachable,
          });
          if (!reachable) {
            const solved = solvedState(puzzle);
            const involved: number[] = [];
            for (let i = 0; i < puzzle.stickers.length; i++) if (state[i] !== solved[i]) involved.push(i);
            issues.push({
              id: 'unreachable-state',
              severity: 'error',
              title: 'State is unreachable by legal moves',
              detail: `The complete table of legally reachable ${puzzle.name} states does not contain this configuration. Legal turns keep a constraint that this state breaks — at least one piece has been twisted, flipped or swapped in a way face turns cannot produce, or the stickers do not belong together as real pieces.`,
              suggestion: 'Possible physical causes: a piece was reassembled in the wrong place or twisted/flipped by hand, or two stickers were misread or painted in each other’s place. Check the highlighted stickers (they differ from the solved colours) and the pieces whose colours do not belong together.',
              stickers: involved,
            });
          }
        }
      }
    } catch (e) {
      if (e instanceof InvalidStateError) {
        const pos = e.position;
        const mp = pos !== undefined ? model.pieces[pos] : undefined;
        const cs = mp ? mp.slots.map((s) => state[s]) : [];
        const nm = cs.map((c) => colorName(puzzle, c)).join(', ');
        issues.push({
          id: 'invalid-piece',
          severity: 'error',
          title: 'Impossible or mirrored piece detected',
          detail: `${e.message}${mp ? ` — the position currently shows: ${nm}.` : ''} This colour arrangement is not a rotation of any real piece on the ${puzzle.name}.`,
          suggestion: 'Possible physical causes: a sticker is on the wrong face of a piece, a sticker colour was misread, or a piece was assembled mirrored. Check the highlighted piece first.',
          stickers: mp?.slots,
          pieceIds: pos !== undefined ? [pos] : undefined,
        });
      } else {
        throw e;
      }
    }
  }

  const errorCount = issues.filter((i) => i.severity === 'error').length;
  const warningCount = issues.filter((i) => i.severity === 'warning').length;
  const legal = errorCount === 0;
  let summary: string;
  if (legal && issues.length === 0) summary = `No problems found: this is a reachable, solver-ready ${puzzle.name} state.`;
  else if (legal) summary = `No blocking problems found. ${issues.length} informational note${issues.length === 1 ? '' : 's'}.`;
  else summary = `${errorCount} problem${errorCount === 1 ? '' : 's'} found. ${warningCount ? `${warningCount} warning(s). ` : ''}Review the highlighted stickers and suggested checks.`;
  return {
    puzzleId: puzzle.id,
    puzzleName: puzzle.name,
    ok: legal,
    legal,
    summary,
    issues,
    invariants,
    checkedAt: Date.now(),
    solverAvailable: hasSolver,
  };
}

export function issueSeverityColor(sev: IssueSeverity): string {
  return sev === 'error' ? '#f43f5e' : sev === 'warning' ? '#f59e0b' : '#38bdf8';
}
