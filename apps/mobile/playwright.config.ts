import { resolve } from 'node:path';
import { defineConfig } from '@playwright/test';

const PHONE = {
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
};
const DESKTOP = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 };

/**
 * What runs once, in a project of its own, after the rest: the journeys that open the chats or the money
 * for the whole stack, and the one at a tablet's width.
 */
const ONCE = ['rooms.spec.ts', 'made-up-money.spec.ts', 'tablet.spec.ts'];
/**
 * The last of all: they open private chats for the whole stack. They run in the order of their names: first
 * without a passkey that keeps the chats, then with groups, which are private for good once there is one, and
 * then with a passkey. Once one has kept any, the server goes on with it whatever its switch says, so nothing
 * that needs it closed may come after.
 */
const LAST = ['private-chats.spec.ts', 'private-groups.spec.ts', 'private-passkey.spec.ts'];

export default defineConfig({
  testDir: './e2e/web',
  testIgnore: [...ONCE, ...LAST],
  projects: [
    { name: 'phone-light', use: { ...PHONE, colorScheme: 'light', browserName: 'chromium' } },
    { name: 'phone-dark', use: { ...PHONE, colorScheme: 'dark', browserName: 'chromium' } },
    { name: 'desktop-light', use: { ...DESKTOP, colorScheme: 'light', browserName: 'chromium' } },
    { name: 'desktop-dark', use: { ...DESKTOP, colorScheme: 'dark', browserName: 'chromium' } },
    { name: 'chats-open', use: { browserName: 'chromium' }, testMatch: ONCE, testIgnore: [] },
    { name: 'chats-private', use: { browserName: 'chromium' }, testMatch: LAST, testIgnore: [] },
  ],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:8080',
    reducedMotion: 'reduce',
    locale: 'en-US',
    timezoneId: 'America/New_York',
    testIdAttribute: 'data-testid',
    trace: 'retain-on-failure',
  },
  workers: 1,
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  expect: { toHaveScreenshot: { maxDiffPixelRatio: 0.01, animations: 'disabled' } },
  snapshotPathTemplate: '{testDir}/__screenshots__/{projectName}/{testFileName}/{arg}{ext}',
  ignoreSnapshots: !process.env.CI,
  webServer: {
    command: 'pnpm exec tsx scripts/e2e-stack.ts',
    cwd: resolve(import.meta.dirname, '../..'),
    url: 'http://localhost:8080/readyz',
    reuseExistingServer: !process.env.CI,
    timeout: 120000,
  },
  reporter: [
    ['list'],
    ['html', { outputFolder: 'playwright-report', open: 'never' }],
    ['json', { outputFile: 'test-results/results.json' }],
  ],
});
