import { test, expect, type Page } from '@playwright/test';

test.describe.configure({ mode: 'serial' });

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text().slice(0, 300)}`);
  });
  return errors;
}

async function boot(page: Page, puzzle: string): Promise<void> {
  await page.goto(`/?puzzle=${puzzle}`, { waitUntil: 'networkidle' });
  await expect(page.locator('[data-testid="tabpanel-solve"]')).toBeVisible();
  await expect(page.locator('[data-testid="tabpanel-solve"] canvas').first()).toBeVisible({ timeout: 25_000 });
  await expect(page.locator('[data-testid="stage-status"]')).toContainText('Strictly solved');
}

test('pattern library: search, filters, favorites, animation and cross-puzzle patterns', async ({ page }) => {
  test.setTimeout(150_000);
  const errors = collectErrors(page);
  await boot(page, '3x3');
  await page.locator('[data-testid="tab-patterns"]').click();
  await expect(page.locator('[data-testid="tabpanel-patterns"]')).toBeVisible();

  await expect(page.locator('[data-testid="pattern-count"]')).toHaveText('122 verified');
  const cards = page.locator('[data-testid^="pattern-card-"]');
  await expect(cards).toHaveCount(38);
  // Nothing is loaded until a card is chosen.
  await expect(page.locator('[data-testid="pattern-preview"]')).toHaveCount(0);
  await cards.first().click();
  await expect(page.locator('[data-testid="pattern-preview"]')).toBeVisible();
  await expect(page.locator('[data-testid="pattern-alg"]')).not.toBeEmpty();

  // Search narrows the grid.
  await page.locator('[data-testid="pattern-search"]').fill('superflip');
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText('Superflip');

  // Animate the filtered pattern: card button loads + plays from solved.
  await page.locator('[data-testid^="pattern-play-"]').first().click();
  await expect(page.locator('[data-testid="toast"]')).toContainText(/Playing/);
  await expect(page.locator('[data-testid="playback-bar"]')).toBeVisible();
  const progress = page.locator('[data-testid="pb-progress-text"]');
  await expect(progress).not.toHaveText(/^0 \/ \d+$/, { timeout: 15_000 });
  // Stop cancels the running playback.
  await page.locator('[data-testid="pb-stop"]').click();
  await expect(page.locator('[data-testid="pb-play"]')).toContainText(/Replay|Play/);

  // Favorites filter.
  await page.locator('[data-testid="pattern-search"]').fill('');
  await expect(cards).toHaveCount(38);
  const fav = page.locator('[data-testid="pattern-preview-fav"]');
  await fav.click();
  await expect(fav).toHaveAttribute('aria-pressed', 'true');
  await page.locator('[data-testid="pattern-fav-filter"]').click();
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText('Superflip');

  // Empty state and its clear button restore the full current-puzzle list.
  await page.locator('[data-testid="pattern-search"]').fill('zzzz-no-such-pattern');
  await expect(page.locator('[data-testid="pattern-empty"]')).toBeVisible();
  await page.locator('[data-testid="pattern-empty"] button').click();
  await expect(cards).toHaveCount(38);

  // All-puzzles scope + search shows patterns from other puzzles, and loading one
  // switches the whole app to that puzzle.
  await page.locator('[data-testid="pattern-scope-all"]').click();
  await page.locator('[data-testid="pattern-search"]').fill('superflip');
  await expect(cards.first()).toBeVisible();
  // One superflip pattern for each puzzle that has a verified one in the library.
  await expect(cards).toHaveCount(3);
  const voidCard = page.locator('[data-testid^="pattern-card-"]', { hasText: 'Void Superflip' }).first();
  await voidCard.click();
  await expect(page.locator('[data-testid="current-puzzle-name"]')).toHaveText('Void Cube 3×3');
  await expect(page.locator('[data-testid="tabpanel-patterns"]')).toHaveAttribute('data-puzzle', 'void');
  await expect(page.locator('[data-testid="pattern-preview"]')).toContainText('Void Superflip');

  // Category chip filters within the currently loaded scope.
  await page.locator('[data-testid="pattern-search"]').fill('');
  await page.locator('[data-testid="pattern-scope-current"]').click();
  const catChip = page.locator('[data-testid^="cat-"]').first();
  const catName = (await catChip.innerText()).trim();
  await catChip.click();
  const allCards = page.locator('[data-testid^="pattern-card-"]');
  await expect(allCards.first()).toBeVisible();
  const texts = await allCards.allInnerTexts();
  expect(texts.length).toBeGreaterThan(0);
  expect(texts.length).toBeLessThan(5);
  for (const text of texts) expect(text).toContain(catName);

  expect(errors).toEqual([]);
});

test('editor: 2D net painting syncs with palette, undo/redo, clear, reset and validate', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await boot(page, '3x3');
  await page.locator('[data-testid="tab-editor"]').click();
  const panel = page.locator('[data-testid="tabpanel-editor"]');
  await expect(panel).toBeVisible();
  await expect(page.locator('[data-testid="palette-panel"]')).toBeVisible();
  await expect(page.locator('[data-testid="unpainted-count"]')).toContainText('All stickers painted');

  const sticker = (i: number) => panel.locator(`svg [data-sticker="${i}"]`);
  const undo = page.locator('[data-testid="editor-undo"]');
  const redo = page.locator('[data-testid="editor-redo"]');
  // Painting-heavy 3D scenes can starve Chromium's smooth-scroll actionability checks under
  // software WebGL, so dispatch DOM clicks directly for these buttons/SVG stickers.
  const tap = async (locator: ReturnType<Page['locator']>) => {
    await locator.evaluate((el) =>
      el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window })),
    );
  };
  await expect(sticker(0)).toHaveAttribute('fill', '#f8fafc');
  await expect(undo).toBeDisabled();
  await expect(redo).toBeDisabled();

  // Paint sticker 0 green with palette colour 3.
  await tap(page.locator('[data-testid="palette-2"]'));
  await expect(page.locator('[data-testid="palette-2"]')).toHaveAttribute('aria-pressed', 'true');
  await tap(sticker(0));
  await expect(sticker(0)).toHaveAttribute('fill', '#00b85c');
  await expect(undo).toBeEnabled();

  // Undo / redo.
  await tap(undo);
  await expect(sticker(0)).toHaveAttribute('fill', '#f8fafc');
  await expect(redo).toBeEnabled();
  await tap(redo);
  await expect(sticker(0)).toHaveAttribute('fill', '#00b85c');

  // Keyboard shortcut: number key selects palette colour, Delete unpaints the selection.
  await tap(sticker(0));
  await page.keyboard.press('2');
  await expect(page.locator('[data-testid="palette-1"]')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Delete');
  await expect(page.locator('[data-testid="unpainted-count"]')).toContainText('1 unpainted');

  // Clear empties the board; painting one sticker updates the remaining counter.
  await tap(page.locator('[data-testid="editor-clear"]'));
  await expect(page.locator('[data-testid="unpainted-count"]')).toContainText('54 unpainted');
  await expect(sticker(0)).toHaveAttribute('fill', '#263248');
  await tap(page.locator('[data-testid="palette-1"]'));
  await tap(sticker(0));
  await expect(sticker(0)).toHaveAttribute('fill', '#e5193c');
  await expect(page.locator('[data-testid="unpainted-count"]')).toContainText('53 unpainted');

  // Undo returns to the cleared board.
  await tap(undo);
  await expect(page.locator('[data-testid="unpainted-count"]')).toContainText('54 unpainted');
  await tap(redo);
  await expect(page.locator('[data-testid="unpainted-count"]')).toContainText('53 unpainted');

  // Validate an impossible painted state → clear diagnostic error.
  await tap(page.locator('[data-testid="editor-validate"]'));
  await expect(page.locator('[data-testid="toast"]')).toContainText('diagnostic problem');
  await expect(page.locator('[data-testid="diagnostic-summary"]')).toContainText('cannot be solved as painted');

  // Reset restores the exact solved state and validates cleanly.
  await tap(page.locator('[data-testid="editor-reset"]'));
  await expect(page.locator('[data-testid="unpainted-count"]')).toContainText('All stickers painted');
  await expect(sticker(0)).toHaveAttribute('fill', '#f8fafc');
  await tap(page.locator('[data-testid="editor-validate"]'));
  await expect(page.locator('[data-testid="diagnostic-summary"]')).toContainText('No blocking problems found');
  await expect(page.locator('[data-testid="toast"]')).toContainText(/Legal/);

  expect(errors).toEqual([]);
});

test('puzzle picker, guide tab and mobile layout', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await boot(page, '2x2');
  await expect(page.locator('[data-testid="current-puzzle-name"]')).toHaveText('2×2×2 Pocket Cube');

  await page.locator('[data-testid="puzzle-picker"]').click();
  await expect(page.locator('[data-testid="puzzle-menu"]')).toBeVisible();
  // The popup sits inside the animated header; under software WebGL Playwright's stability
  // heuristic can stall, so activate the option through the same DOM click event.
  await page.locator('[data-testid="puzzle-option-megaminx"]').evaluate((el) => (el as HTMLElement).click());
  await expect(page.locator('[data-testid="puzzle-menu"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="current-puzzle-name"]')).toHaveText('Megaminx');
  await expect(page.locator('[data-testid="tabpanel-solve"]')).toHaveAttribute('data-puzzle', 'megaminx');
  await expect(page.locator('[data-testid="stage-status"]')).toContainText('Strictly solved');

  // URL ?puzzle= selects the puzzle on a cold load.
  await page.goto('/?puzzle=kilominx', { waitUntil: 'networkidle' });
  await expect(page.locator('[data-testid="current-puzzle-name"]')).toHaveText('Kilominx (with centres)');
  await expect(page.locator('[data-testid="tabpanel-solve"] canvas').first()).toBeVisible({ timeout: 25_000 });

  // Guide documents solver methods honestly.
  await page.locator('[data-testid="tab-guide"]').click();
  await expect(page.locator('[data-testid="guide-tab"]')).toBeVisible();
  await expect(page.locator('[data-testid="tabpanel-guide"]')).toContainText(/Kociemba|Solver|algorithm/i);

  // Mobile viewport: content fits horizontally and tabs remain reachable.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?puzzle=skewb', { waitUntil: 'networkidle' });
  await expect(page.locator('[data-testid="tabpanel-solve"] canvas').first()).toBeVisible({ timeout: 25_000 });
  await expect(page.locator('[data-testid="scramble-btn"]')).toBeVisible();
  await page.locator('[data-testid="tab-editor"]').click();
  await expect(page.locator('[data-testid="palette-panel"]')).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);

  expect(errors).toEqual([]);
});
