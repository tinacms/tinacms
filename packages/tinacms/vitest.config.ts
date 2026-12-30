/// <reference types="vitest" />
import { defineConfig } from 'vite';
import path from 'path';

export default defineConfig({
  test: {
    globals: true,
    environment: 'happy-dom',
    // Node 25+ has its own `localStorage`, which stops Vitest installing happy-dom's.
    execArgv: ['--no-experimental-webstorage'],
  },
  resolve: {
    alias: {
      '@toolkit': path.resolve(__dirname, './src/toolkit'),
      '@tinacms/toolkit': path.resolve(__dirname, 'src/toolkit/index.ts'),
      '@utils': path.resolve(__dirname, 'src/utils'),
    },
  },
});
