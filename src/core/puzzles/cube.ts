import { cross, dot, rectPoly, type Vec2, type Vec3 } from '../geom';
import { buildNet, createPuzzle, makeFace, type MoveSpec, type PuzzleInput, type StickerInput } from './builder';
import type { ColorDef, FaceDef, PieceKind, PuzzleDef } from './types';

export const CUBE_COLORS: ColorDef[] = [
  { key: 'U', name: 'White', hex: '#f8fafc' },
  { key: 'R', name: 'Red', hex: '#e5193c' },
  { key: 'F', name: 'Green', hex: '#00b85c' },
  { key: 'D', name: 'Yellow', hex: '#ffe000' },
  { key: 'L', name: 'Orange', hex: '#ff5c00' },
  { key: 'B', name: 'Blue', hex: '#1a5cff' },
];

export const CUBE_FACE_ORDER = ['U', 'R', 'F', 'D', 'L', 'B'] as const;
export type CubeFace = (typeof CUBE_FACE_ORDER)[number];

type AxisInfo = { normal: Vec3; axis: 0 | 1 | 2; sign: 1 | -1; u: Vec3; v: Vec3 };

export const CUBE_AXES: Record<CubeFace, AxisInfo> = {
  U: { normal: [0, 1, 0], axis: 1, sign: 1, u: [1, 0, 0], v: [0, 0, -1] },
  D: { normal: [0, -1, 0], axis: 1, sign: -1, u: [1, 0, 0], v: [0, 0, 1] },
  F: { normal: [0, 0, 1], axis: 2, sign: 1, u: [1, 0, 0], v: [0, 1, 0] },
  B: { normal: [0, 0, -1], axis: 2, sign: -1, u: [-1, 0, 0], v: [0, 1, 0] },
  R: { normal: [1, 0, 0], axis: 0, sign: 1, u: [0, 0, -1], v: [0, 1, 0] },
  L: { normal: [-1, 0, 0], axis: 0, sign: -1, u: [0, 0, 1], v: [0, 1, 0] },
};

for (const f of CUBE_FACE_ORDER) {
  const a = CUBE_AXES[f];
  if (dot(cross(a.u, a.v), a.normal) < 0.99) throw new Error(`Bad frame for ${f}`);
}

export type CubeOptions = {
  id?: string;
  name?: string;
  void?: boolean;
  /** Include inner slice moves (patterns may use them). Default true for N ≥ 4. */
  slices?: boolean;
};

export function amountName(base: string, amount: number, order: number): string {
  if (order === 2) return base;
  if (order === 3) return amount === 1 ? base : `${base}'`;
  if (order === 4) return amount === 1 ? base : amount === 2 ? `${base}2` : `${base}'`;
  return amount === 1 ? base : `${base}${amount}`;
}

export type CubeStickerRecord = { face: CubeFace; row: number; col: number; cubie: Vec3; color: number; piece: number };

export function buildCubePuzzle(n: number, opts: CubeOptions = {}): PuzzleDef {
  const isVoid = !!opts.void;
  const id = opts.id ?? (isVoid ? 'void' : `${n}x${n}`);
  const name = opts.name ?? (isVoid ? 'Void Cube 3×3' : `${n}×${n} Cube`);
  const shortName = isVoid ? 'Void Cube' : `${n}×${n}`;
  const maxC = (n - 1) / 2;
  const half = n / 2;
  const faces: FaceDef[] = CUBE_FACE_ORDER.map((fn, i) => {
    const a = CUBE_AXES[fn];
    return makeFace(fn, a.normal, a.u, a.v, [a.normal[0] * half, a.normal[1] * half, a.normal[2] * half], i);
  });
  const faceIdx = Object.fromEntries(CUBE_FACE_ORDER.map((f, i) => [f, i])) as Record<CubeFace, number>;

  const coords: number[] = [];
  for (let i = 0; i < n; i++) coords.push(i - maxC);
  const scale = 0.94; // sticker size within a cell leaves a dark gap

  const pieceKinds: Record<number, PieceKind> = {};
  const pieceIdByCubie = new Map<string, number>();
  let nextPiece = 0;
  const keyOf = (c: Vec3) => c.map((v) => Math.round(v * 2)).join(',');
  const getPieceId = (c: Vec3): number => {
    const k = keyOf(c);
    let pid = pieceIdByCubie.get(k);
    if (pid === undefined) {
      pid = nextPiece++;
      pieceIdByCubie.set(k, pid);
    }
    return pid;
  };

  const records: CubeStickerRecord[] = [];
  for (const y of coords)
    for (const z of coords)
      for (const x of coords) {
        const c: Vec3 = [x, y, z];
        const fs: CubeFace[] = [];
        if (y === coords[n - 1]) fs.push('U');
        if (y === coords[0]) fs.push('D');
        if (z === coords[n - 1]) fs.push('F');
        if (z === coords[0]) fs.push('B');
        if (x === coords[n - 1]) fs.push('R');
        if (x === coords[0]) fs.push('L');
        if (fs.length === 0) continue;
        if (isVoid && fs.length === 1) continue; // no centres on a void cube
        const pid = getPieceId(c);
        pieceKinds[pid] = fs.length === 3 ? 'corner' : fs.length === 2 ? 'edge' : 'center';
        for (const f of fs) {
          const ax = CUBE_AXES[f];
          const col = Math.round(dot(c, ax.u) + maxC);
          const row = Math.round(maxC - dot(c, ax.v));
          records.push({ face: f, row, col, cubie: c, color: CUBE_FACE_ORDER.indexOf(f), piece: pid });
        }
      }
  records.sort((a, b) => faceIdx[a.face] - faceIdx[b.face] || a.row - b.row || a.col - b.col);
  const stickerIdxOf = new Map<string, number>();
  records.forEach((r, i) => stickerIdxOf.set(`${r.face}${r.row},${r.col}`, i));

  const stickers: StickerInput[] = records.map((rec) => {
    const ax = CUBE_AXES[rec.face];
    const x = dot(rec.cubie, ax.u);
    const y = dot(rec.cubie, ax.v);
    return {
      face: rec.face,
      color: rec.color,
      poly: rectPoly(scale, scale, x, y),
      piece: rec.piece,
      cubie: rec.cubie,
    };
  });

  // ----- Moves -----
  const moves: MoveSpec[] = [];
  const outerOrder: CubeFace[] = ['U', 'R', 'F', 'D', 'L', 'B'];
  const layerPred = (face: CubeFace, depths: number[]) => {
    const ax = CUBE_AXES[face];
    return (i: number) => {
      const v = records[i].cubie[ax.axis] * ax.sign;
      for (const d of depths) if (Math.abs(v - (maxC - d)) < 1e-9) return true;
      return false;
    };
  };
  const slicePred = (axisCoord: 0 | 1 | 2) => (i: number) => Math.abs(records[i].cubie[axisCoord]) < 1e-9;

  for (const f of outerOrder) {
    const ax = CUBE_AXES[f];
    for (let amt = 1; amt <= 3; amt++) {
      moves.push({
        name: amountName(f, amt, 4),
        base: f,
        family: f,
        amount: amt,
        order: 4,
        axis: ax.normal,
        angle: (-amt * Math.PI) / 2,
        affected: layerPred(f, [0]),
      });
    }
  }

  if (isVoid) {
    const slices: { name: string; axisCoord: 0 | 1 | 2; axis: Vec3 }[] = [
      { name: 'M', axisCoord: 0, axis: [-1, 0, 0] }, // follows L
      { name: 'E', axisCoord: 1, axis: [0, -1, 0] }, // follows D
      { name: 'S', axisCoord: 2, axis: [0, 0, 1] }, // follows F
    ];
    for (const s of slices) {
      for (let amt = 1; amt <= 3; amt++) {
        moves.push({
          name: amountName(s.name, amt, 4),
          base: s.name,
          family: s.name,
          amount: amt,
          order: 4,
          axis: s.axis,
          angle: (-amt * Math.PI) / 2,
          affected: slicePred(s.axisCoord),
          slice: true,
        });
      }
    }
  } else if (n >= 4 && opts.slices !== false) {
    const maxW = Math.floor(n / 2);
    for (const f of outerOrder) {
      const ax = CUBE_AXES[f];
      for (let w = 2; w <= maxW; w++) {
        const base = `${w === 2 ? '' : w}${f}w`;
        const depths = Array.from({ length: w }, (_, i) => i);
        for (let amt = 1; amt <= 3; amt++) {
          moves.push({
            name: amountName(base, amt, 4),
            base,
            family: base,
            amount: amt,
            order: 4,
            axis: ax.normal,
            angle: (-amt * Math.PI) / 2,
            affected: layerPred(f, depths),
            wide: true,
          });
        }
      }
    }
    for (const f of outerOrder) {
      const ax = CUBE_AXES[f];
      for (let k = 2; k <= maxW; k++) {
        const base = `${k}${f}`;
        for (let amt = 1; amt <= 3; amt++) {
          moves.push({
            name: amountName(base, amt, 4),
            base,
            family: base,
            amount: amt,
            order: 4,
            axis: ax.normal,
            angle: (-amt * Math.PI) / 2,
            affected: layerPred(f, [k - 1]),
            slice: true,
          });
        }
      }
    }
  }

  // ----- Net (classic cross) -----
  const cellOf: Record<string, [number, number]> = {
    U: [0, 1],
    L: [-1, 0],
    F: [0, 0],
    R: [1, 0],
    B: [2, 0],
    D: [0, -1],
  };
  const placements: Record<string, { x: number; y: number; scale: number }> = {};
  const outlines: Record<string, Vec2[]> = {};
  for (const f of CUBE_FACE_ORDER) {
    placements[f] = { x: cellOf[f][0] * n, y: cellOf[f][1] * n, scale: 1 };
    outlines[f] = rectPoly(n, n);
  }

  const input: PuzzleInput = {
    id,
    name,
    shortName,
    family: 'cube',
    size: n,
    description: isVoid
      ? 'A 3×3 cube with no fixed centres. Slice moves change edge parity, so the solver searches virtual centre frames to solve the visible pieces.'
      : `${n}×${n}×${n} face-turning cube with complete NxN move notation (outer faces, wide moves and inner slices).`,
    colors: CUBE_COLORS,
    faces,
    stickers,
    pieceKinds,
    moves,
    net: { width: 0, height: 0, faces: [], stickers: [] },
    body: { shape: 'box', size: [n, n, n] },
    cameraDir: [1.25, 1.0, 1.6],
    cameraDistance: n * 2.9 + 2.5,
    meta: {
      n,
      isVoid,
      scrambleMoves: isVoid
        ? ['U', "U'", 'U2', 'D', "D'", 'D2', 'L', "L'", 'L2', 'R', "R'", 'R2', 'F', "F'", 'F2', 'B', "B'", 'B2', 'M', "M'", 'M2', 'E', "E'", 'E2', 'S', "S'", 'S2']
        : outerOrder.flatMap((f) => [f, `${f}2`, `${f}'`]),
      stickerRecords: records,
      stickerIdxOf,
      cubeN: n,
      faceOrder: CUBE_FACE_ORDER,
    },
  };
  const def = createPuzzle(input);
  def.net = buildNet(def.faces, def.stickers, outlines, placements);
  return def;
}

/** Sticker index of a facelet (face, row, col) — row 0 is the top row when viewing the face. */
export function cubeStickerIndex(puzzle: PuzzleDef, face: CubeFace, row: number, col: number): number {
  const map = puzzle.meta.stickerIdxOf as Map<string, number>;
  const idx = map.get(`${face}${row},${col}`);
  if (idx === undefined) throw new Error(`No sticker at ${face}${row},${col}`);
  return idx;
}

/** Kociemba-style facelet order for a 3×3: U1..U9 R1..R9 F1..F9 D1..D9 L1..L9 B1..B9 (row-major). */
export function faceletToSticker(puzzle: PuzzleDef): number[] {
  const out: number[] = [];
  for (const f of CUBE_FACE_ORDER) {
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) out.push(cubeStickerIndex(puzzle, f, r, c));
  }
  return out;
}

/** 54-char facelet string using color letters URFDLB (row-major, order U R F D L B). */
export function cubeStateToFacelets(puzzle: PuzzleDef, state: Uint8Array): string {
  const map = faceletToSticker(puzzle);
  const colors = 'URFDLB';
  let out = '';
  for (const idx of map) out += colors[state[idx]];
  return out;
}
