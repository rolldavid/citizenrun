/// <reference lib="dom" />
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { z } from 'zod';

import { SELECTORS } from '../selectors.ts';
import { expectNoA11yViolations } from './helpers/a11y.ts';
import { expectNoCspViolations, watchCsp } from './helpers/csp.ts';

// A person no post tags: the page opens on the first of its tabs that has something, with nothing
// said of missing posts on the way there and nothing moved, and Back finds the tab the reader chose.

const { office, person } = SELECTORS;
/** BUD-public-cls: under 0.1. */
const LAYOUT_SHIFT_MAX = 0.1;
const NO_POSTS = /No posts tag/u;

const facts = z.object({
  districtHolder: z.object({ person: z.string().min(1), office: z.string().min(1) }),
});
function holder(): z.infer<typeof facts>['districtHolder'] {
  const file = resolve(import.meta.dirname, '../.stack/seed-facts.json');
  return facts.parse(JSON.parse(readFileSync(file, 'utf8'))).districtHolder;
}

type Seen = { shift: number; tabs: string[]; noPosts: boolean };

/** Notes in every frame which tab is marked and whether the page says it has no posts. */
async function watch(page: Page): Promise<void> {
  await page.addInitScript((id) => {
    const w = window as unknown as { __seen: Seen }; // a test-only global the page never reads
    w.__seen = { shift: 0, tabs: [], noPosts: false };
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
      const screen = document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
      w.__seen.noPosts ||= screen !== null && screen.innerText.includes('No posts tag');
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  }, person.screen);
}

test.use({ extraHTTPHeaders: { 'x-real-ip': '198.51.100.203' } });

test('a page with no posts opens once, on what it has', async ({ page }) => {
  await watchCsp(page);
  await watch(page);
  await page.goto(`/c/${holder().person}`);
  const filings = page.getByTestId(person.tab.id('filings'));
  await expect(filings).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId(person.office)).toBeVisible();
  await page.waitForLoadState('networkidle');
  const seen = await page.evaluate(() => (window as unknown as { __seen: Seen }).__seen);
  expect(seen.tabs).toEqual(['Filings']);
  expect(seen.noPosts).toBe(false);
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
  await page.goto(`/c/${holder().person}`);
  const posts = page.getByTestId(person.tab.id('posts'));
  await expect(page.getByTestId(person.tab.id('filings'))).toHaveAttribute('aria-selected', 'true');
  await posts.focus();
  await page.keyboard.press('Enter');
  await expect(posts).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByText(NO_POSTS)).toBeVisible();
  await page.getByTestId(person.office).first().click();
  await expect(page.getByTestId(office.screen)).toBeVisible();
  await page.goBack();
  await expect(posts).toHaveAttribute('aria-selected', 'true');
});
