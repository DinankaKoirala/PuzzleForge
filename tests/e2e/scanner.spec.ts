import { test, expect, type Page } from '@playwright/test';
import { getPuzzle } from '../../src/core/puzzles/index';
import { applyMoves, solvedState } from '../../src/core/state';
import { makeScramble } from '../../src/core/scramble';
import { mulberry32 } from '../../src/core/rng';
import { getFaceTemplates } from '../../src/scanner/scanEngine';

test.describe.configure({ mode: 'serial' });

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text().slice(0, 300)}`);
  });
  return errors;
}

type FaceSpec = { face: string; points: { nx: number; ny: number; hex: string }[] };

/** Render synthetic camera photos in the browser and return them as PNG buffers. */
async function renderFaces(page: Page, faces: FaceSpec[]): Promise<Buffer[]> {
  const dataUrls = await page.evaluate((specs) => {
    const W = 960;
    const H = 720;
    const size = Math.min(W, H) * 0.7;
    const gx = (W - size) / 2;
    const gy = (H - size) / 2;
    const out: string[] = [];
    for (const spec of specs) {
      const c = document.createElement('canvas');
      c.width = W;
      c.height = H;
      const ctx = c.getContext('2d');
      if (!ctx) throw new Error('2D canvas unavailable');
      ctx.fillStyle = '#24303f';
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = '#334155';
      ctx.fillRect(gx - 12, gy - 12, size + 24, size + 24);
      for (const p of spec.points) {
        ctx.fillStyle = p.hex;
        ctx.fillRect(Math.round(gx + p.nx * size - 60), Math.round(gy + p.ny * size - 60), 120, 120);
      }
      out.push(c.toDataURL('image/png'));
    }
    return out;
  }, faces);
  return dataUrls.map((url) => Buffer.from(url.split(',')[1], 'base64'));
}

test('scanner: camera error handling, six photo faces, uncertain sticker resolution, apply and solve', async ({ page }) => {
  test.setTimeout(300_000);
  const errors = collectErrors(page);

  await page.goto('/?puzzle=3x3', { waitUntil: 'networkidle' });
  await expect(page.locator('[data-testid="tabpanel-solve"] canvas').first()).toBeVisible({ timeout: 25_000 });
  await page.locator('[data-testid="tab-scanner"]').click();
  await expect(page.locator('[data-testid="scanner-panel"]')).toBeVisible();
  await expect(page.locator('[data-testid="scanner-status"]')).toContainText('0/6 faces');
  await expect(page.locator('[data-testid="scanner-apply"]')).toBeDisabled();
  await expect(page.locator('[data-testid="scanner-apply-hint"]')).toContainText('6 faces still need to be captured');

  // Headless Chromium has no camera: the failure must be explained, with a way forward.
  await page.locator('[data-testid="scanner-start"]').click();
  await expect(page.locator('[data-testid="scanner-error"]').first()).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('[data-testid="scanner-error"]').first()).toContainText(/Upload photo/i);

  // A real scramble is used as the physical puzzle to photograph.
  const puzzle = getPuzzle('3x3');
  const scramble = makeScramble(puzzle, 12, mulberry32(2025));
  const scrambled = applyMoves(solvedState(puzzle), scramble);
  const templates = getFaceTemplates(puzzle);
  expect(templates).toHaveLength(6);
  // Make the centre sticker of the first face ambiguous (a muddy colour midway between white and yellow).
  const muddy = '#cdc896';
  const targetFace = 0;
  const targetSticker = templates[0].points.find((pt) => pt.sticker === 4)?.sticker ?? templates[0].points[0].sticker;
  const specs: FaceSpec[] = templates.map((t, fi) => ({
    face: t.face,
    points: t.points.map((pt) => ({
      nx: pt.nx,
      ny: pt.ny,
      hex: fi === targetFace && pt.sticker === targetSticker ? muddy : puzzle.colors[scrambled[pt.sticker]].hex,
    })),
  }));
  const buffers = await renderFaces(page, specs);

  for (let fi = 0; fi < templates.length; fi++) {
    const face = templates[fi].face;
    if (fi > 0) {
      await page.locator(`[data-testid="scanner-face-${face}"]`).click();
      await expect(page.locator('[data-testid="scanner-results"]')).toContainText('not scanned yet');
    }
    await page.locator('[data-testid="scanner-upload"]').setInputFiles({
      name: `${face}-photo.png`,
      mimeType: 'image/png',
      buffer: buffers[fi],
    });
    // The uploaded photo is decoded asynchronously; the capture button enables only when a source exists.
    await expect(page.locator('[data-testid="scanner-capture"]')).toBeEnabled();
    await page.waitForTimeout(250);
    await page.locator('[data-testid="scanner-capture"]').click();

    const results = page.locator('[data-testid="scanner-results"] [data-testid^="scan-result-"]');
    await expect(results).toHaveCount(9);

    if (fi === targetFace) {
      // The muddy sticker is flagged uncertain and blocks applying.
      const uncertain = page.locator(`[data-testid="scan-result-${targetSticker}"][data-uncertain="true"]`);
      await expect(uncertain).toHaveCount(1);
      await expect(page.locator('[data-testid="scanner-results"] [data-uncertain="true"]')).toHaveCount(1);
      await expect(page.locator('[data-testid="scanner-apply"]')).toBeDisabled();
      await expect(page.locator('[data-testid="scanner-apply-hint"]')).toContainText('1 sticker is uncertain');

      // A human resolves it by choosing the real colour; the scanner never silently accepts it.
      await uncertain.click();
      await page.locator(`[data-testid="scan-assign-${scrambled[targetSticker]}"]`).click();
      await expect(page.locator(`[data-testid="scan-result-${targetSticker}"]`)).toHaveAttribute('data-uncertain', 'false');
      await expect(page.locator('[data-testid="scanner-apply-hint"]')).not.toContainText('uncertain and must');
    } else {
      // Clean synthetic stickers are confidently classified.
      await expect(page.locator('[data-testid="scanner-results"] [data-uncertain="true"]')).toHaveCount(0);
    }
    await expect(page.locator('[data-testid="scanner-status"]')).toContainText(`${fi + 1}/6 faces`);
  }

  // Nothing has been applied to the board yet: still six faces scanned, board state only sent on Apply.
  await expect(page.locator('[data-testid="scanner-apply"]')).toBeEnabled();
  await expect(page.locator('[data-testid="scanner-apply-hint"]')).toContainText('All faces scanned with no unresolved uncertainty');
  await page.locator('[data-testid="scanner-apply"]').click();

  // Apply sends the state to the editor and makes it the single authoritative board state.
  await expect(page.locator('[data-testid="tabpanel-editor"]')).toBeVisible();
  await expect(page.locator('[data-testid="toast"]')).toContainText(/Applied scan/);
  await expect(page.locator('[data-testid="unpainted-count"]')).toContainText('All stickers painted');
  const panel = page.locator('[data-testid="tabpanel-editor"]');
  for (let idx = 0; idx < puzzle.stickers.length; idx++) {
    await expect(panel.locator(`svg [data-sticker="${idx}"]`)).toHaveAttribute('fill', puzzle.colors[scrambled[idx]].hex);
  }

  // The scanned scramble is legal, solvable, and the solver verifies it on replay.
  await page.locator('[data-testid="editor-validate"]').click();
  await expect(page.locator('[data-testid="diagnostic-summary"]')).toContainText('No blocking problems found');
  await page.locator('[data-testid="tab-solve"]').click();
  await expect(page.locator('[data-testid="stage-status"]')).toContainText('Scrambled');
  await page.locator('[data-testid="solve-btn"]').click();
  await expect(page.locator('[data-testid="solution-summary"], [data-testid="solve-error"]')).toBeVisible({ timeout: 120_000 });
  await expect(page.locator('[data-testid="solve-error"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="stage-status"]')).toContainText('Strictly solved');

  expect(errors).toEqual([]);
});
