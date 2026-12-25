import { dot, norm, type Vec2, type Vec3 } from '../geom';
import { buildNet, createPuzzle, type MoveSpec, type PuzzleInput, type StickerInput } from './builder';
import { CUBE_COLORS, CUBE_FACE_ORDER, type CubeFace } from './cube';
import { buildFaceCells, edgeMid2D, faceLocalOfEdgeMid, unitCubeFaces } from './cornerHelpers';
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

export const DINO_VERTICES: { name: string; vertex: Vec3 }[] = [
  { name: 'UFR', vertex: [1, 1, 1] },
  { name: 'UFL', vertex: [-1, 1, 1] },
  { name: 'UBL', vertex: [-1, 1, -1] },
  { name: 'UBR', vertex: [1, 1, -1] },
  { name: 'DFR', vertex: [1, -1, 1] },
  { name: 'DFL', vertex: [-1, -1, 1] },
  { name: 'DBL', vertex: [-1, -1, -1] },
  { name: 'DBR', vertex: [1, -1, -1] },
];

export function buildDino(): PuzzleDef {
  const faceMap = unitCubeFaces();
  const faces = CUBE_FACE_ORDER.map((f) => faceMap[f]);
  const edgePieces: [number, number, number][] = [];
  const pieceByKey = new Map<string, number>();
  const getEdge = (v: number[]): number => {
    // v components are in {-1,0,1}; sort pair keys to canonicalise
    const key = v.join(',');
    let id = pieceByKey.get(key);
    if (id === undefined) {
      id = edgePieces.length;
      edgePieces.push(v as [number, number, number]);
      pieceByKey.set(key, id);
    }
    return id;
  };
  const pieceKinds: Record<number, PieceKind> = {};
  const stickers: StickerInput[] = [];
  // seeds in face-local coords: top, right, bottom, left
  const dirs: Vec2[] = [
    [0, 0.5],
    [0.5, 0],
    [0, -0.5],
    [-0.5, 0],
  ];
  const seeds: Vec2[] = dirs.map((d) => [d[0] * 0.86, d[1] * 0.86] as Vec2);
  CUBE_FACE_ORDER.forEach((fn, fi) => {
    const face = faceMap[fn];
    const cells = buildFaceCells(face, seeds, 0.92);
    cells.forEach((cell, i) => {
      const mid = edgeMid2D(face, dirs[i]);
      const pid = getEdge(mid);
      pieceKinds[pid] = 'edge';
      stickers.push({ face: fn, color: fi, poly: cell.poly, piece: pid, cubie: mid });
    });
  });
  // sanity: cell centroid should be the centroid of the triangle; positions come from geometry.
  const moves: MoveSpec[] = [];
  for (const v of DINO_VERTICES) {
    const axis = norm(v.vertex);
    for (let amt = 1; amt <= 2; amt++) {
      moves.push({
        name: amt === 1 ? v.name : `${v.name}'`,
        base: v.name,
        family: v.name,
        amount: amt,
        order: 3,
        axis,
        angle: (-amt * 2 * Math.PI) / 3,
        affected: (i) => dot(edgePieces[stickers[i].piece], v.vertex) === 2,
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
    id: 'dino',
    name: 'Dino Cube',
    shortName: 'Dino',
    family: 'cube',
    size: 2,
    description:
      'A corner-turning cube made of 12 edge pieces only. Each of the 8 corners can be twisted by 120°, cycling the three edges around it. Every position is within 10 twists of one of its two solved colour schemes.',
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
      scrambleMoves: DINO_VERTICES.flatMap((v) => [v.name, `${v.name}'`]),
      axes: DINO_VERTICES,
      edgePieces,
    },
  };
  const def = createPuzzle(input);
  def.net = buildNet(def.faces, def.stickers, outlines, placements);
  return def;
}

void faceLocalOfEdgeMid;
