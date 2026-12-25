import { rotAxis, type Vec3 } from '../geom';
import type { StickerDef } from './types';

/** perm[src] = dst for rotating the whole puzzle around `axis` by `angle`. */
export function rotationStickerPerm(stickers: StickerDef[], axis: Vec3, angle: number): Int32Array {
  const n = stickers.length;
  const perm = new Int32Array(n).fill(-1);
  for (let i = 0; i < n; i++) {
    const s = stickers[i];
    const rp = rotAxis(s.pos, axis, angle);
    const rn = rotAxis(s.normal, axis, angle);
    let found = -1;
    for (let j = 0; j < n; j++) {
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
    if (found < 0) throw new Error(`Rotation has no destination for sticker ${i}`);
    perm[i] = found;
  }
  return perm;
}

/** Inverse of a permutation given as perm[src] = dst. */
export function invertPerm(perm: Int32Array): Int32Array {
  const inv = new Int32Array(perm.length);
  for (let i = 0; i < perm.length; i++) inv[perm[i]] = i;
  return inv;
}

/** Compose rotations: result[src] = b[a[src]]. */
export function composePerm(a: Int32Array, b: Int32Array): Int32Array {
  const r = new Int32Array(a.length);
  for (let i = 0; i < a.length; i++) r[i] = b[a[i]];
  return r;
}

/**
 * Conjugate a move permutation by a frame relabelling P (perm[src]=dst):
 * move' = P⁻¹ ∘ move ∘ P as a permutation (i.e. rotate frame, do the move, rotate back).
 */
export function conjugatePerm(move: Int32Array, frame: Int32Array): Int32Array {
  const pinv = invertPerm(frame);
  const minv = invertPerm(move);
  const out = new Int32Array(move.length);
  for (let c = 0; c < move.length; c++) out[pinv[minv[c]]] = c;
  return out;
}

export function permEquals(a: Int32Array, b: Int32Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** All 24 rotational symmetries of the cube as sticker permutations (identity first). */
export function cubeRotations24(stickers: StickerDef[]): Int32Array[] {
  const seen = new Map<string, Int32Array>();
  const key = (p: Int32Array) => p.join(',');
  const id = new Int32Array(stickers.length).map((_, i) => i);
  const gens = [rotationStickerPerm(stickers, [1, 0, 0], -Math.PI / 2), rotationStickerPerm(stickers, [0, 1, 0], -Math.PI / 2)];
  const queue: Int32Array[] = [id];
  seen.set(key(id), id);
  while (queue.length) {
    const cur = queue.shift()!;
    for (const g of gens) {
      const nxt = composePerm(cur, g);
      const k = key(nxt);
      if (!seen.has(k)) {
        seen.set(k, nxt);
        queue.push(nxt);
      }
    }
  }
  return [...seen.values()];
}
