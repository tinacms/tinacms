import { defineConfig, devices } from '@playwright/test';
const PORT = 50731;
const ROOT =
  '/Users/josh/orca/workspaces/tinacms/jiaolong/packages/v4/@tinacms/tinacms';
export default defineConfig({
  testDir: __dirname,
  testMatch: /brk\.spec\.ts/,
  timeout: 60000,
  reporter: [['list']],
  use: { baseURL: `http://localhost:${PORT}` },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: `npx vite playground --port ${PORT} --strictPort`,
    cwd: ROOT,
    url: `http://localhost:${PORT}/`,
    timeout: 60000,
  },
});
