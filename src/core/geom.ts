/** Small, allocation-light 3D/2D geometry helpers shared by every puzzle definition. */

export type Vec3 = [number, number, number];
export type Vec2 = [number, number];
export type Mat3 = [Vec3, Vec3, Vec3];

export const DEG = Math.PI / 180;

export const v3 = (x: number, y: number, z: number): Vec3 => [x, y, z];
export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const len = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
export const norm = (a: Vec3): Vec3 => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
export const dist = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
export const eq3 = (a: Vec3, b: Vec3, eps = 1e-4): boolean =>
  Math.abs(a[0] - b[0]) < eps && Math.abs(a[1] - b[1]) < eps && Math.abs(a[2] - b[2]) < eps;
export const lerp3 = (a: Vec3, b: Vec3, t: number): Vec3 => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];
/** Rounds tiny floating noise so keys stay stable. */
export const clean = (a: Vec3): Vec3 => {
  const f = (x: number) => (Math.abs(x) < 1e-9 ? 0 : Math.round(x * 1e6) / 1e6);
  return [f(a[0]), f(a[1]), f(a[2])];
};

/** Rodrigues rotation of v around unit axis k by angle (right-hand rule). */
export function rotAxis(v: Vec3, axis: Vec3, angle: number): Vec3 {
  const k = norm(axis);
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const kv = cross(k, v);
  const kdv = dot(k, v);
  return [
    v[0] * c + kv[0] * s + k[0] * kdv * (1 - c),
    v[1] * c + kv[1] * s + k[1] * kdv * (1 - c),
    v[2] * c + kv[2] * s + k[2] * kdv * (1 - c),
  ];
}

/** Rotation matrix (column-major basis vectors) around axis. */
export function rotMat(axis: Vec3, angle: number): Mat3 {
  const k = norm(axis);
  return [
    rotAxis([1, 0, 0], k, angle),
    rotAxis([0, 1, 0], k, angle),
    rotAxis([0, 0, 1], k, angle),
  ];
}

export function applyMat(m: Mat3, v: Vec3): Vec3 {
  return [
    m[0][0] * v[0] + m[1][0] * v[1] + m[2][0] * v[2],
    m[0][1] * v[0] + m[1][1] * v[1] + m[2][1] * v[2],
    m[0][2] * v[0] + m[1][2] * v[1] + m[2][2] * v[2],
  ];
}

/** Orthonormal frame (u, v, n) with u × v = n from a normal. */
export function frameFromNormal(n: Vec3): { u: Vec3; v: Vec3; n: Vec3 } {
  const nn = norm(n);
  const ref: Vec3 = Math.abs(nn[1]) > 0.9 ? [0, 0, 1] : [0, 1, 0];
  const u = norm(cross(ref, nn));
  const v = cross(nn, u);
  return { u, v, n: nn };
}

// ---------------------------------------------------------------------------
// 2D polygon helpers (face-local coordinates)
// ---------------------------------------------------------------------------

export function regularPolygon(sides: number, radius: number, rotation = -Math.PI / 2): Vec2[] {
  const out: Vec2[] = [];
  for (let i = 0; i < sides; i++) {
    const a = rotation + (i * 2 * Math.PI) / sides;
    out.push([Math.cos(a) * radius, Math.sin(a) * radius]);
  }
  return out;
}

export function rectPoly(w: number, h: number, cx = 0, cy = 0): Vec2[] {
  return [
    [cx - w / 2, cy - h / 2],
    [cx + w / 2, cy - h / 2],
    [cx + w / 2, cy + h / 2],
    [cx - w / 2, cy + h / 2],
  ];
}

export function polyCentroid(poly: Vec2[]): Vec2 {
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x0, y0] = poly[i];
    const [x1, y1] = poly[(i + 1) % poly.length];
    const f = x0 * y1 - x1 * y0;
    a += f;
    cx += (x0 + x1) * f;
    cy += (y0 + y1) * f;
  }
  if (Math.abs(a) < 1e-12) {
    // degenerate: fall back to average
    const l = poly.length;
    return [poly.reduce((s, p) => s + p[0], 0) / l, poly.reduce((s, p) => s + p[1], 0) / l];
  }
  a *= 0.5;
  return [cx / (6 * a), cy / (6 * a)];
}

export function polyArea(poly: Vec2[]): number {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x0, y0] = poly[i];
    const [x1, y1] = poly[(i + 1) % poly.length];
    a += x0 * y1 - x1 * y0;
  }
  return a / 2;
}

/** Ensure counter-clockwise winding. */
export function ensureCCW(poly: Vec2[]): Vec2[] {
  return polyArea(poly) < 0 ? [...poly].reverse() : poly;
}

/** Scale a convex polygon about its centroid by factor (for gaps between stickers). */
export function shrinkPoly(poly: Vec2[], factor: number, pivot?: Vec2): Vec2[] {
  const [cx, cy] = pivot ?? polyCentroid(poly);
  return poly.map(([x, y]) => [cx + (x - cx) * factor, cy + (y - cy) * factor] as Vec2);
}

/** Intersection of two convex polygons (Sutherland–Hodgman, CCW clipping polygon). */
export function convexClip(subject: Vec2[], clip: Vec2[]): Vec2[] {
  let output = ensureCCW(subject);
  const c = ensureCCW(clip);
  for (let i = 0; i < c.length && output.length; i++) {
    const a = c[i];
    const b = c[(i + 1) % c.length];
    const input = output;
    output = [];
    const inside = (p: Vec2) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) >= -1e-12;
    const intersect = (p: Vec2, q: Vec2): Vec2 => {
      const a1 = b[1] - a[1];
      const b1 = a[0] - b[0];
      const c1 = a1 * a[0] + b1 * a[1];
      const a2 = q[1] - p[1];
      const b2 = p[0] - q[0];
      const c2 = a2 * p[0] + b2 * p[1];
      const det = a1 * b2 - a2 * b1;
      if (Math.abs(det) < 1e-14) return [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
      return [(b2 * c1 - b1 * c2) / det, (a1 * c2 - a2 * c1) / det];
    };
    for (let j = 0; j < input.length; j++) {
      const cur = input[j];
      const prev = input[(j - 1 + input.length) % input.length];
      const curIn = inside(cur);
      const prevIn = inside(prev);
      if (curIn) {
        if (!prevIn) output.push(intersect(prev, cur));
        output.push(cur);
      } else if (prevIn) {
        output.push(intersect(prev, cur));
      }
    }
  }
  return output;
}

export function dedupePoly(poly: Vec2[], eps = 1e-5): Vec2[] {
  const out: Vec2[] = [];
  for (const p of poly) {
    if (!out.some((q) => Math.abs(q[0] - p[0]) < eps && Math.abs(q[1] - p[1]) < eps)) out.push(p);
  }
  return out;
}

export function clamp(x: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, x));
}
