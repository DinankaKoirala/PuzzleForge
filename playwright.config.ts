import { defineConfig } from '@playwright/test';

/**
 * End-to-end browser tests.
 *
 * The tests run against the production build (`vite preview`) because the service
 * worker, hashed assets and production React bundle are what users actually get.
 * `npm run build` is run automatically before the preview server starts unless a
 * server is already running on port 4173.
 *
 * Software WebGL (SwiftShader via ANGLE) is used so the 3D stage works on
 * headless/CI machines without a physical GPU.
 */
export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  // Software WebGL (SwiftShader) can stall a heavy 3D interaction after earlier
  // WebGL-heavy specs; one retry absorbs that environment flake. Genuine failures
  // fail both attempts.
  retries: 1,
  timeout: 180_000,
  expect: { timeout: 15_000 },
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : [['list']],
  use: {
    baseURL: 'http://localhost:4173',
    viewport: { width: 1400, height: 1000 },
    actionTimeout: 60_000,
    navigationTimeout: 45_000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: {
      args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    },
  },
  webServer: {
    command: 'npm run build && npm run preview -- --port 4173 --strictPort',
    url: 'http://localhost:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
  },
});
