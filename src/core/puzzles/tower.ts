import { cross, dot, rectPoly, type Vec2, type Vec3 } from '../geom';
import { buildNet, createPuzzle, makeFace, type MoveSpec, type PuzzleInput, type StickerInput } from './builder';
import { CUBE_COLORS, type CubeFace } from './cube';
import type { PieceKind, PuzzleDef } from './types';

type Axis = { normal: Vec3; u: Vec3; v: Vec3; origin: Vec3 };
const AX: Record<CubeFace, Axis> = {
  U: { normal: [0, 1, 0], u: [1, 0, 0], v: [0, 0, -1], origin: [0, 1.5, 0] },
  D: { normal: [0, -1, 0], u: [1, 0, 0], v: [0, 0, 1], origin: [0, -1.5, 0] },
  F: { normal: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0], origin: [0, 0, 1] },
  B: { normal: [0, 0, -1], u: [-1, 0, 0], v: [0, 1, 0], origin: [0, 0, -1] },
  R: { normal: [1, 0, 0], u: [0, 0, -1], v: [0, 1, 0], origin: [1, 0, 0] },
  L: { normal: [-1, 0, 0], u: [0, 0, 1], v: [0, 1, 0], origin: [-1, 0, 0] },
};
const ORDER: CubeFace[] = ['U', 'R', 'F', 'D', 'L', 'B'];
for (const f of ORDER) {
  const a = AX[f];
  if (dot(cross(a.u, a.v), a.normal) < 0.99) throw new Error(`tower bad frame ${f}`);
}

/** 2×2×3 Tower cuboid (2×2 U/D faces, 3 high). Moves: U,D 90°; R2,L2,F2,B2 180°. */
export function buildTower(): PuzzleDef {
  const faces = ORDER.map((f, i) => makeFace(f, AX[f].normal, AX[f].u, AX[f].v, AX[f].origin, i));
  const xs = [-0.5, 0.5];
  const ys = [-1, 0, 1];
  const zs = [-0.5, 0.5];
  const pieceByCubie = new Map<string, number>();
  const cubies: Vec3[] = [];
  const pieceKinds: Record<number, PieceKind> = {};
  const getPiece = (c: Vec3): number => {
    const k = c.join(',');
    let id = pieceByCubie.get(k);
    if (id === undefined) {
      id = cubies.length;
      cubies.push(c);
      pieceByCubie.set(k, id);
      pieceKinds[id] = Math.abs(c[1]) === 1 ? 'corner' : 'edge';
    }
    return id;
  };
  const stickers: StickerInput[] = [];
  const cubieOf: Vec3[] = [];
  for (const f of ORDER) {
    const fi = ORDER.indexOf(f);
    const a = AX[f];
    const n = a.normal;
    const layerCoord = Math.abs(n[0]) > 0.5 ? 0 : Math.abs(n[1]) > 0.5 ? 1 : 2;
    const layerVal = layerCoord === 1 ? n[1] * 1 : n[layerCoord] * 0.5;
    for (const y of ys)
      for (const z of zs)
        for (const x of xs) {
          const c: Vec3 = [x, y, z];
          if (Math.abs(c[layerCoord] - layerVal) > 1e-9) continue;
          const d: Vec3 = [c[0] - 0, c[1] - 0, c[2] - 0];
          const lx = dot(d, a.u);
          const ly = dot(d, a.v);
          const poly = rectPoly(0.94, 0.94, lx, ly);
          stickers.push({ face: f, color: fi, poly, piece: getPiece(c), cubie: c });
          cubieOf.push(c);
        }
  }
  const moves: MoveSpec[] = [];
  const layerMove = (name: string, axis: Vec3, angle: number, order: number, pred: (c: Vec3) => boolean, slice = false): MoveSpec => ({
    name,
    base: name,
    family: name,
    amount: 1,
    order,
    axis,
    angle,
    affected: (i) => pred(cubieOf[i]),
    slice,
  });
  const yLayer = (val: number) => (c: Vec3) => Math.abs(c[1] - val) < 1e-9;
  const xLayer = (val: number) => (c: Vec3) => Math.abs(c[0] - val) < 1e-9;
  const zLayer = (val: number) => (c: Vec3) => Math.abs(c[2] - val) < 1e-9;
  for (const [amt, suffix, ang] of [
    [1, '', -Math.PI / 2],
    [2, '2', -Math.PI],
    [3, "'", (-3 * Math.PI) / 2],
  ] as [number, string, number][]) {
    moves.push({ ...layerMove(`U${suffix}`, [0, 1, 0], ang, 4, yLayer(1)), base: 'U', family: 'U', amount: amt });
    moves.push({ ...layerMove(`D${suffix}`, [0, -1, 0], ang, 4, yLayer(-1)), base: 'D', family: 'D', amount: amt });
  }
  for (const f of ['R', 'L', 'F', 'B'] as CubeFace[]) {
    const a = AX[f];
    const pred = f === 'R' ? xLayer(0.5) : f === 'L' ? xLayer(-0.5) : f === 'F' ? zLayer(0.5) : zLayer(-0.5);
    moves.push({ ...layerMove(`${f}2`, a.normal, Math.PI, 2, pred), base: `${f}2`, family: `${f}2` });
  }
  // Net
  const placements: Record<string, { x: number; y: number; scale: number }> = {
    F: { x: 0, y: 0, scale: 1 },
    U: { x: 0, y: 2.0, scale: 1 },
    D: { x: 0, y: -2.0, scale: 1 },
    L: { x: -1.0, y: 0, scale: 1 },
    R: { x: 1.0, y: 0, scale: 1 },
    B: { x: 2.0, y: 0, scale: 1 },
  };
  const outlines: Record<string, Vec2[]> = {
    U: rectPoly(1, 1),
    D: rectPoly(1, 1),
    F: rectPoly(1, 3),
    B: rectPoly(1, 3),
    R: rectPoly(1, 3),
    L: rectPoly(1, 3),
  };
  const input: PuzzleInput = {
    id: 'tower',
    name: 'Tower Cube 2×2×3',
    shortName: '2×2×3',
    family: 'cuboid',
    size: 3,
    description:
      'The 2×2×3 Tower cuboid: 8 corners and 4 middle-layer edges. U and D turn in 90° steps while R2, L2, F2 and B2 are half turns. Corners never twist and edges never flip, so the whole state space (967,680 positions) fits in an exact lookup table.',
    colors: CUBE_COLORS,
    faces,
    stickers,
    pieceKinds,
    moves,
    net: buildNet(faces, [], outlines, placements),
    body: { shape: 'box', size: [2, 3, 2] },
    cameraDir: [1.3, 1.0, 1.6],
    cameraDistance: 9.2,
    meta: {
      scrambleMoves: ['U', "U'", 'U2', 'D', "D'", 'D2', 'R2', 'L2', 'F2', 'B2'],
      cubies,
      dims: [2, 3, 2],
    },
  };
  const def = createPuzzle(input);
  def.net = buildNet(def.faces, def.stickers, outlines, placements);
  return def;
}
