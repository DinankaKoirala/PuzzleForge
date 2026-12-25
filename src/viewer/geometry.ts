/**
 * Three.js geometry builders for the 3D viewer.
 *
 * Sticker meshes are baked in puzzle space (the puzzle is centred on the origin),
 * so a move animation is simply a rigid rotation of a group around the puzzle
 * centre by the move's axis/angle.
 *
 * Bodies never use a single solid core at the sticker surface: any core that fills
 * the layer volume would swallow the moving stickers as soon as a layer turns
 * (a rotating face-centre sticker at radius 1.5 dips inside a static 1.5-half cube
 * as soon as the layer is halfway through a 45° turn). Instead every sticker gets
 * its own dark extruded plastic backing tile with exactly the sticker's footprint,
 * tucked just below the sticker surface. The tile is hidden behind its sticker and
 * adds no dark border; it moves with the sticker in the animated group so layers
 * keep a solid backing while they turn. The only static body mesh is a small dark
 * inner polyhedron well inside the puzzle's inradius: every move rotates about the
 * centre, so stickers keep their distance from the centre and can never be hidden
 * behind it; it simply backs the turning seams.
 */
import * as THREE from 'three';
import type { FaceDef, PuzzleDef } from '../core/puzzles/types';
import type { Vec2 } from '../core/geom';

const STICKER_LIFT = 0.012;
/** Front face of the dark backing tiles, just below the raised sticker plane. */
const TILE_FRONT = 0.004;
const stickerCache = new WeakMap<PuzzleDef, THREE.BufferGeometry[]>();
const tileCache = new WeakMap<PuzzleDef, THREE.BufferGeometry[]>();
const bodyCache = new WeakMap<PuzzleDef, THREE.BufferGeometry[]>();

function signedArea(poly: Vec2[]): number {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

/** Face-local 2D point `p` lifted `z` units along the face normal. */
function facePoint(f: FaceDef, p: Vec2, z: number): [number, number, number] {
  return [
    f.origin[0] + f.u[0] * p[0] + f.v[0] * p[1] + f.normal[0] * z,
    f.origin[1] + f.u[1] * p[0] + f.v[1] * p[1] + f.normal[1] * z,
    f.origin[2] + f.u[2] * p[0] + f.v[2] * p[1] + f.normal[2] * z,
  ];
}

export function getStickerGeometries(puzzle: PuzzleDef): THREE.BufferGeometry[] {
  const hit = stickerCache.get(puzzle);
  if (hit) return hit;
  const faceMap = new Map(puzzle.faces.map((f) => [f.name, f]));
  const out = puzzle.stickers.map((st) => {
    const f = faceMap.get(st.face);
    if (!f) throw new Error(`Sticker references unknown face ${st.face}`);
    const poly = signedArea(st.poly) < 0 ? [...st.poly].reverse() : st.poly;
    const positions: number[] = [];
    const normals: number[] = [];
    const p0 = facePoint(f, poly[0], STICKER_LIFT);
    for (let i = 1; i < poly.length - 1; i++) {
      const a = p0;
      const b = facePoint(f, poly[i], STICKER_LIFT);
      const c = facePoint(f, poly[i + 1], STICKER_LIFT);
      positions.push(...a, ...b, ...c);
      normals.push(...f.normal, ...f.normal, ...f.normal);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.computeBoundingSphere();
    return geo;
  });
  stickerCache.set(puzzle, out);
  return out;
}

/**
 * One dark plastic backing tile for a sticker: exactly the sticker footprint,
 * extruded inward along the face normal. Keeping the footprint identical (rather
 * than expanding it) is what avoids a dark rim around every sticker.
 */
function buildStickerTile(f: FaceDef, rawPoly: Vec2[]): THREE.BufferGeometry {
  const ring = signedArea(rawPoly) < 0 ? [...rawPoly].reverse() : rawPoly;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [x, y] of ring) {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  const minDim = Math.max(1e-6, Math.min(maxX - minX, maxY - minY));
  const depth = Math.max(0.035, Math.min(0.12, minDim * 0.24));
  const front = ring.map((p) => facePoint(f, p, TILE_FRONT));
  const back = ring.map((p) => facePoint(f, p, TILE_FRONT - depth));

  const positions: number[] = [];
  const tri = (a: number[], b: number[], c: number[]) => positions.push(...a, ...b, ...c);
  // Front fan (ring is CCW in face coordinates, so the top faces +normal).
  for (let i = 1; i < ring.length - 1; i++) tri(front[0], front[i], front[i + 1]);
  // Sides and bottom.
  for (let i = 0; i < ring.length; i++) {
    const j = (i + 1) % ring.length;
    tri(front[i], back[i], back[j]);
    tri(front[i], back[j], front[j]);
    tri(back[0], back[j], back[i]);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/** Per-sticker backing tiles, aligned with `puzzle.stickers`, for every puzzle. */
export function getStickerTileGeometries(puzzle: PuzzleDef): THREE.BufferGeometry[] {
  const hit = tileCache.get(puzzle);
  if (hit) return hit;
  const faceMap = new Map(puzzle.faces.map((f) => [f.name, f]));
  const out = puzzle.stickers.map((st) => {
    const f = faceMap.get(st.face);
    if (!f) throw new Error(`Sticker references unknown face ${st.face}`);
    return buildStickerTile(f, st.poly);
  });
  tileCache.set(puzzle, out);
  return out;
}

/** Distance from the puzzle centre to the face planes (inradius) of a polyhedron. */
function puzzleInradius(puzzle: PuzzleDef): number {
  let r = Infinity;
  for (const f of puzzle.faces) {
    const d = f.normal[0] * f.origin[0] + f.normal[1] * f.origin[1] + f.normal[2] * f.origin[2];
    if (Number.isFinite(d) && d > 0) r = Math.min(r, d);
  }
  return Number.isFinite(r) ? r : 1;
}

/**
 * Static core mesh: a small dark inner polyhedron well inside the inradius. It
 * hides the page background behind the seams while layers turn. Every move
 * rotates about the puzzle centre, so stickers keep their distance from the
 * centre and never dip behind this core.
 */
export function getBodyGeometries(puzzle: PuzzleDef): THREE.BufferGeometry[] {
  const hit = bodyCache.get(puzzle);
  if (hit) return hit;
  const out = [new THREE.IcosahedronGeometry(puzzleInradius(puzzle) * 0.86, 2)];
  bodyCache.set(puzzle, out);
  return out;
}

/** Dispose helper used on hot-reload / puzzle switch (geometries are cached per puzzle). */
export function disposePuzzleGeometry(puzzle: PuzzleDef): void {
  const sg = stickerCache.get(puzzle);
  if (sg) {
    sg.forEach((g) => g.dispose());
    stickerCache.delete(puzzle);
  }
  const tg = tileCache.get(puzzle);
  if (tg) {
    tg.forEach((g) => g.dispose());
    tileCache.delete(puzzle);
  }
  const bg = bodyCache.get(puzzle);
  if (bg) {
    bg.forEach((g) => g.dispose());
    bodyCache.delete(puzzle);
  }
}
