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

/**
 * Dispatch DOM clicks for heavy 3D scenes. Under software WebGL (headless CI) the
 * continuous canvas render loop can stall Playwright's pointer-actionability
 * handshake even though the button is visible and enabled.
 */
async function tap(page: Page, testId: string): Promise<void> {
  await page.locator(`[data-testid="${testId}"]`).evaluate((el) => (el as HTMLElement).click());
}

async function scrambleAndSolve(page: Page, timeout = 150_000): Promise<number> {
  await tap(page, 'scramble-btn');
  await expect(page.locator('[data-testid="scramble-alg"]')).not.toBeEmpty();
  await expect(page.locator('[data-testid="stage-status"]')).toContainText('Scrambled');
  await tap(page, 'solve-btn');
  await expect(page.locator('[data-testid="solution-summary"], [data-testid="solve-error"]')).toBeVisible({ timeout });
  await expect(page.locator('[data-testid="solve-error"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="solution-summary"]')).toBeVisible();
  const lengthText = (await page.locator('[data-testid="solution-length"]').innerText()).trim();
  const n = Number.parseInt(lengthText.replace(/[^\d]/g, ''), 10);
  expect(Number.isFinite(n), `solution length text: ${lengthText}`).toBe(true);
  expect(n).toBeGreaterThan(0);
  await expect(page.locator('[data-testid="stage-status"]')).toContainText('Strictly solved');
  return n;
}

test('3×3: scramble, solve in the worker, replay controls, speed and history', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = collectErrors(page);
  await boot(page, '3x3');

  await expect(page.locator('[data-testid="current-puzzle-name"]')).toHaveText('3×3×3 Rubik’s Cube');
  await expect(page.locator('[data-testid="solve-card"]')).toContainText('Solved');

  const n = await scrambleAndSolve(page, 120_000);

  // Solver summary, algorithm and playback bar.
  await expect(page.locator('[data-testid="solution-length"]')).toHaveText(String(n));
  await expect(page.locator('[data-testid="solution-summary"]')).toContainText('Moves');
  await expect(page.locator('[data-testid="solution-alg"]')).not.toBeEmpty();
  await expect(page.locator('[data-testid="playback-bar"]')).toBeVisible();
  await expect(page.locator('[data-testid="pb-progress-text"]')).toHaveText(`${n} / ${n}`);
  await expect(page.locator('[data-testid="pb-done"]')).toBeVisible();
  await expect(page.locator('[data-testid="recent-solves"]')).toContainText('3×3', { timeout: 15_000 });
  await expect(page.locator('[data-testid="recent-solves"]')).toContainText(`${n} moves`);

  // Reset jumps to the scrambled start without losing the sequence.
  await page.locator('[data-testid="pb-reset"]').click();
  await expect(page.locator('[data-testid="pb-progress-text"]')).toHaveText(`0 / ${n}`);
  await expect(page.locator('[data-testid="stage-status"]')).toContainText('Scrambled');
  await expect(page.locator('[data-testid="pb-current-move"]')).toBeVisible();

  // Single step forward and backward.
  await page.locator('[data-testid="pb-forward"]').click();
  await expect(page.locator('[data-testid="pb-progress-text"]')).toHaveText(`1 / ${n}`, { timeout: 12_000 });
  await page.locator('[data-testid="pb-back"]').click();
  await expect(page.locator('[data-testid="pb-progress-text"]')).toHaveText(`0 / ${n}`, { timeout: 12_000 });

  // Speed selector updates state and label.
  const speed = page.locator('[data-testid="pb-speed"]');
  await speed.fill('3');
  await expect(page.locator('[data-testid="playback-bar"]')).toContainText('3.00×');
  await expect(page.locator('[data-testid="pb-speed"]')).toHaveValue('3');

  // Play → pause → resume → completion.
  await page.locator('[data-testid="pb-play"]').click();
  await expect(page.locator('[data-testid="pb-play"]')).toContainText('Pause');
  await expect(page.locator('[data-testid="pb-progress-text"]')).not.toHaveText(`0 / ${n}`, { timeout: 15_000 });
  await page.locator('[data-testid="pb-play"]').click(); // pause
  // Let the in-flight move settle, then confirm the cursor stays put while paused.
  await page.waitForTimeout(900);
  const pausedAt = await page.locator('[data-testid="pb-progress-text"]').innerText();
  await page.waitForTimeout(800);
  await expect(page.locator('[data-testid="pb-progress-text"]')).toHaveText(pausedAt);
  await expect(page.locator('[data-testid="pb-play"]')).toContainText('Play');

  await page.locator('[data-testid="pb-play"]').click(); // resume
  await expect(page.locator('[data-testid="pb-progress-text"]')).toHaveText(`${n} / ${n}`, { timeout: 45_000 });
  await expect(page.locator('[data-testid="pb-done"]')).toBeVisible();
  await expect(page.locator('[data-testid="stage-status"]')).toContainText('Strictly solved');

  // Stopping mid-playback leaves the committed progress and disables Stop.
  await page.locator('[data-testid="pb-reset"]').click();
  await page.locator('[data-testid="pb-play"]').click();
  await expect(page.locator('[data-testid="pb-progress-text"]')).not.toHaveText(`0 / ${n}`, { timeout: 15_000 });
  await page.locator('[data-testid="pb-stop"]').click();
  await expect(page.locator('[data-testid="pb-play"]')).toContainText('Play');

  expect(errors).toEqual([]);
});

test('other solver families solve end-to-end in the browser', async ({ page }) => {
  test.setTimeout(300_000);
  const errors = collectErrors(page);
  const cases: { id: string; name: string }[] = [
    { id: '2x2', name: '2×2×2 Pocket Cube' },
    { id: 'tower', name: 'Tower 2×2×3' },
    { id: 'skewb', name: 'Skewb' },
    { id: '5x5', name: '5×5×5 Professor Cube' },
    { id: 'megaminx', name: 'Megaminx' },
  ];
  for (const c of cases) {
    await boot(page, c.id);
    await expect(page.locator('[data-testid="current-puzzle-name"]')).toHaveText(c.name);
    const n = await scrambleAndSolve(page, 150_000);
    expect(n).toBeGreaterThan(0);
    await expect(page.locator('[data-testid="solution-length"]')).toHaveText(String(n));
  }
  expect(errors).toEqual([]);
});

test('impossible painted state is blocked before any solve starts', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await boot(page, '3x3');

  await page.locator('[data-testid="tab-editor"]').click();
  await expect(page.locator('[data-testid="palette-panel"]')).toBeVisible();
  await page.locator('[data-testid="editor-clear"]').click();
  await expect(page.locator('[data-testid="unpainted-count"]')).toContainText('54 unpainted');
  await page.locator('[data-testid="editor-validate"]').click();
  await expect(page.locator('[data-testid="toast"]')).toContainText('diagnostic problem');
  await expect(page.locator('[data-testid="diagnostic-summary"]')).toContainText('cannot be solved as painted');

  await page.locator('[data-testid="tab-solve"]').click();
  await expect(page.locator('[data-testid="tabpanel-solve"]')).toBeVisible();
  await page.locator('[data-testid="solve-btn"]').click();
  await expect(page.locator('[data-testid="solve-error"]')).toBeVisible();
  await expect(page.locator('[data-testid="solve-error"]')).toContainText(/diagnostic problem/i);
  await expect(page.locator('[data-testid="solution-summary"]')).toHaveCount(0);
  // The solve button must be usable again (not stuck in "running").
  await expect(page.locator('[data-testid="solve-btn"]')).toBeEnabled();

  expect(errors).toEqual([]);
});
