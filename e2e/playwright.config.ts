import { defineConfig } from '@playwright/test';

// T072 — the mandatory DESIGN.md §11 viewport matrix: both desktop sizes
// and both real phone screens, run serially against the live stack booted
// by global-setup (sandbox CPU is limited; parallelism starves the API).
export default defineConfig({
  testDir: '.',
  testMatch: 'viewport-and-workflows.spec.ts',
  globalSetup: './global-setup.ts',
  globalTeardown: './global-teardown.ts',
  timeout: 120_000,
  expect: { timeout: 15_000 },
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:5273',
  },
  projects: [
    { name: 'desktop-1440', use: { viewport: { width: 1440, height: 900 } } },
    { name: 'desktop-1280', use: { viewport: { width: 1280, height: 800 } } },
    { name: 'mobile-390', use: { viewport: { width: 390, height: 844 }, hasTouch: true } },
    { name: 'mobile-360', use: { viewport: { width: 360, height: 740 }, hasTouch: true } },
  ],
});
