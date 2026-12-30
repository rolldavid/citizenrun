/// <reference lib="dom" />
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { z } from 'zod';

import { SELECTORS } from '../selectors.ts';
import { expectNoA11yViolations } from './helpers/a11y.ts';
import { expectNoCspViolations, watchCsp } from './helpers/csp.ts';

// A person's page opens with every part behind its row, with nothing moved. Back finds the part the
// reader opened.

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

type Seen = { shift: number; open: string[] };

/** Notes in every frame which parts stand open, and how far the page moved. */
async function watch(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __seen: Seen }; // a test-only global the page never reads
    w.__seen = { shift: 0, open: [] };
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as unknown as {
        value: number;
        hadRecentInput: boolean;
      }[]) {
        if (!e.hadRecentInput) w.__seen.shift += e.value;
      }
    }).observe({ type: 'layout-shift', buffered: true });
    const look = (): void => {
      const part = document
        .querySelector('[data-testid^="person.part-"][aria-expanded="true"]')
        ?.getAttribute('data-testid');
      if (part != null && w.__seen.open.at(-1) !== part) w.__seen.open.push(part);
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
}

test.use({ extraHTTPHeaders: { 'x-real-ip': '198.51.100.203' } });

test('a page opens with every part closed and nothing moved', async ({ page }) => {
  await watchCsp(page);
  await watch(page);
  await page.goto(`/c/${seeded().districtHolder.person}`);
  await expect(page.getByTestId(person.office)).toBeVisible();
  await page.waitForLoadState('networkidle');
  const seen = await page.evaluate(() => (window as unknown as { __seen: Seen }).__seen);
  expect(seen.open).toEqual([]);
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

test('Back finds the part the reader opened', async ({ page }) => {
  const [funded] = seeded().fundingPeople;
  if (funded === undefined) {
    test.info().annotations.push({
      type: 'owner-check',
      description: 'the sample holds no campaign money: no seeded person has money to open',
    });
    return;
  }
  await page.goto(`/c/${funded.slug}`);
  const money = page.getByTestId(person.part.id('money'));
  await expect(money).toHaveAttribute('aria-expanded', 'false');
  await money.focus();
  await page.keyboard.press('Enter');
  await expect(money).toHaveAttribute('aria-expanded', 'true');
  await page.getByTestId(person.office).first().click();
  await expect(page.getByTestId(office.screen)).toBeVisible();
  await page.goBack();
  await expect(money).toHaveAttribute('aria-expanded', 'true');
});
