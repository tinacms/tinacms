import { defineConfig } from 'vitest/config';

// Vitest otherwise loads micromark's development build, whose extra assertions the published package never runs.
process.env.NODE_ENV = 'production';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
  },
});
