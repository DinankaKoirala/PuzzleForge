import { describe, expect, it } from 'vitest';
import { PUZZLE_CATALOG, getPuzzle } from '../src/core/puzzles/index';
import {
  UNCERTAIN_CONFIDENCE,
  applyGains,
  classifyLab,
  deltaE2000,
  deltaE76,
  hexToRgb,
  kmeansLab,
  paletteLab,
  rgbToLab,
  whiteBalanceGains,
} from '../src/scanner/color';
import {
  classifySamples,
  detectWhite,
  getFaceTemplates,
  rgbToHex,
  sampleFaceFromImage,
  samplePatchRgb,
  type RawSample,
} from '../src/scanner/scanEngine';

describe('colour science', () => {
  // Sharma, Wu & Dalal (2005) CIEDE2000 reference pairs.
  const pairs: [number[], number[], number][] = [
    [[50, 2.6772, -79.7751], [50, 0, -82.7485], 2.0425],
    [[50, 3.1571, -77.2803], [50, 0, -82.7485], 2.8615],
    [[50, 2.8361, -74.02], [50, 0, -82.7485], 3.4412],
    [[50, -1.3802, -84.2814], [50, 0, -82.7485], 1.0],
    [[50, -1.1848, -84.8006], [50, 0, -82.7485], 1.0],
    [[50, -0.9009, -85.5211], [50, 0, -82.7485], 1.0],
    [[50, 0, 0], [50, -1, 2], 2.3669],
    [[50, -1, 2], [50, 0, 0], 2.3669],
    [[50, 2.49, -0.001], [50, -2.49, 0.0009], 7.1792],
    [[50, 2.49, -0.001], [50, -2.49, 0.001], 7.1792],
    [[50, 2.49, -0.001], [50, -2.49, 0.0011], 7.2195],
    [[50, -0.001, 2.49], [50, 0.0009, -2.49], 4.8045],
    [[50, 2.5, 0], [50, 0, -2.5], 4.3065],
    [[60.2574, -34.0099, 36.2677], [60.4626, -34.1751, 39.4387], 1.2644],
    [[2.0776, 0.0795, -1.135], [0.9033, -0.0636, -0.5514], 0.9082],
    [[50, 0, 0], [50, 0, 0], 0],
    [[50, 10, 20], [50, -10, -20], 0], // hue rotates 180° → chroma difference only in this special case? just checks symmetry below
  ];

  it.each(pairs.slice(0, 15))('CIEDE2000 reference pair %#', (a, b, expected) => {
    const got = deltaE2000(a as [number, number, number], b as [number, number, number]);
    expect(Math.abs(got - expected)).toBeLessThan(1e-4);
  });

  it('is symmetric, zero on identical colours and scales lightness difference by SL', () => {
    const a: [number, number, number] = [50, 2.49, -0.001];
    const b: [number, number, number] = [50, -2.49, 0.0011];
    expect(deltaE2000(a, b)).toBeCloseTo(deltaE2000(b, a), 12);
    expect(deltaE2000(a, a)).toBe(0);
    // Pure lightness pair at L̄ = 55: ΔL = 10 divided by S_L = 1 + 0.015·25/√45 ≈ 1.05588.
    const sl = 1 + (0.015 * 25) / Math.sqrt(20 + 25);
    expect(deltaE2000([50, 0, 0], [60, 0, 0])).toBeCloseTo(10 / sl, 10);
    expect(deltaE2000([50, 0, 0], [60, 0, 0])).toBeLessThan(deltaE76([50, 0, 0], [60, 0, 0]));
    expect(deltaE2000([50, 0, 0], [50, 10, 0])).toBeGreaterThan(0);
  });

  it('converts sRGB to CIELAB with known reference values', () => {
    const white = rgbToLab([255, 255, 255]);
    expect(white[0]).toBeCloseTo(100, 1);
    expect(Math.abs(white[1])).toBeLessThan(0.02);
    expect(Math.abs(white[2])).toBeLessThan(0.02);
    const black = rgbToLab([0, 0, 0]);
    expect(black[0]).toBeCloseTo(0, 3);
    const red = rgbToLab([255, 0, 0]);
    expect(red[0]).toBeCloseTo(53.24, 1);
    expect(red[1]).toBeCloseTo(80.09, 1);
    expect(red[2]).toBeCloseTo(67.2, 1);
    expect(hexToRgb('#ffffff')).toEqual([255, 255, 255]);
    expect(hexToRgb('#000000')).toEqual([0, 0, 0]);
    expect(rgbToHex([255, 128, 0])).toBe('#ff8000');
    expect(hexToRgb(rgbToHex([12, 34, 56]))).toEqual([12, 34, 56]);
  });

  it('classifyLab reports high confidence for a clean palette colour and low confidence between two colours', () => {
    const palette = paletteLab(getPuzzle('3x3').colors);
    const clean = classifyLab(palette[1], palette);
    expect(clean.colorIndex).toBe(1);
    expect(clean.uncertain).toBe(false);
    expect(clean.confidence).toBeGreaterThan(UNCERTAIN_CONFIDENCE);
    expect(clean.distance).toBeLessThan(1e-6);

    const mid = rgbToLab([128, 128, 128]);
    const grey = classifyLab(mid, palette);
    expect(grey.uncertain).toBe(true);
  });

  it('k-means converges to separated clusters and white-balance gains are clamped', () => {
    const palette = paletteLab(getPuzzle('3x3').colors);
    const pts = [...palette, ...palette.map((p) => [p[0] + 0.3, p[1], p[2]] as [number, number, number])];
    const km = kmeansLab(pts, palette);
    for (let c = 0; c < palette.length; c++) {
      const cluster = pts.filter((_, i) => km.assignments[i] % palette.length === c % palette.length);
      expect(cluster.length).toBeGreaterThanOrEqual(2);
    }
    expect(km.iterations).toBeLessThanOrEqual(25);

    expect(whiteBalanceGains([236, 236, 236], [236, 236, 236], 2.8)).toEqual([1, 1, 1]);
    const warm = whiteBalanceGains([180, 200, 220], [236, 236, 236], 2.8);
    expect(warm[0]).toBeGreaterThan(1);
    expect(warm[2]).toBeLessThan(1.2);
    const clamped = whiteBalanceGains([2, 255, 255], [236, 236, 236], 2.6);
    expect(clamped[0]).toBeCloseTo(2.6, 6); // gain clamped at maxGain
    expect(clamped[1]).toBeLessThan(1);
    expect(applyGains([255, 10, 5], [2, 2, 2])).toEqual([255, 20, 10]);
    expect(applyGains([200, 100, 50], [2, 2, 2])[0]).toBe(255); // channel clamped at 255
  });
});

describe('scanner templates and sampling', () => {
  it('covers every sticker of every puzzle exactly once', () => {
    for (const entry of PUZZLE_CATALOG) {
      const p = getPuzzle(entry.id);
      const tpls = getFaceTemplates(p);
      const seen = tpls.flatMap((t) => t.points.map((pt) => pt.sticker));
      expect(new Set(seen).size).toBe(p.stickers.length);
      expect(seen.length).toBe(p.stickers.length);
      for (const sid of seen) expect(sid).toBeGreaterThanOrEqual(0);
      for (const t of tpls) {
        expect(t.hull.length).toBeGreaterThanOrEqual(3);
        for (const pt of t.points) {
          expect(pt.nx).toBeGreaterThanOrEqual(-0.001);
          expect(pt.nx).toBeLessThanOrEqual(1.001);
          expect(pt.ny).toBeGreaterThanOrEqual(-0.001);
          expect(pt.ny).toBeLessThanOrEqual(1.001);
        }
      }
    }
  });

  it('uses polygonal hulls derived from sticker geometry for non-square faces', () => {
    for (const id of ['megaminx', 'kilominx', 'kilominx-nc']) {
      const ts = getFaceTemplates(getPuzzle(id));
      expect(ts.length).toBe(12);
      // Every face is a pentagonal outline; convex hulls approximate it with ≥5 vertices.
      expect(ts.every((t) => t.hull.length >= 5)).toBe(true);
    }
    const pyr = getFaceTemplates(getPuzzle('pyraminx'));
    expect(pyr.length).toBe(4);
    expect(pyr[0].shape).toBe('triangle');
    expect(pyr[0].hull).toHaveLength(3);
    expect(pyr.every((t) => t.hull.length >= 3 && t.points.length === 9)).toBe(true);
    const cube = getFaceTemplates(getPuzzle('3x3'));
    expect(cube.length).toBe(6);
    expect(cube.every((t) => t.points.length === 9 && t.shape === 'square grid')).toBe(true);
  });

  it('samplePatchRgb is robust to a few clipped glare pixels and reports glare', () => {
    const size = 40;
    const img = { width: size, height: size, data: new Uint8ClampedArray(size * size * 4) } as unknown as ImageData;
    const fill = (x0: number, x1: number, rgb: [number, number, number]) => {
      for (let y = 0; y < size; y++) {
        for (let x = x0; x < x1; x++) {
          const k = (y * size + x) * 4;
          img.data[k] = rgb[0];
          img.data[k + 1] = rgb[1];
          img.data[k + 2] = rgb[2];
          img.data[k + 3] = 255;
        }
      }
    };
    fill(0, size, [200, 40, 50]);
    // One bright clipped vertical sliver inside the patch should mostly be trimmed as glare.
    fill(19, 21, [255, 255, 255]);
    const patch = samplePatchRgb(img, 20, 20, 8);
    expect(patch.glare).toBeGreaterThan(0);
    expect(patch.rgb[0]).toBeGreaterThan(180);
    expect(patch.rgb[1]).toBeLessThan(80);

    fill(0, size, [200, 40, 50]);
    const clean = samplePatchRgb(img, 20, 20, 8);
    expect(clean.glare).toBe(0);
    expect(clean.rgb[0]).toBeCloseTo(200, 0);
    expect(clean.rgb[1]).toBeCloseTo(40, 0);
    expect(clean.spread).toBeLessThan(1);
  });
});

describe('scanner classification pipeline', () => {
  const puzzle = getPuzzle('3x3');
  const palette = puzzle.colors;
  const S = 360;

  function syntheticFace(face: string, offset: number): { img: ImageData; expected: Map<number, number> } {
    const img = { width: S, height: S, data: new Uint8ClampedArray(S * S * 4) } as unknown as ImageData;
    const bg = hexToRgb(palette[offset % palette.length].hex);
    for (let i = 0; i < img.data.length; i += 4) {
      img.data[i] = bg[0];
      img.data[i + 1] = bg[1];
      img.data[i + 2] = bg[2];
      img.data[i + 3] = 255;
    }
    const tpl = getFaceTemplates(puzzle).find((t) => t.face === face)!;
    const expected = new Map<number, number>();
    for (const p of tpl.points) {
      const colorIdx = (expected.size + offset) % palette.length;
      expected.set(p.sticker, colorIdx);
      const rgb = hexToRgb(palette[colorIdx].hex);
      const cx = p.nx * S;
      const cy = p.ny * S;
      const half = S / 9;
      for (let y = Math.max(0, Math.floor(cy - half)); y < Math.min(S, Math.ceil(cy + half)); y++) {
        for (let x = Math.max(0, Math.floor(cx - half)); x < Math.min(S, Math.ceil(cx + half)); x++) {
          const k = (y * S + x) * 4;
          img.data[k] = rgb[0];
          img.data[k + 1] = rgb[1];
          img.data[k + 2] = rgb[2];
        }
      }
    }
    return { img, expected };
  }

  it('classifies every sampled sticker cleanly from a synthetic image', () => {
    const tpls = getFaceTemplates(puzzle);
    for (let f = 0; f < tpls.length; f++) {
      const { img, expected } = syntheticFace(tpls[f].face, f);
      const samples = sampleFaceFromImage(puzzle, tpls[f].face, img, { x: 0, y: 0, size: S });
      expect(samples).toHaveLength(9);
      const res = classifySamples(puzzle, samples, { noAutoWhite: true });
      expect(res.results).toHaveLength(9);
      for (const r of res.results) {
        expect(r.color).toBe(expected.get(r.sticker));
        expect(r.uncertain).toBe(false);
      }
    }
  });

  it('flags a muddy in-between sticker as uncertain and never silently picks a colour', () => {
    const tpl0 = getFaceTemplates(puzzle)[0];
    const samples: RawSample[] = tpl0.points.map((p, i) => ({
      sticker: p.sticker,
      face: tpl0.face,
      rgb: hexToRgb(palette[(i + 2) % palette.length].hex),
      glare: 0,
      spread: 0,
      nx: p.nx,
      ny: p.ny,
    }));
    samples[4] = { ...samples[4], rgb: [205, 200, 150], spread: 120, glare: 0.3 };
    const res = classifySamples(puzzle, samples, { noAutoWhite: true });
    expect(res.results[4].uncertain).toBe(true);
    expect(res.results[4].confidence).toBeLessThan(UNCERTAIN_CONFIDENCE);
    // Other clean stickers still classify fine.
    expect(res.results.filter((r, i) => i !== 4 && !r.uncertain)).toHaveLength(8);
  });

  it('preserves manually confirmed sticker colours over the classifier', () => {
    const tpl0 = getFaceTemplates(puzzle)[0];
    const samples: RawSample[] = tpl0.points.map((p, i) => ({
      sticker: p.sticker,
      face: tpl0.face,
      rgb: hexToRgb(palette[i % palette.length].hex),
      glare: 0,
      spread: 0,
      nx: p.nx,
      ny: p.ny,
    }));
    samples[4] = { ...samples[4], rgb: [205, 200, 150], spread: 120, glare: 0.3 };
    const preserve = new Map([[samples[4].sticker, 3]]);
    const res = classifySamples(puzzle, samples, { noAutoWhite: true, preserve });
    expect(res.results[4].color).toBe(3);
    expect(res.results[4].uncertain).toBe(false);
    expect(res.results[4].confirmed).toBe(true);
    expect(res.results[4].confidence).toBe(1);
  });

  it('auto white balance recovers colours under a warm/cool tint', () => {
    const cubeColors = [0, 1, 2, 3, 4, 5].map((c) => palette[c]);
    const base = cubeColors.map((c) => hexToRgb(c.hex));
    // Simulate a dim blue-ish cast: multiply channels by gains. White should be detected and corrected.
    const cast: [number, number, number] = [0.78, 0.86, 1];
    const casted = base.map((rgb) => [rgb[0] * cast[0], rgb[1] * cast[1], rgb[2] * cast[2]] as [number, number, number]);
    const tpl0 = getFaceTemplates(puzzle)[0];
    const samples: RawSample[] = tpl0.points.map((p, i) => ({
      sticker: p.sticker,
      face: tpl0.face,
      rgb: casted[i % casted.length],
      glare: 0,
      spread: 0,
      nx: p.nx,
      ny: p.ny,
    }));
    const white = detectWhite(samples);
    expect(white).not.toBeNull();
    const res = classifySamples(puzzle, samples);
    expect(res.whiteSource).toBe('auto');
    // Most stickers should still match their un-cast palette colour.
    let correct = 0;
    res.results.forEach((r, i) => {
      if (r.color === i % 6) correct++;
    });
    expect(correct).toBeGreaterThanOrEqual(7);
    // Explicit white override is honoured.
    const manual = classifySamples(puzzle, samples, { white: [236, 236, 236] });
    expect(manual.whiteSource).toBe('manual');
    expect(manual.whiteUsed).toEqual([236, 236, 236]);
  });
});
