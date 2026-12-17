import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    coverage: {
      include: ['src/database/datalayer.ts', 'src/database/index.ts'],
    },
  },
});
