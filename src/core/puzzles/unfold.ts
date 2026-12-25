import { dot, sub, type Vec2, type Vec3 } from '../geom';
import type { FaceDef } from './types';

const vkey = (v: Vec3) => v.map((x) => Math.round(x * 1e4)).join(',');

function edgeKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

/**
 * Unfold convex polyhedron faces into a flat net.
 * `faceVerts` maps face name → 3D vertices in CCW order as seen from outside the solid.
 * Returns `outlines` (face-local 2D polygons) and `placements` for `buildNet`.
 */
export function unfoldNet(
  faces: FaceDef[],
  faceVerts: Record<string, Vec3[]>,
): {
  outlines: Record<string, Vec2[]>;
  placements: Record<string, { x: number; y: number; rot: number; scale: number }>;
} {
  const local: Record<string, Vec2[]> = {};
  const keys: Record<string, string[]> = {};
  const edgeFaces = new Map<string, string[]>();
  for (const f of faces) {
    const vs = faceVerts[f.name];
    if (!vs) throw new Error(`unfoldNet: no vertices for face ${f.name}`);
    local[f.name] = vs.map((V) => {
      const d = sub(V, f.origin);
      return [dot(d, f.u), dot(d, f.v)] as Vec2;
    });
    keys[f.name] = vs.map(vkey);
    for (let i = 0; i < vs.length; i++) {
      const ek = edgeKey(keys[f.name][i], keys[f.name][(i + 1) % vs.length]);
      if (!edgeFaces.has(ek)) edgeFaces.set(ek, []);
      edgeFaces.get(ek)!.push(f.name);
    }
  }
  // adjacency
  const adj: Record<string, { other: string; a: string; b: string }[]> = {};
  for (const f of faces) adj[f.name] = [];
  for (const [ek, fs] of edgeFaces) {
    if (fs.length !== 2) continue;
    const [a, b] = ek.split('|');
    adj[fs[0]].push({ other: fs[1], a, b });
    adj[fs[1]].push({ other: fs[0], a, b });
  }
  // BFS placement: output2D (x right, y down) per face per world vertex.
  const placed: Record<string, Record<string, Vec2>> = {};
  const placements: Record<string, { x: number; y: number; rot: number; scale: number }> = {};
  const first = faces[0];
  const startMap: Record<string, Vec2> = {};
  keys[first.name].forEach((k, i) => {
    // identity transform (rot 0, x 0, y 0): output = (lx, -ly)
    startMap[k] = [local[first.name][i][0], -local[first.name][i][1]];
  });
  placed[first.name] = startMap;
  placements[first.name] = { x: 0, y: 0, rot: 0, scale: 1 };
  const queue = [first.name];
  while (queue.length) {
    const name = queue.shift()!;
    for (const nb of adj[name]) {
      if (placed[nb.other]) continue;
      const A = placed[name][nb.a];
      const B = placed[name][nb.b];
      if (!A || !B) continue;
      const fi = faces.findIndex((f) => f.name === nb.other);
      const f = faces[fi];
      const ia = keys[f.name].indexOf(nb.a);
      const ib = keys[f.name].indexOf(nb.b);
      if (ia < 0 || ib < 0) throw new Error('unfoldNet: shared edge vertices not found');
      const a = local[f.name][ia];
      const b = local[f.name][ib];
      // Solve output = (x + rx, y - ry) with r = rot(theta) mapping a→A, b→B.
      const dax = b[0] - a[0];
      const day = b[1] - a[1];
      const doutx = B[0] - A[0];
      const douty = -(B[1] - A[1]);
      const theta = Math.atan2(douty, doutx) - Math.atan2(day, dax);
      const c = Math.cos(theta);
      const s = Math.sin(theta);
      const rix = a[0] * c - a[1] * s;
      const riy = a[0] * s + a[1] * c;
      const px = A[0] - rix;
      const py = A[1] + riy;
      placements[nb.other] = { x: px, y: py, rot: theta, scale: 1 };
      const map: Record<string, Vec2> = {};
      keys[f.name].forEach((k, i) => {
        const [lx, ly] = local[f.name][i];
        const rx = lx * c - ly * s;
        const ry = lx * s + ly * c;
        map[k] = [px + rx, py - ry];
      });
      placed[nb.other] = map;
      queue.push(nb.other);
    }
  }
  for (const f of faces) {
    if (!placements[f.name]) throw new Error(`unfoldNet: face ${f.name} is disconnected from the net`);
  }
  const outlines: Record<string, Vec2[]> = {};
  for (const f of faces) outlines[f.name] = local[f.name];
  return { outlines, placements };
}
