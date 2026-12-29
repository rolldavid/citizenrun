/// <reference lib="dom" />
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { z } from 'zod';

import { SELECTORS } from '../selectors.ts';
import { expectNoA11yViolations } from './helpers/a11y.ts';
import { expectNoCspViolations, watchCsp } from './helpers/csp.ts';

// A person's page opens on the first of its sections that has something, with nothing moved. One
// section alone has no row of tabs. Back finds the tab the reader chose.

const { office, person } = SELECTORS;
/** BUD-public-cls: under 0.1. */
const LAYOUT_SHIFT_MAX = 0.1;

const facts = z.object({
  districtHolder: z.object({ person: z.string().min(1), office: z.string().min(1) }),
  fundingPeople: z.array(z.object({ slug: z.string().min(1) })),
});
function seeded(): z.infer<typeof facts> {
  const file = resolve(import.meta.dirname, '../.stack/seed-facts.json');
  return facts.parse(JSON.parse(readFileSync(file, 'utf8')));
}

type Seen = { shift: number; tabs: string[] };

/** Notes in every frame which tab is marked, and how far the page moved. */
async function watch(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __seen: Seen }; // a test-only global the page never reads
    w.__seen = { shift: 0, tabs: [] };
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as unknown as {
        value: number;
        hadRecentInput: boolean;
      }[]) {
        if (!e.hadRecentInput) w.__seen.shift += e.value;
      }
    }).observe({ type: 'layout-shift', buffered: true });
    const look = (): void => {
      const tab = document.querySelector('[role="tab"][aria-selected="true"]')?.textContent;
      if (tab !== undefined && w.__seen.tabs.at(-1) !== tab) w.__seen.tabs.push(tab);
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
}

test.use({ extraHTTPHeaders: { 'x-real-ip': '198.51.100.203' } });

test('a page of one section opens on it, with no tabs and nothing moved', async ({ page }) => {
  await watchCsp(page);
  await watch(page);
  await page.goto(`/c/${seeded().districtHolder.person}`);
  await expect(page.getByRole('tabpanel')).toBeVisible();
  await expect(page.getByTestId(person.office)).toBeVisible();
  await page.waitForLoadState('networkidle');
  const seen = await page.evaluate(() => (window as unknown as { __seen: Seen }).__seen);
  expect(seen.tabs).toEqual([]);
  expect(seen.shift).toBeLessThan(LAYOUT_SHIFT_MAX);
  await expectNoA11yViolations(page);

  // The head says who holds the office, in a block the policy lets stand and never runs.
  const block = page.locator('head script[type="application/ld+json"]');
  await expect(block).toHaveCount(1);
  expect(JSON.parse((await block.textContent()) ?? '')).toMatchObject({
    '@type': 'WebPage',
    mainEntity: { '@type': 'Person' },
  });
  await expectNoCspViolations(page, 'a person page');
});

test('Back finds the tab the reader chose', async ({ page }) => {
  const [funded] = seeded().fundingPeople;
  if (funded === undefined) {
    test.info().annotations.push({
      type: 'owner-check',
      description: 'the sample holds no campaign money: no seeded person has two sections',
    });
    return;
  }
  await page.goto(`/c/${funded.slug}`);
  const filings = page.getByTestId(person.tab.id('filings'));
  await expect(filings).toHaveAttribute('aria-selected', 'false');
  await filings.focus();
  await page.keyboard.press('Enter');
  await expect(filings).toHaveAttribute('aria-selected', 'true');
  await page.getByTestId(person.office).first().click();
  await expect(page.getByTestId(office.screen)).toBeVisible();
  await page.goBack();
  await expect(filings).toHaveAttribute('aria-selected', 'true');
});
