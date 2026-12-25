import { dot, norm, type Vec2, type Vec3 } from '../geom';
import { buildNet, createPuzzle, type MoveSpec, type PuzzleInput, type StickerInput } from './builder';
import { CUBE_COLORS, CUBE_FACE_ORDER, type CubeFace } from './cube';
import { buildFaceCells, cubeCornerName, edgeMid2D, faceLocalOfCubeVertex, unitCubeFaces } from './cornerHelpers';
import type { PieceKind, PuzzleDef } from './types';

const SQUARE_OUTLINE: Vec2[] = [
  [-0.5, -0.5],
  [0.5, -0.5],
  [0.5, 0.5],
  [-0.5, 0.5],
];
const cellOf: Record<string, [number, number]> = {
  U: [0, 1],
  L: [-1, 0],
  F: [0, 0],
  R: [1, 0],
  B: [2, 0],
  D: [0, -1],
};

/** Movable tetrahedral corners of the Ivy Cube: UFR, DFL, UBL, DBR. */
export const IVY_VERTICES: { name: string; vertex: Vec3 }[] = [
  { name: 'R', vertex: [1, 1, 1] }, // UFR
  { name: 'L', vertex: [-1, -1, 1] }, // DFL
  { name: 'B', vertex: [-1, 1, -1] }, // UBL
  { name: 'D', vertex: [1, -1, -1] }, // DBR
];

export function buildIvy(): PuzzleDef {
  const faceMap = unitCubeFaces();
  const faces = CUBE_FACE_ORDER.map((f) => faceMap[f]);
  const tetSet = new Set(IVY_VERTICES.map((t) => t.vertex.join(',')));
  const cornerPieceByKey = new Map<string, number>();
  IVY_VERTICES.forEach((t, i) => cornerPieceByKey.set(t.vertex.join(','), i));
  const stickers: StickerInput[] = [];
  const pieceKinds: Record<number, PieceKind> = {};
  for (let i = 0; i < 4; i++) pieceKinds[i] = 'corner';
  const leafFaces = new Map<CubeFace, CubeFace[]>();

  CUBE_FACE_ORDER.forEach((fn, fi) => {
    const face = faceMap[fn];
    // vertices on this face that belong to the tetrahedral (turning) corners
    const tet: [number, number, number][] = [];
    for (const s of [
      [-1, -1, -1],
      [1, -1, -1],
      [-1, 1, -1],
      [1, 1, -1],
      [-1, -1, 1],
      [1, -1, 1],
      [-1, 1, 1],
      [1, 1, 1],
    ] as [number, number, number][]) {
      // vertex lies on this face?
      const ax = face.normal;
      if (ax[0] * s[0] + ax[1] * s[1] + ax[2] * s[2] > 0.5 && tetSet.has(s.join(','))) tet.push(s);
    }
    if (tet.length !== 2) throw new Error('Ivy: face should contain 2 turning corners');
    const seeds: Vec2[] = tet.map((v) => {
      const p = faceLocalOfCubeVertex(face, v);
      return [p[0] * 0.62, p[1] * 0.62] as Vec2;
    });
    seeds.push([0, 0]);
    const cells = buildFaceCells(face, seeds, 0.86);
    cells.forEach((cell, i) => {
      if (i < 2) {
        const v = tet[i];
        const pid = cornerPieceByKey.get(v.join(','))!;
        stickers.push({ face: fn, color: fi, poly: cell.poly, piece: pid, cubie: v });
      } else {
        const pid = 4 + fi;
        pieceKinds[pid] = 'center';
        stickers.push({ face: fn, color: fi, poly: cell.poly, piece: pid, cubie: [0, 0, 0] });
      }
    });
  });
  void leafFaces;

  // stickers belonging to each face (for adjacency of leaves)
  const leafFaceOfPiece = (pid: number): CubeFace => CUBE_FACE_ORDER[pid - 4];

  const moves: MoveSpec[] = [];
  for (const t of IVY_VERTICES) {
    const axis = norm(t.vertex);
    const cid = cornerPieceByKey.get(t.vertex.join(','))!;
    const adjFace = new Set<CubeFace>();
    for (const fn of CUBE_FACE_ORDER) if (dot(faceMap[fn].normal, t.vertex) > 0.5) adjFace.add(fn);
    const affectedPiece = (pid: number) => {
      if (pid === cid) return true;
      if (pid >= 4) return adjFace.has(leafFaceOfPiece(pid));
      return false;
    };
    for (let amt = 1; amt <= 2; amt++) {
      moves.push({
        name: amt === 1 ? t.name : `${t.name}'`,
        base: t.name,
        family: t.name,
        amount: amt,
        order: 3,
        axis,
        angle: (-amt * 2 * Math.PI) / 3,
        affected: (i) => affectedPiece(stickers[i].piece),
      });
    }
  }

  const placements: Record<string, { x: number; y: number; scale: number }> = {};
  const outlines: Record<string, Vec2[]> = {};
  for (const f of CUBE_FACE_ORDER) {
    placements[f] = { x: cellOf[f][0], y: cellOf[f][1], scale: 1 };
    outlines[f] = SQUARE_OUTLINE;
  }
  const input: PuzzleInput = {
    id: 'ivy',
    name: 'Ivy Cube',
    shortName: 'Ivy',
    family: 'cube',
    size: 2,
    description:
      'A simplified Skewb: only four corners turn (R=UFR, L=DFL, B=UBL, D=DBR) and six ivy-leaf centres cycle around them. The corners spin in place; every state is at most 8 moves from solved.',
    colors: CUBE_COLORS,
    faces,
    stickers,
    pieceKinds,
    moves,
    net: buildNet(faces, [], outlines, placements),
    body: { shape: 'box', size: [1, 1, 1] },
    cameraDir: [1.25, 1.0, 1.6],
    cameraDistance: 6.2,
    meta: {
      scrambleMoves: ['R', "R'", 'L', "L'", 'B', "B'", 'D', "D'"],
      axes: IVY_VERTICES,
      cornerNames: IVY_VERTICES.map((t) => ({ name: t.name, corner: cubeCornerName(t.vertex) })),
      tetSet: [...tetSet],
    },
  };
  const def = createPuzzle(input);
  def.net = buildNet(def.faces, def.stickers, outlines, placements);
  return def;
}

void edgeMid2D;
