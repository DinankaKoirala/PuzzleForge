import {
  add,
  cross,
  dot,
  ensureCCW,
  norm,
  polyCentroid,
  scale,
  shrinkPoly,
  sub,
  type Vec2,
  type Vec3,
} from '../geom';
import { buildNet, computeStickerGeometry, createPuzzle, makeFace, type MoveSpec, type PuzzleInput, type StickerInput } from './builder';
import { unfoldNet } from './unfold';
import type { ColorDef, FaceDef, PieceKind, PuzzleDef } from './types';

/** Regular tetrahedron with one vertex up (U) and three base vertices. */
export const PYRA_VERTS: Record<'U' | 'R' | 'L' | 'B', Vec3> = {
  U: [0, 1, 0],
  R: [0.9428090415820634, -0.3333333333333333, 0],
  L: [-0.4714045207910317, -0.3333333333333333, 0.816496580927726],
  B: [-0.4714045207910317, -0.3333333333333333, -0.816496580927726],
};

export const PYRA_COLORS: ColorDef[] = [
  { key: 'U', name: 'White', hex: '#f8fafc' },
  { key: 'R', name: 'Red', hex: '#e5193c' },
  { key: 'F', name: 'Green', hex: '#00b85c' },
  { key: 'D', name: 'Yellow', hex: '#ffe000' },
  { key: 'L', name: 'Orange', hex: '#ff5c00' },
  { key: 'B', name: 'Blue', hex: '#1a5cff' },
];

/** Faces are named after the vertex they are opposite: D <-> U, F <-> B, L <-> R, R <-> L. */
type FaceName = 'D' | 'F' | 'R' | 'L';
const FACE_DEFS: { name: FaceName; opp: 'U' | 'R' | 'L' | 'B' }[] = [
  { name: 'F', opp: 'B' }, // U R L
  { name: 'R', opp: 'L' }, // U R B
  { name: 'L', opp: 'R' }, // U L B
  { name: 'D', opp: 'U' }, // R L B
];

/** WCA-style colour indices (U=0, R=1, F=2, D=3, L=4, B=5) mapped onto faces. */
const FACE_COLOR: Record<FaceName, number> = { D: 3, F: 2, R: 1, L: 4 };

function faceFrame(vs: Vec3[], normalOut: Vec3): { centroid: Vec3; u: Vec3; v: Vec3; normal: Vec3 } {
  const centroid = scale(vs.reduce((a, b) => add(a, b), [0, 0, 0] as Vec3), 1 / vs.length);
  const normal = norm(normalOut);
  // u along first vertex from centroid, v so that u x v points outward.
  const u = norm(sub(vs[0], centroid));
  const v = cross(normal, u);
  return { centroid, u, v, normal };
}

function voronoiInPoly(poly: Vec2[], seeds: Vec2[]): Vec2[][] {
  const clip = (subject: Vec2[], a: number, b: number, c: number): Vec2[] => {
    const out: Vec2[] = [];
    if (!subject.length) return out;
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
    let cell = ensureCCW(poly);
    for (let j = 0; j < seeds.length && cell.length > 2; j++) {
      if (i === j) continue;
      const t = seeds[j];
      cell = clip(
        cell,
        2 * (t[0] - s[0]),
        2 * (t[1] - s[1]),
        t[0] * t[0] + t[1] * t[1] - s[0] * s[0] - s[1] * s[1],
      );
    }
    return cell;
  });
}

export function buildPyraminx(): PuzzleDef {
  const V = PYRA_VERTS;
  const vertexByFace: Record<FaceName, ('U' | 'R' | 'L' | 'B')[]> = {
    F: ['U', 'R', 'L'],
    R: ['U', 'R', 'B'],
    L: ['U', 'L', 'B'],
    D: ['R', 'L', 'B'],
  };
  const faces: FaceDef[] = [];
  const faceVerts3D: Record<string, Vec3[]> = {};
  for (const fd of FACE_DEFS) {
    const vs = vertexByFace[fd.name];
    // CCW order seen from outside: check orientation using outward normal from opposite vertex.
    const opp = V[fd.opp];
    const c0 = scale(vs.reduce((a, b) => add(a, V[b]), [0, 0, 0] as Vec3), 1 / 3);
    let outward = norm(sub(c0, opp));
    let ordered = [vs[0], vs[1], vs[2]] as ('U' | 'R' | 'L' | 'B')[];
    if (dot(cross(sub(V[ordered[1]], V[ordered[0]]), sub(V[ordered[2]], V[ordered[0]])), outward) < 0) {
      ordered = [vs[0], vs[2], vs[1]];
    }
    const vs3 = ordered.map((n) => V[n]);
    const fr = faceFrame(vs3, outward);
    const R = 1.25;
    faces.push(makeFace(fd.name, fr.normal, fr.u, fr.v, fr.centroid, faces.length));
    faceVerts3D[fd.name] = ordered.map((n) => V[n]);
    void R;
  }

  // Piece ids: corners 0..3 by vertex order U,R,L,B; tips 4..7; edges 8..13 by vertex pair.
  const VORDER: ('U' | 'R' | 'L' | 'B')[] = ['U', 'R', 'L', 'B'];
  const cornerId: Record<string, number> = { U: 0, R: 1, L: 2, B: 3 };
  const tipId: Record<string, number> = { U: 4, R: 5, L: 6, B: 7 };
  const edgePairs: [('U' | 'R' | 'L' | 'B'), ('U' | 'R' | 'L' | 'B')][] = [
    ['U', 'R'],
    ['U', 'L'],
    ['U', 'B'],
    ['R', 'L'],
    ['R', 'B'],
    ['L', 'B'],
  ];
  const edgeId = new Map<string, number>();
  edgePairs.forEach(([a, b], i) => edgeId.set([a, b].sort().join(''), 8 + i));
  const pieceKinds: Record<number, PieceKind> = {};
  VORDER.forEach((v) => {
    pieceKinds[cornerId[v]] = 'corner';
    pieceKinds[tipId[v]] = 'tip';
  });
  edgePairs.forEach((_, i) => (pieceKinds[8 + i] = 'edge'));

  const stickers: StickerInput[] = [];
  for (const fd of FACE_DEFS) {
    const fname = fd.name;
    const face = faces.find((f) => f.name === fname)!;
    const ordered = vertexByFace[fname];
    const localOf = (v3: Vec3): Vec2 => {
      const d = sub(v3, face.origin);
      return [dot(d, face.u), dot(d, face.v)];
    };
    const poly2 = ordered.map((n) => localOf(V[n]));
    const seeds: Vec2[] = [];
    const meta: { kind: 'tip' | 'corner' | 'edge'; key: string; pid: number; cubie: Vec3 }[] = [];
    // Tip & corner seeds for each vertex of this face.
    const centroid2: Vec2 = polyCentroid(poly2);
    for (const n of ordered) {
      const p = localOf(V[n]);
      const tipPos: Vec2 = [p[0] + (centroid2[0] - p[0]) * 0.17, p[1] + (centroid2[1] - p[1]) * 0.17];
      const corPos: Vec2 = [p[0] + (centroid2[0] - p[0]) * 0.5, p[1] + (centroid2[1] - p[1]) * 0.5];
      seeds.push(tipPos);
      meta.push({ kind: 'tip', key: n, pid: tipId[n], cubie: V[n] });
      seeds.push(corPos);
      meta.push({ kind: 'corner', key: n, pid: cornerId[n], cubie: V[n] });
    }
    // Edge seeds: midpoint of each face edge pulled slightly toward the face centre.
    const edges: [('U' | 'R' | 'L' | 'B'), ('U' | 'R' | 'L' | 'B')][] = [
      [ordered[0], ordered[1]],
      [ordered[1], ordered[2]],
      [ordered[2], ordered[0]],
    ];
    for (const [a, b] of edges) {
      const mid = scale(add(V[a], V[b]), 0.5);
      const p3 = add(mid, scale(sub(face.origin, mid), 0.12));
      const p = localOf(p3);
      seeds.push([p[0] + (centroid2[0] - p[0]) * 0.08, p[1] + (centroid2[1] - p[1]) * 0.08]);
      meta.push({ kind: 'edge', key: [a, b].sort().join(''), pid: edgeId.get([a, b].sort().join(''))!, cubie: mid });
    }
    const cells = voronoiInPoly(poly2, seeds);
    cells.forEach((cell, i) => {
      const c = polyCentroid(cell);
      const shrunk = shrinkPoly(cell, 0.86, c);
      stickers.push({
        face: fname,
        color: FACE_COLOR[fname],
        poly: shrunk,
        piece: meta[i].pid,
        cubie: meta[i].cubie,
      });
    });
    void fname;
  }

  // ----- Moves -----
  // Layer membership from geometric position before computing sticker centres:
  // corners/edges belong to a vertex layer when dot(pos, vertexDir) is large.
  // We rebuild sticker geometry from ids by checking indirection after createPuzzle? Simpler:
  // classify by solved sticker 3D center (computed from face-local poly) below.
  const stickerPos = (st: StickerInput): Vec3 => {
    const f = faces.find((ff) => ff.name === st.face)!;
    const c = polyCentroid(st.poly);
    return add(f.origin, add(scale(f.u, c[0]), scale(f.v, c[1])));
  };
  const stickerPositions = stickers.map(stickerPos);
  const moves: MoveSpec[] = [];
  for (const vn of VORDER) {
    const v = V[vn];
    const axis = norm(v);
    const axisVertices = VORDER.map((n) => n);
    void axisVertices;
    for (let amt = 1; amt <= 2; amt++) {
      moves.push({
        name: amt === 1 ? vn : `${vn}'`,
        base: vn,
        family: vn,
        amount: amt,
        order: 3,
        axis,
        angle: (-amt * 2 * Math.PI) / 3,
        affected: (i) => {
          const pid = stickers[i].piece;
          if (pid >= 8) {
            // edge: incident to vertex vn?
            const pair = edgePairs[pid - 8];
            return pair[0] === vn || pair[1] === vn;
          }
          return pid === cornerId[vn];
        },
      });
      moves.push({
        name: amt === 1 ? vn.toLowerCase() : `${vn.toLowerCase()}'`,
        base: vn.toLowerCase(),
        family: vn.toLowerCase(),
        amount: amt,
        order: 3,
        axis,
        angle: (-amt * 2 * Math.PI) / 3,
        affected: (i) => stickers[i].piece === tipId[vn],
      });
    }
  }
  void stickerPositions;

  const { outlines, placements } = unfoldNet(faces, faceVerts3D);
  const emptyStickers = computeStickerGeometry(faces, []);
  void emptyStickers;

  const input: PuzzleInput = {
    id: 'pyraminx',
    name: 'Pyraminx',
    shortName: 'Pyraminx',
    family: 'tetra',
    size: 3,
    description:
      'The classic tetrahedral twisty puzzle: 4 corners, 4 independent tips and 6 edges. Big moves (U, R, L, B) turn one corner layer 120°; lowercase moves spin only the tip.',
    colors: PYRA_COLORS.map((c, i) => ({ ...c, key: ['D', 'R', 'F', 'U', 'L', 'B'][i] })),
    faces,
    stickers,
    pieceKinds,
    moves,
    net: { width: 0, height: 0, faces: [], stickers: [] },
    body: { shape: 'tetrahedron', size: 1.22 },
    cameraDir: [0.45, 0.55, 1.65],
    cameraDistance: 5.4,
    meta: {
      scrambleMoves: ['U', "U'", 'R', "R'", 'L', "L'", 'B', "B'"],
      vertices: V,
      faceVertices: vertexByFace,
      edgePairs,
      tips: ['u', "u'", 'r', "r'", 'l', "l'", 'b', "b'"],
    },
  };
  const def = createPuzzle(input);
  const net = buildNet(def.faces, def.stickers, outlines, placements);
  def.net = net;
  return def;
}
