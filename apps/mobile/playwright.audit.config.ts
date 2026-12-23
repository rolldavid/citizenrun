import { resolve } from 'node:path';
import { defineConfig } from '@playwright/test';

// The fixture audit: a keyboard and accessibility walk over the screen fixtures and the
// server-written document pages. Run by hand from this folder:
//   pnpm exec playwright test -c playwright.audit.config.ts
// AUDIT_ROUTES, AUDIT_MAX_STOPS and AUDIT_OUT narrow, bound and record it.
export default defineConfig({
  testDir: './e2e/audit',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  // A gallery holds thousands of Tab stops, and each is read in the page.
  timeout: 600000,
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:8080',
    reducedMotion: 'reduce',
    locale: 'en-US',
    timezoneId: 'America/New_York',
    testIdAttribute: 'data-testid',
    colorScheme: 'light',
    browserName: 'chromium',
  },
  projects: [
    {
      name: 'audit-compact',
      use: {
        viewport: { width: 360, height: 740 },
        deviceScaleFactor: 2,
        isMobile: true,
        hasTouch: true,
      },
    },
    {
      name: 'audit-expanded',
      use: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
    },
  ],
  webServer: {
    command: 'pnpm exec tsx scripts/e2e-stack.ts',
    cwd: resolve(import.meta.dirname, '../..'),
    url: 'http://localhost:8080/readyz',
    reuseExistingServer: true,
    timeout: 120000,
  },
  reporter: [['list'], ['json', { outputFile: 'test-results/audit.json' }]],
});
