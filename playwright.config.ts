import { defineConfig } from '@playwright/test';
import e2eConfig from './e2e/playwright.config';

// Root Playwright entry point. Contract §1 fixes `npm run test:e2e` to a plain
// `playwright test`, which makes Playwright look for `playwright.config.ts` at
// the repository root. The suite itself lives in `e2e/`, and Playwright
// resolves `testDir`/`globalSetup`/`globalTeardown` relative to the config file
// that declares them — so the e2e-relative paths are rebased onto the root
// here while every other option (projects, timeouts, reporter) is reused
// verbatim from `e2e/playwright.config.ts`.
export default defineConfig({
  ...e2eConfig,
  testDir: './e2e',
  globalSetup: './e2e/global-setup.ts',
  globalTeardown: './e2e/global-teardown.ts',
});
