/**
 * Colour science helpers for the webcam scanner.
 * sRGB → linear → XYZ (D65) → CIELAB, CIEDE2000 colour difference, k-means in Lab
 * and confidence scoring.
 */
export type RGB = [number, number, number];
export type Lab = [number, number, number];

export function hexToRgb(hex: string): RGB {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function srgbToLinear(v: number): number {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function rgbToLab(rgb: RGB): Lab {
  const r = srgbToLinear(rgb[0]);
  const g = srgbToLinear(rgb[1]);
  const b = srgbToLinear(rgb[2]);
  // sRGB D65
  const x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047;
  const y = 0.2126729 * r + 0.7151522 * g + 0.072175 * b;
  const z = (0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883;
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(x);
  const fy = f(y);
  const fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

export function deltaE76(a: Lab, b: Lab): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

/** CIEDE2000 colour difference (Sharma et al. formulation). */
export function deltaE2000(lab1: Lab, lab2: Lab): number {
  const [L1, a1, b1] = lab1;
  const [L2, a2, b2] = lab2;
  const rad = Math.PI / 180;
  const C1 = Math.hypot(a1, b1);
  const C2 = Math.hypot(a2, b2);
  const Cbar = (C1 + C2) / 2;
  const Cbar7 = Math.pow(Cbar, 7);
  const G = 0.5 * (1 - Math.sqrt(Cbar7 / (Cbar7 + Math.pow(25, 7))));
  const a1p = (1 + G) * a1;
  const a2p = (1 + G) * a2;
  const C1p = Math.hypot(a1p, b1);
  const C2p = Math.hypot(a2p, b2);
  const h1p = C1p === 0 ? 0 : ((Math.atan2(b1, a1p) / rad) % 360 + 360) % 360;
  const h2p = C2p === 0 ? 0 : ((Math.atan2(b2, a2p) / rad) % 360 + 360) % 360;
  const dLp = L2 - L1;
  const dCp = C2p - C1p;
  let dhp = 0;
  if (C1p * C2p !== 0) {
    const diff = h2p - h1p;
    if (Math.abs(diff) <= 180) dhp = diff;
    else if (diff > 180) dhp = diff - 360;
    else dhp = diff + 360;
  }
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin((dhp / 2) * rad);
  const Lbarp = (L1 + L2) / 2;
  const Cbarp = (C1p + C2p) / 2;
  let hbarp = h1p + h2p;
  if (C1p * C2p !== 0) {
    if (Math.abs(h1p - h2p) <= 180) hbarp = (h1p + h2p) / 2;
    else if (h1p + h2p < 360) hbarp = (h1p + h2p + 360) / 2;
    else hbarp = (h1p + h2p - 360) / 2;
  }
  const T =
    1 -
    0.17 * Math.cos((hbarp - 30) * rad) +
    0.24 * Math.cos(2 * hbarp * rad) +
    0.32 * Math.cos((3 * hbarp + 6) * rad) -
    0.2 * Math.cos((4 * hbarp - 63) * rad);
  const dTheta = 30 * Math.exp(-Math.pow((hbarp - 275) / 25, 2));
  const Cbarp7 = Math.pow(Cbarp, 7);
  const RC = 2 * Math.sqrt(Cbarp7 / (Cbarp7 + Math.pow(25, 7)));
  const L50 = (Lbarp - 50) * (Lbarp - 50);
  const SL = 1 + (0.015 * L50) / Math.sqrt(20 + L50);
  const SC = 1 + 0.045 * Cbarp;
  const SH = 1 + 0.015 * Cbarp * T;
  const RT = -Math.sin(2 * dTheta * rad) * RC;
  const termL = dLp / SL;
  const termC = dCp / SC;
  const termH = dHp / SH;
  return Math.sqrt(termL * termL + termC * termC + termH * termH + RT * termC * termH);
}

export type ClassifyResult = {
  colorIndex: number;
  distance: number;
  secondDistance: number;
  confidence: number;
  uncertain: boolean;
  /** Per-colour CIEDE2000 distances. */
  distances: number[];
};

export const UNCERTAIN_CONFIDENCE = 0.52;

/** Classify a Lab sample against reference Lab centres with confidence scoring. */
export function classifyLab(sample: Lab, centers: Lab[]): ClassifyResult {
  const distances = centers.map((c) => deltaE2000(sample, c));
  let best = 0;
  let second = 1e9;
  for (let i = 1; i < distances.length; i++) {
    if (distances[i] < distances[best]) {
      second = distances[best];
      best = i;
    } else if (distances[i] < second) {
      second = distances[i];
    }
  }
  const d1 = distances[best];
  const margin = Math.max(0, second - d1);
  // Confidence combines absolute closeness and separation from the runner-up.
  const closeness = Math.exp(-d1 / 28);
  const separation = margin / (margin + 12);
  const confidence = Math.max(0, Math.min(1, 0.55 * closeness + 0.45 * (0.25 + 0.75 * separation) * (d1 < 40 ? 1 : Math.exp(-(d1 - 40) / 25))));
  return {
    colorIndex: best,
    distance: d1,
    secondDistance: second,
    confidence,
    uncertain: confidence < UNCERTAIN_CONFIDENCE || d1 > 42,
    distances,
  };
}

/** K-means in Lab. Returns refined centres (and assignment of each point). */
export function kmeansLab(points: Lab[], initial: Lab[], maxIter = 25): { centers: Lab[]; assignments: number[]; iterations: number } {
  const k = initial.length;
  let centers = initial.map((c) => [...c] as Lab);
  const assignments = new Array<number>(points.length).fill(0);
  let iter = 0;
  for (; iter < maxIter; iter++) {
    let changed = false;
    for (let i = 0; i < points.length; i++) {
      let best = 0;
      let bd = 1e18;
      for (let c = 0; c < k; c++) {
        const d = deltaE2000(points[i], centers[c]);
        if (d < bd) {
          bd = d;
          best = c;
        }
      }
      if (assignments[i] !== best) {
        assignments[i] = best;
        changed = true;
      }
    }
    const sums = Array.from({ length: k }, () => [0, 0, 0, 0]);
    for (let i = 0; i < points.length; i++) {
      const s = sums[assignments[i]];
      s[0] += points[i][0];
      s[1] += points[i][1];
      s[2] += points[i][2];
      s[3]++;
    }
    centers = centers.map((c, ci) => (sums[ci][3] > 0 ? [sums[ci][0] / sums[ci][3], sums[ci][1] / sums[ci][3], sums[ci][2] / sums[ci][3]] : c));
    if (!changed) break;
  }
  return { centers, assignments, iterations: iter };
}

/** Estimate RGB channel gains that map the sampled neutral patch to reference white. */
export function whiteBalanceGains(sample: RGB, reference: RGB = [242, 242, 242], maxGain = 2.6): RGB {
  const gains: RGB = [1, 1, 1];
  for (let i = 0; i < 3; i++) {
    const g = reference[i] / Math.max(8, sample[i]);
    gains[i] = Math.max(1 / maxGain, Math.min(maxGain, g));
  }
  return gains;
}

export function applyGains(rgb: RGB, gains: RGB): RGB {
  return [Math.min(255, rgb[0] * gains[0]), Math.min(255, rgb[1] * gains[1]), Math.min(255, rgb[2] * gains[2])];
}

/** Reference Lab palette derived from a puzzle's solved colours. */
export function paletteLab(colors: { hex: string }[]): Lab[] {
  return colors.map((c) => rgbToLab(hexToRgb(c.hex)));
}
