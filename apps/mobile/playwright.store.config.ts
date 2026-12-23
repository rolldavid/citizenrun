import { defineConfig } from '@playwright/test';

// Renders the store art of store/ from its HTML compositions. It starts no server: the spec
// serves every page, font and capture itself.
export default defineConfig({
  testDir: './store',
  testMatch: 'render.spec.ts',
  workers: 1,
  fullyParallel: false,
  retries: 0,
  reporter: 'list',
  outputDir: 'test-results/store',
  projects: [
    {
      name: 'chromium',
      use: { browserName: 'chromium', reducedMotion: 'reduce', locale: 'en-US' },
    },
  ],
});
