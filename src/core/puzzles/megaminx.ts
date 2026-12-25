import {
  add,
  cross,
  dot,
  norm,
  polyCentroid,
  scale,
  shrinkPoly,
  sub,
  type Vec2,
  type Vec3,
} from '../geom';
import { buildNet, createPuzzle, makeFace, type MoveSpec, type PuzzleInput, type StickerInput } from './builder';
import { unfoldNet } from './unfold';
import type { ColorDef, FaceDef, PieceKind, PuzzleDef } from './types';

export type MinxKind = 'megaminx' | 'kilominx' | 'kilominx-nc';

const PHI = (1 + Math.sqrt(5)) / 2;
const INV_PHI = 1 / PHI;

/** 12-colour megaminx palette. */
export const MINX_COLORS: ColorDef[] = [
  { key: 'U', name: 'White', hex: '#f8fafc' },
  { key: 'D', name: 'Gold', hex: '#ffd21a' },
  { key: 'F', name: 'Green', hex: '#00b85c' },
  { key: 'R', name: 'Red', hex: '#e5193c' },
  { key: 'L', name: 'Orange', hex: '#ff5c00' },
  { key: 'B', name: 'Blue', hex: '#0066ff' },
  { key: 'FR', name: 'Sky', hex: '#2fd5ff' },
  { key: 'FL', name: 'Pink', hex: '#ff2f9f' },
  { key: 'BR', name: 'Purple', hex: '#9b3dff' },
  { key: 'BL', name: 'Lime', hex: '#b7e600' },
  { key: 'DR', name: 'Teal', hex: '#00b8a9' },
  { key: 'DL', name: 'Rose', hex: '#ff8fa3' },
];

const SIDE_NAMES = ['F', 'FR', 'DR', 'R', 'BR', 'B', 'BL', 'DL', 'L', 'FL'];

type RawFace = { normal: Vec3; verts: Vec3[] };

function canonicalDodeca(): { verts: Vec3[]; faces: RawFace[] } {
  const verts: Vec3[] = [];
  const signs = [-1, 1];
  for (const x of signs) for (const y of signs) for (const z of signs) verts.push([x, y, z]);
  for (const a of signs) for (const b of signs) {
    verts.push([0, a * INV_PHI, b * PHI]);
    verts.push([a * INV_PHI, b * PHI, 0]);
    verts.push([a * PHI, 0, b * INV_PHI]);
  }
  const normals: Vec3[] = [];
  for (const a of signs) for (const b of signs) {
    normals.push([0, a * PHI, b]);
    normals.push([a, 0, b * PHI]);
    normals.push([a * PHI, b, 0]);
  }
  const faces: RawFace[] = normals.map((nn) => {
    const n = norm(nn);
    const dots = verts.map((v) => dot(v, n));
    const maxD = Math.max(...dots);
    const idx = dots.map((d, i) => (Math.abs(d - maxD) < 1e-6 ? i : -1)).filter((i) => i >= 0);
    if (idx.length !== 5) throw new Error('Dodecahedron face does not have 5 vertices');
    const center = scale(n, maxD);
    const ref = norm(sub(verts[idx[0]], center));
    const ref2 = cross(n, ref);
    idx.sort((i, j) => {
      const a = sub(verts[i], center);
      const b = sub(verts[j], center);
      return Math.atan2(dot(a, ref2), dot(a, ref)) - Math.atan2(dot(b, ref2), dot(b, ref));
    });
    return { normal: n, verts: idx.map((i) => verts[i]) };
  });
  return { verts, faces };
}

function rotatedDodeca(): { verts: Vec3[]; faces: RawFace[]; faceNames: string[] } {
  const { verts, faces } = canonicalDodeca();
  // Rotate so that the face whose normal is closest to (0, 1, phi) becomes the top face U.
  const target: Vec3 = norm([0, 1, PHI]);
  let topIdx = 0;
  let best = -2;
  faces.forEach((f, i) => {
    const d = dot(f.normal, target);
    if (d > best) {
      best = d;
      topIdx = i;
    }
  });
  const ey = faces[topIdx].normal;
  const ref: Vec3 = Math.abs(ey[0]) < 0.9 ? [1, 0, 0] : [0, 0, 1];
  const ex = norm(cross(ey, ref));
  const ez = norm(cross(ex, ey));
  const rot = (v: Vec3): Vec3 => [dot(v, ex), dot(v, ey), dot(v, ez)];
  const rv = verts.map(rot);
  const rf = faces.map((f) => ({ normal: rot(f.normal), verts: f.verts.map(rot) }));
  // Name faces: U / D / side by azimuth.
  const names = new Array<string>(rf.length).fill('');
  const sides: number[] = [];
  rf.forEach((f, i) => {
    if (f.normal[1] > 0.999) names[i] = 'U';
    else if (f.normal[1] < -0.999) names[i] = 'D';
    else sides.push(i);
  });
  sides.sort((a, b) => {
    const az = (f: RawFace) => Math.atan2(f.normal[0], f.normal[2]);
    return az(rf[a]) - az(rf[b]);
  });
  sides.forEach((i, k) => (names[i] = SIDE_NAMES[k]));
  return { verts: rv, faces: rf, faceNames: names };
}

export const MINX_GEOMETRY = rotatedDodeca();

function voronoiInPoly(poly: Vec2[], seeds: Vec2[]): Vec2[][] {
  const clip = (subject: Vec2[], a: number, b: number, c: number): Vec2[] => {
    const out: Vec2[] = [];
    const side = (p: Vec2) => a * p[0] + b * p[1] - c;
    for (let i = 0; i < subject.length; i++) {
      const cur = subject[i];
      const prev = subject[(i + subject.length - 1) % subject.length];
      const sc = side(cur);
      const sp = side(prev);
      const inCur = sc <= 1e-12;
      const inPrev = sp <= 1e-12;
      if (inCur !== inPrev) {
        const t = sp / (sp - sc);
        out.push([prev[0] + (cur[0] - prev[0]) * t, prev[1] + (cur[1] - prev[1]) * t]);
      }
      if (inCur) out.push(cur);
    }
    return out;
  };
  return seeds.map((s, i) => {
    let cell = poly;
    for (let j = 0; j < seeds.length && cell.length > 2; j++) {
      if (i === j) continue;
      const t = seeds[j];
      cell = clip(cell, 2 * (t[0] - s[0]), 2 * (t[1] - s[1]), t[0] * t[0] + t[1] * t[1] - s[0] * s[0] - s[1] * s[1]);
    }
    return cell;
  });
}

const qkey = (v: Vec3) => v.map((x) => Math.round(x * 1e4) + 0).join(',');
const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

export function buildMinx(kind: MinxKind): PuzzleDef {
  const geo = MINX_GEOMETRY;
  const withCenters = kind !== 'kilominx-nc';
  const hasEdges = kind === 'megaminx';
  const faces: FaceDef[] = [];
  // Order faces: U, D first then sides in azimuth order (keeps colour assignment deterministic).
  const faceOrder = geo.faceNames
    .map((name, i) => ({ name, i }))
    .sort((a, b) => {
      const rank = (n: string) => (n === 'U' ? 0 : n === 'D' ? 1 : 2 + SIDE_NAMES.indexOf(n));
      return rank(a.name) - rank(b.name);
    });
  for (const { name, i } of faceOrder) {
    const rf = geo.faces[i];
    const n = rf.normal;
    const center = scale(n, dot(rf.verts[0], n));
    const ref = norm(sub(rf.verts[0], center));
    const u = ref;
    const v = cross(n, u);
    faces.push(makeFace(name, n, u, v, center, faces.length));
  }
  const faceByName = new Map(faces.map((f) => [f.name, f]));
  const rawByIndex = new Map(faces.map((f) => [f.name, geo.faces[faceOrder.find((x) => x.name === f.name)!.i]]));

  // Piece ids
  let nextId = 0;
  const cornerIdByVertex = new Map<string, number>();
  const cornerCubie: Vec3[] = [];
  const edgeIdByEdge = new Map<string, number>();
  const edgeMid: Vec3[] = [];
  const centerIdByFace = new Map<string, number>();
  const pieceKinds: Record<number, PieceKind> = {};
  for (const face of faces) {
    const rf = rawByIndex.get(face.name)!;
    for (const v of rf.verts) {
      const k = qkey(v);
      if (!cornerIdByVertex.has(k)) {
        const id = nextId++;
        cornerIdByVertex.set(k, id);
        cornerCubie[id] = v;
        pieceKinds[id] = 'corner';
      }
    }
    if (hasEdges) {
      for (let i = 0; i < 5; i++) {
        const a = qkey(rf.verts[i]);
        const b = qkey(rf.verts[(i + 1) % 5]);
        const ek = pairKey(a, b);
        if (!edgeIdByEdge.has(ek)) {
          const id = nextId++;
          edgeIdByEdge.set(ek, id);
          edgeMid[id] = scale(add(rf.verts[i], rf.verts[(i + 1) % 5]), 0.5);
          pieceKinds[id] = 'edge';
        }
      }
    }
  }
  if (withCenters) {
    for (const face of faces) {
      const id = nextId++;
      centerIdByFace.set(face.name, id);
      pieceKinds[id] = 'center';
    }
  }

  const stickers: StickerInput[] = [];
  const faceByPiece = new Map<number, string[]>();
  for (const face of faces) {
    const rf = rawByIndex.get(face.name)!;
    const poly2: Vec2[] = rf.verts.map((V) => {
      const d = sub(V, face.origin);
      return [dot(d, face.u), dot(d, face.v)];
    });
    const cornerSeeds: Vec2[] = [];
    const cornerMeta: { pid: number; cubie: Vec3 }[] = [];
    for (let i = 0; i < 5; i++) {
      const p = poly2[i];
      if (hasEdges) {
        // Corner sticker sits close to the vertex; edges and centre get their own cells.
        const k = hasEdges && withCenters ? 0.34 : 0.28;
        cornerSeeds.push([p[0] * (1 - k), p[1] * (1 - k)]);
      } else {
        // Kilominx: five wedge-shaped corner stickers meeting in the centre.
        cornerSeeds.push([p[0] * 0.55, p[1] * 0.55]);
      }
      cornerMeta.push({ pid: cornerIdByVertex.get(qkey(rf.verts[i]))!, cubie: rf.verts[i] });
    }
    const seeds: Vec2[] = [...cornerSeeds];
    const meta: { pid: number; cubie: Vec3 }[] = [...cornerMeta];
    if (hasEdges) {
      for (let i = 0; i < 5; i++) {
        const a = rf.verts[i];
        const b = rf.verts[(i + 1) % 5];
        const mid = scale(add(a, b), 0.5);
        const p3 = add(mid, scale(sub(face.origin, mid), 0.14));
        const d = sub(p3, face.origin);
        seeds.push([dot(d, face.u), dot(d, face.v)]);
        meta.push({ pid: edgeIdByEdge.get(pairKey(qkey(a), qkey(b)))!, cubie: mid });
      }
    }
    if (withCenters) {
      // Centre seed. For megaminx the centre lies at local (0, 0); for kilominx with
      // centres the centre piece is the small core pentagon.
      const centerSeed: Vec2 = [0, 0];
      if (hasEdges) {
        seeds.push(centerSeed);
        meta.push({ pid: centerIdByFace.get(face.name)!, cubie: face.origin });
      } else {
        // Kilominx with centres: use a regular pentagon at the core (cells from Voronoi
        // seeds spread slightly around the centre so the core gets a pentagon feel).
        for (let i = 0; i < 5; i++) {
          const cs = cornerSeeds[i];
          cornerSeeds[i] = [cs[0] * 0.78 + poly2[i][0] * 0.22, cs[1] * 0.78 + poly2[i][1] * 0.22];
        }
        seeds.length = 0;
        seeds.push(...cornerSeeds);
        seeds.push(centerSeed);
        meta.push({ pid: centerIdByFace.get(face.name)!, cubie: face.origin });
      }
    }
    const cells = voronoiInPoly(poly2, seeds).map((cell) => {
      const c = polyCentroid(cell);
      return shrinkPoly(cell, 0.87, c);
    });
    cells.forEach((cell, i) => {
      if (!cell || cell.length < 3) return;
      stickers.push({
        face: face.name,
        color: faces.findIndex((f) => f.name === face.name),
        poly: cell,
        piece: meta[i].pid,
        cubie: meta[i].cubie,
      });
      if (!faceByPiece.has(meta[i].pid)) faceByPiece.set(meta[i].pid, []);
      const list = faceByPiece.get(meta[i].pid)!;
      if (!list.includes(face.name)) list.push(face.name);
    });
  }

  // ----- Moves -----
  const moves: MoveSpec[] = [];
  const layerPiecesByFace = new Map<string, Set<number>>();
  for (const face of faces) {
    const set = new Set<number>();
    for (const s of stickers) if (s.face === face.name) set.add(s.piece);
    layerPiecesByFace.set(face.name, set);
  }
  const amountSuffix = (amt: number) => (amt === 1 ? '' : amt === 2 ? '2' : amt === 3 ? "2'" : "'");
  for (const face of faces) {
    const set = layerPiecesByFace.get(face.name)!;
    for (let amt = 1; amt <= 4; amt++) {
      moves.push({
        name: `${face.name}${amountSuffix(amt)}`,
        base: face.name,
        family: face.name,
        amount: amt,
        order: 5,
        axis: face.normal,
        angle: (-amt * 2 * Math.PI) / 5,
        affected: (i) => set.has(stickers[i].piece),
      });
    }
  }

  const faceVerts3D: Record<string, Vec3[]> = {};
  for (const face of faces) faceVerts3D[face.name] = rawByIndex.get(face.name)!.verts;
  const { outlines, placements } = unfoldNet(faces, faceVerts3D);

  const id = kind === 'megaminx' ? 'megaminx' : kind === 'kilominx' ? 'kilominx' : 'kilominx-nc';
  const name = kind === 'megaminx' ? 'Megaminx' : kind === 'kilominx' ? 'Kilominx (with centres)' : 'Kilominx (no centres)';
  const input: PuzzleInput = {
    id,
    name,
    shortName: kind === 'megaminx' ? 'Megaminx' : kind === 'kilominx' ? 'Kilominx+' : 'Kilominx',
    family: 'dodeca',
    size: kind === 'megaminx' ? 3 : 2,
    description:
      kind === 'megaminx'
        ? 'The 12-sided face-turning giant: 20 corners, 30 edges and 12 fixed centres. Each face turns in 72° steps (order 5).'
        : kind === 'kilominx'
          ? 'The 2x2 dodecahedral puzzle: 20 corners and 12 fixed centre stickers. Turns are 72° face turns; solved uses any face-uniform colouring.'
          : 'The corner-only Kilominx without centre stickers: only the 20 corners are visible, so solutions may end in a rotated colour scheme.',
    colors: MINX_COLORS,
    faces,
    stickers,
    pieceKinds,
    moves,
    net: { width: 0, height: 0, faces: [], stickers: [] },
    body: { shape: 'dodecahedron', size: 1.08 },
    cameraDir: [0.35, 0.45, 1.8],
    cameraDistance: 6.4,
    meta: {
      kind,
      hasEdges,
      withCenters,
      scrambleMoves: faces.flatMap((f) => [`${f.name}`, `${f.name}'`]),
      faceNames: faces.map((f) => f.name),
      faceByPiece: [...faceByPiece.entries()],
    },
  };
  const def = createPuzzle(input);
  def.net = buildNet(def.faces, def.stickers, outlines, placements);
  return def;
}
