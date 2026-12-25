import { cross, dot, norm, type Vec2, type Vec3 } from '../geom';
import { buildNet, createPuzzle, type MoveSpec, type PuzzleInput, type StickerInput } from './builder';
import { CUBE_COLORS, CUBE_FACE_ORDER, type CubeFace } from './cube';
import { buildFaceCells, cubeCornerName, edgeMid2D, unitCubeFaces } from './cornerHelpers';
import type { PieceKind, PuzzleDef } from './types';

const SQUARE_OUTLINE: Vec2[] = [
  [-0.5, -0.5],
  [0.5, -0.5],
  [0.5, 0.5],
  [-0.5, 0.5],
];

function classicNet(outline: Vec2[]) {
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
    placements[f] = { x: cellOf[f][0], y: cellOf[f][1], scale: 1 };
    outlines[f] = outline;
  }
  return { placements, outlines };
}

const cellNet = classicNet(SQUARE_OUTLINE);

/** WCA Skewb: fixed corner UFR facing the solver; U=UBL, R=DBR, L=DFL, B=DBL. */
export function buildSkewb(): PuzzleDef {
  const faceMap = unitCubeFaces();
  const faces = CUBE_FACE_ORDER.map((f) => faceMap[f]);
  const seeds: Vec2[] = [
    [-0.4, -0.4],
    [0.4, -0.4],
    [0.4, 0.4],
    [-0.4, 0.4],
    [0, 0],
  ];
  const cornerPiece = new Map<string, number>();
  const cornerVertex: [number, number, number][] = [];
  const stickers: StickerInput[] = [];
  const pieceKinds: Record<number, PieceKind> = {};
  const getCorner = (v: [number, number, number]): number => {
    const k = v.join(',');
    let id = cornerPiece.get(k);
    if (id === undefined) {
      id = cornerVertex.length;
      cornerVertex.push(v);
      cornerPiece.set(k, id);
      pieceKinds[id] = 'corner';
    }
    return id;
  };
  const centerPiece = new Map<CubeFace, number>();
  CUBE_FACE_ORDER.forEach((fn, fi) => {
    const face = faceMap[fn];
    const cells = buildFaceCells(face, seeds, 0.88);
    cells.forEach((cell, i) => {
      if (i < 4) {
        const sx = seeds[i][0] < 0 ? -1 : 1;
        const sy = seeds[i][1] < 0 ? -1 : 1;
        const v = edgeMid2D(face, [sx * 0.5, sy * 0.5]);
        const pid = getCorner(v);
        stickers.push({ face: fn, color: fi, poly: cell.poly, piece: pid, cubie: v });
      } else {
        const pid = 8 + fi;
        centerPiece.set(fn, pid);
        pieceKinds[pid] = 'center';
        stickers.push({ face: fn, color: fi, poly: cell.poly, piece: pid, cubie: [0, 0, 0] });
      }
    });
  });
  const faceIndex: Record<CubeFace, number> = { U: 0, R: 1, F: 2, D: 3, L: 4, B: 5 };
  // sticker lookup by (piece, face) for the affected predicate
  const pieceFaces = new Map<number, CubeFace[]>();
  for (const s of stickers) {
    if (!pieceFaces.has(s.piece)) pieceFaces.set(s.piece, []);
    pieceFaces.get(s.piece)!.push(s.face as CubeFace);
  }
  const axes: { name: CubeFace; vertex: Vec3 }[] = [
    { name: 'U', vertex: [-1, 1, -1] }, // UBL
    { name: 'R', vertex: [1, -1, -1] }, // DBR
    { name: 'L', vertex: [-1, -1, 1] }, // DFL
    { name: 'B', vertex: [-1, -1, -1] }, // DBL
  ];
  const moves: MoveSpec[] = [];
  for (const a of axes) {
    const axis = norm(a.vertex);
    const cid = getCorner(a.vertex);
    const adj = new Set<string>();
    for (const fn of CUBE_FACE_ORDER) if (dot(faceMap[fn].normal, a.vertex) > 0.5) adj.add(fn);
    const affectedPiece = (pid: number) => {
      if (pid === cid) return true;
      if (pid >= 8) {
        const fn = CUBE_FACE_ORDER[pid - 8];
        return adj.has(fn);
      }
      const v = cornerVertex[pid];
      return dot(v, a.vertex) > 0.5;
    };
    for (let amt = 1; amt <= 2; amt++) {
      moves.push({
        name: amt === 1 ? a.name : `${a.name}'`,
        base: a.name,
        family: a.name,
        amount: amt,
        order: 3,
        axis,
        angle: (-amt * 2 * Math.PI) / 3,
        affected: (i) => affectedPiece(stickers[i].piece),
      });
    }
  }
  void pieceFaces;
  void faceIndex;
  const net = buildNet(faces, [], cellNet.outlines, cellNet.placements);
  const input: PuzzleInput = {
    id: 'skewb',
    name: 'Skewb',
    shortName: 'Skewb',
    family: 'cube',
    size: 2,
    description:
      'A deep-cut corner-turning cube. Four axes cut the cube in half; every turn moves 4 corners and 3 centres. Notation follows the WCA convention with the UFR corner held toward you (U=UBL, R=DBR, L=DFL, B=DBL).',
    colors: CUBE_COLORS,
    faces,
    stickers,
    pieceKinds,
    moves,
    net,
    body: { shape: 'box', size: [1, 1, 1] },
    cameraDir: [1.25, 1.0, 1.6],
    cameraDistance: 6.4,
    meta: {
      scrambleMoves: ['U', "U'", 'R', "R'", 'L', "L'", 'B', "B'"],
      axes: axes.map((a) => ({ name: a.name, vertex: a.vertex })),
      fixedCorner: cubeCornerName([1, 1, 1]),
      cornerVertex,
    },
  };
  const def = createPuzzle(input);
  def.net = buildNet(def.faces, def.stickers, cellNet.outlines, cellNet.placements);
  return def;
}

void cross;
