/**
 * Webcam / photo scanner engine.
 *
 * Face templates are derived from each puzzle face's actual sticker geometry, so
 * square NxN grids, Pyraminx triangles, Kilominx pentagons and every other face
 * layout all get an overlay that matches the physical face outline. Classification
 * runs in CIELAB with CIEDE2000, white-balance calibration, glare-aware patch
 * sampling (trimmed mean, clipped-pixel detection) and Lab k-means refinement.
 * Stickers that are not clearly classified are always marked uncertain so the UI
 * can demand manual confirmation instead of silently accepting them.
 */
import type { PuzzleDef } from '../core/puzzles/types';
import type { RGB, Lab } from './color';
import { applyGains, classifyLab, deltaE2000, hexToRgb, kmeansLab, paletteLab, rgbToLab, whiteBalanceGains, UNCERTAIN_CONFIDENCE } from './color';

export type ScanPoint = {
  sticker: number;
  /** Normalised position inside the guide box (0..1, x right, y down). */
  nx: number;
  ny: number;
  /** Face-local sticker centre (for debugging / labels). */
  local: [number, number];
};

export type FaceTemplate = {
  face: string;
  label: string;
  /** Guide outline (face convex hull) in normalised guide coordinates (0..1). */
  hull: [number, number][];
  points: ScanPoint[];
  /** Approximate shape label for UI hints. */
  shape: string;
};

export type ScanGuide = { x: number; y: number; size: number };

const templateCache = new WeakMap<PuzzleDef, FaceTemplate[]>();

function convexHull(points: [number, number][]): [number, number][] {
  const pts = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (pts.length <= 2) return pts;
  const cross = (o: [number, number], a: [number, number], b: [number, number]) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: [number, number][] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 1e-9) lower.pop();
    lower.push(p);
  }
  const upper: [number, number][] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 1e-9) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

function centroid(poly: [number, number][]): [number, number] {
  let cx = 0;
  let cy = 0;
  for (const [x, y] of poly) {
    cx += x;
    cy += y;
  }
  return [cx / poly.length, cy / poly.length];
}

/** Build (and cache) a scanner template for every face of the puzzle. */
export function getFaceTemplates(puzzle: PuzzleDef): FaceTemplate[] {
  const hit = templateCache.get(puzzle);
  if (hit) return hit;
  const templates: FaceTemplate[] = [];
  for (const f of puzzle.faces) {
    const stickerIdxs = puzzle.stickers.map((s, i) => ({ s, i })).filter(({ s }) => s.face === f.name);
    if (!stickerIdxs.length) continue;
    const allVerts: [number, number][] = [];
    for (const { s } of stickerIdxs) for (const [x, y] of s.poly) allVerts.push([x, y]);
    const hull = convexHull(allVerts);
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const [x, y] of hull) {
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
    const w = Math.max(1e-6, maxX - minX);
    const h = Math.max(1e-6, maxY - minY);
    // Face-local +y points "up" on the face; image / guide y grows downward, so flip y.
    const norm = (x: number, y: number): [number, number] => [(x - minX) / w, (maxY - y) / h];
    const points: ScanPoint[] = stickerIdxs.map(({ s, i }) => {
      const c = centroid(s.poly as [number, number][]);
      const [nx, ny] = norm(c[0], c[1]);
      return { sticker: i, nx, ny, local: c };
    });
    const hn = hull.map(([x, y]) => norm(x, y));
    // Shape hint from hull vertex count and point count.
    const isGrid = stickerIdxs.length >= 8 && isSquareish(hn);
    const shape = isGrid ? 'square grid' : hn.length === 3 ? 'triangle' : hn.length === 5 ? 'pentagon' : `${hn.length}-gon`;
    templates.push({
      face: f.name,
      label: f.name,
      hull: hn,
      points,
      shape,
    });
  }
  templateCache.set(puzzle, templates);
  return templates;
}

function isSquareish(hull: [number, number][]): boolean {
  if (hull.length !== 4) return false;
  // A square aligned to the axes has all corners near the bounding box corners.
  const corners = hull.filter(([x, y]) => (x < 0.02 || x > 0.98) && (y < 0.02 || y > 0.98));
  return corners.length === 4;
}

/** Template pixel position in canvas coordinates for a guide rectangle. */
export function templatePointPx(guide: { x: number; y: number; w: number; h: number }, p: { nx: number; ny: number }): [number, number] {
  return [guide.x + p.nx * guide.w, guide.y + p.ny * guide.h];
}

export type RawSample = {
  sticker: number;
  face: string;
  rgb: RGB;
  /** Fraction of patch pixels that were clipped (possible specular glare). */
  glare: number;
  /** Luminance spread of the patch (0..255 scale) – high values mean mixed colours / bad alignment. */
  spread: number;
  nx: number;
  ny: number;
};

function channel(v: number): number {
  return Math.max(0, Math.min(255, v));
}

/**
 * Glare- and shadow-resistant patch sample: average the middle 60% of pixels by
 * luminance after discarding clipped highlights. Returns RGB plus glare/spread hints.
 */
export function samplePatchRgb(img: ImageData, cx: number, cy: number, radius: number): { rgb: RGB; glare: number; spread: number } {
  const r = Math.max(1.5, radius);
  const x0 = Math.max(0, Math.floor(cx - r));
  const x1 = Math.min(img.width - 1, Math.ceil(cx + r));
  const y0 = Math.max(0, Math.floor(cy - r));
  const y1 = Math.min(img.height - 1, Math.ceil(cy + r));
  const data = img.data;
  const px: { l: number; r: number; g: number; b: number }[] = [];
  let clipped = 0;
  const r2 = r * r;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = x - cx;
      const dy = y - cy;
      if (dx * dx + dy * dy > r2) continue;
      const i = (y * img.width + x) * 4;
      const R = data[i];
      const G = data[i + 1];
      const B = data[i + 2];
      if (R >= 246 || G >= 246 || B >= 246) clipped++;
      px.push({ l: 0.2126 * R + 0.7152 * G + 0.0722 * B, r: R, g: G, b: B });
    }
  }
  if (!px.length) return { rgb: [128, 128, 128], glare: 1, spread: 0 };
  px.sort((a, b) => a.l - b.l);
  const lo = Math.floor(px.length * 0.2);
  const hi = Math.max(lo + 1, Math.ceil(px.length * 0.8));
  let sr = 0;
  let sg = 0;
  let sb = 0;
  let n = 0;
  for (let i = lo; i < hi && i < px.length; i++) {
    sr += px[i].r;
    sg += px[i].g;
    sb += px[i].b;
    n++;
  }
  const rgb: RGB = [sr / n, sg / n, sb / n];
  // Spread = std-dev of luminance across the whole patch.
  const meanL = px.reduce((s, p) => s + p.l, 0) / px.length;
  const varL = px.reduce((s, p) => s + (p.l - meanL) * (p.l - meanL), 0) / px.length;
  const std = Math.sqrt(varL);
  return {
    rgb,
    glare: clipped / px.length,
    spread: Math.min(255, (std / Math.max(12, meanL)) * 255),
  };
}

/** Sample all template points of a face from an image, given the guide rectangle in that image. */
export function sampleFaceFromImage(
  puzzle: PuzzleDef,
  face: string,
  img: ImageData,
  guide: ScanGuide,
): RawSample[] {
  const tpl = getFaceTemplates(puzzle).find((t) => t.face === face);
  if (!tpl) throw new Error(`No scanner template for face ${face}`);
  const g = { x: guide.x, y: guide.y, w: guide.size, h: guide.size };
  // Patch radius: a bit over a quarter of the smallest gap between sample points.
  let minD = Infinity;
  const pxPts = tpl.points.map((p) => templatePointPx(g, p));
  for (let i = 0; i < pxPts.length; i++) {
    for (let j = i + 1; j < pxPts.length; j++) {
      const d = Math.hypot(pxPts[i][0] - pxPts[j][0], pxPts[i][1] - pxPts[j][1]);
      if (d < minD) minD = d;
    }
  }
  const radius = Math.max(2, Math.min(guide.size * 0.085, Number.isFinite(minD) ? minD * 0.27 : guide.size * 0.05));
  return tpl.points.map((p, k) => {
    const [cx, cy] = pxPts[k];
    const s = samplePatchRgb(img, cx, cy, radius);
    return { sticker: p.sticker, face, rgb: s.rgb, glare: s.glare, spread: s.spread, nx: p.nx, ny: p.ny };
  });
}

export type ClassifyOptions = {
  /** Explicit white reference RGB (manual calibration). When absent or null, auto-detected. */
  white?: RGB | null;
  /** Disable auto white detection (gain 1,1,1) — rare, useful for debugging. */
  noAutoWhite?: boolean;
  /** Previously confirmed sticker colours that must be preserved. */
  preserve?: Map<number, number>;
};

export type ClassifiedSticker = {
  sticker: number;
  face: string;
  color: number;
  rawRgb: RGB;
  correctedRgb: RGB;
  confidence: number;
  dBest: number;
  dSecond: number;
  margin: number;
  uncertain: boolean;
  confirmed: boolean;
  glare: number;
  spread: number;
  nx: number;
  ny: number;
};

export type ClassifyResult = {
  results: ClassifiedSticker[];
  /** White patch RGB actually used for white balance (manual, auto-detected, or null). */
  whiteUsed: RGB | null;
  whiteSource: 'manual' | 'auto' | 'none';
  gains: RGB;
  palette: Lab[];
  adapted: Lab[];
};

/** Auto white detection: average the brightest few low-chroma samples. */
export function detectWhite(samples: RawSample[]): RGB | null {
  if (!samples.length) return null;
  const scored = samples
    .map((s) => {
      const lab = rgbToLab(s.rgb);
      const chroma = Math.hypot(lab[1], lab[2]);
      return { s, lab, chroma };
    })
    .filter((x) => x.chroma < 24 && x.lab[0] > 45)
    .sort((a, b) => b.lab[0] - a.lab[0] || a.chroma - b.chroma)
    .slice(0, 3);
  if (!scored.length) return null;
  const rgb: RGB = [0, 0, 0];
  for (const x of scored) {
    rgb[0] += x.s.rgb[0] / scored.length;
    rgb[1] += x.s.rgb[1] / scored.length;
    rgb[2] += x.s.rgb[2] / scored.length;
  }
  return rgb;
}

function greedyClusterMap(centers: Lab[], counts: number[], palette: Lab[]): (number | undefined)[] {
  const pairs: { c: number; p: number; d: number }[] = [];
  for (let c = 0; c < centers.length; c++) {
    if (!counts[c]) continue;
    for (let p = 0; p < palette.length; p++) pairs.push({ c, p, d: deltaE2000(centers[c], palette[p]) });
  }
  pairs.sort((a, b) => a.d - b.d);
  const map: (number | undefined)[] = new Array(centers.length).fill(undefined);
  const usedP = new Set<number>();
  for (const pair of pairs) {
    if (map[pair.c] !== undefined || usedP.has(pair.p)) continue;
    map[pair.c] = pair.p;
    usedP.add(pair.p);
  }
  return map;
}

/**
 * Classify raw face samples into puzzle colours.
 *
 * Pipeline: white-balance gains → CIELAB → palette + k-means refinement in Lab →
 * CIEDE2000 nearest match → confidence from absolute distance, separation from
 * the runner-up colour, glare and patch uniformity.
 */
export function classifySamples(puzzle: PuzzleDef, samples: RawSample[], opts: ClassifyOptions = {}): ClassifyResult {
  const palette = paletteLab(puzzle.colors);
  const auto = opts.white ? null : opts.noAutoWhite ? null : detectWhite(samples);
  const whiteUsed = opts.white ?? auto;
  const whiteSource: ClassifyResult['whiteSource'] = opts.white ? 'manual' : auto ? 'auto' : 'none';
  const gains: RGB = whiteUsed ? whiteBalanceGains(whiteUsed, [236, 236, 236], 2.8) : [1, 1, 1];
  const corrected = samples.map((s) => {
    const g = applyGains(s.rgb, gains);
    return { raw: s, rgb: g.map((v) => channel(v)) as RGB };
  });
  const labs = corrected.map((c) => rgbToLab(c.rgb));

  // Adaptive refinement: k-means in Lab initialised at the reference palette.
  const k = puzzle.colors.length;
  let adapted: Lab[] = palette.map((c) => [...c] as Lab);
  if (samples.length >= 4) {
    const km = kmeansLab(labs, palette);
    const counts = new Array<number>(k).fill(0);
    for (const a of km.assignments) counts[a]++;
    const map = greedyClusterMap(km.centers, counts, palette);
    for (let c = 0; c < k; c++) adapted[c] = [...palette[c]] as Lab;
    for (let cl = 0; cl < k; cl++) {
      const p = map[cl];
      if (p === undefined || counts[cl] < 2) continue;
      const center = km.centers[cl];
      // Blend the learned cluster centre with the true palette reference (keeps labels anchored).
      adapted[p] = [
        0.55 * center[0] + 0.45 * palette[p][0],
        0.6 * center[1] + 0.4 * palette[p][1],
        0.6 * center[2] + 0.4 * palette[p][2],
      ];
    }
  }

  const results: ClassifiedSticker[] = samples.map((s, i) => {
    const lab = labs[i];
    const dists = adapted.map((c) => deltaE2000(lab, c));
    let best = 0;
    let second = 1e9;
    for (let c = 0; c < k; c++) {
      if (dists[c] < dists[best]) {
        second = dists[best];
        best = c;
      } else if (dists[c] < second) {
        second = dists[c];
      }
    }
    // Also compare against the direct classification utility for the closest two.
    const direct = classifyLab(lab, palette);
    const dBest = dists[best];
    const dSecond = second;
    const margin = Math.max(0, dSecond - dBest);
    const closeness = Math.exp(-dBest / 19);
    const separation = margin / (margin + 9);
    const glarePenalty = 1 - 0.32 * Math.min(1, s.glare * 2.2);
    const spreadPenalty = 1 - 0.28 * Math.min(1, Math.max(0, s.spread - 28) / 70);
    const confidence = Math.max(
      0,
      Math.min(1, (0.55 * closeness + 0.45 * separation) * glarePenalty * spreadPenalty),
    );
    // A clearly direct match should not be vetoed by an over-eager adaptive centre.
    const directOk = direct.distance < 11 && direct.distances[best] - direct.distance < 4;
    const uncertain = !directOk && (confidence < UNCERTAIN_CONFIDENCE || dBest > 17 || margin < 3.2);
    const forced = opts.preserve?.get(s.sticker);
    return {
      sticker: s.sticker,
      face: s.face,
      color: forced !== undefined ? forced : best,
      rawRgb: s.rgb,
      correctedRgb: correctRgbClamp(corrected[i].rgb),
      confidence: forced !== undefined ? 1 : directOk ? Math.max(confidence, 0.62) : confidence,
      dBest,
      dSecond,
      margin,
      uncertain: forced !== undefined ? false : uncertain,
      confirmed: forced !== undefined,
      glare: s.glare,
      spread: s.spread,
      nx: s.nx,
      ny: s.ny,
    };
  });
  return { results, whiteUsed, whiteSource, gains, palette, adapted };
}

function correctRgbClamp(rgb: RGB): RGB {
  return [Math.round(rgb[0]), Math.round(rgb[1]), Math.round(rgb[2])];
}

/** Convenience: convert RGB to a CSS hex colour. */
export function rgbToHex([r, g, b]: RGB): string {
  const h = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}

export { hexToRgb };
export type { RGB, Lab };
