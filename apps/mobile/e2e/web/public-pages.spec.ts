/// <reference lib="dom" />
import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { SELECTORS } from '../selectors.ts';
import { expectNoA11yViolations } from './helpers/a11y.ts';

// TEST-public-pages, `record and funding may appear in snippets` (D-949): the Funding block of a
// person's page, its entry row and each funding pointer line of an office's page carry no
// `data-nosnippet`, on the element or around it. The seeded stack holds no money data yet, so the
// steps open the registered fixture routes, which draw the same screen views as the live pages
// (ENABLE_DEV_ROUTES on the end-to-end stack). Only the web build writes the attribute, so the case
// runs here, in all four projects. It takes no screenshot.

const { funding, person, office } = SELECTORS;

/** The fixture routes of the person's page and the office's page. */
const ROUTES = {
  inline: '/dev/screens/c-slug/personFundingInline',
  entry: '/dev/screens/c-slug/personFundingEntry',
  off: '/dev/screens/c-slug/personSectionsOff',
  pointers: '/dev/screens/office-slug/officeFundingPointers',
} as const;

/** How many officeholders and filed candidates of the pointers fixture carry a funding pointer. */
const POINTERS = 3;

/** True when the element or an element around it carries `data-nosnippet`. */
async function insideNoSnippet(element: Locator): Promise<boolean> {
  return element.evaluate((node) => node.closest('[data-nosnippet]') !== null);
}

/** Opens a fixture route and waits until the element the step reads is drawn. */
async function open(page: Page, path: string, ready: Locator): Promise<void> {
  await page.goto(path);
  await expect(ready.first()).toBeVisible();
}

test.describe('record and funding may appear in snippets', () => {
  test('the Funding section on a person page is quotable', async ({ page }) => {
    const section = page.getByTestId(funding.section);
    await open(page, ROUTES.inline, section);
    await expect(section).toHaveCount(1);
    expect(await insideNoSnippet(section)).toBe(false);
    await expectNoA11yViolations(page);
  });

  test('the Funding entry row is quotable', async ({ page }) => {
    const entry = page.getByTestId(person.fundingEntry);
    await open(page, ROUTES.entry, entry);
    await expect(entry).toHaveCount(1);
    expect(await insideNoSnippet(entry)).toBe(false);
    await expect(page.getByTestId(funding.section)).toHaveCount(0);
    await expectNoA11yViolations(page);
  });

  test('every funding pointer line on an office page is quotable', async ({ page }) => {
    const pointers = page.getByTestId(office.fundingPointer);
    await open(page, ROUTES.pointers, pointers);
    await expect(pointers).toHaveCount(POINTERS);
    for (const pointer of await pointers.all()) {
      expect(await insideNoSnippet(pointer)).toBe(false);
    }
    await expectNoA11yViolations(page);
  });

  test('a person page with the switch off has no Funding section', async ({ page }) => {
    await open(page, ROUTES.off, page.getByTestId(person.screen));
    await expect(page.getByTestId(funding.section)).toHaveCount(0);
    await expect(page.getByTestId(person.fundingEntry)).toHaveCount(0);
    await expectNoA11yViolations(page);
  });
});
