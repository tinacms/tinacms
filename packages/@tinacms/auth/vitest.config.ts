import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['**/__tests__/**/*.[jt]s?(x)', '**/?(*.)+(spec|test).[jt]s?(x)'],
    exclude: ['**/node_modules/**', '**/dist/**', '**/__fixtures__/**'],
    // Defaulting to Vitest worker pool; if you hit CI OOMs, set maxWorkers here.
    coverage: {
      reporter: ['lcov'],
      thresholds: {
        lines: 80,
        functions: 80,
      },
    },
  },
});
