import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    testTimeout: 180_000,
    hookTimeout: 180_000,
    // Solver engines build exact tables and cache them in-process; run files sequentially
    // in one worker so those tables are built once and timing stays predictable.
    fileParallelism: false,
    maxWorkers: 1,
  },
});
