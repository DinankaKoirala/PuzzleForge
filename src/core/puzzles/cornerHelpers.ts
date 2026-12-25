import { ensureCCW, polyCentroid, shrinkPoly, type Vec2 } from '../geom';
import { CUBE_AXES, CUBE_COLORS, CUBE_FACE_ORDER, type CubeFace } from './cube';
import { makeFace } from './builder';
import type { FaceDef } from './types';

/** Clip a convex polygon against the half-plane a*x + b*y <= c. */
function clipHalfPlane(poly: Vec2[], a: number, b: number, c: number): Vec2[] {
  if (poly.length === 0) return poly;
  const out: Vec2[] = [];
  const side = (p: Vec2) => a * p[0] + b * p[1] - c;
  for (let i = 0; i < poly.length; i++) {
    const cur = poly[i];
    const prev = poly[(i + poly.length - 1) % poly.length];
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
}

/** Voronoi cells of seeds inside a convex polygon (half-plane clipping). */
export function voronoiCells(poly: Vec2[], seeds: Vec2[]): Vec2[][] {
  const out: Vec2[][] = [];
  for (let i = 0; i < seeds.length; i++) {
    let cell = ensureCCW(poly);
    const s = seeds[i];
    for (let j = 0; j < seeds.length && cell.length > 2; j++) {
      if (i === j) continue;
      const t = seeds[j];
      // keep points p with |p-s|^2 <= |p-t|^2  <=>  2 p·(t-s) <= |t|^2 - |s|^2
      const a = 2 * (t[0] - s[0]);
      const b = 2 * (t[1] - s[1]);
      const c = t[0] * t[0] + t[1] * t[1] - s[0] * s[0] - s[1] * s[1];
      cell = clipHalfPlane(cell, a, b, c);
    }
    out.push(cell);
  }
  return out;
}

/** Cube faces for corner-turning puzzles: cube spans [-0.5, 0.5]^3, faces at 0.5. */
export function unitCubeFaces(): Record<CubeFace, FaceDef> {
  const res = {} as Record<CubeFace, FaceDef>;
  CUBE_FACE_ORDER.forEach((fn, i) => {
    const a = CUBE_AXES[fn];
    res[fn] = makeFace(fn, a.normal, a.u, a.v, [a.normal[0] * 0.5, a.normal[1] * 0.5, a.normal[2] * 0.5], i);
  });
  return res;
}

export function cubeCornerName(v: [number, number, number]): string {
  return `${v[1] > 0 ? 'U' : 'D'}${v[2] > 0 ? 'F' : 'B'}${v[0] > 0 ? 'R' : 'L'}`;
}

export function faceNameForNormal(n: [number, number, number]): CubeFace {
  for (const f of CUBE_FACE_ORDER) {
    const ax = CUBE_AXES[f];
    if (ax.normal[0] === n[0] && ax.normal[1] === n[1] && ax.normal[2] === n[2]) return f;
  }
  throw new Error('No face for normal');
}

const UNIT_SQUARE: Vec2[] = [
  [-0.5, -0.5],
  [0.5, -0.5],
  [0.5, 0.5],
  [-0.5, 0.5],
];

export function buildFaceCells(
  face: FaceDef,
  seeds: Vec2[],
  gapShrink: number,
): { poly: Vec2[]; seed: Vec2 }[] {
  void face;
  const cells = voronoiCells(UNIT_SQUARE, seeds);
  return cells.map((cell, i) => {
    const c = polyCentroid(cell);
    return { poly: shrinkPoly(cell, gapShrink, c), seed: seeds[i] };
  });
}

/** Face-local 2D coordinate of a cube vertex direction (components ±1) on the given face. */
export function faceLocalOfCubeVertex(face: FaceDef, v: [number, number, number]): Vec2 {
  // face is at origin (0.5 * n); vertex v (unit cube direction) relative to face center:
  const dx = v[0] * 0.5 - face.origin[0];
  const dy = v[1] * 0.5 - face.origin[1];
  const dz = v[2] * 0.5 - face.origin[2];
  return [dx * face.u[0] + dy * face.u[1] + dz * face.u[2], dx * face.v[0] + dy * face.v[1] + dz * face.v[2]];
}

export function faceLocalOfEdgeMid(face: FaceDef, e: [number, number, number]): Vec2 {
  // edge midpoint vector e has two components ±1 and one 0 (scaled by 0.5 → cube coords)
  const dx = e[0] * 0.5 - face.origin[0];
  const dy = e[1] * 0.5 - face.origin[1];
  const dz = e[2] * 0.5 - face.origin[2];
  return [dx * face.u[0] + dy * face.u[1] + dz * face.u[2], dx * face.v[0] + dy * face.v[1] + dz * face.v[2]];
}

export function edgeMid2D(face: FaceDef, v: Vec2): [number, number, number] {
  // inverse of faceLocalOfEdgeMid: 3D point = origin + u*x + v*y, doubled
  const x = face.origin[0] + face.u[0] * v[0] + face.v[0] * v[1];
  const y = face.origin[1] + face.u[1] * v[0] + face.v[1] * v[1];
  const z = face.origin[2] + face.u[2] * v[0] + face.v[2] * v[1];
  return [Math.round(x * 2), Math.round(y * 2), Math.round(z * 2)];
}

export { CUBE_COLORS, CUBE_FACE_ORDER };
