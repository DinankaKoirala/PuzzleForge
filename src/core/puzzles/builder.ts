import { add, polyCentroid, rotAxis, scale, type Vec2, type Vec3 } from '../geom';
import type {
  BodyDef,
  ColorDef,
  FaceDef,
  MoveDef,
  NetDef,
  PieceDef,
  PieceKind,
  PuzzleDef,
  StickerDef,
} from './types';

export function stickerCenter(face: FaceDef, poly: Vec2[]): Vec3 {
  const [cx, cy] = polyCentroid(poly);
  return add(face.origin, add(scale(face.u, cx), scale(face.v, cy)));
}

export function makeFace(
  name: string,
  normal: Vec3,
  u: Vec3,
  v: Vec3,
  origin: Vec3,
  index = 0,
): FaceDef {
  return { name, normal, u, v, origin, index };
}

export type StickerInput = {
  face: string;
  color: number;
  poly: Vec2[];
  piece: number;
  cubie?: Vec3;
};

export type MoveSpec = {
  name: string;
  base: string;
  family: string;
  amount: number;
  order: number;
  axis: Vec3;
  angle: number;
  /** Sticker positions (indices) that rotate with this move. */
  affected: number[] | ((index: number) => boolean);
  slice?: boolean;
  wide?: boolean;
};

export function computeStickerGeometry(faces: FaceDef[], stickers: StickerInput[]): StickerDef[] {
  const faceMap = new Map(faces.map((f) => [f.name, f]));
  return stickers.map((s) => {
    const face = faceMap.get(s.face);
    if (!face) throw new Error(`Unknown face ${s.face}`);
    const pos = stickerCenter(face, s.poly);
    return {
      face: s.face,
      color: s.color,
      poly: s.poly,
      pos,
      normal: face.normal,
      piece: s.piece,
      cubie: s.cubie,
    };
  });
}

export function buildMove(stickers: StickerDef[], spec: MoveSpec): MoveDef {
  const n = stickers.length;
  const perm = new Int32Array(n);
  for (let i = 0; i < n; i++) perm[i] = i;
  const affectedSet =
    typeof spec.affected === 'function'
      ? stickers.map((_, i) => spec.affected as (i: number) => boolean).flatMap((f, i) => (f(i) ? [i] : []))
      : spec.affected;
  const affected = new Set(affectedSet);
  // Every sticker carried by the rotating layer, including face-centre caps whose
  // position and normal are unchanged (they still spin in place with the face).
  const rotating: number[] = [];
  for (const i of affected) {
    const s = stickers[i];
    const rp = rotAxis(s.pos, spec.axis, spec.angle);
    const rn = rotAxis(s.normal, spec.axis, spec.angle);
    // Find destination among affected stickers
    let found = -1;
    for (const j of affected) {
      const t = stickers[j];
      if (
        Math.abs(t.pos[0] - rp[0]) < 1e-3 &&
        Math.abs(t.pos[1] - rp[1]) < 1e-3 &&
        Math.abs(t.pos[2] - rp[2]) < 1e-3 &&
        Math.abs(t.normal[0] - rn[0]) < 1e-3 &&
        Math.abs(t.normal[1] - rn[1]) < 1e-3 &&
        Math.abs(t.normal[2] - rn[2]) < 1e-3
      ) {
        found = j;
        break;
      }
    }
    if (found < 0) {
      throw new Error(`Move ${spec.name}: sticker ${i} (${s.face}) has no destination`);
    }
    perm[i] = found;
    rotating.push(i);
  }
  const used = new Set<number>();
  for (const i of affected) {
    if (used.has(perm[i])) throw new Error(`Move ${spec.name}: duplicate destination sticker ${perm[i]}`);
    used.add(perm[i]);
  }
  return {
    name: spec.name,
    base: spec.base,
    amount: spec.amount,
    order: spec.order,
    family: spec.family,
    perm,
    axis: spec.axis,
    angle: spec.angle,
    stickers: rotating,
    slice: spec.slice,
    wide: spec.wide,
  };
}

export function buildPieces(stickers: StickerDef[], kinds?: Record<number, PieceKind>): PieceDef[] {
  const map = new Map<number, number[]>();
  stickers.forEach((s, i) => {
    if (!map.has(s.piece)) map.set(s.piece, []);
    map.get(s.piece)!.push(i);
  });
  const pieces: PieceDef[] = [];
  for (const [id, idxs] of [...map.entries()].sort((a, b) => a[0] - b[0])) {
    const colors = [...new Set(idxs.map((i) => stickers[i].color))].sort((a, b) => a - b);
    const kind: PieceKind = kinds?.[id] ?? (idxs.length === 3 ? 'corner' : idxs.length === 2 ? 'edge' : 'center');
    pieces.push({
      id,
      name: `${kind} ${id}`,
      kind,
      stickers: idxs,
      colors,
    });
  }
  return pieces;
}

export type NetPlacement = { x: number; y: number; rot?: number; scale?: number };

/** Build a 2D unfolded net from face layouts (SVG-like coordinates: y grows downward). */
export function buildNet(
  faces: FaceDef[],
  stickers: StickerDef[],
  outlines: Record<string, Vec2[]>,
  placements: Record<string, NetPlacement>,
): NetDef {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const xf = (faceName: string, p: Vec2): Vec2 => {
    const pl = placements[faceName];
    const rot = pl.rot ?? 0;
    const s = pl.scale ?? 1;
    const c = Math.cos(rot);
    const sn = Math.sin(rot);
    const rx = p[0] * c - p[1] * sn;
    const ry = p[0] * sn + p[1] * c;
    return [pl.x + rx * s, pl.y - ry * s];
  };
  const netFaces = faces
    .filter((f) => placements[f.name] && outlines[f.name])
    .map((f) => {
      const poly = outlines[f.name].map((p) => xf(f.name, p));
      for (const [x, y] of poly) {
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
      }
      return { name: f.name, poly };
    });
  const netStickers: { index: number; poly: Vec2[] }[] = [];
  stickers.forEach((s, index) => {
    if (!placements[s.face]) return;
    netStickers.push({ index, poly: s.poly.map((p) => xf(s.face, p)) });
  });
  // Normalise to origin with padding
  const pad = Math.max(maxX - minX, maxY - minY) * 0.03 + 2;
  for (const f of netFaces) f.poly = f.poly.map(([x, y]) => [x - minX + pad, y - minY + pad]);
  for (const s of netStickers) s.poly = s.poly.map(([x, y]) => [x - minX + pad, y - minY + pad]);
  return { width: maxX - minX + pad * 2, height: maxY - minY + pad * 2, faces: netFaces, stickers: netStickers };
}

export type PuzzleInput = {
  id: string;
  name: string;
  shortName: string;
  family: PuzzleDef['family'];
  size?: number;
  description: string;
  colors: ColorDef[];
  faces: FaceDef[];
  stickers: StickerInput[];
  pieceKinds?: Record<number, PieceKind>;
  moves: MoveSpec[];
  net: NetDef;
  body: BodyDef;
  cameraDir: Vec3;
  cameraDistance: number;
  meta?: Record<string, unknown>;
};

export function createPuzzle(input: PuzzleInput): PuzzleDef {
  const stickers = computeStickerGeometry(input.faces, input.stickers);
  const pieces = buildPieces(stickers, input.pieceKinds);
  const moves = input.moves.map((m) => buildMove(stickers, m));
  const moveByName: Record<string, MoveDef> = {};
  for (const m of moves) moveByName[m.name] = m;
  return {
    id: input.id,
    name: input.name,
    shortName: input.shortName,
    family: input.family,
    size: input.size,
    description: input.description,
    colors: input.colors,
    faces: input.faces,
    stickers,
    pieces,
    moves,
    moveByName,
    net: input.net,
    body: input.body,
    cameraDir: input.cameraDir,
    cameraDistance: input.cameraDistance,
    meta: input.meta ?? {},
  };
}
