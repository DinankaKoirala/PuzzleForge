/**
 * Generic piece-level model derived from any puzzle's sticker geometry.
 *
 * For each piece (identified by its solved sticker slots) we define a canonical
 * sticker order by ascending solved colour index. A position p can hold piece x
 * with orientation o (0..k-1): the sticker with piece-x canonical colour j sits
 * in slot `slots[p][(j + o) mod k]`. Every move then acts on positions as a
 * permutation plus a per-origin-position orientation delta.
 */
import { applyMove, solvedState } from '../state';
import type { PieceKind, PuzzleDef } from '../puzzles/types';

export type ModelPiece = {
  id: number;
  /** Original piece id in the puzzle definition. */
  origId: number;
  kind: PieceKind;
  /** Sticker indices of this piece position, ordered by solved colour index. */
  slots: number[];
  /** Solved colours in canonical (ascending) order. */
  colors: number[];
};

export type PieceState = {
  /** pieces[p] = piece id at position p */
  pieces: Int32Array;
  /** oris[p] = orientation of the piece at position p */
  oris: Int32Array;
};

export type PieceModel = {
  puzzle: PuzzleDef;
  pieces: ModelPiece[];
  /** Orientation modulus per piece (1, 2 or 3). */
  mods: Int32Array;
  moveNames: string[];
  /** positionMove[m][p] = q: the piece at position p moves to position q. */
  positionMove: Record<string, Int32Array>;
  /** oriDelta[m][p]: orientation added to the piece that was at p. */
  oriDelta: Record<string, Int32Array>;
  colorsKeyToPiece: Map<string, number>;
};

export class InvalidStateError extends Error {
  constructor(message: string, public position?: number) {
    super(message);
    this.name = 'InvalidStateError';
  }
}

export function colorKeyOf(colors: number[] | Uint8Array): string {
  return [...colors].sort((a, b) => a - b).join(',');
}

function cross3(a: number[], b: number[]): number[] {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function dot3(a: number[], b: number[]): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/**
 * Canonical sticker order for a piece. Three-sticker pieces are ordered by the
 * right-handed cyclic order of their face normals, so every physical placement is a
 * cyclic rotation (never a reflection) of the piece's canonical colour order.
 */
function canonicalSlots(puzzle: PuzzleDef, stickers: number[]): number[] {
  if (stickers.length === 3) {
    const perms = [
      [0, 1, 2],
      [1, 2, 0],
      [2, 0, 1],
      [0, 2, 1],
      [2, 1, 0],
      [1, 0, 2],
    ];
    for (const pm of perms) {
      const [n0, n1, n2] = pm.map((i) => puzzle.stickers[stickers[i]].normal);
      const triple = dot3(cross3(n0, n1), n2);
      if (triple > 1e-6) return [stickers[pm[0]], stickers[pm[1]], stickers[pm[2]]];
    }
    // fall back to colour order for degenerate (coplanar) triples
  }
  return [...stickers].sort((a, b) => puzzle.stickers[a].color - puzzle.stickers[b].color || a - b);
}

export function buildPieceModel(puzzle: PuzzleDef, moveNames?: string[], opts: { include?: number[] } = {}): PieceModel {
  const include = opts.include;
  const srcPieces = (include ? include.map((id) => puzzle.pieces.find((p) => p.id === id)!) : puzzle.pieces);
  const pieces: ModelPiece[] = srcPieces.map((p, i) => {
    const sorted = canonicalSlots(puzzle, p.stickers);
    const colors = sorted.map((s) => puzzle.stickers[s].color);
    return { id: include ? i : p.id, origId: p.id, kind: p.kind, slots: sorted, colors };
  });
  // piece ids are 0..n-1
  pieces.sort((a, b) => a.id - b.id);
  const mods = new Int32Array(pieces.length);
  for (const p of pieces) mods[p.id] = Math.max(1, p.colors.length);
  const colorsKeyToPiece = new Map<string, number>();
  for (const p of pieces) colorsKeyToPiece.set(colorKeyOf(p.colors), p.id);
  const names = moveNames ?? puzzle.moves.map((m) => m.name);
  const positionMove: Record<string, Int32Array> = {};
  const oriDelta: Record<string, Int32Array> = {};
  const model: PieceModel = {
    puzzle,
    pieces,
    mods,
    moveNames: names,
    positionMove,
    oriDelta,
    colorsKeyToPiece,
  };
  const solved = solvedState(puzzle);
  for (const name of names) {
    const mv = puzzle.moveByName[name];
    if (!mv) throw new Error(`Unknown move ${name}`);
    const st = readPieceState(model, applyMove(solved, mv));
    const pm = new Int32Array(pieces.length).fill(-1);
    const od = new Int32Array(pieces.length);
    // piece that started at p is now at position q → pm[p] = q, od[p] = ori at q
    for (let q = 0; q < pieces.length; q++) {
      const x = st.pieces[q];
      pm[x] = q;
      od[x] = st.oris[q];
    }
    positionMove[name] = pm;
    oriDelta[name] = od;
  }
  return model;
}

export function solvedPieceState(model: PieceModel): PieceState {
  const n = model.pieces.length;
  const pieces = new Int32Array(n);
  const oris = new Int32Array(n);
  for (let i = 0; i < n; i++) pieces[i] = i;
  return { pieces, oris };
}

/** Read a sticker state into piece positions & orientations. Throws InvalidStateError on impossible pieces. */
export function readPieceState(model: PieceModel, state: Uint8Array): PieceState {
  const n = model.pieces.length;
  const pieces = new Int32Array(n);
  const oris = new Int32Array(n);
  for (let p = 0; p < n; p++) {
    const slots = model.pieces[p].slots;
    const k = slots.length;
    const cs: number[] = [];
    for (let m = 0; m < k; m++) cs.push(state[slots[m]]);
    const key = [...cs].sort((a, b) => a - b).join(',');
    const x = model.colorsKeyToPiece.get(key);
    if (x === undefined) {
      throw new InvalidStateError(`Position ${p} has an impossible colour combination: ${cs.join(',')}`, p);
    }
    const pc = model.pieces[x].colors;
    let ori = -1;
    for (let o = 0; o < k; o++) {
      let ok = true;
      for (let m = 0; m < k; m++) {
        if (cs[m] !== pc[(m - o + k) % k]) {
          ok = false;
          break;
        }
      }
      if (ok) {
        ori = o;
        break;
      }
    }
    if (ori < 0) {
      throw new InvalidStateError(`Position ${p} holds a mirrored/twisted piece`, p);
    }
    pieces[p] = x;
    oris[p] = ori;
  }
  return { pieces, oris };
}

/** Apply a move (by name) to a piece state, returning a new state. */
export function applyMoveToPieceState(model: PieceModel, state: PieceState, moveName: string): PieceState {
  const pm = model.positionMove[moveName];
  const od = model.oriDelta[moveName];
  const n = model.pieces.length;
  const pieces = new Int32Array(n);
  const oris = new Int32Array(n);
  for (let p = 0; p < n; p++) {
    const q = pm[p];
    pieces[q] = state.pieces[p];
    const k = model.mods[pieces[q]] || model.mods[p];
    oris[q] = (state.oris[p] + od[p]) % Math.max(1, model.mods[q]);
    void k;
  }
  return { pieces, oris };
}

export function clonePieceState(s: PieceState): PieceState {
  return { pieces: new Int32Array(s.pieces), oris: new Int32Array(s.oris) };
}

export function isPieceStateSolved(s: PieceState): boolean {
  for (let i = 0; i < s.pieces.length; i++) if (s.pieces[i] !== i || s.oris[i] !== 0) return false;
  return true;
}
